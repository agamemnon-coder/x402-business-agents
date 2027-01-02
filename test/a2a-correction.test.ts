// A supplier's agent puts its own wrong invoice right (24 Dec 2026; cloud/src/a2aCorrections.ts). It says so once, with
// invoice_correct; from then on the wrong one can be neither proposed, put in a batch nor approved, through any door,
// also with the CFO's correct signature. Only a person at the company decides: an owner rejects the old one (or the
// correction) with their passkey, releases the new one, and the CFO signs. No key does any of it.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MANUFACTURER } from "../src/config/payees.js";
import { boundProof, stepUpHeaders, type TestTenant } from "./support/cloud.js";
import { invoiceOf, twoAgents, type Json, type TwoAgents } from "./support/twoAgents.js";

// On file, and not Stockline Data GmbH: its fixed contract amount would hold a wrong total for another reason.
const BERGTEX = { name: MANUFACTURER.name, iban: MANUFACTURER.iban, bic: MANUFACTURER.bic };
const OTHER = { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001" };
const REASON = "Two hours too many on the first line";
let w: TwoAgents, supplier: string, connector: string, theirKey: string, other: string, B: TestTenant, seq = 0;
beforeAll(async () => {
  w = await twoAgents("putright");
  B = await w.c.tenant("putright-b", { pilot: true });
  supplier = await w.supplierKey(BERGTEX.name);
  other = await w.supplierKey(OTHER.name);
  theirKey = await w.supplierKey(BERGTEX.name, B);
  connector = (await w.c.req("POST", "/v1/claude/connectors", { key: w.A.session, body: { name: "an AI", propose: true }, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey) })).json.token as string;
}, 120_000);
afterAll(() => { vi.useRealTimers(); return w.c.close(); });

/** A new minute for the calls, and the tasks so far of an earlier month for the supplier's caps. */
const minute = async () => { w.c.clock.now = new Date(w.c.clock.now.getTime() + 61_000); await w.c.env.sql.run("UPDATE a2a_tasks SET created_at = '2026-01-02T00:00:00.000Z' WHERE state = 'filed'", []); };
/** The engine as it is, but for how a document is filed. */
const filing = (fail: string) => { const real = w.c.env.engine!; w.c.env.engine = (t) => new Proxy(real(t), { get: (o, k) => (k === "fileSandbox" ? async () => { throw new Error(fail); } : Reflect.get(o, k)) }); return () => { w.c.env.engine = real; }; };
const send = async (key: string, data: Json, messageId = `c-${++seq}`) => (await w.rpc(key, "message/send", { message: { role: "user", messageId, kind: "message", parts: [{ kind: "data", data }] } })).json;
const correct = (replaces: string, no: string, price: string, o: Json = {}, key = supplier, messageId?: string) =>
  send(key, { skill: "invoice_correct", replaces_task_id: replaces, reason: REASON, invoice: invoiceOf(BERGTEX, no, price), ...o }, messageId);
