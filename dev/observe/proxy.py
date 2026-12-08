#!/usr/bin/env python3
"""Logging pass-through proxy for an OpenAI-compatible endpoint (Ollama).

Listens on 0.0.0.0:PORT, forwards every request to UPSTREAM unchanged, and appends one JSON
line per exchange to LOG: time, method, path, request body (parsed JSON when possible) and the
raw response body. Holds no credentials and adds none. Stdlib only.

    python3 proxy.py --port 11435 --upstream http://127.0.0.1:11434 --log ../../traces/observations/run.jsonl
"""
import argparse, json, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=11435)
    ap.add_argument("--upstream", default="http://127.0.0.1:11434")
    ap.add_argument("--log", required=True)
    a = ap.parse_args()

    class H(BaseHTTPRequestHandler):
        def _go(self):
            n = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(n) if n else b""
            headers = {k: v for k, v in self.headers.items()
                       if k.lower() not in ("host", "content-length", "authorization", "accept-encoding")}
            req = urllib.request.Request(a.upstream + self.path, data=body or None,
                                         headers=headers, method=self.command)
            try:
                with urllib.request.urlopen(req, timeout=600) as r:
                    status, rh, out = r.status, r.headers, r.read()
            except urllib.error.HTTPError as e:
                status, rh, out = e.code, e.headers, e.read()
            try:
                parsed = json.loads(body) if body else None
            except ValueError:
                parsed = body.decode("utf-8", "replace")
            with open(a.log, "a") as f:
                f.write(json.dumps({"t": time.strftime("%Y-%m-%dT%H:%M:%S%z"), "method": self.command,
                                    "path": self.path, "status": status, "request": parsed,
                                    "response_raw": out.decode("utf-8", "replace")}) + "\n")
            self.send_response(status)
            for k, v in rh.items():
                if k.lower() not in ("transfer-encoding", "content-length", "connection"):
                    self.send_header(k, v)
            self.send_header("Content-Length", str(len(out)))
            self.end_headers()
            self.wfile.write(out)
        do_GET = do_POST = _go
        def log_message(self, *args):
            pass

    print(f"proxy :{a.port} -> {a.upstream}, logging to {a.log}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", a.port), H).serve_forever()

if __name__ == "__main__":
    main()
