// Practice invoices filed beside each other (24 Dec 2026, the owner: "de 10 invoices created duurt echt ontzettend
// lang"): what Purser made itself for a sandbox company is read together; everything else, every payment among them,
// stays strictly one at a time, and a copy is held whichever of the two is ready first.
import { describe, expect, it } from "vitest";
import { inLanes, GENERATE_LANES } from "../cloud/src/sandboxRoutes.js";
import { PILOT_CLAUDE_CAPS, PILOT_INFLIGHT_EACH } from "../cloud/src/pilotReads.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { useDocStore } from "../src/ap/docStore.js";
import type { Asker } from "../src/ap/read.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { audit, verifyAuditChain } from "../src/audit/log.js";
import { isTestIban } from "../src/config/testIbans.js";
import { openDb } from "../src/db/open.js";
import { ActVerifier, memoryActStore } from "../src/engine/awxActions.js";
import type { ClaudeAccess } from "../src/engine/budget.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { generateBatch, type SandboxInvoice } from "../src/sandbox/generator.js";

const guard: ActGuard = { blocked: async () => "off in this test: the simulated bank pays", sendable: async () => undefined, spend: async () => {}, release: async () => {} };
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** An engine whose stand-in Claude takes `ms` per action and says how many were open at once, and what each settled to. */
async function company(ms: (n: number) => number, o: { sandbox?: boolean; busy?: () => boolean; feed?: (db: import("../src/db/open.js").DB) => Promise<void> } = {}) {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>(), seen = { open: 0, most: 0, log: [] as string[], settled: [] as number[], spare: 0 };
  useDocStore(db, { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! });
  const rail = new RoutedRail(new FakeAirwallex() as unknown as Rails3, new FakeAirwallex() as unknown as Rails3, memoryActStore(), guard);
  let n = 0;
  const claude: ClaudeAccess = {
    reserve: async (r) => {
      // As the cloud's does (claudeAccess.ts): while every turn is taken it asks again, and a reason from stop() ends the wait.
      while (o.busy?.()) { const why = await r?.stop?.(); if (why) return { ok: false, reason: why }; await wait(5); }
      if (r?.spare) { seen.spare++; expect(seen.open, "the Payer early waits for the group").toBe(0); return { ok: false, reason: "busy" }; }
      const task = (r?.task ?? "").split(":")[0]!;
      seen.open++; seen.most = Math.max(seen.most, seen.open); seen.log.push(`start ${task}`);
      return { ok: true, reservation: { micros: 500_000, settle: async (m) => { seen.open--; seen.settled.push(m); seen.log.push(`end ${task}`); } } };
    },
    reader: (d, budget): Asker => {
      const mine = ++n; let first = true;
      return { ask: async (a: Parameters<Asker["ask"]>[0], fallback: Parameters<Asker["ask"]>[1]) => {
        if (first) { first = false; await wait(ms(mine)); }
        budget.spend(1_000); audit(d, "system", "claude.read", (a as { task: string }).task, { cost_usd_micros: 1_000 });
        return parserOnly.ask(a, fallback);
      } } as Asker;
    },
    agents: () => null,
    status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never, claude, earlyPayer: true,
    payeeVerifier: () => new ActVerifier(Object.assign(new FakePayeeNames(), { confirmAll: true }), guard, () => undefined), ...(o.sandbox === false ? {} : { sandbox: { ibanAllowed: isTestIban } }),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: o.feed ?? null, samples: SAMPLES,
  });
  await host.seed();
  seen.most = 0; seen.log.length = 0; seen.settled.length = 0;
  return { db, host, seen };
}
const batch = (n: number, seed = "beside") => generateBatch({ seed, pack: "mixed", n, today: "2026-12-24" }).filter((i) => i.scenario !== "duplicate").map((i) => ({ ...i, email: null }));
const file = (h: EngineHost, i: SandboxInvoice) => h.fileSandbox(i, undefined, undefined, true);

