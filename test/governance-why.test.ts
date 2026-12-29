// "Why was this paid or held" on the payment page (22 Dec 2026, governance; cloud/src/consoleDossier.ts): five plain lines
// from the payment's own dossier, the full file behind one link. The refusals first: someone who may not read the dossier
// gets nothing drawn, another company's payment is not found, and the card offers nothing that approves or pays. Then the
// lines themselves, from a dossier the Node engine made on test money (no network).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DOSSIER_JS } from "../cloud/src/consoleDossier.js";
import { UI_JS } from "../cloud/src/consoleUi.js";
import { consolePage } from "../cloud/src/console.js";
import type { PaymentDossier } from "../src/dossier/dossier.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

type Node = { tag: string; cls: string; kids: (Node | string)[]; hidden?: boolean; [k: string]: unknown };
const el = (tag: string, cls: string, kids?: unknown): Node => ({ tag, cls, kids: (Array.isArray(kids) ? kids : kids == null ? [] : [kids]).filter((k) => k != null) as (Node | string)[], replaceChildren(this: Node, ...k: (Node | string)[]) { this.kids = k.filter((x) => x != null); } });
const text = (n: Node | string): string => (typeof n === "string" ? n : n.kids.map(text).join(""));
const find = (n: Node | string, pick: (x: Node) => boolean, out: Node[] = []): Node[] => { if (typeof n === "string") return out; if (pick(n)) out.push(n); for (const k of n.kids) find(k, pick, out); return out; };
const tr = (lang: "en" | "nl") => (k: string, v?: Record<string, string>) => { let s = (MESSAGES[lang] as Record<string, string>)[k] ?? k; for (const x in v ?? {}) s = s.split(`{${x}}`).join(v![x]!); return s; };
const ma = (c: string, v: string) => `${c} ${v}`;
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** The console's day(): "16 Nov 2026". */
const day = (iso: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso); return m ? `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}` : ""; };
/** The module run as the console runs it, with this page's helpers stubbed: api answers as `answer` does. */
function load(lang: "en" | "nl", answer: () => Promise<unknown>) {
  const asked: string[] = [];
  const api = (path: string) => { asked.push(path); return answer(); };
  const f = new Function("el", "t", "ma", "api", "btn", "dl", "note", "download", "Expired", "day", `${/const readIsAi=.*/.exec(UI_JS)![0]}\n${DOSSIER_JS}\nreturn { dossierLines, dossierCard };`);
  const btn = (label: string) => el("button", "btn", label);
  const dl = (rows: [string, string][]) => el("dl", "", rows.flatMap(([k, v]) => [el("dt", "", k), el("dd", "", v)]));
  return { ...(f(el, tr(lang), ma, api, btn, dl, (s: string) => el("p", "note", s), async () => undefined, class Expired extends Error {}, day) as { dossierLines: (d: unknown, t: unknown, ma: unknown, dy?: unknown) => [string, string][]; dossierCard: (id: string) => Node }), asked };
}
const settle = () => new Promise((r) => setTimeout(r, 0));

let c: TestCloud, A: TestTenant, B: TestTenant;
let dossier: PaymentDossier;
beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind-why");
  B = await c.tenant("bravo-why");
  const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
  expect(up.status, JSON.stringify(up.json)).toBe(200);
  expect((await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session })).status).toBe(200);
  dossier = (await c.req("GET", "/v1/engine/proposals/AP-0001/dossier", { key: A.session })).json.dossier as PaymentDossier;
}, 120_000);
afterAll(() => c.close());

describe("the refusals: who may not read it gets nothing, and nothing here approves or pays", () => {
  it("another company's payment is not found, and the card stays empty when the dossier is refused", async () => {
    expect((await c.req("GET", "/v1/engine/proposals/AP-0001/dossier", { key: B.key })).status).toBe(404);
    const m = load("en", () => Promise.reject(Object.assign(new Error("not yours"), { status: 403 })));
    const card = m.dossierCard("AP-0001");
    await settle(); await settle();
    expect(card.hidden).toBe(true);
    expect(card.kids).toEqual([]);
    expect(m.asked).toEqual(["/v1/engine/proposals/AP-0001/dossier"]);
  });

  it("the card reads only: its one button fetches the PDF, and the module calls no route that writes", async () => {
    const m = load("en", async () => ({ dossier }));
    const card = m.dossierCard("AP-0001");
    await settle(); await settle();
    expect(card.hidden).toBe(false);
    expect(find(card, (n) => n.tag === "button").map(text)).toEqual(["The full file (PDF)"]);
    expect(DOSSIER_JS).not.toMatch(/method:\s*'(POST|PUT|DELETE|PATCH)'|\/approve|\/pay\b|\/reject/);
    // The console draws it on the payment page, from the engine, in the whole record at its end.
    const page = consolePage("n0nce", { origin: ORIGIN, rpId: "cloud.test", mailDomain: "" });
    // Asked only once a payment was made for the invoice: before it the engine has no dossier, and every page would log its 404.
    expect(page).toContain("whyBad?null:whyEl,eng&&(i.proposal_id||mine&&mine.proposal)?dossierCard(id):null,");
    expect(page).toContain("function dossierCard(id)");
  });
});

