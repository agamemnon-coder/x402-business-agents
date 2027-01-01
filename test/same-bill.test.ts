// What the third reading of the money path asked of two invoices that may be one bill (1 Jan 2027, cloud/src/sameBill.ts): which earlier
// invoice counts, two corrected ones of one wrong one, code that would pay alone, how long it is looked back, what is said when it
// cannot be read, and two answers at once. The real engine over HTTP, the stand-in bank, a real passkey signature, down to `payments`.
import { describe, expect, it } from "vitest";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { company, lined, settle, status, told, transfers, type Company, type Double, type Row } from "./support/questionCompany.js";

const START = "2026-12-14T09:00:00Z", WRONG = lined("NK-601", "595.00", "630.00");
const put = (x: Company, no: string, total: string, date?: string, vendor?: string) => x.bill("", "", "", { text: lined(no, total, total, vendor, date) });
const double = async (x: Company, id: string): Promise<Double | undefined> => (await x.list()).find((i) => i.id === id)!.double;
const row = async (x: Company, id: string): Promise<Row> => { const pd = await x.payday(); return [...pd.now, ...pd.later].find((r) => r.id === id)!; };
const notSame = (x: Company, id: string, other: string) => x.c.req("POST", `/v1/invoices/${id}/question`, { key: x.keys["owner"]!, body: { act: "not_same", other } });
const pay = async (x: Company, id: string) => { const f = await x.batch([id]); expect(f.status, JSON.stringify(f.json)).toBe(201); expect((await x.sign((f.json.proposal as { id: string }).id)).json.status).toBe("approved"); await settle(x); expect(await status(x, id)).toBe("paid"); };
interface Proposal { id: string; status: string; warnings: string[]; other_language?: { warnings: string[] }; batch_card?: { lines: { warnings: string[] }[] } }

describe("an invoice that came in before the one that was asked about", { timeout: 60_000 }, () => {
  it.each([["the day before", "Date: 9 December 2026", false], ["the same day", "Date: 10 December 2026", true], ["a day later", "Date: 11 December 2026", true], ["no date that can be read", "", true]] as const)("%s by its own date", async (_what, date, counts) => {
    const x = await company(START), first = await put(x, "NK-77-B", "595.00", date); x.w.later(9);
    if (await status(x, first) !== "ready") { expect(date).toBe(""); await x.carryOn(first); } expect(await status(x, first)).toBe("ready"); x.w.later(9);
    const old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); expect((await x.ask(old)).status).toBe(200);
    expect((await x.said(old)).ball.who).toBe(counts ? "person" : "supplier"); expect((await x.card(old)).others.map((o) => o.id)).toEqual(counts ? [first] : []);
    expect((await told(x, old)).says.en.includes(first)).toBe(counts); await x.carryOn(old);
    expect([(await double(x, first))?.id, (await double(x, old))?.id]).toEqual(counts ? [old, first] : [undefined, undefined]); expect(JSON.stringify((await row(x, first)).note ?? "").includes(old)).toBe(counts);
  });
});

