// What Purser says of a pilot company's own invoice, in place of "Blocked" (24 Dec 2026; cloud/src/ownInvoice.ts).
// Refusals first: nothing but a full match with the account the company imported, and no other finding, ever says "pay";
// the answer changes nothing (the invoice stays blocked, is never filed, signed or put in a bank file, and its supplier is
// not on file by it); another company's list is never read. Then the answers. Test money, the stand-in bank.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OWN_WORDS, ownAnswer, type OwnBill, type OwnListed } from "../cloud/src/ownInvoice.js";
import { ibanSha } from "../src/agents/invoice.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

// Two made-up accounts with a right check number, neither on the sandbox's list of test accounts: read as real ones.
const REAL = "NL02ABNA0123456789", OTHER = "NL71INGB0009876543";
const real = { code: "sandbox_real_iban", level: "block", detail: "a real account" }, fresh = { code: "new_supplier", level: "wait", detail: "not on file" };
const BILL: OwnBill = { status: "blocked", vendor: "Bergtex Textil GmbH", findings: [real, fresh], account_sha256: ibanSha(REAL), checked: true, debit: null };
const LISTED: OwnListed = { iban_sha256: ibanSha(REAL), iban_last4: REAL.slice(-4) };

describe("never 'pay'", () => {
  it("unless the whole account is the one on the company's own list", () => {
    // A note on a bill of somebody who is not on the list: who they are comes first. On the list, or what stops a bill: held as ever.
    const note = { ...BILL, findings: [...BILL.findings, { code: "text_not_read", level: "warn", detail: "x" }] };
    expect(ownAnswer(note, null)).toEqual({ say: "check", because: "not_listed" }); expect(ownAnswer(note, LISTED)).toMatchObject({ say: "hold", code: "text_not_read" });
    for (const level of ["review", "block", "wait"]) expect(ownAnswer({ ...note, findings: [...note.findings, { code: "hidden_text", level, detail: "y" }] }, null), level).toMatchObject({ say: "hold", code: "hidden_text" });
    for (const odd of [{ checked: false }, { credit: true }, { debit: { says: "collected" } }]) expect(ownAnswer({ ...note, ...odd } as typeof BILL, null), JSON.stringify(odd)).toMatchObject({ say: "hold" });
    expect(ownAnswer(BILL, null)).toEqual({ say: "check", because: "not_listed" });
    expect(ownAnswer(BILL, { iban_sha256: ibanSha(OTHER), iban_last4: OTHER.slice(-4) })).toEqual({ say: "check", because: "other_account" });
    expect(ownAnswer(BILL, { iban_sha256: null, iban_last4: REAL.slice(-4) }), "the last four digits are not the account").toEqual({ say: "check", because: "last4_only" });
    expect(ownAnswer({ ...BILL, account_sha256: null }, LISTED), "an account that was not read whole").toEqual({ say: "check", because: "no_account" });
    expect(ownAnswer({ ...BILL, account_sha256: undefined }, LISTED)).toEqual({ say: "check", because: "no_account" });
  });
  it("while any other finding stands, whatever its level; the most serious one is the reason", () => {
    for (const level of ["block", "review", "wait", "warn", "info", undefined, "something new"]) {
      expect(ownAnswer({ ...BILL, findings: [real, fresh, { code: "unusual_amount", level, detail: "x" }] }, LISTED), String(level)).toMatchObject({ say: "hold", code: "unusual_amount" });
    }
    const f = [real, { code: "overdue", level: "warn", detail: "late" }, { code: "bank_details_changed", level: "review", detail: "another account" }, fresh];
    expect(ownAnswer({ ...BILL, findings: f }, LISTED)).toEqual({ say: "hold", code: "bank_details_changed", detail: "another account" });
    expect(ownAnswer({ ...BILL, findings: [real, { code: "", level: "review" }] }, LISTED), "a finding that did not parse").toMatchObject({ say: "hold", code: null });
  });
  it("unless its last check was made against the company's bills as they are now; a finding is still the reason first", () => {
    for (const checked of [false, undefined]) {
      expect(ownAnswer({ ...BILL, checked }, LISTED)).toEqual({ say: "hold", code: "not_checked" });
      expect(ownAnswer({ ...BILL, checked }, null)).toEqual({ say: "hold", code: "not_checked" });
      expect(ownAnswer({ ...BILL, checked, findings: [real, { code: "overdue", level: "warn" }] }, LISTED)).toMatchObject({ code: "overdue" });
    }
    expect(ownAnswer(BILL, LISTED)).toEqual({ say: "pay" });
  });
  it("while its supplier's word stands that it collects this bill itself, nor while that is not known", () => {
    const debit = { says: "Your supplier collects this itself. Invoice AP-0002 says so" }, held = { say: "hold", code: "direct_debit", detail: debit.says };
    expect(ownAnswer({ ...BILL, debit }, LISTED)).toEqual(held);
    expect(ownAnswer({ ...BILL, debit }, null)).toEqual(held);
    expect(ownAnswer({ ...BILL, debit: {} }, LISTED)).toEqual({ say: "hold", code: "direct_debit" });
    expect(ownAnswer({ ...BILL, debit: undefined }, LISTED), "not known").toEqual({ say: "hold", code: "not_checked" });
    // Before what a person merely looks at, after what is wrong with the bill.
    const twin = { code: "possible_duplicate", level: "review" }, copy = { code: "duplicate", level: "block" };
    expect(ownAnswer({ ...BILL, debit, findings: [real, twin] }, LISTED)).toEqual(held);
    expect(ownAnswer({ ...BILL, debit, findings: [real, copy] }, LISTED)).toMatchObject({ code: "duplicate" });
    const note = { code: "direct_debit", level: "warn" };
    expect(ownAnswer({ ...BILL, findings: [real, note] }, LISTED), "released").toEqual({ say: "pay" });
    for (const d of [undefined, debit]) expect(ownAnswer({ ...BILL, debit: d, findings: [real, note] }, LISTED)).toMatchObject({ say: "hold", code: "direct_debit" });
    expect(ownAnswer({ ...BILL, findings: [real, { ...note, level: "review" }] }, LISTED)).toMatchObject({ say: "hold", code: "direct_debit" });
  });
  it("while a reason stands that an owner did not carry on over", () => {
    const by = { code: "cleared_by_person", level: "warn" }, twin = { code: "possible_duplicate", level: "warn", cleared: "HC-1" };
    for (const findings of [[real, fresh, by], [real, fresh, twin, by]]) {
      expect(ownAnswer({ ...BILL, findings }, LISTED)).toEqual({ say: "pay" });
      expect(ownAnswer({ ...BILL, findings }, null), "the account is still asked about").toEqual({ say: "check", because: "not_listed" });
      expect(ownAnswer({ ...BILL, findings, checked: false }, LISTED)).toEqual({ say: "hold", code: "not_checked" });
      for (const more of [{ code: "overdue", level: "warn" }, { code: "hidden_text", level: "review" }, { code: "duplicate", level: "block" }]) expect(ownAnswer({ ...BILL, findings: [...findings, more] }, LISTED), more.code).toMatchObject({ say: "hold", code: more.code });
    }
    expect(ownAnswer({ ...BILL, findings: [real, twin] }, LISTED), "no clearance stands").toMatchObject({ say: "hold", code: "possible_duplicate" });
    expect(ownAnswer({ ...BILL, findings: [real, { ...twin, level: "review" }, by] }, LISTED), "a hold again").toMatchObject({ say: "hold", code: "possible_duplicate" });
    expect(ownAnswer({ ...BILL, findings: [real, { ...by, level: "review" }] }, LISTED)).toMatchObject({ say: "hold" });
  });
  it("for a credit note, and nothing at all is said of an invoice that is not the company's own or no longer stands blocked", () => {
    expect(ownAnswer({ ...BILL, credit: true }, LISTED)).toMatchObject({ say: "hold", code: "credit_note" });
    for (const status of ["ready", "waiting_cfo", "paid", "paid_elsewhere", "rejected", "needs_vendor"]) expect(ownAnswer({ ...BILL, status }, LISTED), status).toBeNull();
    expect(ownAnswer({ ...BILL, findings: [fresh] }, LISTED), "not held for its real account").toBeNull();
  });
});

