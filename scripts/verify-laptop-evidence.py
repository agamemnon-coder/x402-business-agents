#!/usr/bin/env python3
# SPDX-License-Identifier: MIT
"""An independent check of a Purser OS laptop's attestation (P05-009; docs/security/purser-os-hardening.md, 7).

Purser's engine checks a laptop's TPM quote itself (src/attest/, TypeScript). This program checks the same bytes again
and shares no code with it: Python's standard library only, no network, nothing to install, written from the TPM 2.0
Library (Part 1 and 2) and the TCG PC Client Platform Firmware Profile. An owner downloads what the engine kept
(GET /v1/engine/notary/devices/{device}/evidence) and gives it, with this file, to whoever should not have to take
Purser's word:

    python3 scripts/verify-laptop-evidence.py evidence.json [--policy the-policy-you-kept.json]

What it checks, in this order: the attestation key (AK) is the one the policy pins, and a restricted signing key; its
signature over the quote; the quote answers this nonce, with the BIOS settings and the recovery record bound into it; the
PCR values are those the TPM signed; each firmware PCR is an allowed one; PCR 11 is a blessed release's; the boot event
log replays to the quoted PCRs and names only allowed boot applications; the IMA list replays to PCR 10 and names only
allowed files. Then it says whether that is the verdict the engine recorded.

The policy in the file came from the engine too: give your own copy with --policy, and it is compared. What this cannot
see: whether the AK lives in a real TPM (that is the enrolment's check), and whether the nonce was fresh (the engine's).

Exit 0: the quote holds. 1: it does not. 2: the file cannot be read. 3: it holds or not, but the engine recorded another
verdict, or the policy is not yours.
"""
import base64
import hashlib
import json
import re
import struct
import sys

RSA, SHA256, RSASSA, NULL = 0x0001, 0x000B, 0x0014, 0x0010
SIZES = {0x0004: ("sha1", 20), 0x000B: ("sha256", 32), 0x000C: ("sha384", 48), 0x000D: ("sha512", 64)}
AK_NEED = 0x2 | 0x10 | 0x20 | 0x10000 | 0x40000  # fixedTPM, fixedParent, sensitiveDataOrigin, restricted, sign
DECRYPT = 0x20000
EV_NO_ACTION, EV_BOOT_APPLICATION = 0x3, 0x80000003


class Refused(Exception):
    """The evidence does not hold; the message says why."""


def sha256(*parts):
    h = hashlib.sha256()
    for p in parts:
        h.update(p)
    return h.digest()


class Reader:
    def __init__(self, data, order):
        self.d, self.at, self.o = data, 0, order

    def take(self, n):
        if n < 0 or self.at + n > len(self.d):
            raise Refused("a structure is cut short")
        self.at += n
        return self.d[self.at - n:self.at]

    def num(self, code):
        return struct.unpack(self.o + code, self.take(struct.calcsize(self.o + code)))[0]

    def sized(self):
        return self.take(self.num("H"))

    def end(self):
        if self.at != len(self.d):
            raise Refused("bytes are left over after a structure")


def attestation_key(blob):
    """TPMT_PUBLIC of an RSA signing key: its Name, modulus and exponent."""
    if len(blob) > 2 and struct.unpack(">H", blob[:2])[0] == len(blob) - 2:
        blob = blob[2:]
    r = Reader(blob, ">")
    kind, name_alg, attributes = r.num("H"), r.num("H"), r.num("I")
    r.sized()
    if kind != RSA or name_alg != SHA256:
        raise Refused("the attestation key is not an RSA key named with SHA-256")
    if r.num("H") != NULL:
        r.take(4)
    if r.num("H") != NULL:
        r.num("H")
    bits, exponent, modulus = r.num("H"), r.num("I") or 65537, r.sized()
    r.end()
    if attributes & AK_NEED != AK_NEED or attributes & DECRYPT:
        raise Refused("the key is not a restricted signing key made in a TPM")
    if bits < 2048 or len(modulus) * 8 < 2048:
        raise Refused("the attestation key is under 2048 bits")
    return b"\x00\x0b" + sha256(blob), int.from_bytes(modulus, "big"), exponent, len(modulus)


def signed(n, e, size, message, sig):
    """RSASSA-PKCS1-v1_5 with SHA-256 (RFC 8017, 8.2.2): the encoded message is built and compared whole."""
    if len(sig) != size or int.from_bytes(sig, "big") >= n:
        return False
    t = bytes.fromhex("3031300d060960864801650304020105000420") + sha256(message)
    return pow(int.from_bytes(sig, "big"), e, n).to_bytes(size, "big") == b"\x00\x01" + b"\xff" * (size - len(t) - 3) + b"\x00" + t


