// How often the early signs (src/breach/signs.ts) are wrong: 120 made-up firms over 26 weeks of ordinary work with its
// ordinary oddities (month-end exports, the auditor's year file, holidays, a runner behind a relay, a colleague without
// the right role), looked at every third day as the desk does, and then the same firms with a leak planted in each. The
// firms and their habits are invented: this measures the rules against our guesses about ordinary work, not real firms.
//   npm run breach:signs   writes docs/compliance/breach-signs.json (the same numbers every time: a fixed seed)
import { writeFileSync } from "node:fs";
import { LIMITS, SHOWN_HOURS, signsIn, type SignEvent, type SignKind } from "../src/breach/signs.js";

const FIRMS = 120, DAYS = 182, HISTORY_DAYS = 30, DAY = 86_400_000, START = Date.parse("2026-01-05T00:00:00Z");
const KINDS: SignKind[] = ["mass_download", "new_place_export", "key_two_countries", "refused_reads"];
let seed = 20261224;
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1)), chance = (p: number) => rnd() < p;
const ev = (firm: number, actor: string, t: number, kind: string, country: string | null, route: string): SignEvent => ({ at: new Date(t).toISOString(), kind, tenant: `t${firm}`, actor, country, route });
const keyOf = (f: number) => `k${String(f).padStart(12, "0")}`;

function ordinary(f: number): SignEvent[] {
  const out: SignEvent[] = [], people = int(1, 5), key = keyOf(f), relay = chance(0.1), hasKey = chance(0.7), traveller = chance(0.15);
  const auditDay = chance(0.3) ? int(20, DAYS - 1) : -1;
  for (let d = 0; d < DAYS; d++) {
    const t0 = START + d * DAY, wd = new Date(t0).getUTCDay(), dom = new Date(t0).getUTCDate();
    if (hasKey) for (let h = 0; h < 24; h += 6) out.push(ev(f, key, t0 + h * 3_600_000 + int(0, 900_000), "data.access", relay && chance(0.3) ? "DE" : "NL", "GET /v1/invoices"));
    if (wd === 0 || wd === 6) continue;
    for (let p = 0; p < people; p++) {
      if (chance(0.25)) continue;
      const who = `u${f}_${p}`, at = t0 + int(8, 17) * 3_600_000 + int(0, 3_500_000), abroad = chance(traveller && p === 0 ? 0.05 : 0.004), country = abroad ? ["BE", "DE", "ES", "FR"][int(0, 3)]! : "NL";
      out.push(ev(f, who, at, "passkey.success", country, "POST /v1/auth/login"));
      if (chance(0.12)) for (let i = int(1, 4); i > 0; i--) out.push(ev(f, who, at + int(2, 50) * 60_000, "data.export", null, "GET /v1/invoices/{id}/document"));
      // Month end: the bookkeeper takes this month's files.
      if (p === 0 && dom <= 3 && chance(0.6)) for (let i = int(5, 22); i > 0; i--) out.push(ev(f, who, at + int(5, 100) * 60_000, "data.export", null, "GET /v1/invoices/{id}/document"));
      // The auditor's request, once a year: many files in one afternoon.
      if (p === 0 && d >= auditDay && auditDay > 0 && d < auditDay + 1) for (let i = int(20, 90); i > 0; i--) out.push(ev(f, who, at + int(5, 240) * 60_000, "data.export", null, "GET /v1/invoices/{id}/document"));
      // A colleague on a page not meant for them, or a page that keeps asking.
      if (chance(0.01)) { const same = chance(0.7), n = int(1, 30); for (let i = 0; i < n; i++) out.push(ev(f, who, at + i * 40_000, "access.denied", null, `GET /v1/r${same ? 0 : int(0, 2)}`)); }
    }
  }
  return out;
}

/** One leak at the end of the period, as each sign expects it, and a slow one that keeps under every limit. */
const LEAKS: Record<SignKind | "slow_thief", (f: number, t: number) => SignEvent[]> = {
  mass_download: (f, t) => Array.from({ length: 100 }, (_, i) => ev(f, `u${f}_0`, t + i * 20_000, "data.export", null, "GET /v1/invoices/{id}/document")),
  new_place_export: (f, t) => [ev(f, `u${f}_0`, t, "passkey.success", "BR", "POST /v1/auth/login"), ev(f, `u${f}_0`, t + 600_000, "data.export", null, "GET /v1/engine/export")],
  key_two_countries: (f, t) => [ev(f, keyOf(f), t, "data.access", "NL", "GET /v1/invoices"), ev(f, keyOf(f), t + 1_800_000, "data.access", "BR", "GET /v1/invoices")],
  refused_reads: (f, t) => Array.from({ length: 30 }, (_, i) => ev(f, `u${f}_0`, t + i * 30_000, "access.denied", null, `GET /v1/r${i % 8}`)),
  slow_thief: (f, t) => Array.from({ length: 15 }, (_, i) => ev(f, `u${f}_0`, t + i * 60_000, "data.export", null, "GET /v1/invoices/{id}/document")),
};

const false_alarms = Object.fromEntries(KINDS.map((k) => [k, 0])) as Record<SignKind, number>, found = Object.fromEntries(Object.keys(LEAKS).map((k) => [k, 0])) as Record<keyof typeof LEAKS, number>;
const firmsHit = new Set<number>();
let events = 0;
for (let f = 0; f < FIRMS; f++) {
  const all = ordinary(f); events += all.length;
  const upTo = (now: number) => all.filter((e) => { const t = Date.parse(e.at); return t <= now && t >= now - HISTORY_DAYS * DAY; });
  const seen = new Set<string>();
  for (let now = START + 6 * DAY; now <= START + DAYS * DAY; now += SHOWN_HOURS * 3_600_000) for (const s of signsIn(upTo(now), new Date(now).toISOString())) { const k = `${s.kind}|${s.actor}|${s.at}`; if (!seen.has(k)) { seen.add(k); false_alarms[s.kind]++; firmsHit.add(f); } }
  const end = START + DAYS * DAY;
  for (const [k, make] of Object.entries(LEAKS) as [keyof typeof LEAKS, (f: number, t: number) => SignEvent[]][]) if (signsIn([...upTo(end), ...make(f, end - 3 * 3_600_000)], new Date(end).toISOString()).some((s) => (k === "slow_thief" || s.kind === k) && Date.parse(s.at) >= end - 3 * 3_600_000)) found[k]++;
}
const total = KINDS.reduce((n, k) => n + false_alarms[k], 0);
const out = { format: "purser.breach-signs/v1", made_up: true, note: "Invented firms and habits: the rules against our own guesses about ordinary work, never against real firms. Look again after the first month of real use.", firms: FIRMS, weeks: DAYS / 7, events, limits: LIMITS, false_alarms, false_alarms_total: total, false_alarms_per_week_all_firms: Math.round((total / (DAYS / 7)) * 100) / 100, firms_with_a_false_alarm: firmsHit.size, planted_leaks_per_kind: FIRMS, found };
if (process.argv[1]?.endsWith("breach-signs.ts")) { writeFileSync("docs/compliance/breach-signs.json", `${JSON.stringify(out, null, 2)}\n`); console.log(JSON.stringify(out, null, 1)); }
