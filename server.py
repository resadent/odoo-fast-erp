#!/usr/bin/env python3
"""
FastERP - Servidor ligero y proxy para Odoo (JSON-RPC / JSON-2) y FacturaScripts (API v3).
Uso: python3 server.py [--port 8068]
"""
import argparse
import base64
import http.server
import json
import random
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

PUBLIC_DIR = Path(__file__).resolve().parent / "public"
CONFIG_INI_PATH = Path(__file__).resolve().parent / "config.ini"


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

    def _forward(self, url: str, body_bytes: bytes | None, extra_headers=None, method: str = "POST"):
        headers = {}
        if body_bytes is not None:
            headers["Content-Type"] = "application/json; charset=utf-8"
        if extra_headers:
            headers.update(extra_headers)
        req = urllib.request.Request(url, data=body_bytes, headers=headers, method=method)
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                self._send_json(resp.status, resp.read())
        except urllib.error.HTTPError as exc:
            err_raw = exc.read()
            if err_raw:
                self._send_json(exc.code, err_raw)
            else:
                body = json.dumps({"message": f"HTTP {exc.code}: {exc}"}).encode("utf-8")
                self._send_json(exc.code, body)
        except Exception as exc:
            body = json.dumps({"error": {"message": f"Error conectando con servidor remoto: {exc}"}}).encode("utf-8")
            self._send_json(502, body)

    def do_GET(self):
        if self.path == "/api/health":
            self._send_json(200, b'{"ok":true,"runtime":"python3","odoo19":true,"facturascripts":true}')
            return
        if self.path == "/api/config/ini":
            try:
                exists = CONFIG_INI_PATH.is_file()
                content = CONFIG_INI_PATH.read_text(encoding="utf-8") if exists else ""
                payload = json.dumps({"exists": exists, "path": str(CONFIG_INI_PATH), "content": content}).encode("utf-8")
                self._send_json(200, payload)
            except Exception as exc:
                payload = json.dumps({"error": {"message": f"Error leyendo config.ini: {exc}"}}).encode("utf-8")
                self._send_json(500, payload)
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

        if self.path == "/api/config/ini":
            try:
                ini_content = str(data.get("content", ""))
                CONFIG_INI_PATH.write_text(ini_content, encoding="utf-8")
                payload = json.dumps({"ok": True, "path": str(CONFIG_INI_PATH)}).encode("utf-8")
                self._send_json(200, payload)
            except Exception as exc:
                payload = json.dumps({"error": {"message": f"Error guardando config.ini: {exc}"}}).encode("utf-8")
                self._send_json(500, payload)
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

        if self.path == "/api/facturascripts/request":
            fs_url = str(data.get("fsUrl", "")).strip().rstrip("/")
            if fs_url.endswith("/api/3"):
                fs_url = fs_url[:-6].rstrip("/")
            endpoint = str(data.get("endpoint", "")).strip().lstrip("/")
            http_method = str(data.get("method", "GET")).strip().upper() or "GET"
            api_key = str(data.get("apiKey", "")).strip()
            if not fs_url or not endpoint:
                self._send_json(400, b'{"error":{"message":"Faltan fsUrl o endpoint"}}')
                return

            target_url = f"{fs_url}/api/3/{endpoint}"
            query = data.get("query")
            if isinstance(query, dict):
                q_pairs = []
                for k, v in query.items():
                    if v is None:
                        continue
                    q_pairs.append((str(k), json.dumps(v) if isinstance(v, (dict, list)) else str(v)))
                if q_pairs:
                    target_url += "?" + urllib.parse.urlencode(q_pairs)

            headers = {"Token": api_key, "Accept": "application/json"}
            body_bytes = None
            if http_method in ("POST", "PUT", "PATCH"):
                form = data.get("form")
                f_pairs = []
                if isinstance(form, dict):
                    for k, v in form.items():
                        if v is None:
                            continue
                        if isinstance(v, (dict, list)):
                            f_pairs.append((str(k), json.dumps(v)))
                        elif isinstance(v, bool):
                            f_pairs.append((str(k), "1" if v else "0"))
                        else:
                            f_pairs.append((str(k), str(v)))
                body_bytes = urllib.parse.urlencode(f_pairs).encode("utf-8")
                headers["Content-Type"] = "application/x-www-form-urlencoded; charset=utf-8"

            self._forward(target_url, body_bytes, headers, method=http_method)
            return

        if self.path == "/api/facturascripts/export":
            fs_url = str(data.get("fsUrl", "")).strip().rstrip("/")
            if fs_url.endswith("/api/3"):
                fs_url = fs_url[:-6].rstrip("/")
            endpoint = str(data.get("endpoint", "")).strip().lstrip("/")
            api_key = str(data.get("apiKey", "")).strip()
            if not fs_url or not endpoint:
                self._send_json(400, b'{"error":{"message":"Faltan fsUrl o endpoint"}}')
                return

            target_url = f"{fs_url}/api/3/{endpoint}"
            query = data.get("query")
            if isinstance(query, dict):
                q_pairs = []
                for k, v in query.items():
                    if v is None:
                        continue
                    q_pairs.append((str(k), json.dumps(v) if isinstance(v, (dict, list)) else str(v)))
                if q_pairs:
                    target_url += "?" + urllib.parse.urlencode(q_pairs)

            req = urllib.request.Request(target_url, headers={"Token": api_key}, method="GET")
            try:
                with urllib.request.urlopen(req, timeout=25) as resp:
                    raw_bytes = resp.read()
                    ct = resp.headers.get("Content-Type", "application/pdf")
                    payload = json.dumps({
                        "contentType": ct,
                        "base64": base64.b64encode(raw_bytes).decode("ascii"),
                    }).encode("utf-8")
                    self._send_json(200, payload)
            except urllib.error.HTTPError as exc:
                err_raw = exc.read()
                if err_raw:
                    self._send_json(exc.code, err_raw)
                else:
                    body = json.dumps({"error": {"message": f"FacturaScripts HTTP {exc.code}: {exc}"}}).encode("utf-8")
                    self._send_json(exc.code, body)
            except Exception as exc:
                body = json.dumps({"error": {"message": f"Error descargando PDF de FacturaScripts: {exc}"}}).encode("utf-8")
                self._send_json(502, body)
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
