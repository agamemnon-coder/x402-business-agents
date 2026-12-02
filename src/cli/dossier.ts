// npm run dossier -- <proposal, invoice or transfer id> [--out <stem>]
// npm run dossier -- --verify <dossier.json> [--trust <checkpoint public key>]
// The per-payment authorisation dossier (src/dossier/dossier.ts), for an auditor or a bank dispute: the payee and amount,
// the exact terms and their hash, who signed them (passkey id and label) and when, the CFO policy in force, the checks
// that ran, the rail's transfer id and status, the audit rows with the chain head and the signed checkpoint, and how to
// check it offline. Writes <stem>.json and <stem>.pdf (default purser-dossier-<proposal id>) from the ledger in KIT11_DB,
// read only. --verify checks a dossier offline, from its own text (src/dossier/verify.ts); the checkpoint key is pinned
// with --trust or PURSER_CHECKPOINT_TRUST. Test money only.
// Exit 0 when written or valid, 1 when not found or not valid, 2 on a usage error.

import { readFileSync, writeFileSync } from "node:fs";
import { CHECKPOINT_ENV } from "../audit/checkpointer.js";
import { openDb } from "../db/open.js";
import { paymentDossier } from "../dossier/dossier.js";
import { dossierPdf } from "../dossier/pdf.js";
import { DOSSIER_MEANS, verifyDossier } from "../dossier/verify.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (message: string, code: number): never => { console.error(message); process.exit(code); };
const USAGE = "usage: npm run dossier -- <proposal, invoice or transfer id> [--out <stem>]\n       npm run dossier -- --verify <dossier.json> [--trust <checkpoint public key>]";

const toVerify = opt("--verify");
if (args.includes("--verify")) {
  if (!toVerify) fail(USAGE, 2);
  let json: unknown;
  try { json = JSON.parse(readFileSync(toVerify!, "utf8")); } catch (e) { fail(`cannot read ${toVerify} as JSON: ${(e as Error).message}`, 2); }
  const trusted = [opt("--trust"), ...(process.env[CHECKPOINT_ENV.trust] ?? "").split(",")].map((k) => (k ?? "").trim().replace(/^ed25519:/, "")).filter(Boolean);
  const r = verifyDossier(json, { trusted });
  for (const c of r.checks) console.log(`${c.ok ? "ok  " : "FAIL"}  ${c.check.padEnd(26)} ${c.detail}`);
  console.log(r.ok ? `\nVALID: ${toVerify}\n${DOSSIER_MEANS.join("\n")}` : `\nNOT VALID: ${toVerify} (${r.checks.filter((c) => !c.ok).map((c) => c.check).join(", ")})`);
  process.exit(r.ok ? 0 : 1);
}

const id = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
if (!id) fail(USAGE, 2);
const db = openDb();
const d = paymentDossier(db, id!);
if (!d) fail(`no payment ${id} in the ledger (${process.env.KIT11_DB ?? "data/kit11.sqlite"}): give a proposal (P-…), an invoice (AP-…) or a transfer id`, 1);
const stem = opt("--out") ?? `purser-dossier-${d!.payment.proposal_id}`;
writeFileSync(`${stem}.json`, `${JSON.stringify(d, null, 1)}\n`);
writeFileSync(`${stem}.pdf`, await dossierPdf(d!));
console.log(`${stem}.json, ${stem}.pdf (test money only)`);
console.log(`  ${d!.payment.proposal_id}: ${d!.payment.currency} ${d!.payment.amount} to ${d!.payment.payee}, ${d!.payment.status}`);
console.log(`  terms ${d!.terms.sha256}${d!.terms.match ? "" : " (DOES NOT RECOMPUTE)"}; signature ${d!.signature.verifies ? "verifies" : `does not stand: ${d!.signature.detail}`}`);
console.log(`  ${d!.rail.transfers.map((t) => `transfer ${t.transfer_id ?? "(no id)"} ${t.status}`).join("; ") || "no transfer"}; ${d!.audit.rows.length} audit rows; chain ${d!.audit.chain.ok ? "verifies" : "BROKEN"}; checkpoint ${d!.audit.checkpoint ? `${d!.audit.checkpoint.n}${d!.audit.checkpoint.covers_rows ? " covers them" : " does not cover them all yet"}` : "none"}`);
console.log(`check it offline: npm run dossier -- --verify ${stem}.json${d!.audit.checkpoint ? ` --trust ${d!.audit.checkpoint.public_key}` : ""}`);
