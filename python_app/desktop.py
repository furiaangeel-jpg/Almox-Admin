from __future__ import annotations

import os
import threading
import tkinter as tk
import webbrowser
from tkinter import messagebox, ttk
from urllib.error import URLError
from urllib.request import urlopen

from server import DB_PATH, HOST, PORT, create_server
import updater

APP_TITLE = "Almox-Admin"
APP_URL = "http://" + HOST + ":" + str(PORT) + "/"


class AlmoxLauncher:
    def __init__(self, root):
        self.root = root
        self.http_server = None
        self.server_thread = None
        self.is_closing = False

        root.title(APP_TITLE + " | Inicializador")
        root.geometry("540x440")
        root.minsize(500, 410)
        root.configure(bg="#edf2ee")
        root.protocol("WM_DELETE_WINDOW", self.close)

        self._style()
        self._build()
        self._auto_check_update()

    def _style(self):
        style = ttk.Style()
        try:
            style.theme_use("clam")
        except tk.TclError:
            pass
        style.configure("TButton", font=("Segoe UI", 10), padding=(12, 10))
        style.configure(
            "Primary.TButton", font=("Segoe UI", 11, "bold"),
            padding=(14, 13), background="#14513b", foreground="#ffffff"
        )
        style.map("Primary.TButton",
                  background=[("active", "#1e684d"), ("disabled", "#8b9c92")],
                  foreground=[("disabled", "#f4f4f4")])
        style.configure("TLabel", background="#edf2ee", foreground="#233b30")
        style.configure("Muted.TLabel", foreground="#63756a", font=("Segoe UI", 9))
        style.configure("Title.TLabel", font=("Segoe UI", 21, "bold"), foreground="#123c2d")
        style.configure("Status.TLabel", font=("Segoe UI", 9), foreground="#52665a")
        style.configure("TFrame", background="#edf2ee")

    def _build(self):
        outer = ttk.Frame(self.root, padding=24)
        outer.pack(fill="both", expand=True)

        ttk.Label(outer, text="ALMOXARIFADO", font=("Segoe UI", 9, "bold")).pack(anchor="w")
        ttk.Label(outer, text="Almox-Admin", style="Title.TLabel").pack(anchor="w", pady=(3, 0))
        ttk.Label(outer, text="Central de inicialização • Python + SQLite",
                  style="Muted.TLabel").pack(anchor="w", pady=(1, 18))

        tk.Frame(outer, height=1, bg="#cbd8cf").pack(fill="x", pady=(0, 18))

        ttk.Button(outer, text="Abrir sistema", style="Primary.TButton",
                   command=self.open_system).pack(fill="x", pady=(0, 9))
        self.update_button = ttk.Button(outer, text="Verificar atualizações",
                                        command=self.update_system)
        self.update_button.pack(fill="x", pady=(0, 9))

        tools = ttk.Frame(outer)
        tools.pack(fill="x", pady=(3, 8))
        ttk.Button(tools, text="Abrir pasta dos dados",
                   command=self.open_data_folder).pack(side="left", fill="x", expand=True, padx=(0, 5))
        ttk.Button(tools, text="Exportar backup JSON",
                   command=self.export_backup).pack(side="left", fill="x", expand=True, padx=(5, 0))

        self.status = tk.StringVar(value="Pronto para iniciar.")
        ttk.Label(outer, textvariable=self.status, style="Status.TLabel",
                  wraplength=475, justify="left").pack(anchor="w", pady=(12, 6))

        version = updater.current_version()
        ttk.Label(outer, text="Versão " + version + "  •  Banco: " + str(DB_PATH),
                  style="Muted.TLabel", wraplength=470).pack(anchor="w", pady=(4, 0))
        ttk.Button(outer, text="Sair", command=self.close).pack(anchor="e", pady=(16, 0))

    def _auto_check_update(self):
        if not updater.is_frozen():
            self.status.set("Modo de desenvolvimento. Atualização automática disponível no executável.")
            return
        threading.Thread(target=self._check_update_worker, daemon=True).start()

    def _check_update_worker(self):
        try:
            result = updater.check_for_update()
            self.root.after(0, lambda: self._show_update_check(result))
        except Exception:
            self.root.after(0, lambda: self.status.set(
                "Não foi possível consultar atualizações agora. O sistema pode ser aberto normalmente."
            ))

    def _show_update_check(self, result):
        if result.get("available"):
            self.update_button.configure(text="Atualizar para v" + result["version"])
            self.status.set("Nova versão disponível: " + result["version"] + ".")
        else:
            self.update_button.configure(text="Verificar atualizações")
            self.status.set("Você está usando a versão mais recente (" +
                            result.get("current", updater.current_version()) + ").")

    def open_system(self):
        try:
            if self.http_server is None:
                self.http_server = create_server()
                self.server_thread = threading.Thread(
                    target=self.http_server.serve_forever,
                    name="Almox-HTTP", daemon=True
                )
                self.server_thread.start()
            webbrowser.open(APP_URL)
            self.status.set("Sistema aberto no navegador. Mantenha esta janela aberta durante o uso.")
        except OSError:
            try:
                with urlopen(APP_URL + "api/health", timeout=2):
                    webbrowser.open(APP_URL)
                    self.status.set("O servidor local já estava em execução.")
            except URLError:
                messagebox.showerror(
                    "Não foi possível iniciar",
                    "A porta local " + str(PORT) + " já está ocupada ou o servidor não respondeu."
                )
        except Exception as exc:
            messagebox.showerror("Falha ao iniciar", str(exc))

    def update_system(self):
        if not updater.is_frozen():
            messagebox.showinfo(
                "Atualização automática",
                "O botão Atualizar funciona na versão executável do Almox-Admin."
            )
            return
        self.update_button.configure(state="disabled", text="Verificando...")
        self.status.set("Consultando a versão publicada no GitHub...")
        threading.Thread(target=self._update_worker, daemon=True).start()

    def _update_worker(self):
        try:
            result = updater.check_for_update()
            if not result.get("available"):
                self.root.after(0, lambda: self._finish_no_update(result))
                return
            self.root.after(0, lambda: self.status.set("Baixando a versão " + result["version"] + "..."))
            staged = updater.download_update(result)
            self.root.after(0, lambda: self._offer_restart(staged, result))
        except Exception as exc:
            self.root.after(0, lambda: self._update_error(str(exc)))

    def _finish_no_update(self, result):
        self.update_button.configure(state="normal", text="Verificar atualizações")
        self.status.set("Nenhuma atualização disponível. Versão atual: " +
                        result.get("current", updater.current_version()) + ".")

    def _offer_restart(self, staged, result):
        self.update_button.configure(state="normal", text="Atualização baixada")
        confirm = messagebox.askyesno(
            "Atualização pronta",
            "A versão " + result["version"] +
            " foi baixada. O programa será fechado e atualizado. Continuar?"
        )
        if not confirm:
            self.status.set("Atualização baixada e aguardando aplicação.")
            return
        try:
            updater.launch_installer(staged)
            self.close()
        except Exception as exc:
            self._update_error(str(exc))

    def _update_error(self, message):
        self.update_button.configure(state="normal", text="Tentar atualizar novamente")
        self.status.set("Falha ao atualizar: " + message)
        messagebox.showerror("Atualização não concluída", message)

    def open_data_folder(self):
        path = DB_PATH.parent
        path.mkdir(parents=True, exist_ok=True)
        try:
            os.startfile(str(path))
        except Exception as exc:
            messagebox.showerror("Pasta dos dados", str(exc))

    def export_backup(self):
        if self.http_server is None:
            messagebox.showinfo("Backup", "Abra o sistema pelo botão Abrir sistema antes de exportar.")
            return
        webbrowser.open(APP_URL + "api/export")
        self.status.set("Exportação JSON solicitada no navegador.")

    def close(self):
        if self.is_closing:
            return
        self.is_closing = True
        if self.http_server is not None:
            try:
                self.http_server.shutdown()
                self.http_server.server_close()
            except Exception:
                pass
        self.root.destroy()


def main():
    root = tk.Tk()
    AlmoxLauncher(root)
    root.mainloop()


if __name__ == "__main__":
    main()
