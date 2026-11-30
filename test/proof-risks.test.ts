// /proof's table for auditors (30 Nov, buyer review): the standard payables risks, each mapped to Purser's control and
// a record that already exists (a file in this repository or a section of /proof). No new claims: every control id is
// one of docs/compliance/controls.md, every record is here.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { RISK_ROWS, risksHtml } from "../src/redesign/proofRisks.js";
import { PROOF_PAGE } from "../src/servers/dashboard.js";

const controls = readFileSync("docs/compliance/controls.md", "utf8");

describe("/proof: the payables risks for auditors", () => {
  it("names the six standard risks, in order", () => {
    expect(RISK_ROWS.map((r) => r.risk)).toEqual(["Duplicate payment", "Bank-detail change", "Payment over the limit", "Separation of duties", "Audit trail", "Invoice manipulation, prompt injection"]);
  });

  it("each control is one of Purser's (docs/compliance/controls.md) or a file in the code, and each record exists", () => {
    for (const r of RISK_ROWS) {
      for (const id of r.ids.split(/,\s*/)) expect({ risk: r.risk, id, ok: /^PC-\d\d$/.test(id) ? controls.includes(`| ${id} |`) : existsSync(id) }).toEqual({ risk: r.risk, id, ok: true });
      expect(r.records.length).toBeGreaterThan(0);
      for (const rec of r.records) {
        if (rec.href.startsWith("#")) expect({ rec: rec.href, on: PROOF_PAGE.includes(`id="${rec.href.slice(1)}"`) }).toEqual({ rec: rec.href, on: true });
        else expect({ rec: rec.href, here: existsSync(rec.href) }).toEqual({ rec: rec.href, here: true });
      }
    }
    // The records it cites say what the row says.
    const rt = readFileSync("docs/evidence/redteam-api.md", "utf8");
    for (const k of ["double-same-invoice", "tamper-compose-iban"]) expect(rt).toMatch(new RegExp(`\\(\`${k}\`\\)[^\\n]*\\| PASS \\|`));
    expect(readFileSync("docs/runs/2026-11-12-faceid-onchain.md", "utf8")).toMatch(/approval 2 of 2: test-controller \(virtual test passkey\)/);
  });

  it("is on /proof near the top, right after the stages (which stay on the first screen), and its GitHub links say they open there in a new tab", () => {
    const html = risksHtml();
    for (const r of RISK_ROWS) expect(PROOF_PAGE).toContain(`<tr><th scope="row">${r.risk}</th>`);
    expect(PROOF_PAGE.indexOf('id="auditors"')).toBeGreaterThan(PROOF_PAGE.indexOf('class="pstage'));
    expect(PROOF_PAGE.indexOf('id="auditors"')).toBeLessThan(PROOF_PAGE.indexOf('class="parch'));
    const gh = html.match(/<a href="https:\/\/github\.com[^"]*" target="_blank" rel="noopener">[^<]*<span class="vh"> \(GitHub, opens in a new tab\)<\/span>/g) ?? [];
    expect(gh.length).toBe((html.match(/target="_blank"/g) ?? []).length);
    expect(html).toContain("mapped by us, not audited");
  });
});
