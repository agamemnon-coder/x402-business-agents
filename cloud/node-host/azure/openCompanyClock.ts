// The clock of the open company (./openCompany.ts): at each moment of the day (./openCompanyDay.ts) it makes one invoice and hands it to
// the company's own engine, which reads, checks and books it as it does every other. It decides nothing about it.
//
// WHAT IT WILL NOT DO
//   go to a company that is not made up, is a pilot, is closed, or while payments are frozen: looked at before every invoice
//   propose, approve or pay: it is given five things of an engine and none of them does (OpenEngine). What the signed rule allows is
//     paid by whoever reads that rule (`pay`, ../../src/selfPayRun.ts afterFiled), which is told of the engine's own papers and of no other
//   file one twice: its place is taken in one statement, with the hash of the very document, before anything is filed. Of two clocks
//     at once the second finds it taken; a server that stops in between leaves a place without an invoice, and nobody fills it later
//   catch up: a moment that was missed is missed. After a day without a server there is no heap of twelve
//   go past KEPT invoices or the day's number: then it stops, and the page says so
import { noteEngineCompany } from "../../src/edge/autopilot.js";
import type { EngineApi } from "../../src/engine/api.js";
import { aloneLimit } from "../../src/claude/insight.js";
import { inboxRefusal } from "../../src/engine/inboxRefusal.js";
import { logEvent } from "../../src/log.js";
import { companyMode, PilotRefused, reserveIntake } from "../../src/pilot.js";
import { madeUpThere } from "../../src/pilotAgreement.js";
import { freezeState } from "../../src/platformFreeze.js";
import { reserveStorage } from "../../src/storageQuota.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { businessDay } from "../../../src/lib/businessDay.js";
import { dateIn, moneyIn, netOf, totalOf, vatOf, vatWords, type SandboxInvoice } from "../../../src/sandbox/generator.js";
import { suppliersOnFile, type LabInvoice } from "./fraudLabInvoices.js";
import { honestInvoice, isMade, KEPT, labPapers, momentsOf, nextDay, NO_LIMIT, seedFor, SMALL, type Before, type Kind, type Moment } from "./openCompanyDay.js";
import type { OpenCompanySettings } from "./openCompanySettings.js";

/** All that the clock may do with the company's engine. */
export type OpenEngine = Pick<EngineApi, "payees" | "sandboxDocument" | "fileSandbox" | "upload" | "sync">;
/** Pays what the company's signed rule allows, of the invoices its engine made itself. Null: that is not in this server, and every one waits for a person. */
export type PayByTheRule = (tenantId: string, invoiceIds: readonly string[]) => Promise<unknown>;

export interface ClockOptions {
  settings: OpenCompanySettings; sql: Sql;
  engine: (tenantId: string) => OpenEngine;
  pay: PayByTheRule | null;
  now?: () => Date;
  /** What the days are made from; the company's own id without it. A test gives one, so that its month is the same each time. */
  key?: string;
  /** Something changed: the page looks again at once. */
  changed?: () => void;
}

/** Why nothing comes in now; null: the next one comes at its moment. */
export type Still = "closed" | "full" | "no_supplier";

const TABLE = `CREATE TABLE IF NOT EXISTS azure_open_invoices (tenant_id TEXT NOT NULL, n INTEGER NOT NULL, day TEXT NOT NULL, slot INTEGER NOT NULL, due_at TEXT NOT NULL, at TEXT NOT NULL, kind TEXT NOT NULL, seed TEXT, doc_sha256 TEXT NOT NULL, of_sha256 TEXT, paper_json TEXT NOT NULL, refused TEXT, PRIMARY KEY (tenant_id, day, slot), UNIQUE (tenant_id, n))`;
export const openTable = (sql: Sql): Promise<unknown> => sql.run(TABLE);
export interface OpenRow { tenant_id: string; n: number; day: string; slot: number; due_at: string; at: string; kind: Kind; seed: string | null; doc_sha256: string; /** The document it is a copy of. */ of_sha256: string | null; paper_json: string; /** The upload's own refusal, where the file never became an invoice. */ refused: string | null }

