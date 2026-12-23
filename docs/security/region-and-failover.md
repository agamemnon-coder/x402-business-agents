# Region and failover: the single-region risk, stated (P10-031)

Purser Cloud runs on Cloudflare Workers with one D1 database in the EU jurisdiction and one Durable Object per company.
Workers run at Cloudflare's edge everywhere; the data lives in one place.

| Failure | Effect | What holds | Recovery target |
|---|---|---|---|
| Cloudflare edge outage in one location | traffic served from another location | nothing lost | automatic |
| D1 or the EU storage region unavailable | Purser Cloud refuses to read or write; no payment runs | nothing is paid on stale data (fail closed) | Cloudflare's restore; D1 Time Travel to the minute |
| Cloudflare account lost or compromised | service down | signatures, anchors and the witness outside Cloudflare | [cloudflare-takeover](runbooks/cloudflare-takeover.md); offsite backup restore |

No multi-region failover today: a deliberate trade for keeping the database in one EU jurisdiction during the pilot. The restore from the
offsite backup is the failover path ([backup-and-restore](../ops/backup-and-restore.md)).