describe("two corrected ones of one wrong invoice", { timeout: 60_000 }, () => {
  it.each(["let go and paid", "replaced by the first", "still asked"] as const)("with another amount each, the wrong one %s: each names the other, no tick, and the CFO reads it", async (how) => {
    const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old);
    x.w.later(9); const a = await put(x, "NK-77-B", "595.00"); x.w.later(9); const b = await put(x, "NK-78-B", "560.00");
    if (how === "replaced by the first") expect((await x.replace(old, a)).status).toBe(200);
    if (how === "let go and paid") { await x.carryOn(old); const p = (await x.batch([old])).json.proposal as Proposal; await x.sign(p.id); await settle(x); expect(await status(x, old)).toBe("paid"); }
    for (const [id, other] of [[a, b], [b, a]] as const) {
      // While the wrong one can be paid or was, that is said first; else each of the two names the other.
      const d = (await double(x, id))!; expect(d, `${id} ${how}`).toMatchObject({ id: how === "let go and paid" ? old : other, asked: old, answered: null }); expect(await row(x, id)).toMatchObject({ tick: false, note: d.says });
      if (how !== "let go and paid") for (const w of Object.values(d.says)) { expect(w).toContain(old); expect(w).toContain(other); }
    }
    const f = await x.batch([a, b]), p = f.json.proposal as Proposal; expect(f.status).toBe(201); expect(p.batch_card!.lines.map((l) => /AP-\d+/.test(l.warnings.join(" ")))).toEqual([true, true]);
    if (how !== "let go and paid") expect(p.batch_card!.lines.map((l) => l.warnings.join(" ").includes(a) || l.warnings.join(" ").includes(b))).toEqual([true, true]);
    await x.sign(p.id); await settle(x); expect((await transfers(x)).map((t) => t.invoice_id).filter((id) => id !== old).sort()).toEqual([a, b].sort());
  });

  it("one of them is another bill, a person says: no tick is taken, and who signs still reads it; both are: nothing is said", async () => {
    const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old);
    x.w.later(9); const a = await put(x, "NK-77-B", "595.00"); x.w.later(9); const b = await put(x, "NK-78-B", "560.00"); await x.replace(old, a);
    expect((await notSame(x, old, b)).status).toBe(200); expect([(await double(x, a))?.answered, (await double(x, b))?.answered]).toEqual(["other_bill", "other_bill"]); expect((await row(x, a)).note).toBeNull();
    const p = (await x.batch([a, b])).json.proposal as Proposal; for (const l of p.batch_card!.lines) expect(l.warnings.join(" ")).toMatch(/another bill|andere factuur/);
    expect((await notSame(x, old, a)).status).toBe(200); expect([await double(x, a), await double(x, b)]).toEqual([undefined, undefined]);
  });
});

describe("code never pays alone what may be paid twice", { timeout: 60_000 }, () => {
  const small = async () => {
    const x = await company(START); setSystemDefaultAloneLimit(x.w.ledger(), "2000.00"); const old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old); await x.carryOn(old);
    return { x, old, pay: (id: string) => x.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: x.keys["owner"]!, body: {} }) as unknown as Promise<{ status: number; json: { proposal: Proposal; alone?: object; alone_declined?: { by: string; why: string } } }> };
  };
  it("within the limit: it waits for a signature, and the answer says why in words; said to be another bill, it is paid alone as before", async () => {
    const { x, old, pay } = await small(); x.w.later(9); const a = await put(x, "NK-77-B", "595.00"), b = await put(x, "NK-79-B", "238.00");
    const no = await pay(a); expect(no.status, JSON.stringify(no.json)).toBe(200); expect(no.json.alone).toBeUndefined(); expect(no.json.proposal.status).toBe("PENDING_APPROVAL");
    expect(no.json.alone_declined).toEqual({ by: "code", why: `another invoice of this supplier, ${old}, may be the same bill, so a person checks it first` }); await settle(x); expect(await transfers(x)).toEqual([]);
    await notSame(x, old, b); await notSame(x, old, a); const yes = await pay(b); expect(yes.json.alone, JSON.stringify(yes.json)).toBeDefined(); await settle(x); expect((await transfers(x)).map((t) => t.invoice_id)).toEqual([b]);
  });
  it("when it cannot be read whether there is another one: not alone either", async () => {
    const { x, pay } = await small(); x.w.later(9); const a = await put(x, "NK-77-B", "119.00"), sql = x.c.env.sql; x.c.env.sql = broken(x);
    const r = await pay(a); x.c.env.sql = sql; expect(r.json.alone, JSON.stringify(r.json)).toBeUndefined(); expect(r.json.alone_declined).toMatchObject({ by: "code", why: expect.stringMatching(/could not read whether this may be paid twice/) }); await settle(x); expect(await transfers(x)).toEqual([]);
  });
});