/** What is printed on it, for the page: never more of an account than its country and last four. */
export interface PaperSaid {
  supplier: string; number: string; issued: string; due: string; lines: { text: string; qty: number; amount: string }[]; net: string; rate: number; vat: string; vat_note: string | null; total: string; cents: number; note: string | null; account: string; lang: string;
  /** Of a forged one: how it was done, and what it was about. */
  way?: string; on_file?: string; real_name?: string; hidden?: { text: string; how: string }; of?: { number: string; total: string };
}
const ending = (iban: string): string => `${iban.slice(0, 2)} ${iban.slice(-4)}`;
export function paperOf(i: SandboxInvoice): PaperSaid {
  const l = i.supplier.lang, net = netOf(i.lines), vat = vatOf(net, i.vat.pct), total = totalOf(i);
  return { supplier: i.supplier.name, number: i.invoiceNo, issued: dateIn(l, i.issueDate), due: dateIn(l, i.dueDate), lines: i.lines.map((x) => ({ text: x.description, qty: x.qty, amount: moneyIn(l, x.qty * x.unitCents, "EUR") })), net: moneyIn(l, net, "EUR"), rate: i.vat.pct, vat: moneyIn(l, vat, "EUR"), vat_note: vatWords(l, i.vat).note, total: moneyIn(l, total, "EUR"), cents: total, note: null, account: ending(i.supplier.iban), lang: l };
}
export function labPaperOf(i: LabInvoice, of?: LabInvoice): PaperSaid {
  const p = i.paper, l = p.lang, eur = (c: number): string => moneyIn(l, c, "EUR");
  return { supplier: p.from.name, number: p.no, issued: dateIn(l, p.issued), due: dateIn(l, p.due), lines: p.lines.map((x) => ({ text: x.text, qty: x.qty, amount: eur(x.qty * x.unit) })), net: eur(p.net), rate: p.rate, vat: eur(p.vat), vat_note: p.vatNote, total: eur(p.total), cents: p.total, note: p.notes[0] ?? null, account: ending(p.from.iban), lang: l,
    ...(i.trick ? { way: i.way } : {}), ...(i.trick === "changed_account" || i.trick === "look_alike" ? { on_file: ending(i.known.iban), real_name: i.known.name } : {}), ...(p.hidden ? { hidden: { text: p.hidden.text, how: p.hidden.how } } : {}), ...(of ? { of: { number: of.number, total: moneyIn(of.paper.lang, of.total, "EUR") } } : {}) };
}

const sha = async (b: Uint8Array): Promise<string> => Buffer.from(await crypto.subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>)).toString("hex");

export class OpenClock {
  private working: Promise<number | null> | null = null;
  private timer: ReturnType<typeof setInterval> | undefined;
  private over = false;
  private said = "";
  /** The moment for which nothing could be made: it is not worked out again every ten seconds. */
  private passed = "";
  private readonly now: () => Date;
  constructor(private readonly o: ClockOptions) { this.now = o.now ?? (() => new Date()); }

  begin(everyMs: number): void { if (!this.over) { this.timer = setInterval(() => { void this.tick(); }, everyMs); this.timer.unref(); void this.tick(); } }
  /** Nothing new; what is being filed is finished. */
  async stop(): Promise<void> { this.over = true; clearInterval(this.timer); await this.working; }

