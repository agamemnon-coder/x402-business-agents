"""The approver-key log's verifier (docs/security/key-transparency.md), standard library only.

Checks GET /v1/engine/keylog's answer (Purser.get_key_log) on your side, as purser-client/keylog does in TypeScript:

    seen = None                                            # or the head you kept last time: {"size": ..., "root": ...}
    answer = purser.get_key_log(from_size=seen and seen["size"])
    r = check_key_log(answer, log_id=PINNED_LOG_ID, previous=seen, verify_head=my_verifier)
    if not r["ok"]: alarm(r["reason"])                     # a fork, a rollback, a changed entry, another company's log
    seen = {"size": r["head"]["size"], "root": r["head"]["root"]}

It checks the RFC 9162 Merkle tree (SHA-256, 0x00 leaf and 0x01 node prefixes): every entry hashes to the head's root,
each entry is your log's and in its place, and the head is consistent with the one you saw (a consistency proof: the
log only appended). The head's two signatures (Ed25519 and ML-DSA-65) need code the standard library does not have:
hand in verify_head(message_bytes, head) -> bool (with the cryptography package and a post-quantum library, say);
without it the answer is ok only with allow_unchecked_signatures=True, and says signatures "not_checked".
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Callable, Dict, List, Optional, Sequence

__all__ = ["leaf_hash", "node_hash", "root_of", "consistency_proof", "verify_inclusion", "verify_consistency",
           "canonical_json", "entry_leaf_hash", "check_inclusion", "check_key_log", "EMPTY_ROOT"]

_HEX64 = re.compile(r"^[0-9a-f]{64}$")
EMPTY_ROOT = hashlib.sha256(b"").hexdigest()


def leaf_hash(data: bytes) -> str:
    return hashlib.sha256(b"\x00" + data).hexdigest()


def node_hash(left: str, right: str) -> str:
    return hashlib.sha256(b"\x01" + bytes.fromhex(left) + bytes.fromhex(right)).hexdigest()


def _split(n: int) -> int:
    k = 1
    while k * 2 < n:
        k *= 2
    return k


def _mth(leaves: Sequence[str], lo: int, hi: int) -> str:
    n = hi - lo
    if n == 0:
        return EMPTY_ROOT
    if n == 1:
        return leaves[lo]
    k = _split(n)
    return node_hash(_mth(leaves, lo, lo + k), _mth(leaves, lo + k, hi))


def root_of(leaves: Sequence[str]) -> str:
    """RFC 9162 MTH over leaf hashes."""
    return _mth(leaves, 0, len(leaves))


def consistency_proof(leaves: Sequence[str], m: int, n: Optional[int] = None) -> List[str]:
    """RFC 9162 PROOF(m, D[n]) over leaf hashes."""
    n = len(leaves) if n is None else n
    if m <= 0 or m >= n:
        return []

    def sub(mm: int, lo: int, hi: int, whole: bool) -> List[str]:
        if mm == hi - lo:
            return [] if whole else [_mth(leaves, lo, hi)]
        k = _split(hi - lo)
        if mm <= k:
            return sub(mm, lo, lo + k, whole) + [_mth(leaves, lo + k, hi)]
        return sub(mm - k, lo + k, hi, False) + [_mth(leaves, lo, lo + k)]

    return sub(m, 0, n, True)


def _hexes(proof: Any) -> bool:
    return isinstance(proof, list) and all(isinstance(p, str) and _HEX64.match(p) for p in proof)


def verify_inclusion(index: int, size: int, leaf: str, proof: Sequence[str], root: str) -> bool:
    """RFC 9162 2.1.3.2."""
    if not (0 <= index < size) or not _HEX64.match(leaf or "") or not _HEX64.match(root or "") or not _hexes(list(proof)):
        return False
    fn, sn, r = index, size - 1, leaf
    for p in proof:
        if sn == 0:
            return False
        if fn % 2 == 1 or fn == sn:
            r = node_hash(p, r)
            if fn % 2 == 0:
                while fn % 2 == 0 and fn != 0:
                    fn //= 2
                    sn //= 2
        else:
            r = node_hash(r, p)
        fn //= 2
        sn //= 2
    return sn == 0 and r == root


def verify_consistency(old_size: int, new_size: int, old_root: str, new_root: str, proof: Sequence[str]) -> bool:
    """RFC 9162 2.1.4.2."""
    if not (0 <= old_size <= new_size) or not _HEX64.match(old_root or "") or not _HEX64.match(new_root or "") or not _hexes(list(proof)):
        return False
    if old_size == new_size:
        return len(proof) == 0 and old_root == new_root
    if old_size == 0:
        return len(proof) == 0 and old_root == EMPTY_ROOT
    path = [old_root, *proof] if old_size & (old_size - 1) == 0 else list(proof)
    if not path:
        return False
    fn, sn = old_size - 1, new_size - 1
    while fn % 2 == 1:
        fn //= 2
        sn //= 2
    fr = sr = path[0]
    for c in path[1:]:
        if sn == 0:
            return False
        if fn % 2 == 1 or fn == sn:
            fr = node_hash(c, fr)
            sr = node_hash(c, sr)
            if fn % 2 == 0:
                while fn % 2 == 0 and fn != 0:
                    fn //= 2
                    sn //= 2
        else:
            sr = node_hash(sr, c)
        fn //= 2
        sn //= 2
    return sn == 0 and fr == old_root and sr == new_root


def canonical_json(v: Any) -> str:
    """JSON with every object's keys sorted, as the log hashes an entry and signs a head."""
    if isinstance(v, dict):
        return "{" + ",".join(f"{json.dumps(k, ensure_ascii=False)}:{canonical_json(v[k])}" for k in sorted(v) if v[k] is not None) + "}"
    if isinstance(v, list):
        return "[" + ",".join(canonical_json(x) for x in v) + "]"
    return json.dumps(v, ensure_ascii=False)


