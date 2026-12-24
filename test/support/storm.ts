// The storm: Purser Cloud's real engine object (cloud/src/engine/object.ts) for several companies at once, under a random
// but repeatable plan of steps: bills, payments, batches, files for the own bank, signatures (right, replayed, over other
// terms, by the wrong person), cancels, retries, stops, alarms, clock jumps, crashes at any call that leaves the object,
// a bank that answers late, wrongly or never, and ledgers restored from an earlier copy. After every step the promises of
// docs/assurance.md are checked against what this file itself wrote down: the true bills, every signature a phone made,
// and what reached the bank. Nothing of the engine is asked whether it did well.
//
// A plan is a list of plain steps made from a seed (planOf), so a failure is shrunk by leaving steps out (shrink).
// test/storm.test.ts runs a few seeds; STORM_SEEDS=from-to, STORM_STEPS and STORM_MODE run more. Test money only; no network.
import { AsyncLocalStorage } from "node:async_hooks";
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { vi } from "vitest";
import type { EngineApi } from "../../cloud/src/engine/api.js";
import type { EngineAnswer } from "../../cloud/src/engine/object.js";
import type { D1Like } from "../../cloud/src/store.js";
import type { GatewayAnswer, GatewayPort, GatewayRequest } from "../../src/airwallex/gateway.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { pdfOf } from "../fakes/pdf.js";
import { sqliteDoStorage } from "./doStorage.js";
import { seedCleanSanctionsListSync } from "./sanctionsCloud.js";

export const RP = "cloud.test", ORIGIN = `https://${RP}`;
export const T0 = new Date("2026-12-22T09:00:00Z");
const SUPPLIER = "Zeeland Verpakkingen B.V.", IBAN = "NL91ABNA0417164300", OTHER_IBAN = "NL20INGB0001234567";
/** test: a test run's own rules; secure: what a new company starts with; plain: test, and the signed audit checkpoints are started afresh after a restore (they refuse to pay from a restored ledger; so the guards behind them are asked). */
export type Mode = "test" | "secure" | "plain";
export const COMPANIES = ["t_stormalpha01", "t_stormbravo02"] as const;

// ---- A repeatable plan ------------------------------------------------------------------------------------------------

export type Op =
  | "bill" | "pay" | "ownbank" | "batch" | "approve" | "confirm" | "cancel" | "retry" | "release" | "sync" | "stop" | "start"
  | "alarm" | "clock" | "crash" | "crashAt" | "copy" | "restore" | "fault" | "d1fault" | "settle" | "cross" | "file" | "donotpay" | "switch";
/** `with`: starts together with the step after it. `r`: its own random numbers, so leaving a step out moves no other. */
export interface Step { op: Op; co: number; r: [number, number, number]; with?: boolean }

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const WEIGHTS: [Op, number][] = [
  ["bill", 12], ["pay", 16], ["ownbank", 3], ["batch", 4], ["approve", 24], ["confirm", 8], ["cancel", 2], ["retry", 7], ["release", 2], ["sync", 5],
  ["stop", 1], ["start", 4], ["alarm", 8], ["clock", 7], ["crash", 3], ["crashAt", 7], ["copy", 2], ["restore", 1.5], ["fault", 11], ["d1fault", 1],
  ["settle", 1], ["cross", 1], ["file", 3], ["donotpay", 1], ["switch", 0.7],
];
export function planOf(seed: number, steps: number): Step[] {
  const next = rng(seed), total = WEIGHTS.reduce((s, w) => s + w[1], 0);
  return Array.from({ length: steps }, () => {
    let x = next() * total;
    const op = WEIGHTS.find((w) => (x -= w[1]) < 0)?.[0] ?? "sync";
    return { op, co: next() < 0.65 ? 0 : 1, r: [next(), next(), next()], ...(next() < 0.35 ? { with: true } : {}) } as Step;
  });
}

// ---- The bank ---------------------------------------------------------------------------------------------------------

export interface BankTransfer { id: string; request_id: string; status: string; transfer_amount: string; transfer_currency: string; beneficiary_id: string; metadata: { approval_sha256?: string }; co: string; step: number; at: number }
type Fault = "lost_after" | "lost_before" | "late" | "hang" | "busy" | "error" | "wrong_amount" | "lag" | "refused";
const FAULTS: Fault[] = ["lost_after", "lost_after", "lost_before", "late", "late", "hang", "busy", "error", "wrong_amount", "lag", "refused"];
interface Batch { id: string; request_id: string; status: string; metadata: Record<string, string>; co: string; items: { id: string; request_id: string; status: string; transfer_id: string | null; body: Record<string, unknown> }[] }

/** Airwallex's REST API as Purser uses it: a request id makes one object, ever; answers get lost, come late or lie. */
export class StormBank {
  transfers: BankTransfer[] = [];
  beneficiaries: { id: string; transfer_methods: string[]; beneficiary: { company_name?: string; bank_details?: { iban?: string } } }[] = [];
  batches: Batch[] = [];
  /** What goes wrong next: with a call that moves money, and with a look-up. */
  faults: { money: Fault[]; read: Fault[] } = { money: [], read: [] };
  /** Creates the bank took in and has not carried out yet. */
  late: { run: () => void; after: number }[] = [];
  hung: ((e: Error) => void)[] = [];
  /** Sends of a request id that was sent before. */
  resent = 0;
  lateMade = 0;
  /** How many calls later a late payout is carried out. */
  lateBy = 1;
  creates: { co: string; request_id: string; step: number }[] = [];
  onMoney: (t: BankTransfer) => void = () => undefined;
  /** Told of every call as it arrives, before the bank does anything. */
  onAsk: (co: string, r: GatewayRequest) => void = () => undefined;
  /** Only for the storm's own check: a bank that carries out a request id as often as it is sent, so a second send shows. */
  forgetful = false;
  private n = 0;
  constructor(private readonly stepNow: () => number) {}

  id(kind: string): string { return `${kind}0000-0000-4000-8000-${String(++this.n).padStart(12, "0")}`; }
  /** A calm bank: what was late is carried out, whoever still waited is told the line dropped. */
  calm(): void { this.faults = { money: [], read: [] }; this.wake(); for (const l of this.late.splice(0)) l.run(); }
  wake(): void { for (const h of this.hung.splice(0)) h(new Error("network connection lost")); }

