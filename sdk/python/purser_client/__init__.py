"""Purser's Python client: read the books, propose an invoice's payment, read a proposal's status.

Also, since 1.7.1: a payment's authorisation dossier, its bank file (the CFO's alone: every key is refused), and shadow
mode, the back-test of past paid invoices.

Standard library only (urllib). Its operations are those of openapi/purser.yaml; test/sdk-python.test.ts checks each
one against the document. Installed as the distribution purser-client (sdk/python/pyproject.toml), imported as
purser_client: the name "purser" on PyPI is an unrelated project that installs its own top-level "purser" package.

What it cannot do, on purpose: approve. Approving a payment is a signed-in person's passkey over the exact terms, in
Purser Cloud; the API refuses every key there, and this client has no method for it.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import random
import re
import time
import uuid
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Dict, Iterator, List, Optional

__all__ = ["Purser", "PurserError", "OPERATIONS", "verify_webhook"]
__version__ = "2.0.0"

#: The operations this client calls, by OpenAPI operationId: (method, path).
OPERATIONS: Dict[str, tuple] = {
    "getMe": ("GET", "/v1/me"),
    "listInvoices": ("GET", "/v1/invoices"),
    "getInvoice": ("GET", "/v1/invoices/{id}"),
    "listPayableInvoices": ("GET", "/v1/engine/invoices"),
    "proposePayment": ("POST", "/v1/engine/invoices/{id}/pay"),
    "getProposal": ("GET", "/v1/engine/proposals/{id}"),
    "getBankFile": ("GET", "/v1/engine/proposals/{id}/bank-file"),
    "getPaymentDossier": ("GET", "/v1/engine/proposals/{id}/dossier"),
    "runShadowMode": ("POST", "/v1/engine/shadow"),
    "getKeyLog": ("GET", "/v1/engine/keylog"),
    "getApprovalLog": ("GET", "/v1/engine/approval-log"),
    # Headless Purser (13 Dec 2026): an AI asks, the CFO decides. None of these approves.
    "proposeHeadlessAsk": ("POST", "/v1/headless/asks"),
    "listHeadlessAsks": ("GET", "/v1/headless/asks"),
    "getHeadlessAsk": ("GET", "/v1/headless/asks/{id}"),
    "talk": ("POST", "/v1/talk"),
    "getDailyBrief": ("GET", "/v1/headless/brief"),
}

_LOCAL = {"localhost", "127.0.0.1", "::1"}
_ID = re.compile(r"^[A-Za-z0-9_.:-]{1,120}$")
_KEY = re.compile(r"^[\x21-\x7e]{1,255}$")


def _retryable(status: int) -> bool:
    """Whether an answer is worth asking again: too many requests, or the server's fault."""
    return status == 429 or 500 <= status <= 599


def _delay(attempt: int, retry_after: Optional[str]) -> float:
    """Seconds before retry n (1 for the first): Retry-After in seconds when given (at most a minute), else backoff with jitter."""
    v = (retry_after or "").strip()
    if v.isdigit():
        return min(int(v), 60)
    base = min(0.5 * 2 ** (attempt - 1), 8.0)
    return base / 2 + random.random() * base / 2


_SIGNATURE = re.compile(r"t=([0-9]{1,12}),v1=([0-9a-f]{64})")


