// npm run verify-bundle -- purser-proof.json [--trust <ed25519 key>,<ml-dsa-65 key>] [--trust-issuer <AP2 issuer key id>]
// Checks a /try proof bundle offline: the same checks, the same code as the /verify page (src/proof/bundle.ts), run
// with Node's own WebCrypto. No network, no server, no key of ours. Exit 0 when every check passes, 1 when one fails,
// one could not be made, or the file cannot be read, 3 when the file is signed and only whose keys signed it is not
// known, because none is pinned (UNPINNED: pass --trust; never VALID).
//
// Purser's signature (4 Dec; docs/security/post-quantum.md): a bundle made since carries the engine's countersignature,
// Ed25519 and ML-DSA-65. Here both halves are checked: Ed25519 by the plain JavaScript, ML-DSA-65 with the pinned
// library (src/proof/bundleSignature.ts, loaded lazily). --trust pins the company's two public keys (GET
// /v1/audit/checkpoint-keys); without it a signed file is UNPINNED and the key ids are printed to compare. A bundle without the signature is checked
// as before and labelled "no Purser signature (before hybrid bundles)".

import { readFileSync } from "node:fs";
import { proofMeans } from "../proof/bundle.js";
import { verifyProofBundleNode as verifyProofBundle } from "../proof/bundleNode.js";
import { pqProofVerify } from "../proof/bundleSignature.js";

const args = process.argv.slice(2);
const at = args.indexOf("--trust");
const trust = at >= 0 ? (args[at + 1] ?? "") : null;
// AP2 (4 Dec, docs/security/agent-attestation.md): the company's issuer key id a bundle's mandate chain must be signed by.
const ai = args.indexOf("--trust-issuer");
const issuer = ai >= 0 ? (args[ai + 1] ?? "") : null;
const file = args.find((a, i) => !a.startsWith("--") && (at < 0 || i !== at + 1) && (ai < 0 || i !== ai + 1));
if (!file || trust === "" || issuer === "") { console.error("usage: npm run verify-bundle -- purser-proof.json [--trust <ed25519 key>,<ml-dsa-65 key>] [--trust-issuer <AP2 issuer key id>]"); process.exit(1); }
let json: unknown;
try { json = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error(`cannot read ${file} as JSON: ${(e as Error).message}`); process.exit(1); }
const r = await verifyProofBundle(json, { pqVerify: pqProofVerify, ...(issuer ? { ap2Issuers: [issuer] } : {}), ...(trust ? { trusted: trust.split(",").map((k) => k.trim().replace(/^(ed25519|ml-dsa-65|ml-dsa-87):/, "")).filter(Boolean) } : {}) });
for (const c of r.checks) console.log(`${c.unchecked ? "NOT CHECKED" : c.ok ? "pass" : "FAIL"}  ${c.check.padEnd(15)} ${c.detail}`);
if (r.purser.state === "none") console.log(`note  ${r.purser.words}`);
const failed = r.checks.filter((c) => !c.ok && !c.unchecked).map((c) => c.check);
const unpinned = r.ok && r.purser.state === "unpinned" && r.checks.filter((c) => c.unchecked).length === 1;
console.log(r.ok && r.complete ? `\nVALID: ${file}\n${proofMeans(json).join("\n")}`
  : unpinned ? `\nUNPINNED: ${file} (nothing fails, but by whom is not known: pin the company's two audit checkpoint keys with --trust <ed25519 key>,<ml-dsa-65 key>)\n${proofMeans(json).join("\n")}`
  : r.ok ? `\nNOT FULLY CHECKED: ${file} (${r.checks.filter((c) => c.unchecked).map((c) => c.check).join(", ")}: ${r.purser.state === "unpinned" ? "pin the company's audit checkpoint keys with --trust, " : ""}${r.checks.some((c) => c.unchecked && c.check.startsWith("ap2")) ? "pin the AP2 issuer key with --trust-issuer, or " : ""}install the dependencies, npm ci, and check again)`
    : `\nNOT VALID: ${file} (${failed.join(", ")})`);
process.exit(r.ok && r.complete ? 0 : unpinned ? 3 : 1);