describe("practice invoices filed beside each other", () => {
  it("are read at the same time, each with its own number, its own cost and an unbroken audit chain", async () => {
    const { db, host, seen } = await company((k) => 40 + (k % 3) * 30), xs = batch(8);
    const out = await Promise.all(xs.map((i) => file(host, i)));
    expect(seen.most).toBeGreaterThan(1);
    const ids = out.map((x) => x.invoice!.id);
    expect(new Set(ids).size).toBe(xs.length);
    out.forEach((x, k) => expect(x.invoice!.invoice_no).toBe(xs[k]!.invoiceNo));
    // Three or four calls each, a thousand a call: never what the others spent meanwhile.
    expect(seen.settled).toHaveLength(xs.length);
    for (const m of seen.settled) expect(m).toBeLessThanOrEqual(5_000);
    expect(verifyAuditChain(db).ok).toBe(true);
    await host.earlySettled();
    expect(seen.spare).toBe(out.filter((x) => x.invoice!.payable).length);
  }, 30_000);

  it("a document of the company's own, a typed one and one an agent wrote down are never beside another", async () => {
    const { host, seen } = await company(() => 40), xs = batch(3, "own");
    await Promise.all(xs.map((i) => host.fileSandbox(i)));
    expect(seen.most).toBe(1);
    const more = batch(2, "expected");
    const shas = [] as string[]; for (const i of more) shas.push((await host.sandboxDocument(i)).sha256);
    await Promise.all(more.map((i, k) => host.fileSandbox(i, undefined, shas[k], true)));
    expect(seen.most).toBe(1);
    // A company that is no sandbox has no practice invoices: one at a time there too.
    const real = await company(() => 40, { sandbox: false });
    await Promise.all(batch(3, "real").map((i) => file(real.host, i)));
    expect(real.seen.most).toBe(1);
  }, 30_000);

  it("an action asked meanwhile starts only when the whole group has ended, and before what is filed after it", async () => {
    const { host, seen } = await company(() => 60), [a, b, own, later] = batch(6, "queue");
    const both = [file(host, a!), file(host, b!)];
    const mine = host.fileSandbox(own!), after = file(host, later!);
    await Promise.all([...both, mine, after]);
    expect(seen.log.filter((x) => x.startsWith("start"))).toEqual(["start engine.practice", "start engine.practice", "start engine.upload", "start engine.practice"]);
    const at = seen.log.indexOf("start engine.upload");
    expect(seen.log.slice(0, at).filter((x) => x === "end engine.practice")).toHaveLength(2);
    expect(seen.log[at + 1]).toBe("end engine.upload");
  }, 30_000);

  it("two copies at once: one is ready and the other held, whichever is read first", async () => {
    for (const slow of [1, 2]) {
      const { host, seen } = await company((k) => (k === slow ? 120 : 10));
      const one = batch(9, "copy").find((i) => i.scenario === "clean" && !i.expect.held)!, two: SandboxInvoice = { ...one, key: "copy-2", invoiceNo: `${one.invoiceNo}A` };
      const out = await Promise.all([file(host, one), file(host, two)]);
      expect(seen.most).toBe(2);
      expect(out.filter((x) => x.invoice!.payable), `slow ${slow}`).toHaveLength(1);
      expect(out.find((x) => !x.invoice!.payable)!.invoice!.findings.map((f) => f.code)).toContain("possible_duplicate");
    }
  }, 30_000);

  it("the very same file twice at once: one invoice, and the other is told it was already filed", async () => {
    const { db, host } = await company((k) => (k === 1 ? 120 : 10));
    const one = batch(9, "same").find((i) => i.scenario === "clean" && !i.expect.held)!;
    const out = await Promise.allSettled([file(host, one), file(host, one)]);
    expect(out.map((x) => x.status)).toEqual(["fulfilled", "fulfilled"]);
    expect((db.prepare("SELECT COUNT(*) AS n FROM ap_invoices").get() as { n: number }).n).toBe(1);
  }, 30_000);

  it("an emergency stop does not wait until the invoice before it gets a turn at Claude", async () => {
    let busy = false;
    const { host, db } = await company(() => 10, { busy: () => busy }), [a] = batch(3, "stop");
    busy = true;
    const mine = host.fileSandbox(a!);
    const waits = await Promise.race([mine.then(() => "filed"), wait(300).then(() => "waits")]);
    expect(waits, "no stop asked: it waits for its turn").toBe("waits");
    const asked = await Promise.race([host.emergencyStop(true), wait(5_000).then(() => null)]);
    expect(asked, "the stop is asked with every turn still taken").toMatchObject({ ok: true });
    expect((await mine).kind).toBe("invoice");
    expect(JSON.parse((db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'claude.capped' ORDER BY seq DESC LIMIT 1").get() as { p: string }).p)).toMatchObject({ reason: "busy" });
  }, 30_000);

  it("one that fails does not stop the queue: the next action still runs", async () => {
    const { host } = await company(() => 10), [a, b, c] = batch(4, "fails");
    const bad = file(host, { ...a!, supplier: null as never });
    const good = file(host, b!);
    await expect(bad).rejects.toThrow();
    expect((await good).invoice).toBeTruthy();
    expect((await host.fileSandbox(c!)).invoice).toBeTruthy();
  }, 30_000);
});

describe("practice invoices filed one at a time, in three lanes (POST /v1/sandbox/generate { at })", () => {
  it("the fastest answers before the slowest ends, the next starts then, and the last one feeds the read model once for all", async () => {
    let told: string[] = [], feeds = 0;
    const { host, seen } = await company((k) => [2500, 60, 250, 60][k - 1] ?? 10, { feed: async (d) => { feeds++; told = (d.prepare("SELECT invoice_no AS n FROM ap_invoices").all() as { n: string }[]).map((r) => r.n); } });
    const xs = batch(6, "rolling").slice(0, 4), log: string[] = [];
    feeds = 0;
    // As the route does for each: filed, then the read model, unless others are still being read.
    await inLanes([0, 1, 2, 3], 3, () => [], async (k) => { log.push(`asked ${k}`); await file(host, xs[k]!); await host.syncBeside(); log.push(`answered ${k}`); });
    expect(log.indexOf("answered 1")).toBeLessThan(log.indexOf("answered 0")); expect(log.indexOf("asked 3")).toBe(log.indexOf("answered 1") + 1);
    expect(log.at(-1)).toBe("answered 0"); expect(log.indexOf("answered 3")).toBeLessThan(log.indexOf("answered 0"));
    expect(seen.most).toBe(3); expect(feeds).toBe(1);
    expect(told.sort()).toEqual(xs.map((x) => x.invoiceNo).sort());
    // The Payers early only then (the reserve above holds that none is asked while one is still read).
    await host.earlySettled();
    expect(seen.spare).toBeGreaterThan(0);
  }, 30_000);

  it("an action asked meanwhile keeps its place: it runs before what is filed after it, and the read model is fed after both", async () => {
    let feeds = 0;
    const { host, seen } = await company((k) => (k === 1 ? 200 : 20), { feed: async () => { feeds++; } }), [a, b, own, later] = batch(6, "place");
    feeds = 0;
    const one = (i: SandboxInvoice) => file(host, i).then(() => host.syncBeside());
    const first = [one(a!), one(b!)], mine = host.fileSandbox(own!), after = one(later!);
    await Promise.all([...first, mine, after]);
    expect(seen.log.filter((x) => x.startsWith("start"))).toEqual(["start engine.practice", "start engine.practice", "start engine.upload", "start engine.practice"]);
    expect(seen.log[seen.log.indexOf("start engine.upload") + 1]).toBe("end engine.upload");
    expect(feeds).toBe(1);
  }, 30_000);
});

describe("the lanes of one request (cloud/src/sandboxRoutes.ts)", () => {
  it("are fewer than the Claude actions the pilots may have open together, and no more than one company may have", () => {
    expect(GENERATE_LANES).toBeLessThanOrEqual(PILOT_INFLIGHT_EACH);
    expect(GENERATE_LANES).toBeLessThan(PILOT_CLAUDE_CAPS.max_inflight);
  });
  it("run each item once, at most so many at a time, and an item only after what it waits for", async () => {
    const log: string[] = []; let open = 0, most = 0;
    await inLanes([1, 2, 3, 4, 5, 6], 3, (x) => (x === 3 ? [1, 2] : []), async (x) => { open++; most = Math.max(most, open); log.push(`s${x}`); await wait(x === 1 ? 40 : 5); log.push(`e${x}`); open--; });
    expect(most).toBe(3);
    expect(log.filter((x) => x.startsWith("s")).map((x) => x.slice(1)).sort()).toEqual(["1", "2", "3", "4", "5", "6"]);
    expect(log.indexOf("s3")).toBeGreaterThan(Math.max(log.indexOf("e1"), log.indexOf("e2")));
  });
  it("stop at the first failure, which is thrown once the open ones have ended", async () => {
    const ran: number[] = []; let ended = 0;
    await expect(inLanes([1, 2, 3, 4, 5], 2, () => [], async (x) => { ran.push(x); await wait(x === 1 ? 5 : 25); if (x === 1) throw new Error("no"); ended++; })).rejects.toThrow("no");
    expect(ran).toEqual([1, 2]);
    expect(ended).toBe(1);
  });
});
