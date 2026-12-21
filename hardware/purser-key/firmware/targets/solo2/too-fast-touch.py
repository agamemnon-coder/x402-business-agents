#!/usr/bin/env python3
"""Repeat the too-fast-touch check (status 0xF5) on a Purser Key flashed on a Solo 2 Hacker, owner-run.

The first hardware run (docs/runs/2026-12-19-purser-key-solo2-hardware.md) passed 11 of 12 checks; the 12th, "a touch
within 1.5 s is refused", was not shown because the touch came later than 1.5 s. This script asks the key for an
approval of the emulator's fictional sample terms (test money only) and tells you exactly when to touch:

  1. a baseline approval: wait, then touch: both legs signed (status 0x00), counters noted;
  2. the too-fast touch: touch the key AS SOON AS its LED starts to breathe: refused with 0xF5, nothing signed
     (it retries up to --tries times if the touch was too slow and the key signed);
  3. optionally (--held) a touch held from before the request: refused (0xF5) or timed out (0x2F), nothing signed;
  4. a last approval: its counters are the next values after the baseline's, so the refusals moved no counter.

It writes what it saw as JSON (--out) for the run record. It never talks to Purser or a bank, and it does not set,
change or test-block the PIN (it only asks for a PIN token with the PIN you give).

Needs: Python 3.10+, fido2 2.x (pip install fido2==2.3.0); `cryptography` (optional) to verify the ES256 leg. On
Linux, the udev rule for VID 1209 / PID BEEE (70-solo-bee.rules in the solo2 repository) or run as root; on Windows,
an administrator shell (raw HID access to FIDO devices). Usage:

  python3 too-fast-touch.py --out too-fast-touch.json
  python3 too-fast-touch.py --hw-id <hex> --pq-id <hex>   # reuse credentials made earlier (else two new ones,
                                                         # one touch each)
  python3 too-fast-touch.py --rp-id purser.localhost --origin https://purser.localhost --held
"""

from __future__ import annotations

import argparse
import base64
import datetime as dt
import getpass
import hashlib
import hmac
import json
import sys
import time

try:
    from fido2 import cbor
    from fido2.hid import CtapHidDevice
except ImportError:  # pragma: no cover - the owner's machine
    sys.exit("needs fido2: pip install fido2==2.3.0")

PURSER_COMMAND = 0x50  # CTAPHID vendor command of the Purser app (purser-solo2 PURSER_COMMAND)
MAKE_CREDENTIAL, GET_ASSERTION, GET_INFO, CLIENT_PIN = 0x01, 0x02, 0x04, 0x06
STATUS = {
    0x00: "ok", 0x27: "operation denied", 0x2E: "no credentials", 0x2F: "user action timeout", 0x31: "PIN invalid",
    0x32: "PIN blocked", 0x33: "PIN auth invalid", 0x36: "PIN/UV auth required", 0xF1: "challenge mismatch",
    0xF3: "unsafe text", 0xF4: "client data", 0xF5: "too fast", 0xF6: "blind signing", 0xF9: "counter",
}
SOLO2_AAGUID = "b7e32be49f7b4120affa7eb8bafd3f2a"
# The emulator's sample terms (renders/emulator/sample-terms.json): fictional, test money only, RFC 8785 canonical.
TERMS = (
    b'{"amount":"1850.00","currency":"EUR","expires_at":"2026-12-04T18:00:00Z","iban":"DE89370400440532013000",'
    b'"invoice_no":"DS-2026-0042","kind":"invoice_payment","payee":"Demo Supplier GmbH","payee_check":{"checked_at":'
    b'"2026-12-04T09:00:00Z","provider_ref":"vop-test-0042","result":"match"},"proposal_id":"P-0042","schema":'
    b'"kit11.approval-terms/v2"}'
)
MIN_READ_MS = 1500  # purser-key-core approval::MIN_READ_MS


def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def sha256(*parts: bytes) -> bytes:
    """SHA-256 of public bytes (terms, client data, credential ids). Never the PIN: that is ctap_pin_hash."""
    h = hashlib.sha256()
    for p in parts:
        h.update(p)
    return h.digest()


def ctap_pin_hash(pin: str) -> bytes:
    """The PIN as the key's clientPIN getPinToken takes it (key 0x06, pinHash): SHA-256(PIN), by protocol.

    Not a password store: the key keeps SHA-256(PIN) and compares this value with it under its 8-try counter
    (purser-key-app authenticator.rs, purser_key_core::pin), which is what guards the PIN. A slow key-derivation
    function here would not be the value the key checks. Nothing is stored or printed; the PIN is read with getpass.
    """
    # codeql[py/weak-sensitive-data-hashing] CTAP2's pinHash is SHA-256(PIN) by protocol; the device's try counter guards the PIN, nothing is stored.
    return hashlib.sha256(pin.encode()).digest()


