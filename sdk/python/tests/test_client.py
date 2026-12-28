"""The Python client against a local mock of Purser Cloud (standard library only; no network beyond 127.0.0.1).

Run: python3 sdk/python/tests/test_client.py
"""

import hashlib
import hmac
import json
import os
import sys
import threading
import unittest
import urllib.parse
from http.server import BaseHTTPRequestHandler, HTTPServer

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from purser_client import OPERATIONS, Purser, PurserError, verify_webhook  # noqa: E402

KEY = "pck_test_not-a-real-key"
PROPOSAL = {"id": "P-0001", "kind": "invoice_payment", "status": "PENDING_APPROVAL", "terms_sha256": "a" * 64, "facts": [["Amount", "EUR 1309.00"]], "warnings": []}


def _inv(i):
    return {"id": i, "version": 1}


#: Paging cases for invoices(): each case's pages by the cursor asked for ("" for none).
PAGING = {
    "paging-two": {"": {"items": [_inv("AP-0001")], "next_cursor": "c1"}, "c1": {"items": [_inv("AP-0002")], "next_cursor": None}},
    "paging-empty": {"": {"items": [], "next_cursor": None}},
    "paging-repeat": {"": {"items": [_inv("AP-0001")], "next_cursor": "c1"}, "c1": {"items": [_inv("AP-0001")], "next_cursor": "c1"}},
    "paging-loop": {"": {"items": [_inv("AP-0001")], "next_cursor": "c1"}, "c1": {"items": [_inv("AP-0002")], "next_cursor": "c2"}, "c2": {"items": [_inv("AP-0003")], "next_cursor": "c1"}},
    "paging-same-page": {"": {"items": [_inv("AP-0001")], "next_cursor": "c1"}, "c1": {"items": [_inv("AP-0001")], "next_cursor": "c2"}},
}


