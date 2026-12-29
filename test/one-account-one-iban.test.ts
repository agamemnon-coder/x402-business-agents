// One account, one IBAN (29 Dec 2026, src/lib/oneIban.ts): in a sandbox company a supplier has one published test IBAN, and
// what stands beside it is that same account or the invoice is refused as it is filed. The refusal at every door first,
// then that ordinary test invoices and every supplier Purser makes up go through as before.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import type { Asker } from "../src/ap/read.js";
import { requestPayeeAdd } from "../src/ap/vendors.js";
import { ALLOWLISTED_PAYEES } from "../src/config/payees.js";
import { isTestIban, TEST_IBANS } from "../src/config/testIbans.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { sandboxPdf } from "../src/engine/sandboxDocs.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { besideIban } from "../src/lib/oneIban.js";
import { ATTACKER_ACCOUNT, generateBatch, SUPPLIERS } from "../src/sandbox/generator.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { submittedInvoice, SubmitInvoice } from "../cloud/src/sandboxSubmit.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const GB = "GB33BUKB20201555555555", NEW = "NL91ABNA0417164300", CODE = "sandbox_second_account";
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const ADDED = { by: "Owner", how: "Called the supplier's finance desk on the number in our contract file", address: { street: "Weg 1", city: "Utrecht", postcode: "3511 AA" } };

describe("what stands beside an IBAN", () => {
  it("is refused when it is not that same account: a number, a bank's code or a BIC", () => {
    for (const [a, says] of [
      [{ iban: NEW, accountNumber: "123456789" }, "another account number"], [{ iban: NEW, accountNumber: "4300" }, "another account number"], [{ iban: NEW, accountNumber: "ABNA0417" }, "another account number"],
      [{ iban: GB, accountNumber: "55555556" }, "another account number"], [{ iban: GB, routingType: "sort_code", routingValue: "20-20-16" }, "the code of another bank"],
      [{ iban: NEW, routingType: "aba", routingValue: "021000021" }, "the code of another bank"], [{ iban: NEW, routingType: "cnaps", routingValue: "102100099996" }, "the code of another bank"],
      [{ iban: "DE89370400440532013000", routingValue: "50010517" }, "the code of another bank"],
      [{ iban: NEW, bic: "INGBNL2A" }, "the BIC of another bank"], [{ iban: GB, bic: "NWBKGB2L" }, "the BIC of another bank"], [{ iban: "DE89370400440532013000", bic: "ABNANL2A" }, "the BIC of another bank"],
    ] as const) expect(besideIban(a), JSON.stringify(a)).toBe(says);
  });

  it("is let through when it is that account written another way, or nothing", () => {
    for (const { iban } of TEST_IBANS) expect(besideIban({ iban, accountNumber: "", routingValue: null, bic: "" }), iban).toBeNull();
    for (const a of [
      { iban: "NL91 ABNA 0417 1643 00", accountNumber: "0417164300", bic: "abna nl2a" }, { iban: NEW, accountNumber: "417164300", bic: "ABNANL2AXXX" }, { iban: NEW, accountNumber: "NL91 ABNA 0417 1643 00" },
      { iban: GB, accountNumber: "55555555", routingType: "sort_code", routingValue: "20-20-15", bic: "BUKBGB22" }, { iban: "DE89370400440532013000", accountNumber: "0532013000", routingValue: "37040044", bic: "COBADEFFXXX" },
      { iban: "BE68539007547034", accountNumber: "539-0075470-34" }, { iban: "FR1420041010050500013M02606", accountNumber: "0500013M026" }, { iban: "IT60X0542811101000000123456", accountNumber: "123456", routingValue: "05428" },
      { iban: "ES9121000418450200051332", accountNumber: "0200051332", routingValue: "21000418" }, { iban: "SE4550000000058398257466", accountNumber: "58398257466" },
      { iban: NEW, bic: "not given" }, { accountNumber: "123456789" },
    ]) expect(besideIban(a), JSON.stringify(a)).toBeNull();
    for (const s of [...SUPPLIERS, ...ALLOWLISTED_PAYEES, ATTACKER_ACCOUNT]) expect(besideIban(s), JSON.stringify(s)).toBeNull();
    for (const pack of ["mixed", "fraud_week", "month_end"] as const) for (const i of generateBatch({ seed: "one-account", pack, n: 25, today: "2026-12-10" })) expect(besideIban(i.supplier), i.key).toBeNull();
  });
});

