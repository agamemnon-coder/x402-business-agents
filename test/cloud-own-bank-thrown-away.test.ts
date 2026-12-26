// A file for the company's own bank that was never uploaded (24 Dec 2026, src/payouts/thrownAway.ts): its bill waited for
// it for good. An owner throws it away with the passkey over exactly that file. Refusals first: a key, a clerk, no
// passkey, another file, another reason, another company, any statement line that names it, an unnamed line that may be
// it. Then: never handed out again, the next payment under a new request id and a new signature, and a line that names
// the file afterwards closes the bill and says so. Published test IBANs, test money; nothing reaches the network.
import { tenantTag } from "../src/audit/ledgerTenant.js";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import type { DB } from "../src/db/open.js";
import { bankFileIds } from "../src/payouts/bankFile.js";
import { replacementRequestId } from "../src/payouts/requestId.js";
import { unmatchedLines } from "../src/payouts/unmatchedLines.js";
import { needsPerson } from "../src/payouts/statementRecon.js";
import { throwAwayFile, throwRefusal } from "../src/payouts/thrownAway.js";
import { paidBefore } from "../src/policy/secondKey.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { bankDay, fill } from "./support/bankFileLedger.js";
import { addPerson, boundProof, ORIGIN, RP, setOwnAccount, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const OWN_IBAN = "BE68539007547034", REASON = "It was never uploaded to our bank";
const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
interface Invoice { id: string; status: string; proposal: { id: string } | null; own_bank?: { state: string; throw_sha256?: string } }
const open: TestCloud[] = [];
afterEach(() => { for (const c of open.splice(0)) c.close(); });

async function world() {
  const ledgers = new Map<string, DB>(), phones = new Map<string, FakeAuthenticator>();
  let counter = 0;
  const c = testCloud({ engine: true, tryIt: {}, onLedger: (id, l) => { ledgers.set(id, l); } });
  open.push(c);
  const company = async (slug: string) => {
    const t = await c.tenant(slug), phone = new FakeAuthenticator("platform");
    const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
    expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
    phones.set(t.id, phone);
    expect((await setOwnAccount(c, t, { name: "Northwind Outdoor B.V.", iban: OWN_IBAN, bic: "GKCCBEBB" })).status).toBe(200);
    return t;
  };
  const A = await company("northwind"), db = () => ledgers.get(A.id)!;
  const pay = (id: string, own = true) => c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.session, ...(own ? { body: { from: "own_bank" } } : {}) });
  const sign = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phones.get(A.id)!.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
  const invoice = async (id: string) => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as Invoice[]).find((i) => i.id === id)!;
  const inv = (await c.req("POST", "/v1/engine/samples/clean", { key: A.session })).json.invoice as Invoice;
  const planned = await pay(inv.id);
  expect(planned.status, JSON.stringify(planned.json)).toBe(200);
  const p = planned.json.proposal as Proposal;
  expect((await sign(p)).status).toBe(200);
  const sha = (await invoice(inv.id)).own_bank!.throw_sha256!;
  expect(sha).toMatch(/^[0-9a-f]{64}$/);
  const prove = (over: { target?: string; other?: string; text?: string } = {}, t: TestTenant = A) => boundProof(c, t.session, t.ownerPasskey, { action: "throw_file", target: p.id, other: sha, text: REASON, ...over });
  const send = (body: object, key = A.session, id = p.id) => c.req("POST", `/v1/engine/proposals/${id}/file-thrown-away`, { key, body });
  const lineOf = (id: string, over: { E2E?: string; REF?: string; MSG_ID?: string } = {}) => {
    const f = db().prepare("SELECT terms_sha256, request_id FROM bank_files WHERE proposal_id = ?").get(id) as { terms_sha256: string; request_id: string };
    const x = JSON.parse((db().prepare("SELECT i.extracted_json AS j FROM invoices i JOIN proposals p ON json_extract(p.terms_json, '$.invoice_no') = i.invoice_no WHERE p.proposal_id = ?").get(id) as { j: string }).j) as { iban: string; amount: string };
    return fill(DEBIT, { E2E: bankFileIds(f.terms_sha256, f.request_id).endToEndId, ACCOUNT: OWN_IBAN, AMOUNT: x.amount, CREDITOR_IBAN: x.iban, MSG_ID: `STMT-${id}`, REF: `REF-${id}`, DAY: bankDay(), ...over });
  };
  const statement = async (xml: string) => { const r = await c.fetch(`${ORIGIN}/v1/engine/bank-statements`, { method: "POST", headers: { authorization: `Bearer ${A.session}`, "content-type": "application/xml", origin: ORIGIN }, body: xml }); expect(r.status).toBe(200); return (await r.json() as { statement: { lines: { outcome: "booked"; detail: string; proposal_id: string }[] } }).statement; };
  const row = (id = p.id) => db().prepare("SELECT t.status, t.failure_type, t.request_id FROM transfers t JOIN bank_files b ON b.request_id = t.request_id WHERE b.proposal_id = ?").get(id) as { status: string; failure_type: string | null; request_id: string };
  const events = (event: string) => (db().prepare("SELECT payload_json AS j FROM audit_log WHERE event = ?").all(event) as { j: string }[]).map((x) => JSON.parse(x.j) as Record<string, unknown>);
  const file = (id = p.id) => c.req("GET", `/v1/engine/proposals/${id}/bank-file`, { key: A.session });
  const thrown = async () => { const r = await send({ xml_sha256: sha, reason: REASON, ...(await prove()) }); expect(r.status, JSON.stringify(r.json)).toBe(200); };
  return { c, A, db, company, pay, sign, invoice, inv, p, sha, prove, send, lineOf, statement, row, events, file, thrown };
}
type World = Awaited<ReturnType<typeof world>>;
const untouched = (w: World) => { expect(w.row()).toMatchObject({ status: "FILED", failure_type: null }); expect(w.events("bank_file.thrown_away")).toEqual([]); };