def entry_leaf_hash(entry: Dict[str, Any]) -> str:
    return leaf_hash(canonical_json(entry).encode("utf-8"))


def check_inclusion(head: Dict[str, Any], entry: Dict[str, Any], proof: Sequence[str], log_id: str) -> bool:
    """Whether one entry is in your log at this head: another log's entry never is."""
    return (entry.get("log") == log_id and head.get("log") == log_id
            and verify_inclusion(entry.get("seq", -1), head.get("size", 0), entry_leaf_hash(entry), proof, head.get("root", "")))


def check_key_log(answer: Dict[str, Any], log_id: str, previous: Optional[Dict[str, Any]] = None,
                  verify_head: Optional[Callable[[bytes, Dict[str, Any]], bool]] = None,
                  allow_unchecked_signatures: bool = False) -> Dict[str, Any]:
    """The tree checks of the answer against your log id and the head you saw before. A reason is an alarm."""
    def no(reason: str) -> Dict[str, Any]:
        return {"ok": False, "reason": reason}

    head = answer.get("head")
    entries = answer.get("entries") or []
    if not head:
        return no("the log has no tree head, and you saw one before: it was cut back" if previous and previous.get("size", 0) > 0 else "the log has no tree head yet")
    if head.get("v") != "purser.keylog.head/v1":
        return no("not a key log tree head")
    if head.get("log") != log_id:
        return no("the tree head is another log's")
    body = {k: v for k, v in head.items() if k not in ("sig", "pq_sig")}
    signatures = "not_checked"
    if verify_head is not None:
        if not verify_head(canonical_json(body).encode("utf-8"), head):
            return no("the tree head's signatures do not verify")
        signatures = "verified"
    elif not allow_unchecked_signatures:
        return no("the tree head's signatures were not checked: hand in verify_head")
    if len(entries) != head.get("size"):
        return no(f"the answer holds {len(entries)} entries for a tree head of {head.get('size')}")
    for i, e in enumerate(entries):
        if e.get("seq") != i:
            return no(f"entry {i} is out of place")
        if e.get("log") != log_id:
            return no(f"entry {i} is another log's")
    leaves = [entry_leaf_hash(e) for e in entries]
    if root_of(leaves) != head.get("root"):
        return no("the entries do not hash to the tree head's root: an entry was changed")
    if previous:
        m = previous.get("size", 0)
        if m > head["size"]:
            return no(f"the log was cut back from {m} entries to {head['size']}")
        given = answer.get("consistency") or {}
        proof = given.get("proof") if given.get("from_size") == m else consistency_proof(leaves, m, head["size"])
        if not verify_consistency(m, head["size"], previous.get("root", ""), head["root"], proof or []):
            return no(f"the tree head of {head['size']} entries is not consistent with the one of {m} you saw: the log forked")
    first_keys = [e["seq"] for e in entries if (e.get("authorised_by") or {}).get("kind") == "first_key"]
    if any(s != 0 for s in first_keys):
        return no("a first_key entry after the log's first entry: a key nobody vouched for")
    return {"ok": True, "head": head, "signatures": signatures, "entries": len(entries)}
