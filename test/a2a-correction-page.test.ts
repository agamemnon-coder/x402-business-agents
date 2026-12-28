// The owner's decision about a supplier's own correction, by the console's own script against the real routes (24 Dec
// 2026; cloud/src/consoleHolds.ts correctionCard, cloud/src/a2aCorrections.ts). Every button is pressed as a person does:
// the reason, Continue, Face ID; the page rebuilds what is signed and refuses anything else. Refusals first: a server that
// leaves the old invoice out or names another, a page that does not show it, a clerk, a key. Then each interruption that
// could leave a correction open, and the way an owner ends it. Test money, no network.
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPROVAL_ANSWER_JS } from "../cloud/src/approvalAnswer.js";
import { HOLD_WORDS, HOLDS_JS } from "../cloud/src/consoleHolds.js";
import { OUTSIDE_JS } from "../cloud/src/consolePaidElsewhere.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { WAYS_JS, WAYS_WORDS } from "../cloud/src/consoleWays.js";
import { MANUFACTURER } from "../src/config/payees.js";
import { boundProof, cloudAssertion, RP } from "./support/cloud.js";
import { invoiceOf, twoAgents, type Json, type TwoAgents } from "./support/twoAgents.js";

const BERGTEX = { name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic };
const SAID = "Two hours <b>too many</b> on the first line", WHY = "checked with the supplier on the number on file";
type Item = Json & { id: string; status: string; correction?: { id: string; side: string; other: string | null; other_status: string | null; reason?: string } };
let w: TwoAgents, supplier: string, seq = 0;
beforeAll(async () => { w = await twoAgents("putright-page"); supplier = await w.supplierKey(BERGTEX.name); }, 120_000);
afterAll(() => w.c.close());

