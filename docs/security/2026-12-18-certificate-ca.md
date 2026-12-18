# Finding, 18 December 2026: the product hosts' certificates come from a P-256 CA

Measured with `scripts/pq-tls-check.ts` (the host list widened for one run), 18 December 2026, through an HTTPS
proxy's CONNECT tunnel:

| Host | Key exchange | Certificate | CA key |
|---|---|---|---|
| `app.purseragent.com` | X25519MLKEM768 (post-quantum hybrid) | Google Trust Services, WE1 | **ECDSA P-256** |
| `purseragent.com` | X25519MLKEM768 (post-quantum hybrid) | Google Trust Services, WE1 | **ECDSA P-256** |
| `purser-try.max-31b.workers.dev` | X25519MLKEM768 | Let's Encrypt, YE2 | EC P-384 (ok) |
| `kit11.max-31b.workers.dev` | X25519MLKEM768 | Let's Encrypt, YE2 | EC P-384 (ok) |

The check's rule (`P256_CA_DISTRUST`): Chrome distrusts P-256 CA keys from 15 March 2027 and shows a full-page warning.
The zone's own default (Universal SSL) is already Let's Encrypt; the certificates served come from four advanced
certificate packs Cloudflare made for the Worker's custom domain (`app`), `www`, MTA-STS and the apex, issued by
Google Trust Services.

**What to do (the owner, in the Cloudflare dashboard, before March 2027):** SSL/TLS, Edge Certificates: for each
advanced certificate pack on purseragent.com, choose Let's Encrypt as its certificate authority (or delete the pack so
the Let's Encrypt Universal certificate serves the name), then run `npm run pq-tls-check` with the hosts added and
confirm `ca-ok`. Nothing was changed on 18 December: a certificate swap on the live product is the owner's call.

The key exchange is post-quantum on every host; the server's authentication is classical everywhere (as the check
records for every host).