const get = async (id: string, key = supplier) => (await w.rpc(key, "tasks/get", { id })).json.result!;
const facts = (t: { artifacts?: { parts: { data: Json }[] }[] }) => t.artifacts![0]!.parts[0]!.data;
const inv = async (no: string) => (await w.invoices()).filter((v) => v.invoice_no === no).sort((a, b) => a.id.localeCompare(b.id));
const rows = async () => (await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_corrections WHERE tenant_id = ? AND ended_at IS NULL", [w.A.id]))!.n;
const owner = async (action: "reject" | "clear_hold", id: string, text = "checked with the supplier on the number on file") => {
  const proof = await boundProof(w.c, w.A.session, w.A.ownerPasskey, { action, target: id, text });
  return w.c.req("POST", `/v1/engine/invoices/${id}/${action === "reject" ? "rejection" : "hold-cleared"}`, { key: w.A.session, body: { ...(action === "reject" ? { reason: text } : { note: text }), ...proof } });
};
/** An invoice of the supplier with the wrong amount, filed: its task and the company's id for it. */
const wrong = async (no: string, price: string) => {
  await minute();
  const t = (await w.submit(supplier, invoiceOf(BERGTEX, no, price), `w-${++seq}`)).result!;
  return { task: t.id, id: (await inv(no))[0]!.id };
};

describe("a number sent twice", () => {
  it("answers with the supplier's own earlier task and files nothing; another supplier's number is never told", async () => {
    const a = await wrong("PR-100", "265.00");
    const n = (await w.invoices()).length;
    const again = await send(supplier, { skill: "invoice_submit", invoice: invoiceOf(BERGTEX, "PR-100", "245.00") });
    expect(again.error).toMatchObject({ code: -32602, message: `You already sent PR-100 as ${a.task}. To put it right, call invoice_correct with replaces_task_id. Nothing was filed.`, data: { code: "already_sent", task_id: a.task } });
    expect((await w.invoices()).length).toBe(n);
    // Another supplier with the same number: nothing is told of the first one's.
    const theirs = await send(other, { skill: "invoice_submit", invoice: invoiceOf(OTHER, "PR-100", "99.00") });
    expect(theirs.error).toBeUndefined();
    expect(JSON.stringify(theirs)).not.toContain(a.task);
  }, 60_000);
});

describe("what a correction may be", () => {
  it("only of the supplier's own open task, with the same number, currency and supplier", async () => {
    const a = await wrong("PR-200", "310.00"), n = (await w.invoices()).length;
    const unknown = (await w.rpc(other, "tasks/get", { id: `tsk_${"0".repeat(32)}` })).json.error!;
    expect((await correct(a.task, "PR-200", "300.00", { invoice: invoiceOf(OTHER, "PR-200", "300.00") }, other)).error).toMatchObject({ code: unknown.code, message: unknown.message });
    expect((await correct(a.task, "PR-201", "300.00")).error!.data!.code).toBe("another_number");
    expect((await correct(a.task, "PR-200", "300.00", { invoice: invoiceOf(BERGTEX, "PR-200", "300.00", { currency: "USD" }) })).error!.data!.code).toBe("another_currency");
    expect((await correct(a.task, "PR-200", "300.00", { invoice: invoiceOf(OTHER, "PR-200", "300.00") })).error!.data!.code).toBe("another_supplier");
    for (const reason of ["", "x".repeat(201), "two\nlines", "hid\u200bden", 7]) expect((await correct(a.task, "PR-200", "300.00", { reason })).error, String(reason)).toBeTruthy();
    for (const extra of [{ approve: true }, { amount_cents: 1 }]) expect((await correct(a.task, "PR-200", "300.00", extra)).error).toBeTruthy();
    expect([(await w.invoices()).length, await rows()]).toEqual([n, 0]);
  }, 60_000);

  it("two at once: one wins, and the same message again is the same task", async () => {
    const a = await wrong("PR-300", "410.00");
    const both = await Promise.all([correct(a.task, "PR-300", "400.00", {}, supplier, "race-1"), correct(a.task, "PR-300", "401.00", {}, supplier, "race-2")]);
    const won = both.filter((r) => r.result), lost = both.filter((r) => r.error);
    expect([won.length, lost.length]).toEqual([1, 1]);
    expect(lost[0]!.error!.data!.code).toBe("correction_open");
    expect((await inv("PR-300")).length).toBe(2);
    const i = both.indexOf(won[0]!);
    expect((await correct(a.task, "PR-300", i ? "401.00" : "400.00", {}, supplier, i ? "race-2" : "race-1")).result!.id).toBe(won[0]!.result!.id);
    expect((await correct(a.task, "PR-300", "399.00", {}, supplier, i ? "race-2" : "race-1")).error!.data!.code).toBe("message_replayed");
    // The correction itself is not corrected while the company decides.
    expect((await correct(won[0]!.result!.id, "PR-300", "398.00")).error!.data!.code).toBe("correction_open");
    expect((await inv("PR-300")).length).toBe(2);
  }, 60_000);

  it("not taken for certain: the wrong one is free again, and the same message takes it up later", async () => {
    const a = await wrong("PR-350", "415.00"), open = await rows();
    let back = filing("the document is too large; nothing was filed");
    try { expect((await correct(a.task, "PR-350", "405.00", {}, supplier, "later")).error!.data!.code).toBe("not_taken"); } finally { back(); }
    expect(await rows()).toBe(open);
    expect((await correct(a.task, "PR-350", "405.00", {}, supplier, "later")).result!.status.state).toBe("working");
    expect(await rows()).toBe(open + 1);
    // An answer that was lost: the correction stays open, so the wrong one is not paid meanwhile.
    const b = await wrong("PR-351", "416.00");
    back = filing("connection reset");
    try { expect((await correct(b.task, "PR-351", "406.00", {}, supplier, "lost")).result!.status.state).toBe("submitted"); } finally { back(); }
    expect((await w.propose(b.id)).json.error).toContain(`${b.id} cannot be proposed: its supplier says it is wrong`);
    expect((await correct(b.task, "PR-351", "406.00", {}, supplier, "lost")).result!.status.state).toBe("working");
    expect((await inv("PR-351")).length).toBe(2);
  }, 60_000);
});

describe("every door for the old invoice", () => {
  it("pay, a batch, the ask and the MCP tool refuse it, and say why; so do they when the table cannot be read", async () => {
    await minute();
    const a = await wrong("PR-400", "510.00");
    const ask = ((await w.c.req("POST", "/v1/headless/asks", { key: w.buyerKey, body: { kind: "payment", terms: { invoice_id: a.id } }, headers: { origin: "null-omit" } })).json.ask as { id: string }).id;
    const ok = await correct(a.task, "PR-400", "500.00");
    expect(ok.result!.status.message.parts[0]!.text).toContain("The correction is filed. A person at the company must reject the old invoice and release the new one; then the CFO signs. You need not send it again.");
    const now = (await inv("PR-400"))[1]!.id;
    const why = `${a.id} cannot be proposed: its supplier says it is wrong and sent ${now}. A person decides.`;
    const doors = async () => {
      const mcp = await w.c.req("POST", "/mcp", { key: connector, body: { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "propose_invoice_payment", arguments: { invoice_id: a.id } } }, headers: { origin: "null-omit", accept: "application/json, text/event-stream" } });
      return [
        await w.propose(a.id),
        await w.c.req("POST", `/v1/engine/invoices/${a.id}/pay`, { key: w.A.session }),
        await w.c.req("POST", "/v1/engine/batch", { key: w.A.session, body: { invoice_ids: [a.id] } }),
        await w.c.req("POST", `/v1/headless/asks/${ask}/file`, { key: w.A.session, headers: await stepUpHeaders(w.c, w.A.session, w.A.ownerPasskey) }),
        mcp,
      ].map((r) => JSON.stringify(r.json));
    };
    for (const d of await doors()) expect(d).toContain(why);
    // The supplier's reason goes to a person only: no answer to a key or a model carries it.
    for (const d of await doors()) expect(d).not.toContain(REASON);
    await w.c.env.sql.run("ALTER TABLE a2a_corrections RENAME TO a2a_corrections_away", []);
    try { for (const d of await doors()) { expect(d).toMatch(/cannot tell now whether its supplier corrected it/); expect(d).not.toContain('"PENDING_APPROVAL"'); } } finally { await w.c.env.sql.run("ALTER TABLE a2a_corrections_away RENAME TO a2a_corrections", []); }
    expect((await inv("PR-400")).map((v) => v.proposal)).toEqual([null, null]);
  }, 60_000);

  it("the list of doors is the code's: every place that files or approves a payment asks first", () => {
    const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((d) => (d.isDirectory() ? files(join(dir, d.name)) : d.name.endsWith(".ts") ? [join(dir, d.name)] : []));
    // Any receiver, so (await engineOf(c)).propose(…) is found too. asks: the hold is asked for before it in the same route, or, outside a list of
    // routes, in the eight lines before.
    const doors = files("cloud/src").flatMap((f) => { const lines = readFileSync(f, "utf8").split("\n"), from = (i: number): number => { const start = lines.slice(0, i).findLastIndex((l) => /^ {4}\{ method: "/.test(l)); return start < 0 ? Math.max(0, i - 8) : start; }; return lines.flatMap((l, i) => [...l.matchAll(/\.(propose|proposeBatch|approve|releaseHold|retry|paySigned)\(/g)].map((m) => `${f.replace(/\\/g, "/").replace("cloud/src/", "")} ${m[1]}${/\b(guarded|whyNotProposed)\(/.test(lines.slice(from(i), i).join("\n")) ? " asks" : ""}`)); }).sort();
    const asked = ["claude/mcp.ts propose asks", "engine/routes.ts approve asks", "engine/routes.ts propose asks", "engine/routes.ts proposeBatch asks", "engine/routes.ts releaseHold asks", "engine/routes.ts retry asks", "headless/asks.ts propose asks"];
    // The ones that do not ask, each with why. A new one is not in this list: it asks, or it says here why it need not.
    const exempt = [
      // The engine's own seam behind the doors: nobody outside reaches it but through them.
      ...["hostWorker.ts", "node.ts"].flatMap((f) => ["approve", "paySigned", "propose", "proposeBatch", "releaseHold", "retry"].map((m) => `engine/${f} ${m}`)),
      // Try again: only a payment already signed, and a correction of such an invoice is refused (already_signed). The other
      // retry is the release route's own, behind its question.
      "engine/routes.ts retry",
      // The hands-on demo's own world: no supplier's agent key reaches it.
      "try/engineRoutes.ts paySigned", "try/presentMode.ts propose",
      // A message queue's own retry(), no payment.
      "edge/inbox.ts retry", "mailEvents.ts retry", "worker.ts retry",
      // A second person's confirmation of a rule change (kind "rule"): it runs a policy change, never a payment.
      "looseningWait.ts retry",
    ];
    expect(doors).toEqual([...asked, ...exempt].sort());
  });

  it("a batch filed before is not signed with it in; a payment of another invoice still is", async () => {
    await minute();
    const a = await wrong("PR-450", "520.00"), b = await wrong("PR-451", "77.00");
    const batch = await w.c.req("POST", "/v1/engine/batch", { key: w.A.session, body: { invoice_ids: [a.id, b.id] } });
    expect(batch.status, JSON.stringify(batch.json)).toBe(201);
    expect((await correct(a.task, "PR-450", "500.00")).result).toBeTruthy();
    const paid = await w.paidCount();
    const r = await w.person.sign((batch.json.proposal as { id: string }).id);
    expect([r.status, r.json.code]).toEqual([409, "correction_open"]);
    expect(await w.paidCount()).toBe(paid);
    const c = await wrong("PR-452", "143.00");
    const p = (await w.propose(c.id)).json.proposal as { id: string };
    expect((await w.person.sign(p.id)).json.status).toBe("approved");
  }, 60_000);
});

describe("who decides", () => {
  it("no key rejects, releases or sets aside; a clerk cannot set the old one free; an owner's passkey does, for exactly this", async () => {
    await minute();
    const a = await wrong("PR-500", "610.00");
    await correct(a.task, "PR-500", "600.00");
    const now = (await inv("PR-500"))[1]!.id;
    for (const key of [supplier, w.buyerKey]) for (const [path, body] of [[`/v1/engine/invoices/${a.id}/rejection`, { reason: "x" }], [`/v1/engine/invoices/${now}/rejection`, { reason: "x" }], [`/v1/engine/invoices/${now}/hold-cleared`, { note: "x" }], [`/v1/engine/invoices/${now}/do-not-pay`, { reason: "x" }], ["/v1/engine/hold-actions/challenge", { action: "reject", target: a.id, text: "x" }]] as const) {
      expect((await w.c.req("POST", path, { key, body, headers: { origin: "null-omit" } })).status, path).toBe(403);
    }
    const stop = await w.c.req("POST", `/v1/engine/invoices/${now}/do-not-pay`, { key: w.A.session, body: { reason: "the first one was right" } });
    expect([stop.status, stop.json.code]).toEqual([409, "frees_others"]);
    expect((await w.propose(a.id)).status).toBe(409);
    // What the owner is asked says that the old one can be paid again; the signature is over both invoices.
    const asked = await w.c.req("POST", "/v1/engine/hold-actions/challenge", { key: w.A.session, body: { action: "reject", target: now, text: "the first one was right" } });
    expect((asked.json.says as { en: string }).en).toBe(`${now} is its supplier's correction of ${a.id}. Rejecting ${now} lets ${a.id} be paid as it was, so confirm with your passkey (Face ID); then the rejection goes through.`);
    expect((await owner("reject", now)).status).toBe(200);
    expect(facts(await get((await rpcTasks("PR-500"))[1]!))).toMatchObject({ status: "rejected" });
    expect((await w.propose(a.id)).status).toBe(200);
  }, 60_000);

  it("refused once the old payment is signed; the other company sees none of it", async () => {
    await minute();
    const a = await wrong("PR-600", "88.00");
    const p = (await w.propose(a.id)).json.proposal as { id: string };
    expect((await w.person.sign(p.id)).json.status).toBe("approved");
    const n = (await w.invoices()).length;
    expect((await correct(a.task, "PR-600", "80.00")).error).toMatchObject({ message: "The old invoice's payment is already signed or under way. Contact the company; nothing was changed.", data: { code: "already_signed" } });
    expect((await w.invoices()).length).toBe(n);
    expect((await correct(a.task, "PR-600", "80.00", {}, theirKey)).error!.data!.code).toBe("task_not_found");
    expect((await w.c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM a2a_corrections WHERE tenant_id = ?", [B.id]))!.n).toBe(0);
  }, 60_000);
});
const rpcTasks = async (no: string) => (await w.c.env.sql.all<{ id: string }>("SELECT id FROM a2a_tasks WHERE tenant_id = ? AND invoice_no = ? ORDER BY invoice_id", [w.A.id, no])).map((r) => r.id);

describe("end to end", () => {
  it("260.00 sent by mistake, proposed, corrected to 240.00: one payment of 240.00, and the supplier's agent reads paid", async () => {
    await minute();
    const a = await wrong("PR-700", "260.00"), paid = await w.paidCount();
    const p = (await w.propose(a.id)).json.proposal as { id: string };
    const task = (await correct(a.task, "PR-700", "240.00")).result!.id;
    const now = (await inv("PR-700"))[1]!.id;
    expect(facts(await get(a.task))).toMatchObject({ status: "correction_open", corrected_by_task: task });
    expect(facts(await get(task))).toMatchObject({ status: "waiting_for_the_company", replaces_task: a.task, amount_cents: 24_000 });
    // The CFO's signature over 260.00 is correct, and refused; the person reads the supplier's reason as the supplier's.
    const signed = await w.person.sign(p.id);
    expect([signed.status, signed.json.code]).toEqual([409, "correction_open"]);
    expect(signed.json.error).toContain(`The supplier wrote: "${REASON}"`);
    expect((await w.proposal(p.id)).status).toBe("PENDING_APPROVAL");
    expect(await w.paidCount()).toBe(paid);
    // The request ends by itself; only then is the invoice an owner's to reject.
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 21 * 60_000 });
    expect((await w.c.req("POST", "/v1/engine/sync", { key: w.A.session })).status).toBe(200);
    expect((await w.propose(a.id)).status).toBe(409);
    expect((await owner("reject", a.id)).status).toBe(200);
    expect(facts(await get(a.task))).toMatchObject({ status: "rejected", corrected_by_task: task });
    expect((await w.propose(now)).status).toBe(409);
    expect((await owner("clear_hold", now)).status).toBe(200);
    expect(facts(await get(task))).toMatchObject({ status: "processing" });
    const q = (await w.propose(now)).json.proposal as { id: string };
    expect((await w.person.sign(q.id)).json.status).toBe("approved");
    expect(await w.paidCount()).toBe(paid + 1);
    expect((await inv("PR-700")).map((v) => [v.status, v.total])).toEqual([["rejected", "260.00"], ["paid", "240.00"]]);
    const done = await get(task);
    expect([done.status.state, facts(done).status, facts(done).amount_cents]).toEqual(["completed", "paid", 24_000]);
  }, 120_000);
});
