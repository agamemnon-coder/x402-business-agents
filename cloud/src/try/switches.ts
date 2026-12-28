// The hands-on deployment's switches and caps (purser-try): one table, try_switches, that the admin sets through
// POST /v1/try/admin and every part of the demo reads through readSwitches. They fail closed: a missing row is OFF for
// an on/off switch and 0 for a cap, so nothing runs, spends or calls out until the owner sets it. The start limits are
// the one exception: a missing row takes a default, because they only ever narrow what "starts" (off when missing) allows.
//
// Lane A's spend ledger (cloud/src/engine/spend.ts) reads the Claude caps from here; the rail (C8) reads its limits.
import type { Sql } from "../store.js";
import { EXTRA_SWITCHES } from "./extraSwitches.js";

/**
 * Purser Cloud's Airwallex actions (cloud/src/engine/awxGuard.ts): off while missing. awx_act lets a signed-in company's
 * new suppliers, quotes, conversions, payouts, batches and deposits run at the Airwallex sandbox; awx_act_try lets a /try
 * visitor's test company too. Both need the daily caps below set above 0.
 */
export const AWX_ACT_SWITCHES = ["awx_act", "awx_act_try"] as const;

export type Switches = Record<string, string>;

/** On or off; a missing row is off. */
/**
 * pilot_five (21 Dec 2026, ./pilotFive.ts): the pilot in 5 minutes, a signed-in visitor's own sandbox company that reads
 * their own invoices; off while missing. Its company's upload needs no own_upload: the gate lets a pilot company's
 * session upload, and nobody else's (./gate.ts).
 */
export const ON_OFF = ["starts", "claude", "agents", "rail_awx", "rail_metal", "own_upload", "pilot_five", ...EXTRA_SWITCHES, ...AWX_ACT_SWITCHES] as const;

