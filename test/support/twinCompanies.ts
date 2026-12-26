// Two companies that look alike, and a watch on everything one of them reaches (24 Dec 2026). Used by the machine that
// tries every route of Purser Cloud from one company with the other's ids (test/cross-company-machine.test.ts).
import { randomInt } from "node:crypto";
import { auditRowHash, GENESIS, ledgerEntryHash, type AuditRowIn, type LedgerEntryIn } from "../../cloud/src/chains.js";
import type { Blobs, Sql, SqlValue } from "../../cloud/src/store.js";
import { applySync, SyncBatch } from "../../cloud/src/sync.js";
import { SEED_BATCHES } from "../../cloud/src/guest/seed.gen.js";
import { DEMO_MONEY_LOOP } from "../../cloud/src/guest/moneyLoop.gen.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { EN, NL } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./cloud.js";

export interface Twin extends TestTenant { slug: string; cfo: TestPerson; clerk: TestPerson; stepUp: Record<string, string>; cfoStepUp: Record<string, string> }

/** What a request reached: every statement with its values and rows, every file key, every company whose engine was asked. */
export interface Reached { sql: { q: string; params: SqlValue[]; rows: Record<string, unknown>[] }[]; blobs: string[]; engines: string[] }

/** Puts a watch between the request handler and the database, the files and the engines. */
export function watch(c: TestCloud): { during<T>(f: () => Promise<T>): Promise<{ value: T; reached: Reached }>; raw: Sql } {
  const raw = c.env.sql, blobs = c.env.blobs, engine = c.env.engine!;
  let now: Reached = { sql: [], blobs: [], engines: [] };
  const saw = (q: string, params: SqlValue[] = [], rows: unknown[] = []) => { now.sql.push({ q, params, rows: rows as Record<string, unknown>[] }); };
  c.env.sql = {
    all: async <T>(q: string, p?: SqlValue[]) => { const r = await raw.all<T>(q, p); saw(q, p, r); return r; },
    first: async <T>(q: string, p?: SqlValue[]) => { const r = await raw.first<T>(q, p); saw(q, p, r ? [r] : []); return r; },
    run: async (q, p) => { saw(q, p); return raw.run(q, p); },
    batch: async (s) => { for (const x of s) saw(x.sql, x.params); return raw.batch(s); },
    exec: (s) => raw.exec(s),
  };
  const key = <A extends unknown[], R>(f: (k: string, ...a: A) => R) => (k: string, ...a: A): R => { now.blobs.push(k); return f(k, ...a); };
  c.env.blobs = { ...blobs, put: key(blobs.put.bind(blobs)), get: key(blobs.get.bind(blobs)), delete: key(blobs.delete.bind(blobs)), list: key(blobs.list.bind(blobs)), ...(blobs.has ? { has: key(blobs.has.bind(blobs)) } : {}) } as Blobs;
  c.env.engine = (t) => { now.engines.push(t); return engine(t); };
  return { raw, async during(f) { now = { sql: [], blobs: [], engines: [] }; const value = await f(); return { value, reached: now }; } };
}

/** The demo's month with every supplier's name marked, its chains hashed again over the marked rows. */
async function markedMonth(mark: string): Promise<Record<string, unknown>[]> {
  const names = [...new Set(SEED_BATCHES.flatMap((b) => ((b as { vendors?: { name: string }[] }).vendors ?? []).map((v) => v.name)))].sort((a, b) => b.length - a.length);
  const mk = (v: unknown, k = ""): unknown => typeof v === "string" ? (k === "base64" || k === "iban" ? v : names.reduce((s, n) => s.split(n).join(`${n.slice(0, 40)} ${mark}`), v))
    : Array.isArray(v) ? v.map((x) => mk(x)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, mk(b, a)])) : v;
  const out = mk(SEED_BATCHES) as Record<string, unknown>[];
  let prev = GENESIS;
  for (const r of out.flatMap((b) => (b.audit_rows ?? []) as AuditRowIn[]).sort((a, b) => a.seq - b.seq)) { r.prev_hash = prev; r.row_hash = await auditRowHash(r); prev = r.row_hash; }
  prev = GENESIS;
  for (const e of out.flatMap((b) => (b.ledger_entries ?? []) as LedgerEntryIn[]).sort((a, b) => a.entry_id - b.entry_id)) { e.prev_hash = prev; e.entry_hash = await ledgerEntryHash(e); prev = e.entry_hash; }
  return out;
}

