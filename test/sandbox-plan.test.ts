// Practice invoices a page can show before and while they are made (28 Dec 2026; cloud/src/sandboxRoutes.ts, src/sandbox/generator.ts
// planOf): the plan says what each paper will say and files nothing; `at` files exactly that one, once, within the quota.
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { handle } from "../cloud/src/app.js";
import { withinRate } from "../cloud/src/auth.js";
import { intakeUsage } from "../cloud/src/pilot.js";
import { ONES_PER_HOUR, PACKS_PER_HOUR, packDay } from "../cloud/src/sandboxRoutes.js";
import { TEST_IBANS } from "../cloud/src/pilot.js";
import { FRAUD_SCENARIOS, onePack, PACKS, pilotPack, planOf, totalOf, trapPack, type PlannedInvoice } from "../src/sandbox/generator.js";
import { pdfText } from "../src/ap/pdfText.js";
import { ORIGIN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const PATH = "/v1/sandbox/generate", TODAY = "2026-12-28", CAPS = { small: 50_000, big: 250_000 };
type Filed = { key: string; scenario: string; filed: string; doc: string | null; invoice: { id: string; status: string; findings: string[] } | null };

describe("what a pack's papers will say", () => {
  const packs = PACKS.flatMap((pack) => [1, 5, 10, 25].flatMap((n) => ["a", "b", "c"].map((s) => pilotPack({ seed: `${s}-${n}`, pack, n, today: TODAY }, CAPS))));
  it("is each invoice in its place, with the sums its paper prints and the account's last four only", () => {
    for (const pack of [...packs, ...FRAUD_SCENARIOS.map((trap) => trapPack({ seed: "t", trap, today: TODAY })), onePack({ seed: "o", one: "big", today: TODAY }, CAPS)]) {
      const plan = planOf(pack);
      expect(plan.map((p) => p.k)).toEqual(pack.map((_, i) => i + 1));
      expect(new Set(plan.map((p) => p.key)).size).toBe(pack.length);
      plan.forEach((p, i) => {
        const inv = pack[i]!;
        expect(p).toMatchObject({ key: inv.key, invoice_no: inv.invoiceNo, account_ending: inv.supplier.iban.slice(-4) });
        expect(Math.round(Number(p.total) * 100)).toBe(totalOf(inv));
        expect(JSON.stringify(p)).not.toContain(inv.supplier.iban);
      });
    }
  });
  it("names the invoice a copy comes after, and never which one holds a trap", () => {
    let copies = 0;
    for (const pack of packs) planOf(pack).forEach((p, i, plan) => {
      expect(Object.keys(p).sort()).toEqual(["account_ending", "after", "currency", "doc", "due_date", "invoice_no", "issue_date", "k", "key", "language", "lines", "reference", "subtotal", "supplier", "tax", "total"]);
      expect(JSON.stringify(p)).not.toMatch(/fraud(?!_week)|scenario|trap|expect|\bheld\b|changed_iban|lookalike|inflated|urgent/i);
      if (p.after === null) return;
      copies++;
      const first = plan[p.after - 1]!, bare = (x: PlannedInvoice) => ({ ...x, k: 0, key: "", invoice_no: "", reference: "", after: null });
      expect(pack[i]!.scenario).toBe("duplicate"); expect(p.after).toBeLessThan(p.k); expect(p.invoice_no).toBe(`${first.invoice_no}A`);
      expect(bare(p)).toEqual(bare(first));
    });
    expect(copies).toBeGreaterThan(5);
    expect(planOf(trapPack({ seed: "t", trap: "duplicate", today: TODAY })).map((p) => p.after)).toEqual([null, 1]);
  });
  it("counts its dates from the day the plan was made, for two days, and never from a day to come", () => {
    const at = (d: string) => new Date(`${d}T00:00:30Z`);
    expect(packDay("p20261228-x", at("2026-12-28"))).toBe("2026-12-28"); expect(packDay("p20261228-x", at("2026-12-30"))).toBe("2026-12-28");
    for (const [seed, now] of [["p20261228-x", "2026-12-31"], ["p20261229-x", "2026-12-28"], ["p20261399-x", "2026-12-28"], ["p20260230-x", "2026-03-02"]] as const) expect(packDay(seed, at(now)), seed).toBeNull();
    expect(packDay("mine", at("2026-12-31"))).toBe("2026-12-31");
  });
});

describe("a plan, then one at a time", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("planner", { sandbox: true }); B = await c.tenant("plan-ordinary"); }, 60_000);
  afterAll(() => c.close());
  const ask = (body: object, t = A) => c.req("POST", PATH, { key: t.key, body });
  const made = async () => (await intakeUsage(c.env.sql, A.id, c.clock.now)).by_channel.generated!;
  const views = () => c.env.engine!(A.id).invoices();
  // What the Caseworker writes of an invoice filed before this comes when it comes, and is no part of what is asked here.
  const newest = async () => { let last = 0; for (let after = 0; ;) { const p = await c.env.engine!(A.id).events(after, 200); if (!p.items.length) return last; for (const e of p.items) if (e.event !== "ap.case_made") last = e.seq; after = p.next; } };

  it("a plan files nothing, asks nothing, counts no invoice, says where to follow from, and is quick for 25", async () => {
    await ask({ pack: "mixed", n: 1 });
    const before = await made(), had = (await views()).length, seq = await newest();
    expect(seq).toBeGreaterThan(0);
    const t = performance.now(), r = await ask({ pack: "mixed", n: 25, plan: true }), ms = performance.now() - t;
    expect(r.status, JSON.stringify(r.json)).toBe(200); expect(r.json).toMatchObject({ pack: "mixed", test_money: true, next: seq }); expect(r.json.plan).toHaveLength(25);
    expect(ms).toBeLessThan(200);
    expect([await made(), (await views()).length, await newest()]).toEqual([before, had, seq]);
  }, 30_000);

  it.each([{ pack: "mixed", n: 10, seed: undefined }, { pack: "month_end", n: 5, seed: "mine-1" }, { pack: "fraud_week", n: 5, seed: undefined }] as const)("$pack: each one filed is the one that was planned, field by field", async ({ pack, n, seed }) => {
    const p = await ask({ pack, n, plan: true, ...(seed ? { seed } : {}) }), plan = p.json.plan as PlannedInvoice[], given = p.json.seed as string;
    if (seed) expect(given).toBe(seed); else expect(given).toMatch(/^p\d{8}-/);
    // The day turns over between the plan and the filing: the papers stay what was shown.
    if (!seed) c.clock.now = new Date(c.clock.now.getTime() + 86_400_000);
    const found = new Map<number, string[]>();
    for (const item of plan) {
      const r = await ask({ pack, n, seed: given, at: item.k });
      expect(r.status, JSON.stringify(r.json)).toBe(201); expect(r.json.not_filed).toEqual([]);
      const [f] = r.json.filed as Filed[];
      expect(r.json.filed).toHaveLength(1); expect(f!.key).toBe(item.key);
      const v = (await c.env.engine!(A.id).invoice(f!.invoice!.id))!;
      expect(f!.doc).toBe(v.doc_sha256.slice(0, 16));
      // A credit note's paper says its amounts below zero; the engine keeps how much, and that it is one.
      const total = item.doc === "credit_note" ? -Number(item.total) : Number(item.total);
      expect({ vendor: v.vendor, no: v.invoice_no, issue: v.issue_date, due: v.due_date, currency: v.currency, total: Number(v.total) })
        .toEqual({ vendor: item.supplier.name, no: item.invoice_no, issue: item.issue_date, due: item.due_date, currency: item.currency, total });
      if (v.reading) expect({ subtotal: Math.abs(Number(v.reading.subtotal)), reference: v.reading.reference }).toEqual({ subtotal: Math.abs(Number(item.subtotal)), reference: item.reference });
      found.set(item.k, f!.invoice!.findings);
      // About once in a thousand runs the pack before this one drew the first one's number: that first one is then the copy, and
      // blocked, and nothing is left for this one to be a copy of (the test below).
      if (item.after && !found.get(item.after)!.includes("duplicate")) expect(f!.invoice!.findings.filter((x) => /^(?:possible_)?duplicate$/.test(x)), "sent twice: for certain or as it seems, by what this seed draws").not.toEqual([]);
    }
  }, 120_000);

  it("a number an earlier bill has already: the second one is blocked, so its bill under a new number is the only one of the two that can be paid", async () => {
    const T = await c.tenant("planner-numbers", { sandbox: true }), of = (r: { json: { filed: Filed[] } }) => r.json.filed[0]!.invoice!;
    // The one on the 8th and the other a day later both draw BER-2026-0966, for two amounts (looked for among thousands, 30 Dec 2026).
    const now = c.clock.now; c.clock.now = new Date("2026-11-08T12:00:00Z");
    expect((await ask({ pack: "mixed", n: 10, seed: "p20261108-805" }, T)).status).toBe(201);
    c.clock.now = new Date("2026-11-09T12:00:00Z");
    const plan = (await ask({ pack: "month_end", n: 5, plan: true, seed: "mine-1" }, T)).json.plan as PlannedInvoice[], copy = plan.find((x) => x.after !== null)!;
    const first = of(await ask({ pack: "month_end", n: 5, seed: "mine-1", at: copy.after! }, T) as never), again = of(await ask({ pack: "month_end", n: 5, seed: "mine-1", at: copy.k }, T) as never);
    expect([first.status, first.findings.includes("duplicate")]).toEqual(["blocked", true]); expect(again.status).toBe("ready");
    c.clock.now = now;
  }, 60_000);

  it("asked twice, also at the same moment, it is the same invoice, filed and counted once", async () => {
    const p = await ask({ pack: "mixed", n: 5, plan: true }), body = { pack: "mixed", n: 5, seed: p.json.seed as string, at: 1 }, before = await made(), had = (await views()).length;
    const two = await Promise.all([ask(body), ask(body)]), again = await ask(body);
    for (const r of [...two, again]) expect(r.status).toBe(201);
    const filed = [...two, again].map((r) => (r.json.filed as Filed[])[0]!);
    expect(new Set(filed.map((f) => f.invoice?.id)).size, JSON.stringify(filed)).toBe(1);
    expect([(await views()).length - had, (await made()) - before]).toEqual([1, 1]);
  }, 60_000);

  it("one trap, or one ordinary invoice, is planned and filed the same way", async () => {
    const p = await ask({ pack: "fraud_week", n: 1, trap: "duplicate", plan: true }), of = { pack: "fraud_week", n: 1, trap: "duplicate", seed: p.json.seed as string };
    expect((p.json.plan as PlannedInvoice[]).map((x) => x.after)).toEqual([null, 1]);
    expect(((await ask({ ...of, at: 1 })).json.filed as Filed[])[0]!.scenario).toBe("clean");
    expect(((await ask({ ...of, at: 2 })).json.filed as Filed[])[0]!.invoice!.findings.filter((x) => /^(?:possible_)?duplicate$/.test(x)), "sent twice: for certain or as it seems, by what this seed draws").not.toEqual([]);
    expect((await ask({ ...of, at: 3 })).status).toBe(400);
  }, 60_000);

  it("asked beside each other, the read model holds all of them once the last has answered", async () => {
    const p = await ask({ pack: "month_end", n: 4, plan: true }), of = { pack: "month_end", n: 4, seed: p.json.seed as string };
    const out = await Promise.all((p.json.plan as PlannedInvoice[]).map((x) => ask({ ...of, at: x.k })));
    const ids = out.map((r) => (r.json.filed as Filed[])[0]!.invoice!.id);
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(await c.env.sql.first("SELECT id FROM invoices WHERE tenant_id = ? AND id = ?", [A.id, id]), id).toBeTruthy();
  }, 60_000);

  it("a typed invoice's answer names its document the way the events do", async () => {
    const r = await c.req("POST", "/v1/sandbox/invoices", { key: A.key, body: { supplier: { name: "Made Up Paper", iban: TEST_IBANS[0]!.iban }, invoice_no: "MP-1", issue_date: "2026-11-01", due_date: "2026-12-31", lines: [{ description: "Paper", quantity: 2, unit_price: "40.00" }], made_up: true } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.doc).toBe((r.json.invoice as { doc_sha256: string }).doc_sha256.slice(0, 16)); expect(r.json.doc).toMatch(/^[0-9a-f]{16}$/);
  }, 30_000);

  it("refuses a number outside the pack, both at once, a number without its seed, a plan that is over, and an ordinary company", async () => {
    const before = await made(), body = { pack: "mixed", n: 5, seed: "x" };
    expect((await ask({ ...body, at: 6 })).json.code).toBe("not_in_pack");
    for (const bad of [{ ...body, at: 0 }, { ...body, at: 26 }, { ...body, at: 1.5 }, { ...body, at: 1, plan: true }, { ...body, plan: false }, { pack: "mixed", n: 5, at: 1 }]) expect((await ask(bad)).status, JSON.stringify(bad)).toBe(400);
    const old = await ask({ ...body, seed: "p20200101-x", at: 1 });
    expect([old.status, old.json.code]).toEqual([409, "plan_over"]);
    for (const o of [{ plan: true }, { seed: "x", at: 1 }]) expect((await ask({ pack: "mixed", n: 5, ...o }, B)).json.code).toBe("not_sandbox");
    expect(await made()).toBe(before);
  }, 30_000);

  // 29 Dec 2026: the page shows the paper itself while it is read (GET /v1/sandbox/document).
  const paper = async (q: Record<string, string | number | undefined>, t = A) => {
    const r = await handle(new Request(`${ORIGIN}/v1/sandbox/document?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]))}`, { headers: { authorization: `Bearer ${t.key}` } }), c.env), pdf = r.headers.get("content-type") === "application/pdf";
    return { status: r.status, bytes: pdf ? new Uint8Array(await r.arrayBuffer()) : new Uint8Array(), json: pdf ? {} : (await r.json()) as { code?: string } };
  };
  const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
  it.each([{ pack: "mixed", n: 10 }, { pack: "fraud_week", n: 1, trap: "duplicate" }, { pack: "mixed", n: 1, one: "big" }] as const)("$pack $n: each paper is, byte for byte, the document that is filed; asking for it files and counts nothing", async (of) => {
    const p = await ask({ ...of, plan: true }), plan = p.json.plan as PlannedInvoice[], seed = p.json.seed as string, before = [await made(), (await views()).length, await newest()];
    const papers: string[] = [];
    for (const x of plan) { const r = await paper({ ...of, seed, at: x.k }); expect([r.status, Buffer.from(r.bytes.subarray(0, 5)).toString()]).toEqual([200, "%PDF-"]); papers.push(sha(r.bytes)); }
    expect([await made(), (await views()).length, await newest()]).toEqual(before);
    expect(new Set(papers).size).toBe(plan.length);
    for (const x of plan) { const f = ((await ask({ ...of, seed, at: x.k })).json.filed as Filed[])[0]!; expect((await c.env.engine!(A.id).invoice(f.invoice!.id))!.doc_sha256, x.key).toBe(papers[x.k - 1]); }
  }, 120_000);

  it("a paper is only a sandbox company's own: refused to an ordinary one, and another company gets its own name on it, never this one's", async () => {
    const seed = (await ask({ pack: "mixed", n: 5, plan: true })).json.seed as string, q = { pack: "mixed", n: 5, seed, at: 1 };
    const no = await paper(q, B); expect([no.status, no.json.code]).toEqual([403, "not_sandbox"]);
    expect((await c.req("GET", `/v1/sandbox/document?pack=mixed&n=5&seed=${seed}&at=1`, {})).status).toBe(401);
    const other = await c.tenant("paper-other", { sandbox: true }), mine = (await pdfText((await paper(q)).bytes)).text, theirs = (await pdfText((await paper(q, other)).bytes)).text;
    expect(mine).toContain("planner test company"); expect(theirs).toContain("paper-other test company"); expect(theirs).not.toContain("planner");
  }, 60_000);

  it("no paper for a pack that does not exist, a number outside it, no seed, a word it does not know, or a plan that is over", async () => {
    const q = { pack: "mixed", n: 5, seed: "x", at: 1 };
    for (const bad of [{ ...q, pack: "nothing" }, { ...q, n: 26 }, { ...q, at: 0 }, { ...q, at: 1.5 }, { ...q, seed: "../x y" }, { ...q, trap: "none" }, { ...q, tenant: B.id }, { pack: "mixed", n: 5, at: 1 }, { pack: "mixed", n: 5, seed: "x" }]) { const r = await paper(bad); expect(r.status, JSON.stringify(bad)).toBe(400); }
    expect((await paper({ ...q, at: 6 })).json.code).toBe("not_in_pack");
    const old = await paper({ ...q, seed: "p20200101-x" }); expect([old.status, old.json.code]).toEqual([409, "plan_over"]);
  }, 30_000);

  it("past the month's practice invoices nothing is filed, and a plan still shows", async () => {
    const shift = (n: number) => c.env.sql.run("UPDATE intake_counts SET n = n + ? WHERE tenant_id = ? AND channel = 'generated'", [n, A.id]);
    await shift(100_000);
    const p = await ask({ pack: "mixed", n: 2, plan: true }), had = (await views()).length;
    expect(p.status).toBe(200);
    const r = await ask({ pack: "mixed", n: 2, seed: p.json.seed as string, at: 1 });
    expect([r.status, r.json.code]).toEqual([429, "invoice_quota"]); expect((await views()).length).toBe(had);
    await shift(-100_000);
  }, 30_000);

  it("a plan counts as one asking of the hour, as a pack does; one at a time has its own, wider count", async () => {
    const spend = async (bucket: string, n: number) => { for (let i = 0; i < n; i++) await withinRate(c.env.sql, bucket, c.clock.now, { windowSec: 3600, max: 1e9 }); };
    const seed = (await ask({ pack: "mixed", n: 1, plan: true })).json.seed as string;
    await spend(`generate:${A.id}`, PACKS_PER_HOUR);
    expect((await ask({ pack: "mixed", n: 1, plan: true })).status).toBe(429); expect((await ask({ pack: "mixed", n: 1 })).status).toBe(429);
    expect((await ask({ pack: "mixed", n: 1, seed, at: 1 })).status).toBe(201);
    await spend(`generate-one:${A.id}`, ONES_PER_HOUR);
    expect((await ask({ pack: "mixed", n: 1, seed, at: 1 })).status).toBe(429);
    expect((await paper({ pack: "mixed", n: 1, seed, at: 1 })).status).toBe(200);
    await spend(`practice-document:${A.id}`, ONES_PER_HOUR);
    expect((await paper({ pack: "mixed", n: 1, seed, at: 1 })).status).toBe(429);
  }, 30_000);
});
