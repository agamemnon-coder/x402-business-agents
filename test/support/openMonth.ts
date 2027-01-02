// A month of the open company, made by its own clock and the real engine, and kept as the cloud's database on some days: the browser
// check (test/browser/open-company.check.ts) shows those. The owner comes by once an evening and signs what waits for a passkey.
//   npx tsx test/support/openMonth.ts <folder> [days] [first day]
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { nextDay } from "../../cloud/node-host/azure/openCompanyDay.js";
import { OpenRecord } from "../../cloud/node-host/azure/openCompanyRecord.js";
import { businessDay } from "../../src/lib/businessDay.js";
import { openWorld, took, type OpenWorld } from "./openWorld.js";

const hour = (): number => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
/** Every honest invoice that waits and that the engine made itself: the large one, and the first of a supplier. */
export async function signWhatWaits(w: OpenWorld): Promise<number> {
  const k = await new OpenRecord(w.c.env.sql, w.t.id).look(new Date()), mine = k.items.filter((i) => i.outcome === "waits" && (i.kind === "small" || i.kind === "large"));
  for (const i of mine) await w.sign(i.id!);
  return mine.length;
}
export const keep = async (w: OpenWorld, to: string): Promise<void> => { rmSync(to, { force: true }); await w.c.env.sql.exec(`VACUUM INTO '${to.replace(/'/g, "''")}'`); };

if (process.argv[1]?.endsWith("openMonth.ts")) {
  for (const k of ["log", "warn"] as const) { const was = console[k]; console[k] = (...a: unknown[]) => { if (typeof a[0] === "string" && a[0].startsWith("{\"ts\"") && !/azure_open_/.test(a[0])) return; was(...a); }; }
  const [to = ".", days = "34", first = "2027-01-24"] = process.argv.slice(2), from = performance.now();
  mkdirSync(to, { recursive: true });
  const w = await openWorld({ start: new Date(Date.parse(`${first}T00:00:00Z`) - 20 * 3_600_000).toISOString() });
  await keep(w, join(to, "day-0.sqlite"));
  let day = first, signed = 0, worst = 0;
  for (let d = 1; d <= Number(days); d++, day = nextDay(day)) {
    let came = false, last = performance.now();
    await w.day(day, { each: async (n) => {
      worst = Math.max(worst, performance.now() - last);
      if (d === 1 && n === 7) await keep(w, join(to, "day-1.sqlite"));
      if (!came && hour() >= 19 && businessDay(new Date()) === day && d < Number(days)) { came = true; signed += await signWhatWaits(w); }
      last = performance.now();
    } });
    if (d === 8 || d === Number(days)) await keep(w, join(to, `day-${d}.sqlite`));
    const k = await new OpenRecord(w.c.env.sql, w.t.id).look(new Date());
    console.log(d, day, k.items.length, JSON.stringify(k.counts), "needed", k.needed, `${Math.round((performance.now() - from) / 1000)} s`, `worst ${Math.round(worst)} ms`, `signed ${signed}`, [...took].map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")); took.clear();
  }
  // Why what the rule could have paid did not go by itself, in the engine's own words.
  const whys = new Map<string, number>();
  for (const r of await w.c.env.sql.all<{ payload_json: string }>("SELECT payload_json FROM audit_rows WHERE tenant_id = ? AND event = 'ap.alone_declined'", [w.t.id])) { const y = (JSON.parse(r.payload_json) as { why: string }).why.replace(/P-\d+/g, "P").slice(0, 230); whys.set(y, (whys.get(y) ?? 0) + 1); }
  for (const r of await w.c.env.sql.all<{ why: string; n: number }>("SELECT why, COUNT(*) AS n FROM self_pay_runs WHERE outcome = 'waits' GROUP BY why").catch(() => [])) console.log("the rule:", r.why, r.n);
  for (const [y, n] of [...whys].sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(n, y);
  process.exit(0);
}
