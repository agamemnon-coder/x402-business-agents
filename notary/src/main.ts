// The approval notary's process: its key pair and store on the data volume, the HTTP server behind Caddy.
//
//   NOTARY_DATA_DIR            the data volume (default /data; on Windows C:\ProgramData\PurserNotary\data): the key files (0600), enrolments.jsonl, notarized.jsonl
//   NOTARY_HOST, NOTARY_PORT   where it listens (default 127.0.0.1:8787; 0.0.0.0 inside its container)
//   NOTARY_TRUST_PROXY         "1" when Caddy is in front: the client address is X-Forwarded-For's first entry
//   NOTARY_ENROL_DELAY_HOURS   how long a signed enrolment change waits before it counts (default 24)
//   NOTARY_RATE_PER_CLIENT, NOTARY_RATE_TOTAL   requests per minute (default 30 and 300)
//   NOTARY_ROLE                "owner" (N1, N2, N3; the default) or "partner" (a bank or payment partner's notary:
//                              docs/security/partner-notaries.md); it serves that role's routes only
//   NOTARY_KEYS_DIR            where the two key files are, if not in NOTARY_DATA_DIR
//   NOTARY_DIALOUT_LISTEN         host:port: also be the hub of the notary link (notary/src/dialoutHub.ts), e.g. 0.0.0.0:7443,
//                              for notaries that dial out (N2 on the ThinkPad); their routes appear under /peer/<name>/
//   NOTARY_DIALOUT_PEERS          name=<SHA-256 of that notary's public keys>, comma-separated (required with the above);
//                              the hub's TLS certificate is made once beside the keys (link-tls-*.pem) and printed at each
//                              start (event "notary.link_tls_cert"): its hub_cert goes into each dialing notary's HUB_CERT.
//                              One from Purser's private CA (npm run pq-ca) is renewed in place, with its revocation
//                              list (link-tls-crl.pem): the dialing notary then pins the CA (HUB_CA_FILE)
//   NOTARY_DIALOUT_DEVICE_PEERS, NOTARY_DIALOUT_DEVICE_POLICIES, NOTARY_ATTEST_VERIFIER, NOTARY_COMPANY,
//   NOTARY_REVOCATIONS_FILE, NOTARY_LOST_NOTICES_DIR
//                              the laptops on the link must attest (TPM quote) before anything is relayed to them, and
//                              a lost laptop's report is forwarded to it (./linkAttestConfig.ts); a device peer without
//                              a policy, or policies without a verifier, and the notary refuses to start
//   NOTARY_LINK_PURSER_KEYS    Purser's public link keys, {ed25519, ml_dsa_65, key_id} (JSON; public): switches the
//                              post-quantum link on (POST /v1/link; ./link.ts), with an X-Wing link key in the data volume
//   NOTARY_LINK_REQUIRED       "1": the plaintext routes are refused; the notary answers Purser only over the link
//   NOTARY_TRUST_LIST          "1": this notary works only with a recent, signed list of what an owner took back (lost
//                              laptops, withdrawn releases), sent to POST /v1/trust-list (./trustList.ts); the owner role only; needs
//                              NOTARY_LINK_PURSER_KEYS and NOTARY_COMPANY; NOTARY_TRUST_LIST_MAX_MINUTES (default 60)
//   NOTARY_BANK_KEY            "1" (owner role): hold a share of a company's bank key (./bankKey.ts): an X-Wing key in the
//                              data volume to seal it to, the installed shares and the release log; POST /v1/bank-key/release
//
// At every start it prints its public keys (one JSON line, event "notary.public_keys"): the owner compares them and pins
// them in Purser. The first start makes the key pair (event "notary.keys_created"). Logs are JSON lines on stdout.

import { cosign, cosignatureVerifies } from "./cosign.js";
import { jsonLog, notaryServer, type Relay } from "./http.js";
import { defaultDataDir, loadOrCreateKeys, publicKeys } from "./keys.js";
import { PartnerStore } from "./partner.js";
import { keySha256 } from "./dialout.js";
import { parsePeers, startLinkHub, type LinkHub } from "./dialoutHub.js";
import { linkAttestationFrom } from "./linkAttestConfig.js";
import { pemBlocks } from "./linkPki.js";
import { certDer, certSha256, linkCert, linkTls } from "./selfCert.js";
import { NotaryStore } from "./store.js";
import { linkPublicKey, loadOrCreateLinkKey, parsePurserPin } from "./link.js";
import { trustListFrom } from "./trustList.js";
import { BankKeyStore, loadOrCreateBankKeyKem } from "./bankKey.js";

const env = process.env;
const log = jsonLog(process.stdout);
const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);