class Key:
    def __init__(self, dev: CtapHidDevice):
        self.dev = dev

    def call(self, cmd: int, body: dict | None = None) -> tuple[int, dict]:
        payload = bytes([cmd]) + (cbor.encode(body) if body is not None else b"")
        out = self.dev.call(PURSER_COMMAND, payload, on_keepalive=lambda _s: None)
        status, rest = out[0], out[1:]
        return status, (cbor.decode(rest) if status == 0 and rest else {})

    def pin_auth(self, pin: str, cdh: bytes) -> bytes:
        s, a = self.call(CLIENT_PIN, {1: 2, 2: 5, 6: ctap_pin_hash(pin)})
        if s != 0:
            sys.exit(f"getPinToken refused: 0x{s:02X} ({STATUS.get(s, '?')}); check the PIN (each wrong one costs a try)")
        return hmac.new(a[2], cdh, hashlib.sha256).digest()

    def retries(self) -> int:
        s, a = self.call(CLIENT_PIN, {1: 2, 2: 1})
        return a.get(3, -1) if s == 0 else -1


def client_data(origin: str) -> bytes:
    challenge = b64u(sha256(b"purser/approve/v1", sha256(TERMS)))
    return json.dumps(
        {"type": "webauthn.get", "challenge": challenge, "origin": origin, "crossOrigin": False}, separators=(",", ":")
    ).encode()


def make(key: Key, pin: str, rp_id: str, alg: int) -> tuple[bytes, bytes]:
    cdh = sha256(b"purser-key too-fast-touch: make", bytes([alg & 0xFF]))
    auth = key.pin_auth(pin, cdh)
    name = "ES256" if alg == -7 else "ML-DSA-65"
    input(f"\nMaking an {name} approval credential. Press Enter, then touch the key when its LED breathes. ")
    s, a = key.call(MAKE_CREDENTIAL, {
        1: cdh, 2: {"id": rp_id}, 3: {"id": b"cfo"}, 4: [{"alg": alg, "type": "public-key"}],
        6: {"purser-approval": True}, 8: auth,
    })
    if s != 0:
        sys.exit(f"makeCredential {name} refused: 0x{s:02X} ({STATUS.get(s, '?')})")
    ad = a[2]
    n = int.from_bytes(ad[53:55], "big")
    cred_id, cose = ad[55:55 + n], cbor.decode_from(ad[55 + n:])[0]
    pk = cose[-2] + cose[-3] if alg == -7 else cose[-1]
    print(f"  made: id {cred_id.hex()}")
    return cred_id, pk


def approve(key: Key, pin: str, rp_id: str, origin: str, hw_id: bytes, pq_id: bytes, prompt: str) -> dict:
    cdj = client_data(origin)
    cdh = sha256(cdj)
    auth = key.pin_auth(pin, cdh)
    input(prompt)
    t0 = time.monotonic()
    s, a = key.call(GET_ASSERTION, {
        1: rp_id, 2: cdh, 3: [{"id": hw_id, "type": "public-key"}],
        4: {"purser": {"pq": pq_id, "terms": TERMS, "clientDataJSON": cdj}}, 5: {"up": True}, 6: auth,
    })
    ms = round((time.monotonic() - t0) * 1000)
    r: dict = {"status": f"0x{s:02X}", "meaning": STATUS.get(s, "?"), "ms_request_to_answer": ms, "signed": s == 0}
    if s == 0:
        ad1, sig1 = a[2], a[3]
        leg = a[8]["purser"]
        ad2, sig2 = leg["authData"], leg["signature"]
        c1, c2 = int.from_bytes(ad1[33:37], "big"), int.from_bytes(ad2[33:37], "big")
        r.update(counters={"es256": c1, "ml_dsa": c2}, ml_dsa_signature_bytes=len(sig2), cdh=cdh, ad1=ad1, sig1=sig1)
        # Firmware with bound legs (#378) puts the pair hash of both in each leg's signed bytes (purser-pair).
        tail = b"\x6bpurser-pair\x58\x20"
        if tail in ad1:
            pair = sha256(b"purser.key-pair/v1", b"\x00", cdh, sha256(hw_id), sha256(pq_id), c1.to_bytes(4, "big"),
                          c2.to_bytes(4, "big"))
            r["legs_bound"] = ad1[-32:] == pair and ad2[-32:] == pair
        else:
            r["legs_bound"] = None  # firmware of 19 December 2026: no purser-pair yet
    return r


def verify_es256(pk: bytes | None, r: dict) -> bool | None:
    if pk is None:
        return None
    try:
        from cryptography.exceptions import InvalidSignature
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import ec
    except ImportError:
        return None
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), b"\x04" + pk)
    try:
        key.verify(r["sig1"], r["ad1"] + r["cdh"], ec.ECDSA(hashes.SHA256()))
        return True
    except InvalidSignature:
        return False


