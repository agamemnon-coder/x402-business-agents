// The notary's console, run by the owner on the VPS (never over the network):
//   node dist/cli.js keys                       the public keys to pin in Purser (the key pair must exist: start once)
//   node dist/cli.js dialout-key                   the SHA-256 of those keys, which a linked notary pins for this hub
//                                               (HUB_KEY_SHA256 in N2's notary-link.conf; notary/src/dialout.ts)
//   node dist/cli.js enrol <bundle.json> [--replace] [--yes]
//                                               a company's enrolment, from the bundle Purser exports
//                                               (npm run notary -- bundle <proposal id>): shows each passkey's
//                                               fingerprint, the people and the policy, asks for "yes", records it
//   node dist/cli.js show <company>             the enrolment in force
// Restart the notary after an enrolment: it reads its store at start. NOTARY_DATA_DIR (and NOTARY_KEYS_DIR, when the
// key files are elsewhere) as for the server.

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { readEnrolment } from "./enrolment.js";
import { defaultDataDir, ED25519_FILE, loadOrCreateKeys, publicKeys } from "./keys.js";
import { keySha256 } from "./dialout.js";
import { enrolOnConsole } from "./notarize.js";
import { NotaryStore } from "./store.js";
import { fingerprint } from "./webauthn.js";

const dir = process.env.NOTARY_DATA_DIR ?? defaultDataDir();
const keysDir = process.env.NOTARY_KEYS_DIR ?? dir;
const [cmd, arg, ...flags] = process.argv.slice(2);
const out = (s: string) => process.stdout.write(`${s}\n`);

function keys() {
  if (!existsSync(join(keysDir, ED25519_FILE))) throw new Error(`no key pair in ${keysDir}: start the notary once, it makes one`);
  return loadOrCreateKeys(keysDir).keys;
}

async function main(): Promise<void> {
  if (cmd === "keys") {
    out(JSON.stringify(publicKeys(keys()), null, 2));
    return;
  }
  if (cmd === "dialout-key") {
    const k = keys();
    out(JSON.stringify({ key_id: k.keyId, key_sha256: keySha256({ ed25519: k.ed25519Public, ml_dsa_65: k.mlDsaPublic }) }, null, 2));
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
  out("usage: cli.js keys | dialout-key | enrol <bundle.json> [--replace] [--yes] | show <company>");
  process.exitCode = 2;
}

main().catch((e: unknown) => { out(`error: ${(e as Error).message}`); process.exitCode = 1; });
