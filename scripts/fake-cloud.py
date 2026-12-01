"""A fake Bambu cloud on loopback, for the probe.

It answers the five calls the client makes, with the shapes the client expects,
and nothing else. It exists so the sign-in, the code step, the device list and
the send can be driven in a real window without an account and without touching
Bambu: the same reason `shale-fake-printer` exists.

    python scripts/fake-cloud.py --port 8791
    SHALE_CLOUD_HOST=http://127.0.0.1:8791 SHALE_CLOUD_STORE=memory Shale.exe

Accounts: any address. Password `code` asks for an email code (123456).
Password `tfa` asks for an authenticator code (654321). Password `empty`
signs in with no printers. Anything else signs in at once. A refresh without
`Authorization: Bearer` is refused with the same 401 Bambu's gateway returns.
Tasks get ids from 700 up. Tokens are fixtures; this script does not log them.
"""

import argparse
import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

TASKS = {"next": 700}


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def _answer(self, status, payload):
        body = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _body(self):
        length = int(self.headers.get("Content-Length") or 0)
        return self.rfile.read(length) if length else b""

    def _bearer(self):
        header = self.headers.get("Authorization") or ""
        prefix = "Bearer "
        if header.startswith(prefix) and len(header) > len(prefix):
            return header[len(prefix) :]
        return ""

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/v1/user-service/my/tasks":
            return self._answer(
                200,
                {
                    "total": 1,
                    "hits": [
                        {
                            "id": 4821,
                            "title": "cube",
                            "status": 2,
                            "deviceId": "FAKE01A000000001",
                        }
                    ],
                },
            )
        if self.path in ("/v1/user-service/my/profile", "/v1/iot-service/api/user/profile"):
            return self._answer(200, {"account": "probe@example.com", "name": "Probe"})
        if self.path == "/v1/iot-service/api/user/bind":
            token = self._bearer()
            if not token or token == "access-stale":
                return self._answer(
                    401,
                    {
                        "message": "The client must authenticate itself to get the requested response."
                    },
                )
            if token == "access-empty":
                return self._answer(200, {"devices": []})
            return self._answer(
                200,
                {
                    "devices": [
                        {
                            "dev_id": "FAKE01A000000001",
                            "name": "workshop A1",
                            "dev_model_name": "A1",
                            "online": True,
                            "print_status": "IDLE",
                        },
                        {
                            "dev_id": "FAKE01A000000002",
                            "name": "attic P1S",
                            "dev_model_name": "P1S",
                            "online": True,
                            "print_status": "RUNNING",
                            "mc_percent": 37,
                        },
                        {
                            "dev_id": "FAKE01A000000003",
                            "name": "stored A1 mini",
                            "dev_model_name": "A1 mini",
                            "online": False,
                        },
                    ]
                },
            )
        return self._answer(404, {"error": f"no route for {self.path}"})

    def do_POST(self):
        raw = self._body()
        if self.path == "/v1/user-service/user/login":
            try:
                payload = json.loads(raw or b"{}")
            except json.JSONDecodeError:
                return self._answer(400, {"error": "not json"})
            if payload.get("tfaCode"):
                if payload.get("tfaCode") == "654321":
                    return self._answer(
                        200,
                        {"accessToken": "access-tfa", "refreshToken": "refresh-tfa", "expiresIn": 86400},
                    )
                return self._answer(400, {"error": "the code is wrong"})
            if "code" in payload:
                if payload["code"] == "123456":
                    return self._answer(
                        200,
                        {"accessToken": "access-1", "refreshToken": "refresh-1", "expiresIn": 86400},
                    )
                return self._answer(400, {"error": "the code is wrong"})
            if payload.get("password") == "code":
                return self._answer(200, {"loginType": "verifyCode", "tfaKey": "key-1"})
            if payload.get("password") == "tfa":
                return self._answer(200, {"loginType": "tfa", "tfaKey": "tfa-key"})
            if payload.get("password") == "empty":
                return self._answer(
                    200, {"accessToken": "access-empty", "refreshToken": "refresh-empty", "expiresIn": 86400}
                )
            return self._answer(
                200, {"accessToken": "access-1", "refreshToken": "refresh-1", "expiresIn": 86400}
            )
        if self.path == "/v1/user-service/user/sendemail/code":
            return self._answer(200, {})
        if self.path == "/v1/user-service/user/refreshtoken":
            if not self._bearer():
                return self._answer(
                    401,
                    {
                        "message": "The client must authenticate itself to get the requested response."
                    },
                )
            return self._answer(
                200, {"accessToken": "access-2", "refreshToken": "refresh-2", "expiresIn": 86400}
            )
        if self.path == "/v1/iot-service/api/user/task":
            if b'name="file"' not in raw:
                return self._answer(400, {"error": "the task had no file"})
            task = TASKS["next"]
            TASKS["next"] += 1
            return self._answer(200, {"id": task})
        return self._answer(404, {"error": f"no route for {self.path}"})


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int, default=8791)
    args = parser.parse_args()
    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"fake cloud on http://127.0.0.1:{args.port}", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
