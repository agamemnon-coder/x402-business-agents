"""Check a Purser webhook in plain Python (3.9 or later, standard library only). Copy this file.

Purser signs every event: x-purser-signature: t=<seconds>,v1=<hex>, where v1 is HMAC-SHA256, under the secret you got
once, of "<t>.<the raw body>". This check reads the raw bytes, compares in constant time, refuses a time more than five
minutes from now in either direction, and remembers each event's id, so that one sent twice is handled once. Purser
sends an event again, with the same id and a new signature, when your answer was not a 2xx: answer 200 to one you
already handled.

An event asks you to look; it is never the truth. Read the invoice or the proposal again with your own key before you
act on it. No event approves or pays anything.

Run it: PURSER_WEBHOOK_SECRET=... python3 check.py   (listens on 127.0.0.1:8787; put your own https in front of it)
"""

import hashlib
import hmac
import json
import os
import re
import sys
import time
from http.server import BaseHTTPRequestHandler, HTTPServer

WINDOW_S = 300
MAX_BYTES = 1_000_000


class MemoryStore:
    """The event ids seen, in memory, for three days: longer than Purser keeps sending one (about 33 hours).

    More than one process, or a restart, needs the same in your database: a unique column on the event's id.
    """

    def __init__(self, keep_s=3 * 86400):
        self.keep_s = keep_s
        self.seen = {}

    def has(self, event_id, now):
        return self.seen.get(event_id, 0) > now

    def add(self, event_id, now):
        self.seen = {k: until for k, until in self.seen.items() if until > now}
        self.seen[event_id] = now + self.keep_s


def check_purser_event(raw_body, signature, secret, store=None, now=None):
    """(event, None) when this is Purser's and new; else (None, why), or (event, "replay") for one you already handled."""
    if not secret:
        raise ValueError("no webhook secret is set")
    now = time.time() if now is None else now
    if not signature:
        return None, "no signature"
    m = re.fullmatch(r"t=([0-9]{1,12}),v1=([0-9a-f]{64})", signature)
    if not m:
        return None, "a signature that does not read"
    want = hmac.new(secret.encode(), m.group(1).encode() + b"." + raw_body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(want, m.group(2)):
        return None, "a signature that is not Purser's"
    if abs(now - int(m.group(1))) > WINDOW_S:
        return None, "too old"
    try:
        event = json.loads(raw_body.decode("utf-8"))
    except ValueError:
        return None, "a body that does not read"
    if not isinstance(event, dict) or not isinstance(event.get("id"), str) or not isinstance(event.get("type"), str):
        return None, "a body that does not read"
    if store is not None and store.has(event["id"], now):
        return event, "replay"
    return event, None


def handler(secret, handle, store):
    class Webhook(BaseHTTPRequestHandler):
        def answer(self, status, text):
            self.send_response(status)
            self.end_headers()
            self.wfile.write(text.encode())

        def do_POST(self):
            length = self.headers.get("content-length", "")
            if not length.isdigit():
                return self.answer(411, "length required\n")
            if int(length) > MAX_BYTES:
                return self.answer(413, "too large\n")
            event, why = check_purser_event(self.rfile.read(int(length)), self.headers.get("x-purser-signature"), secret, store)
            if why == "replay":
                return self.answer(200, "seen\n")
            if why:
                return self.answer(400, "refused\n")
            try:
                handle(event)
            except Exception:
                return self.answer(500, "try again\n")  # Purser sends it again.
            store.add(event["id"], time.time())
            return self.answer(200, "ok\n")

    return Webhook


if __name__ == "__main__":
    key = os.environ.get("PURSER_WEBHOOK_SECRET", "")
    if not key:
        sys.exit("Set PURSER_WEBHOOK_SECRET to the secret Purser showed you once.")
    print("listening on http://127.0.0.1:8787")
    HTTPServer(("127.0.0.1", 8787), handler(key, lambda e: print(e["type"], e["id"]), MemoryStore())).serve_forever()
