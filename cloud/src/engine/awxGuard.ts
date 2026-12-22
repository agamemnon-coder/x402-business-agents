// The Cloud's lock in front of every Airwallex action (14 Nov): the admin's switches and the daily caps, read from the
// deployment's own tables (cloud/src/try/switches.ts). Fail closed: a missing switch is OFF, a missing cap is 0, a
// table that cannot be read stops Airwallex and the simulated bank takes the step, labelled.
//
//   awx_act                   on: a signed-in company's actions may use the Airwallex sandbox (off by default)
//   awx_act_try               on: a /try visitor's test company may too (off by default)
//   awx_act_company_cents_day the most one company moves at Airwallex in a UTC day, in cents (EUR, USD, GBP counted together)
//   awx_act_global_cents_day  the most all companies together move at Airwallex in a UTC day, in cents
//
// What a money call speaks for is written once per request_id, in one statement that also checks both caps, so two
// payments at once can never pass a cap together and a retry under the same request_id is never counted twice.
//
// A pilot company (10 Dec 2026; ../pilot.ts, docs/pilot/sandbox.md): its own caps on money out to a supplier (the most
// one payment, a UTC day and a UTC month move, and its whole budget) are checked in that same statement, so over any of
// them nothing is sent; caps that cannot be read stop the call (fail closed). An ordinary company: as before.
//
// What a company is told (invariant 4; security review, 16 Dec 2026): its own use and the caps, never what the other
// companies moved. The sum across companies decides a payment's fate here and stays here: neither caps() nor a refusal's
// words carry it (a company polling it would read each other company's payment, its amount and when, as the difference).
import { freezeState } from "../platformFreeze.js";
import { FROZEN_PREFIX } from "../../../src/lib/platformFreeze.js";
import type { ActGuard, SpendKind } from "../../../src/airwallex/routedRail.js";
import { ActCapReached, CompanyClosed } from "../../../src/airwallex/routedRail.js";
import type { Sql } from "../store.js";
import { num, on, readSwitches, type Switches } from "../try/switches.js";
import { askedAgain } from "./closedCompany.js";
import { companyMode, overCap, pilotSpendSql, pilotUse, SPEND_TABLE, type PilotCaps } from "../pilot.js";
import { endedWords, pilotWindow } from "../pilotWindow.js";
import { isPilotFive } from "../try/pilotFiveCompany.js";

/**
 * A trial of the pilot in 5 minutes (../try/pilotFive.ts) sends nothing to Airwallex, whatever the switches say
 * (re-review, 21 Dec 2026): refused here by name, not only by the routes a trial is given. A row that cannot be read
 * refuses as well. The words, or null for any other company.
 */
async function trialRefusal(sql: Sql, tenantId: string): Promise<string | null> {
  try {
    return (await readAgain(() => isPilotFive(sql, tenantId))) ? TRIAL_WORDS : null;
  } catch { return "whether this company is a trial could not be read: nothing is sent to Airwallex"; }
}
/** A read that failed is asked again at once, up to twice (./closedCompany.ts askedAgain); then its error is thrown, and the caller sends nothing. */
async function readAgain<T>(read: () => Promise<T>): Promise<T> {
  const got = await askedAgain(() => read().then((v) => ({ v }), (e: unknown) => ({ e })), (r) => "e" in r);
  if ("e" in got) throw got.e;
  return got.v;
}
const TRIAL_WORDS = "a trial of the pilot in 5 minutes sends nothing to Airwallex: its payments stand on the simulated bank";

export { SPEND_TABLE };
const ready = new WeakSet<Sql>();

export interface GuardOpts {
  sql: Sql;
  tenantId: string;
  /** Whether the deployment holds the gateway binding at all. */
  gateway: boolean;
  now?: () => Date;
  /** How long a read of the switches is kept (default 5 s): the kill switch takes effect within that. */
  cacheMs?: number;
}

const money = (c: number) => (c / 100).toFixed(2);