/** Whole numbers with a ceiling no `set` may pass; a missing row is 0 unless it has a default here. */
export const NUMBERS: Record<string, { ceiling: number; fallback: number }> = {
  // Claude, in micro-dollars (USD 1 = 1,000,000).
  // 19 Nov 2026: USD 100 all time (the owner's decision; was USD 78).
  cap_all_micros: { ceiling: 100_000_000, fallback: 0 },
  cap_day_micros_public: { ceiling: 30_000_000, fallback: 0 },
  cap_day_micros_event: { ceiling: 30_000_000, fallback: 0 },
  cap_day_micros_jury: { ceiling: 30_000_000, fallback: 0 },
  cap_day_micros_smoke: { ceiling: 5_000_000, fallback: 0 },
  cap_company_micros: { ceiling: 1_000_000, fallback: 0 },
  // 12 Dec (the pilot programme, ../pilotReads.ts): a pilot company's own caps, over its 100 reads; unset (0), the
  // pilot's defaults apply (USD 25 a company, USD 50 a UTC day across every pilot).
  cap_company_micros_pilot: { ceiling: 50_000_000, fallback: 0 },
  cap_day_micros_pilot: { ceiling: 100_000_000, fallback: 0 },
  cap_addr_micros: { ceiling: 3_000_000, fallback: 0 },
  // 21 Dec 2026 (money-path review, L3): the trials' own pool (./pilotFive.ts); unset (0), its defaults apply
  // (./pilotFiveCompany.ts TRIAL_CLAUDE_CAPS: USD 5 a company, USD 5 an address a day, USD 20 a UTC day across trials,
  // USD 50 all time across trials, counted apart from cap_all_micros so trials never use up the demo's).
  cap_company_micros_trial: { ceiling: 10_000_000, fallback: 0 },
  cap_addr_micros_trial: { ceiling: 10_000_000, fallback: 0 },
  cap_day_micros_trial: { ceiling: 50_000_000, fallback: 0 },
  cap_all_micros_trial: { ceiling: 100_000_000, fallback: 0 },
  cap_action_micros: { ceiling: 500_000, fallback: 0 },
  // Of cap_all_micros, max_inflight and cap_day_micros_ask, visitors stop at three quarters (of all time: of what was left
  // when the two were first counted apart): the rest is kept for the companies' own work (24 Dec 2026,
  // ../engine/spend.ts visitorsPart). The totals here hold for everyone together.
  max_inflight: { ceiling: 20, fallback: 0 },
  // Ask Purser (cloud/src/ask/limits.ts, 20 Nov): Claude's day for the chat and one address's day, in micro-dollars (0:
  // no live answers); the questions per address and hour, and a day for all visitors and as many again for all
  // companies (counted apart, so twice this in all), with defaults (they only narrow).
  cap_day_micros_ask: { ceiling: 5_000_000, fallback: 0 },
  cap_ask_addr_micros: { ceiling: 200_000, fallback: 0 },
  ask_per_address_hour: { ceiling: 300, fallback: 30 },
  ask_per_day: { ceiling: 50_000, fallback: 3_000 },
  // A signed-in company's Ask Purser (POST /v1/ask/company, X-PLAN-113): questions per person and per company, an hour
  // and a UTC day, on top of the address limits (defaults; they only narrow).
  ask_person_hour: { ceiling: 500, fallback: 30 },
  ask_person_day: { ceiling: 5_000, fallback: 150 },
  ask_company_hour: { ceiling: 2_000, fallback: 120 },
  ask_company_day: { ceiling: 20_000, fallback: 600 },
  // Starts.
  starts_per_address_hour: { ceiling: 50, fallback: 5 },
  // An IPv6 /48 holds 65,536 /64s: its starts in an hour are counted together too (security sweep 2, 15 Nov).
  starts_per_48_hour: { ceiling: 200, fallback: 20 },
  // The event and jury pools, per address and hour (security review, 16 Nov): their token is on the stage QR, so it is
  // not a secret; looser than the public pool's, since a venue's Wi-Fi puts a whole room behind one address.
  starts_per_address_hour_pooled: { ceiling: 500, fallback: 60 },
  starts_per_day_public: { ceiling: 2_000, fallback: 300 },
  starts_per_day_event: { ceiling: 2_000, fallback: 300 },
  starts_per_day_jury: { ceiling: 500, fallback: 100 },
  // The Airwallex sandbox and Alta testnet legs (a missing row is 0: no calls).
  awx_calls_day: { ceiling: 1_500, fallback: 0 },
  awx_eur_day: { ceiling: 10_000, fallback: 0 },
  metal_calls_day: { ceiling: 1_000, fallback: 0 },
  // Purser Cloud's Airwallex actions, in cents a UTC day (EUR, USD, GBP counted together; a missing row is 0: nothing moves).
  // 10 Dec (owner, the pilot programme): EUR 20,000 a company and EUR 200,000 across all companies a UTC day, test money
  // only (the shared Airwallex sandbox); a pilot's own caps (../pilot.ts) hold below these.
  awx_act_company_cents_day: { ceiling: 2_000_000, fallback: 0 },
  awx_act_global_cents_day: { ceiling: 20_000_000, fallback: 0 },
};

export type Pool = "public" | "event" | "jury";
/** A token that puts a company in the event or jury pool until a moment; only its SHA-256 is stored. */
export interface PoolToken { sha256: string; pool: "event" | "jury"; until: string }
export const MAX_TOKENS = 8;

export class SwitchRefused extends Error {}