const minute = async () => { w.c.clock.now = new Date(w.c.clock.now.getTime() + 61_000); await w.c.env.sql.run("UPDATE a2a_tasks SET created_at = '2026-01-02T00:00:00.000Z' WHERE state = 'filed'", []); };
const send = async (data: Json, messageId = `p-${++seq}`) => (await w.rpc(supplier, "message/send", { message: { role: "user", messageId, kind: "message", parts: [{ kind: "data", data }] } })).json;
const correct = (task: string, no: string, price: string, messageId?: string) => send({ skill: "invoice_correct", replaces_task_id: task, reason: SAID, invoice: invoiceOf(BERGTEX, no, price) }, messageId);
const items = async (key = w.A.session) => (await w.c.req("GET", "/v1/engine/invoices", { key })).json.items as Item[];
const item = async (id: string) => (await items()).find((v) => v.id === id)!;
const byNo = async (no: string) => (await w.invoices()).filter((v) => v.invoice_no === no).map((v) => v.id).sort();
/** Its own amount for each number: two invoices of one supplier with the same amount are held for that. */
const price = (no: string, less = 0) => `${100 + 2 * Number(no.slice(3)) - less}.00`;
const wrong = async (no: string) => { await minute(); const t = (await w.submit(supplier, invoiceOf(BERGTEX, no, price(no)), `pw-${++seq}`)).result!; return { task: t.id, id: (await byNo(no))[0]! }; };
/** An invoice and its supplier's correction, both with the company. */
const pair = async (no: string) => { const a = await wrong(no); expect((await correct(a.task, no, price(no, 10))).result).toBeTruthy(); return { ...a, now: (await byNo(no))[1]! }; };
const open = async () => (await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_corrections WHERE tenant_id = ? AND ended_at IS NULL", [w.A.id]))!.n;

/** Which invoice waits for its new supplier alone, the page's own rule (cloud/src/consoleToday.ts). */
const NEW_SUP = /const newSup=.*/.exec(TODAY_JS)![0];
class N {
  kids: (N | string)[] = []; dataset: Record<string, string> = {}; hidden = false; disabled = false; isConnected = true; value = ""; href = ""; id = ""; onclick: (() => unknown) | null = null;
  constructor(readonly tag: string, readonly cls: string, kids?: unknown) { this.kids = ([kids].flat(3) as (N | string | null)[]).filter((x): x is N | string => x !== null && x !== undefined && x !== ""); }
  append(...k: (N | string)[]) { this.kids.push(...k); } replaceChildren(...k: (N | string)[]) { this.kids = k; } setAttribute() { /* not read here */ } focus() { /* no screen */ } scrollIntoView() { /* no screen */ }
  get text(): string { return this.kids.map((k) => (typeof k === "string" ? k : k.text)).join(" "); }
  all(): N[] { return this.kids.flatMap((k) => (typeof k === "string" ? [] : [k, ...k.all()])); }
}
/** The page of one invoice: its card as the console draws it, and a person who presses its buttons. */
async function pageOf(id: string, o: { twist?: (x: Json) => Json; owner?: boolean; strip?: boolean; before?: () => Promise<void> } = {}) {
  let asked = 0, moved = 0;
  const sent: string[] = [];
  const api = async (path: string, q: { method?: string; body?: Json } = {}) => {
    if (q.method === "POST" && !path.endsWith("/challenge")) { await o.before?.(); sent.push(path); }
    const x = await w.c.req(q.method ?? "GET", path, { key: w.A.session, ...(q.body ? { body: JSON.parse(JSON.stringify(q.body)) as Json } : {}) });
    if (x.status >= 400) throw Object.assign(new Error(String(x.json.error)), { status: x.status, code: x.json.code });
    return path.endsWith("/challenge") && o.twist ? o.twist(x.json) : x.json;
  };
  const get = async (q: { publicKey: { challenge: Uint8Array } }) => { asked++; const p = w.A.ownerPasskey; return { rawId: Buffer.from(p.credential_id, "base64url"), made: cloudAssertion(p, Buffer.from(q.publicKey.challenge).toString("base64url")) }; };
  const el = (tag: string, cls: string, kids?: unknown) => new N(tag, cls, kids);
  const { correctionCard, waysCard } = runInNewContext(`${APPROVAL_ANSWER_JS};${HOLDS_JS};${WAYS_JS};${OUTSIDE_JS};${NEW_SUP};({correctionCard,waysCard})`, {
    NL: false, TextEncoder, Uint8Array, AbortController, crypto: webcrypto, CFG: { rpId: RP }, S: null, location: { hash: `#/invoices/${id}` }, document: {}, setTimeout, t: (k: string) => k, hasPasskeys: () => true, Expired: class extends Error {}, api, me: async () => (await w.c.req("GET", "/v1/me", { key: w.A.session })).json,
    el, btn: (text: string) => new N("button", "btn", text), fld: (label: string, i: N) => new N("label", "fld", [label, i]), note: (text: string, tone = "") => new N("p", `note ${tone}`, text), ic: (n: string) => new N("i", n), ma: (c: string, v: string) => `${c} ${v}`, statusWords: (s: string) => s, cap: (s: string) => s, finding: (f: { detail: string }) => f.detail,
    fxSigned: () => null, stopOn: () => false, isCn: () => false,
    fromB64u: (x: string) => new Uint8Array(Buffer.from(x, "base64url")), b64u: (u: Uint8Array) => Buffer.from(u).toString("base64url"), assertionOf: (cred: { made: object }) => cred.made, navigator: { credentials: { get } },
  }) as { correctionCard(v: Item, items: Item[], o: object): N | null; waysCard(v: Item, o: object): N | null };
  const all = await items(), v = all.find((x) => x.id === id)!, shown = o.strip ? { ...v, correction: { ...v.correction!, other: "AP-9999" } } : v;
  const who = { owner: o.owner ?? true, may: true, moved: async () => { moved++; } };
  const card = correctionCard(shown, all, who), ways = waysCard(v, who);
  const buttons = () => card!.all().filter((n) => n.tag === "button"), press = async (words: string) => { const b = buttons().find((n) => n.text === words); if (!b) throw new Error(`no button "${words}" in: ${buttons().map((n) => n.text).join(" | ")}`); expect(b.disabled).toBe(false); await b.onclick!(); };
  return { card, ways, asked: () => asked, moved: () => moved, sent, press, acts: () => card!.all().filter((n) => n.dataset.act).map((n) => `${n.dataset.act} ${n.dataset.id}`),
    /** The words, then Continue: what the page then says. */
    first: async (act: string, words = WHY) => { await card!.all().find((n) => `${n.dataset.act} ${n.dataset.id}` === act)!.onclick!(); card!.all().find((n) => n.id === "ho-text")!.value = words; await press(HOLD_WORDS.en.next); return card!.text; } };
}

describe("what the page never signs", () => {
  it("a rejection whose old invoice is left out, is another, or is not on this page", async () => {
    const a = await pair("PG-100");
    const twists: ((x: Json) => Json)[] = [
      ({ corrects: _, ...x }) => x, (x) => ({ ...x, corrects: "AP-0999" }), (x) => ({ ...x, corrects: "" }), (x) => ({ ...x, frees: [a.id, "AP-0999"] }), ({ frees: _, ...x }) => x,
    ];
    for (const twist of twists) {
      const p = await pageOf(a.now, { twist });
      expect(await p.first(`reject ${a.now}`)).toContain(HOLD_WORDS.en.e_statement);
      expect([p.asked(), p.sent]).toEqual([0, []]);
    }
    // The hash fits, and still the page does not list the one it sets free: never signed, never sent.
    const blind = await pageOf(a.now, { strip: true });
    expect(await blind.first(`reject ${a.now}`)).toContain(`This would also set free ${a.id}`);
    expect([blind.asked(), blind.sent]).toEqual([0, []]);
    expect([(await item(a.now)).status, (await item(a.id)).status]).toEqual(["blocked", "ready"]);
    w.c.clock.now = new Date(w.c.clock.now.getTime() + 6 * 60_000); // the open confirmations run out
  }, 60_000);

  it("a clerk reads it and gets no button; a key reads which invoice, never the supplier's words", async () => {
    const a = await pair("PG-150"), p = await pageOf(a.id, { owner: false });
    expect(p.acts()).toEqual([]);
    expect(p.card!.text).toContain(HOLD_WORDS.en.owner);
    const byKey = (await items(w.buyerKey)).find((v) => v.id === a.id)!;
    expect(byKey.correction).toMatchObject({ side: "old", other: a.now, other_status: "blocked" });
    expect(JSON.stringify(await items(w.buyerKey))).not.toContain("too many");
  }, 60_000);
});

describe("an owner decides from either page", () => {
  it("both pages show the other invoice, the supplier's words as text and both ways out; \"do not pay\" is not offered beside them", async () => {
    const a = await pair("PG-200");
    for (const id of [a.id, a.now]) {
      const p = await pageOf(id);
      expect(p.acts()).toEqual([`reject ${a.id}`, `reject ${a.now}`]);
      expect(p.card!.text).toContain(id === a.id ? a.now : a.id);
      expect(p.card!.all().find((n) => n.cls === "ho-mine")!.kids).toEqual([SAID]);
    }
    const ways = (await pageOf(a.now)).ways!;
    expect(ways.all().map((n) => n.dataset.act).filter(Boolean)).toEqual([]);
    expect(ways.text).toContain(WAYS_WORDS.en.correct);
    expect((await pageOf(a.id)).ways).toBeNull();
  }, 60_000);

  for (const from of ["old", "new"] as const) it(`from the ${from} one's page: the correction is rejected, and the old one is paid as it was`, async () => {
    const no = from === "old" ? "PG-310" : "PG-320", a = await pair(no), p = await pageOf(from === "old" ? a.id : a.now);
    expect((await w.propose(a.id)).status).toBe(409);
    const says = await p.first(`reject ${a.now}`);
    expect(says).toContain(`${a.now} is its supplier's correction of ${a.id}. Rejecting ${a.now} lets ${a.id} be paid as it was`);
    expect(says).toContain(HOLD_WORDS.en.frees_1);
    expect(p.asked()).toBe(0);
    await p.press(HOLD_WORDS.en.go_reject);
    expect([p.asked(), p.sent, p.moved()]).toEqual([1, [`/v1/engine/invoices/${a.now}/rejection`], 1]);
    expect((await item(a.now)).status).toBe("rejected");
    expect((await item(a.id)).correction).toBeUndefined();
    const paid = await w.paidCount(), q = (await w.propose(a.id)).json.proposal as { id: string };
    expect((await w.person.sign(q.id)).json.status).toBe("approved");
    expect(await w.paidCount()).toBe(paid + 1);
  }, 60_000);

  it("the old one is rejected; the new one is then an invoice like any other", async () => {
    const a = await pair("PG-400"), p = await pageOf(a.now);
    await p.first(`reject ${a.id}`);
    await p.press(HOLD_WORDS.en.go_reject);
    expect(p.sent).toEqual([`/v1/engine/invoices/${a.id}/rejection`]);
    expect([(await item(a.id)).status, (await item(a.id)).correction, (await item(a.now)).correction]).toEqual(["rejected", undefined, undefined]);
  }, 60_000);

  it("an old one already filed for signing: the page says so and offers no button the engine would refuse", async () => {
    const a = await wrong("PG-450");
    expect(((x) => [x.status, x.json.error])(await w.propose(a.id))).toEqual([200, undefined]);
    expect((await correct(a.task, "PG-450", price("PG-450", 10))).result).toBeTruthy();
    const now = (await byNo("PG-450"))[1]!, p = await pageOf(a.id);
    expect(p.acts()).toEqual([`reject ${now}`]);
    expect(p.card!.text).toContain(HOLD_WORDS.en.c_wait.replace("{id}", a.id));
  }, 60_000);
});

describe("a stop at the wrong moment never leaves it open for good", () => {
  const tenant = () => (w.c.env.engine!)(w.A.id);
  /** The row stands, and the request stopped before its task was written. */
  const stopBeforeTask = async (task: string, no: string, messageId: string) => {
    const sql = w.c.env.sql, run = sql.run.bind(sql);
    let on = true;
    sql.run = async (s: string, p?: never) => { if (on && s.startsWith("INSERT INTO a2a_tasks")) throw new Error("the worker stopped"); if (on && /UPDATE\s+a2a_corrections/.test(s)) throw new Error("the worker stopped"); return run(s, p as never); };
    try { await correct(task, no, price(no, 10), messageId).catch(() => undefined); } finally { on = false; sql.run = run; }
  };

  it("before its task was written: the same message takes its row up; another one is told so, without a task nobody can ask for", async () => {
    const a = await wrong("PG-500"), n = await open();
    await stopBeforeTask(a.task, "PG-500", "stopped-1");
    expect([await open(), await byNo("PG-500")]).toEqual([n + 1, [a.id]]);
    const other = (await correct(a.task, "PG-500", "299.00")).error!;
    expect(other.data).toEqual({ code: "correction_open" });
    expect(other.message).toMatch(/started and not finished/);
    // The same messageId with another amount is another message: refused, and nothing is filed.
    expect((await correct(a.task, "PG-500", "298.00", "stopped-1")).error!.data!.code).toBe("correction_open");
    expect(await byNo("PG-500")).toEqual([a.id]);
    const again = (await correct(a.task, "PG-500", price("PG-500", 10), "stopped-1")).result!;
    expect(again.status.state).toBe("working");
    expect((await w.rpc(supplier, "tasks/get", { id: again.id })).json.result!.id).toBe(again.id);
    expect([await open(), (await byNo("PG-500")).length]).toEqual([n + 1, 2]);
  }, 60_000);

  it("the same, and the old one was signed just before the row: refused, and nothing more is filed", async () => {
    const a = await wrong("PG-550");
    await stopBeforeTask(a.task, "PG-550", "stopped-2");
    // The signature passed the door a moment before the row was written.
    const real = w.c.env.engine!;
    w.c.env.engine = (t) => new Proxy(real(t), { get: (o, k) => (k === "invoice" ? async (id: string) => { const v = await o.invoice(id); return v && id === a.id ? { ...v, proposal: { id: "P-1", status: "APPROVED" } } : v; } : Reflect.get(o, k)) });
    try { expect((await correct(a.task, "PG-550", price("PG-550", 10), "stopped-2")).error!.data!.code).toBe("already_signed"); } finally { w.c.env.engine = real; }
    expect(await byNo("PG-550")).toEqual([a.id]);
  }, 60_000);

  it("the supplier never sends it again: an owner keeps the old one with their passkey, from its page", async () => {
    const a = await wrong("PG-600");
    await stopBeforeTask(a.task, "PG-600", "stopped-3");
    expect((await w.propose(a.id)).status).toBe(409);
    const p = await pageOf(a.id);
    expect(p.card!.text).toContain(HOLD_WORDS.en.c_none.replace("{old}", a.id));
    expect(p.acts()).toEqual([`reject ${a.id}`, `set_aside ${a.id}`]);
    expect(await p.first(`set_aside ${a.id}`)).toContain("The right invoice never came in.");
    await p.press(HOLD_WORDS.en.go_set_aside);
    expect(p.sent).toEqual([`/v1/engine/invoices/${a.id}/correction-set-aside`]);
    expect((await item(a.id)).correction).toBeUndefined();
    expect(((x) => [x.status, x.json.error])(await w.propose(a.id))).toEqual([200, undefined]);
  }, 60_000);

  it("between the rejection and its row: the owner ends it from the old one's page; a proof for other than what stands is refused", async () => {
    const a = await pair("PG-700");
    // The worker stopped right after the engine rejected the new one.
    expect((await tenant().rejectInvoice({ person: "owner", invoice_id: a.now, reason: WHY, frees: await tenant().rejectionFrees(a.now) })).ok).toBe(true);
    expect((await w.propose(a.id)).status).toBe(409);
    const c = (await item(a.id)).correction!, other = `${c.id}:${a.now}`, path = `/v1/engine/invoices/${a.id}/correction-set-aside`;
    expect(c).toMatchObject({ side: "old", other: a.now, other_status: "rejected" });
    const ask = async (b: Json, key = w.A.session) => { const r = await w.c.req("POST", "/v1/engine/hold-actions/challenge", { key, body: { action: "set_aside", target: a.id, text: WHY, ...b } }); return [r.status, r.json.code]; };
    expect(await ask({ other: `${c.id}:none` })).toEqual([409, "changed"]);
    expect(await ask({ other: `cor_${"0".repeat(32)}:${a.now}` })).toEqual([409, "changed"]);
    expect((await ask({}))[0]).toBe(400);
    for (const key of [supplier, w.buyerKey, w.A.key]) expect((await w.c.req("POST", path, { key, body: { other, note: WHY }, headers: { origin: "null-omit" } })).status).toBe(403);
    // A passkey over another note, and one over a rejection, do not end it.
    const proof = await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action: "set_aside", target: a.id, other, text: "another note than this one" });
    expect((await w.c.req("POST", path, { key: w.A.session, body: { other, note: WHY, ...proof } })).status).toBe(403);
    expect((await w.propose(a.id)).status).toBe(409);
    const p = await pageOf(a.id);
    expect(p.acts()).toEqual([`reject ${a.id}`, `set_aside ${a.id}`]);
    expect(await p.first(`set_aside ${a.id}`)).toContain(`Its correction, ${a.now}, is already rejected.`);
    await p.press(HOLD_WORDS.en.go_set_aside);
    expect(((x) => [x.status, x.json.error])(await w.propose(a.id))).toEqual([200, undefined]);
    expect(await ask({ other })).toEqual([409, "not_open"]);
  }, 60_000);

  it("its filing's answer was lost: the new invoice is known by its document, so rejecting it is bound to the old one, and it is not set aside around it", async () => {
    const a = await pair("PG-800");
    await w.c.env.sql.run("UPDATE a2a_tasks SET state = 'filing', invoice_id = NULL, filed_kind = NULL WHERE tenant_id = ? AND invoice_id = ?", [w.A.id, a.now]);
    const c = (await item(a.id)).correction!;
    expect(c).toMatchObject({ other: a.now, other_status: "blocked" });
    const no = await w.c.req("POST", "/v1/engine/hold-actions/challenge", { key: w.A.session, body: { action: "set_aside", target: a.id, other: `${c.id}:none`, text: WHY } });
    expect([no.status, no.json.code]).toEqual([409, "decide_new"]);
    expect((await w.c.req("POST", `/v1/engine/invoices/${a.now}/do-not-pay`, { key: w.A.session, body: { reason: "the first one was right" } })).json.code).toBe("frees_others");
    const p = await pageOf(a.now);
    expect(await p.first(`reject ${a.now}`)).toContain(`lets ${a.id} be paid as it was`);
    await p.press(HOLD_WORDS.en.go_reject);
    expect([(await item(a.now)).status, (await item(a.id)).correction]).toEqual(["rejected", undefined]);
    expect(((x) => [x.status, x.json.error])(await w.propose(a.id))).toEqual([200, undefined]);
  }, 60_000);

  it("the correction comes in while the owner is asked to keep the old one: refused, nothing ended", async () => {
    const a = await wrong("PG-900");
    await stopBeforeTask(a.task, "PG-900", "stopped-4");
    const p = await pageOf(a.id, { before: async () => { await correct(a.task, "PG-900", price("PG-900", 10), "stopped-4"); } });
    await p.first(`set_aside ${a.id}`);
    await p.press(HOLD_WORDS.en.go_set_aside);
    expect(p.card!.text).toMatch(/is the supplier's correction of/);
    expect((await item(a.id)).correction).toMatchObject({ side: "old", other_status: "blocked" });
    expect((await w.propose(a.id)).status).toBe(409);
  }, 60_000);
});

describe("the words", () => {
  it("are there in both languages, and name every invoice a rejection sets free", async () => {
    expect(Object.keys(HOLD_WORDS.nl)).toEqual(Object.keys(HOLD_WORDS.en));
    const { setAsideWords } = await import("../cloud/src/a2aCorrections.js"), says = setAsideWords("AP-0002", "AP-0001", ["AP-0007", "AP-0009"]);
    for (const s of [says.en, says.nl]) { for (const id of ["AP-0001", "AP-0002", "AP-0007", "AP-0009"]) expect(s).toContain(id); expect(s).not.toMatch(/[—–]/); }
  });
});
