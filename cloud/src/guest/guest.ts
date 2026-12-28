// "Try as guest" (13 Nov, owner): one button on the console's sign-in opens a demo company, read-only, with no passkey and
// no e-mail. The company is made from the batches in ./seed.gen.ts (npm run cloud:guest-seed: the runner's own code on
// stand-ins, no network, no model), applied through the same sync a runner's push goes through. It is labelled demo
// data everywhere: no real money, no real company, nothing it shows moved on a real rail.
//
// What a guest can do: read. The guest is a person with the viewer role (read scope only), so every write route
// answers 403 by the same check that guards any company (cloud/src/auth.ts need). The company has no keys, no
// connections, no Airwallex account and no engine: nothing in it can reach a rail. All guests share one viewer; signing
// out does not end the others' sessions (app.ts /v1/auth/logout), and a session lasts its 15 minutes.
//
// Its dates follow today (30 Nov; it showed "figures as of 12 Nov", its invoices overdue): the seed's month ends on
// SEED_END, and the company is made with every date in it moved forward by whole days (shiftDays) so that its month
// ends on the newest SEED_END's time of day that has passed. Its audit and ledger chains are hashed again over the
// moved dates (./chains.ts, the same functions the sync checks them with), and it is made again on a new day. The
// documents' PDFs are the seed's bytes: the dates printed in them are the seed's own. Before SEED_END nothing moves.

import { logEvent } from "../log.js";
import { applySync, SyncBatch } from "../sync.js";
import { auditRowHash, GENESIS, ledgerEntryHash, type AuditRowIn, type LedgerEntryIn } from "../chains.js";
import { sessionToken } from "../auth.js";
import type { Blobs, Sql } from "../store.js";
import { TENANT_TABLES, TenantDb } from "../tenant.js";
// The end day only: the batches are read from the deployment's own file (./seedFile.ts), never bundled.
import { DEMO_END as SEED_END_OF_SEED } from "./seed.gen.js";
import { seedBatches, type SeedBatch } from "./seedFile.js";
import { DEMO_MONEY_LOOP } from "./moneyLoop.gen.js";
import { moneyLoopSha, type MoneyLoopSnapshot } from "../moneyLoop.js";

export const DEMO_TENANT = "t_demo_company";
export const DEMO_SLUG = "purser-demo";
export const DEMO_NAME = "Northwind Outdoor (demo company)";
export const GUEST_USER = "u_guest";
export const GUEST_NAME = "Guest (demo)";
/** The day and time the seed's own month ends (cloud/scripts/guestSeed.ts). */
export const SEED_END: string = SEED_END_OF_SEED;
const DAY = 86_400_000;
/** Whole days the demo company's dates move at `now`: as many as have passed since SEED_END; 0 before it. */
export const shiftDays = (now: Date): number => Math.max(0, Math.floor((now.getTime() - Date.parse(SEED_END)) / DAY));
/** The demo company's last moment at `now`: SEED_END moved by shiftDays (ISO, no milliseconds). */
export const demoEnd = (now: Date): string => (shiftDays(now) ? new Date(Date.parse(SEED_END) + shiftDays(now) * DAY).toISOString().replace(".000Z", "Z") : SEED_END);
/**
 * The demo company's last moment as it was last made in this isolate (a live binding: ensureDemoCompany sets it).
 * Prefer demoEnd(now), which needs no company made first.
 */
export let DEMO_END: string = SEED_END;
export const isDemoTenant = (tenantId: string): boolean => tenantId === DEMO_TENANT;

/** An ISO date (with or without its time) on its own: not part of an id, a number or a hash. */
const ISO_DATE = /(?<![0-9A-Za-z])(\d{4})-(\d{2})-(\d{2})(?=T\d|(?![0-9A-Za-z-]))/g;
/** A string with every ISO date in it moved by `days` whole days. */
export function shiftText(s: string, days: number): string {
  if (!days) return s;
  return s.replace(ISO_DATE, (m, y: string, mo: string, d: string) => {
    const t = Date.UTC(Number(y), Number(mo) - 1, Number(d));
    const back = new Date(t);
    if (back.getUTCFullYear() !== Number(y) || back.getUTCMonth() !== Number(mo) - 1 || back.getUTCDate() !== Number(d)) return m;
    return new Date(t + days * DAY).toISOString().slice(0, 10);
  });
}
/** A JSON value with every ISO date in its strings moved; a document's bytes (base64) are left as they are. */
function shiftJson<T>(v: T, days: number, key = ""): T {
  if (typeof v === "string") return (key === "base64" ? v : shiftText(v, days)) as T;
  if (Array.isArray(v)) return v.map((x) => shiftJson(x, days)) as T;
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, shiftJson(x, days, k)])) as T;
  return v;
}

interface Seed { days: number; batches: Record<string, unknown>[]; moneyLoop: MoneyLoopSnapshot; head: string }
let seedCache: { days: number; seed: Seed } | null = null;

/**
 * The seed as the demo company is made at `now`: its dates moved by shiftDays(now), its audit rows and ledger entries
 * chained again in order over the moved dates (each row's prev_hash the one before's hash, from the genesis), and the
 * head of that chain. Kept for the day it was made for.
 */
