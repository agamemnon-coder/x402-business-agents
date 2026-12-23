// The CFO app's Stats and Daily brief (docs/headless.md): figures from the company's own records only (its engine's
// invoices and the stand-in bank's balances, test money), never estimated. Each figure says where it comes from; with no
// engine in the cloud, the answer says so and shows none.

import type { EngineApi } from "../engine/api.js";
import { TenantDb } from "../tenant.js";
import { waitingCount } from "./asks.js";

/** "1234.56" as integer cents; null for anything that is not a plain decimal amount. */
export const centsOf = (s: string): number | null => (/^-?\d{1,12}(\.\d{1,2})?$/.test(s) ? Math.round(Number(s) * 100) : null);
const fmt = (cents: number, cur: string) => `${cur} ${(cents / 100).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function statsOf(db: TenantDb, engine: EngineApi | null, now: Date) {
  const day = now.toISOString().slice(0, 10);
  const waiting = await waitingCount(db, now, engine);
  const asksRefused = (await db.select<{ id: string }>("headless_asks", { status: "rejected" }, { limit: 500 })).length;
  if (!engine) return { source: "none", sandbox: true, note: "this company's engine runs on its own computer: no figures in the cloud", waiting, refused: { asks: asksRefused, invoices: 0 }, cash: null, paid_today: null };
  const [st, invs] = await Promise.all([engine.status(), engine.invoices()]);
  const paidToday = invs.filter((i) => i.status === "paid" && (i.paid_at ?? "").slice(0, 10) === day);
  const byCur = (xs: typeof invs) => Object.entries(xs.reduce<Record<string, number>>((m, i) => ({ ...m, [i.currency]: (m[i.currency] ?? 0) + (centsOf(i.total) ?? 0) }), {})).map(([currency, cents]) => ({ currency, cents }));
  const refusedInv = invs.filter((i) => i.status === "rejected" || i.status === "blocked").length;
  return {
    source: "engine", sandbox: true, mode: st.mode, note: "test money only: the stand-in bank and the Airwallex sandbox",
    cash: Object.entries(st.balances).map(([currency, v]) => ({ currency, cents: centsOf(v) })).filter((x) => x.cents !== null),
    paid_today: { count: paidToday.length, by_currency: byCur(paidToday) },
    waiting, refused: { asks: asksRefused, invoices: refusedInv },
    emergency_stop: st.emergency_stop?.on ?? false,
    // A person's stop (src/policy/personStop.ts) and the alarm pause hold every payment too (src/policy/alarmPause.ts): shown beside the stop, never instead of it.
    person_stop: st.person_stop ? { since: st.person_stop.at } : null,
    alarm_pause: st.alarm_pause ? { until: st.alarm_pause.until, trigger: st.alarm_pause.trigger } : null,
  };
}

/** The day in a few sentences, from the same records. */
export async function briefOf(db: TenantDb, engine: EngineApi | null, now: Date) {
  const s = await statsOf(db, engine, now);
  const lines: string[] = [`${now.toISOString().slice(0, 10)}. Test money only.`];
  if (s.emergency_stop) lines.push("The emergency stop is ON: nothing is paid until you lift it with Face ID.");
  if ("person_stop" in s && s.person_stop) lines.push(`All payments were stopped by a person on ${s.person_stop.since}: nothing is paid until they are started again with Face ID.`);
  if ("alarm_pause" in s && s.alarm_pause) lines.push(`A critical alarm (${s.alarm_pause.trigger}) pauses every payment until ${s.alarm_pause.until}.`);
  lines.push(s.waiting.total ? `${s.waiting.total} waiting for your Face ID (${s.waiting.proposals} payment${s.waiting.proposals === 1 ? "" : "s"}, ${s.waiting.asks} ask${s.waiting.asks === 1 ? "" : "s"}).` : "Nothing waits for your Face ID.");
  if (s.paid_today) lines.push(s.paid_today.count ? `Paid today: ${s.paid_today.count} (${s.paid_today.by_currency.map((x) => fmt(x.cents, x.currency)).join(", ")}).` : "Nothing paid today.");
  if (s.cash?.length) lines.push(`Cash on the stand-in bank: ${s.cash.map((x) => fmt(x.cents!, x.currency)).join(", ")}.`);
  const refused = s.refused.asks + s.refused.invoices;
  lines.push(refused ? `Refused or held: ${s.refused.invoices} invoice${s.refused.invoices === 1 ? "" : "s"}, ${s.refused.asks} ask${s.refused.asks === 1 ? "" : "s"}.` : "Nothing refused.");
  if (s.source === "none") lines.push(s.note);
  return { date: now.toISOString().slice(0, 10), text: lines.join(" "), lines, source: s.source, sandbox: true };
}