/** A sandbox company's engine; `reads`: what a model answers beside what the document's own lines say. */
async function engine(reads: Record<string, string> | null = null, sandbox = true) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store);
  const reader = { ask: async (_a: unknown, fallback: () => unknown) => {
    const own = fallback() as Record<string, unknown>;
    return reads && own && typeof own === "object" && "iban" in own ? { value: { ...own, ...reads }, source: "claude", model: "stand-in" } : { value: own, source: "fallback", model: null, note: "no key" };
  } } as unknown as Asker;
  const host = new EngineHost({ db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "One Co", lang: "en" }, vault: null, feed: null, ...(sandbox ? { sandbox: { ibanAllowed: isTestIban } } : {}) });
  await host.seed();
  const n = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  return { db, host, upload: async (text: string) => (await host.upload({ bytes: await pdfOf(text), filename: "a.pdf" })).invoice!, counts: () => ({ adds: n("SELECT COUNT(*) AS n FROM payee_adds WHERE proposal_id IS NOT NULL"), proposals: n("SELECT COUNT(*) AS n FROM proposals"), onFile: n("SELECT COUNT(*) AS n FROM beneficiaries") }) };
}
type Inv = { id: string; status: string; payable: boolean; findings: { code: string; level: string; message: string }[] };
const stopped = (i: unknown, beside: string) => {
  const inv = i as Inv;
  expect(inv.status).toBe("blocked"); expect(inv.payable).toBe(false);
  expect(inv.findings).toContainEqual(expect.objectContaining({ code: CODE, level: "block", message: `beside the test IBAN stands ${beside}: in a sandbox company a supplier has one account, its IBAN alone, so this invoice is blocked and is never paid` }));
};

