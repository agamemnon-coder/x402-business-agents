// Notary N2 on Purser OS (the ThinkPad appliance): the same notary as N1 (the same decision code, notarize.ts through
// http.ts `handler`, the same store and the same key format), with its own key pair, reached ONLY through its outbound
// link to the hub in N1's process (notary/src/dialout.ts). It opens no listening socket, and its systemd unit forbids it
// to bind one (SocketBindDeny=any, node-linux/systemd/purser-notary-n2.service).
//
//   node notary-n2.mjs keys <dir>     make the key pair in <dir> (a private tmpfs: node-linux/n2/notary-n2 seals it with
//                                     systemd-creds right after), print its public keys; refuses if any key file exists
//   node notary-n2.mjs public <dir>   print the public keys of the key pair in <dir>; never makes one
//   node notary-n2.mjs check-pin <f>  check Purser's link keys file as the running notary would; print its key_id
//   node notary-n2.mjs check-ca <f>   check the private CA's roots file (HUB_CA_FILE) the same way; print how many roots
//   node notary-n2.mjs run            serve over the link. Environment:
//       NOTARY_KEYS_DIR     the two key files (the unit's RuntimeDirectory, filled from its encrypted credentials)
//       NOTARY_DATA_DIR     the store (enrolments.jsonl, notarized.jsonl), on the encrypted state partition
//       NOTARY_DIALOUT_CONF    the hub to dial (default /etc/purser/notary-link.conf): KEY=VALUE lines, read as data
//       NOTARY_STATUS_FILE  where the link's state is written for purser-status (optional)
//       NOTARY_RATE_PER_CLIENT, NOTARY_RATE_TOTAL, NOTARY_ENROL_DELAY_HOURS   as for the server (main.ts)
//     and N1's three optional features, the same variables as main.ts (n2Features below):
//       NOTARY_LINK_PURSER_KEYS (JSON) or NOTARY_LINK_PURSER_KEYS_FILE (a file of it): Purser's public link keys; switch
//                           the post-quantum link on (POST /v1/link, GET /v1/link-key; ./link.ts), with an X-Wing
//                           link key made once in NOTARY_DATA_DIR. NOTARY_LINK_REQUIRED=1: the plaintext routes refused
//       NOTARY_BANK_KEY=1   hold a share of a company's bank key (./bankKey.ts; docs/security/bank-key-quorum.md): an
//                           X-Wing key in NOTARY_DATA_DIR to seal it to, the installed shares, POST /v1/bank-key/release
//       NOTARY_ATTEST_SOCKET   a Unix socket that answers a 32-byte nonce (hex, one line) with this machine's TPM quote
//                           (purser-attest-quote.socket, root; the notary itself never touches the TPM): N1's hub asks
//                           for one on every link and relays nothing to a laptop that does not attest
//     notary-n2 --configure-features writes these into /etc/purser/notary-n2.env, which the unit reads.
// A missing key pair is a refusal in `run`: the running notary never makes keys (they would not be sealed).

import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { connect, isIP } from "node:net";
import { isAbsolute, join } from "node:path";
import { cosign, cosignatureVerifies } from "./cosign.js";
import { handler, jsonLog } from "./http.js";
import { ED25519_FILE, loadOrCreateKeys, ML_DSA_FILE, publicKeys, type NotaryKeys } from "./keys.js";
import { keySha256 } from "./dialout.js";
import { startLinkClient } from "./dialoutClient.js";
import { NotaryStore } from "./store.js";
import { CrlMemory, DEFAULT_HUB_NAME, parseRoots } from "./linkPki.js";
import { certPem } from "./selfCert.js";
import { linkPublicKey, loadOrCreateLinkKey, parsePurserPin, type LinkKem, type PurserPin } from "./link.js";
import { BankKeyStore, loadOrCreateBankKeyKem, type BankKeyNotary } from "./bankKey.js";

export type LinkConf = { host: string; port: number; keySha256: string } & ({ cert: string; caFile?: undefined } | { cert?: undefined; caFile: string; hubName: string });

/** /etc/purser/notary-link.conf: HUB_ADDRESS (an IP literal: the firewall allows that address only, and no DNS is
 * needed outside a tunnel), HUB_PORT, HUB_KEY_SHA256 (the hub's key hash, 64 hex), and the hub's pinned TLS certificate:
 * HUB_CERT (base64 of its DER) or HUB_CERT_FILE (an absolute path to a file holding that base64, or the PEM, as N1's
 * `cli.js hub-cert --out` writes it), or, instead of one certificate, Purser's private CA: HUB_CA_FILE (an absolute path
 * to its root certificate, PEM; two during a root rollover) and optionally HUB_NAME (the name in the hub's certificate,
 * n1-hub). Under the CA the hub's certificate is short-lived and renewed without touching this file, and a current
 * revocation list is required (./linkPki.ts). Comments with #; nothing else. */
