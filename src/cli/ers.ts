// npm run ers -- create          --tsa <url> [--hash sha256|sha384|sha512|sha3-256|sha3-512] <file or dir>...
// npm run ers -- renew-timestamp --tsa <url> <file or dir>...
// npm run ers -- renew-hashtree  --tsa <url> --hash <new hash> <file or dir>...
// npm run ers -- verify          [--policy <policy.json>] [--now <ISO time>] <file or dir>...
// npm run ers -- due             [--policy <policy.json>] <file or dir>...
// (src/ers/ers.ts; docs/security/long-term-evidence.md.) Each archived file gets an evidence record beside it,
// <file>.ers (RFC 4998, DER). create: one hash tree over all the files, one RFC 3161 time-stamp. renew-timestamp:
// each record's last time-stamp stamped again (before its TSA certificate expires or its signature algorithm weakens).
// renew-hashtree: every file and its record rehashed under a new hash, a new chain started (before the old hash
// weakens). verify: offline; exit 0 when every file verifies, 1 when one does not. due: when each record must be renewed.
// policy.json: {"hashDeadlines": {"sha256": "<ISO>"}, "signatureDeadlines": {"ecdsa-p256": "<ISO>", "rsa-2048": "<ISO>"},
// "trustedTsaCerts": ["<sha256 of the TSA certificate>"]}: the deadlines the owner's auditor sets; none is assumed here.

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { requestTimestamp } from "../eidas/tsa.js";
import { createEvidenceRecords, decodeEvidenceRecord, encodeEvidenceRecord, ERS_HASHES, renewBy, renewHashTree, renewTimestamps, verifyEvidenceRecord, type ErsHash, type ErsPolicy, type Tsa } from "../ers/ers.js";

const [cmd, ...args] = process.argv.slice(2);
const flags = new Set(["--tsa", "--hash", "--policy", "--now"]);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const paths = args.filter((a, i) => !flags.has(a) && !flags.has(args[i - 1] ?? ""));
const usage = () => { console.error("usage: npm run ers -- create|renew-timestamp|renew-hashtree|verify|due [--tsa <url>] [--hash <hash>] [--policy <file>] <file or dir>..."); process.exit(2); };

/** The archived files under the paths given (directories walked), evidence records themselves aside. */
function documents(ps: string[]): string[] {
  const out: string[] = [];
  const walk = (p: string) => {
    if (statSync(p).isDirectory()) for (const f of readdirSync(p).sort()) walk(join(p, f));
    else if (!p.endsWith(".ers")) out.push(p);
  };
  for (const p of ps) walk(resolve(p));
  return out;
}

const tsaOf = (): Tsa => {
  const url = opt("--tsa");
  if (!url || !/^https:\/\//.test(url)) { console.error("--tsa <https:// URL of an RFC 3161 time-stamp authority>"); process.exit(2); }
  return (digest, hash) => requestTimestamp(url, digest, fetch, hash);
};
const hashOf = (dflt?: ErsHash): ErsHash => {
  const h = (opt("--hash") ?? dflt) as ErsHash | undefined;
  if (!h || !ERS_HASHES.includes(h)) { console.error(`--hash is one of ${ERS_HASHES.join(", ")}`); process.exit(2); }
  return h;
};
const policy = (): ErsPolicy => (opt("--policy") ? (JSON.parse(readFileSync(resolve(opt("--policy")!), "utf8")) as ErsPolicy) : {});
const recordOf = (f: string) => decodeEvidenceRecord(readFileSync(`${f}.ers`));

const files = documents(paths);
if (!cmd || !files.length) usage();

try {
  if (cmd === "create") {
    const fresh = files.filter((f) => !existsSync(`${f}.ers`));
    for (const f of files.filter((x) => !fresh.includes(x))) console.log(`kept     ${f}.ers (it exists: renew it instead)`);
    if (fresh.length) {
      const ers = await createEvidenceRecords(fresh.map((f) => readFileSync(f)), tsaOf(), hashOf("sha256"));
      fresh.forEach((f, i) => { writeFileSync(`${f}.ers`, encodeEvidenceRecord(ers[i]!), { flag: "wx" }); console.log(`wrote    ${f}.ers`); });
    }
  } else if (cmd === "renew-timestamp") {
    const renewed = await renewTimestamps(files.map(recordOf), tsaOf());
    files.forEach((f, i) => { writeFileSync(`${f}.ers`, encodeEvidenceRecord(renewed[i]!)); console.log(`renewed  ${f}.ers (time-stamp)`); });
  } else if (cmd === "renew-hashtree") {
    const renewed = await renewHashTree(files.map((f) => ({ document: readFileSync(f), record: recordOf(f) })), tsaOf(), hashOf());
    files.forEach((f, i) => { writeFileSync(`${f}.ers`, encodeEvidenceRecord(renewed[i]!)); console.log(`renewed  ${f}.ers (hash tree, now ${opt("--hash")})`); });
  } else if (cmd === "verify") {
    let all = true;
    for (const f of files) {
      const r = existsSync(`${f}.ers`) ? verifyEvidenceRecord(readFileSync(f), readFileSync(`${f}.ers`), { policy: policy(), now: opt("--now") ? new Date(opt("--now")!) : undefined }) : null;
      if (!r) { console.log(`NO RECORD  ${f}`); all = false; continue; }
      console.log(`${r.ok ? "VERIFIED  " : "REFUSED   "} ${f}${r.existedAt ? `  existed by ${r.existedAt}` : ""}`);
      for (const s of r.stamps) console.log(`    chain ${s.chain} stamp ${s.index}  ${s.hash}  ${s.genTime}  TSA ${s.tsaKey}  vouches until ${s.validUntil}`);
      for (const p of r.problems) console.log(`    ${p.code.toUpperCase()}: ${p.detail}`);
      for (const n of r.notes) console.log(`    note: ${n}`);
      all &&= r.ok;
    }
    process.exit(all ? 0 : 1);
  } else if (cmd === "due") {
    for (const f of files) {
      const d = renewBy(recordOf(f), policy());
      console.log(`${d ? d.at : "unknown"}  ${f}${d ? `  (${d.why})` : ""}`);
    }
  } else usage();
} catch (e) {
  console.error((e as Error).message.split("\n")[0]);
  process.exit(1);
}
