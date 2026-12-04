// The approval notary's process: its key pair and store on the data volume, the HTTP server behind Caddy.
//
//   NOTARY_DATA_DIR            the data volume (default /data; on Windows C:\ProgramData\PurserNotary\data): the key files (0600), enrolments.jsonl, notarized.jsonl
//   NOTARY_HOST, NOTARY_PORT   where it listens (default 127.0.0.1:8787; 0.0.0.0 inside its container)
//   NOTARY_TRUST_PROXY         "1" when Caddy is in front: the client address is X-Forwarded-For's first entry
//   NOTARY_ENROL_DELAY_HOURS   how long a signed enrolment change waits before it counts (default 24)
//   NOTARY_RATE_PER_CLIENT, NOTARY_RATE_TOTAL   requests per minute (default 30 and 300)
//   NOTARY_ROLE                "owner" (N1, N2, N3; the default) or "partner" (a bank or payment partner's notary:
//                              docs/security/partner-notaries.md); it serves that role's routes only
//
// At every start it prints its public keys (one JSON line, event "notary.public_keys"): the owner compares them and pins
// them in Purser. The first start makes the key pair (event "notary.keys_created"). Logs are JSON lines on stdout.

import { cosign, cosignatureVerifies } from "./cosign.js";
import { notaryServer, type Log } from "./http.js";
import { defaultDataDir, loadOrCreateKeys, publicKeys } from "./keys.js";
import { PartnerStore } from "./partner.js";
import { NotaryStore } from "./store.js";

const env = process.env;
const log: Log = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

const dir = env.NOTARY_DATA_DIR ?? defaultDataDir();
const { keys, created } = loadOrCreateKeys(dir);
// Self-test: a co-signature this key pair makes verifies with its public keys, both halves, before anything is served.
const probe = cosign(keys, "0".repeat(64), "0".repeat(64), "self-test", new Date().toISOString());
if (!cosignatureVerifies(probe, publicKeys(keys))) throw new Error("the notary's key pair failed its self-test; nothing is served");
if (created) log({ ts: new Date().toISOString(), level: "info", event: "notary.keys_created", dir, note: "back the key files up now (docs/security/approval-notary.md, key backup)" });
log({ ts: new Date().toISOString(), level: "info", event: "notary.public_keys", ...publicKeys(keys) });

const role = env.NOTARY_ROLE === "partner" ? "partner" : "owner";
if (env.NOTARY_ROLE !== undefined && env.NOTARY_ROLE !== role) throw new Error(`NOTARY_ROLE is "owner" or "partner", not ${env.NOTARY_ROLE.slice(0, 20)}`);
const store = new NotaryStore(dir);
const partners = role === "partner" ? new PartnerStore(dir) : undefined;
const deps = { keys, store, now: () => new Date(), enrolDelayMs: num(env.NOTARY_ENROL_DELAY_HOURS, 24) * 3_600_000 };
const server = notaryServer(deps, {
  log,
  role,
  ...(partners ? { partners } : {}),
  trustProxy: env.NOTARY_TRUST_PROXY === "1",
  limits: { perClientPerMinute: num(env.NOTARY_RATE_PER_CLIENT, 30), totalPerMinute: num(env.NOTARY_RATE_TOTAL, 300) },
});
const host = env.NOTARY_HOST ?? "127.0.0.1";
const port = num(env.NOTARY_PORT, 8787);
server.listen(port, host, () => log({ ts: new Date().toISOString(), level: "info", event: "notary.listening", role, host, port, ...(partners ? partners.counts() : store.counts()) }));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