def quote_of(attest):
    """TPMS_ATTEST of a quote: the qualifying data, the PCRs selected (SHA-256 bank) and their digest."""
    r = Reader(attest, ">")
    if r.num("I") != 0xFF544347 or r.num("H") != 0x8018:
        raise Refused("not a quote made by a TPM")
    r.sized()
    extra = r.sized()
    r.take(8 + 4 + 4 + 1 + 8)
    if r.num("I") != 1 or r.num("H") != SHA256:
        raise Refused("the quote is not over the SHA-256 bank alone")
    size = r.num("B")
    bitmap = r.take(size)
    digest = r.sized()
    r.end()
    return extra, [p for p in range(size * 8) if bitmap[p >> 3] & (1 << (p & 7))], digest


def release_digest(pcr11):
    """TPM2_PolicyPCR over PCR 11 alone (Part 3, 23.7): what systemd-measure signs for a release."""
    selection = struct.pack(">IHB", 1, SHA256, 3) + bytes([0, 1 << 3, 0])
    return sha256(b"\x00" * 32, struct.pack(">I", 0x17F), selection, sha256(pcr11))


def replay_boot_log(log):
    """The TCG event log (crypto agile) into PCR values, and the boot applications and event types it names."""
    r = Reader(log, "<")
    pcr, kind = r.num("I"), r.num("I")
    r.take(20)
    spec = Reader(r.take(r.num("I")), "<")
    if pcr != 0 or kind != EV_NO_ACTION or spec.take(16) != b"Spec ID Event03\0":
        raise Refused("the boot log does not begin with the Spec ID event")
    spec.take(8)
    algs = {}
    for _ in range(spec.num("I")):
        alg, size = spec.num("H"), spec.num("H")
        if alg not in SIZES or SIZES[alg][1] != size:
            raise Refused("the boot log uses a digest nobody knows")
        algs[alg] = size
    if SHA256 not in algs:
        raise Refused("the boot log has no SHA-256 digests")
    events, locality = [], 0
    while r.at < len(r.d):
        pcr, kind = r.num("I"), r.num("I")
        if pcr > 23 or r.num("I") != len(algs):
            raise Refused("an event of the boot log is malformed")
        digests = {}
        for _ in range(len(algs)):
            alg = r.num("H")
            if alg not in algs or alg in digests:
                raise Refused("an event of the boot log is malformed")
            digests[alg] = r.take(algs[alg])
        data = r.take(r.num("I"))
        if kind == EV_NO_ACTION and pcr == 0 and len(data) == 17 and data[:16] == b"StartupLocality\0":
            locality = data[16]
        events.append((pcr, kind, digests[SHA256]))
    values = {}
    for pcr, kind, digest in events:
        if kind != EV_NO_ACTION:
            values[pcr] = sha256(values.get(pcr, b"\x00" * 31 + bytes([locality if pcr == 0 else 0])), digest)
    return values, events


def replay_ima(text):
    value, files = b"\x00" * 32, []
    for line in text.split("\n"):
        if not line.strip():
            continue
        m = re.match(r"^10 ([0-9a-f]{64}) (?:ima-ng|ima-sig) (?:sha256:)?([0-9a-f]{64}) (\S.*?)(?: \S+)?$", line.strip())
        if not m:
            raise Refused("a line of the IMA list cannot be read")
        entry = bytes.fromhex(m.group(1))
        value = sha256(value, b"\xff" * 32 if entry == b"\x00" * 32 else entry)
        files.append((m.group(3), m.group(2)))
    return value, files