/** The company's database, whose questions to suppliers do not answer. */
const broken = (x: Company) => new Proxy(x.c.env.sql, { get: (o, k) => { const f = Reflect.get(o, k) as (...a: unknown[]) => unknown; return typeof f !== "function" ? f : (q: unknown, ...a: unknown[]) => (typeof q === "string" && /FROM supplier_questions/.test(q) ? Promise.reject(new Error("away")) : f.call(o, q, ...a)); } });
it("where somebody signs, what could not be read is said, never left out", { timeout: 60_000 }, async () => {
  const x = await company(START), a = await put(x, "NK-77-B", "595.00"), b = await put(x, "NK-78-B", "119.00"), one = (await x.batch([a])).json.proposal as Proposal;
  const clean = (await x.get<{ proposal: Proposal }>(`/v1/engine/proposals/${one.id}`)).proposal; expect(JSON.stringify(clean)).not.toMatch(/could not read|kon niet lezen/);
  const sql = x.c.env.sql; x.c.env.sql = broken(x); const two = await x.batch([b]), seen = [(await x.get<{ proposal: Proposal }>(`/v1/engine/proposals/${one.id}`)).proposal, two.json.proposal as Proposal]; x.c.env.sql = sql;
  for (const p of seen) {
    const all = [...p.warnings, ...p.other_language!.warnings]; for (const re of [/^Purser could not read whether .* same bill/, /^Purser kon niet lezen of .* dezelfde/]) expect(all.some((w) => re.test(w)), JSON.stringify(all)).toBe(true);
    // Above the lines of a batch, where the page draws what is about the whole of it (cloud/src/batchCard.ts warningsOf).
    expect(p.warnings.length).toBeGreaterThan(p.batch_card!.lines.reduce((n, l) => n + l.warnings.length, 0)); expect(p.warnings[0]).toMatch(/could not read|kon niet lezen/);
  }
});

describe("how long it is looked for", { timeout: 60_000 }, () => {
  const DAY = 86_400_000, at = (days: number) => new Date(Date.parse(START) + days * DAY).toISOString();
  /** Asked on the first day and let go; the corrected one comes now, and the question was closed on that day (null: it is open). */
  const after = async (closed: number | null, now: number) => {
    const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); await x.ask(old); await x.carryOn(old);
    if (closed !== null) await x.c.env.sql.run("UPDATE supplier_questions SET closed_at = ?, closed_why = 'released' WHERE tenant_id = ? AND invoice_id = ?", [at(closed), x.A.id, old]);
    const long = (days: number) => new Date(at(days)).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
    await x.at(at(now)); const right = await x.bill("", "", "", { text: lined("NK-77-B", "595.00", "595.00", undefined, `Date: ${long(now - 1)}`).replace("15 January 2027", long(now + 20)) }); expect(await status(x, right)).toBe("ready"); return (await double(x, right))?.id === old;
  };
  it("a question that is open counts however old it is", async () => { expect(await after(null, 400)).toBe(true); });
  it("a closed one 180 days from its closing, not from the asking", async () => { expect([await after(0, 179), await after(0, 181), await after(100, 279), await after(100, 281)]).toEqual([true, false, true, false]); });
});

it("two different answers at the same moment: both are kept, each with its row", { timeout: 60_000 }, async () => {
  const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old); x.w.later(9); const ids = [await put(x, "NK-77-B", "595.00"), await put(x, "NK-78-B", "560.00"), await put(x, "NK-79-B", "119.00")];
  // As two Workers on D1: each has read the row before either of them writes.
  const sql = x.c.env.sql; const waits: (() => void)[] = []; x.c.env.sql = new Proxy(sql, { get: (o, k) => { const f = Reflect.get(o, k) as (...a: unknown[]) => unknown; return typeof f !== "function" ? f : async (...a: unknown[]) => { if (k === "batch" && JSON.stringify(a).includes("UPDATE supplier_questions") && waits.length < 3) await new Promise<void>((go) => { waits.push(go); if (waits.length === 3) for (const w of waits) w(); }); return f.apply(o, a); }; } });
  const r = await Promise.all(ids.map((id) => notSame(x, old, id))); x.c.env.sql = sql; expect(waits).toHaveLength(3); expect(r.map((v) => v.status)).toEqual([200, 200, 200]);
  expect((await x.card(old)).others.map((o) => (o as unknown as { other_bill: boolean }).other_bill)).toEqual([true, true, true]); expect((await x.said(old)).ball.who).toBe("supplier");
  expect(await sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'question.not_same'", [x.A.id])).toHaveLength(3);
});