export async function shiftedSeed(now: Date): Promise<Seed> {
  const days = shiftDays(now);
  if (seedCache?.days === days) return seedCache.seed;
  const make = async (): Promise<Seed> => {
    const made = await seedBatches();
    if (!days) return { days, batches: made, moneyLoop: DEMO_MONEY_LOOP, head: seedHead(made) };
    const batches = shiftJson(made, days);
    let prev = GENESIS;
    for (const r of batches.flatMap((b) => (b.audit_rows ?? []) as AuditRowIn[]).sort((a, b) => a.seq - b.seq)) { r.prev_hash = prev; r.row_hash = await auditRowHash(r); prev = r.row_hash; }
    const head = prev;
    prev = GENESIS;
    for (const e of batches.flatMap((b) => (b.ledger_entries ?? []) as LedgerEntryIn[]).sort((a, b) => a.entry_id - b.entry_id)) { e.prev_hash = prev; e.entry_hash = await ledgerEntryHash(e); prev = e.entry_hash; }
    return { days, batches, moneyLoop: shiftJson(DEMO_MONEY_LOOP, days), head };
  };
  const seed = await make();
  seedCache = { days, seed };
  return seed;
}

/** The seed's own fingerprint: the newest audit row's hash in its batches. The company is current when its chain ends there. */
export function seedHead(batches: readonly SeedBatch[]): string {
  let head = "";
  for (const b of batches) for (const r of ((b as { audit_rows?: { row_hash: string }[] }).audit_rows ?? [])) head = r.row_hash;
  return head;
}

/**
 * The demo company, made once per deployment (and again when the seed changes): the tenant, the guest viewer, then the
 * seed's batches through applySync. Safe to call on every guest sign-in: a current company is left as it is.
 */
export async function ensureDemoCompany(sql: Sql, blobs: Blobs, now: Date): Promise<void> {
  let seed: Seed;
  try { seed = await shiftedSeed(now); } catch (e) {
    // The batches could not be read now: a company made before stays as it is, and is made anew once they can be.
    if (!(await sql.first("SELECT 1 FROM audit_rows WHERE tenant_id = ? LIMIT 1", [DEMO_TENANT]))) throw e;
    logEvent("error", "demo_company_file_missing", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    return;
  }
  DEMO_END = demoEnd(now);
  const want = seed.head;
  const head = async () => (await sql.first<{ row_hash: string }>("SELECT row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1", [DEMO_TENANT]))?.row_hash ?? null;
  const t = await sql.first<{ id: string }>("SELECT id FROM tenants WHERE id = ?", [DEMO_TENANT]);
  if (t && (await head()) === want) return ensureDemoMoneyLoop(sql, blobs, now, seed.moneyLoop);
  const iso = now.toISOString();
  if (!t) {
    await sql.batch([
      { sql: "INSERT OR IGNORE INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, ?, 'en', ?)", params: [DEMO_TENANT, DEMO_SLUG, DEMO_NAME, iso] },
      { sql: "INSERT OR IGNORE INTO users (tenant_id, id, display_name, role, language, created_at) VALUES (?, ?, ?, 'viewer', 'en', ?)", params: [DEMO_TENANT, GUEST_USER, GUEST_NAME, iso] },
    ]);
  } else {
    // An older seed: its rows go, the guest stays, and the new seed is applied from the start.
    await sql.batch(TENANT_TABLES.filter((x) => x !== "users").map((x) => ({ sql: `DELETE FROM ${x} WHERE tenant_id = ?`, params: [DEMO_TENANT] })));
  }
  const db = new TenantDb(sql, DEMO_TENANT);
  try {
    for (const b of seed.batches) await applySync(db, blobs, SyncBatch.parse(b), now, { kind: "key", principal: "" });
  } catch (e) {
    // Two first guests at once: the other one's seed won. Anything else is a real failure.
    if ((await head()) !== want) throw e;
  }
  await ensureDemoMoneyLoop(sql, blobs, now, seed.moneyLoop);
}

/**
 * The demo company's Cash & FX and Receivables (./moneyLoop.gen.ts, npm run cloud:money-loop-seed), through the same
 * sync a runner's push goes through; kept apart from the seed's batches so a company made before it gets it too. Its
 * generated_at is the demo's last day, so a new seed of it can keep the same one: the figures are compared too.
 */
async function ensureDemoMoneyLoop(sql: Sql, blobs: Blobs, now: Date, loop: MoneyLoopSnapshot = DEMO_MONEY_LOOP): Promise<void> {
  const want = await moneyLoopSha(loop);
  const current = async () => {
    const r = await sql.first<{ at: string; body_sha256: string }>("SELECT at, body_sha256 FROM money_loops WHERE tenant_id = ? AND id = 'latest'", [DEMO_TENANT]);
    return r?.at === loop.generated_at && r.body_sha256 === want;
  };
  if (await current()) return;
  try {
    await applySync(new TenantDb(sql, DEMO_TENANT), blobs, SyncBatch.parse({ money_loop: loop }), now, { kind: "key", principal: "" });
  } catch (e) {
    if (!(await current())) throw e;
  }
}

/** A guest's session: the shared viewer of the demo company, read only, 15 minutes. */
export async function guestSession(sql: Sql, blobs: Blobs, secret: string, now: Date): Promise<{ session: string; role: "viewer"; user_id: string; tenant: string; expires_in: number }> {
  await ensureDemoCompany(sql, blobs, now);
  const u = await sql.first<{ session_gen: number }>("SELECT session_gen FROM users WHERE tenant_id = ? AND id = ?", [DEMO_TENANT, GUEST_USER]);
  const token = await sessionToken(secret, { tenantId: DEMO_TENANT, userId: GUEST_USER, role: "viewer", gen: u?.session_gen ?? 0 }, now);
  return { session: token, role: "viewer", user_id: GUEST_USER, tenant: DEMO_SLUG, expires_in: 900 };
}
