// The six steps of a payment in the portal (cloud/src/consoleTrace.ts threadOf, 24 Dec 2026): what each record says, step
// by step, and nothing a later step would let the page guess. And the Suppliers pages that show it.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { THREAD_STEPS } from "../src/ui/thread.js";
import type { FakeElement } from "./support/fakeDom.js";
import { runPage, type PageAnswer } from "./support/pageScript.js";

const ORIGIN = "https://app.example";
const html = consolePage("n", { origin: ORIGIN, rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
const open = <F>(expose: string, lang: "en" | "nl" = "en", answer?: (m: string, path: string) => PageAnswer | undefined): F => runPage<F>(html, expose, { origin: ORIGIN, meta: "purser-cloud", answer, stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000, slug: "acme" }) } });
const settle = async () => { for (let n = 0; n < 40; n++) await new Promise((r) => setTimeout(r, 0)); };
interface P { steps: string[]; by: string | null; sha: string | null; part?: boolean; yours?: boolean }
const api = open<{ of(i: object, x: object | null, o?: object): P; words: { en: Record<string, unknown>; nl: Record<string, unknown> }; T: { seal(p: P): string; name(p: P, i: number, w: unknown): string } }>("({of:threadOf,words:{en:TC_W.en.th,nl:TC_W.nl.th},T:PurserThread})");
const sha = "ab".repeat(32);
const moved = (o: object = {}, a: object = {}) => ({ moved: true, direction: "out", invoice: { ap_id: "AP-1" }, approval: { required: true, decision: "APPROVED", method: "passkey", proposal_id: "P-1", terms_sha256: sha, ...a }, booking: { entry_ids: [4], booked: "-10.00" }, proof: "tr_1", ...o });
const inv = (status: string, o: object = {}) => ({ id: "AP-1", status, ...o });
const steps = (i: object, x: object | null = null, o?: object) => api.of(i, x, o).steps.join(" ");

