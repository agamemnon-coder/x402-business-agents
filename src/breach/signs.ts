// Early signs of a leak that already sit in the security log (src/lib/securityEvents.ts): a mass download, a sign-in from
// a new country followed by an export, a key used from two countries, many refused reads. A sign is a question to the
// owner, never a verdict: it stops nothing and opens no case by itself. Few and calm: one per kind, company and caller,
// each compared with that caller's own past, and the thresholds measured on made-up firms (scripts/breach-signs.ts,
// docs/compliance/breach-signs.json). Reads countries and ids only.
import type { Words } from "./law.js";

export interface SignEvent { at: string; kind: string; tenant: string | null; actor: string | null; country: string | null; route: string | null }
export type SignKind = "mass_download" | "new_place_export" | "key_two_countries" | "refused_reads";
export interface Sign { kind: SignKind; tenant: string; actor: string; at: string; n: number; detail: string }

export const SIGN_WORDS: Record<SignKind, Words> = {
  mass_download: { en: "Far more downloads in a day than this caller ever made", nl: "Veel meer downloads op een dag dan deze gebruiker ooit deed" },
  new_place_export: { en: "A sign-in from a new country, then an export within the hour", nl: "Een login vanuit een nieuw land, en binnen een uur een export" },
  key_two_countries: { en: "One key used from two countries within two hours", nl: "Eén sleutel gebruikt vanuit twee landen binnen twee uur" },
  refused_reads: { en: "Many reads refused to one caller within an hour", nl: "Veel geweigerde leesverzoeken van één gebruiker binnen een uur" },
};

export const LIMITS = {
  /** Downloads in 24 hours, at least; and at least this many times the caller's busiest earlier day. */
  downloads: 25, downloads_times: 3,
  /** Minutes between the sign-in from a new country and the export. */
  export_after_min: 60,
  /** Sign-ins with a country a person needs before "new" means anything. */
  known_sign_ins: 3,
  key_window_min: 120,
  /** Different reads refused in an hour: one page asking the same thing again is a broken page, not a search. */
  refused: 20, refused_routes: 4,
} as const;
/** How far back a sign is still shown, in hours; everything earlier is the caller's past. */
export const SHOWN_HOURS = 72;

const H = 3_600_000;
const KEY = /^k[A-Za-z0-9]{12}$/;

/** The signs of the last SHOWN_HOURS, newest first, at most one per kind, company and caller. */
export function signsIn(events: readonly SignEvent[], now: string, L: typeof LIMITS | Record<keyof typeof LIMITS, number> = LIMITS): Sign[] {
  const from = new Date(Date.parse(now) - SHOWN_HOURS * H).toISOString();
  const by = new Map<string, SignEvent[]>();
  for (const e of [...events].sort((a, b) => a.at.localeCompare(b.at))) {
    if (!e.tenant || !e.actor || e.at > now || e.actor.startsWith("platform:")) continue;
    const k = `${e.tenant}|${e.actor}`; const l = by.get(k); if (l) l.push(e); else by.set(k, [e]);
  }
  const out: Sign[] = [];
  for (const l of by.values()) {
    const { tenant, actor } = l[0] as { tenant: string; actor: string };
    const put = (kind: SignKind, at: string, n: number, detail: string) => { const i = out.findIndex((s) => s.kind === kind && s.tenant === tenant && s.actor === actor); if (i >= 0) out.splice(i, 1); out.push({ kind, tenant, actor, at, n, detail }); };
    const exp = l.filter((e) => e.kind === "data.export");
    // A mass download: a sliding day against the busiest earlier calendar day.
    const days = new Map<string, number>(); for (const e of exp) days.set(e.at.slice(0, 10), (days.get(e.at.slice(0, 10)) ?? 0) + 1);
    let lo = 0;
    exp.forEach((e, i) => {
      while (Date.parse(e.at) - Date.parse(exp[lo]!.at) >= 24 * H) lo++;
      const n = i - lo + 1; if (e.at < from || n < L.downloads) return;
      const first = exp[lo]!.at.slice(0, 10), before = Math.max(0, ...[...days].filter(([d]) => d < first).map(([, c]) => c));
      if (n >= before * L.downloads_times) put("mass_download", e.at, n, `${before}`);
    });
    // A new place, then an export.
    const seen = new Map<string, number>(); let signIns = 0;
    for (const e of l) {
      if (e.kind !== "passkey.success" || !e.country) continue;
      if (e.at >= from && signIns >= L.known_sign_ins && !seen.has(e.country)) {
        const x = exp.find((q) => q.at >= e.at && Date.parse(q.at) - Date.parse(e.at) <= L.export_after_min * 60_000);
        if (x) put("new_place_export", x.at, 1, e.country);
      }
      seen.set(e.country, (seen.get(e.country) ?? 0) + 1); signIns++;
    }
    // One key, two countries.
    if (KEY.test(actor)) {
      const used = l.filter((e) => e.country && (e.kind === "data.access" || e.kind === "data.export"));
      for (let i = 1; i < used.length; i++) {
        const a = used[i - 1]!, b = used[i]!;
        if (b.at < from || a.country === b.country || Date.parse(b.at) - Date.parse(a.at) > L.key_window_min * 60_000) continue;
        // A pair of countries this key has long alternated between (a runner behind a relay) is its normal life.
        const pair = [a.country, b.country].sort().join(" ");
        const old = used.some((e, j) => j > 0 && e.at < from && used[j - 1]!.country !== e.country && [e.country, used[j - 1]!.country].sort().join(" ") === pair);
        if (!old) put("key_two_countries", b.at, 2, pair);
      }
    }
    // Refused reads.
    const no = l.filter((e) => e.kind === "access.denied" && (e.route ?? "").startsWith("GET ")); lo = 0;
    no.forEach((e, i) => {
      while (Date.parse(e.at) - Date.parse(no[lo]!.at) >= H) lo++;
      const n = i - lo + 1; if (e.at < from || n < L.refused) return;
      const routes = new Set(no.slice(lo, i + 1).map((x) => x.route)).size;
      if (routes >= L.refused_routes) put("refused_reads", e.at, n, `${routes}`);
    });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at));
}