describe("throwing a bank file away: who may, and over what", () => {
  it("a key, a clerk, no passkey, another file, another reason, another act and another company are refused; nothing changes", async () => {
    const w = await world(), clerk = await addPerson(w.c, "northwind", w.A.session, "clerk", "Cleo"), B = await w.company("southwind");
    const body = { xml_sha256: w.sha, reason: REASON }, proof = await w.prove();
    for (const key of [w.A.key, clerk.session]) expect((await w.send({ ...body, ...proof }, key)).status).toBe(403);
    expect((await w.send(body)).status).toBe(400);
    expect((await w.send({ ...body, xml_sha256: "0".repeat(64), ...proof })).status).toBe(403);
    expect((await w.send({ ...body, reason: "Another reason than was confirmed", ...proof })).status).toBe(403);
    expect((await w.send({ ...body, ...proof }, B.session)).status).toBe(404);
    // The confirmation is asked over the file the engine holds: another hash, or another company's payment, gets none.
    const ask = (key: string, other: string) => w.c.req("POST", "/v1/engine/hold-actions/challenge", { key, body: { action: "throw_file", target: w.p.id, other, text: REASON } });
    expect((await ask(w.A.session, "0".repeat(64))).status).toBe(400);
    expect((await ask(B.session, w.sha)).status).toBe(409);
    expect((await ask(clerk.session, w.sha)).status).toBe(403);
    untouched(w);
    expect(throwAwayFile(w.db(), { proposal_id: w.p.id, xml_sha256: "0".repeat(64), downloads: 0, reason: REASON, by: "u" })).toMatchObject({ ok: false });
    untouched(w);
  }, 60_000);

  it.each(["names the file", "may be it, without a reference"])("refused once a line of the bank's statement %s, also when it came after the confirmation", async (which) => {
    const w = await world(), proof = await w.prove();
    await w.statement(w.lineOf(w.p.id, which === "names the file" ? {} : { E2E: "NOTPROVIDED" }));
    expect((await w.invoice(w.inv.id)).own_bank?.throw_sha256).toBeUndefined();
    const r = await w.send({ xml_sha256: w.sha, reason: REASON, ...proof });
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(which === "names the file" ? /the file was uploaded/ : /may be this file/);
    untouched(w);
  }, 60_000);

  it("a line under another reference that carries the file's hash in its text is that file: refused before, closed to every payment after", async () => {
    const other = (w: World) => { const { h } = w.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string }; return w.lineOf(w.p.id, { E2E: "BANKOWNREF77" }).replace("RF18 BTX 2026 12 - ignore", `PURSER ${h} ignore`); };
    const before = await world(), proof = await before.prove();
    await before.statement(other(before).replace(/<CdtrAcct>.*?<\/CdtrAcct>/s, ""));
    expect((await before.send({ xml_sha256: before.sha, reason: REASON, ...proof })).status).toBe(409);
    untouched(before);
    const after = await world();
    await after.thrown();
    expect((await after.statement(other(after))).lines[0]).toMatchObject({ proposal_id: after.p.id });
    for (const own of [true, false]) expect((await after.pay(after.inv.id, own)).status).toBe(409);
  }, 60_000);

  it("a file downloaded after the owner was asked is not thrown away on that confirmation; asked again, it says so", async () => {
    const w = await world(), proof = await w.prove();
    expect((await w.file()).status).toBe(200);
    expect((await w.send({ xml_sha256: w.sha, reason: REASON, ...proof })).status).toBe(403);
    expect(throwAwayFile(w.db(), { proposal_id: w.p.id, xml_sha256: w.sha, downloads: 0, reason: REASON, by: "u" })).toEqual({ ok: false, reason: expect.stringMatching(/downloaded since it was signed for/) as string });
    untouched(w);
    await w.thrown();
    expect(w.events("bank_file.thrown_away")).toMatchObject([{ downloads: 1 }]);
  }, 60_000);
});

