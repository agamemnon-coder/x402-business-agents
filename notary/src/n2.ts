// Notary N2 on Purser OS (the ThinkPad appliance): the same notary as N1 (the same decision code, notarize.ts through
// http.ts `handler`, the same store and the same key format), with its own key pair, reached ONLY through its outbound
// link to the hub in N1's process (notary/src/dialout.ts). It opens no listening socket, and its systemd unit forbids it
// to bind one (SocketBindDeny=any, node-linux/systemd/purser-notary-n2.service).
//
//   node notary-n2.mjs keys <dir>     make the key pair in <dir> (a private tmpfs: node-linux/n2/notary-n2 seals it with
//                                     systemd-creds right after), print its public keys; refuses if any key file exists
//   node notary-n2.mjs public <dir>   print the public keys of the key pair in <dir>; never makes one
//   node notary-n2.mjs run            serve over the link. Environment:
//       NOTARY_KEYS_DIR     the two key files (the unit's RuntimeDirectory, filled from its encrypted credentials)
//       NOTARY_DATA_DIR     the store (enrolments.jsonl, notarized.jsonl), on the encrypted state partition
//       NOTARY_DIALOUT_CONF    the hub to dial (default /etc/purser/notary-link.conf): KEY=VALUE lines, read as data
//       NOTARY_STATUS_FILE  where the link's state is written for purser-status (optional)
//       NOTARY_RATE_PER_CLIENT, NOTARY_RATE_TOTAL, NOTARY_ENROL_DELAY_HOURS   as for the server (main.ts)
// A missing key pair is a refusal in `run`: the running notary never makes keys (they would not be sealed).

import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import { join } from "node:path";
import { cosign, cosignatureVerifies } from "./cosign.js";
import { handler, type Log } from "./http.js";
import { ED25519_FILE, loadOrCreateKeys, ML_DSA_FILE, publicKeys, type NotaryKeys } from "./keys.js";
import { keySha256 } from "./dialout.js";
import { startLinkClient } from "./dialoutClient.js";
import { NotaryStore } from "./store.js";
import { certPem } from "./selfCert.js";

export interface LinkConf { host: string; port: number; keySha256: string; cert: string }

/** /etc/purser/notary-link.conf: HUB_ADDRESS (an IP literal: the firewall allows that address only, and no DNS is
 * needed outside a tunnel), HUB_PORT, HUB_KEY_SHA256 (the hub's key hash, 64 hex), HUB_CERT (the hub's TLS
 * certificate, base64 of its DER: pinned). Comments with #; nothing else. */
export function parseLinkConf(text: string): LinkConf {
  const v: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^(HUB_ADDRESS|HUB_PORT|HUB_KEY_SHA256|HUB_CERT)=(\S+)$/.exec(line);
    if (!m) throw new Error(`notary-link.conf: an unknown or malformed line (only HUB_ADDRESS=, HUB_PORT=, HUB_KEY_SHA256=, HUB_CERT=)`);
    if (v[m[1]!] !== undefined) throw new Error(`notary-link.conf: ${m[1]} twice`);
    v[m[1]!] = m[2]!;
  }
  const host = v.HUB_ADDRESS ?? "";
  if (!isIP(host)) throw new Error("notary-link.conf: HUB_ADDRESS must be the hub's IPv4 or IPv6 address");
  const port = Number(v.HUB_PORT);
  if (!/^\d{1,5}$/.test(v.HUB_PORT ?? "") || port < 1 || port > 65535) throw new Error("notary-link.conf: HUB_PORT must be 1-65535");
  if (!/^[0-9a-f]{64}$/.test(v.HUB_KEY_SHA256 ?? "")) throw new Error("notary-link.conf: HUB_KEY_SHA256 must be 64 lowercase hex (the hub's key_sha256)");
  // The hub's TLS certificate, pinned (notary/src/dialoutClient.ts): base64 of its DER, as N1 prints it at start
  // (event "notary.link_tls_cert", hub_cert). Required: the link never connects with certificate validation off.
  const certB64 = v.HUB_CERT ?? "";
  if (!/^[A-Za-z0-9+/]{100,4000}={0,2}$/.test(certB64)) throw new Error("notary-link.conf: HUB_CERT must be the hub's TLS certificate, base64 of its DER (N1's notary.link_tls_cert hub_cert)");
  let cert: string;
  try { cert = certPem(Buffer.from(certB64, "base64")); new X509Certificate(cert); } catch { throw new Error("notary-link.conf: HUB_CERT is not a certificate"); }
  return { host, port, keySha256: v.HUB_KEY_SHA256!, cert };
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
  const log: Log = (line) => process.stdout.write(`${JSON.stringify(line)}\n`);
  const num = (v: string | undefined, d: number) => (v && /^\d+$/.test(v) ? Number(v) : d);
  const keysDir = env.NOTARY_KEYS_DIR, dataDir = env.NOTARY_DATA_DIR;
  if (!keysDir || !dataDir) throw new Error("NOTARY_KEYS_DIR and NOTARY_DATA_DIR are required");
  const keys = existing(keysDir);
  const probe = cosign(keys, "0".repeat(64), "0".repeat(64), "self-test", new Date().toISOString());
  if (!cosignatureVerifies(probe, publicKeys(keys))) throw new Error("the notary's key pair failed its self-test; nothing is served");
  const conf = parseLinkConf(readFileSync(env.NOTARY_DIALOUT_CONF ?? "/etc/purser/notary-link.conf", "utf8"));
  log({ ts: new Date().toISOString(), level: "info", event: "notary.public_keys", ...publicKeys(keys), key_sha256: sha(keys) });
  const store = new NotaryStore(dataDir);
  const handle = handler({ keys, store, now: () => new Date(), enrolDelayMs: num(env.NOTARY_ENROL_DELAY_HOURS, 24) * 3_600_000 }, {
    log,
    limits: { perClientPerMinute: num(env.NOTARY_RATE_PER_CLIENT, 30), totalPerMinute: num(env.NOTARY_RATE_TOTAL, 300) },
  });
  const statusFile = env.NOTARY_STATUS_FILE;
  const client = startLinkClient({
    keys, hub: conf, handle, log,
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
  if (cmd === "run") return run(process.env);
  process.stderr.write("usage: notary-n2.mjs keys <dir> | public <dir> | run\n");
  process.exitCode = 2;
}

// Run only as the entry point (the tests import parseLinkConf).
if (process.argv[1] && /(?:^|[\\/])(?:n2\.ts|notary-n2\.mjs)$/.test(process.argv[1])) {
  try { main(process.argv.slice(2)); } catch (e) { process.stderr.write(`notary-n2: ${(e as Error).message}\n`); process.exitCode = 1; }
}
