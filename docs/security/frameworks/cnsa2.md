# CNSA 2.0: timeline and Purser's algorithms (X-PLAN-018)

NSA's Commercial National Security Algorithm Suite 2.0 (Sept 2022): what it requires, by when, and where Purser is.

| Use | CNSA 2.0 algorithm | Prefer by | Exclusive by | Purser today |
|---|---|---|---|---|
| Software and firmware signing | LMS / XMSS, ML-DSA-87 | 2025 | 2030 | releases and the approval leg can carry ML-DSA-87; LMS/XMSS not used |
| Web browsers, servers, cloud services | ML-KEM-1024, ML-DSA-87 | 2025 | 2033 | TLS uses X25519MLKEM768 (hybrid, ML-KEM-768), not yet 1024 |
| Networking equipment | ML-KEM-1024, ML-DSA-87 | 2026 | 2030 | n/a |
| Operating systems | ML-KEM-1024, ML-DSA-87 | 2027 | 2033 | Purser OS: classical boot chain; PQ in the approval path only |
| Symmetric | AES-256 | now | now | AES-256-GCM for sealing |
| Hashing | SHA-384 / SHA-512 | now | now | SHA-256 for terms hashes (outside CNSA's national-security scope) |

Purser is not a national-security system; CNSA 2.0 is the reference for "how strong is enough", not an obligation.
Gaps to close if a customer requires CNSA 2.0: ML-KEM-1024 in TLS (X-PLAN-022), SHA-384 terms hashes.