describe("each step says what its own record says", () => {
  it("before a signature", () => {
    expect(steps(inv("ready"))).toBe("done done next next next next");
    expect(steps(inv("waiting_cfo"))).toBe("done done wait next next next");
    for (const s of ["needs_review", "needs_vendor"]) expect(steps(inv(s))).toBe("done held next next next next");
    expect(steps(inv("waiting_cfo"), null, { held: true }), "held as a possible copy").toBe("done held next next next next");
    expect(steps(inv("something_new")), "a status this page does not know").toBe("done unknown unknown unknown unknown unknown");
  });
  it("a refusal by the checks, or by the person who was asked to sign", () => {
    expect(steps(inv("blocked"))).toBe("done refused next next next next");
    expect(steps(inv("rejected"))).toBe("done refused next next next next");
    expect(steps(inv("rejected", { proposal_id: "P-1" }))).toBe("done done refused next next next");
    expect(api.of(inv("rejected", { proposal_id: "P-1" }), null).sha, "nobody signed: no pattern to break").toBeNull();
  });
  it("paid, booked and proved, each from the register", () => {
    expect(steps(inv("paid"), moved())).toBe("done done done done done done");
    expect(steps(inv("paid"), moved({ booking: { entry_ids: [], booked: null } }))).toBe("done done done done next done");
    expect(steps(inv("paid"), moved({ proof: null }))).toBe("done done done done done next");
  });
  it("paid, and not in the register it could read: unknown, never unpaid and never signed", () => {
    const p = api.of(inv("paid"), null);
    expect([p.steps.join(" "), p.by, api.T.seal(p)]).toEqual(["done done done done unknown unknown", null, "unknown"]);
  });
  it("signed only by a passkey over terms it can name", () => {
    const by = (a: object) => { const p = api.of(inv("paid"), moved({}, a)); return [p.by, api.T.seal(p), api.T.name(p, 2, api.words.en)]; };
    expect(by({})).toEqual(["you", "signed", "Signed"]);
    expect(by({ required: false, method: "within_limit" })).toEqual(["alone", "alone", "In your limit"]);
    expect(by({ method: "chat" })).toEqual(["other", "alone", "Approval"]);
    expect(by({ terms_sha256: null })).toEqual(["other", "alone", "Approval"]);
    expect(by({ decision: null, method: null })).toEqual([null, "unknown", "Approval"]);
    expect(api.of(inv("paid"), moved({}, { method: "chat" })).sha, "no pattern without a signature").toBeNull();
  });
  it("signed, and not yet through the bank", () => {
    const pr = (status: string, o: object = {}) => ({ id: "P-1", status, terms_sha256: sha, signed_note: { x: 1 }, ...o });
    expect(steps(inv("waiting_cfo"), null, { pr: pr("APPROVED") })).toBe("done done done next next next");
    expect(steps(inv("waiting_cfo"), null, { pr: pr("EXECUTING") })).toBe("done done done bank next next");
    expect(steps(inv("waiting_cfo"), null, { pr: pr("FAILED") }), "nobody knows whether it was paid").toBe("done done done unknown next next");
    expect(api.of(inv("waiting_cfo"), null, { pr: pr("APPROVED", { signed_note: null }) }).by).toBeNull();
  });
  it("sent and not settled, from the register alone", () => {
    const row = (status: string) => moved({ moved: false, status, booking: { entry_ids: [], booked: null }, proof: null });
    expect(steps(inv("waiting_cfo"), row("SUBMITTING"))).toBe("done done done bank next next");
    expect(steps(inv("waiting_cfo"), row("FAILED"))).toBe("done done done unknown next next");
  });
  it("one of two signatures, and a reader who may not sign, are not told You sign", () => {
    const pr = { id: "P-1", status: "PENDING", terms_sha256: sha, cosigned_by: ["k1"] }, p = api.of(inv("waiting_cfo"), null, { pr });
    expect([p.part, api.T.seal(p), api.T.name(p, 2, api.words.en), api.T.name(p, 2, api.words.nl)]).toEqual([true, "half", "One of two signed", "Een van twee getekend"]);
    expect(api.T.name(api.of(inv("waiting_cfo"), null, { signer: false }), 2, api.words.nl)).toBe("Te tekenen");
    expect(api.T.name(api.of(inv("waiting_cfo"), null, { signer: true }), 2, api.words.nl)).toBe("Jij tekent");
  });
  it("has the same words in both languages", () => {
    expect(Object.keys(api.words.nl)).toEqual(Object.keys(api.words.en));
    for (const l of ["en", "nl"] as const) expect((api.words[l].steps as string[]).length).toBe(THREAD_STEPS.length);
  });
});