export function cloudGuard(o: GuardOpts): ActGuard & { caps(): Promise<{ company_cents_day: number; global_cents_day: number; company_used_cents: number; currencies: string[] }> } {
  const now = o.now ?? (() => new Date());
  let cached: { at: number; s: Switches | null } | null = null;
  const switches = async (): Promise<Switches | null> => {
    if (cached && now().getTime() - cached.at < (o.cacheMs ?? 5000)) return cached.s;
    let s: Switches | null;
    try { s = await readAgain(() => readSwitches(o.sql)); } catch { s = null; }
    cached = { at: now().getTime(), s };
    return s;
  };
  const table = async () => {
    if (ready.has(o.sql)) return;
    await o.sql.exec(SPEND_TABLE);
    ready.add(o.sql);
  };
  const day = () => now().toISOString().slice(0, 10);
  /** What one company moved at Airwallex today: always named by its tenant (the cap across companies is checked in SQL only). */
  const used = async (tenant: string) => {
    await table();
    const r = await o.sql.first<{ c: number | null }>("SELECT SUM(cents) AS c FROM awx_act_spend WHERE day = ? AND tenant = ?", [day(), tenant]);
    return Number(r?.c ?? 0);
  };
  const capsOf = (s: Switches) => ({ company: num(s, "awx_act_company_cents_day"), global: num(s, "awx_act_global_cents_day") });

  /**
   * A closed company sends nothing more (re-review, 22 Dec 2026): in its retention window its engine still opens to look
   * up and adopt what is already at Airwallex (blocked() lets those reads through), but no money moves, also not a
   * payment its resume would send again because the bank never had it, nor a batch made before it closed. Read on every
   * call, never cached. A company that is not there, or a mark that cannot be read: nothing is sent.
   */
  const sendable = async (): Promise<void> => {
    // One read that fails is asked again at once (./closedCompany.ts askedAgain): a refusal here ends a signed payment.
    const row = await askedAgain(() => o.sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [o.tenantId]).catch(() => "unread" as const), (r) => r === "unread");
    if (row === "unread") throw new CompanyClosed("whether this company is closed could not be read; nothing is sent");
    if (!row) throw new CompanyClosed("no such company; nothing is sent");
    if (row.closed_at) throw new CompanyClosed("this company is closed: nothing more is sent to Airwallex");
  };

  return {
    sendable,

    async blocked() {
      if (!o.gateway) return "this deployment has no Airwallex gateway";
      const trial = await trialRefusal(o.sql, o.tenantId);
      if (trial) return trial;
      // The platform freeze (../platformFreeze.ts), before anything else is asked: nothing is sent while it stands.
      if ((await askedAgain(() => freezeState(o.sql), (f) => f.unreadable === true)).on) return `${FROZEN_PREFIX}: nothing is sent to Airwallex until it is lifted`;
      const s = await switches();
      if (!s) return "the switches could not be read";
      if (!on(s, "awx_act")) return "Airwallex actions are switched off (awx_act)";
      if (o.tenantId.startsWith("t_try_") && !on(s, "awx_act_try")) return "Airwallex actions are off for /try test companies (awx_act_try)";
      const c = capsOf(s);
      if (c.company <= 0 || c.global <= 0) return "no daily cap is set for Airwallex actions";
      return null;
    },

    async spend(a: { key: string; kind: SpendKind; currency: string; cents: number }): Promise<boolean> {
      if (!Number.isSafeInteger(a.cents) || a.cents <= 0) throw new ActCapReached("an amount above zero is needed");
      const trial = await trialRefusal(o.sql, o.tenantId);
      if (trial) throw new ActCapReached(trial);
      const s = await switches();
      if (!s) throw new ActCapReached("the caps could not be read; nothing is sent");
      await sendable();
      const c = capsOf(s);
      await table();
      // The pilot's own caps (../pilot.ts): read on every call, never cached; unreadable, nothing is sent.
      let pilot: PilotCaps | null;
      let ended: string | null = null;
      try {
        const mode = await readAgain(() => companyMode(o.sql, o.tenantId));
        pilot = mode?.caps ?? null;
        // 18 Dec 2026: after a pilot's 30 days nothing is sent, also a payment approved before its end (../pilotWindow.ts).
        const w = mode?.pilot ? await readAgain(() => pilotWindow(o.sql, o.tenantId, now())) : null;
        if (w?.ended === "days") ended = endedWords(w, "pay");
      } catch { throw new ActCapReached("the pilot's caps could not be read; nothing is sent"); }
      if (ended) throw new ActCapReached(ended);
      const key = `${o.tenantId}:${a.key}`;
      const d = day();
      const at = now().toISOString();
      const extra = pilotSpendSql(pilot, o.tenantId, a.kind, a.cents, now());
      const done = await o.sql.run(
        `INSERT INTO awx_act_spend (key, tenant, day, kind, currency, cents, at)
         SELECT ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT COALESCE(SUM(cents), 0) FROM awx_act_spend WHERE day = ? AND tenant = ?) + ? <= ?
           AND (SELECT COALESCE(SUM(cents), 0) FROM awx_act_spend WHERE day = ?) + ? <= ?
           AND NOT EXISTS (SELECT 1 FROM awx_act_spend WHERE key = ?)${extra.sql}`,
        [key, o.tenantId, d, a.kind, a.currency, a.cents, at, d, o.tenantId, a.cents, c.company, d, a.cents, c.global, key, ...extra.params],
      );
      if (done.changes === 1) return true;
      // Spoken for already under this request_id (a retry): counted once, allowed again.
      if (await o.sql.first("SELECT 1 FROM awx_act_spend WHERE key = ?", [key])) return false;
      if (pilot && extra.sql) {
        const why = overCap(pilot, await pilotUse(o.sql, o.tenantId, now()), a.cents);
        if (why) throw new ActCapReached(`${why}: nothing was sent`);
      }
      const mine = await used(o.tenantId);
      if (mine + a.cents > c.company) throw new ActCapReached(`this company's daily cap for Airwallex actions is ${money(c.company)}; ${money(mine)} is used today and this needs ${money(a.cents)}`);
      // The other companies' use is not said: only that the cap across all of them leaves no room for this one today.
      throw new ActCapReached(`the daily cap for Airwallex actions across all companies is ${money(c.global)} and leaves no room today for this ${money(a.cents)}; nothing was sent`);
    },

    async release(key: string) {
      await table();
      await o.sql.run("DELETE FROM awx_act_spend WHERE key = ?", [`${o.tenantId}:${key}`]);
    },

    async caps() {
      const s = (await switches()) ?? {};
      const c = capsOf(s);
      // This company's use only: never the sum across companies (see the head of this file).
      return { company_cents_day: c.company, global_cents_day: c.global, company_used_cents: await used(o.tenantId), currencies: ["EUR", "USD", "GBP"] };
    },
  };
}