describe("the five lines", () => {
  it("say what the AI read, what the checks found, which rule applied, who signed and what happened, from the dossier itself", () => {
    const lines = load("en", async () => null).dossierLines(dossier, tr("en"), ma, day);
    // The test engine reads without a model: the record says "parser", and so does the line.
    expect(dossier.checks.invoices[0]!.read_by).toBe("parser");
    expect(lines.map(([k]) => k)).toEqual(["What was read", "What the checks found", "Which rule applied", "Who signed", "What happened"]);
    expect(lines[0]![1]).toBe(`Invoice BTX-2026-21 from Bergtex Textil GmbH, EUR ${dossier.checks.invoices[0]!.total}. Read by Purser's code, without a model.`);
    // A date in the checks' own words reads as people write it.
    expect(lines[1]![1]).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    // Read by a model: it is named, under "What the AI read".
    const byModel = structuredClone(dossier);
    byModel.checks.invoices[0]!.read_by = "claude-sonnet-4-5";
    const lm = load("en", async () => null).dossierLines(byModel, tr("en"), ma, day);
    expect(lm[0]).toEqual(["What the AI read", `Invoice BTX-2026-21 from Bergtex Textil GmbH, EUR ${dossier.checks.invoices[0]!.total}. Read by claude-sonnet-4-5.`]);
    expect(lines[3]![1]).toBe("Nobody yet.");
    expect(lines[4]![1]).toBe("Waiting for a signature; nothing is paid.");
    // No limit to pay alone in this company's policy: a person signs every payment.
    expect(lines[2]![1]).toMatch(/^No limit to pay alone is set: a person signs every payment\./);
  });

  it("a signed and paid payment names the signer, the passkey, whether the signature stands, and the bank's word", () => {
    const paid = structuredClone(dossier);
    paid.payment.status = "EXECUTED";
    paid.approvals = [{ decision: "APPROVED", approver: "Clara CFO", method: "passkey", at: "2026-12-05T10:12:00.000Z", approved_sha256: paid.terms.sha256, note: null, policy_version: 2, passkeys: [{ credential_id: "c1", label: "Clara's iPhone", outcome: "verified", verified_at: "2026-12-05T10:12:00.000Z", counter: 3, receipt: null }], cosigners: [] }];
    paid.signature = { verifies: true, detail: "ok", by: "passkey", signed_in: null };
    paid.rail.transfers = [{ transfer_id: "T-1", request_id: "r", status: "PAID", amount: paid.payment.amount, currency: "EUR", method: "LOCAL", fee_actual: null, failure_reason: null, updated_at: "2026-12-05T10:13:00.000Z" }];
    const lines = load("en", async () => null).dossierLines(paid, tr("en"), ma, day);
    expect(lines[3]![1]).toBe("Clara CFO signed with Clara's iPhone, 5 Dec 2026, 10:12. The signature checks out today.");
    expect(lines[4]![1]).toBe(`Paid, EUR ${paid.payment.amount}; the bank says PAID.`);
    // Paid alone within the limit: the rule is Purser's own, and nobody signed.
    const alone = structuredClone(paid);
    alone.approvals = [{ ...paid.approvals[0]!, approver: "Purser's code", method: "policy", note: "Within the limit to pay alone (EUR 500.00).", passkeys: [] }];
    const l2 = load("en", async () => null).dossierLines(alone, tr("en"), ma, day);
    expect([l2[2]![1], l2[3]![1]]).toEqual(["Within the limit to pay alone (EUR 500.00).", "Nobody: within the limit, Purser's code approved it alone."]);
    // A signature that no longer checks out is said, not hidden.
    paid.signature = { verifies: false, detail: "changed", by: null, signed_in: null };
    expect(load("en", async () => null).dossierLines(paid, tr("en"), ma, day)[3]![1]).toMatch(/does not check out today\.$/);
  });

  it("a held payment says by what; Dutch too; a supplier's words stay text", () => {
    const held = structuredClone(dossier);
    held.payment.status = "FAILED";
    held.checks.guard = [{ seq: 9, ts: "2026-12-05T10:14:00Z", event: "guard.refused", detail: "guard.refused: <b>terms changed</b>" }];
    held.checks.invoices[0]!.findings = [{ code: "iban_changed", level: "block", detail: "The bank account differs from last time." }];
    const lines = load("nl", async () => null).dossierLines(held, tr("nl"), ma, day);
    expect(lines.map(([k]) => k)).toEqual(["Wat er gelezen is", "Wat de controles vonden", "Welke regel gold", "Wie tekende", "Wat er gebeurde"]);
    expect(lines[1]![1]).toBe("The bank account differs from last time.");
    expect(lines[4]![1]).toBe("Tegengehouden: guard.refused: <b>terms changed</b>");
    for (const k of Object.keys(MESSAGES.en).filter((x) => x.startsWith("cs.dos."))) expect({ k, nl: !!(MESSAGES.nl as Record<string, string>)[k] }).toEqual({ k, nl: true });
  });
});