def public(r: dict) -> dict:
    return {k: v for k, v in r.items() if k not in ("cdh", "ad1", "sig1")}


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    p.add_argument("--rp-id", default="purser.localhost", help="PURSER_RP_ID the image was built with")
    p.add_argument("--origin", default="https://purser.localhost", help="PURSER_ORIGIN the image was built with")
    p.add_argument("--hw-id", help="hex id of an ES256 approval credential made earlier")
    p.add_argument("--pq-id", help="hex id of an ML-DSA-65 approval credential made earlier")
    p.add_argument("--tries", type=int, default=3, help="attempts at the too-fast touch (default 3)")
    p.add_argument("--held", action="store_true", help="also check a touch held from before the request")
    p.add_argument("--out", help="write the results as JSON here")
    a = p.parse_args()

    devs = list(CtapHidDevice.list_devices())
    if not devs:
        sys.exit("no FIDO HID device found (udev rule, or an administrator shell on Windows)")
    key = Key(devs[0])
    s, info = key.call(GET_INFO)
    aaguid = info.get(3, b"").hex() if s == 0 else ""
    if aaguid != SOLO2_AAGUID:
        sys.exit(f"the first FIDO device is not a Purser Key on a Solo 2 (getInfo 0x{s:02X}, AAGUID {aaguid or '-'})")
    print(f"Purser Key (Solo 2 Hacker, dev): algorithms {[x['alg'] for x in info.get(10, [])]}, PIN tries left "
          f"{key.retries()}. Test money only: the sample terms are fictional.")
    pin = getpass.getpass("Device PIN (not stored, not printed): ")

    hw_pk = None
    if a.hw_id and a.pq_id:
        hw_id, pq_id = bytes.fromhex(a.hw_id), bytes.fromhex(a.pq_id)
    else:
        hw_id, hw_pk = make(key, pin, a.rp_id, -7)
        pq_id, _ = make(key, pin, a.rp_id, -49)

    results: dict = {"date": dt.date.today().isoformat(), "aaguid": aaguid, "rp_id": a.rp_id, "origin": a.origin,
                     "terms_sha256": sha256(TERMS).hex(), "min_read_ms": MIN_READ_MS}

    print("\n1/4 Baseline approval.")
    base = approve(key, pin, a.rp_id, a.origin, hw_id, pq_id,
                   "Press Enter, WAIT until the LED has breathed for about 3 seconds, then touch. ")
    base["es256_verifies"] = verify_es256(hw_pk, base)
    print(f"  {public(base)}")
    if not base["signed"]:
        sys.exit("the baseline approval did not sign; fix that first (see the README's checklist)")
    results["baseline"] = public(base)

    print(f"\n2/4 The too-fast touch: the key must refuse a touch within {MIN_READ_MS / 1000:.1f} s of the request.")
    fast: list[dict] = []
    for i in range(a.tries):
        r = approve(key, pin, a.rp_id, a.origin, hw_id, pq_id,
                    f"  Try {i + 1}/{a.tries}: put your finger NEXT to the pad, press Enter, and touch the moment the "
                    "LED starts to breathe (well under 1.5 s). ")
        fast.append(public(r))
        print(f"  {public(r)}")
        if r["status"] == "0xF5":
            print("  PASS: refused 0xF5 (too fast), nothing signed.")
            break
        if r["signed"]:
            print(f"  The key signed: the touch came {r['ms_request_to_answer']} ms after the request, later than "
                  f"{MIN_READ_MS} ms. Try again, faster.")
    results["too_fast"] = fast

    if a.held:
        print("\n3/4 A touch held from before the request.")
        r = approve(key, pin, a.rp_id, a.origin, hw_id, pq_id,
                    "  Put your finger ON the pad and keep it there, press Enter with the other hand, keep holding "
                    "for 3 s, then let go and do not touch again (it times out after 30 s). ")
        print(f"  {public(r)}")
        print("  PASS: nothing signed." if not r["signed"] else "  FAIL: a held touch signed.")
        results["held"] = public(r)

    print("\n4/4 Last approval: the refusals above must not have moved a counter.")
    last = approve(key, pin, a.rp_id, a.origin, hw_id, pq_id,
                   "Press Enter, WAIT about 3 seconds, then touch. ")
    print(f"  {public(last)}")
    results["last"] = public(last)
    if last["signed"]:
        b, l = base["counters"], last["counters"]
        per_credential = (l["es256"], l["ml_dsa"]) == (b["es256"] + 1, b["ml_dsa"] + 1)
        device_wide = (l["es256"], l["ml_dsa"]) == (b["ml_dsa"] + 1, b["ml_dsa"] + 2)
        results["counters_unmoved_by_refusals"] = per_credential or device_wide
        results["counter_scheme"] = "per credential" if per_credential else "device-wide" if device_wide else "unexpected"
        print(f"  counters {b} -> {l}: {results['counter_scheme']}; "
              f"{'PASS' if results['counters_unmoved_by_refusals'] else 'FAIL'}")

    results["too_fast_shown"] = any(r["status"] == "0xF5" for r in fast)
    print(f"\nToo-fast touch refused with 0xF5: {'yes' if results['too_fast_shown'] else 'NOT SHOWN'}.")
    if a.out:
        with open(a.out, "w", encoding="utf-8") as f:
            json.dump(results, f, indent=2)
        print(f"Wrote {a.out} (no PIN, no key, no secret in it).")


if __name__ == "__main__":
    main()