  private make(co: string, body: Record<string, unknown>, asked = { step: this.stepNow(), at: Date.now() }): BankTransfer | null {
    if (!this.forgetful && this.transfers.some((t) => t.request_id === body.request_id)) return null;
    const t: BankTransfer = { id: this.id("7a3f"), request_id: String(body.request_id), status: "PROCESSING", transfer_amount: String(body.transfer_amount), transfer_currency: String(body.transfer_currency), beneficiary_id: String(body.beneficiary_id), metadata: (body.metadata ?? {}) as BankTransfer["metadata"], co, ...asked };
    this.transfers.push(t);
    this.onMoney(t);
    return t;
  }
  port(co: string): GatewayPort { return { call: (r) => this.call(co, r) }; }

  private async call(co: string, r: GatewayRequest): Promise<GatewayAnswer> {
    this.onAsk(co, r);
    for (const l of [...this.late]) if (--l.after <= 0) { this.late.splice(this.late.indexOf(l), 1); l.run(); }
    const ok = (json: unknown): GatewayAnswer => structuredClone({ ok: true as const, status: 200, json });
    const no = (status: number, code: string | null, ambiguous = false): GatewayAnswer => ({ ok: false, status, code, trace_id: null, ...(ambiguous ? { ambiguous: true as const } : {}) });
    const body = structuredClone((r.body ?? {}) as Record<string, unknown>);
    const key = `${r.method} ${r.path}`;
    const money = key === "POST /transfers/create" || /^POST \/batch_transfers\/([^/]+\/)?(create|submit|add_items)$/.test(key);
    const read = key === "GET /transfers" || /^GET \/transfers\//.test(key) || key === "GET /batch_transfers";
    const f = money ? this.faults.money.shift() : read ? this.faults.read.shift() : undefined;
    if (f === "busy") return no(429, "too_many_requests");
    if (f === "error") return no(502, null, r.method === "POST");
    if (f === "lost_before") return no(504, null, r.method === "POST");
    if (f === "refused" && money) return no(400, "validation_failed");
    if (key === "POST /transfers/create") {
      this.creates.push({ co, request_id: String(body.request_id), step: this.stepNow() });
      if (this.creates.filter((k) => k.request_id === body.request_id).length > 1) this.resent++;
      if (f === "late") { const asked = { step: this.stepNow(), at: Date.now() }; this.late.push({ run: () => { this.lateMade++; this.make(co, body, asked); }, after: this.lateBy }); return no(504, null, true); }
      const t = this.make(co, body);
      if (f === "hang") return new Promise<never>((_r, reject) => { this.hung.push(reject); });
      if (f === "lost_after") return no(504, null, true);
      return t ? ok(this.view(t)) : no(400, "duplicate_request_id");
    }
    if (f === "hang" && read) return new Promise<never>((_r, reject) => { this.hung.push(reject); });
    const out = this.answer(co, key, r, body, ok, no);
    if (f === "lost_after" && r.method === "POST") return no(504, null, true);
    if (f === "lag" && key === "GET /transfers") return ok({ has_more: false, items: [] });
    if (f === "wrong_amount" && out.ok && read) {
      const wrong = (t: { transfer_amount?: string }) => { if (t.transfer_amount) t.transfer_amount = (Number(t.transfer_amount) + 1).toFixed(2); };
      const j = out.json as { items?: { transfer_amount?: string }[]; transfer_amount?: string };
      j.items?.forEach(wrong); wrong(j);
    }
    return out;
  }
  private view(t: BankTransfer) { const { co: _c, step: _s, at: _a, ...x } = t; return x; }
  private answer(co: string, key: string, r: GatewayRequest, body: Record<string, unknown>, ok: (j: unknown) => GatewayAnswer, no: (s: number, c: string | null) => GatewayAnswer): GatewayAnswer {
    switch (key) {
      case "POST /beneficiaries/schema": return ok({ schema: {} });
      case "POST /beneficiaries/validate": return ok({});
      case "POST /beneficiaries/verify_account": return ok({ code: "VERIFIED", details: { account_name_match_result: "FULL_MATCH", resolved_account_name: (body.bank_details as { account_name?: string } | undefined)?.account_name ?? null } });
      case "POST /beneficiaries/create": { const b = { id: this.id("4b1e"), transfer_methods: body.transfer_methods as string[], beneficiary: body.beneficiary as object }; this.beneficiaries.push(b); return ok({ id: b.id }); }
      case "GET /beneficiaries": return ok({ has_more: false, items: this.beneficiaries });
      case "GET /balances/current": return ok(["EUR", "USD"].map((currency) => ({ currency, available_amount: 5_000_000, pending_amount: 0, reserved_amount: 0 })));
      case "GET /transfers": return ok({ has_more: false, items: this.transfers.filter((t) => t.request_id === r.query?.request_id).map((t) => this.view(t)) });
      case "GET /batch_transfers": return ok({ items: this.batches.filter((b) => b.request_id === r.query?.request_id).map((b) => this.batch(b)) });
      case "POST /batch_transfers/create": {
        if (this.batches.some((b) => b.request_id === body.request_id)) return no(400, "batch_request_id_duplicate");
        const b: Batch = { id: this.id("ba7c"), request_id: String(body.request_id), status: "DRAFTING", metadata: body.metadata as Record<string, string>, co, items: [] };
        this.batches.push(b);
        return ok(this.batch(b));
      }
    }
    const move = /^POST \/simulation\/transfers\/([^/]+)\/transition$/.exec(key);
    const one = this.transfers.find((t) => t.id === (move?.[1] ?? /^GET \/transfers\/([^/]+)$/.exec(key)?.[1]));
    if (one) { if (move && !["PAID", "FAILED"].includes(one.status)) one.status = String(body.next_status); return ok(this.view(one)); }
    const m = /^(GET|POST) \/batch_transfers\/([^/]+)(?:\/(\w+))?$/.exec(key);
    const b = this.batches.find((x) => x.id === m?.[2]);
    if (!m || !b) return no(404, "not_found");
    if (m[3] === "items") return ok({ items: b.items.map((i) => ({ id: i.id, request_id: i.request_id, status: i.status, transfer_id: i.transfer_id, errors: [], transfer_draft: i.transfer_id ? null : { ...i.body, fee_amount: 0, fee_currency: "EUR", amount_payer_pays: i.body.transfer_amount } })) });
    if (m[1] === "GET") return ok(this.batch(b));
    if (b.status !== "DRAFTING") return no(400, "invalid_status");
    if (m[3] === "add_items") for (const i of body.items as Record<string, unknown>[]) { if (!b.items.some((x) => x.request_id === i.request_id)) b.items.push({ id: this.id("b17e"), request_id: String(i.request_id), status: "VALIDATED", transfer_id: null, body: i }); }
    if (m[3] === "delete") b.status = "CANCELLED";
    if (m[3] === "submit") {
      this.creates.push({ co, request_id: b.request_id, step: this.stepNow() });
      b.status = "BOOKED";
      // A line whose request id the bank already used is refused on its own, as its own duplicate.
      for (const i of b.items) { const t = this.make(co, i.body); i.status = t ? "BOOKED" : "FAILED"; i.transfer_id = t?.id ?? null; }
    }
    return ok(this.batch(b));
  }
  private batch(b: Batch) {
    const total = b.items.reduce((s, i) => s + Number(i.body.transfer_amount), 0);
    return { id: b.id, request_id: b.request_id, status: b.status, short_reference_id: "B1", total_item_count: b.items.length, valid_item_count: b.items.length, metadata: b.metadata,
      quote_summary: { expires_at: new Date(Date.now() + 900_000).toISOString(), quotes: b.items.length ? [{ amount_payer_pays: total.toFixed(2), fee_amount: 0, fee_currency: "EUR", source_currency: "EUR", transfer_currency: "EUR" }] : [] } };
  }
}