/** Every switch row, by key. A table that cannot be read throws: the caller fails closed. */
export async function readSwitches(sql: Sql): Promise<Switches> {
  const rows = await sql.all<{ key: string; value: string }>("SELECT key, value FROM try_switches");
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

/** Only the value "on" is on. */
export function on(s: Switches, key: string): boolean {
  return s[key] === "on";
}

/** A number switch: its row as a whole number in range, else its fallback (0 for the caps). A bad row is the fallback, never more. */
export function num(s: Switches, key: string): number {
  const spec = NUMBERS[key];
  if (!spec) return 0;
  const raw = s[key];
  if (raw === undefined || !/^\d{1,12}$/.test(raw)) return spec.fallback;
  return Math.min(Number(raw), spec.ceiling);
}

const TOKEN = /^[0-9a-f]{64}$/;
/** The stored tokens; a row that does not parse holds none (no token works, so the pools close, not open). */
export function tokensOf(s: Switches): PoolToken[] {
  try {
    const v = JSON.parse(s.tokens ?? "[]") as unknown;
    return parseTokens(v) ?? [];
  } catch { return []; }
}

function parseTokens(v: unknown): PoolToken[] | null {
  if (!Array.isArray(v) || v.length > MAX_TOKENS) return null;
  const out: PoolToken[] = [];
  for (const t of v) {
    if (!t || typeof t !== "object") return null;
    const { sha256, pool, until } = t as Record<string, unknown>;
    if (typeof sha256 !== "string" || !TOKEN.test(sha256) || (pool !== "event" && pool !== "jury") || typeof until !== "string" || Number.isNaN(Date.parse(until))) return null;
    out.push({ sha256, pool, until: new Date(until).toISOString() });
  }
  return out;
}

/** A value the admin may set for a key, normalized; a key that is not a switch, or a value past its ceiling, is refused. */
export function checkSwitch(key: string, value: string): string {
  if ((ON_OFF as readonly string[]).includes(key)) {
    if (value !== "on" && value !== "off") throw new SwitchRefused(`${key} is "on" or "off"`);
    return value;
  }
  const spec = NUMBERS[key];
  if (spec) {
    if (!/^\d{1,12}$/.test(value)) throw new SwitchRefused(`${key} is a whole number from 0 to ${spec.ceiling}`);
    if (Number(value) > spec.ceiling) throw new SwitchRefused(`${key} may be at most ${spec.ceiling}; ${value} is past its ceiling`);
    return String(Number(value));
  }
  if (key === "tokens") {
    let v: unknown;
    try { v = JSON.parse(value); } catch { throw new SwitchRefused("tokens is a JSON list of {sha256, pool, until}"); }
    const t = parseTokens(v);
    if (!t) throw new SwitchRefused(`tokens is a JSON list of at most ${MAX_TOKENS} {sha256 (hex), pool (event or jury), until (a date)}`);
    return JSON.stringify(t);
  }
  throw new SwitchRefused(`${key} is not a switch of this deployment`);
}

/**
 * Sets a switch only if it still holds `old` (null: no row yet), in one statement; false when another write came
 * first. The admin's token op uses it, so two tokens made at once are both kept.
 */
export async function setSwitchIf(sql: Sql, key: string, value: string, old: string | null, now: Date): Promise<boolean> {
  const v = checkSwitch(key, value);
  const iso = now.toISOString();
  const done = old === null
    ? await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING", [key, v, iso])
    : await sql.run("UPDATE try_switches SET value = ?, updated_at = ? WHERE key = ? AND value = ?", [v, iso, key, old]);
  if (done.changes !== 1) return false;
  await sql.run("INSERT INTO try_admin_log (at, key, old, new) VALUES (?, ?, ?, ?)", [iso, key, key === "tokens" ? tokenCount(old) : old, key === "tokens" ? tokenCount(v) : v]);
  return true;
}

/** The tokens row in the admin log: how many, never their hashes. */
const tokenCount = (v: string | null) => (v === null ? null : `[${tokensOf({ tokens: v }).length} tokens]`);

/** Sets a switch and writes the admin log (the key, the old and the new value; never who or with which token). */
export async function setSwitch(sql: Sql, key: string, value: string, now: Date): Promise<{ key: string; old: string | null; value: string }> {
  const v = checkSwitch(key, value);
  const iso = now.toISOString();
  const old = (await sql.first<{ value: string }>("SELECT value FROM try_switches WHERE key = ?", [key]))?.value ?? null;
  await sql.batch([
    { sql: "INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", params: [key, v, iso] },
    { sql: "INSERT INTO try_admin_log (at, key, old, new) VALUES (?, ?, ?, ?)", params: [iso, key, key === "tokens" ? tokenCount(old) : old, key === "tokens" ? tokenCount(v) : v] },
  ]);
  return { key, old: key === "tokens" ? null : old, value: v };
}
