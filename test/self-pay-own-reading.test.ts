// What a model alone says never pays a bill by itself (src/ap/ownReading.ts, src/engine/selfPay.ts): that it is an invoice, whose it
// is, its number, its days, its total, its currency and its account each have to stand in the reading of Purser's own rules too, or
// it waits for a person, who is told that. For each maker's model alike. A model's reading stays what is filed and shown.
// The models are played; no network.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { SELF_PAID_WORDS } from "../cloud/src/selfPayView.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { notByCode, readByCodeToo } from "../src/ap/ownReading.js";
import type { Asker } from "../src/ap/read.js";
import { parseApFallback, type ApReading } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { azureAsker } from "../src/azure/readers.js";
import type { DB } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { BOTH, said, settingsOf, tokens } from "./fakes/azure.js";
import { pdfOf } from "./fakes/pdf.js";
import { billText, selfPayCloud, selfPayWorld, SUPPLIER, type SelfPayCloud } from "./support/selfPayWorld.js";

type Says = (text: string) => Partial<ApReading> & { kind?: string };
const documentIn = (s: string) => /<document>\n([\s\S]*?)\n<\/document>/.exec(s)?.[1] ?? "";
/** What either model answers: an invoice, read as the rules read it but for what `says` puts in its place. */
const answer = (says: Says, asked: string, form: string) => { const t = documentIn(asked), { kind, ...more } = says(t); return /"kind"/.test(form) ? { kind: kind ?? "invoice" } : /"note"/.test(form) ? { note: "Look." } : { ...parseApFallback(t), ...more }; };
const azure = (says: Says) => (db: DB): Asker => azureAsker(db, settingsOf(), { openai: tokens(), documents: tokens() }, { budget: actionBudget(1e9), evaluated: BOTH, sleep: async () => undefined,
  fetcher: (async (_u: string, i: RequestInit) => { const b = JSON.parse(String(i.body)) as { model: string; input: { content: { text: string }[] }[]; text: object }; return said(answer(says, b.input[0]!.content[0]!.text, JSON.stringify(b.text)), { model: b.model }); }) as unknown as typeof fetch });
const claude = (says: Says) => (db: DB): Asker => new ClaudeReader(db, { beta: { messages: { parse: async (q: { model: string; messages: unknown; output_format?: unknown; output_config?: unknown }) => {
  const asked = (q.messages as { content: string | { text?: string }[] }[])[0]!.content, text = typeof asked === "string" ? asked : asked.map((c) => c.text ?? "").join("\n");
  return { model: q.model, stop_reason: "end_turn", content: [], usage: { input_tokens: 10, output_tokens: 10 }, parsed_output: answer(says, text, /Say what this business document is/.test(text) ? '"kind"' : /You advise the person/.test(text) ? '"note"' : "") };
} } } } as unknown as Anthropic);

let c: SelfPayCloud;
afterEach(() => c.close());
const now = new Date(), day = (d: number) => new Date(now.getTime() + d * 86_400_000).toISOString().slice(0, 10), IBAN = SUPPLIER.iban.replace(/(.{4})/g, "$1 ").trim();
/** Never calls itself an invoice: a number, a date and an amount. */
const NO_NAME = [SUPPLIER.name, "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", "No. K-5", `Date: ${day(0)}`, `Due date: ${day(14)}`, "Subtotal EUR 200.00", "VAT 21% EUR 42.00", "Total due EUR 242.00", `IBAN: ${IBAN}`, `BIC: ${SUPPLIER.bic}`, "Payment reference: K-5"].join("\n");
/** From another company, which says for whom it writes, with that one's account. */
const BEHALF = billText({ no: "OT-7", total: "217.80", vendor: "Other Trading B.V." }, now).replace("Textilweg 4, 72760 Reutlingen", `On behalf of ${SUPPLIER.name}`);

for (const [maker, of] of [["Azure", azure], ["Claude", claude]] as const) describe(`read by ${maker}'s model`, { timeout: 120_000 }, () => {
  const filed = async (text: string, no: string, says: Says) => {
    c = selfPayCloud({ reader: of((t) => (t.includes(no) ? says(t) : {})) });
    const w = await selfPayWorld(c, "own-words"), was = w.payouts();
    await w.mail({ bills: [], files: [{ name: `${no}.pdf`, type: "application/pdf", bytes: await pdfOf(text) }], subject: no });
    return { w, was, inv: await w.invoice(no), row: await w.row(no) };
  };
  const BERGTEX: Says = () => ({ vendor: SUPPLIER.name });

  it("a paper that never calls itself an invoice, which the model calls one: not paid by itself", async () => {
    const { w, was, inv, row } = await filed(NO_NAME, "K-5", (t) => ({ ...parseApFallback(t), invoice_no: "K-5", vendor: SUPPLIER.name, kind: "invoice" }));
    expect([inv.status, w.payouts(), row?.why]).toEqual(["ready", was, "own_reading"]);
  });

  it("another company's bill on behalf of a known supplier, which the model reads as that supplier's: not paid by itself, and the page says why", async () => {
    const { w, was, inv, row } = await filed(BEHALF, "OT-7", BERGTEX);
    expect([inv.status, inv.vendor, w.payouts(), row?.why]).toEqual(["ready", SUPPLIER.name, was, "own_reading"]);
  });

  it("the same supplier's plain next bill is paid by itself, read by that model", async () => {
    const { w, was, inv } = await filed(billText({ no: "G-1", total: "181.50" }, now), "G-1", () => ({}));
    expect([inv.status, w.payouts()], JSON.stringify(inv.findings)).toEqual(["paid", was + 1]);
  });
});

