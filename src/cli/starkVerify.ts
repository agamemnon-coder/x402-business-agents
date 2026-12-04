// npm run stark:verify -- <proof.json> [--tenant <id>] [--policy-commitment <hex>]
// Checks a per-payment STARK proof offline with the pinned WebAssembly verifier (src/proof/starkNode.ts): no network,
// no Rust, no key. --tenant and --policy-commitment pin what the tenant published (its policy.stark_commitment row,
// covered by a signed audit checkpoint); without them the statement is printed to compare. Exit 0 only when valid.

import { readFileSync } from "node:fs";
import { starkCheck, STARK_MEANS } from "../proof/stark.js";
import { loadStarkVerifier } from "../proof/starkNode.js";

const args = process.argv.slice(2);
const opt = (name: string): string | undefined => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const file = args.find((a, i) => !a.startsWith("--") && !["--tenant", "--policy-commitment"].includes(args[i - 1] ?? ""));
if (!file) { console.error("usage: npm run stark:verify -- <proof.json> [--tenant <id>] [--policy-commitment <hex>]"); process.exit(1); }
let json: unknown;
try { json = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`cannot read ${file} as JSON: ${(e as Error).message}`); process.exit(1); }
const v = await loadStarkVerifier();
const t0 = performance.now();
const tenant = opt("--tenant");
const policy = opt("--policy-commitment");
const r = starkCheck(v, json, { ...(tenant ? { tenant } : {}), ...(policy ? { policy_commitment: policy } : {}) });
const ms = performance.now() - t0;
console.log(`${r.ok ? "VALID" : "NOT VALID"}: ${file} (${ms.toFixed(1)} ms)\n${r.detail}`);
if (r.ok) {
  const p = (json as { public: { checkpoint: { n: number; entries: number; head: string } } }).public;
  console.log(`checkpoint n ${p.checkpoint.n}, entries ${p.checkpoint.entries}, head ${p.checkpoint.head}${tenant && policy ? "" : "\nnot pinned: compare the tenant and the policy commitment with what the tenant published (--tenant, --policy-commitment)"}`);
  console.log(STARK_MEANS.join("\n"));
}
process.exit(r.ok ? 0 : 1);
