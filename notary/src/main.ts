// The approval notary's process: its key pair and store on the data volume, the HTTP server behind Caddy.
//
//   NOTARY_DATA_DIR            the data volume (default /data; on Windows C:\ProgramData\PurserNotary\data): the key files (0600), enrolments.jsonl, notarized.jsonl
//   NOTARY_HOST, NOTARY_PORT   where it listens (default 127.0.0.1:8787; 0.0.0.0 inside its container)
//   NOTARY_TRUST_PROXY         "1" when Caddy is in front: the client address is X-Forwarded-For's first entry
//   NOTARY_ENROL_DELAY_HOURS   how long a signed enrolment change waits before it counts (default 24)
//   NOTARY_RATE_PER_CLIENT, NOTARY_RATE_TOTAL   requests per minute (default 30 and 300)
//   NOTARY_LINK_PURSER_KEYS    Purser's public link keys, {ed25519, ml_dsa_65, key_id} (JSON; public): switches the
//                              post-quantum link on (POST /v1/link; ./link.ts), with an X-Wing link key in the data volume
//   NOTARY_LINK_REQUIRED       "1": the plaintext routes are refused; the notary answers Purser only over the link
//
// At every start it prints its public keys (one JSON line, event "notary.public_keys"): the owner compares them and pins
// them in Purser. The first start makes the key pair (event "notary.keys_created"). Logs are JSON lines on stdout.

import { cosign, cosignatureVerifies } from "./cosign.js";
import { notaryServer, type Log } from "./http.js";
import { defaultDataDir, loadOrCreateKeys, publicKeys } from "./keys.js";
import { NotaryStore } from "./store.js";
import { linkPublicKey, loadOrCreateLinkKey, parsePurserPin } from "./link.js";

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

const link = env.NOTARY_LINK_PURSER_KEYS ? { kem: loadOrCreateLinkKey(dir), purser: parsePurserPin(env.NOTARY_LINK_PURSER_KEYS), required: env.NOTARY_LINK_REQUIRED === "1" } : undefined;
if (link) log({ ts: new Date().toISOString(), level: "info", event: "notary.link_key", key_id: keys.keyId, ...linkPublicKey(link.kem), purser_key_id: link.purser.key_id, required: link.required });

const store = new NotaryStore(dir);
const deps = { keys, store, now: () => new Date(), enrolDelayMs: num(env.NOTARY_ENROL_DELAY_HOURS, 24) * 3_600_000 };
const server = notaryServer(deps, {
  log,
  trustProxy: env.NOTARY_TRUST_PROXY === "1",
  ...(link ? { link } : {}),
  limits: { perClientPerMinute: num(env.NOTARY_RATE_PER_CLIENT, 30), totalPerMinute: num(env.NOTARY_RATE_TOTAL, 300) },
});
const host = env.NOTARY_HOST ?? "127.0.0.1";
const port = num(env.NOTARY_PORT, 8787);
server.listen(port, host, () => log({ ts: new Date().toISOString(), level: "info", event: "notary.listening", host, port, ...store.counts() }));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