def verify_webhook(raw_body: Any, signature: Optional[str], secret: str, now: Optional[float] = None, tolerance: float = 300) -> bool:
    """Whether a webhook is from your Purser.

    raw_body: the body exactly as it came (bytes, or its text), before any JSON parsing. signature: the
    x-purser-signature header, "t=<seconds>,v1=<HMAC-SHA256 hex of t.body>". secret: your webhook's. False for a changed
    byte, a header that is missing or does not read, another secret, or a time more than five minutes off; compared in
    constant time. True says who sent it, not that anything is approved or paid now: read the ask or the proposal before
    you act, and ignore an event you had before.
    """
    m = _SIGNATURE.fullmatch(signature or "")
    if not m or not secret:
        return False
    at = time.time() if now is None else now
    if not abs(at - int(m.group(1))) <= tolerance:
        return False
    body = raw_body.encode("utf-8") if isinstance(raw_body, str) else bytes(raw_body)
    want = hmac.new(secret.encode("utf-8"), m.group(1).encode("ascii") + b"." + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(want, m.group(2))


class PurserError(Exception):
    """An answer that was not 2xx (the API's sentence for a person and its stable code for a program), or a 2xx answer
    the client cannot use: not_json, or repeated_cursor and repeated_page while paging (invoices())."""

    def __init__(self, status: int, code: str, message: str, retry_after: Optional[str] = None) -> None:
        super().__init__(message)
        self.retry_after = retry_after
        self.status = status
        self.code = code


class Purser:
    """A client for one company's Purser Cloud.

    base_url: your Purser Cloud (https; http only for localhost).
    api_key: an API key (pck_...) from the environment, never from code. read to read; read and propose to file payments.
    retries: how many more times a request is tried after a 429 or a 5xx (2 by default): a read always, a POST only when
        it carries an Idempotency-Key, so the server files it once.
    idempotency_keys: whether each POST carries an Idempotency-Key (a new random UUID, or the call's own): True by
        default. False: no key, and a POST is never tried again.
    """

    def __init__(self, base_url: str, api_key: str, timeout: float = 30.0, retries: int = 2, idempotency_keys: bool = True) -> None:
        url = urllib.parse.urlsplit(base_url)
        if not (url.scheme == "https" or (url.scheme == "http" and url.hostname in _LOCAL)) or not url.netloc:
            raise ValueError("base_url must be https (http only for localhost)")
        if not api_key:
            raise ValueError("api_key is empty: read it from the environment (PURSER_API_KEY)")
        self._base = f"{url.scheme}://{url.netloc}"
        self._key = api_key
        self._timeout = timeout
        if not isinstance(retries, int) or retries < 0:
            raise ValueError("retries must be a whole number, 0 or more")
        self._retries = retries
        self._idempotency_keys = idempotency_keys

    def __repr__(self) -> str:  # never the key
        return f"Purser({self._base!r})"

    @classmethod
    def from_env(cls, env: Optional[Dict[str, str]] = None) -> "Purser":
        """A client from PURSER_BASE_URL (or PURSER_URL) and PURSER_API_KEY."""
        e = os.environ if env is None else env
        return cls(e.get("PURSER_BASE_URL") or e.get("PURSER_URL") or "", e.get("PURSER_API_KEY", ""))

    def _call(self, op: str, id: Optional[str] = None, query: Optional[Dict[str, Any]] = None, idempotency_key: Optional[str] = None,
              body: Optional[bytes] = None, content_type: Optional[str] = None) -> Any:
        method, path = OPERATIONS[op]
        if "{id}" in path:
            if not id or not _ID.match(id):
                raise ValueError(f"{op} needs an id like AP-0004 or P-0009")
            path = path.replace("{id}", urllib.parse.quote(id, safe=""))
        q = {k: str(v) for k, v in (query or {}).items() if v is not None}
        url = self._base + path + (f"?{urllib.parse.urlencode(q)}" if q else "")
        headers = {"authorization": f"Bearer {self._key}", "accept": "application/json", "user-agent": f"purser-python/{__version__}"}
        if body is not None and content_type:
            headers["content-type"] = content_type
        key = None
        if method == "POST":
            key = idempotency_key if idempotency_key is not None else (str(uuid.uuid4()) if self._idempotency_keys else None)
            if key is not None:
                if not _KEY.match(key):
                    raise ValueError("idempotency_key is 1 to 255 printable characters without spaces")
                headers["idempotency-key"] = key
        # A read, or a POST under its Idempotency-Key (every try the same key), is tried again after a 429 or a 5xx.
        tries = self._retries + 1 if method == "GET" or key is not None else 1
        attempt = 0
        while True:
            attempt += 1
            req = urllib.request.Request(url, data=body, method=method, headers=headers)
            try:
                with urllib.request.urlopen(req, timeout=self._timeout) as res:
                    text = res.read().decode("utf-8")
                break
            except urllib.error.HTTPError as e:
                raw = e.read().decode("utf-8", "replace")
                if attempt < tries and _retryable(e.code):
                    time.sleep(_delay(attempt, e.headers.get("retry-after")))
                    continue
                try:
                    body = json.loads(raw)
                except ValueError:
                    body = {}
                raise PurserError(e.code, body.get("code", "error"), body.get("error", f"HTTP {e.code}"), e.headers.get("retry-after")) from None
        try:
            return json.loads(text)
        except ValueError:
            raise PurserError(200, "not_json", "the answer was not JSON") from None

    def me(self) -> Dict[str, Any]:
        """Who is calling: the company and this key's scopes."""
        return self._call("getMe")

    def list_invoices(self, status: Optional[str] = None, due_from: Optional[str] = None, due_to: Optional[str] = None,
                      limit: Optional[int] = None, cursor: Optional[str] = None) -> Dict[str, Any]:
        """One page of supplier invoices: {"items": [...], "next_cursor": str | None}."""
        return self._call("listInvoices", query={"status": status, "due_from": due_from, "due_to": due_to, "limit": limit, "cursor": cursor})

    def invoices(self, **query: Any) -> Iterator[Dict[str, Any]]:
        """Every invoice that matches, page by page.

        A server that hands back a cursor it gave before, or the same page again, would have this read the same invoices
        for ever: it raises a PurserError (code repeated_cursor or repeated_page) before yielding that page.
        """
        cursor = None
        seen = set()
        previous = None
        while True:
            page = self.list_invoices(cursor=cursor, **query)
            items = page["items"]
            nxt = page.get("next_cursor")
            if nxt and nxt in seen:
                raise PurserError(200, "repeated_cursor", f"the server sent the cursor {json.dumps(nxt)} again: stopped paging so the same invoices are not read twice")
            if items and items == previous:
                raise PurserError(200, "repeated_page", "the server sent the same page of invoices again under a new cursor: stopped paging so they are not read twice")
            if nxt:
                seen.add(nxt)
            previous = items
            yield from items
            cursor = nxt
            if not cursor:
                return

    def get_invoice(self, invoice_id: str) -> Dict[str, Any]:
        return self._call("getInvoice", invoice_id)

    def list_payable_invoices(self) -> List[Dict[str, Any]]:
        """The engine's invoices: whether each can be proposed (payable) and its proposal, if one was filed."""
        return self._call("listPayableInvoices")["items"]

    def propose_payment(self, invoice_id: str, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """File an invoice's payment for the CFO's approval (a key with the propose scope).

        Nothing is paid until the CFO signs these exact terms with their passkey in Purser Cloud. A PurserError with
        status 409 says why Purser would not file it. idempotency_key: your own (an order or job id) instead of a new
        UUID; the same key and request within 24 hours answers as the first time.
        """
        return self._call("proposePayment", invoice_id, idempotency_key=idempotency_key)

    def get_proposal(self, proposal_id: str) -> Dict[str, Any]:
        """Where a proposal stands: PENDING_APPROVAL until the CFO's passkey, then APPROVED and EXECUTED, or REJECTED or EXPIRED."""
        return self._call("getProposal", proposal_id)["proposal"]

    def get_bank_file(self, proposal_id: str) -> Dict[str, Any]:
        """The SEPA credit transfer file (pain.001.001.09) an approved bank file payment was executed as.

        A PurserError with status 404 when none was filed. The API answers it only to a signed-in CFO (the approve
        scope): every API key is refused with 403, so this needs the CFO's own session, never an agent's key.
        """
        return self._call("getBankFile", proposal_id)["bank_file"]

    def get_payment_dossier(self, payment_id: str) -> Dict[str, Any]:
        """One payment's authorisation dossier, by its proposal's id or its invoice's (a read key): the exact terms and
        their hash, who signed them and when, the policy, the checks, the transfers and the audit rows."""
        return self._call("getPaymentDossier", payment_id)["dossier"]

    def run_shadow_mode(self, csv: str, alone_limit: Optional[str] = None, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Shadow mode, the back-test (a read key): past paid supplier invoices as CSV text (at most 2 MB; the columns:
        docs/shadow/README.md), replayed through Purser's checks under the company's CFO policy. alone_limit ("2000.00",
        or "none") sets the limit to pay alone for this replay only. Nothing is written; no model, no rail."""
        if not isinstance(csv, str) or not csv.strip():
            raise ValueError("run_shadow_mode needs the CSV's text")
        if alone_limit is not None and alone_limit != "none" and not re.match(r"^\d{1,9}\.\d{2}$", alone_limit):
            raise ValueError('alone_limit is an amount in EUR like "2000.00", or "none"')
        return self._call("runShadowMode", query={"alone_limit": alone_limit}, idempotency_key=idempotency_key,
                          body=csv.encode("utf-8"), content_type="text/csv")["report"]

    def get_key_log(self, from_size: Optional[int] = None, credential: Optional[str] = None) -> Dict[str, Any]:
        """The company's approver-key log (key transparency, a read key): the signed tree head, every entry, and the
        proofs asked for. Check it yourself with purser_client.keylog.check_key_log against your pinned log id and keys
        and the head you saw before: never take the server's word for which keys can approve."""
        if from_size is not None and (not isinstance(from_size, int) or from_size < 0):
            raise ValueError("from_size is the size of a tree head you saw: a whole number, 0 or more")
        return self._call("getKeyLog", query={"from": from_size, "credential": credential})

    def get_approval_log(self, after: Optional[int] = None, limit: Optional[int] = None, proofs: bool = False) -> Dict[str, Any]:
        """The company's approval log (a read key): every decision on a payment with its opened leaf, oldest first from
        after (0 for the first), and the signed head over all of them; next is the after of the next page, None at the
        end. It reads only. The checks of the log itself are in the TypeScript client (purser-client/approval-log)."""
        for n in (after, limit):
            if n is not None and (not isinstance(n, int) or isinstance(n, bool) or n < 0):
                raise ValueError("after and limit are whole numbers, 0 or more")
        return self._call("getApprovalLog", query={"after": after, "limit": limit, "proofs": 1 if proofs else None})

    def ask(self, kind: str, terms: Any, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Ask (a propose key): kind is payment ({"invoice_id": "AP-0004"}), supplier, limit_change, rule or pause_agent.
        The answer is the ask, its terms' SHA-256 and the CFO's signing link; executed is always False. Only the CFO's
        passkey over those exact terms turns it into anything."""
        if kind not in ("payment", "supplier", "limit_change", "rule", "pause_agent"):
            raise ValueError("kind is payment, supplier, limit_change, rule or pause_agent")
        return self._call("proposeHeadlessAsk", idempotency_key=idempotency_key, body=json.dumps({"kind": kind, "terms": terms}).encode("utf-8"),
                          content_type="application/json")["ask"]

    def get_ask(self, ask_id: str) -> Dict[str, Any]:
        """One ask, by its id: where it stands (waiting, filed, rejected, expired) and, once filed, where its payment
        stands (payment: status, status_words, paid; paid None means not known now, never "not paid")."""
        return self._call("getHeadlessAsk", ask_id)["ask"]

    def wait_for_ask(self, ask_id: str, timeout: float = 600.0, every: float = 5.0) -> Dict[str, Any]:
        """Reads an ask until it is decided: paid, rejected, expired, cancelled or failed (an ask that pays nothing: until a person
        filed or rejected it). People decide in between, so this can take days: it gives up after timeout seconds with a
        PurserError wait_timeout, and the ask goes on waiting. It only reads; it approves nothing."""
        until = time.monotonic() + timeout
        every = max(0.01, every)
        while True:
            wait = every
            try:
                a = self.get_ask(ask_id)
                pay = a.get("payment")
                if a["status"] in ("rejected", "expired"):
                    return a
                if a["status"] == "filed" and (pay["status"] in ("paid", "rejected", "expired", "cancelled", "failed") if pay else a["kind"] != "payment"):
                    return a
            except PurserError as e:
                # Too many questions, or the server's fault: ask again when it says. Anything else is the caller's to hear.
                if not _retryable(e.status):
                    raise
                if e.retry_after:
                    wait = max(every, _delay(1, e.retry_after))
            left = until - time.monotonic()
            if left <= 0:
                raise PurserError(0, "wait_timeout", f"the ask {ask_id} is not decided yet: ask again later, it goes on waiting")
            time.sleep(min(wait, left))

    def list_asks(self, status: Optional[str] = None) -> List[Dict[str, Any]]:
        """The company's asks, newest first; status narrows them."""
        return self._call("listHeadlessAsks", query={"status": status})["asks"]

    def talk(self, message: str, idempotency_key: Optional[str] = None) -> Dict[str, Any]:
        """Talk to Purser in a sentence (English or Dutch): "what is waiting", "brief", "pay invoice AP-0004", "would
        €1,250 to a new supplier pass?". A fixed grammar answers; an ask it makes waits for the CFO; nothing is paid."""
        if not isinstance(message, str) or not message.strip() or len(message) > 500:
            raise ValueError("talk needs a sentence of 1 to 500 characters")
        return self._call("talk", idempotency_key=idempotency_key, body=json.dumps({"message": message}).encode("utf-8"), content_type="application/json")

    def brief(self) -> Dict[str, Any]:
        """The day in a few sentences, from the company's own records (test money)."""
        return self._call("getDailyBrief")