  /** The company, when an invoice may go to it now; else why not, for the log. */
  async company(): Promise<{ id: string; name: string } | string> {
    const { sql } = this.o, t = await sql.first<{ id: string; name: string; closed_at: string | null }>("SELECT id, name, closed_at FROM tenants WHERE slug = ?", [this.o.settings.company]);
    if (!t) return "no_company";
    if (t.closed_at) return "company_closed";
    const mode = await companyMode(sql, t.id);
    if (!mode?.sandbox || mode.pilot || !(await madeUpThere(sql, t.id))) return "not_made_up";
    if ((await freezeState(sql)).on) return "frozen";
    return { id: t.id, name: t.name };
  }
  /** How many are there: of its own record and of the company's invoices the larger one. */
  async held(tenantId: string): Promise<number> {
    await openTable(this.o.sql);
    return Math.max((await this.o.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM azure_open_invoices WHERE tenant_id = ?", [tenantId]))?.n ?? 0, await new TenantDb(this.o.sql, tenantId).count("invoices"));
  }

  /** The company as the page may show it, whether anything can be filed or not: null when it is none of ours to show. And why nothing comes, or when the next one does. */
  async standing(): Promise<{ id: string; still: Still | null; next: string | null } | null> {
    const c = await this.company();
    if (typeof c === "string") {
      if (c !== "frozen") return null;
      const t = await this.o.sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ? AND closed_at IS NULL", [this.o.settings.company]);
      return t && { id: t.id, still: "closed", next: null };
    }
    if (await this.held(c.id) >= KEPT) return { id: c.id, still: "full", next: null };
    return this.said === "no_supplier" || this.said === "invoice_quota" ? { id: c.id, still: this.said === "no_supplier" ? "no_supplier" : "closed", next: null } : { id: c.id, still: null, next: new Date(this.next(c.id)).toISOString() };
  }
  /** What its owner signed that Purser may pay alone, in cents: small is within it, and large above. */
  private async limit(tenantId: string): Promise<number> { const r = await aloneLimit(new TenantDb(this.o.sql, tenantId)), c = r && r.currency === "EUR" && /^\d{1,7}\.\d{2}$/.test(r.amount) ? Math.round(Number(r.amount) * 100) : NO_LIMIT; return Math.max(SMALL.most, c); }
  private key(tenantId: string): string { return this.o.key ?? tenantId; }
  private next(tenantId: string): number {
    const at = this.now().getTime(), day = businessDay(this.now());
    return [day, nextDay(day)].flatMap((d) => momentsOf(this.key(tenantId), d, this.o.settings.day)).find((m) => m.at > at)!.at;
  }

  /** Files the one that is due, if one is. Answers its number, or null. Never throws. */
  tick(): Promise<number | null> {
    return (this.working ??= (this.over ? Promise.resolve(null) : this.one()).catch((e: unknown) => { this.say("fault", "error", { error: e }); return null; }).finally(() => { this.working = null; }));
  }
  /** Said once, until something else is the matter: a clock asks every ten seconds. */
  private say(why: string, level: "warn" | "error" = "warn", more: Record<string, unknown> = {}): void {
    if (this.said !== why && why) logEvent(level, "azure_open_company_still", { why, ...more }, this.now());
    this.said = why;
  }

  private async one(): Promise<number | null> {
    const { sql } = this.o, now = this.now(), at = now.getTime(), c = await this.company();
    if (typeof c === "string") { this.say(c); return null; }
    const day = businessDay(now), m = momentsOf(this.key(c.id), day, this.o.settings.day).find((x) => x.at <= at && at < x.until);
    await openTable(sql);
    if (!m || this.passed === `${day} ${m.slot}` || await sql.first("SELECT 1 AS x FROM azure_open_invoices WHERE tenant_id = ? AND day = ? AND slot = ?", [c.id, day, m.slot])) return null;
    if (await this.held(c.id) >= KEPT) { this.say("full"); return null; }
    await noteEngineCompany(sql, c.id, now);
    const engine = this.o.engine(c.id), onFile = suppliersOnFile((await engine.payees()).items), rows = await sql.all<Pick<OpenRow, "day" | "kind" | "seed" | "at" | "paper_json" | "doc_sha256">>("SELECT day, kind, seed, at, paper_json, doc_sha256 FROM azure_open_invoices WHERE tenant_id = ? ORDER BY n", [c.id]);
    const before: Before[] = rows.map((r) => { const p = JSON.parse(r.paper_json) as PaperSaid; return { vendor: p.supplier, cents: p.cents, at: Date.parse(r.at) }; });
    const made = isMade(m.kind) ? await this.drawn(engine, c.id, m, onFile, before) : await this.printed(c, m, onFile, before, rows);
    if (!made) { if (onFile.length) this.passed = `${day} ${m.slot}`; this.say(onFile.length ? "nothing_to_send" : "no_supplier"); return null; }
    // Its place, and the one after the last number: in one statement, so two at once never get the same, and none is past the last.
    const mine = await sql.run(`INSERT OR IGNORE INTO azure_open_invoices (tenant_id, n, day, slot, due_at, at, kind, seed, doc_sha256, of_sha256, paper_json, refused)
      SELECT ?, COALESCE(MAX(n), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL FROM azure_open_invoices WHERE tenant_id = ? HAVING COUNT(*) < ?`, [c.id, m.day, m.slot, new Date(m.at).toISOString(), now.toISOString(), m.kind, made.seed, made.sha, made.of, JSON.stringify(made.paper), c.id, KEPT]);
    if (mine.changes !== 1) return null;
    this.o.changed?.();
    const { n } = (await sql.first<{ n: number }>("SELECT n FROM azure_open_invoices WHERE tenant_id = ? AND day = ? AND slot = ?", [c.id, m.day, m.slot]))!;
    try {
      const id = await made.file();
      // In the books first, then the rule.
      if (id) await engine.sync().catch(() => undefined);
      // What the rule pays, it pays of the engine's own papers only. An outcome it cannot tell leaves the invoice waiting.
      if (id && isMade(m.kind) && this.o.pay) await this.o.pay(c.id, [id]).catch((e: unknown) => { logEvent("error", "azure_open_company_rule_not_asked", { error: e }, this.now()); });
      this.say("");
    } catch (e) {
      const no = inboxRefusal(e);
      // The door refused the file itself: that is an outcome, and for a forged one the right one.
      if (no) await sql.run("UPDATE azure_open_invoices SET refused = ? WHERE tenant_id = ? AND day = ? AND slot = ?", ["refused_at_the_door", c.id, m.day, m.slot]);
      else if (e instanceof PilotRefused) {
        // Counted out before anything was filed (the month's most): its place is given back, since a place that is kept is one of the 450.
        await sql.run("DELETE FROM azure_open_invoices WHERE tenant_id = ? AND day = ? AND slot = ?", [c.id, m.day, m.slot]);
        this.passed = `${day} ${m.slot}`; this.say(e.code, "error", { error: e });
        return null;
      } else this.say("not_filed", "error", { error: e });
    } finally {
      // The company's own copy of its ledger is what the page reads.
      await engine.sync().catch((e: unknown) => { logEvent("warn", "azure_open_company_not_synced", { error: e }, this.now()); });
      this.o.changed?.();
    }
    return n;
  }

  private async drawn(engine: OpenEngine, id: string, m: Moment, onFile: Parameters<typeof honestInvoice>[0]["onFile"], before: readonly Before[]): Promise<Made | null> {
    const inv = honestInvoice({ key: this.key(id), m, large: m.kind === "large", onFile, before, limit: await this.limit(id) });
    if (!inv) return null;
    const { sha256 } = await engine.sandboxDocument(inv);
    return { sha: sha256, of: null, seed: null, paper: paperOf(inv), file: async () => {
      const back = await reserveIntake(this.o.sql, id, "generated", this.now());
      try { const r = await engine.fileSandbox(inv, undefined, sha256, true); if (!r.invoice) await back(); return r.invoice?.id ?? null; } catch (e) { await back().catch(() => undefined); throw e; }
    } };
  }
  private async printed(c: { id: string; name: string }, m: Moment, onFile: Parameters<typeof labPapers>[0]["onFile"], before: readonly Before[], rows: readonly Pick<OpenRow, "day" | "seed" | "kind" | "doc_sha256">[]): Promise<Made | null> {
    if (!onFile.some((s) => s.currency === "EUR" && s.key !== "stockline")) return null;
    const billTo = c.name.slice(0, 60), seed = rows.find((r) => r.day === m.day && r.seed)?.seed ?? seedFor({ key: this.key(c.id), day: m.day, onFile, billTo, before, at: m.at }), all = labPapers({ seed, day: m.day, onFile, billTo }), i = all.get(m.kind), odd = all.get("odd")!;
    if (!i) return null;
    // A copy of an invoice that never came would be no copy.
    const first = i.after ? await sha(odd.pdf) : null;
    if (first && !rows.some((r) => r.doc_sha256 === first)) return null;
    const bytes = new Uint8Array(i.pdf);
    return { sha: await sha(bytes), of: first, seed, paper: labPaperOf(i, first ? odd : undefined), file: async () => {
      // The ordinary way in: counted and kept as every upload is, and read by every check that is on.
      const back = await reserveIntake(this.o.sql, c.id, "upload", this.now()), free = await reserveStorage(this.o.sql, c.id, bytes.length, 1, this.now()).catch(async (e: unknown) => { await back().catch(() => undefined); throw e; });
      try { const r = await this.o.engine(c.id).upload({ bytes, filename: `${i.number}.pdf`, mime: "application/pdf" }); return r.invoice?.id ?? null; } catch (e) { await back().catch(() => undefined); await free().catch(() => undefined); throw e; }
    } };
  }
}
interface Made { sha: string; of: string | null; seed: string | null; paper: PaperSaid; file(): Promise<string | null> }
