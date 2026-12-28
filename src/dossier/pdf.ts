// A payment's authorisation dossier (src/dossier/dossier.ts) as an A4 PDF a person reads: for an auditor's file or a
// bank dispute. Made from the dossier alone (the JSON beside it is what checks offline: npm run dossier -- --verify).
// Host-agnostic, as src/engine/recordsPdf.ts: pdfkit only, so the cloud's engine renders it too. Deterministic: its dates
// are the dossier's made_at. Every page says test money only.
import PDFDocument from "pdfkit";
import type { PaymentDossier } from "./dossier.js";

const INK = "#0b1220", MUTED = "#586174", ACCENT = "#4382e8", OK = "#0b7d43", BAD = "#b42318";
const L = 50, W = 495;

export function dossierPdf(d: PaymentDossier): Promise<Buffer> {
  const made = new Date(d.made_at);
  const doc = new PDFDocument({ size: "A4", margins: { top: 50, bottom: 60, left: L, right: L }, bufferPages: true, info: { Title: `Payment dossier ${d.payment.proposal_id}`, Author: "Purser", Subject: "Payment authorisation dossier (test money)", CreationDate: made, ModDate: made } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve) => doc.on("end", () => resolve(Buffer.concat(chunks))));

  const h2 = (t: string) => { doc.moveDown(0.8).font("Helvetica-Bold").fontSize(12).fillColor(ACCENT).text(t, L, undefined, { width: W }).moveDown(0.2); };
  const line = (k: string, v: string, color = INK) => {
    doc.font("Helvetica-Bold").fontSize(9).fillColor(MUTED).text(`${k}  `, L, undefined, { continued: true, width: W }).font("Helvetica").fillColor(color).text(v || "—");
  };
  const mono = (t: string) => { doc.font("Courier").fontSize(8).fillColor(INK).text(t, L, undefined, { width: W }); };
  const para = (t: string, color = INK) => { doc.font("Helvetica").fontSize(9).fillColor(color).text(t, L, undefined, { width: W }); };

  doc.font("Helvetica-Bold").fontSize(18).fillColor(INK).text("Payment authorisation dossier", L, 50, { width: W });
  doc.font("Helvetica").fontSize(10).fillColor(MUTED).text(`${d.payment.proposal_id} · read from Purser's ledger ${d.made_at.slice(0, 19).replace("T", " ")} UTC`, { width: W });
  doc.moveDown(0.4);
  para(d.note, BAD);

  h2("The payment");
  line("Payee", d.payment.payee);
  line("Account", d.payment.account);
  line("Amount", `${d.payment.currency} ${d.payment.amount}`);
  line("Invoice / reference", [d.payment.invoice_no, d.payment.reference].filter(Boolean).join(" · "));
  line("Kind / status", `${d.payment.kind} · ${d.payment.status}`);
  line("Filed", `${d.payment.created_at} by ${d.payment.created_by}; expires ${d.payment.expires_at}`);

  h2("The exact terms");
  line("Terms SHA-256", d.terms.sha256);
  line("Recomputed now", d.terms.match ? "the same" : `${d.terms.recomputed_sha256 ?? "could not be computed"} (DIFFERS)`, d.terms.match ? OK : BAD);
  line("Passkey challenge", `${d.terms.challenge} (${d.terms.challenge_words})`);
  mono(JSON.stringify(d.terms.terms, null, 1).slice(0, 3000));

  h2("Who approved, and when");
  if (!d.approvals.length) para("Not approved: no approval is recorded.");
  for (const a of d.approvals) {
    line(a.decision, `${a.at} by ${a.approver}, method ${a.method}, over ${a.approved_sha256.slice(0, 16)}…${a.policy_version !== null ? `, policy v${a.policy_version}` : ""}`);
    for (const k of a.passkeys) line("  Passkey", `${k.label ?? "(no label)"} · credential ${k.credential_id} · ${k.outcome} · verified ${k.verified_at} · counter ${k.counter}`);
    for (const c of a.cosigners) line("  Co-signed", `${c.approver} (${c.person}) · credential ${c.credential_id} · ${c.at}`);
  }
  line("Signature now", d.signature.detail, d.signature.verifies ? OK : BAD);

  h2("The CFO policy in force");
  for (const [k, p] of [["When filed", d.policy.at_proposal], ["When signed", d.policy.at_approval]] as const) {
    if (!p) { line(k, "no recorded version"); continue; }
    line(k, `version ${p.version} (${p.recorded_at}), SHA-256 ${p.sha256.slice(0, 16)}…, ${p.intact ? "its rules hash to it" : "ITS RULES DO NOT HASH TO IT"}`, p.intact ? INK : BAD);
    para(Object.entries(p.values).map(([key, v]) => `${key} = ${v === "" ? "(not set)" : v}`).join("; "), MUTED);
  }

  h2("The checks that ran");
  for (const i of d.checks.invoices) {
    line("Invoice", `${i.id} · ${i.vendor} · ${i.invoice_no} · ${i.currency} ${i.total} · ${i.status}`);
    line("  E-mail sender", i.mail_auth ?? "not an e-mail (or no result recorded)");
    line("  Findings", i.findings.length ? i.findings.map((f) => `${f.code} (${f.level})`).join(", ") : "none: code's checks found nothing");
    if (i.checker) line("  Checker agent", `${String(i.checker.source ?? "")}: ${String(i.checker.action ?? "")} → ${String(i.checker.outcome ?? "")}`);
  }
  for (const g of d.checks.guard) line(`  #${g.seq}`, `${g.ts} · ${g.detail}`);

  h2("The rail");
  if (!d.rail.transfers.length) para("No transfer recorded for these terms.");
  for (const t of d.rail.transfers) line("Transfer", `${t.transfer_id ?? "(no id yet)"} · request ${t.request_id} · ${t.status} · ${t.currency} ${t.amount} · ${t.method}${t.fee_actual ? ` · fee ${t.fee_actual}` : ""} · ${t.updated_at}`, t.status === "PAID" ? OK : INK);

  h2("The audit log");
  line("Chain", d.audit.chain.ok ? `verifies from the genesis hash: ${d.audit.chain.rows} rows, head ${d.audit.chain.head}` : `BROKEN at row ${d.audit.chain.seq}: ${d.audit.chain.reason}`, d.audit.chain.ok ? OK : BAD);
  const cp = d.audit.checkpoint;
  line("Checkpoint", cp ? `n ${cp.n}, rows 1 to ${cp.entries}, head ${cp.head.slice(0, 16)}…, key ${cp.key_id}, ${cp.ts}; signature ${cp.signature_valid ? "verifies" : "DOES NOT VERIFY"}; ${cp.covers_rows ? "covers this payment's rows" : "does not cover all of this payment's rows yet"}` : "none (checkpoints are off for this ledger)", cp && cp.signature_valid && cp.covers_rows ? OK : INK);
  for (const r of d.audit.rows) mono(`${String(r.seq).padStart(5)}  ${r.ts.slice(0, 19)}  ${r.event.padEnd(28).slice(0, 28)}  ${r.row_hash.slice(0, 20)}…`);

  h2("The company's signature");
  const by = d.company_signature;
  if (by?.signed) line("Signed by", `the company's audit checkpoint key ${by.key_id} (${by.sig_scheme}), over the whole dossier, as its JSON file carries it`);
  else para(by ? `The company did not sign this dossier: ${by.reason}.` : "The company did not sign this dossier.", BAD);
  para("This PDF is for reading: the signature is in the dossier's JSON file, and only that file can be checked. A PDF alone proves nothing.", MUTED);

  h2("How to check this offline");
  for (const v of d.verify) para(`• ${v}`);

  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    // Below the bottom margin: without lifting it, pdfkit would start a new page for the footer.
    doc.page.margins.bottom = 0;
    doc.font("Helvetica").fontSize(7.5).fillColor(MUTED).text(`Purser · payment dossier ${d.payment.proposal_id} · test money only · page ${i + 1} of ${range.count}`, L, 800, { width: W, align: "center", lineBreak: false });
  }
  doc.end();
  return done;
}