async function furnish(c: TestCloud, slug: string, mark: string, docs: string[]): Promise<Twin> {
  const t = await c.tenant(slug, { pilot: true });
  const cfo = await addPerson(c, slug, t.session, "cfo", `CFO ${mark}`), clerk = await addPerson(c, slug, t.session, "clerk", `Clerk ${mark}`);
  const db = new TenantDb(c.env.sql, t.id);
  for (const b of await markedMonth(mark)) await applySync(db, c.env.blobs, SyncBatch.parse(b), c.clock.now, { kind: "key", principal: "" });
  await applySync(db, c.env.blobs, SyncBatch.parse({ money_loop: DEMO_MONEY_LOOP }), c.clock.now, { kind: "key", principal: "" });
  const stepUp = await stepUpHeaders(c, t.session, t.ownerPasskey), cfoStepUp = await stepUpHeaders(c, cfo.session, cfo.passkey);
  const must = async (m: string, p: string, body?: unknown, key = t.session, headers: Record<string, string> = stepUp) => {
    const r = await c.req(m, p, { key, ...(body === undefined ? {} : { body }), headers });
    if (r.status >= 300) throw new Error(`${m} ${p}: ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    return r.json;
  };
  for (const [i, d] of docs.entries()) {
    const up = await must("POST", "/v1/engine/documents", { filename: `${mark}-${i}.pdf`, mime: "application/pdf", base64: (await pdfOf(d)).toString("base64") });
    const id = (up.invoice as { id: string }).id;
    if (i === 0 || i === 2) await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: t.key });
    await c.req("POST", `/v1/engine/invoices/${id}/notes`, { key: clerk.session, body: { text: `note ${mark}` } });
  }
  await must("POST", "/v1/engine/sync");
  // What else a company has: whatever its own doors make with these bodies; a refusal here only means less to try.
  const also: [string, string, unknown, string?][] = [
    ["POST", "/v1/alerts/targets", { channel: "email", target: `${mark.toLowerCase()}@example.com` }],
    ["POST", "/v1/webhook", { url: `https://${mark.toLowerCase()}.example.com/hook` }],
    ["POST", "/v1/feedback", { kind: "idea", text: `feedback ${mark}` }],
    ["POST", "/v1/headless/asks", { kind: "pay_invoice", invoice_id: "AP-0001" }],
    ["POST", "/v1/headless/auditor-links", { label: `auditor ${mark}`, days: 7 }],
    ["POST", "/v1/headless/email-senders", { sender: `${mark.toLowerCase()}@example.com`, email: `${mark.toLowerCase()}@example.com` }],
    ["POST", "/v1/a2a/counterparties", { supplier: `Supplier ${mark}`, name: `Supplier ${mark}` }],
    ["POST", "/v1/claude/connectors", { name: `connector ${mark}` }],
    ["POST", "/v1/export/staged", {}],
    ["POST", "/v1/suppliers/import", { csv: `name,country,iban\nImported ${mark},DE,DE89370400440532013000\n` }],
    ["POST", "/v1/shadow/marks", { source: "own", invoice_id: "AP-0001", did: "paid" }, clerk.session],
  ];
  for (const [m, p, body, k] of also) await c.req(m, p, { key: k ?? t.session, body, headers: k ? {} : stepUp });
  return { ...t, slug, cfo, clerk, stepUp, cfoStepUp };
}

/** The supplier's invoice with its own number and total, so no two are the same bill. */
const variant = (s: string, mark: string, n: number) => s.replace(/(GmbH|B\.V\.)/, `${mark} $1`).replace(/BTX-2026-21/g, `BTX-${mark}-${n}`).replace(/ZV-4471/g, `ZV-${mark}-${n}`);

/** Numbers only A has: an invoice in its books, an invoice and a payment proposal in its engine. */
export const ONLY_A = { booked: "AP-0091", invoice: "AP-0007", proposal: "P-0002" };
export const A_MARK = "QZAVARK", B_MARK = "QZBOREL";
/** A has more of everything, so some of its ids exist nowhere in B; the first ids are the same in both. */
export async function twins(): Promise<{ c: TestCloud; A: Twin; B: Twin }> {
  const c = testCloud({ engine: true });
  const A = await furnish(c, "twin-a", A_MARK, Array.from({ length: 7 }, (_x, i) => variant(i % 2 ? NL : EN, A_MARK, i + 1)));
  // One invoice, supplier, payment more in A's books than in B's: numbers B does not have.
  const at = "2026-11-06T09:00:00Z", more = { updated_at: at, body: { note: `body ${A_MARK}` } };
  const held = await new TenantDb(c.env.sql, A.id).one<{ sha256: string }>("documents", {});
  await applySync(new TenantDb(c.env.sql, A.id), c.env.blobs, SyncBatch.parse({
    vendors: [{ id: "ben_91", name: `Extra ${A_MARK}`, status: "active", ...more }],
    invoices: [{ id: ONLY_A.booked, vendor: `Extra ${A_MARK}`, invoice_no: `X-${A_MARK}`, due_date: "2026-11-20", currency: "EUR", total: "91.00", status: "BOOKED", doc_sha256: held!.sha256, received_at: at, ...more }],
    payments: [{ id: "pay_91_only", invoice_id: ONLY_A.booked, status: "PAID", ...more }],
  }), c.clock.now, { kind: "key", principal: "" });
  const B = await furnish(c, "twin-b", B_MARK, [variant(EN, B_MARK, 1)]);
  return { c, A, B };
}

const ID_KEY = /(^|_)(id|ids|sha256|credential|credential_id|token|slug|device|seq|key|ref|receipt|month)$/i;
/** Every id-like value of a company: from its rows in every table, and from every answer its own owner gets. */
export async function idsOf(raw: Sql, t: Twin, answers: unknown[]): Promise<Map<string, string>> {
  const found = new Map<string, string>(); // value -> where it was found first
  const note = (v: unknown, where: string) => { if ((typeof v === "string" || typeof v === "number") && /^[A-Za-z0-9:_.=-]{2,130}$/.test(String(v)) && !found.has(String(v))) found.set(String(v), where); };
  for (const { name } of await raw.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table'")) {
    const cols = await raw.all<{ name: string; pk: number }>(`PRAGMA table_info(${name})`);
    if (!cols.some((x) => x.name === "tenant_id")) continue;
    const want = cols.filter((x) => x.name !== "tenant_id" && (x.pk > 0 || ID_KEY.test(x.name))).map((x) => x.name);
    if (want.length) for (const r of await raw.all(`SELECT ${want.join(", ")} FROM ${name} WHERE tenant_id = ? LIMIT 400`, [t.id])) for (const w of want) note(r[w], `${name}.${w}`);
  }
  const walk = (v: unknown, k: string, at: string) => {
    if (Array.isArray(v)) for (const x of v) walk(x, k, at);
    else if (v && typeof v === "object") for (const [a, b] of Object.entries(v)) walk(b, a, at);
    else if (ID_KEY.test(k)) note(v, `${at} ${k}`);
  };
  for (const a of answers) walk(a, "", "answer");
  return found;
}

/** An id of the same shape that no company has: each letter and digit exchanged for another of its kind. */
export function likeButNobodys(id: string, taken: ReadonlySet<string>): string {
  // The word before the id (tk_…) stays; a random id may hold or end in an underscore itself.
  const kind = /^[a-z]+_(?=.)/.exec(id)?.[0].length ?? 0;
  for (let i = 0; i < 50; i += 1) {
    const seq = /^(.*?)(\d+)$/.exec(id);
    const v = seq && seq[1]!.length <= 4 ? `${seq[1]}${String(Number(seq[2]) + 7000 + i).padStart(seq[2]!.length, "0")}`
      : [...id].map((ch, j) => (j < kind ? ch : /[0-9]/.test(ch) ? String(randomInt(10)) : /[a-f]/.test(ch) ? "abcdef"[randomInt(6)]! : /[g-z]/.test(ch) ? "ghijklmnopqrstuvwxyz"[randomInt(20)]! : /[A-Z]/.test(ch) ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[randomInt(26)]! : ch)).join("");
    if (v !== id && !taken.has(v)) return v;
  }
  throw new Error(`no stand-in for ${id}`);
}

/** Rows of A's own in every table no door filled: each free text carries A's mark. Tables whose rules refuse such a row come back. */
export async function fillEmpty(raw: Sql, t: Twin, mark: string, at: string): Promise<{ filled: string[]; refused: string[] }> {
  const filled: string[] = [], refused: string[] = [];
  for (const { name, sql } of await raw.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'table'")) {
    const cols = await raw.all<{ name: string; type: string; notnull: number; pk: number }>(`PRAGMA table_info(${name})`);
    if (!cols.some((x) => x.name === "tenant_id") || (await raw.first(`SELECT 1 AS x FROM ${name} WHERE tenant_id = ? LIMIT 1`, [t.id]))) continue;
    const one = (col: string, type: string): SqlValue => {
      const pick = new RegExp(`\\b${col}\\b[^,]*?IN \\('([^']+)'`).exec(sql)?.[1]
        // One row per company, under one fixed id. Not where a made-up row would close the company's own keys.
        ?? (/key|seal|mark/.test(name) ? undefined : new RegExp(`\\bCHECK \\(${col} = '([^']+)'\\)`).exec(sql)?.[1]);
      return col === "tenant_id" ? t.id : pick ?? (/INT|REAL|NUM/i.test(type) ? 1 : /_json$/.test(col) ? JSON.stringify({ name: mark }) : /sha256$/.test(col) ? "a1".repeat(32) : /(_at|^at|_since|ends|starts|expires)$/.test(col) ? (/expires|ends/.test(col) ? "2027-06-01T00:00:00.000Z" : at)
        : /currency/.test(col) ? "EUR" : /^(day)$/.test(col) ? at.slice(0, 10) : /^month$/.test(col) ? at.slice(0, 7) : /user/.test(col) ? t.owner : `${mark}_${col}`);
    };
    // Settled, ended and removed rows are not shown: such columns stay empty where they may.
    const use = cols.filter((x) => x.notnull || x.pk || !/^(revoked|removed|used|ended|disabled|decided|cancelled|wiped|erased|released|opened)_/.test(x.name));
    try { await raw.run(`INSERT INTO ${name} (${use.map((x) => x.name).join(", ")}) VALUES (${use.map(() => "?").join(", ")})`, use.map((x) => one(x.name, x.type))); filled.push(name); } catch (e) { refused.push(`${name}: ${(e as Error).message.slice(0, 90)}`); }
  }
  return { filled, refused };
}
