// A payment that waits, with its exact terms, on the laptop (X-591-047; appliance/workstation/src/exactTerms.ts). Breaks
// if terms are shown that do not hash to the hash the phone signs, if one cent, another payee or another request passes,
// if a signed field is left out, or if a character no one sees is hidden instead of named. Refusals first.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DOES_NOT_MATCH, exactTerms } from "../appliance/workstation/src/exactTerms.js";
import { canonicalTerms, sha256Hex, termsHash, type Terms } from "../src/lib/terms.js";

const T: Terms = { schema: "kit11.approval-terms/v1", kind: "invoice_payment", proposal_id: "P-7", expires_at: "2026-12-26T10:00:00Z", amount: "3120.00", currency: "EUR", beneficiary_name: "Kanaalweg Transport B.V.", account: "NL91ABNA0417164300", invoice_no: "KT-88", platform_fee: { amount: "1.25", currency: "EUR" }, note: null } as unknown as Terms;
const answer = (t: Terms, o: object = {}) => ({ proposal_id: "P-7", status: "PENDING", terms: t, canonical: canonicalTerms(t), terms_sha256: termsHash(t), approved: false, expires_at: t.expires_at, ...o });

describe("a waiting payment's exact terms", () => {
  it("refuses one cent changed, another payee, another hash, another form, another request", () => {
    const cent = { ...T, amount: "3120.01" } as Terms;
    expect(exactTerms(answer(T, { canonical: canonicalTerms(cent) }), "P-7")).toEqual({ ok: false, why: DOES_NOT_MATCH });
    expect(exactTerms(answer(T, { canonical: canonicalTerms({ ...T, beneficiary_name: "Kanaalweg Transport BV" } as Terms) }), "P-7").ok).toBe(false);
    expect(exactTerms(answer(T, { terms_sha256: "0".repeat(64) }), "P-7").ok).toBe(false);
    // The same members in another order: a text the CFO's passkey did not sign, even with its own hash beside it.
    const loose = JSON.stringify(T);
    expect(loose).not.toBe(canonicalTerms(T));
    expect(exactTerms(answer(T, { canonical: loose, terms_sha256: sha256Hex(loose) }), "P-7").ok).toBe(false);
    expect(exactTerms(answer({ ...T, proposal_id: "P-8" } as Terms), "P-7")).toEqual({ ok: false, why: DOES_NOT_MATCH });
    for (const bad of [null, {}, answer(T, { proposal_id: "P-8" }), answer(T, { canonical: "not json" }), answer(T, { canonical: 5 })]) expect(exactTerms(bad, "P-7").ok).toBe(false);
  });
  it("shows every signed field with the hash worked out here, those a person compares first", () => {
    const x = exactTerms(answer(T), "P-7");
    if (!x.ok) throw new Error(x.why);
    expect(x).toMatchObject({ amount: "EUR 3120.00", payee: "Kanaalweg Transport B.V.", account: "NL91ABNA0417164300", terms_sha256: termsHash(T), approved: false });
    expect(x.rows.map((r) => r.path).sort()).toEqual(["account", "amount", "beneficiary_name", "currency", "expires_at", "invoice_no", "kind", "note", "platform_fee.amount", "platform_fee.currency", "proposal_id", "schema"]);
    expect(x.rows.slice(0, 4).map((r) => [r.label, r.value])).toEqual([["Amount", "3120.00"], ["Currency", "EUR"], ["Paid to", "Kanaalweg Transport B.V."], ["Account", "NL91ABNA0417164300"]]);
    expect(x.rows.filter((r) => !r.first).map((r) => r.path)).toEqual(["kind", "note", "proposal_id", "schema"]);
  });
  it("names a character no one sees, and folds nothing when there is no single amount", () => {
    const h = exactTerms(answer({ ...T, beneficiary_name: "Kanaalweg\u202E Transport" } as Terms), "P-7");
    expect(h.ok && h.payee).toBe("Kanaalweg⟨U+202E⟩ Transport");
    const batch = { schema: "kit11.approval-terms/v1", kind: "payment_batch", proposal_id: "P-7", expires_at: T.expires_at, count: "2", totals: { EUR: "20.00" }, lines: [{ proposal_id: "P-1" }, { proposal_id: "P-2" }] } as unknown as Terms;
    const b = exactTerms(answer(batch), "P-7");
    expect(b.ok && b.rows.filter((r) => !r.first).map((r) => r.path)).toEqual(["schema"]);
    expect(b.ok && b.rows.map((r) => r.path)).toContain("lines[1].proposal_id");
  });
  it("the large amount and the payee become the signed ones: the list's figure can be the invoice's, before a credit", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8"), view = js.slice(js.indexOf("function viewApprovals"), js.indexOf("function waitPanel"));
    expect(view).toContain("big.textContent = r3.data.amount");
    expect(view).toContain('to.textContent = "to " + r3.data.payee');
    // The panel beside the phone shows the same, with the hash.
    expect(view).toContain('waitPanel("waiting", said, null)'); expect(view).toContain("waitPanel(out, said,"); expect(view).not.toMatch(/waitPanel\([^)]*, p, /);
  });
  it("the line that says the supplier's text is not shown goes when the signed terms, description included, are shown", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8"), view = js.slice(js.indexOf("function viewApprovals"), js.indexOf("function waitPanel"));
    expect(view).toContain('if (p.kind === "invoice") memo.textContent = ""');
  });
  it("the page says the phone signs and this laptop cannot, sends the shown hash with the wait, and has no approve button", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8"), view = js.slice(js.indexOf("function viewApprovals"), js.indexOf("function waitPanel"));
    expect(view).toMatch(/Face ID on the phone signs the exact terms you see here[^"]*This laptop cannot approve/);
    expect(view).toContain("terms_sha256: shown || undefined");
    expect([...new Set([...view.matchAll(/\b(?:call|peek)\("([a-z_.]+)"/g)].map((m) => m[1]))].sort()).toEqual(["approvals.send_to_vault", "approvals.terms", "approvals.wait"]);
    expect(view).not.toMatch(/"(?:call\.)?approvals\.(?:approve|sign|pay)"/);
  });
});