describe("one true sentence per status, on a payment the engine made (review a6246)", () => {
  it("paid only on the bank's PAID; the reason from the rationale; no checks without an invoice; a model only when one read it; below the limit but signed", async () => {
    const { FakeAuthenticator } = await import("../src/redteam/authenticator.js");
    const { ORIGIN: O, RP } = await import("./support/cloud.js");
    const pay = await c.req("GET", "/v1/engine/proposals/P-0001", { key: A.session });
    const proposal = pay.json.proposal as { terms_sha256: string; challenge: string };
    const phone = new FakeAuthenticator();
    const st = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
    await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: O, rpId: RP }) } });
    expect((await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: A.session, body: { terms_sha256: proposal.terms_sha256, credential: phone.sign({ challenge: proposal.challenge, origin: O, rpId: RP, counter: 1 }) } })).json.status).toBe("approved");
    const real = (await c.req("GET", "/v1/engine/proposals/AP-0001/dossier", { key: A.session })).json.dossier as PaymentDossier;
    const L = (x: PaymentDossier) => load("en", async () => null).dossierLines(x, tr("en"), ma, day);
    const m = (fn: (x: PaymentDossier) => void) => { const x = structuredClone(real); fn(x); return L(x); };
    expect(real.payment.status).toBe("EXECUTED");
    expect(L(real)[4]![1]).toBe(`Paid, EUR ${real.payment.amount}; the bank says PAID.`);
    expect(L(real)[3]![1]).toMatch(/signed with .*The signature checks out today\.$/);
    expect(m((x) => { x.rail.transfers = [{ ...x.rail.transfers[0]!, status: "FAILED", failure_reason: "account closed" }]; })[4]![1]).toBe("Sent, but the bank says FAILED: not paid. Account closed.");
    expect(m((x) => { x.rail.transfers = [{ ...x.rail.transfers[0]!, status: "PROCESSING" }]; })[4]![1]).toBe("Sent to the bank; it says PROCESSING. Not paid yet.");
    expect(m((x) => { x.payment.status = "APPROVED"; })[4]![1]).toBe("Signed; not sent to the bank yet.");
    expect(m((x) => { x.payment.status = "EXECUTING"; })[4]![1]).toBe("Being sent to the bank now; not paid yet.");
    expect(m((x) => { x.payment.status = "EXPIRED"; })[4]![1]).toBe("Expired: nobody signed in time. Nothing was paid.");
    expect(m((x) => { x.payment.status = "FAILED"; x.rail.transfers = []; x.audit.rows.push({ seq: 999, ts: "2026-12-05T10:00:00Z", actor: "system", event: "payment.rationale", subject: "P-0001", payload: { refused: "the balance is below the floor" }, prev_hash: "", row_hash: "" }); })[4]![1]).toBe("Held: the balance is below the floor");
    // FAILED here while the bank has, or may have, the payment: what the bank says, never that nothing was paid (24 Dec).
    const failed = (status: string, transfer_id: string | null, event?: string) => m((x) => {
      x.payment.status = "FAILED"; x.rail.transfers = [{ ...x.rail.transfers[0]!, status, transfer_id } as never];
      if (event) x.audit.rows.push({ seq: 999, ts: "2026-12-05T10:00:00Z", actor: "awx-executor", event, subject: "T", payload: { reason: "another amount" }, prev_hash: "", row_hash: "" });
    })[4]![1];
    expect(failed("PAID", "T")).toBe(`Paid, EUR ${real.payment.amount}; the bank says PAID.`);
    expect(failed("PROCESSING", "T")).toMatch(/at the bank.*Do not pay it by hand/);
    expect(failed("SUBMITTING", null)).toMatch(/may have reached the bank.*Do not pay it by hand/);
    // Flagged as not what was signed: a person checks it, and it is not called paid.
    for (const e of ["transfer.follow_refused", "transfer.row_conflict"]) expect(failed("PAID", "T", e)).toMatch(/does not match what is on record.*A person checks it/);
    // No invoice: no checks said to have passed.
    expect(m((x) => { x.checks.invoices = []; })[1]![1]).toBe("No invoice: no invoice checks ran.");
    // Read by code, by a structured e-invoice, by nothing, by a model: each as it was.
    expect(L(real)[0]![0]).toBe("What was read");
    expect(m((x) => { x.checks.invoices[0]!.read_by = "peppol-ubl"; })[0]).toEqual(["What was read", expect.stringMatching(/Read from its structured e-invoice \(peppol-ubl\), without a model\.$/)]);
    expect(m((x) => { x.checks.invoices[0]!.read_by = "none"; })[0]![1]).toMatch(/No reading is on record\.$/);
    expect(m((x) => { x.checks.invoices[0]!.read_by = "claude-sonnet-4-5"; })[0]).toEqual(["What the AI read", expect.stringMatching(/Read by claude-sonnet-4-5\.$/)]);
    // The one list decides (src/lib/readBy.ts): a model nobody has heard of is said to be one, never a structured e-invoice.
    expect(m((x) => { x.checks.invoices[0]!.read_by = "openai:a-model-nobody-knows"; })[0]![0]).toBe("What the AI read");
    // Below the limit and signed by a person all the same.
    expect(m((x) => { (x.policy.at_approval ?? x.policy.at_proposal)!.values["ap.alone_eur"] = "5000.00"; })[2]![1]).toMatch(/^Below the limit to pay alone \(EUR 5000\.00\), and signed by a person all the same\./);
  }, 120_000);
});