describe("paid alone within a limit, and who may say that a person pressed Pay", { timeout: 120_000 }, () => {
  it("a call to the engine without that word waits for the CFO, where a person's own press pays; a plain bill needs no such word", async () => {
    c = selfPayCloud({ reader: claude((t) => (/No\. K-5|On behalf of/.test(t) ? { ...parseApFallback(t), vendor: SUPPLIER.name, ...(/K-5/.test(t) ? { invoice_no: "K-5" } : {}) } : {})) });
    const w = await selfPayWorld(c, "who-pressed", { rule: null }), file = async (no: string, text: string) => { await w.mail({ bills: [], files: [{ name: `${no}.pdf`, type: "application/pdf", bytes: await pdfOf(text) }], subject: no }); return w.invoice(no); };
    const was = w.payouts(), k5 = await file("K-5", NO_NAME), asked = await w.engine().propose(k5.id);
    expect(asked).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: expect.stringContaining("own rules") as string } });
    expect(w.payouts()).toBe(was);
    const g = await file("G-2", billText({ no: "G-2", total: "181.50" }, now));
    expect(await w.engine().propose(g.id)).toMatchObject({ ok: true, alone: { limit: expect.any(String) as string } });
    const o = await file("OT-7", BEHALF), pressed = await c.req("POST", `/v1/engine/invoices/${o.id}/pay`, { key: w.t.session, body: { pressed: true } });
    expect([pressed.status, pressed.json.alone_declined, !!pressed.json.alone]).toEqual([200, undefined, true]);
    expect(w.payouts()).toBe(was + 2);
  });

  it("the route: somebody signed in who sends no word, as an older page does, waits; a key that sends it waits as it always did; only true is a word", async () => {
    c = selfPayCloud({ reader: claude((t) => (/On behalf of/.test(t) ? { ...parseApFallback(t), vendor: SUPPLIER.name } : {})) });
    const w = await selfPayWorld(c, "route-word", { rule: null }), file = async (no: string, total: string) => { await w.mail({ bills: [], files: [{ name: `${no}.pdf`, type: "application/pdf", bytes: await pdfOf(BEHALF.replaceAll("OT-7", no).replace("217.80", total).replace("180.00", (Number(total) / 1.21).toFixed(2)).replace("37.80", (Number(total) - Number((Number(total) / 1.21).toFixed(2))).toFixed(2))) }], subject: no }); return w.invoice(no); };
    const was = w.payouts(), ask = async (id: string, key: string, body?: object) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key, ...(body ? { body } : {}) });
    const one = await file("OT-1", "217.80");
    for (const pressed of [false, "true", 1]) expect((await ask(one.id, w.t.session, { pressed })).status).toBe(400);
    const r1 = await ask(one.id, w.t.session);
    expect([r1.status, (r1.json.proposal as { status: string }).status, (r1.json.alone_declined as { why: string }).why]).toEqual([200, "PENDING_APPROVAL", expect.stringContaining("own rules") as string]);
    const two = await file("OT-2", "302.50"), r2 = await ask(two.id, w.t.session, {});
    expect([r2.status, !!r2.json.alone]).toEqual([200, false]);
    const three = await file("OT-3", "423.50"), r3 = await ask(three.id, w.t.key, { pressed: true });
    expect([r3.status, (r3.json.proposal as { status: string }).status, !!r3.json.alone]).toEqual([200, "PENDING_APPROVAL", false]);
    expect(w.payouts()).toBe(was);
  });

  it("the word is given by a person's press in the console and on the runner's page, and by nobody else; nobody says it of somebody else's call", () => {
    c = selfPayCloud();
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((f) => (f.name === "node_modules" || f.name === "dist" ? [] : f.isDirectory() ? files(`${dir}/${f.name}`) : /\.(?:ts|mjs|js)$/.test(f.name) ? [`${dir}/${f.name}`] : []));
    const all = ["src", "cloud/src", "cloud/node-host", "cloud/scripts", "worker/src", "scripts"].flatMap(files).map((p) => [p, readFileSync(p, "utf8").replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "")] as const);
    const lines = (re: RegExp) => all.flatMap(([p, s]) => s.split("\n").filter((l) => re.test(l) && !/summary: "/.test(l)).map(() => p)).sort();
    // To the engine: the route that a signed-in person's Pay goes to. To the payables: the engine, for that call alone, and the runner's page.
    expect(lines(/\.propose\(.*"pressed"/)).toEqual(["cloud/src/engine/routes.ts"]);
    expect(lines(/pressed: true/)).toEqual(["src/engine/host.ts", "src/servers/payables.ts"]);
    // The word itself, in every file that has to do with an engine's propose: handed on, and given nowhere else.
    const near = new Set(all.filter(([, s]) => /\bpropose\b/.test(s)).map(([p]) => p));
    expect(lines(/["'`]pressed["'`]/).filter((p) => near.has(p))).toEqual(["cloud/src/engine/api.ts", "cloud/src/engine/hostWorker.ts", "cloud/src/engine/node.ts", "cloud/src/engine/routes.ts", "src/engine/awxActions.ts", "src/engine/host.ts", "src/engine/host.ts"]);
  });
});

describe("field by field", () => {
  const text = billText({ no: "F-1" }, now), own = parseApFallback(text);
  it("nothing of it may come from a model alone, and nothing a model left out either", () => {
    c = selfPayCloud();
    expect(notByCode(own, "invoice", text)).toEqual([]);
    // The name as people write it is the same name.
    expect(notByCode({ ...own, vendor: own.vendor.toUpperCase() }, "invoice", text)).toEqual([]);
    for (const [k, v] of Object.entries({ vendor: "Somebody Else GmbH", invoice_no: "F-2", issue_date: day(-40), due_date: day(40), currency: "USD", subtotal: "1.00", tax: "0.10", total: "12.10", vat_id: "DE999999999", bic: "ABNANL2A", bank_country: "NL", reference: "F-3", routing_type: "aba", iban: "NL91ABNA0417164300", account_number: "12345678", routing_value: "123456" })) for (const x of [v, ""]) {
      if ((own[k as keyof ApReading] ?? "") === x) continue;
      expect([k, x, notByCode({ ...own, [k]: x }, "invoice", text)]).toEqual([k, x, [k]]);
    }
    expect(notByCode(own, "credit_note", text)).toEqual(["kind"]);
    expect(notByCode(parseApFallback(NO_NAME), "invoice", NO_NAME)).toContain("kind");
    // What the page does not say in so many words, a model may file, and a person looks.
    const terms = text.replace(/Due date: .*/, "Payable within 14 days");
    if (!parseApFallback(terms).due_date) expect(notByCode({ ...parseApFallback(terms), due_date: day(14) }, "invoice", terms)).toEqual(["due_date"]);
  });
  it("what was kept speaks for that reading alone: one field of it changed since, its account or its net amount too, or one kept by an older version, is a no", async () => {
    c = selfPayCloud();
    const w = await selfPayWorld(c, "kept-words"), i = await w.invoice("BTX-1"), row = apInvoice(w.db(), i.id)!, yes = (r: typeof row) => readByCodeToo(w.db(), row.doc_sha256, r);
    expect(yes(row)).toBe(true);
    for (const k of Object.keys(row.reading) as (keyof ApReading)[]) expect([k, yes({ ...row, reading: { ...row.reading, [k]: `${row.reading[k]}1` } })]).toEqual([k, k === "gl_account"]);
    for (const k of ["doc_kind", "vendor", "invoice_no", "issue_date", "due_date", "currency", "total", "read_by"] as const) expect([k, yes({ ...row, [k]: `${row[k]}1` })]).toEqual([k, false]);
    const { doc_kind, vendor, invoice_no, issue_date, due_date, currency, total, read_by } = row, older = createHash("sha256").update(JSON.stringify(["purser/own-reading/v1", doc_kind, vendor, invoice_no, issue_date, due_date, currency, total, read_by])).digest("hex");
    for (const v of [older, "no", null]) { w.db().prepare("UPDATE ap_documents SET meta_json = json_set(meta_json, '$.own_reading', ?) WHERE sha256 = ?").run(v, row.doc_sha256); expect([v, yes(row)]).toEqual([v, false]); }
  });
  it("its reason stands in both languages", () => {
    c = selfPayCloud();
    expect([SELF_PAID_WORDS.en.own_reading, SELF_PAID_WORDS.nl.own_reading]).toEqual([expect.stringMatching(/Purser's own rules/), expect.stringMatching(/eigen regels van Purser/)]);
  });
});