def check(nonce, evidence, policy, withdrawn):
    b64 = lambda k: base64.b64decode(evidence[k], validate=True)
    name, n, e, size = attestation_key(b64("ak_public"))
    if name.hex() != policy["ak_name"]:
        raise Refused("the quote is by a key this policy did not enrol")
    attest = b64("attest")
    s = Reader(b64("signature"), ">")
    if s.num("H") != RSASSA or s.num("H") != SHA256 or not signed(n, e, size, attest, s.sized()):
        raise Refused("the signature over the quote does not hold")
    s.end()
    bound = nonce
    for key, tag in (("bios", b"purser/attest-bios/v1\n"), ("recovery", b"purser/attest-recovery/v1\n")):
        if key in evidence:
            bound = sha256(tag, bound, sha256(evidence[key].encode()))
    extra, selected, digest = quote_of(attest)
    if extra != bound:
        raise Refused("the quote answers another nonce, or what was bound into it was changed")
    values = {int(k): bytes.fromhex(v) for k, v in evidence["pcrs"].items()}
    if any(p not in values or len(values[p]) != 32 for p in selected) or sha256(*[values[p] for p in selected]) != digest:
        raise Refused("the PCR values are not those the TPM signed")
    want = sorted({int(p) for p in policy["pcrs"]} | {11} | ({10} if policy.get("ima") else set()))
    if selected != want:
        raise Refused("the quote covers PCRs %s, the policy asks %s" % (selected, want))
    for p, allowed in policy["pcrs"].items():
        if values[int(p)].hex() not in allowed:
            raise Refused("PCR %s is not an allowed value: firmware, its settings or Secure Boot changed" % p)
    release = release_digest(values[11]).hex()
    if release not in policy["pcr11_policies"]:
        proof = evidence.get("pcr11_signature")
        if not policy.get("pcr11_key") or not proof or not release_signed(release, proof, policy["pcr11_key"]):
            raise Refused("PCR 11 is not that of a release the owner signed")
    seen = {release} | {values[p].hex() for p in selected}
    if policy.get("ima"):
        if "ima" in evidence:
            value, files = replay_ima(evidence["ima"])
            if value != values[10]:
                raise Refused("the IMA list does not replay to PCR 10")
            for path, digest in files:
                if path != "boot_aggregate" and digest not in policy["ima"]["allow"].get(path, []):
                    raise Refused("%s is not on the list of allowed files" % path)
        elif policy["ima"]["required"]:
            raise Refused("the IMA list is required and missing")
    if policy.get("boot_log"):
        if "boot_log" in evidence:
            replayed, events = replay_boot_log(b64("boot_log"))
            if "4" not in policy["pcrs"] or "7" not in policy["pcrs"]:
                raise Refused("a policy with a boot log checks PCR 4 and 7 at least")
            for p in policy["pcrs"]:
                if replayed.get(int(p)) != values[int(p)]:
                    raise Refused("PCR %s: the boot log does not describe this boot" % p)
            for pcr, kind, digest in events:
                if kind in policy["boot_log"].get("refused_types", []):
                    raise Refused("the boot log has an event the policy refuses")
                if kind == EV_BOOT_APPLICATION and str(pcr) in policy["pcrs"]:
                    if digest.hex() not in policy["boot_log"]["applications"]:
                        raise Refused("a boot application the policy does not allow: %s" % digest.hex()[:16])
                    seen.add(digest.hex())
        elif policy["boot_log"]["required"]:
            raise Refused("the boot log is required and missing")
    if seen & set(withdrawn):
        raise Refused("it runs something an owner withdrew")


def der(data, at=0):
    """One DER element: its tag, its content and where the next begins."""
    tag, length, at = data[at], data[at + 1], at + 2
    if length & 0x80:
        k = length & 0x7F
        length, at = int.from_bytes(data[at:at + k], "big"), at + k
    if at + length > len(data):
        raise Refused("the release key is cut short")
    return tag, data[at:at + length], at + length


def release_signed(release, proof, pinned):
    """The release key's own signature over the PCR 11 policy digest (systemd-measure's), by the key the policy pins."""
    spki = base64.b64decode(proof["key"], validate=True)
    if sha256(spki).hex() != pinned:
        return False
    _, outer, _ = der(spki)
    _, _, after = der(outer)
    _, bits, _ = der(outer, after)
    _, numbers, _ = der(bits[1:])
    _, n, after = der(numbers)
    _, e, _ = der(numbers, after)
    n = int.from_bytes(n, "big")
    if n.bit_length() < 2048:
        return False
    return signed(n, int.from_bytes(e, "big"), (n.bit_length() + 7) // 8, bytes.fromhex(release), base64.b64decode(proof["sig"], validate=True))


def main(argv):
    if len(argv) not in (2, 4) or (len(argv) == 4 and argv[2] != "--policy"):
        print("usage: verify-laptop-evidence.py evidence.json [--policy policy.json]", file=sys.stderr)
        return 2
    try:
        with open(argv[1], encoding="utf-8") as f:
            kept = json.load(f)
        if kept.get("schema") != "purser.laptop-evidence/v1":
            raise ValueError("not a purser.laptop-evidence/v1 file")
        nonce = base64.urlsafe_b64decode(kept["nonce"] + "=")
        policy = kept["policy"]
        mine = None
        if len(argv) == 4:
            with open(argv[3], encoding="utf-8") as f:
                mine = json.load(f)
    except (OSError, ValueError, KeyError) as x:
        print("cannot read it: %s" % x, file=sys.stderr)
        return 2
    if mine is not None and mine != policy:
        print("OTHER POLICY  the policy in the file is not the one you kept: nothing below it is worth anything")
        return 3
    try:
        check(nonce, kept["evidence"], policy, kept.get("withdrawn", []))
        holds, why = True, "the quote holds: %s started what its policy allows" % policy["device"]
    except Refused as x:
        holds, why = False, str(x)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError) as x:
        holds, why = False, "the evidence is malformed (%s)" % type(x).__name__
    print("%s  %s" % ("HOLDS" if holds else "REFUSED", why))
    if holds != kept["verdict"]["ok"]:
        print("OTHER VERDICT  the engine recorded %s" % ("a pass" if kept["verdict"]["ok"] else "a refusal: %s" % kept["verdict"].get("reason")))
        # A setting only the engine judges (the BIOS rules, a recovery count that went down) refuses there alone.
        return 3
    return 0 if holds else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