describe("the answer decides nothing", () => {
  it("no code that files, signs, pays or checks a payee reads the list or this answer", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [join(dir, e.name)] : []));
    // (src/compliance names the table in the record of processing activities.)
    const uses = files("src").filter((f) => !f.startsWith(join("src", "compliance"))).filter((f) => /supplier_list|ownInvoice\.js|ownAnswer/.test(readFileSync(f, "utf8")));
    expect(uses).toEqual([]);
    const engine = files("cloud/src/engine").filter((f) => /supplier_list|ownInvoice\.js/.test(readFileSync(f, "utf8")));
    // The routes put the answer beside the invoice it is about; the engine itself never sees it.
    expect(engine).toEqual([join("cloud", "src", "engine", "routes.ts")]);
  });
});

interface View { id: string; status: string; payable: boolean; proposal: unknown; own?: { say: string; because?: string; code?: string | null; words: string }; would?: object }
describe("through Purser Cloud", () => {
  let c: TestCloud, S: TestTenant, T: TestTenant;
  const bill = (n: number, iban: string, who = "Van Dijk Techniek B.V.") => EN.replace("DE123456789", "NL123456789B01").replaceAll("BTX-2026-21", `BTX-2026-${n}`).replace("1,554.62", `${n * 10}.00`).replace("295.38", (n * 1.9).toFixed(2)).replace("1,850.00", (n * 11.9).toFixed(2)).replace("DE89 3704 0044 0532 0130 00", iban).replaceAll("Bergtex Textil GmbH", who).replace("16 November 2026", "16 January 2027");
  // A supplier Purser does not know, and a bill that is not late (a late one says so first).
  const upload = async (t: TestTenant, text: string) => (await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(text)).toString("base64") } })).json.invoice as View;
  const inEngine = async (t: TestTenant, id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: t.session })).json.items as View[]).find((i) => i.id === id)!;
  const inCloud = async (t: TestTenant, id: string) => {
    await c.req("POST", "/v1/engine/sync", { key: t.session });
    const one = (await c.req("GET", `/v1/invoices/${id}`, { key: t.session })).json as unknown as View, list = ((await c.req("GET", "/v1/invoices?limit=200", { key: t.session })).json.items as View[]).find((i) => i.id === id)!;
    expect(one.own).toEqual(list.own);
    return one;
  };
  beforeAll(async () => {
    c = testCloud({ engine: true });
    S = await c.tenant("own-a", { pilot: true }); T = await c.tenant("own-b", { pilot: true });
    const r = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await stepUpHeaders(c, S.session, S.ownerPasskey!), body: { csv: `name,iban,country\nVan Dijk Techniek B.V.,${REAL},NL\nBakker Print B.V.,${REAL},NL\n` } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  }, 120_000);
  afterAll(() => c.close());

  it("the same supplier with another account is checked first, and another company's list counts for nothing", async () => {
    const x = await upload(S, bill(61, OTHER, "Bakker Print B.V.")), y = await upload(T, bill(62, REAL));
    expect((await inEngine(S, x.id)).own).toMatchObject({ say: "check", because: "other_account" });
    expect((await inCloud(S, x.id)).own).toMatchObject({ say: "check", because: "other_account", words: "Check this account with the supplier first" });
    expect((await inEngine(T, y.id)).own).toMatchObject({ say: "check", because: "not_listed" });
  });

  it("the listed account, nothing else found: pay it at your own bank; it stays blocked, unpayable and off file", async () => {
    const x = await upload(S, bill(63, REAL));
    const e = await inEngine(S, x.id);
    expect(e, JSON.stringify([e.own, (e as unknown as { findings: unknown }).findings])).toMatchObject({ status: "blocked", payable: false, proposal: null, own: { say: "pay", words: "Checked. Pay this one at your own bank." } });
    expect((await inCloud(S, x.id)).own).toEqual(e.own);
    // The hash its account was compared by stays inside.
    expect(JSON.stringify(e)).not.toContain("account_sha256");
    // What the engine itself says of it has not moved: the supplier is still new to it.
    expect(e.would).toMatchObject({ route: "wait", code: "new_supplier" });
    for (const body of [{}, { from: "own_bank" }]) expect((await c.req("POST", `/v1/engine/invoices/${x.id}/pay`, { key: S.session, body })).status).toBe(409);
    expect((await c.req("POST", "/v1/engine/batch", { key: S.session, body: { invoice_ids: [x.id] } })).json.proposal ?? null).toBeNull();
    expect(((await c.req("GET", "/v1/suppliers/summary", { key: S.session })).json.items as { name: string; on_file: boolean }[]).find((s) => s.name === "Van Dijk Techniek B.V.")).toMatchObject({ on_file: false });
  });

  it("the hash of its account leaves the engine with the list alone: no other answer that carries the bill has it, for a person or a key", async () => {
    const U = await c.tenant("own-c", { pilot: true }), x = await upload(U, bill(67, REAL)), at = `/v1/engine/invoices/${x.id}`, hash = ibanSha(REAL);
    const said = [
      await c.req("POST", "/v1/engine/documents", { key: U.key, body: { filename: "b.pdf", base64: Buffer.from(await pdfOf(bill(68, REAL))).toString("base64") } }),
      await c.req("POST", `${at}/correction`, { key: U.session, body: { reference: "Order 12" } }),
      await c.req("GET", "/v1/engine/exceptions", { key: U.session }),
    ];
    for (const [n, r] of [{ status: 200, json: { invoice: x } }, ...said].entries()) {
      expect(r.status, `${n}: ${JSON.stringify(r.json).slice(0, 300)}`).toBe(200);
      expect(JSON.stringify(r.json), String(n)).not.toMatch(/"account_(sha256|token)"/);
      expect(JSON.stringify(r.json), String(n)).not.toContain(hash);
    }
  });

  it("the same bill again is a copy, never one to pay", async () => {
    const x = await upload(S, bill(63, REAL) + "\nsecond print");
    expect((await inEngine(S, x.id)).own).toMatchObject({ say: "hold", code: "duplicate" });
  });

  it("Shadow mode says the same as the invoice's page", async () => {
    await c.req("POST", "/v1/engine/sync", { key: S.session });
    const d = (await c.req("GET", "/v1/shadow/decisions", { key: S.session })).json as { items: { invoice_id: string; would: string; why: string; own: string | null }[] };
    const by = (own: string) => d.items.filter((i) => i.own === own);
    expect(by("pay")).toEqual([expect.objectContaining({ would: "needs_cfo" })]);
    expect(by("check")).toEqual([expect.objectContaining({ would: "held", why: "check the account with the supplier first" })]);
    expect(by("hold")).toEqual([expect.objectContaining({ would: "held", why: "checks: duplicate" })]);
  });

  it("an ordinary company's invoices carry no such answer", async () => {
    const O = await c.tenant("own-ordinary");
    const x = await upload(O, bill(64, REAL));
    expect((await inEngine(O, x.id)).own).toBeUndefined();
  });
});

describe("the words", () => {
  it("are in both languages, and only one of them says to pay", () => {
    expect(Object.keys(OWN_WORDS.nl)).toEqual(Object.keys(OWN_WORDS.en));
    for (const w of Object.values(OWN_WORDS)) expect(Object.entries(w).filter(([, s]) => /\bpay this\b|\bbetaal deze\b/i.test(s)).map(([k]) => k)).toEqual(["pay"]);
  });
});
