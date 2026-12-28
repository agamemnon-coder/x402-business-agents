// What Claude may cost a company's engine, kept in the cloud's database (D1): the hard ceilings of src/engine/budget.ts
// on the cloud's side. An action that may ask Claude reserves its ceiling first: the smaller of the action cap and what
// the company, the visitor's address (public pool only), the pool's day and all time still allow. The reservation is
// one batch: the reservation row is written only when every cap and the number of actions in flight allow it, and each
// scope's spend grows by the whole ceiling at once. Settling gives back what the action did not use, or adds
// what it cost on top. A reservation is in flight until it is settled; one older than ten minutes (longer than any action
// runs) is closed at its full amount.
//
// The caps come from switches the owner sets (lane C's readSwitches); a missing one is off or 0, so nothing is spent
// until they are set. Amounts are micro-USD at list price (src/claude/pricing.ts). Nothing here moves money.
import type { CappedReason, Reservation } from "../../../src/engine/budget.js";
import type { Sql, SqlValue } from "../store.js";

/** Whose action this is: the company, its pool (public, event, jury or smoke) and, in the public pool, its visitor's address hash. */
export interface SpendScope { tenantId: string; pool: string; address: string | null }

/** A reservation older than this is closed at its full amount. */
export const STALE_MS = 10 * 60_000;

const isOn = (v: unknown) => v === "on" || v === true || v === 1 || v === "1";
const amount = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v) ? Number(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

// ---- The companies' part (24 Dec 2026) ----
// All time and the turns in flight are one pool for the whole deployment, so visitors could use up what a company's own
// reading needs. A quarter is kept: anonymous work stops before it. No total rises. Both sides are counted from the
// deploy on; what "all" held before is neither's, so visitors have three quarters of what was left then, and the demo
// does not stop at the deploy for what companies spent before it.

/** What companies and what visitors spent of the scope "all", each since these rows exist. */
export const ALL_SHARE = { companies: "all:company", visitors: "all:visitors" } as const;
/** What anonymous work may use of a cap that companies share. */
export const visitorsPart = (cap: number): number => cap - Math.ceil(cap / 4);
/** The actions in flight anonymous work may have; with one turn in all there is nothing to keep. */
export const visitorsTurns = (turns: number): number => (turns < 2 ? turns : visitorsPart(turns));
/** One ceiling on a scope; with `share`, the visitors' part of it: three quarters of what neither side had used before. */
export interface Ceiling { scope: string; share?: { companies: string; visitors: string }; cap: number }
/** The rows a ceiling reads. */
const scopesOf = (caps: Ceiling[]): string[] => [...new Set(caps.flatMap((c) => (c.share ? [c.scope, c.share.companies, c.share.visitors] : [c.scope])))];
/** What is left under a ceiling, by what its rows say. */
const leftUnder = (c: Ceiling, spent: Map<string, number>): number => {
  const at = (scope: string) => spent.get(scope) ?? 0;
  if (!c.share) return c.cap - at(c.scope);
  const before = at(c.scope) - at(c.share.companies) - at(c.share.visitors);
  return visitorsPart(Math.max(0, c.cap - before)) - at(c.share.visitors);
};
/** The same ceiling in SQL, for `micros` more (whole numbers: 4 x used <= 3 x left is visitorsPart). */
export const underCeiling = (c: Ceiling, micros: number): { sql: string; params: SqlValue[] } => {
  const at = "COALESCE((SELECT micros FROM try_spend WHERE scope = ?), 0)";
  if (!c.share) return { sql: `${at} + ? <= ?`, params: [c.scope, micros, c.cap] };
  const { companies, visitors } = c.share;
  return { sql: `4 * (${at} + ?) <= 3 * (? - (${at} - ${at} - ${at}))`, params: [visitors, micros, c.cap, c.scope, companies, visitors] };
};

/** Closes every open reservation older than ten minutes at its full amount; the number closed. */
export async function expireStale(sql: Sql, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - STALE_MS).toISOString();
  return (await sql.run("UPDATE try_resv SET state = 'expired' WHERE state = 'open' AND started_at < ?", [cutoff])).changes;
}

