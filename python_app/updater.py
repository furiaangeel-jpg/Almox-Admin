from __future__ import annotations

import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.request import Request, urlopen

REPOSITORY = "furiaangeel-jpg/Almox-Admin"
RELEASES_API = "https://api.github.com/repos/" + REPOSITORY + "/releases?per_page=30"
ASSET_NAME = "AlmoxAdmin.exe"
USER_AGENT = "AlmoxAdmin-Updater/1.0"


def is_frozen():
    return bool(getattr(sys, "frozen", False))


def resource_root():
    return Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent.parent))


def current_version():
    version_file = resource_root() / "python_app" / "version.json"
    try:
        value = json.loads(version_file.read_text(encoding="utf-8-sig"))
        return str(value.get("version", "0.1.0"))
    except (OSError, ValueError, AttributeError):
        return "0.1.0"


def version_tuple(value):
    parts = re.findall(r"\d+", str(value))
    return tuple(int(part) for part in parts[:4]) or (0,)


def _api_json(url):
    request = Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28"
    })
    with urlopen(request, timeout=20) as response:
        return json.loads(response.read().decode("utf-8"))


def check_for_update():
    releases = _api_json(RELEASES_API)
    if not isinstance(releases, list):
        raise RuntimeError("O GitHub retornou uma lista de versões inválida.")

    candidates = [
        item for item in releases
        if isinstance(item, dict)
        and str(item.get("tag_name", "")).startswith("python-v")
        and not item.get("draft")
    ]
    candidates.sort(
        key=lambda item: version_tuple(str(item.get("tag_name", "")).removeprefix("python-v")),
        reverse=True
    )
    current = current_version()
    if not candidates:
        return {"available": False, "current": current, "version": current, "release": None}

    release = candidates[0]
    latest = str(release["tag_name"]).removeprefix("python-v")
    asset = next((item for item in (release.get("assets") or [])
                  if item.get("name") == ASSET_NAME), None)
    if not asset or not asset.get("browser_download_url"):
        raise RuntimeError("A versão mais recente ainda não possui o executável publicado.")

    return {
        "available": version_tuple(latest) > version_tuple(current),
        "current": current,
        "version": latest,
        "release": release,
        "asset": asset
    }


def download_update(info):
    if not is_frozen():
        raise RuntimeError("A atualização automática só pode substituir uma instalação executável.")
    asset = info.get("asset") or {}
    url = asset.get("browser_download_url")
    if not url:
        raise RuntimeError("Link do executável não encontrado.")

    local = Path(os.environ.get("LOCALAPPDATA", str(Path.home() / "AppData" / "Local")))
    update_dir = local / "Almox-Admin" / "updates"
    update_dir.mkdir(parents=True, exist_ok=True)
    staged = update_dir / "AlmoxAdmin_new.exe"
    temporary = update_dir / "AlmoxAdmin_download.part"

    request = Request(url, headers={"User-Agent": USER_AGENT})
    digest = hashlib.sha256()
    total = 0
    with urlopen(request, timeout=120) as response, temporary.open("wb") as output:
        while True:
            block = response.read(1024 * 1024)
            if not block:
                break
            output.write(block)
            digest.update(block)
            total += len(block)

    if total < 1_000_000:
        temporary.unlink(missing_ok=True)
        raise RuntimeError("O arquivo recebido é pequeno demais para ser um executável.")
    expected = str(asset.get("digest") or "")
    if expected.startswith("sha256:") and digest.hexdigest().lower() != expected.split(":", 1)[1].lower():
        temporary.unlink(missing_ok=True)
        raise RuntimeError("O SHA-256 do executável baixado não confere.")
    with temporary.open("rb") as source:
        if source.read(2) != b"MZ":
            temporary.unlink(missing_ok=True)
            raise RuntimeError("O arquivo recebido não tem assinatura de executável Windows (MZ).")
    os.replace(temporary, staged)
    return staged


def launch_installer(staged_file):
    if not is_frozen():
        raise RuntimeError("Não é possível substituir o executável iniciado pelo código-fonte.")
    target = Path(sys.executable).resolve()
    staged = Path(staged_file).resolve()
    if not staged.is_file() or staged.stat().st_size < 1_000_000:
        raise RuntimeError("O novo executável não foi encontrado ou está incompleto.")

    script_dir = Path(tempfile.gettempdir()) / "AlmoxAdminUpdater"
    script_dir.mkdir(parents=True, exist_ok=True)
    batch = script_dir / "aplicar_atualizacao.cmd"
    pid = os.getpid()
    lines = [
        "@echo off",
        "setlocal",
        'set "SOURCE=' + str(staged) + '"',
        'set "TARGET=' + str(target) + '"',
        ":WAIT_FOR_APP",
        'tasklist /FI "PID eq ' + str(pid) + '" | find "' + str(pid) + '" >nul',
        "if not errorlevel 1 (",
        "  timeout /t 1 /nobreak >nul",
        "  goto WAIT_FOR_APP",
        ")",
        'copy /Y "%SOURCE%" "%TARGET%" >nul',
        "if errorlevel 1 goto UPDATE_FAILED",
        'start "" "%TARGET%"',
        'del "%SOURCE%" >nul 2>&1',
        'del "%~f0" >nul 2>&1',
        "exit /b 0",
        ":UPDATE_FAILED",
        "echo Falha ao substituir o Almox-Admin. O arquivo anterior foi mantido.",
        "pause",
        'del "%~f0" >nul 2>&1'
    ]
    batch.write_text("\r\n".join(lines) + "\r\n", encoding="utf-8")
    os.startfile(str(batch))