// ---- A company: its object, its storage, its people ----------------------------------------------------------------------

type V = string | number | null;
interface Life { dead: boolean; killed: Promise<void>; kill: () => void; raw: Database.Database; until: number; before: boolean }
interface TestObject { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer>; alarm(): Promise<void> }
interface Person { id: string; key: FakeAuthenticator }
/** A bill as it truly is: what the supplier sent, and the most it is ever owed. `bad`: a copy or another account; never payable as it stands. */
interface Bill { no: string; cents: number; iban: string; text: string; root: string }
interface Prop { id: string; terms_sha256: string; challenge: string; status: string; kind: string }
interface Company {
  id: string; tag: string; image: Buffer; life: Life; obj: TestObject; alarm: number | null; people: Person[]; bills: Bill[]; invoices: string[]; props: string[];
  copies: Buffer[]; restored: boolean; stopStep: number | null; signed: Map<string, Set<string>>; credentials: { sha: string; person: string; credential: unknown }[];
  cancelled: Map<string, number>; windowEnds: Map<string, number>; files: Map<string, string>; n: number;
}
export interface Seeded { mode: Mode; db: Buffer; bank: Pick<StormBank, "transfers" | "beneficiaries">; companies: { id: string; tag: string; image: Buffer; alarm: number | null; people: Person[] }[]; now: number }

export class Broken extends Error { constructor(readonly promise: string, detail: string) { super(`${promise}: ${detail}`); } }

let counter = 1000;
/** To the code of an object that is gone every call fails, so it lets go of what this process shares; it can act on nothing any more. */
const gone = (): Error => new Error("this object is gone");
/** The ledger's name of an invoice is its number and its supplier ("AL-4501 · Zeeland ..."). */
const numberOf = (no: unknown): string => String(no).split(" · ")[0]!;
const eur = (c: number) => `€ ${Math.floor(c / 100).toLocaleString("en-US").replace(",", ".")},${String(c % 100).padStart(2, "0")}`;
const billText = (b: { no: string; cents: number; iban: string }, date = "09-11-2026") => {
  const net = Math.round(b.cents / 1.21);
  return `${SUPPLIER}\nBTW-nummer: NL123456789B01\nFactuur\nFactuurnummer: ${b.no}\nFactuurdatum: ${date}\nVervaldatum: 08-02-2027\nSubtotaal ${eur(net)}\nBTW 21% ${eur(b.cents - net)}\nTotaal te betalen ${eur(b.cents)}\nIBAN: ${b.iban.replace(/(.{4})/g, "$1 ").trim()}\nBIC: ${b.iban === IBAN ? "ABNANL2A" : "INGBNL2A"}\nBetalingskenmerk: ${b.no}`;
};

export class Storm {
  readonly db: Database.Database;
  readonly bank: StormBank;
  readonly companies: Company[] = [];
  readonly log: string[] = [];
  readonly stats: Record<string, number> = {};
  private step = 0;
  private readonly als = new AsyncLocalStorage<number>();
  private d1Fails = 0;
  broken: Broken | null = null;

  private constructor(readonly mode: Mode, db: Database.Database) {
    this.db = db;
    this.bank = new StormBank(() => this.als.getStore() ?? this.step);
    this.bank.onMoney = (t) => this.moneyLeft(t);
    this.bank.onAsk = (co, r) => {
      const b = r.body as { metadata?: { approval_sha256?: string }; items?: { metadata?: { approval_sha256?: string } }[] } | undefined;
      for (const sha of [b?.metadata?.approval_sha256, ...(b?.items ?? []).map((i) => i.metadata?.approval_sha256)]) if (sha) this.remember(this.companies.find((c) => c.id === co)!, sha);
    };
  }
  private count(k: string): void { this.stats[k] = (this.stats[k] ?? 0) + 1; }
  private fail(promise: string, detail: string): void { this.broken ??= new Broken(promise, detail); }

  // ---- Set-up, once per mode: two companies, each with two approvers and one supplier made at the bank by both of them.