const dir = env.NOTARY_DATA_DIR ?? defaultDataDir();
const { keys, created } = loadOrCreateKeys(env.NOTARY_KEYS_DIR ?? dir);
// Self-test: a co-signature this key pair makes verifies with its public keys, both halves, before anything is served.
const probe = cosign(keys, "0".repeat(64), "0".repeat(64), "self-test", new Date().toISOString());
if (!cosignatureVerifies(probe, publicKeys(keys))) throw new Error("the notary's key pair failed its self-test; nothing is served");
if (created) log({ ts: new Date().toISOString(), level: "info", event: "notary.keys_created", dir, note: "back the key files up now (docs/security/approval-notary.md, key backup)" });
log({ ts: new Date().toISOString(), level: "info", event: "notary.public_keys", ...publicKeys(keys), key_sha256: keySha256({ ed25519: keys.ed25519Public, ml_dsa_65: keys.mlDsaPublic }) });

const role = env.NOTARY_ROLE === "partner" ? "partner" : "owner";
if (env.NOTARY_ROLE !== undefined && env.NOTARY_ROLE !== role) throw new Error(`NOTARY_ROLE is "owner" or "partner", not ${env.NOTARY_ROLE.slice(0, 20)}`);
const link = env.NOTARY_LINK_PURSER_KEYS ? { kem: loadOrCreateLinkKey(dir), purser: parsePurserPin(env.NOTARY_LINK_PURSER_KEYS), required: env.NOTARY_LINK_REQUIRED === "1" } : undefined;
if (link) log({ ts: new Date().toISOString(), level: "info", event: "notary.link_key", key_id: keys.keyId, ...linkPublicKey(link.kem), purser_key_id: link.purser.key_id, required: link.required });

const bankKey = role === "owner" && env.NOTARY_BANK_KEY === "1" ? { kem: loadOrCreateBankKeyKem(dir), store: new BankKeyStore(dir) } : undefined;
if (bankKey) log({ ts: new Date().toISOString(), level: "info", event: "notary.bank_key", key_id: keys.keyId, kem_kid: bankKey.kem.kid, x_wing: Buffer.from(bankKey.kem.publicKey).toString("base64url"), releases: bankKey.store.head() });
const store = new NotaryStore(dir);
const partners = role === "partner" ? new PartnerStore(dir) : undefined;
const trust = trustListFrom(env, dir, link?.purser, () => new Date(), role);
if (trust) log({ ts: new Date().toISOString(), level: "info", event: "notary.trust_list", waits: trust.refusal() });
const deps = { keys, store, now: () => new Date(), enrolDelayMs: num(env.NOTARY_ENROL_DELAY_HOURS, 24) * 3_600_000, ...(trust ? { trust: () => trust.refusal() } : {}) };
let hub: LinkHub | undefined;
if (env.NOTARY_DIALOUT_LISTEN) {
  const m = /^(.+):(\d{1,5})$/.exec(env.NOTARY_DIALOUT_LISTEN);
  if (!m) throw new Error("NOTARY_DIALOUT_LISTEN is host:port");
  // The hub's TLS certificate, kept beside the keys (made at the first start): each dialing notary pins it (HUB_CERT).
  // Under Purser's private CA (npm run pq-ca) the pair and its revocation lists are renewed there: read again every minute.
  const keysDir = env.NOTARY_KEYS_DIR ?? dir;
  linkCert(keysDir);
  const tls = linkTls(keysDir);
  const der = certDer(tls.cert);
  log({ ts: new Date().toISOString(), level: "info", event: "notary.link_tls_cert", cert_sha256: certSha256(der), hub_cert: der.toString("base64"), note: pemBlocks(tls.cert, "CERTIFICATE").length > 1 ? "from Purser's private CA: each dialing notary pins the CA (HUB_CA_FILE)" : "HUB_CERT= in each dialing notary's notary-link.conf" });
  const peers = parsePeers(env.NOTARY_DIALOUT_PEERS ?? "");
  const attest = await linkAttestationFrom(env, peers, (e) => log({ ts: new Date().toISOString(), level: "info", event: "link.attest", ...e }), undefined, trust);
  if (attest.attestation) log({ ts: new Date().toISOString(), level: "info", event: "link.attestation_required", peers: Object.keys(peers).filter((p) => attest.attestation!.required(p)) });
  hub = await startLinkHub({ keys, listen: { host: m[1]!.replace(/^\[|\]$/g, ""), port: Number(m[2]) }, peers, log, tls, tlsSource: () => linkTls(keysDir), ...attest });
}
const relay: Relay | undefined = hub?.relay;
const server = notaryServer(deps, {
  log,
  role,
  ...(partners ? { partners } : {}),
  trustProxy: env.NOTARY_TRUST_PROXY === "1",
  ...(link ? { link } : {}),
  ...(bankKey ? { bankKey } : {}),
  ...(trust ? { trust } : {}),
  limits: { perClientPerMinute: num(env.NOTARY_RATE_PER_CLIENT, 30), totalPerMinute: num(env.NOTARY_RATE_TOTAL, 300) },
  relay,
});
const host = env.NOTARY_HOST ?? "127.0.0.1";
const port = num(env.NOTARY_PORT, 8787);
server.listen(port, host, () => log({ ts: new Date().toISOString(), level: "info", event: "notary.listening", role, host, port, ...(partners ? partners.counts() : store.counts()) }));
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { void hub?.close(); server.close(() => process.exit(0)); });
