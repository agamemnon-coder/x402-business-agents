# Three kinds of time in Purser's records (P14-017)

| Kind | What it is | Where it appears | How far to trust it |
|---|---|---|---|
| Local time | the clock of the machine that wrote the row (Cloudflare's clock in Purser Cloud; the node's chrony-NTS clock on a runner) | `at`, `ts`, `created_at` columns | as far as that machine; never decides a window from a client |
| Signed time | a time inside something Purser signed (an audit checkpoint, a proof bundle, an approval's `expires_at` in the terms) | checkpoints, proof bundles, terms | it cannot be changed without breaking the signature; it is still the signer's clock |
| Trusted time | an interval most independent sources agree on (the secure clock), or a timestamp from an outside witness | `src/time/secureClock.ts` readings, witness co-signatures | the strongest: it does not rest on one machine |

A reader asking "when did this happen" reads the signed time; asking "could this have been back-dated" reads the
witness or secure-clock reading next to it.