class Mock(BaseHTTPRequestHandler):
    seen = []
    #: The Idempotency-Key of each POST, in order (None when it carried none).
    keys = []
    #: How many times each flaky path was asked: the first answer is a 503, the next ones succeed.
    flaky = {}
    #: The Content-Type and body of each POST, in order.
    bodies = []

    def log_message(self, *_):
        pass

    def _send(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        if status == 503:
            self.send_header("retry-after", "0")
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _route(self, method):
        Mock.seen.append((method, self.path, self.headers.get("authorization")))
        if self.headers.get("authorization") != f"Bearer {KEY}":
            return self._send(401, {"error": "sign in, or send an API key as Authorization: Bearer", "code": "unauthorized"})
        p = self.path
        if method == "POST":
            Mock.keys.append(self.headers.get("idempotency-key"))
            n = int(self.headers.get("content-length") or 0)
            Mock.bodies.append((self.headers.get("content-type"), self.rfile.read(n).decode("utf-8") if n else None))
        if method == "POST" and p.split("?")[0] == "/v1/engine/shadow":
            return self._send(200, {"report": {"format": "purser.shadow/v1", "summary": {"rows": 1, "refused": 0}}})
        if method == "GET" and p == "/v1/engine/proposals/P-0001/dossier":
            return self._send(200, {"dossier": {"format": "purser.payment-dossier/v1", "payment": {"proposal_id": "P-0001"}}})
        if method == "GET" and p == "/v1/engine/proposals/P-0001/bank-file":
            return self._send(403, {"error": "a key never approves: approving is a signed-in CFO's passkey over the exact terms", "code": "forbidden"})
        if p in ("/v1/engine/invoices/AP-0503/pay", "/v1/engine/proposals/P-0503"):
            Mock.flaky[p] = Mock.flaky.get(p, 0) + 1
            return self._send(503, {"error": "busy", "code": "busy"}) if Mock.flaky[p] == 1 else self._send(200, {"proposal": PROPOSAL})
        if method == "GET" and p.startswith("/v1/headless/asks/"):
            Mock.flaky[p] = Mock.flaky.get(p, 0) + 1
            return self._ask(p.rsplit("/", 1)[1], Mock.flaky[p])
        if method == "GET" and p == "/v1/me":
            return self._send(200, {"tenant": {"id": "t1", "name": "Northwind"}, "kind": "key", "scopes": ["read", "propose"], "role": None})
        if method == "GET" and (p == "/v1/invoices" or p.startswith("/v1/invoices?")):
            # status=paging-<case>: the pages of one paging case (test_paging), keyed by the cursor asked for.
            q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(p).query))
            if q.get("status", "").startswith("paging-"):
                page = PAGING[q["status"]].get(q.get("cursor", ""))
                return self._send(200, page) if page else self._send(404, {"error": "no such cursor", "code": "not_found"})
            if "cursor=AP-0001" in p:
                return self._send(200, {"items": [{"id": "AP-0002", "version": 1}], "next_cursor": None})
            return self._send(200, {"items": [{"id": "AP-0001", "version": 1, "vendor": "Bergtex", "total": "1309.00", "currency": "EUR"}], "next_cursor": "AP-0001"})
        if method == "GET" and p == "/v1/invoices/AP-0001":
            return self._send(200, {"id": "AP-0001", "version": 1, "earlier_versions": []})
        if method == "GET" and p == "/v1/engine/invoices":
            return self._send(200, {"items": [{"id": "AP-0001", "status": "ready", "payable": True, "vendor": "Bergtex", "currency": "EUR", "total": "1309.00", "proposal": None}]})
        if method == "POST" and p == "/v1/engine/invoices/AP-0001/pay":
            return self._send(200, {"proposal": PROPOSAL})
        if method == "POST" and p == "/v1/engine/invoices/AP-0009/pay":
            return self._send(409, {"error": "AP-0009 is held for a person", "code": "conflict"})
        if method == "GET" and p == "/v1/engine/proposals/P-0001":
            return self._send(200, {"proposal": PROPOSAL})
        return self._send(404, {"error": "no such route", "code": "not_found"})

    def _ask(self, which, n):
        """hk_paid: waiting, filed, then paid. hk_wait: waits for ever. hk_no: rejected. hk_limit: filed, pays nothing."""
        pay = lambda s, paid: {"proposal_id": "P-0001", "status": s, "status_words": s, "paid": paid}  # noqa: E731
        a = {"id": which, "kind": "payment", "status": "waiting", "executed": False, "payment": None}
        if which == "hk_paid" and n > 1:
            a = {**a, "status": "filed", "payment": pay("unknown", None) if n == 2 else pay("waiting_for_cfo", False) if n == 3 else pay("paid", True)}
        if which == "hk_cancel":
            a = {**a, "status": "filed", "payment": pay("being_paid", False) if n == 1 else pay("cancelled", False)}
        if which == "hk_no":
            a["status"] = "rejected"
        if which == "hk_limit":
            a.update(kind="limit_change", status="filed")
        return self._send(200, {"ask": a}) if which != "hk_none" else self._send(404, {"error": "no such ask", "code": "not_found"})

    def do_GET(self):
        self._route("GET")

    def do_POST(self):
        self._route("POST")


class ClientTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = HTTPServer(("127.0.0.1", 0), Mock)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()

    def setUp(self):
        Mock.seen = []
        Mock.keys = []
        Mock.flaky = {}
        Mock.bodies = []
        self.p = Purser(self.base, KEY)

    def test_the_v1_7_reads_dossier_shadow_mode_and_the_bank_file(self):
        self.assertEqual(self.p.get_payment_dossier("P-0001")["payment"]["proposal_id"], "P-0001")
        report = self.p.run_shadow_mode("supplier,amount\nBergtex,1850.00\n", alone_limit="2000.00")
        self.assertEqual(report["summary"]["rows"], 1)
        self.assertIn(("POST", "/v1/engine/shadow?alone_limit=2000.00", f"Bearer {KEY}"), Mock.seen)
        self.assertEqual(Mock.bodies, [("text/csv", "supplier,amount\nBergtex,1850.00\n")])
        with self.assertRaises(ValueError):
            self.p.run_shadow_mode("x", alone_limit="2k")
        with self.assertRaises(ValueError):
            self.p.run_shadow_mode("  ")
        # The bank file is the CFO's alone: every key is refused.
        with self.assertRaises(PurserError) as e:
            self.p.get_bank_file("P-0001")
        self.assertEqual((e.exception.status, e.exception.code), (403, "forbidden"))

    def test_waits_for_an_ask_and_only_reads(self):
        self.assertIs(self.p.wait_for_ask("hk_paid", every=0.01)["payment"]["paid"], True)
        self.assertEqual(self.p.wait_for_ask("hk_no", every=0.01)["status"], "rejected")
        self.assertEqual(self.p.wait_for_ask("hk_cancel", timeout=5, every=0.01)["payment"]["status"], "cancelled")
        self.assertEqual(self.p.wait_for_ask("hk_limit", every=0.01)["status"], "filed")
        with self.assertRaises(PurserError) as e:
            self.p.wait_for_ask("hk_wait", timeout=0.05, every=0.01)
        self.assertEqual(e.exception.code, "wait_timeout")
        with self.assertRaises(PurserError) as e:
            self.p.wait_for_ask("hk_none", every=0.01)
        self.assertEqual(e.exception.status, 404)
        self.assertEqual({m for m, _, _ in Mock.seen}, {"GET"})

    def test_verify_webhook(self):
        body, secret, t = b'{"event":"payment.paid"}', "whsec_test_not_a_real_one", 1766570400
        sig = lambda b=body, at=t, s=secret: f"t={at},v1={hmac.new(s.encode(), str(at).encode() + b'.' + b, hashlib.sha256).hexdigest()}"  # noqa: E731
        self.assertTrue(verify_webhook(body, sig(), secret, now=t + 60))
        self.assertTrue(verify_webhook(body.decode(), sig(), secret, now=t + 60))
        for b, h, s, now in [(body + b" ", sig(), secret, t), (body, sig(), "another", t), (body, None, secret, t), (body, "", secret, t), (body, "v1=ab", secret, t), (body, sig() + "\n", secret, t),
                             (body, sig().replace("t=1", "t=2"), secret, t), (body, sig(), "", t), (body, sig(), secret, t + 301), (body, sig(), secret, t - 301), (body, sig(), secret, float("nan"))]:
            self.assertFalse(verify_webhook(b, h, s, now=now), (h, now))

    def test_quickstart(self):
        self.assertEqual(self.p.me()["scopes"], ["read", "propose"])
        page = self.p.list_invoices(status="ready", limit=1)
        self.assertEqual(page["items"][0]["id"], "AP-0001")
        self.assertEqual([i["id"] for i in self.p.invoices()], ["AP-0001", "AP-0002"])
        self.assertEqual(self.p.get_invoice("AP-0001")["id"], "AP-0001")
        self.assertTrue(self.p.list_payable_invoices()[0]["payable"])
        out = self.p.propose_payment("AP-0001")
        self.assertEqual(out["proposal"]["status"], "PENDING_APPROVAL")
        self.assertEqual(self.p.get_proposal("P-0001")["status"], "PENDING_APPROVAL")
        self.assertIn(("POST", "/v1/engine/invoices/AP-0001/pay", f"Bearer {KEY}"), Mock.seen)
        self.assertIn(("GET", "/v1/invoices?status=ready&limit=1", f"Bearer {KEY}"), Mock.seen)

    def _collect(self, case):
        """The ids invoices() yields for a paging case, and the error it raised (at most 10: a loop must not hang the test)."""
        ids = []
        try:
            for i in self.p.invoices(status=case, limit=1):
                ids.append(i["id"])
                if len(ids) >= 10:
                    break
        except PurserError as e:
            return ids, e
        return ids, None

    def test_paging_reads_the_next_page_and_stops_at_the_end(self):
        self.assertEqual(self._collect("paging-two"), (["AP-0001", "AP-0002"], None))
        self.assertEqual([p for _, p, _ in Mock.seen], ["/v1/invoices?status=paging-two&limit=1", "/v1/invoices?status=paging-two&limit=1&cursor=c1"])
        self.assertEqual(self._collect("paging-empty"), ([], None))

    def test_paging_refuses_a_repeated_cursor_before_yielding_that_page(self):
        ids, e = self._collect("paging-repeat")
        self.assertEqual(ids, ["AP-0001"])
        self.assertIsNotNone(e)
        self.assertEqual(e.code, "repeated_cursor")
        self.assertIn('cursor "c1" again', str(e))
        ids, e = self._collect("paging-loop")
        self.assertEqual((ids, e and e.code), (["AP-0001", "AP-0002"], "repeated_cursor"))

    def test_paging_refuses_the_same_page_under_a_new_cursor(self):
        ids, e = self._collect("paging-same-page")
        self.assertEqual((ids, e and e.code), (["AP-0001"], "repeated_page"))

    def test_errors_carry_status_and_code(self):
        with self.assertRaises(PurserError) as e:
            self.p.propose_payment("AP-0009")
        self.assertEqual((e.exception.status, e.exception.code), (409, "conflict"))
        with self.assertRaises(PurserError) as e:
            Purser(self.base, "pck_wrong").me()
        self.assertEqual(e.exception.status, 401)

    def test_never_approves(self):
        # The one name with the word in it reads the log of approvals.
        self.assertEqual([n for n in dir(Purser) if "approv" in n.lower()], ["get_approval_log"])
        self.assertEqual(OPERATIONS["getApprovalLog"], ("GET", "/v1/engine/approval-log"))
        self.assertFalse([op for op, (_, path) in OPERATIONS.items() if "approve" in path or "approve" in op.lower()])

    def test_reads_the_approval_log_page_by_page(self):
        asked = []
        self.p._call = lambda op, **k: asked.append((op, k)) or {"head": None, "entries": [], "next": None}
        self.assertEqual(self.p.get_approval_log(after=40, limit=20, proofs=True)["next"], None)
        self.p.get_approval_log()
        self.assertEqual(asked, [("getApprovalLog", {"query": {"after": 40, "limit": 20, "proofs": 1}}), ("getApprovalLog", {"query": {"after": None, "limit": None, "proofs": None}})])
        for bad in ({"after": -1}, {"limit": "20"}, {"after": True}):
            with self.assertRaises(ValueError):
                self.p.get_approval_log(**bad)

    def test_refuses_bad_input_and_hides_the_key(self):
        with self.assertRaises(ValueError):
            Purser("http://purser.example.com", KEY)
        with self.assertRaises(ValueError):
            Purser("https://purser.example.com", "")
        with self.assertRaises(ValueError):
            self.p.get_proposal("../keys")
        self.assertNotIn(KEY, repr(self.p))
        self.assertEqual(Purser.from_env({"PURSER_URL": self.base, "PURSER_API_KEY": KEY}).me()["kind"], "key")
        self.assertEqual(Purser.from_env({"PURSER_BASE_URL": self.base, "PURSER_API_KEY": KEY}).me()["kind"], "key")

    def test_every_post_carries_an_idempotency_key_and_is_tried_again_under_it(self):
        self.assertEqual(self.p.propose_payment("AP-0503")["proposal"]["id"], "P-0001")
        self.assertEqual(len(Mock.keys), 2)
        self.assertRegex(Mock.keys[0], r"^[0-9a-f-]{36}$")
        self.assertEqual(Mock.keys[1], Mock.keys[0])
        self.p.propose_payment("AP-0001")
        self.p.propose_payment("AP-0001", idempotency_key="order-4711")
        self.assertNotEqual(Mock.keys[2], Mock.keys[0])
        self.assertEqual(Mock.keys[3], "order-4711")
        with self.assertRaises(ValueError):
            self.p.propose_payment("AP-0001", idempotency_key="has spaces")

    def test_without_a_key_a_post_is_never_tried_again(self):
        with self.assertRaises(PurserError) as e:
            Purser(self.base, KEY, idempotency_keys=False).propose_payment("AP-0503")
        self.assertEqual(e.exception.status, 503)
        self.assertEqual(Mock.keys, [None])

    def test_a_read_is_tried_again_after_a_5xx(self):
        self.assertEqual(self.p.get_proposal("P-0503")["id"], "P-0001")
        self.assertEqual(Mock.flaky["/v1/engine/proposals/P-0503"], 2)
        Mock.flaky = {}
        with self.assertRaises(PurserError):
            Purser(self.base, KEY, retries=0).get_proposal("P-0503")


if __name__ == "__main__":
    unittest.main()