describe("a bank file the engine made (review a6246, M3)", () => {
  it("FILED is its own sentence: a file was made and is uploaded at the company's bank; never 'sent' or paid", async () => {
    const { FakeAuthenticator } = await import("../src/redteam/authenticator.js");
    const { ORIGIN: O, RP, setOwnAccount } = await import("./support/cloud.js");
    const k = testCloud({ engine: true, tryIt: {} });
    try {
      const T = await k.tenant("own-bank-why");
      const phone = new FakeAuthenticator("platform");
      const st = await k.req("POST", "/v1/engine/passkey/start", { key: T.session });
      expect((await k.req("POST", "/v1/engine/passkey/finish", { key: T.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: O, rpId: RP }) } })).status).toBe(200);
      // A published example IBAN, test money.
      expect((await setOwnAccount(k, T, { name: "Northwind Outdoor B.V.", iban: "BE68 5390 0754 7034", bic: "GKCCBEBB" })).status).toBeLessThan(300);
      const inv = (await k.req("POST", "/v1/engine/samples/clean", { key: T.session })).json.invoice as { id: string };
      const planned = await k.req("POST", `/v1/engine/invoices/${inv.id}/pay`, { key: T.session, body: { from: "own_bank" } });
      expect(planned.status, JSON.stringify(planned.json)).toBe(200);
      const p = planned.json.proposal as { id: string; kind: string; terms_sha256: string; challenge: string };
      expect(p.kind).toBe("bank_file_payment");
      const signed = await k.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: T.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: O, rpId: RP, counter: 1 }) } });
      expect(signed.status, JSON.stringify(signed.json)).toBe(200);
      const d = (await k.req("GET", `/v1/engine/proposals/${p.id}/dossier`, { key: T.session })).json.dossier as PaymentDossier;
      expect([d.payment.status, d.rail.transfers[0]?.status]).toEqual(["EXECUTED", "FILED"]);
      const en = load("en", async () => null).dossierLines(d, tr("en"), ma, day)[4]![1];
      expect(en).toBe("A bank file was made; you upload it at your bank. Not paid until your bank statement shows it booked.");
      expect(en).not.toMatch(/Sent to the bank|^Paid/);
      expect(load("nl", async () => null).dossierLines(d, tr("nl"), ma, day)[4]![1]).toMatch(/^Er is een bankbestand gemaakt/);
    } finally { k.close(); }
  }, 120_000);
});