export function d1Spend(sql: Sql, switches: Record<string, unknown>, who: SpendScope, now: () => Date = () => new Date()) {
  // The hands-on demo's pools (a trial has its own all time, but takes turns from the same number).
  const visitors = who.pool === "public" || who.pool === "event" || who.pool === "jury";
  const turns = Math.max(0, amount(switches.max_inflight)), mayTake = visitors || who.pool === "trial" ? visitorsTurns(turns) : turns;
  const capsAt = (day: string): (Ceiling & { reason: CappedReason })[] => [
    { scope: `co:${who.tenantId}`, cap: amount(switches.cap_company_micros), reason: "company_cap" },
    // A trial (pool "trial", ../try/pilotFive.ts) is held to its address's day as the public demo is.
    ...((who.pool === "public" || who.pool === "trial") && who.address ? [{ scope: `addr:${who.address}:${day}`, cap: amount(switches.cap_addr_micros), reason: "address_cap" as const }] : []),
    { scope: `day:${who.pool}:${day}`, cap: amount(switches[`cap_day_micros_${who.pool}`]), reason: "pool_day_cap" },
    // Trials (pool "trial") count all time apart from everyone else (re-review, 21 Dec 2026): they never use up the demo's.
    who.pool === "trial"
      ? { scope: "all:trial", cap: amount(switches.cap_all_micros_trial), reason: "all_time_cap" }
      : { scope: "all", cap: amount(switches.cap_all_micros), reason: "all_time_cap" },
    ...(visitors ? [{ scope: "all", share: ALL_SHARE, cap: amount(switches.cap_all_micros), reason: "all_time_cap" as const }] : []),
  ];
  const spentOn = async (scopes: string[]): Promise<Map<string, number>> =>
    new Map((await sql.all<{ scope: string; micros: number }>(`SELECT scope, micros FROM try_spend WHERE scope IN (${scopes.map(() => "?").join(", ")})`, scopes)).map((r) => [r.scope, r.micros]));

  return {
    /**
     * `spare` (the Payer, early: work no one is waiting for yet): reserved only with room to spare, so it never takes
     * what an action a visitor waits on needs. Its full action ceiling must fit, and every cap must still have the larger
     * of another ceiling and a tenth of the cap left after it; one more action than it must still be allowed in flight.
     * Refused, the reason names the cap that is near (the day's cap: pool_day_cap).
     */
    async reserve(opts: { spare?: boolean } = {}): Promise<{ ok: true; reservation: Reservation } | { ok: false; reason: CappedReason }> {
      if (!isOn(switches.claude)) return { ok: false, reason: "switch_off" };
      const t = now();
      await expireStale(sql, t);
      const actionCap = amount(switches.cap_action_micros);
      const caps = capsAt(t.toISOString().slice(0, 10)).map((c) => ({ ...c, keep: opts.spare ? Math.max(actionCap, Math.ceil((c.share ? visitorsPart(c.cap) : c.cap) / 10)) : 0 }));
      const maxInflight = Math.max(0, mayTake - (opts.spare ? 1 : 0));
      // One company's share of them, where its pool has one (../pilotReads.ts PILOT_INFLIGHT_EACH); else all of them.
      const each = typeof switches.max_inflight_each === "number" ? switches.max_inflight_each : maxInflight;
      const grow = [...new Set(caps.map((c) => c.scope)), ...(who.pool === "pilot" ? [ALL_SHARE.companies] : visitors ? [ALL_SHARE.visitors] : [])];
      const spent = await spentOn(scopesOf(caps));
      const left = caps.map((c) => ({ ...c, left: leftUnder(c, spent) }));
      const out = left.find((c) => c.left <= 0);
      if (out) return { ok: false, reason: out.reason };
      const micros = Math.min(actionCap, ...left.map((c) => c.left));
      if (micros <= 0) return { ok: false, reason: "action_budget" };
      if (opts.spare) {
        const near = left.find((c) => c.left - actionCap < c.keep);
        if (near) return { ok: false, reason: near.reason };
      }

      const id = crypto.randomUUID();
      const under = caps.map((c) => underCeiling(c, micros + c.keep));
      // One batch, one transaction: the row only when every cap and the actions in flight allow it; each scope grows
      // only when the row is there. Two reservations racing cannot both pass a cap only one fits.
      await sql.batch([
        {
          sql: `INSERT INTO try_resv (id, tenant_id, micros, started_at, state) SELECT ?, ?, ?, ?, 'open'
                WHERE (SELECT COUNT(*) FROM try_resv WHERE state = 'open') < ? AND (SELECT COUNT(*) FROM try_resv WHERE state = 'open' AND tenant_id = ?) < ?
                ${under.map((u) => `AND ${u.sql}`).join(" ")}`,
          params: [id, who.tenantId, micros, t.toISOString(), maxInflight, who.tenantId, each, ...under.flatMap((u) => u.params)],
        },
        ...grow.map((scope) => ({
          sql: "INSERT INTO try_spend (scope, micros) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM try_resv WHERE id = ?) ON CONFLICT(scope) DO UPDATE SET micros = micros + excluded.micros",
          params: [scope, micros, id],
        })),
      ]);
      if (!(await sql.first("SELECT 1 AS ok FROM try_resv WHERE id = ?", [id]))) {
        // Another action got there first: say which limit it was.
        const open = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_resv WHERE state = 'open'"))?.n ?? 0;
        const mine = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_resv WHERE state = 'open' AND tenant_id = ?", [who.tenantId]))?.n ?? 0;
        if (open >= maxInflight || mine >= each) return { ok: false, reason: "busy" };
        const now2 = await spentOn(scopesOf(caps));
        return { ok: false, reason: caps.find((c) => micros + c.keep > leftUnder(c, now2))?.reason ?? "busy" };
      }
      return {
        ok: true,
        reservation: {
          micros,
          async settle(actualMicros: number) {
            // What it really cost, also when that is more than was reserved (25 Dec 2026, P18-022): cut off at the
            // reservation, an action whose text cost more than its estimate was a cost no cap ever saw. A cost that is no
            // number is the whole reservation, never nothing.
            const cost = Number.isFinite(actualMicros) ? Math.max(0, Math.ceil(actualMicros)) : micros;
            // Only an open reservation gives back what it did not use; an expired one was closed at its full amount, and
            // only what it cost on top of that is still added.
            const counts = cost > micros ? "state IN ('open', 'expired')" : "state = 'open'";
            await sql.batch([
              ...grow.map((scope) => ({ sql: `UPDATE try_spend SET micros = micros - ? WHERE scope = ? AND EXISTS (SELECT 1 FROM try_resv WHERE id = ? AND ${counts})`, params: [micros - cost, scope, id] })),
              { sql: `UPDATE try_resv SET state = 'settled', micros = ? WHERE id = ? AND ${counts}`, params: [cost, id] },
            ]);
          },
        },
      };
    },
    /** Whether the next action may ask Claude (the switch on and the company's cap not used up), its cap, and what it has spent or holds reserved. */
    async status(): Promise<{ on: boolean; cap_micros: number | null; spent_micros: number }> {
      const scope = `co:${who.tenantId}`;
      const spent = (await spentOn([scope])).get(scope) ?? 0;
      const cap = isOn(switches.claude) ? amount(switches.cap_company_micros) || null : null;
      return { on: cap !== null && spent < cap, cap_micros: cap, spent_micros: spent };
    },
  };
}
