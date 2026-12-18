from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import sys
import threading
import webbrowser
from contextlib import contextmanager
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

APP_DIR = Path(__file__).resolve().parent
FROZEN = bool(getattr(sys, "frozen", False))
PROJECT_ROOT = Path(getattr(sys, "_MEIPASS", APP_DIR.parent)).resolve()
if FROZEN:
    LOCAL_APPDATA = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local")))
    DEFAULT_DATA_DIR = LOCAL_APPDATA / "Almox-Admin" / "data"
else:
    DEFAULT_DATA_DIR = APP_DIR / "data"
DATA_DIR = Path(os.environ.get("ALMOX_DATA_DIR", str(DEFAULT_DATA_DIR))).expanduser().resolve()
DB_PATH = DATA_DIR / "almoxarifado.sqlite3"
HOST = os.environ.get("ALMOX_HOST", "127.0.0.1")
PORT = int(os.environ.get("ALMOX_PORT", "8765"))
MAX_BODY_BYTES = 25 * 1024 * 1024
SNAPSHOT_LIMIT = 30
COLLECTIONS = (
    "users", "withdrawals", "loansOut", "loansIn", "stockItems",
    "stockMovements", "shiftHandovers", "auditLog", "deletedRecords",
    "dismissedBatches"
)


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def js_json_value(value):
    if isinstance(value, dict):
        return {str(k): js_json_value(v) for k, v in value.items()}
    if isinstance(value, list):
        return [js_json_value(v) for v in value]
    if isinstance(value, float) and value.is_integer():
        return int(value)
    return value


def canonical_json(value):
    return json.dumps(
        js_json_value(value), ensure_ascii=False, sort_keys=True,
        separators=(",", ":"), allow_nan=False
    )