export function parseLinkConf(text: string, readFile: (path: string) => string = (p) => readFileSync(p, "utf8")): LinkConf {
  const v: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(HUB_ADDRESS|HUB_PORT|HUB_KEY_SHA256|HUB_CERT|HUB_CERT_FILE|HUB_CA_FILE|HUB_NAME)=(\S+)$/.exec(line);
    if (!m) throw new Error(`notary-link.conf: an unknown or malformed line (only HUB_ADDRESS=, HUB_PORT=, HUB_KEY_SHA256=, HUB_CERT=, HUB_CERT_FILE=, HUB_CA_FILE= or HUB_NAME=)`);
    if (v[m[1]!] !== undefined) throw new Error(`notary-link.conf: ${m[1]} twice`);
    v[m[1]!] = m[2]!;
  }
  const host = v.HUB_ADDRESS ?? "";
  if (!isIP(host)) throw new Error("notary-link.conf: HUB_ADDRESS must be the hub's IPv4 or IPv6 address");
  const port = Number(v.HUB_PORT);
  if (!/^\d{1,5}$/.test(v.HUB_PORT ?? "") || port < 1 || port > 65535) throw new Error("notary-link.conf: HUB_PORT must be 1-65535");
  if (!/^[0-9a-f]{64}$/.test(v.HUB_KEY_SHA256 ?? "")) throw new Error("notary-link.conf: HUB_KEY_SHA256 must be 64 lowercase hex (the hub's key_sha256)");
  // The hub's TLS certificate, pinned (notary/src/dialoutClient.ts): base64 of its DER, as N1 prints it at start
  // (event "notary.link_tls_cert", hub_cert) and at install (cli.js hub-cert). Required: the link never connects with
  // certificate validation off. One source only: both lines is a refusal, not a choice.
  if (v.HUB_CERT !== undefined && v.HUB_CERT_FILE !== undefined) throw new Error("notary-link.conf: HUB_CERT and HUB_CERT_FILE both set: keep one");
  if (v.HUB_CA_FILE !== undefined) {
    if (v.HUB_CERT !== undefined || v.HUB_CERT_FILE !== undefined) throw new Error("notary-link.conf: HUB_CA_FILE beside HUB_CERT or HUB_CERT_FILE: keep one (one pinned certificate, or the CA)");
    if (!isAbsolute(v.HUB_CA_FILE)) throw new Error("notary-link.conf: HUB_CA_FILE must be an absolute path");
    const hubName = v.HUB_NAME ?? DEFAULT_HUB_NAME;
    if (!/^[a-z0-9][a-z0-9:._-]{0,59}$/.test(hubName)) throw new Error("notary-link.conf: HUB_NAME is the name in the hub's certificate, such as n1-hub");
    let pem: string;
    try { pem = readFile(v.HUB_CA_FILE); } catch { throw new Error("notary-link.conf: HUB_CA_FILE cannot be read"); }
    try { parseRoots(pem); } catch (e) { throw new Error(`notary-link.conf: HUB_CA_FILE: ${(e as Error).message}`, { cause: e }); }
    return { host, port, keySha256: v.HUB_KEY_SHA256!, caFile: v.HUB_CA_FILE, hubName };
  }
  if (v.HUB_NAME !== undefined) throw new Error("notary-link.conf: HUB_NAME goes with HUB_CA_FILE");
  let certB64 = v.HUB_CERT ?? "";
  if (v.HUB_CERT_FILE !== undefined) {
    if (!isAbsolute(v.HUB_CERT_FILE)) throw new Error("notary-link.conf: HUB_CERT_FILE must be an absolute path");
    let text: string;
    try { text = readFile(v.HUB_CERT_FILE); } catch { throw new Error("notary-link.conf: HUB_CERT_FILE cannot be read"); }
    certB64 = text.length > 16_384 ? "" : text.replace(/-----(BEGIN|END) CERTIFICATE-----|\s+/g, "");
  }
  if (!/^[A-Za-z0-9+/]{100,4000}={0,2}$/.test(certB64)) throw new Error("notary-link.conf: HUB_CERT must be the hub's TLS certificate, base64 of its DER (N1's notary.link_tls_cert hub_cert, or cli.js hub-cert)");
  let cert: string;
  try { cert = certPem(Buffer.from(certB64, "base64")); new X509Certificate(cert); } catch { throw new Error("notary-link.conf: HUB_CERT is not a certificate"); }
  return { host, port, keySha256: v.HUB_KEY_SHA256!, cert };
}