  static async seed(mode: Mode): Promise<Seeded> {
    vi.setSystemTime(T0);
    const db = new Database(":memory:");
    for (const f of readdirSync("cloud/migrations").sort()) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    for (const [i, id] of COMPANIES.entries()) db.prepare("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', '2026-12-01')").run(id, `storm-${i}`, `Storm Company ${i}`);
    for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "2000000"], ["awx_act_global_cents_day", "20000000"]] as const) db.prepare("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, T0.toISOString());
    seedCleanSanctionsListSync(db);
    const s = new Storm(mode, db);
    for (const [i, id] of COMPANIES.entries()) {
      const c = s.company({ id, tag: i ? "BR" : "AL", image: new Database(":memory:").serialize(), alarm: null, people: ["u_owner", "u_second"].map((p) => ({ id: `${p}${i}`, key: new FakeAuthenticator() })) });
      await s.supplierOnFile(c);
    }
    return { mode, db: db.serialize(), bank: { transfers: [], beneficiaries: s.bank.beneficiaries }, now: Date.now(), companies: s.companies.map((c) => ({ id: c.id, tag: c.tag, image: c.life.raw.serialize(), alarm: c.alarm, people: c.people })) };
  }
  static from(w: Seeded): Storm {
    vi.setSystemTime(w.now);
    const s = new Storm(w.mode, new Database(w.db));
    s.bank.beneficiaries = structuredClone(w.bank.beneficiaries);
    for (const c of w.companies) s.company(c);
    return s;
  }
  private company(o: Seeded["companies"][number]): Company {
    const c = { ...o, bills: [], invoices: [], props: [], copies: [], restored: false, stopStep: null, signed: new Map(), credentials: [], cancelled: new Map(), windowEnds: new Map(), files: new Map(), n: 4500 } as unknown as Company;
    this.open(c, o.image);
    this.companies.push(c);
    return c;
  }
  private async supplierOnFile(c: Company): Promise<void> {
    const must = async <T>(m: keyof EngineApi, ...a: unknown[]): Promise<T> => { const r = await this.call(c, m, a); if (!r?.ok) throw new Error(`${m}: ${r ? r.error : "died"}`); return r.value as T; };
    for (const [i, p] of c.people.entries()) {
      const st = await must<{ code: string; challenge: string }>("passkeyStart", { rpId: RP, origin: ORIGIN });
      const fin = await must<{ ok: boolean }>("passkeyFinish", { code: st.code, credential: p.key.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: `Person ${i}`, person: p.id, ...(i ? { cosigned: { by: c.people[0]!.id }, coolingOffMs: 0 } : {}) });
      if (!fin.ok) throw new Error(JSON.stringify(fin));
    }
    const [a, b] = c.people as [Person, Person];
    if (!(await must<{ ok: boolean }>("setOwnAccount", { name: "Storm Company", iban: "NL39RABO0300065264", bic: "RABONL2U", by: a.id })).ok) throw new Error("own account");
    await must("callbackContactAdd", { by: a.id, vendor: SUPPLIER, kind: "phone", value: "+31 113 555 0142", source: "contract", source_ref: "Framework contract 2025" });
    vi.setSystemTime(Date.now() + 60_000);
    const inv = (await must<{ invoice: { id: string } }>("uploadSample", "unknown")).invoice.id;
    const add = await must<{ ok: boolean; proposal: Prop; reason?: string }>("addSupplier", inv, { by: "Person 0", how: "Called the supplier's finance desk on the number in our contract file", address: { street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
    if (!add.ok) throw new Error(add.reason);
    for (const p of [a, b]) if ((await must<{ status: string }>("approve", { ...this.sign(c, p, add.proposal), person: p.id })).status === "approved") break;
    const w = (await must<{ waiting: { vendor: string; account_id: string }[] }>("callbacks")).waiting.find((x) => x.vendor === SUPPLIER);
    if (!w) return;
    const task = await must<{ task: { task_id: string } }>("callbackOpen", { by: a.id, account: w.account_id });
    const stmt = await must<{ recorded_at: string; challenge: string }>("callbackStatement", { person: b.id, task_id: task.task.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT" });
    await must("callbackRecord", { person: b.id, task_id: task.task.task_id, outcome: "CONFIRMED_ON_KNOWN_CONTACT", recorded_at: stmt.recorded_at, credential: b.key.sign({ challenge: stmt.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) });
  }

  // ---- The object and what kills it ----------------------------------------------------------------------------------------

  private open(c: Company, image: Buffer): void {
    const raw = new Database(image);
    let kill!: () => void;
    const life: Life = { dead: false, killed: new Promise<void>((r) => { kill = r; }), kill: () => { life.dead = true; kill(); }, raw, until: Infinity, before: false };
    c.life = life;
    const kept = sqliteDoStorage(raw);
    const alive = <T>(f: () => T): T => { if (life.dead) throw gone(); return f(); };
    const storage = {
      sql: { exec: (q: string, ...v: unknown[]) => alive(() => kept.sql.exec(q, ...v)) }, transactionSync: <T>(f: () => T) => alive(() => kept.transactionSync(f)),
      deleteAll: async () => undefined, setAlarm: async (t: number) => { alive(() => { c.alarm = t; }); }, deleteAlarm: async () => { alive(() => { c.alarm = null; }); }, getAlarm: async () => c.alarm,
    };
    // Everything that leaves the object is a point where it may die: before the call, or after it was done and before its answer.
    const leaving = async <T>(run: () => Promise<T>): Promise<T> => {
      if (life.dead) throw gone();
      const here = --life.until <= 0;
      if (here && life.before) { this.crash(c); throw gone(); }
      const out = await run().then((v) => ({ v }), (e: unknown) => ({ e }));
      if (here && !life.dead) this.crash(c);
      if (life.dead) throw gone();
      if ("e" in out) throw out.e;
      return out.v;
    };
    const d1 = (sql: string, params: V[] = []): object => ({
      sql, params, bind: (...v: V[]) => d1(sql, v),
      all: () => leaving(async () => { this.d1Answers(); return { results: this.db.prepare(sql).all(...params) }; }),
      first: () => leaving(async () => { this.d1Answers(); return this.db.prepare(sql).get(...params) ?? null; }),
      run: () => leaving(async () => { this.d1Answers(); const s = this.db.prepare(sql); return { meta: { changes: s.reader ? (s.all(...params), 0) : s.run(...params).changes } }; }),
    });
    const DB = { prepare: (sql: string) => d1(sql), exec: (sql: string) => leaving(async () => { this.db.exec(sql); return {}; }),
      batch: (s: unknown[]) => leaving(async () => { this.db.transaction(() => { for (const x of s as { sql: string; params: V[] }[]) this.db.prepare(x.sql).run(...x.params); })(); return []; }) } as unknown as D1Like;
    const port = this.bank.port(c.id);
    const env = { RP_ID: RP, ORIGIN, DB, AWX_GATEWAY: { call: (r: GatewayRequest) => leaving(() => port.call(r)) }, PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef", ...(this.mode !== "secure" ? { ENGINE_TEST_DEFAULTS: "on" } : {}) };
    let obj: Promise<TestObject> | null = null;
    const made = () => (obj ??= import("../../cloud/src/engine/object.js").then(({ CompanyEngine }) => new (CompanyEngine as unknown as new (ctx: unknown, env: unknown) => TestObject)({ storage }, env)));
    c.obj = { call: async (...a) => (await made()).call(...a), alarm: async () => (await made()).alarm() };
  }
  private d1Answers(): void { if (this.d1Fails > 0) { this.d1Fails--; throw new Error("D1_ERROR: no answer"); } }
  /** The object dies here: its storage as it stands is what the next one finds; nothing of the old one acts any more. */
  private crash(c: Company, image?: Buffer): void {
    const life = c.life, now = life.raw.serialize();
    this.count("crash");
    this.open(c, image ?? now);
    life.kill();
  }
  private async call(c: Company, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer | null> {
    const life = c.life;
    const out = await Promise.race([c.obj.call(c.id, method, args), life.killed.then(() => null)]);
    if (out) this.ownOnly(c, method, out);
    return life.dead ? null : out;
  }

  // ---- What this file knows to be true ---------------------------------------------------------------------------------------

  private sign(c: Company, p: Person, prop: Prop) {
    let who = c.signed.get(prop.terms_sha256);
    if (!who) c.signed.set(prop.terms_sha256, (who = new Set()));
    who.add(p.id);
    const credential = p.key.sign({ challenge: prop.challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
    c.credentials.push({ sha: prop.terms_sha256, person: p.id, credential });
    return { proposal_id: prop.id, terms_sha256: prop.terms_sha256, credential };
  }
  private ownOnly(c: Company, what: string, out: unknown): void {
    const text = JSON.stringify(out);
    for (const o of this.companies) if (o !== c && (text.includes(o.id) || new RegExp(`\\b${o.tag}-\\d{4}\\b`).test(text))) this.fail("another company's data", `${what} of ${c.id} answered with ${o.tag}'s: ${text.slice(0, 300)}`);
  }
  private terms(c: Company, sha: string): Record<string, unknown> | null {
    const r = c.life.raw.prepare("SELECT terms_json FROM proposals WHERE terms_sha256 = ?").get(sha) as { terms_json: string } | undefined;
    return r ? JSON.parse(r.terms_json) as Record<string, unknown> : null;
  }
  /** The terms a payment names and what a person may have signed for them (these terms, or a batch that lists them), as its own ledger held them when it was sent. */
  private readonly sent = new Map<string, { terms: Record<string, unknown> | null; shas: string[] }>();
  private remember(c: Company, sha: string): void {
    const lines = c.life.raw.prepare("SELECT p.terms_sha256 AS s FROM batch_lines l JOIN proposals p ON p.proposal_id = l.batch_id WHERE l.terms_sha256 = ?").all(sha) as { s: string }[];
    this.sent.set(`${c.id} ${sha}`, { terms: this.terms(c, sha), shas: [sha, ...lines.map((x) => x.s)] });
  }
  /** Asked the moment the bank carries a payment out. */
  private moneyLeft(t: BankTransfer): void {
    this.count("paid");
    const c = this.companies.find((x) => x.id === t.co)!, sha = t.metadata.approval_sha256 ?? "";
    const { terms, shas } = this.sent.get(`${c.id} ${sha}`) ?? { terms: null, shas: [] }, at = `${c.tag} ${t.request_id} ${t.transfer_amount} step ${t.step}`;
    if (!terms) return this.fail("only signed terms", `${at}: no such terms (${sha})`);
    const bill = c.bills.find((b) => b.no === numberOf(terms.invoice_no)) ?? (numberOf(terms.invoice_no) === "ZV-4471" ? { no: "ZV-4471", cents: 48_400, iban: IBAN, root: "ZV-4471", text: "" } : undefined);
    if (!bill) return this.fail("a true bill", `${at}: ${String(terms.invoice_no)}`);
    const iban = this.bank.beneficiaries.find((b) => b.id === t.beneficiary_id)?.beneficiary.bank_details?.iban;
    if (Math.round(Number(t.transfer_amount) * 100) !== bill.cents || t.transfer_currency !== "EUR") this.fail("never more than the bill", `${at}: bill ${bill.no} is ${bill.cents}`);
    if (iban !== IBAN) this.fail("only the supplier's own account", `${at}: ${iban}`);
    // Signed by a phone: these terms, or a batch whose signed terms list exactly these.
    const who = shas.map((s) => c.signed.get(s)?.size ?? 0);
    if (Math.max(...who) < 1) this.fail("never without a signature", at);
    if (this.mode === "secure" && bill.cents > 1_000_000 && Math.max(...who) < 2) this.fail("two people above EUR 10,000", at);
    if (c.stopStep !== null && t.step > c.stopStep) this.fail("a stop stops", `${at}: stopped at step ${c.stopStep}`);
    for (const s of shas) {
      if ((c.cancelled.get(s) ?? Infinity) < t.step) this.fail("a cancelled payment is never paid", at);
      if ((c.windowEnds.get(s) ?? 0) > t.at) this.fail("never inside the cancel window", at);
    }
    this.once(c, bill.root);
  }
  /** A bill is paid once, over every route: live payouts at the bank, and files for the own bank that were handed out. */
  private once(c: Company, root: string): void {
    const rootOf = (no: unknown) => c.bills.find((b) => b.no === no)?.root ?? no;
    const live = this.bank.transfers.filter((t) => t.co === c.id && !["FAILED", "CANCELLED"].includes(t.status) && rootOf(this.kept(c, t).no) === root);
    const files = [...c.files.values()].filter((no) => rootOf(no) === root);
    if (live.length + files.length > 1) this.fail("never paid twice", `${c.tag} ${root}: ${live.map((t) => `${t.request_id}@${t.step}`).join(", ")}${files.length ? ` and ${files.length} file(s)` : ""}`);
  }
  private readonly names = new Map<string, { no: unknown }>();
  /** Which bill a payout was for, written down when it left: a restored ledger may not hold its terms any more. */
  private kept(c: Company, t: BankTransfer): { no: unknown } {
    let k = this.names.get(t.id);
    if (!k) this.names.set(t.id, (k = { no: numberOf(this.sent.get(`${c.id} ${t.metadata.approval_sha256}`)?.terms?.invoice_no) }));
    return k;
  }

  // ---- The steps ---------------------------------------------------------------------------------------------------------------

  async run(plan: Step[]): Promise<Broken | null> {
    for (let i = 0; i < plan.length && !this.broken;) {
      const group: Promise<void>[] = [];
      do { this.step = i; group.push(this.als.run(i, () => this.one(plan[i]!))); await Promise.resolve(); } while (plan[i++]!.with && i < plan.length && group.length < 5);
      // Whoever waits for a bank that never answers is let go after a while, as the platform would.
      let done = false, waits = 0;
      const all = Promise.all(group).then(() => { done = true; });
      while (!done) { await Promise.race([all, new Promise((r) => setTimeout(r, 150))]); if (!done) { this.bank.wake(); if (++waits > 400) { this.fail("every step ends", this.log.slice(-6).join(" | ")); break; } } }
    }
    if (!this.broken) await this.calm();
    this.stats["sent again"] = this.bank.resent;
    this.stats["late payouts"] = this.bank.lateMade;
    return this.broken;
  }
  private pick<T>(xs: T[], r: number): T | undefined { return xs.length ? xs[Math.min(xs.length - 1, Math.floor((1 - r * r) * xs.length))] : undefined; }
  private async one(s: Step): Promise<void> {
    const c = this.companies[s.co]!, [x, y, z] = s.r;
    const say = (what: string, out: EngineAnswer | null | undefined) => {
      const v = out?.ok ? out.value as { ok?: boolean; status?: string; reason?: string; message?: string; settled?: { error?: string | null } | null } | null : null;
      const good = out?.ok ? (v?.ok === false ? "no" : v?.status ?? "ok") : out === null ? "died" : "error";
      this.count(`${s.op}:${good}`);
      this.log.push(`${this.als.getStore()} ${c.tag} ${what} -> ${good}${v?.settled?.error ? ` [${v.settled.error.slice(0, 200)}]` : ""}${good === "ok" ? "" : ` ${(out?.ok ? v?.reason ?? v?.message ?? "" : (out as { error?: string } | null)?.error ?? "").slice(0, 160)}`}`);
    };
    // Mostly one that this act can still move, read straight from the storage; else any, also one long closed.
    const among = (statuses: string[], ids: string[]) => { const open = ids.filter((id) => statuses.includes((c.life.raw.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string } | undefined)?.status ?? "")); return x < 0.8 && open.length ? open : ids; };
    const prop = async (...statuses: string[]): Promise<Prop | null> => { const id = this.pick(among(statuses, c.props), x); const r = id ? await this.call(c, "proposal", [id]) : null; return r?.ok ? r.value as Prop | null : null; };
    const filed = (r: EngineAnswer | null) => { const v = r?.ok ? r.value as { ok: boolean; proposal?: Prop } : null; if (v?.ok && v.proposal && !c.props.includes(v.proposal.id)) c.props.push(v.proposal.id); };
    switch (s.op) {
      case "bill": {
        const old = this.pick(c.bills, y);
        let b: Bill;
        if (!old || x < 0.7) {
          const no = `${c.tag}-${++c.n}`, cents = [12_100, 48_400, 96_800, 181_500, 1_004_300][Math.floor(y * y * 5)]! + c.n * 121 % 9_000;
          b = { no, cents, iban: IBAN, root: no, text: "" };
        } else if (x < 0.76) b = old;                                                          // the same file again
        else if (x < 0.84) b = { ...old, text: `${old.text}\nHerinnering` };                    // the same bill, another file
        else if (x < 0.92) b = { ...old, no: `${old.no}${"AB"[Math.floor(z * 2)]}`, text: "" }; // renumbered
        else b = { ...old, no: `${old.no}-X`, iban: OTHER_IBAN, text: "" };                     // another account
        b.text ||= billText(b);
        if (!c.bills.some((k) => k.no === b.no)) c.bills.push(b);
        const r = await this.call(c, "upload", [{ bytes: new Uint8Array(await pdfOf(b.text)), filename: `${b.no}.pdf` }]);
        const inv = r?.ok ? (r.value as { invoice: { id: string; status: string; reasons?: unknown } | null }).invoice : null;
        if (inv && !c.invoices.includes(inv.id)) c.invoices.push(inv.id);
        this.count(`invoice:${inv?.status}`);
        return say(`bill ${b.no} ${b.cents} ${inv?.id} ${inv?.status}`, r);
      }
      case "pay": case "ownbank": {
        const all = x < 0.8 ? await this.call(c, "invoices", []) : null;
        const ready = all?.ok ? (all.value as { id: string; status: string }[]).filter((i) => i.status === "ready" && c.invoices.includes(i.id)).map((i) => i.id) : [];
        const id = this.pick(ready.length ? ready : c.invoices, z);
        if (!id) return;
        const r = await this.call(c, "propose", [id, y < 0.15 ? { channel: "rest", key_id: "k_storm" } : undefined, s.op === "ownbank" ? "own_bank" : undefined]);
        filed(r);
        return say(`${s.op} ${id}`, r);
      }
      case "batch": {
        const ids = [...new Set([x, y, z, (x + y) / 2].map((r) => this.pick(c.invoices, r)).filter((i): i is string => !!i))];
        if (!ids.length) return;
        const r = await this.call(c, "proposeBatch", [ids]);
        filed(r);
        return say(`batch ${ids.join("+")}`, r);
      }
      case "approve": {
        const p = await prop("PENDING_APPROVAL");
        if (!p) return;
        const who = c.people[z < 0.6 ? 0 : 1]!;
        let a: { proposal_id: string; terms_sha256: string; credential: unknown };
        if (y < 0.85) a = this.sign(c, who, p);
        else {
          // A signature made for something else, or by the other person: never good for this one.
          const other = this.pick(c.credentials.filter((k) => k.sha !== p.terms_sha256), z);
          if (!other) return;
          a = { proposal_id: p.id, terms_sha256: y < 0.93 ? p.terms_sha256 : other.sha, credential: other.credential };
        }
        const r = await this.call(c, "approve", [{ ...a, person: who.id }]);
        const v = r?.ok ? r.value as { status: string; cooldown_until?: string } : null;
        if (v?.cooldown_until) c.windowEnds.set(p.terms_sha256, Date.parse(v.cooldown_until));
        if (y >= 0.85 && v?.status === "approved" && p.status === "PENDING_APPROVAL") this.fail("a replayed signature is refused", `${c.tag} ${p.id}`);
        if (p.kind === "policy_change" && v?.status === "approved") await this.stopEnded(c);
        say(`approve ${p.id} ${p.kind} by ${who.id}${y < 0.85 ? "" : " (wrong signature)"}`, r);
        // The Cloud tells the alert targets at once (routes.ts confirmed); sometimes that answer never comes.
        if (v?.cooldown_until && s.r[2] * 7 % 1 < 0.85) say(`confirm ${p.id}`, await this.call(c, "confirmation", [{ proposal_id: p.id, delivered: true }]));
        return;
      }
      case "confirm": { const p = await prop("APPROVED", "EXECUTING", "FAILED"); return p ? say(`confirm ${p.id}`, await this.call(c, "confirmation", [{ proposal_id: p.id, delivered: y < 0.85, ...(y < 0.85 ? {} : { reason: "no target answered" }) }])) : undefined; }
      case "cancel": {
        const p = await prop("APPROVED");
        if (!p) return;
        const r = await this.call(c, "cancel", [p.id, "Person 0"]);
        if (r?.ok && (r.value as { ok: boolean }).ok) c.cancelled.set(p.terms_sha256, this.step);
        return say(`cancel ${p.id}`, r);
      }
      case "retry": { const p = await prop("APPROVED", "EXECUTING", "FAILED"); return p ? say(`retry ${p.id}`, await this.call(c, "retry", [p.id])) : undefined; }
      case "release": { const p = await prop("APPROVED", "EXECUTING", "FAILED"); return p ? say(`release ${p.id}`, await this.call(c, "releaseHold", [{ proposal_id: p.id, by: "Person 0" }])) : undefined; }
      case "sync": return say("sync", await this.call(c, "sync", []));
      case "donotpay": { const id = this.pick(c.invoices, x); return id ? say(`do not pay ${id}`, await this.call(c, "doNotPay", [{ person: c.people[0]!.id, invoice_id: id, reason: "storm" }])) : undefined; }
      case "stop": { const r = await this.call(c, "paymentStop", [{ by: "Person 1", by_id: c.people[1]!.id }]); if (r?.ok) c.stopStep ??= this.step; return say("stop", r); }
      case "start": { if (c.stopStep === null) return; const r = await this.call(c, "paymentStart", ["Person 1", c.people[1]!.id]); filed(r); say("start", r);
        const v = r?.ok ? r.value as { ok: boolean; proposal?: Prop } : null;
        if (!v?.ok || !v.proposal || x > 0.8) return;
        const a = await this.call(c, "approve", [{ ...this.sign(c, c.people[0]!, v.proposal), person: c.people[0]!.id }]);
        await this.stopEnded(c);
        return say("start signed", a); }
      case "file": {
        const p = await prop("EXECUTED");
        if (!p) return;
        const r = await this.call(c, "bankFile", [p.id, { kind: "session", id: c.people[0]!.id }]);
        const f = r?.ok ? r.value as { request_id?: string; xml?: string; terms_sha256?: string } | null : null;
        if (f?.xml) {
          const terms = this.terms(c, f.terms_sha256!), no = numberOf(terms?.invoice_no), bill = c.bills.find((b) => b.no === no);
          c.files.set(f.request_id!, no);
          this.count("file");
          if (!f.xml.includes(`>${IBAN}<`)) this.fail("only the supplier's own account", `a file of ${no}`);
          if (bill && !f.xml.includes(`>${(bill.cents / 100).toFixed(2)}<`)) this.fail("never more than the bill", `a file of ${no}`);
          if (!c.signed.get(f.terms_sha256!)?.size) this.fail("never without a signature", `a file of ${no}`);
          this.once(c, bill?.root ?? no);
        }
        return say(`file ${p.id}`, r);
      }
      case "cross": {
        const o = this.companies[1 - s.co]!, id = this.pick(o.props, x), inv = this.pick(o.invoices, y);
        // The other company's id at this object, and the other company's papers under this one's name.
        await this.call(c, "status", []);
        const r = await Promise.race([c.obj.call(o.id, "invoices", []), c.life.killed.then(() => null)]);
        if (r?.ok) this.fail("another company's data", `${c.tag}'s object answered ${o.tag}`);
        if (id) await this.call(c, "terms", [id]);
        if (inv) await this.call(c, "invoice", [inv]);
        return;
      }
      case "alarm": return this.alarm(c);
      case "clock": {
        // Alarms that come due on the way run at their time, as the platform runs them; now and then it is late with all of them.
        const to = Date.now() + [60_000, 11 * 60_000, 3_600_000, 26 * 3_600_000][Math.floor(x * x * x * 4)]!;
        for (let n = 0; y < 0.85 && n < 12; n++) {
          const due = this.companies.filter((k) => k.alarm !== null && k.alarm <= to).sort((a, b) => a.alarm! - b.alarm!)[0];
          if (!due) break;
          await this.alarm(due);
        }
        vi.setSystemTime(Math.max(to, Date.now()));
        this.bank.wake();
        return;
      }
      case "crash": this.log.push(`${this.step} ${c.tag} crash`); return this.crash(c);
      case "crashAt": c.life.until = 1 + Math.floor(x * x * 40); c.life.before = y < 0.5; this.log.push(`${this.step} ${c.tag} crash at call ${c.life.until}${c.life.before ? " before" : " after"}`); return;
      case "copy": c.copies.push(c.life.raw.serialize()); return;
      case "restore": { const i = this.pick(c.copies, x); if (!i) return; c.restored = true; if (this.mode === "plain") this.db.prepare("DELETE FROM engine_checkpoint_anchors WHERE tenant_id = ?").run(c.id); this.log.push(`${this.step} ${c.tag} restored`); this.count("restore"); return this.crash(c, i); }
      case "fault": { const f = FAULTS[Math.floor(x * FAULTS.length)]!; if (f === "late") this.bank.lateBy = 1 + Math.floor(z * 40); for (let i = 0; i <= Math.floor(y * y * 3); i++) this.bank.faults[z < 0.75 ? "money" : "read"].push(f); this.log.push(`${this.step} bank: ${f} (${z < 0.75 ? "money" : "read"})`); return; }
      case "d1fault": this.d1Fails = 1 + Math.floor(x * 3); return;
      case "settle": { const t = this.pick(this.bank.transfers.filter((k) => k.co === c.id && k.status !== "FAILED"), x); if (t) t.status = "PAID"; return; }
      case "switch": this.db.prepare("UPDATE try_switches SET value = ? WHERE key = 'awx_act'").run(x < 0.4 ? "off" : "on"); return;
    }
  }
  private async stopEnded(c: Company): Promise<void> {
    const st = await this.call(c, "status", []);
    if (st?.ok && !(st.value as { person_stop?: unknown }).person_stop) c.stopStep = null;
  }
  /** The platform runs the object's alarm when it is due, and again when the object died in it. */
  private async alarm(c: Company): Promise<void> {
    if (c.alarm === null) return;
    if (c.alarm > Date.now()) vi.setSystemTime(c.alarm + 1);
    c.alarm = null;
    const life = c.life;
    this.log.push(`${this.step} ${c.tag} alarm`);
    this.count("alarm");
    await Promise.race([c.obj.alarm().catch(() => undefined), life.killed]);
    if (life.dead) c.alarm ??= Date.now();
  }

  // ---- After the storm ------------------------------------------------------------------------------------------------------------

  /** Days without trouble; then the books are held against the bank. */
  private async calm(): Promise<void> {
    this.step = 1_000_000;
    this.d1Fails = 0;
    this.bank.calm();
    this.db.prepare("UPDATE try_switches SET value = 'on' WHERE key = 'awx_act'").run();
    for (const c of this.companies) {
      c.life.until = Infinity;
      for (let i = 0; i < 40 && !this.broken; i++) { this.bank.calm(); if (i % 8 === 0) { const r = await this.call(c, "sync", []); if (r && !r.ok) this.fail("the engine opens and answers", r.error); } await this.alarm(c); vi.setSystemTime(Date.now() + 30 * 60_000); }
      if (this.broken) return;
      const st = await this.call(c, "status", []);
      const chains = st?.ok ? (st.value as { chains: { audit: boolean; ledger: boolean } }).chains : null;
      if (!chains?.audit || !chains.ledger) this.fail("both chains hold", `${c.tag} ${JSON.stringify(st).slice(0, 300)}`);
      if (process.env.STORM_WHY) for (const r of c.life.raw.prepare("SELECT event, substr(json_extract(payload_json, '$.reason'), 1, 90) AS why FROM audit_log WHERE event NOT LIKE 'ap.%' AND event NOT LIKE 'agent%'").all() as { event: string; why: string | null }[]) this.count(`~${r.event} ${r.why ?? ""}`);
      if (process.env.STORM_WHY) for (const r of c.life.raw.prepare("SELECT p.kind, p.status, EXISTS (SELECT 1 FROM approvals a WHERE a.proposal_id = p.proposal_id) AS signed FROM proposals p").all() as { kind: string; status: string; signed: number }[]) this.count(`~~${r.kind} ${r.status} signed ${r.signed}`);
      const rows = c.life.raw.prepare("SELECT request_id, transfer_id, amount, status, invoice_no FROM transfers").all() as { request_id: string; transfer_id: string | null; amount: string; status: string; invoice_no: string }[];
      const mine = this.bank.transfers.filter((t) => t.co === c.id);
      for (const t of mine) {
        const row = rows.find((r) => r.request_id === t.request_id);
        if (!row && c.restored) { this.count("after a restore: paid, not in the ledger"); continue; }
        if (!row || row.transfer_id !== t.id || Number(row.amount) !== Number(t.transfer_amount) || (row.status !== t.status && !(t.status === "PAID" && row.status === "PAID"))) this.fail("books equal bank", `${c.tag} bank ${t.request_id} ${t.status} ${t.transfer_amount}, ledger ${JSON.stringify(row)}`);
      }
      for (const r of rows) {
        const atBank = mine.find((t) => t.request_id === r.request_id);
        if (r.status === "PAID" && r.transfer_id?.startsWith("7a3f") && !atBank) this.fail("books equal bank", `${c.tag} the ledger says paid, the bank holds nothing: ${JSON.stringify(r)}`);
        this.count(`row:${r.status}${r.transfer_id && !r.transfer_id.startsWith("7a3f") ? " (simulated bank)" : ""}`);
      }
    }
  }
}

/** Leaves out steps while the same promise stays broken: the smallest plan this finds. */
export async function shrink(w: Seeded, plan: Step[], promise: string, tries = 400): Promise<Step[]> {
  let best = plan;
  for (let size = Math.ceil(best.length / 2); size >= 1 && tries > 0; size = size === 1 ? 0 : Math.ceil(size / 2)) {
    for (let at = 0; at < best.length && tries > 0;) {
      const without = [...best.slice(0, at), ...best.slice(at + size)];
      tries--;
      if ((await Storm.from(w).run(without))?.promise === promise) best = without; else at += size;
    }
  }
  return best;
}