describe("the Suppliers page", () => {
  const NAME = "<img src=x onerror=alert(1)> B.V.", ok = (json: unknown): PageAnswer => ({ status: 200, json });
  const items = [
    { name: "Bergtex Textil GmbH", on_file: true, vendor_id: "ben_2", status: "active", invoices: 3, held: 1, paid: 2, unreadable_totals: 0, listed: null, totals: [{ currency: "EUR", cents: 185000 }], last_invoice: { invoice_id: "AP-3", invoice_no: "BTX-3", received_at: "2026-12-24T10:00:00Z" } },
    { name: NAME, on_file: false, vendor_id: null, status: "not_on_file", invoices: 1, held: 1, paid: 0, unreadable_totals: 0, listed: null, totals: [], last_invoice: null },
  ];
  const invoices = [{ id: "AP-1", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-1", status: "paid", currency: "EUR", total: "10.00", received_at: "2026-12-01T10:00:00Z" }, { id: "AP-2", vendor: "bergtex textil gmbh ", invoice_no: "BTX-2", status: "paid", currency: "EUR", total: "20.00", received_at: "2026-12-02T10:00:00Z" }, { id: "AP-3", vendor: "Bergtex Textil GmbH", invoice_no: "BTX-3", status: "needs_review", currency: "EUR", total: "30.00", received_at: "2026-12-24T10:00:00Z" }];
  const page = async (hash: string, lang: "en" | "nl" = "en", o: { cursor?: string } = {}) => {
    const v = open<{ view: FakeElement; to(h: string): void }>("({view:view(),to:(h)=>{location.hash=h;route()}})", lang, (_m, path) => path === "/v1/me" ? ok({ kind: "session", role: "owner", scopes: ["read", "admin"], tenant: { slug: "acme", name: "Acme", language: lang }, user: { id: "u1", display_name: "Owner" } })
      : path === "/v1/suppliers/summary" ? ok({ items, total: 2, listed: 0, more: false }) : path === "/v1/invoices" ? ok({ items: invoices, next_cursor: o.cursor ?? null }) : path === "/v1/transactions" ? ok({ items: [moved()], next_cursor: null })
      : path === "/v1/engine" ? ok({ passkey: null }) : path === "/v1/engine/payees" ? ok({ on: true, items: [{ beneficiary_id: "ben_2", name: "Bergtex Textil GmbH", iban_last4: "3000", bank: null, no_match: false, not_asked: null }] }) : ok({ items: [], next_cursor: null }));
    v.to(hash); await settle(); return v.view;
  };
  const all = (n: FakeElement, tag: string) => n.descendants().filter((e) => e.tagName === tag);
  it("shows each supplier's payments as seals that open them, newest first, and says the counts in words", async () => {
    const view = await page("#/suppliers"), row = all(view, "tr")[1]!;
    const seals = all(row, "a").filter((a) => a.className === "fr-seal");
    expect(seals.map((a) => a.href)).toEqual(["#/invoices/AP-3", "#/invoices/AP-2", "#/invoices/AP-1"]);
    expect(seals.map((a) => a.getAttribute("aria-label")!.replace(/ /g, " "))).toEqual(["BTX-3, €30.00: Invoice, Held", "BTX-2, €20.00: Invoice, Checked, Approval: unknown, Paid, Booked: unknown, Proof: unknown", "BTX-1, €10.00: Invoice, Checked, Signed, Paid, Booked, Proof"]);
    expect(row.textContent).toContain("3 invoices, 1 held, 2 paid");
    expect(row.textContent).toContain("On file");
  });
  it("does not choose among invoices it could not read all of", async () => {
    const view = await page("#/suppliers", "en", { cursor: "more" });
    expect(all(view, "a").filter((a) => a.className === "fr-seal")).toEqual([]);
    expect(view.textContent).toContain("3 invoices, 1 held, 2 paid");
  });
  it("sets a supplier's name as text", async () => {
    const view = await page("#/suppliers");
    expect(view.textContent).toContain(NAME);
    expect(all(view, "img")).toEqual([]);
    expect(all(view, "tr")[2]!.textContent.split("Not on file")).toHaveLength(2);
  });
  it("counts what it can list, and shows one kind at a press", async () => {
    const view = await page("#/suppliers", "nl"), tabs = all(view, "button").filter((b) => b.hasAttribute("aria-pressed"));
    expect(tabs.map((b) => b.textContent)).toEqual(["Alle2", "Bekend1", "Tegengehouden2"]);
    (tabs[1]!.onclick as () => void)();
    expect([all(view, "tr").length, tabs.map((b) => b.getAttribute("aria-pressed")).join()]).toEqual([2, "false,true,false"]);
  });
  it("lists a supplier's payments on its own page, each a link with its thread and its word", async () => {
    const view = await page("#/suppliers/ben_2"), rows = all(view, "a").filter((a) => a.className === "fr-row");
    expect(rows.map((a) => a.href)).toEqual(["#/invoices/AP-3", "#/invoices/AP-2", "#/invoices/AP-1"]);
    expect(rows.map((a) => /Held|Paid/.exec(a.textContent)?.[0])).toEqual(["Held", "Paid", "Paid"]);
  });
});