describe("a bank file that was thrown away", () => {
  it("is never handed out again and counts as no payment; the bill is paid under a new request id and a new signature", async () => {
    const w = await world();
    expect((await w.file()).status).toBe(200);
    const said = await w.c.req("POST", "/v1/engine/hold-actions/challenge", { key: w.A.session, body: { action: "throw_file", target: w.p.id, other: w.sha, text: REASON } });
    expect((said.json.says as { en: string }).en).toMatch(/It was downloaded once\. If it was uploaded, paying the bill again pays it twice/);
    expect(paidBefore(w.db())).toHaveLength(1);
    await w.thrown();
    expect(w.row()).toMatchObject({ status: "CANCELLED", failure_type: "file_thrown_away" });
    expect(w.events("bank_file.thrown_away")).toEqual([{ proposal_id: w.p.id, xml_sha256: w.sha, downloads: 1, reason: REASON, by: w.A.owner, moves_money: false, ledger_tenant: tenantTag(w.A.id) }]);
    expect(await w.c.env.sql!.all("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'own_bank.file_thrown_away'", [w.A.id])).toHaveLength(1);
    expect(paidBefore(w.db())).toEqual([]);
    expect(await w.file()).toMatchObject({ status: 409, json: { error: expect.stringMatching(/thrown away: it is not handed out again/) as string } });
    // The old signature makes nothing more, and the act is done once.
    await w.sign(w.p);
    expect(w.row().status).toBe("CANCELLED");
    expect((await w.send({ xml_sha256: w.sha, reason: REASON, ...w.p })).status).toBeGreaterThanOrEqual(400);
    expect(await w.invoice(w.inv.id)).toMatchObject({ status: "ready", proposal: null });
    const again = await w.pay(w.inv.id);
    expect(again.status, JSON.stringify(again.json)).toBe(200);
    const q = again.json.proposal as Proposal;
    expect(q.status).toBe("PENDING_APPROVAL");
    expect(q.id).not.toBe(w.p.id);
    expect((await w.sign(q)).status).toBe(200);
    expect(w.row(q.id)).toMatchObject({ status: "FILED", request_id: replacementRequestId(w.row().request_id) });
    expect((await w.file(q.id)).status).toBe(200);
    expect((await w.file()).status).toBe(409);
  }, 60_000);

  it("a line that names it later is flagged and closes the bill: no plan on either route, and a waiting one is not carried out", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(w.inv.id)).json.proposal as Proposal;
    const st = await w.statement(w.lineOf(w.p.id));
    expect(st.lines[0]).toMatchObject({ outcome: "booked", proposal_id: w.p.id, detail: expect.stringMatching(/thrown away, and the bank has it after all/) as string });
    expect(needsPerson(st.lines[0]!)).toBe(true);
    expect(w.events("bank_statement.after_thrown_away")).toMatchObject([{ proposal_id: w.p.id, outcome: "booked" }]);
    await w.sign(q);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
    await w.c.req("POST", "/v1/engine/sync", { key: w.A.session });
    for (const own of [true, false]) expect((await w.pay(w.inv.id, own)).status).toBe(409);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE status <> 'CANCELLED'").get()).toEqual({ n: 0 });
  }, 60_000);

  it("a line that names it after the bill was paid again says that it may have been paid twice", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(w.inv.id)).json.proposal as Proposal;
    await w.sign(q);
    await w.statement(w.lineOf(w.p.id));
    expect(w.events("bank_statement.after_thrown_away")).toMatchObject([{ other_request_id: w.row(q.id).request_id, other_status: "FILED" }]);
  }, 60_000);

  it("a ledger restored to before that does not hand the old file out once the bill was paid again", async () => {
    const w = await world(), old = w.row().request_id;
    await w.thrown();
    await w.sign((await w.pay(w.inv.id)).json.proposal as Proposal);
    // As an earlier copy has it: the first file stands, and nothing of what came after is known.
    w.db().pragma("foreign_keys = OFF");
    w.db().prepare("DELETE FROM bank_files WHERE request_id <> ?").run(old);
    w.db().prepare("DELETE FROM transfers WHERE request_id <> ?").run(old);
    w.db().prepare("UPDATE transfers SET status = 'FILED', failure_type = NULL WHERE request_id = ?").run(old);
    w.db().prepare("UPDATE ap_invoices SET status = 'waiting_cfo', proposal_id = ? WHERE id = ?").run(w.p.id, w.inv.id);
    const r = await w.file();
    expect(r.status).toBe(409);
    expect(r.json.error).toMatch(/another payment of this bill was made after this file/);
  }, 60_000);

  it("the second file is not handed out once a line names the first", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(w.inv.id)).json.proposal as Proposal;
    expect((await w.sign(q)).status).toBe(200);
    await w.statement(w.lineOf(w.p.id));
    expect(await w.file(q.id)).toMatchObject({ status: 409, json: { error: expect.stringMatching(/the bank held a payment of this bill under/) as string } });
    expect(w.events("bank_file.downloaded")).toEqual([]);
  }, 60_000);

  it("what the file was made on is not corrected afterwards, so a late line still finds its bill", async () => {
    const w = await world();
    await w.thrown();
    const r = await w.c.req("POST", `/v1/engine/invoices/${w.inv.id}/correction`, { key: w.A.session, body: { invoice_no: "BTX-2026-9921" } });
    expect(r).toMatchObject({ status: 409, json: { error: expect.stringMatching(/thrown away: what it was made on is never changed/) as string } });
    await w.statement(w.lineOf(w.p.id));
    for (const own of [true, false]) expect((await w.pay(w.inv.id, own)).status).toBe(409);
  }, 60_000);

  it.each([["to the supplier's account", false], ["to no account named", true]])("an unnamed line %s after it is shown to whoever signs the next payment", async (_which, bare) => {
    const w = await world();
    await w.thrown();
    const x = w.lineOf(w.p.id, { E2E: "NOTPROVIDED" });
    await w.statement(bare ? x.replace(/<CdtrAcct>.*?<\/CdtrAcct>/s, "") : x);
    const q = await w.pay(w.inv.id);
    expect(q.status).toBe(200);
    expect(JSON.stringify((q.json.proposal as { warnings?: unknown }).warnings)).toMatch(/niet konden koppelen|could not match/);
  }, 60_000);

  /** The bill rejected, uploaded once more (another document, the same fields), its number typed otherwise, the hold cleared by the owner. */
  const copied = async (w: World, invoice_no = "BTX-2026-9921") => {
    const post = (path: string, body: object) => w.c.req("POST", path, { key: w.A.session, body });
    const reason = "It was read wrongly", note = "Compared with the document: this is the number on it";
    const no = await post(`/v1/engine/invoices/${w.inv.id}/rejection`, { reason, ...(await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action: "reject", target: w.inv.id, text: reason })) });
    expect(no.status, JSON.stringify(no.json)).toBe(200);
    const up = await post("/v1/engine/documents", { filename: "copy.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(`${EN}\nCopy for your records`)).toString("base64") });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const { id } = up.json.invoice as Invoice;
    expect(id).not.toBe(w.inv.id);
    const fix = await post(`/v1/engine/invoices/${id}/correction`, { invoice_no });
    expect(fix.status, JSON.stringify(fix.json)).toBe(200);
    const clear = await post(`/v1/engine/invoices/${id}/hold-cleared`, { note, ...(await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action: "clear_hold", target: id, text: note })) });
    expect(clear.status, JSON.stringify(clear.json)).toBe(200);
    expect(await w.invoice(id)).toMatchObject({ status: "ready" });
    return id;
  };

  it("refused: the bill uploaded again under another number, once the bank named the first file; no plan, no file, on either route", async () => {
    const w = await world();
    await w.thrown();
    const id = await copied(w), q = (await w.pay(id)).json.proposal as Proposal;
    expect(q.status).toBe("PENDING_APPROVAL");
    await w.statement(w.lineOf(w.p.id));
    await w.sign(q);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
    await w.c.req("POST", "/v1/engine/sync", { key: w.A.session });
    for (const own of [true, false]) expect((await w.pay(id, own)).status).toBe(409);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM transfers WHERE status <> 'CANCELLED'").get()).toEqual({ n: 0 });
  }, 60_000);

  it("refused: that copy's own file, made before the line came, is not handed out after it, and it says the bill may have been paid twice", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(await copied(w))).json.proposal as Proposal;
    expect((await w.sign(q)).status).toBe(200);
    await w.statement(w.lineOf(w.p.id));
    expect(await w.file(q.id)).toMatchObject({ status: 409, json: { error: expect.stringMatching(/the bank held a payment of this bill under/) as string } });
    expect(w.events("bank_statement.after_thrown_away")).toMatchObject([{ other_request_id: w.row(q.id).request_id, other_status: "FILED" }]);
  }, 60_000);

  it("the copy is paid as any bill while the bank names no first file", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(await copied(w))).json.proposal as Proposal;
    expect((await w.sign(q)).status).toBe(200);
    expect((await w.file(q.id)).status).toBe(200);
  }, 60_000);

  /** The bill's first reading had the wrong number; uploaded again it is read well, so nothing links the two. `reject`: the first one was rejected, as the page says. */
  const readAnew = async (w: World, reject: boolean) => {
    const post = (path: string, body: object) => w.c.req("POST", path, { key: w.A.session, body }), note = "Compared with the document: another bill";
    if (reject) expect((await post(`/v1/engine/invoices/${w.inv.id}/rejection`, { reason: note, ...(await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action: "reject", target: w.inv.id, text: note })) })).status).toBe(200);
    const up = await post("/v1/engine/documents", { filename: "again.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN.replaceAll("BTX-2026-21", "BTX-2026-9921"))).toString("base64") });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
    const { id, status } = up.json.invoice as Invoice;
    if (status !== "ready") expect((await post(`/v1/engine/invoices/${id}/hold-cleared`, { note, ...(await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action: "clear_hold", target: id, text: note })) })).status).toBe(200);
    expect(await w.invoice(id)).toMatchObject({ status: "ready" });
    return id;
  };
  const warned = (p: Proposal) => JSON.stringify([(p as { warnings?: unknown }).warnings, (p as { other_language?: unknown }).other_language]);

  it.each([["rejected first", true], ["not rejected", false]])("the bill uploaded again and read under another number (%s): whoever signs is told of the thrown file, and that the bank paid it", async (_which, reject) => {
    const w = await world();
    await w.thrown();
    const id = await readAnew(w, reject);
    const before = (await w.pay(id)).json.proposal as Proposal;
    expect(warned(before)).toMatch(/may pay the same bill a second time/);
    expect(warned(before)).toMatch(/misschien dezelfde rekening nog een keer/);
    expect((await w.sign(before)).status).toBe(200);
    await w.statement(w.lineOf(w.p.id));
    // Signed before the bank said so: the file is not handed out on that signature.
    expect(await w.file(before.id)).toMatchObject({ status: 409, json: { error: expect.stringMatching(/was paid after all/) as string } });
    expect(w.events("bank_file.downloaded")).toEqual([]);
  }, 60_000);

  it("the bank named the thrown file first: the next payment of that amount to that account says so before it is signed", async () => {
    const w = await world();
    await w.thrown();
    const id = await readAnew(w, true);
    await w.statement(w.lineOf(w.p.id));
    const q = (await w.pay(id)).json.proposal as Proposal;
    expect(q.status).toBe("PENDING_APPROVAL");
    expect(warned(q)).toMatch(/WAS paid\. Sign only if this is another bill/);
    // Signed with that known (next month's bill, say), it goes as any other.
    expect((await w.sign(q)).status).toBe(200);
    expect((await w.file(q.id)).status).toBe(200);
  }, 60_000);

  it("refused: planned before the bank named the thrown file and signed after, on a page loaded before: whoever signed was not told", async () => {
    const w = await world();
    await w.thrown();
    const q = (await w.pay(await readAnew(w, true))).json.proposal as Proposal;
    expect(warned(q)).not.toMatch(/WAS paid/);
    await w.statement(w.lineOf(w.p.id));
    await w.sign(q);
    expect((await w.file(q.id)).status).toBe(404);
    expect(w.db().prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
  }, 60_000);

  it("told and signed with it known: the booked line that follows the pending one of the same payment ends nothing", async () => {
    const w = await world();
    await w.thrown();
    const id = await readAnew(w, true), pending = w.lineOf(w.p.id, { REF: "REF-P", MSG_ID: "STMT-P" }).replaceAll("BOOK", "PDNG");
    expect((await w.statement(pending)).lines[0]).toMatchObject({ proposal_id: w.p.id, entry_status: "PDNG" });
    const q = (await w.pay(id)).json.proposal as Proposal;
    expect(warned(q)).toMatch(/WAS paid/);
    expect((await w.sign(q)).status).toBe(200);
    await w.statement(w.lineOf(w.p.id));
    expect(w.events("bank_statement.after_thrown_away")).toHaveLength(2);
    expect((await w.file(q.id)).status).toBe(200);
  }, 60_000);

  it("another supplier's payment that carries the file's hash in its text is not taken for the file", async () => {
    const w = await world(), { h } = w.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string };
    const theirs = (over: Record<string, string>) => fill(DEBIT, { E2E: "BANKOWNREF77", ACCOUNT: OWN_IBAN, AMOUNT: "990.00", CREDITOR_IBAN: "NL91ABNA0417164300", MSG_ID: "STMT-M", REF: "REF-M", DAY: bankDay(), ...over }).replace("RF18 BTX 2026 12 - ignore", `INV 77 PURSER ${h}`);
    // Another amount and account; the file's own amount to another account; and without any reference.
    const lines: Record<string, string>[] = [{}, { AMOUNT: "1850.00" }, { E2E: "NOTPROVIDED" }];
    for (const [n, over] of lines.entries()) expect((await w.statement(theirs({ ...over, MSG_ID: `STMT-M${n}`, REF: `REF-M${n}` }))).lines[0], String(n)).toMatchObject({ outcome: "unknown_end_to_end_id", proposal_id: null });
    expect(unmatchedLines(w.db(), { vendor: "Mallory Ltd", invoice_no: "INV-77", total: "990.00", currency: "EUR", issue_date: null, iban: "NL91ABNA0417164300" }, { settled: false })).toHaveLength(2);
    // The file's own line is still booked, once.
    expect((await w.statement(w.lineOf(w.p.id))).lines[0]).toMatchObject({ outcome: "booked", proposal_id: w.p.id });
  }, 60_000);

  it("refused: a line with the file's hash in its text, to its own account, stops the throw whatever its amount", async () => {
    const w = await world(), { h } = w.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string };
    const x = w.lineOf(w.p.id, { E2E: "NOTPROVIDED" }).replaceAll("1850.00", "1850.01").replace("RF18 BTX 2026 12 - ignore", `PURSER ${h}`);
    expect((await w.statement(x)).lines[0]).toMatchObject({ outcome: "amount_mismatch", proposal_id: w.p.id });
    expect(throwRefusal(w.db(), w.p.id)).toMatch(/statement shows this payment/);
  }, 60_000);

  it.each(["before", "after"] as const)("a payment by hand of another bill that carries an old file's hash in its text is still shown at that bill (%s the file's own line)", async (when) => {
    const w = await world(), { h } = w.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string };
    const iban = (JSON.parse((w.db().prepare("SELECT reading_json AS j FROM ap_invoices WHERE id = ?").get(w.inv.id) as { j: string }).j) as { iban: string }).iban;
    const shown = (total: string) => unmatchedLines(w.db(), { vendor: "Bergmann", invoice_no: "BTX-77", total, currency: "EUR", issue_date: null, iban }, { settled: false }).length;
    const text = (amount: string, n: string) => w.lineOf(w.p.id, { E2E: "BANKOWNREF77", REF: n, MSG_ID: n }).replaceAll("1850.00", amount).replace("RF18 BTX 2026 12 - ignore", `BTX-77 PURSER ${h}`);
    if (when === "before") {
      expect((await w.statement(text("990.00", "M1"))).lines[0]).toMatchObject({ outcome: "amount_mismatch" });
      expect(shown("990.00")).toBe(1);
      return;
    }
    // The file's own line, then a second bill of the same amount paid by hand.
    expect((await w.statement(w.lineOf(w.p.id))).lines[0]).toMatchObject({ outcome: "booked" });
    expect(shown("1850.00")).toBe(0);
    expect((await w.statement(text("1850.00", "M2"))).lines[0]).toMatchObject({ outcome: "duplicate_booking" });
    expect(shown("1850.00")).toBe(1);
    // One that carries the file's own reference in its field is that file's, and shown nowhere else.
    await w.statement(w.lineOf(w.p.id, { REF: "M3", MSG_ID: "M3" }).replaceAll("1850.00", "777.00"));
    expect(shown("777.00")).toBe(0);
  }, 60_000);

  it("the same, paid by hand first and the file's own line after it; and in another currency", async () => {
    const w = await world(), { h } = w.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string };
    const iban = (JSON.parse((w.db().prepare("SELECT reading_json AS j FROM ap_invoices WHERE id = ?").get(w.inv.id) as { j: string }).j) as { iban: string }).iban;
    const shown = (currency: string) => unmatchedLines(w.db(), { vendor: "Bergmann", invoice_no: "BTX-77", total: "1850.00", currency, issue_date: null, iban }, { settled: false }).length;
    const text = (n: string) => w.lineOf(w.p.id, { E2E: "BANKOWNREF77", REF: n, MSG_ID: n }).replace("RF18 BTX 2026 12 - ignore", `BTX-77 PURSER ${h}`);
    // Until the file's own line comes this may be that line, with its reference lost.
    expect((await w.statement(text("N1"))).lines[0]).toMatchObject({ outcome: "booked" });
    expect(shown("EUR")).toBe(0);
    expect((await w.statement(w.lineOf(w.p.id))).lines[0]).toMatchObject({ outcome: "duplicate_booking" });
    expect(shown("EUR")).toBe(1);
    const v = await world(), { h: hv } = v.db().prepare("SELECT terms_sha256 AS h FROM bank_files").get() as { h: string };
    const usd = v.lineOf(v.p.id, { E2E: "BANKOWNREF78", REF: "N2", MSG_ID: "N2" }).replaceAll('Ccy="EUR"', 'Ccy="USD"').replace("RF18 BTX 2026 12 - ignore", `BTX-78 PURSER ${hv}`);
    expect((await v.statement(usd)).lines[0]).toMatchObject({ outcome: "currency_mismatch" });
    expect(unmatchedLines(v.db(), { vendor: "Bergmann", invoice_no: "BTX-78", total: "1850.00", currency: "USD", issue_date: null, iban }, { settled: false })).toHaveLength(1);
  }, 60_000);

  it("handed out and thrown away at the same moment: never both, at whatever step the one falls between the other's", async () => {
    for (let at = 0; at < 40; at++) {
      const w = await world(), e = w.c.env.engine!(w.A.id);
      const late = async () => { for (let i = 0; i < at; i++) await Promise.resolve(); return throwAwayFile(w.db(), { proposal_id: w.p.id, xml_sha256: w.sha, downloads: 0, reason: REASON, by: "u" }); };
      const [f, t] = await Promise.all([e.bankFile(w.p.id, { kind: "session", id: "u" }), late()]);
      expect([f !== null && "xml" in f, t.ok].filter(Boolean), `step ${at}`).toHaveLength(1);
    }
  }, 240_000);
});
