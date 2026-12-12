// npm run audit:report [-- out.pdf]: writes the audit report of the ledger (KIT11_DB) as a PDF (default
// audit-report.pdf): every decision with agent, models, reason, policy rule, approver and hash, what the agents did
// alone, every refusal, and the anchor for npm run verify-log. P14-026: also <out>.json (the report's data) and
// <out>.manifest.json (the commit, runtime and tool versions it was made with, the lockfile's and the ledger's SHA-256,
// and each output's SHA-256), so the same report can be made again and compared byte for byte.

import { writeFileSync } from "node:fs";
import { basename } from "node:path";
import { buildAuditReport, renderAuditPdf } from "../audit/report.js";
import { reportManifest, reportProvenance } from "../audit/provenance.js";
import { openDb } from "../db/open.js";

const out = process.argv[2] ?? "audit-report.pdf";
const path = process.env.KIT11_DB ?? "data/kit11.sqlite";
const report = { ...buildAuditReport(openDb(path), new Date(), basename(path)), provenance: reportProvenance({ root: process.cwd(), ledgerPath: path }) };
const pdf = await renderAuditPdf(report);
const data = `${JSON.stringify(report, null, 2)}\n`;
const base = out.replace(/\.pdf$/i, "");
writeFileSync(out, pdf);
writeFileSync(`${base}.json`, data);
writeFileSync(`${base}.manifest.json`, `${JSON.stringify(reportManifest(report.provenance, { [basename(out)]: pdf, [basename(`${base}.json`)]: data }), null, 2)}\n`);
console.log(`${out}: ${report.decisions.length} decisions, ${report.refusals.length} refusals; chain ${report.chain.ok ? "intact" : "BROKEN"}`);
console.log(`anchor ${report.anchor}  (later: npm run verify-log -- --anchor ${report.anchor})`);