it("of the other one in doubt is said that it may have been paid, and of one closed as paid another way that Purser may have paid it as well", { timeout: 60_000 }, async () => {
  const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old); x.w.later(9); const a = await put(x, "NK-77-B", "595.00"), b = await put(x, "NK-78-B", "560.00"); await x.replace(old, a); await x.sync();
  const doubt = (id: string, no: string) => x.c.env.sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, 'SUBMITTED', '2026-12-18T00:00:00.000Z', 1, '{}', '')", [x.A.id, no, id]);
  await doubt(b, "pay-b"); expect(await double(x, a)).toMatchObject({ id: b, state: "maybe", says: { en: expect.stringContaining("may have been paid already"), nl: expect.stringContaining("kan al betaald zijn") } });
  // Nobody reads "ready" of it, nor in the batch of the other one.
  const p = (await x.batch([a])).json.proposal as Proposal; expect(JSON.stringify(p)).toMatch(/may have been paid already/); expect(JSON.stringify(p)).not.toMatch(/is ready to pay/);
  await x.c.env.sql.run("UPDATE invoices SET status = 'paid_elsewhere' WHERE tenant_id = ? AND id = ?", [x.A.id, b]);
  expect(await double(x, a)).toMatchObject({ id: b, state: "twice", says: { en: expect.stringMatching(/was paid another way, and may have been paid by Purser as well: look at your bank/), nl: expect.stringMatching(/ook door Purser: kijk bij je bank/) } });
});