def sha256_text(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def checksum_for_payload(payload):
    clean = dict(payload)
    clean.pop("_backupMeta", None)
    return sha256_text(canonical_json(clean))


def inspect_payload(payload, verify_checksum=False):
    if not isinstance(payload, dict):
        raise ValueError("A raiz do arquivo precisa ser um objeto JSON.")

    core = ("withdrawals", "loansOut", "loansIn", "stockItems", "shiftHandovers")
    if not any(isinstance(payload.get(key), list) for key in core):
        raise ValueError("O JSON não corresponde ao formato de backup do Almox Hospitalar.")

    for key in COLLECTIONS:
        if key in payload and not isinstance(payload[key], list):
            raise ValueError("A coleção '" + key + "' não está em formato de lista.")

    users = payload.get("users", [])
    if not isinstance(users, list):
        raise ValueError("A coleção de operadores não está em formato de lista.")
    for pos, user in enumerate(users, start=1):
        if not isinstance(user, dict) or not str(user.get("name", "")).strip():
            raise ValueError("Operador inválido na posição " + str(pos) + ".")

    meta = payload.get("_backupMeta")
    checksum_status = "unhashed-legacy"
    if isinstance(meta, dict) and meta.get("checksumSha256"):
        checksum_status = "present"
        if verify_checksum:
            expected = str(meta["checksumSha256"]).strip().lower()
            if expected != checksum_for_payload(payload):
                raise ValueError(
                    "O checksum SHA-256 do backup não confere. Importação interrompida para proteger os dados."
                )
            checksum_status = "verified"

    counts = {
        key: len(payload.get(key, [])) if isinstance(payload.get(key, []), list) else 0
        for key in COLLECTIONS
    }
    return {"checksum_status": checksum_status, "counts": counts}


@contextmanager
def db_connection(db_path=DB_PATH):
    db_path = Path(db_path)
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 30000")
    try:
        yield conn
    finally:
        conn.close()


def init_database(db_path=DB_PATH):
    with db_connection(db_path) as conn:
        conn.execute("""
            CREATE TABLE IF NOT EXISTS current_state (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                payload_json TEXT NOT NULL,
                version INTEGER NOT NULL,
                revision INTEGER NOT NULL,
                generation_id TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                sha256 TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS snapshots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                label TEXT NOT NULL,
                kind TEXT NOT NULL,
                revision INTEGER NOT NULL,
                sha256 TEXT NOT NULL,
                counts_json TEXT NOT NULL,
                payload_json TEXT NOT NULL
            )
        """)
        conn.execute("""
            CREATE TABLE IF NOT EXISTS migration_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at TEXT NOT NULL,
                source_name TEXT NOT NULL,
                checksum_status TEXT NOT NULL,
                counts_json TEXT NOT NULL,
                payload_sha256 TEXT NOT NULL
            )
        """)
        conn.commit()


def payload_stats(payload):
    revision = int(payload.get("revision") or 0)
    generation = str(payload.get("generationId") or "default")
    info = inspect_payload(payload)
    return revision, generation, info["counts"]


def insert_snapshot(conn, payload_json, payload, label, kind="auto"):
    revision, _, counts = payload_stats(payload)
    conn.execute(
        """INSERT INTO snapshots
           (created_at, label, kind, revision, sha256, counts_json, payload_json)
           VALUES (?, ?, ?, ?, ?, ?, ?)""",
        (utc_now(), str(label)[:180], str(kind)[:40], revision,
         sha256_text(payload_json), json.dumps(counts, ensure_ascii=False), payload_json)
    )
    conn.execute(
        "DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)",
        (SNAPSHOT_LIMIT,)
    )


def get_state(db_path=DB_PATH):
    with db_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM current_state WHERE id = 1").fetchone()
    if not row:
        return None
    payload = json.loads(row["payload_json"])
    _, generation, counts = payload_stats(payload)
    return {
        "data": payload,
        "version": int(row["version"]),
        "revision": int(row["revision"]),
        "generation_id": generation,
        "updated_at": row["updated_at"],
        "sha256": row["sha256"],
        "counts": counts
    }


def save_state(payload, expected_version, label="Atualização do aplicativo", db_path=DB_PATH):
    if not isinstance(payload, dict):
        raise ValueError("Dados ausentes ou inválidos.")
    inspect = inspect_payload(payload)
    revision, generation, counts = payload_stats(payload)
    payload_json = json.dumps(js_json_value(payload), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    digest = sha256_text(payload_json)

    with db_connection(db_path) as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute("SELECT version, payload_json FROM current_state WHERE id = 1").fetchone()
        current_version = int(row["version"]) if row else 0

        if expected_version is None:
            if row is not None:
                conn.rollback()
                raise RuntimeError("CONFLICT:" + str(current_version) + ":A base Python já possui dados.")
        elif int(expected_version) != current_version:
            conn.rollback()
            raise RuntimeError("CONFLICT:" + str(current_version) + ":A base foi alterada em outra aba.")

        if row:
            previous = json.loads(row["payload_json"])
            insert_snapshot(conn, row["payload_json"], previous, "Antes: " + str(label), "auto")

        next_version = current_version + 1
        conn.execute(
            """INSERT INTO current_state
               (id, payload_json, version, revision, generation_id, updated_at, sha256)
               VALUES (1, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 payload_json=excluded.payload_json,
                 version=excluded.version,
                 revision=excluded.revision,
                 generation_id=excluded.generation_id,
                 updated_at=excluded.updated_at,
                 sha256=excluded.sha256""",
            (payload_json, next_version, revision, generation, utc_now(), digest)
        )
        conn.commit()

    return {
        "version": next_version,
        "revision": revision,
        "generation_id": generation,
        "counts": counts,
        "checksum_status": inspect["checksum_status"],
        "sha256": digest
    }


def create_snapshot(payload, label="Cópia preventiva", kind="manual", db_path=DB_PATH):
    if not isinstance(payload, dict):
        raise ValueError("Dados inválidos para snapshot.")
    revision, _, counts = payload_stats(payload)
    payload_json = json.dumps(js_json_value(payload), ensure_ascii=False, separators=(",", ":"), allow_nan=False)
    with db_connection(db_path) as conn:
        cursor = conn.execute(
            """INSERT INTO snapshots
               (created_at, label, kind, revision, sha256, counts_json, payload_json)
               VALUES (?, ?, ?, ?, ?, ?, ?)""",
            (utc_now(), str(label)[:180], str(kind)[:40], revision, sha256_text(payload_json),
             json.dumps(counts, ensure_ascii=False), payload_json)
        )
        conn.execute(
            "DELETE FROM snapshots WHERE id NOT IN (SELECT id FROM snapshots ORDER BY id DESC LIMIT ?)",
            (SNAPSHOT_LIMIT,)
        )
        conn.commit()
        return int(cursor.lastrowid)


def list_snapshots(db_path=DB_PATH):
    with db_connection(db_path) as conn:
        rows = conn.execute(
            """SELECT id, created_at, label, kind, revision, sha256, counts_json
               FROM snapshots ORDER BY id DESC"""
        ).fetchall()
    return [{
        "id": int(row["id"]), "created_at": row["created_at"],
        "label": row["label"], "kind": row["kind"],
        "revision": int(row["revision"]), "sha256": row["sha256"],
        "counts": json.loads(row["counts_json"])
    } for row in rows]


def read_snapshot(snapshot_id, db_path=DB_PATH):
    with db_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM snapshots WHERE id = ?", (snapshot_id,)).fetchone()
    if not row:
        return None
    return {
        "id": int(row["id"]), "created_at": row["created_at"],
        "label": row["label"], "kind": row["kind"],
        "data": json.loads(row["payload_json"])
    }


class AlmoxHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PROJECT_ROOT), **kwargs)

    def log_message(self, fmt, *args):
        sys.stdout.write("[Almox Python] " + (fmt % args) + "\n")

    def _json(self, status, data):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length < 1 or length > MAX_BODY_BYTES:
            raise ValueError("Tamanho inválido ou acima do limite de 25 MB.")
        try:
            return json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("O conteúdo não é um JSON UTF-8 válido.") from exc

    def _error(self, exc):
        message = str(exc)
        if message.startswith("CONFLICT:"):
            _, version, detail = message.split(":", 2)
            self._json(409, {"ok": False, "error": detail, "current_version": int(version)})
        else:
            self._json(400, {"ok": False, "error": message})

    def do_GET(self):
        path = unquote(urlsplit(self.path).path)
        if path == "/api/health":
            state = get_state()
            self._json(200, {
                "ok": True, "application": "Almox Admin Python",
                "storage": "SQLite", "state_exists": state is not None,
                "version": state["version"] if state else 0,
                "revision": state["revision"] if state else 0,
                "counts": state["counts"] if state else {}
            })
            return
        if path == "/api/state":
            state = get_state()
            self._json(200, {"ok": True, "exists": state is not None, **(state or {})})
            return
        if path == "/api/snapshots":
            self._json(200, {"ok": True, "snapshots": list_snapshots()})
            return
        if path.startswith("/api/snapshots/"):
            try:
                snapshot = read_snapshot(int(path.rsplit("/", 1)[-1]))
            except ValueError:
                snapshot = None
            if snapshot:
                self._json(200, {"ok": True, **snapshot})
            else:
                self._json(404, {"ok": False, "error": "Snapshot não encontrado."})
            return
        if path == "/api/export":
            state = get_state()
            if not state:
                self._json(404, {"ok": False, "error": "Ainda não existe base salva no SQLite."})
                return
            body = json.dumps(state["data"], ensure_ascii=False, indent=2).encode("utf-8")
            filename = "almox_python_backup_" + datetime.now().strftime("%Y%m%d_%H%M%S") + ".json"
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Disposition", 'attachment; filename="' + filename + '"')
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        if path.startswith("/api/"):
            self._json(404, {"ok": False, "error": "Rota de API não encontrada."})
            return
        if path.startswith("/.git") or path.startswith("/python_app/data"):
            self._json(404, {"ok": False, "error": "Recurso não encontrado."})
            return
        self.path = path or "/"
        super().do_GET()

    def translate_path(self, path):
        translated = Path(super().translate_path(path)).resolve()
        try:
            translated.relative_to(DATA_DIR)
            return str(DATA_DIR / "__blocked__")
        except ValueError:
            return str(translated)

    def _trusted_local_request(self):
        origin = self.headers.get("Origin")
        allowed_origins = {
            "http://127.0.0.1:" + str(PORT),
            "http://localhost:" + str(PORT)
        }
        host = self.headers.get("Host", "")
        allowed_hosts = {
            "127.0.0.1:" + str(PORT),
            "localhost:" + str(PORT)
        }
        return (not origin or origin in allowed_origins) and host in allowed_hosts

    def do_PUT(self):
        if not self._trusted_local_request():
            self._json(403, {"ok": False, "error": "Origem não autorizada para gravação local."})
            return
        if urlsplit(self.path).path != "/api/state":
            self._json(404, {"ok": False, "error": "Rota de API não encontrada."})
            return
        try:
            body = self._body()
            result = save_state(
                body.get("data"), body.get("expected_version"),
                str(body.get("label") or "Atualização do aplicativo")
            )
            self._json(200, {"ok": True, **result})
        except Exception as exc:
            self._error(exc)

    def do_POST(self):
        if not self._trusted_local_request():
            self._json(403, {"ok": False, "error": "Origem não autorizada para gravação local."})
            return
        path = urlsplit(self.path).path
        try:
            body = self._body()
            if path == "/api/snapshots":
                snapshot_id = create_snapshot(
                    body.get("data"), str(body.get("label") or "Cópia preventiva"),
                    str(body.get("kind") or "manual")
                )
                self._json(201, {"ok": True, "snapshot_id": snapshot_id})
                return
            if path.startswith("/api/restore/"):
                snapshot_id = int(path.rsplit("/", 1)[-1])
                snapshot = read_snapshot(snapshot_id)
                if not snapshot:
                    self._json(404, {"ok": False, "error": "Snapshot não encontrado."})
                    return
                result = save_state(
                    snapshot["data"], body.get("expected_version"),
                    "Restauração do snapshot #" + str(snapshot_id)
                )
                self._json(200, {"ok": True, **result})
                return
            if path == "/api/import":
                if get_state():
                    self._json(409, {
                        "ok": False,
                        "error": "Já existe uma base SQLite. A importação inicial não substitui dados existentes."
                    })
                    return
                data = body.get("data")
                info = inspect_payload(data, verify_checksum=True)
                result = save_state(data, None, "Importação inicial JSON")
                with db_connection() as conn:
                    conn.execute(
                        """INSERT INTO migration_log
                           (created_at, source_name, checksum_status, counts_json, payload_sha256)
                           VALUES (?, ?, ?, ?, ?)""",
                        (utc_now(), str(body.get("source_name") or "backup JSON")[:180],
                         info["checksum_status"], json.dumps(info["counts"], ensure_ascii=False),
                         sha256_text(canonical_json(data)))
                    )
                    conn.commit()
                self._json(201, {"ok": True, "imported": True, **result})
                return
            self._json(404, {"ok": False, "error": "Rota de API não encontrada."})
        except Exception as exc:
            self._error(exc)



def create_server():
    init_database()
    instance = ThreadingHTTPServer((HOST, PORT), AlmoxHandler)
    instance.daemon_threads = True
    return instance


def main():
    instance = create_server()
    url = "http://" + HOST + ":" + str(PORT) + "/"
    print("=" * 58)
    print(" ALMOX-ADMIN — PYTHON / SQLITE")
    print("=" * 58)
    print("Endereço local : " + url)
    print("Banco SQLite   : " + str(DB_PATH))
    print("Acesso remoto  : desativado (somente este computador)")
    print("Feche esta janela para encerrar o servidor.")
    print("=" * 58)
    try:
        threading.Timer(0.8, lambda: webbrowser.open(url)).start()
        instance.serve_forever()
    except KeyboardInterrupt:
        print("\nEncerrando servidor...")
    finally:
        instance.server_close()


if __name__ == "__main__":
    main()
