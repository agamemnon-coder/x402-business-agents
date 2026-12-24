// npm run dossier -- <proposal, invoice or transfer id> [--out <stem>]
// npm run dossier -- --verify <dossier.json> --trust <the company's audit checkpoint key>
// The per-payment authorisation dossier (src/dossier/dossier.ts), for an auditor or a bank dispute: the payee and amount,
// the exact terms and their hash, who signed them (passkey id and label) and when, the CFO policy in force, the checks
// that ran, the rail's transfer id and status, the audit rows with the chain head and the signed checkpoint, and how to
// check it offline. Writes <stem>.json and <stem>.pdf (default purser-dossier-<proposal id>) from the ledger in KIT11_DB,
// signed with the audit checkpoint key when one is set. --verify checks a dossier offline, from its own text
// (src/dossier/verify.ts); the company's key is pinned with --trust or PURSER_CHECKPOINT_TRUST, and without it, or
// without the company's signature, the answer is never VALID. Test money only.
// A dossier is made with the runner's enrolment seal key (src/passkey/sealKeyFile.ts), as the execution guard runs with it:
// a passkey written into the ledger's file signs nothing in it. Without that key, and with a passkey in the ledger, no
// dossier is made. --verify needs no key.
// Exit 0 when written or VALID, 1 when not found, not made or NOT VALID, 2 on a usage error, 3 when consistent but not tied to the company.

import { readFileSync, writeFileSync } from "node:fs";
import { CHECKPOINT_ENV } from "../audit/checkpointer.js";
import { openDb } from "../db/open.js";
import { paymentDossier } from "../dossier/dossier.js";
import { dossierPdf } from "../dossier/pdf.js";
import { closingWords, verifyDossier } from "../dossier/verify.js";
import { existingSealKey } from "../passkey/sealKeyFile.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (message: string, code: number): never => { console.error(message); process.exit(code); };
const USAGE = "usage: npm run dossier -- <proposal, invoice or transfer id> [--out <stem>]\n       npm run dossier -- --verify <dossier.json> --trust <the company's audit checkpoint key>";

const toVerify = opt("--verify");
if (args.includes("--verify")) {
  if (!toVerify) fail(USAGE, 2);
  let json: unknown;
  try { json = JSON.parse(readFileSync(toVerify!, "utf8")); } catch (e) { fail(`cannot read ${toVerify} as JSON: ${(e as Error).message}`, 2); }
  const trusted = `${opt("--trust") ?? ""},${process.env[CHECKPOINT_ENV.trust] ?? ""}`.split(",").map((k) => k.trim().replace(/^ed25519:/, "")).filter(Boolean);
  const r = verifyDossier(json, { trusted });
  // A dossier's words are an outsider's: a line break or a control character in one could write a verdict of its own.
  const oneLine = (t: string) => t.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ");
  for (const c of r.checks) console.log(`${c.ok ? "ok  " : c.not_tied ? "OPEN" : "FAIL"}  ${c.check.padEnd(26)} ${oneLine(c.detail)}`);
  console.log(`\n${closingWords(r, toVerify!)}`);
  process.exit(r.verdict === "valid" ? 0 : r.verdict === "not_tied" ? 3 : 1);
}

const id = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--out");
if (!id) fail(USAGE, 2);
const db = openDb();
if (!existingSealKey() && db.prepare("SELECT 1 FROM passkeys LIMIT 1").get()) {
  fail("no dossier made: this runner's enrolment seal key is not here (PURSER_ENROLMENT_SEAL_KEY, or passkey-seal.key in KIT11_KEYS_DIR), so a passkey the CFO enrolled cannot be told from one written into the ledger. Run this where npm run relay runs, or with its keys", 1);
}
const d = paymentDossier(db, id!);
if (!d) fail(`no payment ${id} in the ledger (${process.env.KIT11_DB ?? "data/kit11.sqlite"}): give a proposal (P-…), an invoice (AP-…) or a transfer id`, 1);
const stem = opt("--out") ?? `purser-dossier-${d!.payment.proposal_id}`;
writeFileSync(`${stem}.json`, `${JSON.stringify(d, null, 1)}\n`);
writeFileSync(`${stem}.pdf`, await dossierPdf(d!));
console.log(`${stem}.json, ${stem}.pdf (test money only)`);
console.log(`  ${d!.payment.proposal_id}: ${d!.payment.currency} ${d!.payment.amount} to ${d!.payment.payee}, ${d!.payment.status}`);
console.log(`  terms ${d!.terms.sha256}${d!.terms.match ? "" : " (DOES NOT RECOMPUTE)"}; signature ${d!.signature.verifies ? "verifies" : `does not stand: ${d!.signature.detail}`}`);
console.log(`  ${d!.rail.transfers.map((t) => `transfer ${t.transfer_id ?? "(no id)"} ${t.status}`).join("; ") || "no transfer"}; ${d!.audit.rows.length} audit rows; chain ${d!.audit.chain.ok ? "verifies" : "BROKEN"}; checkpoint ${d!.audit.checkpoint ? `${d!.audit.checkpoint.n}${d!.audit.checkpoint.covers_rows ? " covers them" : " does not cover them all yet"}` : "none"}`);
const by = d!.company_signature;
console.log(by?.signed ? `  signed by the company's audit key ${by.key_id}. Give the reader this key yourself, apart from the file: ${by.public_key}` : `  NOT SIGNED by the company: ${by?.reason ?? "no reason recorded"}`);
console.log(`check it offline: npm run dossier -- --verify ${stem}.json --trust <the company's audit checkpoint key>`);