describe("no other one is coming", { timeout: 60_000 }, () => {
  const none = (x: Company, id: string, key = x.keys["owner"]!) => x.c.req("POST", `/v1/invoices/${id}/question`, { key, body: { act: "no_other" } });
  const logged = async (x: Company) => (await x.c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'question.no_other'", [x.A.id])).map((r) => JSON.parse(r.detail_json) as object);
  it("refused for a key and where nothing was asked; then what comes in later is not asked about, two at once leave one row, and who signs still reads of the two that were there", async () => {
    const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); expect(await none(x, old)).toMatchObject({ status: 409, json: { code: "not_open" } }); await x.ask(old);
    x.w.later(9); const a = await put(x, "NK-77-B", "595.00"); x.w.later(9); const b = await put(x, "NK-78-B", "560.00"); expect((await none(x, old, x.A.key)).status).toBe(403); expect(await logged(x)).toEqual([]);
    x.w.later(9); expect((await Promise.all([none(x, old), none(x, old)])).map((r) => r.status)).toEqual([200, 200]); expect((await none(x, old)).status).toBe(200); expect(await logged(x)).toEqual([{ invoice: old }]);
    // The question is over; its invoice stays held by the checks, and no hold moved.
    expect((await x.card(old)).asked.at(-1)).toMatchObject({ closed_why: "by_person" }); expect(await status(x, old)).toBe("needs_review");
    expect([(await double(x, a))?.answered, (await double(x, b))?.answered, (await row(x, a)).note]).toEqual(["no_other", "no_other", null]); x.w.later(9); const next = await put(x, "NK-95", "119.00"); expect((await double(x, next))?.answered, "told, and not asked").toBe("no_other");
    const p = (await x.batch([a, b])).json.proposal as Proposal; for (const l of p.batch_card!.lines) expect(l.warnings.join(" ")).toMatch(/no other one is coming|geen andere meer komt/);
  });
  // Pressed first, and then the corrected one comes after all: whichever of the two is signed last, who signs reads of the other one. No question, and the tick stays.
  const wentOn = { "held until later": async () => undefined, "ready": (x: Company, old: string) => x.carryOn(old), "paid": async (x: Company, old: string) => { await x.carryOn(old); await pay(x, old); } } as const;
  for (const how of Object.keys(wentOn) as (keyof typeof wentOn)[]) it(`pressed first, and then the corrected one comes, the old one ${how}: one calm sentence with both invoices and who said so`, async () => {
    const x = await company(START), due = (t: string) => t.replace("15 January 2027", "18 December 2026"), old = await x.bill("", "", "", { text: due(WRONG) }); x.w.later(9); await x.ask(old); x.w.later(9); expect((await none(x, old)).status).toBe(200); await wentOn[how](x, old);
    x.w.later(9); const late = await x.bill("", "", "", { text: due(lined("NK-77-B", "595.00", "595.00")) });
    const reads = async (id: string, other: string) => { const d = await double(x, id); expect(d, `${how} ${id}`).toMatchObject({ id: other, asked: old, answered: "no_other" });
      for (const [l, who, same] of [["en", "Owner said", "pay only one"], ["nl", "Owner zei", "maar één"]] as const) { for (const w of [late, old, who, same]) expect(d!.says[l]).toContain(w); expect(d!.says[l]).not.toMatch(/\?|[–—]/); }
      expect(await row(x, id)).toMatchObject({ tick: true, note: null }); return d!; };
    if (how === "held until later") {
      // While it is held nobody can pay it; the corrected one is paid, and then the old one is let go.
      expect(await double(x, late)).toBeUndefined(); await pay(x, late); await x.carryOn(old); expect((await reads(old, late)).state).toBe("paid");
    } else expect((await reads(late, old)).state).toBe(how);
    if (how === "ready") expect((await reads(old, late)).state).toBe("ready");
    // Where it is signed, alone and as a line of a batch.
    const last = how === "held until later" ? old : late, ids = how === "ready" ? [late, old] : [last, await x.bill("OT-1", "210.00", "2027-01-20", { vendor: "Zuiderhout Techniek B.V." })];
    const p = (await x.batch(ids)).json.proposal as Proposal, lines = p.batch_card!.lines.filter((l) => JSON.stringify(l.warnings).includes("Owner")); expect(lines).toHaveLength(how === "ready" ? 2 : 1); for (const l of lines) expect(l.warnings.join(" ")).toMatch(/pay only one|maar één/);
  });
  it("what comes more than 30 days after the press is the next bill, and of it nothing is said", async () => {
    const x = await company(START, ["owner", "clerk"]), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old); await none(x, old, x.keys["clerk"]!); await x.carryOn(old);
    const on = async (days: number, no: string, total: string) => { const t = Date.parse(START) + days * 86_400_000, day = (d: number) => new Date(t + d * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }); await x.at(new Date(t).toISOString()); return x.bill("", "", "", { text: lined(no, total, total, undefined, `Date: ${day(-1)}`).replace("15 January 2027", day(25)) }); };
    const soon = await on(29, "NK-78-B", "560.00"), later = await on(31, "NK-96", "231.00"); expect([(await double(x, soon))?.answered, await double(x, later)]).toEqual(["no_other", undefined]);
    // A name is one line of text, and of a person who was erased none is said.
    const [{ no_other_by: by }] = await x.c.env.sql.all<{ no_other_by: string }>("SELECT no_other_by FROM supplier_questions WHERE tenant_id = ? AND invoice_id = ?", [x.A.id, old]) as [{ no_other_by: string }];
    const says = async (set: string, v: string) => { await x.c.env.sql.run(`UPDATE users SET ${set} = ? WHERE tenant_id = ? AND id = ?`, [v, x.A.id, by]); return (await double(x, soon))!.says.en; };
    expect(await says("display_name", `Ann\nMade${"-Up".repeat(40)}`)).toMatch(/ came after Ann Made[-Up]{1,54} said that no corrected AP-\d+ is coming\. /);
    expect(await says("erased_at", "2027-01-14T00:00:00.000Z")).toMatch(/ came after somebody said /);
  });
  // The old one is refused and nobody named another in its place. One corrected one was there at the press, and a second comes after it.
  const two = async (total: string) => {
    const x = await company(START), due = (t: string) => t.replace("15 January 2027", "18 December 2026"), bring = (no: string, t: string) => x.bill("", "", "", { text: due(lined(no, t, t)) }), old = await x.bill("", "", "", { text: due(WRONG) }); x.w.later(9); await x.ask(old); x.w.later(9);
    const a = await bring("NK-77-B", "595.00"); x.w.later(9); expect((await none(x, old)).status).toBe(200); expect((await x.c.req("POST", `/v1/engine/invoices/${old}/do-not-pay`, { key: x.keys["owner"]!, body: { reason: "the total is wrong" } })).status).toBe(200); await x.sync(); x.w.later(9); return { x, old, a, b: await bring("NK-78-B", total) };
  };
  it("two corrected ones for the same amount, the second after the press: the check for a second copy holds it, so nobody pays both without a look", async () => {
    const { x, a, b } = await two("595.00"); expect([await status(x, a), await status(x, b)]).toEqual(["ready", "needs_review"]);
    expect((await x.list()).find((i) => i.id === b)!.findings).toMatchObject([{ code: "possible_duplicate", level: "review", twin_of: a }]); expect((await x.batch([a, b])).json.not_planned).toMatchObject([{ id: b }]);
  });
  it("two corrected ones for another amount each, which no check holds: who signs either of them reads of the other, and who had said that no other one is coming", async () => {
    const { x, old, a, b } = await two("560.00"); expect([await status(x, a), await status(x, b)]).toEqual(["ready", "ready"]);
    const reads = async (id: string, other: string, state: string) => { const d = await double(x, id); expect(d, id).toMatchObject({ id: other, asked: old, state, answered: "no_other" }); expect(d!.says.en).toContain(`${b} came after Owner said that no other corrected ${old} is coming. ${other} is ${state === "paid" ? "paid" : "ready to pay"}. If ${a} and ${b} are the same bill, pay only one.`); expect(d!.says.nl).toContain(`Als ${a} en ${b} dezelfde factuur zijn, betaal er dan maar één.`); expect(await row(x, id)).toMatchObject({ tick: true, note: null }); };
    await reads(a, b, "ready"); await reads(b, a, "ready");
    const p = (await x.batch([a, b])).json.proposal as Proposal; for (const l of p.batch_card!.lines) expect(l.warnings.join(" ")).toMatch(/pay only one|maar één/);
  });
  it("one of the two is paid: who signs the other one reads that", async () => {
    const { x, a, b } = await two("560.00"); await pay(x, a); expect(await double(x, b)).toMatchObject({ id: a, state: "paid", answered: "no_other" });
    // Said to be another bill, there is nothing left to say of it.
    expect((await notSame(x, (await double(x, b))!.asked, b)).status).toBe(200); expect(await double(x, b)).toBeUndefined();
  });
  it("the wrong one itself, let go, is still named beside what was there, without a tick", async () => {
    const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); x.w.later(9); await x.ask(old); x.w.later(9); const a = await put(x, "NK-77-B", "595.00"); x.w.later(9); await none(x, old); await x.carryOn(old);
    for (const [id, other] of [[a, old], [old, a]] as const) { expect(await double(x, id)).toMatchObject({ id: other, answered: null, none_coming: true }); expect((await row(x, id)).tick).toBe(false); }
  });
});

it("once a person named the corrected one, another counts as a second version of it for 30 days, by when it came in", { timeout: 60_000 }, async () => {
  const x = await company(START), old = await x.bill("", "", "", { text: WRONG }); await x.ask(old); x.w.later(9); const a = await put(x, "NK-77-B", "595.00"); expect((await x.replace(old, a)).status).toBe(200);
  const on = async (days: number, no: string, total = "560.00") => { await x.at(new Date(Date.parse(START) + days * 86_400_000).toISOString()); return x.bill("", "", "", { text: lined(no, total, total, undefined, `Date: ${new Date(Date.parse(START) + (days - 1) * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}`).replace("15 January 2027", "28 February 2027") }); };
  const soon = await on(29, "NK-78-B"); expect(await double(x, soon)).toMatchObject({ id: a, asked: old, answered: null }); const later = await on(31, "NK-96", "231.00"); expect(await status(x, later)).toBe("ready"); expect(await double(x, later)).toBeUndefined();
  // What came within those days stays caught while it is not paid.
  expect([(await double(x, soon))?.id, (await double(x, a))?.id]).toEqual([a, soon]);
});
