// The notary's console, run by the owner on the VPS (never over the network):
//   node dist/cli.js keys                       the public keys to pin in Purser (the key pair must exist: start once)
//   node dist/cli.js keys --create              makes the pair first, in an empty data folder (a Linux node seals it, the
//                                               recovery notary splits it, before anything starts); refused when either
//                                               key file is there
//   node dist/cli.js dialout-key                   the SHA-256 of those keys, which a linked notary pins for this hub
//                                               (HUB_KEY_SHA256 in N2's notary-link.conf; notary/src/dialout.ts)
//   node dist/cli.js enrol <bundle.json> [--replace] [--yes]
//                                               a company's enrolment, from the bundle Purser exports
//                                               (npm run notary -- bundle <proposal id>): shows each passkey's
//                                               fingerprint, the people and the policy, asks for "yes", records it
//   node dist/cli.js hub-cert [--out <file>]    the notary link hub's TLS certificate (made once beside the keys, as the
//                                               hub makes it at start): its SHA-256 and hub_cert (base64 DER) on stdout;
//                                               with --out, the base64 also into <file> (0644; public) for N2's
//                                               notary-n2 --configure-link ... @<file> (HUB_CERT_FILE)
//   node dist/cli.js show <company>             the enrolment in force
//   node dist/cli.js partner-enrol <bundle.json> [--replace] [--yes]
//                                               a PARTNER notary (NOTARY_ROLE=partner) enrols a tenant from the minimal
//                                               bundle the company hands it (npm run notary -- partner-bundle <id>):
//                                               shows each passkey's fingerprint, the bands and the window, asks for
//                                               "yes", records it and prints the signed receipt for the company
//   node dist/cli.js partner-show <tenant>      a partner's enrolment in force for a tenant reference
//   node dist/cli.js bank-key-pub               this notary's X-Wing key for the bank-key ceremony (public)
//   node dist/cli.js bank-key-install <share.json> [--replace] [--yes]
//                                               this notary's sealed share of a company's bank key and its manifest,
//                                               from the owner's ceremony (npm run bank-key -- seal): shows the set, the
//                                               notaries, the executors and the window, asks for "yes", checks the share
//                                               opens here, records it (docs/security/bank-key-quorum.md)
// Restart the notary after an enrolment: it reads its store at start. NOTARY_DATA_DIR (and NOTARY_KEYS_DIR, when the
// key files are elsewhere) as for the server.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { readEnrolment } from "./enrolment.js";
import { defaultDataDir, ED25519_FILE, loadOrCreateKeys, ML_DSA_FILE, publicKeys } from "./keys.js";
import { keySha256 } from "./dialout.js";
import { enrolOnConsole } from "./notarize.js";
import { PartnerStore, partnerEnrolOnConsole, readPartnerEnrolment } from "./partner.js";
import { NotaryStore } from "./store.js";
import { fingerprint } from "./webauthn.js";
import { pemBlocks } from "./linkPki.js";
import { certDer, certSha256, linkCert } from "./selfCert.js";
import { BankKeyStore, installBankKey, loadOrCreateBankKeyKem, manifestSchema } from "./bankKey.js";

const dir = process.env.NOTARY_DATA_DIR ?? defaultDataDir();
const keysDir = process.env.NOTARY_KEYS_DIR ?? dir;
const [cmd, arg, ...flags] = process.argv.slice(2);
const out = (s: string) => process.stdout.write(`${s}\n`);

function keys() {
  if (!existsSync(join(keysDir, ED25519_FILE))) throw new Error(`no key pair in ${keysDir}: start the notary once, it makes one (or run: keys --create)`);
  return loadOrCreateKeys(keysDir).keys;
}

/** A new key pair in a folder that holds none of it: never a second pair, never the missing half of one. */
function newKeys() {
  const there = [ED25519_FILE, ML_DSA_FILE].filter((f) => existsSync(join(keysDir, f)));
  if (there.length) throw new Error(`${there.join(" and ")} already in ${keysDir}: nothing was made`);
  return loadOrCreateKeys(keysDir).keys;
}

