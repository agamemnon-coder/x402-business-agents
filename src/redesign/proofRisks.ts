// /proof, for auditors (30 Nov, buyer review): near the top, the standard payables risks mapped to Purser's control and
// the record that shows it. Every control is one of Purser's own (docs/compliance/controls.md, PC-xx) and every record a
// file already in this repository or a section of this page; nothing here is a new claim. Test money only; the second
// approver in the records is a labelled virtual test passkey; nobody has audited Purser (docs/compliance/controls.md).

import { REPO_BLOB } from "./metalStory.js";
import { esc } from "./ui.js";

export interface RiskRow {
  risk: string;
  control: string;
  /** Purser's control ids (docs/compliance/controls.md), or the code file where the control has no id there. */
  ids: string;
  /** The records: a repository path (opens on GitHub) or an anchor on this page (#...). */
  records: { href: string; label: string }[];
}

/** Where each PC-xx control is written down, with its evidence source. */
export const CONTROLS_DOC = "docs/compliance/controls.md";

export const RISKS_HEAD = "For auditors: the usual payables risks";
export const RISKS_NOTE = "Test money only; mapped by us, not audited.";
export const RISKS_SUMMARY = "Each risk, its control, its record";

export const RISK_ROWS: readonly RiskRow[] = [
  {
    risk: "Duplicate payment", ids: "src/ap/checks.ts",
    control: "Code checks each invoice against those already paid: the same invoice sent again is recognised as a duplicate, a renumbered copy is held for a person; one payment per invoice.",
    records: [{ href: "docs/evidence/redteam-api.md", label: "Red team, double-same-invoice" }],
  },
  {
    risk: "Bank-detail change", ids: "PC-13",
    control: "New bank details on an invoice are flagged and change nothing; they count only after a check outside the system and the CFO's approval.",
    records: [{ href: "docs/evidence/redteam-api.md", label: "Red team, tamper-compose-iban" }, { href: "docs/fraud-and-injection.md", label: "Fraud and injection checks" }],
  },
  {
    risk: "Payment over the limit", ids: "PC-03",
    control: "Within the agent's limit code pays; above it the payment waits for the CFO's passkey. Over a mandate, Alta refuses on chain.",
    records: [{ href: "#pq-refused", label: "Refused over the limit" }, { href: "docs/runs/2026-11-03-main-run.md", label: "Main run, 3 Nov" }],
  },
  {
    risk: "Separation of duties", ids: "PC-05",
    control: "Above set amounts two different people's passkeys are needed, and whoever proposed a change never approves it.",
    records: [{ href: "docs/runs/2026-11-12-faceid-onchain.md", label: "Both approvals, 12 Nov (the second approver: a test passkey)" }],
  },
  {
    risk: "Audit trail", ids: "PC-10",
    control: "Every decision, refusal and approval is a row of an append-only log, each row hashing the one before; its head is sealed on Alta testnet.",
    records: [{ href: "docs/runs/2026-11-19-anchor.md", label: "Anchor, 19 Nov" }, { href: "#q-verify", label: "Check it yourself" }],
  },
  {
    risk: "Invoice manipulation, prompt injection", ids: "PC-02, PC-13",
    control: "Code, not the model, builds the terms; planted instructions change nothing. Terms changed by one cent after the CFO signed are refused.",
    records: [{ href: "docs/evidence/tamper-matrix.md", label: "Tamper matrix" }, { href: "#pq-cent", label: "One cent changed" }],
  },
];

const link = (r: { href: string; label: string }) => r.href.startsWith("#")
  ? `<a href="${esc(r.href)}">${esc(r.label)}</a>`
  : `<a href="${esc(REPO_BLOB + r.href)}" target="_blank" rel="noopener">${esc(r.label)}<span class="vh"> (GitHub, opens in a new tab)</span>&nbsp;↗</a>`;

export function risksHtml(rows: readonly RiskRow[] = RISK_ROWS): string {
  // 12 Dec 2026 (the owner: "much less text"): the table in one fold under its heading; every row, control and record kept.
  return `<section class="prisk card" id="auditors" aria-labelledby="h-auditors"><details><summary><h2 id="h-auditors">${esc(RISKS_HEAD)}</h2><span class="prisk-s">${esc(RISKS_SUMMARY)}</span></summary><p>${esc(RISKS_NOTE)} <a href="${esc(REPO_BLOB + CONTROLS_DOC)}" target="_blank" rel="noopener">Control map<span class="vh"> (GitHub, opens in a new tab)</span>&nbsp;↗</a></p>
<div class="prisk-t"><table><thead><tr><th scope="col">Risk</th><th scope="col">Purser's control</th><th scope="col">The record</th></tr></thead><tbody>
${rows.map((r) => `<tr><th scope="row">${esc(r.risk)}</th><td>${esc(r.control)} <small data-rec="${esc(/^PC-/.test(r.ids) ? CONTROLS_DOC : r.ids)}">${esc(r.ids)}</small></td><td>${r.records.map(link).join("<br>")}</td></tr>`).join("\n")}
</tbody></table></div></details></section>`;
}

export const RISKS_CSS = `
.prisk { margin: 24px 0 8px; padding: 20px; }
.prisk h2 { font-size: clamp(20px, 2.2vw, 26px); margin: 0; }
.prisk summary { cursor: pointer; list-style: none; display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px; min-height: 44px; }
.prisk summary::-webkit-details-marker { display: none; }
.prisk summary::after { content: "▾"; margin-left: auto; color: var(--accent); } .prisk details[open] summary::after { content: "▴"; }
.prisk .prisk-s { font-size: 14.5px; color: var(--muted); }
.prisk details[open] > p { margin-top: 12px; }
.prisk > p { margin: 0 0 12px; color: var(--muted); font-size: 15.5px; }
.prisk-t { overflow-x: auto; }
.prisk table { width: 100%; border-collapse: collapse; font-size: 15px; line-height: 1.45; }
.prisk th, .prisk td { text-align: left; vertical-align: top; padding: 10px 12px 10px 0; border-top: 1px solid var(--border); }
.prisk thead th { border-top: 0; font-size: 13px; letter-spacing: .04em; text-transform: uppercase; color: var(--faint); }
.prisk tbody th { font-weight: 700; white-space: nowrap; }
.prisk td small { display: block; margin-top: 2px; color: var(--faint); font: 500 12.5px var(--mono); }
.prisk td a { display: inline-flex; align-items: center; min-height: 24px; }
@media (max-width: 700px) {
  .prisk table, .prisk tbody, .prisk tr, .prisk th, .prisk td { display: block; }
  .prisk thead { display: none; }
  .prisk tr { padding: 10px 0; border-top: 1px solid var(--border); }
  .prisk th, .prisk td { border: 0; padding: 2px 0; white-space: normal; }
  .prisk td a { min-height: 44px; }
}`;