export interface N2Features { link?: { kem: LinkKem; purser: PurserPin; required: boolean }; bankKey?: BankKeyNotary; attest?: (nonce: Buffer) => Promise<Record<string, unknown> | null> }

/** N2's optional features from its environment: the same variables, and the same meaning, as N1's main.ts, so N2
 *  answers the post-quantum link, holds a bank-key share and attests to N1 exactly as N1's configuration asks. A
 *  malformed value is an error at start (fail closed), never a feature silently off. */
export function n2Features(env: NodeJS.ProcessEnv, dataDir: string, readFile: (path: string) => string = (p) => readFileSync(p, "utf8")): N2Features {
  const out: N2Features = {};
  if (env.NOTARY_LINK_PURSER_KEYS !== undefined && env.NOTARY_LINK_PURSER_KEYS_FILE !== undefined) throw new Error("NOTARY_LINK_PURSER_KEYS and NOTARY_LINK_PURSER_KEYS_FILE both set: keep one");
  const pin = env.NOTARY_LINK_PURSER_KEYS ?? (env.NOTARY_LINK_PURSER_KEYS_FILE ? readFile(env.NOTARY_LINK_PURSER_KEYS_FILE) : undefined);
  if (pin !== undefined) out.link = { kem: loadOrCreateLinkKey(dataDir), purser: parsePurserPin(pin), required: env.NOTARY_LINK_REQUIRED === "1" };
  else if (env.NOTARY_LINK_REQUIRED === "1") throw new Error("NOTARY_LINK_REQUIRED=1 without Purser's link keys: nothing could be answered");
  if (env.NOTARY_BANK_KEY !== undefined && env.NOTARY_BANK_KEY !== "1" && env.NOTARY_BANK_KEY !== "0") throw new Error("NOTARY_BANK_KEY is 1 or 0");
  if (env.NOTARY_BANK_KEY === "1") out.bankKey = { kem: loadOrCreateBankKeyKem(dataDir), store: new BankKeyStore(dataDir) };
  if (env.NOTARY_ATTEST_SOCKET) {
    if (!isAbsolute(env.NOTARY_ATTEST_SOCKET)) throw new Error("NOTARY_ATTEST_SOCKET must be an absolute path");
    out.attest = attestViaSocket(env.NOTARY_ATTEST_SOCKET);
  }
  return out;
}

/** The hub's nonce to the local quote helper (purser-attest-quote.socket: one hex line in, one JSON object out) and
 *  its answer back. Anything else (no socket, a timeout, too much, not one JSON object) is null: no evidence, and the
 *  hub, which checks every quote itself, then relays nothing here. Never a reason to drop the link. */
export function attestViaSocket(path: string, timeoutMs = 60_000, maxBytes = 1 << 20): (nonce: Buffer) => Promise<Record<string, unknown> | null> {
  return (nonce) => new Promise((resolve) => {
    if (nonce.length !== 32) return resolve(null);
    let buf = "", done = false;
    const finish = (v: Record<string, unknown> | null) => { if (done) return; done = true; clearTimeout(t); s.destroy(); resolve(v); };
    const s = connect(path);
    const t = setTimeout(() => finish(null), timeoutMs);
    s.setEncoding("utf8");
    s.on("connect", () => s.write(`${nonce.toString("hex")}\n`));
    s.on("data", (c: string) => { buf += c; if (buf.length > maxBytes) finish(null); });
    s.on("end", () => { try { const v = JSON.parse(buf) as unknown; finish(v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null); } catch { finish(null); } });
    s.on("error", () => finish(null));
  });
}

const sha = (k: NotaryKeys) => keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic });
/** On stdout exactly what N1's console prints (cli.js keys), so it goes into the policy settings as it is (keys.N2);
 * the key hash N1's hub pins (NOTARY_DIALOUT_PEERS) on stderr. */
function print(k: NotaryKeys): void {
  process.stdout.write(`${JSON.stringify(publicKeys(k), null, 2)}\n`);
  process.stderr.write(`key_sha256 ${sha(k)}  (for N1's NOTARY_DIALOUT_PEERS=n2=<this>; its first 16 hex are the key_id)\n`);
}

function existing(dir: string): NotaryKeys {
  if (!existsSync(join(dir, ED25519_FILE)) || !existsSync(join(dir, ML_DSA_FILE))) throw new Error(`no key pair in ${dir}`);
  return loadOrCreateKeys(dir).keys;
}

