"""Servidor local solo para pruebas: igual a `python -m http.server`, pero
envía Cache-Control: no-store para que el navegador no reutilice versiones
antiguas de los archivos durante el desarrollo.

Uso:  python scripts/devserver.py [puerto]
"""
import http.server
import os
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, max-age=0")
        super().end_headers()

    def log_message(self, fmt, *args):  # silencia el ruido en consola
        pass


if __name__ == "__main__":
    print(f"http://127.0.0.1:{PORT}/index.html  (raíz: {ROOT})")
    http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