async function main(): Promise<void> {
  if (cmd === "keys" && (arg === undefined || arg === "--create")) {
    out(JSON.stringify(publicKeys(arg ? newKeys() : keys()), null, 2));
    return;
  }
  if (cmd === "dialout-key") {
    const k = keys();
    out(JSON.stringify({ key_id: k.keyId, key_sha256: keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic }) }, null, 2));
    return;
  }
  if (cmd === "hub-cert") {
    // The hub's certificate is public: N2 pins it (HUB_CERT). Made here exactly as the hub makes it (linkCert), so the
    // installer can print it before the first link, and the hub's own start then reuses this same file.
    keys();
    const { cert } = linkCert(keysDir);
    const der = certDer(cert);
    // From Purser's private CA (npm run pq-ca) it is renewed every few weeks: pinning this one would end with it.
    if (pemBlocks(cert, "CERTIFICATE").length > 1) throw new Error("this hub's certificate is from Purser's private CA: the notaries pin the CA (roots.pem of npm run pq-ca), with notary-n2 --configure-link <ip> <port> <key> --ca <file>");
    const outFile = arg === "--out" ? flags[0] : undefined;
    if (arg !== undefined && (arg !== "--out" || !outFile)) throw new Error("usage: cli.js hub-cert [--out <file>]");
    if (outFile) writeFileSync(outFile, `${der.toString("base64")}\n`, { mode: 0o644 });
    out(JSON.stringify({ cert_sha256: certSha256(der), hub_cert: der.toString("base64"), ...(outFile ? { written: outFile } : {}) }, null, 2));
    return;
  }
  if (cmd === "show" && arg) {
    const r = new NotaryStore(dir).active(arg, new Date());
    if (!r) { out(`${arg}: no enrolment in force`); process.exitCode = 1; return; }
    out(JSON.stringify({ company: r.company, version: r.version, terms_sha256: r.terms_sha256, active_from: r.active_from, via: r.via, passkeys: r.enrolment.passkeys.map((k) => ({ person: k.person, alg: k.alg, fingerprint: fingerprint(k.spki), rp_id: k.rp_id, origin: k.origin })), policy: { ...r.enrolment.policy, payees: `${r.enrolment.policy.payees.length} payees` }, quorum: r.enrolment.quorum }, null, 2));
    return;
  }
  if (cmd === "enrol" && arg) {
    const bundle = JSON.parse(readFileSync(arg, "utf8")) as { terms?: unknown };
    if (typeof bundle.terms !== "string") throw new Error("the bundle has no terms");
    const { enrolment: e, sha256 } = readEnrolment(bundle.terms);
    out(`Company ${e.company}, enrolment version ${e.version}, terms hash ${sha256}`);
    out("Passkeys the notary will trust. Compare each fingerprint with the one the phone showed when the passkey was enrolled:");
    for (const k of e.passkeys) out(`  ${k.person}  ${k.alg}  ${fingerprint(k.spki)}  (${k.origin})`);
    const k = keys();
    const me = e.quorum.notaries.find((n) => n.key_id === k.keyId);
    out(`Notaries: ${e.quorum.notaries.map((n) => `${n.name} ${n.key_id}${n.online === "no" ? " (offline recovery)" : ""}`).join(", ")}; this notary is ${me ? me.name : "NOT one of them (its co-signatures will not count)"}`);
    for (const t of e.quorum.tiers) out(`  above ${e.policy.currency} ${t.above}: the CFO and ${t.k} of ${t.from.join(", ")}`);
    out(`Policy: ${e.policy.currency} at most ${e.policy.max_amount} per payment; ${e.policy.min_people} ${e.policy.min_people === "1" ? "person" : "different people"}; ${e.policy.payees.length} payees (allow-list hash ${e.policy.payees_sha256}); approval window at most ${e.policy.max_window_hours} h`);
    if (!flags.includes("--yes")) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question('Type "yes" if every fingerprint is the one the phone showed: ')).trim();
      rl.close();
      if (answer !== "yes") { out("Nothing was enrolled."); process.exitCode = 1; return; }
    }
    const store = new NotaryStore(dir);
    const r = enrolOnConsole({ keys: k, store, now: () => new Date(), enrolDelayMs: 0 }, bundle, { replace: flags.includes("--replace") });
    if (!r.ok) { out(`Refused (${r.code}): ${r.reason}`); process.exitCode = 1; return; }
    out(`Enrolled ${r.company} version ${r.version}, in force from ${r.active_from}. Restart the notary so it reads it.`);
    out("This notary's signed receipt of the policy (not secret; carry it to Purser with the other notaries' receipts):");
    out(JSON.stringify(r.receipt));
    return;
  }
  if (cmd === "partner-show" && arg) {
    const r = new PartnerStore(dir).active(arg, new Date());
    if (!r) { out(`${arg}: no partner enrolment in force`); process.exitCode = 1; return; }
    const e = r.enrolment;
    out(JSON.stringify({ tenant: r.tenant, version: r.version, terms_sha256: r.terms_sha256, active_from: r.active_from, via: r.via, partner: e.partner, passkeys: e.passkeys.map((k) => ({ person: k.person, alg: k.alg, fingerprint: fingerprint(k.spki), rp_id: k.rp_id, origin: k.origin })), min_people: e.min_people, bands: e.bands, max_window_hours: e.max_window_hours }, null, 2));
    return;
  }
  if (cmd === "partner-enrol" && arg) {
    const bundle = JSON.parse(readFileSync(arg, "utf8")) as { terms?: unknown };
    if (typeof bundle.terms !== "string") throw new Error("the bundle has no terms");
    const { enrolment: e, sha256 } = readPartnerEnrolment(bundle.terms);
    out(`Tenant ${e.tenant} (an opaque reference: the company's name is not in it), partner enrolment version ${e.version}, hash ${sha256}`);
    out("Passkeys this partner notary will trust. Compare each fingerprint with the one the company gave you on your own channel:");
    for (const k of e.passkeys) out(`  ${k.person}  ${k.alg}  ${fingerprint(k.spki)}  (${k.origin})`);
    const k = keys();
    out(`For partner ${e.partner.name} key ${e.partner.key_id}: ${e.partner.key_id === k.keyId ? "this notary" : "NOT this notary's key (it will refuse the enrolment)"}`);
    out(`Bands co-signed: ${e.bands.join(", ")}; ${e.min_people} ${e.min_people === "1" ? "person" : "different people"}; approval window at most ${e.max_window_hours} h`);
    if (!flags.includes("--yes")) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question('Type "yes" if every fingerprint is the one the company gave you: ')).trim();
      rl.close();
      if (answer !== "yes") { out("Nothing was enrolled."); process.exitCode = 1; return; }
    }
    const r = partnerEnrolOnConsole({ keys: k, partners: new PartnerStore(dir), now: () => new Date(), enrolDelayMs: 0 }, bundle, { replace: flags.includes("--replace") });
    if (!r.ok) { out(`Refused (${r.code}): ${r.reason}`); process.exitCode = 1; return; }
    out(`Enrolled tenant ${r.tenant} version ${r.version}, in force from ${r.active_from}. Restart the notary so it reads it.`);
    out("This notary's signed receipt (not secret; hand it back to the company):");
    out(JSON.stringify(r.receipt));
    return;
  }
  if (cmd === "bank-key-pub") {
    const kem = loadOrCreateBankKeyKem(dir);
    out(JSON.stringify({ key_id: keys().keyId, kem_kid: kem.kid, x_wing: Buffer.from(kem.publicKey).toString("base64url") }, null, 2));
    return;
  }
  if (cmd === "bank-key-install" && arg) {
    const file = JSON.parse(readFileSync(arg, "utf8")) as { manifest?: unknown; share?: unknown };
    if (typeof file.manifest !== "string") throw new Error("the file has no manifest");
    const m = manifestSchema.parse(JSON.parse(file.manifest));
    out(`Company ${m.company}: bank key set ${m.set_id}, ${m.k} of ${m.n} notaries (${m.notaries.map((n) => `${n.name} ${n.key_id} share ${n.x}`).join(", ")})`);
    out(`Released only to: ${m.executors.map((e) => e.name).join(", ")}; a released share opens for ${m.window_seconds} s; below the first tier at most ${m.currency} ${m.alone_day_max} a day`);
    if (!flags.includes("--yes")) {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      const answer = (await rl.question('Type "yes" if this is the ceremony you ran: ')).trim();
      rl.close();
      if (answer !== "yes") { out("Nothing was installed."); process.exitCode = 1; return; }
    }
    const r = installBankKey({ keys: keys(), store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 0 }, { kem: loadOrCreateBankKeyKem(dir), store: new BankKeyStore(dir) }, file, { replace: flags.includes("--replace") });
    if (!r.ok) { out(`Refused (${r.code}): ${r.reason}`); process.exitCode = 1; return; }
    out(`Installed share ${r.x} of ${r.company}'s bank key (manifest ${r.manifest_sha256}). Restart the notary with NOTARY_BANK_KEY=1 so it reads it.`);
    return;
  }
  out("usage: cli.js keys [--create] | dialout-key | enrol <bundle.json> [--replace] [--yes] | show <company> | partner-enrol <bundle.json> [--replace] [--yes] | partner-show <tenant> | bank-key-pub | bank-key-install <share.json> [--replace] [--yes]");
  process.exitCode = 2;
}

main().catch((e: unknown) => { out(`error: ${(e as Error).message}`); process.exitCode = 1; });