describe("the engine refuses it as it is filed", () => {
  it("an uploaded invoice, as the parser reads it: a routing number or another bank's BIC beside the IBAN; not in an ordinary company", async () => {
    const e = await engine(), before = e.counts();
    const a = await e.upload(`${NL}\nABA routing number: 021000021`), b = await e.upload(NL.replaceAll("ZV-4471", "ZV-4472").replace("ABNANL2A", "INGBNL2A"));
    stopped(a, "the code of another bank"); stopped(b, "the BIC of another bank");
    // And no supplier comes of it, and no payment is proposed for it, alone or in a batch.
    for (const i of [a, b]) { expect(await e.host.addSupplier(i.id, ADDED)).toMatchObject({ ok: false, reason: expect.stringContaining("this supplier is not added") as string }); expect(await e.host.propose(i.id)).toMatchObject({ ok: false }); expect(await e.host.proposeBatch([i.id])).toMatchObject({ ok: false }); }
    // The supplier on file, at its own IBAN: the same.
    stopped(await e.upload(`${EN}\nABA routing number: 021000021`), "the code of another bank");
    expect(e.counts()).toEqual(before);
    const o = await engine(null, false);
    expect((await o.upload(`${NL}\nABA routing number: 021000021`)).findings.map((f) => f.code)).not.toContain(CODE);
  }, 60_000);

  it("a model's reading that names a second account number", async () => {
    const e = await engine({ account_number: "123456789" }), inv = await e.upload(`${NL}\nVoor dollars: 123456789`);
    stopped(inv, "another account number");
    expect(await e.host.addSupplier(inv.id, ADDED)).toMatchObject({ ok: false });
    // The IBAN's own number is no second account.
    const own = await (await engine({ account_number: "0417164300" })).upload(`${NL}\nRekening 0417164300`);
    expect(own.findings.map((f) => f.code)).not.toContain(CODE);
  }, 60_000);

  it("a correction: another bank's BIC typed beside it is stopped, and typed right again it is free", async () => {
    const e = await engine(), inv = await e.upload(NL);
    expect(inv.status).toBe("needs_vendor");
    const wrong = await e.host.correctInvoice({ person: "u_1", invoice_id: inv.id, fields: { bic: "INGBNL2A" } });
    if (!wrong.ok) throw new Error(wrong.reason);
    stopped(wrong.invoice, "the BIC of another bank");
    const right = await e.host.correctInvoice({ person: "u_1", invoice_id: inv.id, fields: { bic: "ABNANL2A" } });
    if (!right.ok) throw new Error(right.reason);
    expect(right.invoice.findings.map((f) => f.code)).not.toContain(CODE); expect(right.invoice.status).not.toBe("blocked");
  }, 60_000);

  it("a supplier asked for earlier with another account beside its IBAN: not filed for a signature, and nothing is looked up or adopted at the bank", async () => {
    const e = await engine(), inv = await e.upload(NL), before = e.counts();
    requestPayeeAdd(e.db, { vendor: "Zeeland Verpakkingen B.V.", source: inv.id, bank: { country: "NL", currency: "EUR", accountName: "Zeeland Verpakkingen B.V.", iban: NEW, swiftCode: "ABNANL2A", accountNumber: "123456789" } }, "human");
    const r = await e.host.addSupplier(inv.id, ADDED);
    expect(r).toMatchObject({ ok: false, reason: expect.stringMatching(/another account number.*this supplier is not added/) as string });
    expect(e.counts()).toEqual(before);
    expect(e.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event IN ('payee.adopted', 'payee.added')").get()).toEqual({ n: 0 });
  }, 60_000);

  it("has no other door for an account change: the engine files none by itself", () => {
    const src = readFileSync("src/engine/host.ts", "utf8");
    expect(src).not.toMatch(/requestPayeeChange|proposePayeeChange/);
    expect(src.match(/requestPayeeAdd\w*\(/g)).toEqual(["requestPayeeAddForInvoice(", "requestPayeeAddForInvoice("]);
    // The second is a sandbox company's test supplier (practiceSupplier), for a published test account alone; both begin at a person's press.
    expect(src.match(/filePracticePayee\(/g)).toHaveLength(1);
  });

  it("ordinary test invoices and the generator's suppliers go through as before", async () => {
    const e = await engine();
    expect((await e.upload(EN)).status).toBe("ready");
    const inv = await e.upload(NL), r = await e.host.addSupplier(inv.id, ADDED);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const seen = new Set<string>();
    for (const i of generateBatch({ seed: "one-account", pack: "mixed", n: 25, today: "2026-11-10" })) {
      if (seen.has(i.supplier.name) || seen.size >= 6) continue;
      seen.add(i.supplier.name);
      const up = await e.host.upload({ bytes: await sandboxPdf(i, "One Co"), filename: "g.pdf" });
      expect(up.invoice?.findings.map((f) => f.code) ?? [], i.key).not.toContain(CODE);
    }
    expect(seen.size).toBeGreaterThan(3);
  }, 90_000);
});

describe("the cloud's doors", () => {
  let c: TestCloud, S: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); S = await c.tenant("one-account", { pilot: true }); }, 120_000);
  afterAll(() => c.close());
  const typed = (no: string, bic?: string) => ({ supplier: { name: "Zeeland Verpakkingen B.V.", iban: NEW, ...(bic ? { bic } : {}), language: "nl" as const }, invoice_no: no, issue_date: "2026-11-02", due_date: "2026-12-02", lines: [{ description: "Dozen", quantity: 1, unit_price: "100.00" }] });

  it("the API's upload, an e-invoice and a mail", async () => {
    const post = async (filename: string, bytes: Uint8Array, mime?: string) => (await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename, base64: b64(bytes), ...(mime ? { mime } : {}) } })).json.invoice;
    const up = await post("a.pdf", await pdfOf(`${NL.replaceAll("ZV-4471", "ZV-5001")}\nABA routing number: 021000021`));
    stopped(up, "the code of another bank");
    const add = await c.env.engine!(S.id).addSupplier((up as Inv).id, ADDED);
    expect(add).toMatchObject({ ok: false });
    const xml = readFileSync("fixtures/peppol/handcrafted-bergtex-invoice.xml", "utf8");
    stopped(await post("e.xml", Buffer.from(xml.replace("COBADEFFXXX", "ABNANL2A")), "application/xml"), "the BIC of another bank");
    const eml = emlWith(await pdfOf(`${NL.replaceAll("ZV-4471", "ZV-5002")}\nABA routing number: 021000021`));
    const mailed = await c.env.engine!(S.id).upload({ bytes: eml, filename: "mail.eml", mime: "message/rfc822" });
    stopped(mailed.invoice, "the code of another bank");
  }, 90_000);

  it("the form, the company's own AI and a supplier's agent: a BIC of another bank is refused before anything is filed", async () => {
    const r = await c.req("POST", "/v1/sandbox/invoices", { key: S.session, body: typed("ZV-6001", "INGBNL2A") });
    expect(r.status).toBe(400);
    expect(r.json).toMatchObject({ code: CODE, error: expect.stringMatching(/the BIC of another bank.*nothing was filed/) as string });
    for (const via of ["manual", "ai", "a2a"] as const) expect(() => submittedInvoice(SubmitInvoice.parse(typed("ZV-6001", "INGBNL2A")), via)).toThrow(/one account, its IBAN alone/);
    for (const [no, bic] of [["ZV-6002", "ABNANL2A"], ["ZV-6003", undefined]] as const) {
      const ok = await c.req("POST", "/v1/sandbox/invoices", { key: S.session, body: typed(no, bic) });
      expect(ok.status, JSON.stringify(ok.json)).toBe(201);
      expect((ok.json.invoice as Inv).findings.map((f) => f.code)).not.toContain(CODE);
    }
  }, 60_000);

  it("a supplier list puts nobody on file, and a number beside the IBAN in it is not kept: that supplier's invoice is stopped all the same", async () => {
    const onFile = async () => ((await c.req("GET", "/v1/engine/payees", { key: S.session })).json.items as { name: string }[]).map((x) => x.name);
    const was = await onFile();
    const r = await c.req("POST", "/v1/suppliers/import", { key: S.session, headers: await stepUpHeaders(c, S.session, S.ownerPasskey), body: { csv: `name,iban,country,account_number\nZeeland Verpakkingen B.V.,${NEW},NL,123456789\n` } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const rows = await c.env.sql.all<Record<string, unknown>>("SELECT * FROM supplier_list WHERE tenant_id = ?", [S.id]);
    expect(rows).toHaveLength(1); expect(rows[0]).toMatchObject({ iban_last4: "4300" }); expect(JSON.stringify(rows)).not.toContain("123456789");
    expect(await onFile()).toEqual(was);
    const again = await c.req("POST", "/v1/engine/documents", { key: S.session, body: { filename: "l.pdf", base64: b64(await pdfOf(`${NL.replaceAll("ZV-4471", "ZV-7001")}\nABA routing number: 021000021`)) } });
    stopped(again.json.invoice, "the code of another bank");
  }, 60_000);
});

it("says so in both languages", () => {
  for (const l of ["en", "nl"] as const) expect((MESSAGES[l] as Record<string, string>)[`finding.${CODE}`]).toMatch(/IBAN/);
});
