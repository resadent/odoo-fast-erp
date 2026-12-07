#!/usr/bin/env python3
"""
Odoo FastERP - Servidor ligero y proxy JSON-RPC + Odoo 19 JSON-2 (cero dependencias externas).
Uso: python3 server.py [--port 8068]
"""
import argparse
import http.server
import json
import random
import urllib.error
import urllib.request
from pathlib import Path

PUBLIC_DIR = Path(__file__).resolve().parent / "public"


class FastERPHandler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(PUBLIC_DIR), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def _send_json(self, status_code: int, payload: bytes):
        self.send_response(status_code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def _forward(self, url: str, body_bytes: bytes, extra_headers=None):
        headers = {"Content-Type": "application/json; charset=utf-8"}
        if extra_headers:
            headers.update(extra_headers)
        req = urllib.request.Request(url, data=body_bytes, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                self._send_json(resp.status, resp.read())
        except urllib.error.HTTPError as exc:
            err_raw = exc.read()
            if err_raw:
                self._send_json(exc.code, err_raw)
            else:
                body = json.dumps({"message": f"Odoo HTTP {exc.code}: {exc}"}).encode("utf-8")
                self._send_json(exc.code, body)
        except Exception as exc:
            body = json.dumps({"error": {"message": f"Error conectando con Odoo: {exc}"}}).encode("utf-8")
            self._send_json(502, body)

    def do_GET(self):
        if self.path == "/api/health":
            self._send_json(200, b'{"ok":true,"runtime":"python3","odoo19":true}')
            return
        super().do_GET()

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            self._send_json(400, b'{"error":{"message":"JSON invalido"}}')
            return

        if self.path == "/api/odoo/jsonrpc":
            odoo_url = str(data.get("odooUrl", "")).rstrip("/")
            if not odoo_url:
                self._send_json(400, b'{"error":{"message":"Falta odooUrl"}}')
                return
            rpc_body = json.dumps({
                "jsonrpc": "2.0",
                "method": "call",
                "params": data.get("params", {}),
                "id": data.get("id") or random.randint(1, 999999),
            }).encode("utf-8")
            self._forward(f"{odoo_url}/jsonrpc", rpc_body)
            return

        if self.path == "/api/odoo/json2":
            odoo_url = str(data.get("odooUrl", "")).rstrip("/")
            model = str(data.get("model", "")).strip()
            method = str(data.get("method", "")).strip()
            db = str(data.get("db", "")).strip()
            api_key = str(data.get("apiKey", "")).strip()
            if not odoo_url or not model or not method:
                self._send_json(400, b'{"message":"Faltan odooUrl, model o method"}')
                return
            headers = {"Authorization": f"bearer {api_key}"}
            if db:
                headers["X-Odoo-Database"] = db
            body_bytes = json.dumps(data.get("body") or {}).encode("utf-8")
            self._forward(f"{odoo_url}/json/2/{model}/{method}", body_bytes, headers)
            return

        self._send_json(404, b'{"error":{"message":"Endpoint no encontrado"}}')


def main():
    parser = argparse.ArgumentParser(description="Odoo FastERP Server")
    parser.add_argument("--port", type=int, default=8068)
    parser.add_argument("--host", default="127.0.0.1")
    args = parser.parse_args()

    server = http.server.ThreadingHTTPServer((args.host, args.port), FastERPHandler)
    print(f"Odoo FastERP escuchando en http://{args.host}:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