function run(env: NodeJS.ProcessEnv): void {
  const log = jsonLog(process.stdout);
  const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);
  const keysDir = env.NOTARY_KEYS_DIR, dataDir = env.NOTARY_DATA_DIR;
  if (!keysDir || !dataDir) throw new Error("NOTARY_KEYS_DIR and NOTARY_DATA_DIR are required");
  const keys = existing(keysDir);
  const probe = cosign(keys, "0".repeat(64), "0".repeat(64), "self-test", new Date().toISOString());
  if (!cosignatureVerifies(probe, publicKeys(keys))) throw new Error("the notary's key pair failed its self-test; nothing is served");
  const conf = parseLinkConf(readFileSync(env.NOTARY_DIALOUT_CONF ?? "/etc/purser/notary-link.conf", "utf8"));
  log({ ts: new Date().toISOString(), level: "info", event: "notary.public_keys", ...publicKeys(keys), key_sha256: sha(keys) });
  const features = n2Features(env, dataDir);
  if (features.link) log({ ts: new Date().toISOString(), level: "info", event: "notary.link_key", key_id: keys.keyId, ...linkPublicKey(features.link.kem), purser_key_id: features.link.purser.key_id, required: features.link.required });
  if (features.bankKey) log({ ts: new Date().toISOString(), level: "info", event: "notary.bank_key", key_id: keys.keyId, kem_kid: features.bankKey.kem.kid, x_wing: Buffer.from(features.bankKey.kem.publicKey).toString("base64url"), releases: features.bankKey.store.head() });
  log({ ts: new Date().toISOString(), level: "info", event: "notary.attestation", via: features.attest ? "socket" : "none" });
  const store = new NotaryStore(dataDir);
  const handle = handler({ keys, store, now: () => new Date(), enrolDelayMs: num(env.NOTARY_ENROL_DELAY_HOURS, 24) * 3_600_000 }, {
    log,
    ...(features.link ? { link: features.link } : {}),
    ...(features.bankKey ? { bankKey: features.bankKey } : {}),
    limits: { perClientPerMinute: num(env.NOTARY_RATE_PER_CLIENT, 30), totalPerMinute: num(env.NOTARY_RATE_TOTAL, 300) },
  });
  const statusFile = env.NOTARY_STATUS_FILE;
  const client = startLinkClient({
    keys, handle, log,
    hub: conf.caFile === undefined ? conf : {
      host: conf.host, port: conf.port, keySha256: conf.keySha256,
      ca: { pem: () => readFileSync(conf.caFile, "utf8"), name: conf.hubName, memory: new CrlMemory(join(dataDir, "link-crls.json")) },
    },
    ...(features.attest ? { attest: features.attest } : {}),
    onStatus: (s) => {
      if (!statusFile) return;
      try { writeFileSync(`${statusFile}.tmp`, `${JSON.stringify({ ...s, key_id: keys.keyId, hub: `${conf.host}:${conf.port}` })}\n`, { mode: 0o600 }); renameSync(`${statusFile}.tmp`, statusFile); } catch { /* the status file is a convenience */ }
    },
  });
  log({ ts: new Date().toISOString(), level: "info", event: "notary.link_dialing", hub: `${conf.host}:${conf.port}`, hub_key_id: conf.keySha256.slice(0, 16), ...store.counts() });
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => { void client.stop().then(() => process.exit(0)); });
}

function main(argv: string[]): void {
  const [cmd, dir] = argv;
  if (cmd === "keys" && dir) {
    if (existsSync(join(dir, ED25519_FILE)) || existsSync(join(dir, ML_DSA_FILE))) throw new Error(`a key file is already in ${dir}: N2's key pair is made once`);
    const { keys, created } = loadOrCreateKeys(dir);
    if (!created) throw new Error("the key pair was not made");
    print(keys);
    return;
  }
  if (cmd === "public" && dir) {
    print(existing(dir));
    return;
  }
  if (cmd === "check-pin" && dir) {
    // notary-n2 --configure-features: Purser's link keys, checked by the parser the running notary uses.
    process.stdout.write(`${parsePurserPin(readFileSync(dir, "utf8")).key_id}\n`);
    return;
  }
  if (cmd === "check-ca" && dir) {
    // notary-n2 --configure-link ... --ca: the CA's roots, read as the link reads them.
    process.stdout.write(`${parseRoots(readFileSync(dir, "utf8")).length}\n`);
    return;
  }
  if (cmd === "run") return run(process.env);
  process.stderr.write("usage: notary-n2.mjs keys <dir> | public <dir> | check-pin <file> | check-ca <file> | run\n");
  process.exitCode = 2;
}

// Run only as the entry point (the tests import parseLinkConf, n2Features and attestViaSocket).
if (process.argv[1] && /(?:^|[\\/])(?:n2\.ts|notary-n2\.mjs)$/.test(process.argv[1])) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`notary-n2: ${(e as Error).message}\n`); process.exitCode = 1; }
}
