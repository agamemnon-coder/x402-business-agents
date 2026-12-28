// The uptime monitor (5 Dec; controls L4 and L5): every five minutes the kit11 Worker's cron (worker/src/uptimeDesk.ts)
// asks the public addresses below from outside, keeps one row per probe, evaluates the service level objectives over
// the rows (availability and its error budget, the budget's burn rate, p95 latency per address) and tells the owner
// when an address is down or an objective is missed, once per incident, and again once when it recovers. A second,
// independent probe runs from GitHub Actions (.github/workflows/uptime-probe.yml, scripts/uptime-probe.ts) on the same
// targets, so an outage of Cloudflare as a whole, which would stop the Worker's own cron too, is still seen.
//
// The alert channels are the owner's: an e-mail sending service's webhook, an ntfy topic, a Slack-compatible incoming
// webhook. Every URL and token is a secret (wrangler secret put, or a GitHub Actions secret), never in the repository.
// With no channel set, or one set wrongly, the monitor fails closed and visibly: it still probes and records, keeps
// every notice it could not send, says `alerting.ok: false` with the reason on /status/uptime.json, and the GitHub
// probe fails its run and opens an issue on that. An alert only tells: it carries the address, the HTTP status and the
// timing, never a response body (a page's text is not ours to forward) and never a secret.
//
// Plain functions over an injected fetch and clock, no imports but the shared checks and words: the Worker bundles this file,
// and test/uptime-monitor.test.ts runs it with fake clocks and answers.

import { isRenewalCode, LIST_ALARM, LIST_FIX, LIST_FRESH, LIST_LATE_DAYS, LIST_OLD_DAYS, LIST_SUBJECT, RENEWAL_WHY } from "../compliance/sanctions/renewalWords.js";
import { isKeyModelsCode, KEY_MODELS_WHY, KEYS_LATE, KEYS_LATE_DAYS, KEYS_MEANS, KEYS_READ, KEYS_SUBJECT } from "./keyModelsWords.js";
import { runChecks, percentile, STATUS_APP, STATUS_CLOUD, STATUS_PAGES, STATUS_SITE, type CheckRow, type CheckTarget, type FetchLike } from "./syntheticChecks.js";

export type Host = "kit11" | "purser-try" | "purser-cloud";
export interface UptimeTarget extends CheckTarget {
  host: Host;
  /** The objective for this address's p95 time to the full answer, over 24 hours. */
  p95_ms: number;
  /**
   * 22 Dec 2026: an alarm read from an address that is probed anyway, not an address of its own: it fires at the first
   * probe that names it (the page keeps it as a row, so there is no blip to wait out) and counts in no objective. Only
   * "guard" waits for several (GUARD_LOOKS): a pass that runs late is ordinary.
   */
  alarm?: "claude" | "list" | "keys" | "guard";
}

const parsed = (body: string): unknown => { try { return JSON.parse(body); } catch { return null; } };
const obj = (x: unknown): Record<string, unknown> | null => (x && typeof x === "object" && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const isHtml = (status: number, type: string, body: string) => status === 200 && type.startsWith("text/html") && /<html[\s>]/i.test(body);

/** The pages' and the APIs' p95 objectives (5 Dec, from /status.json's 7-day p95 measured from the same Worker: 0.3 to 1.6 s for pages, 3.0 s for the APIs). */
export const PAGE_P95_MS = 2_500;
export const API_P95_MS = 5_000;

/** What the alarm says when Claude refuses every call because of the key or the bill (cloud/src/aiOutage.ts): one of these, word for word. */
const CLAUDE_REFUSES = {
  bill: "Claude refuses: the bill", key: "Claude refuses: the key",
  requests: "Claude refuses every request. Invoices are held for a person. Check the account's credit, its spend limit and the settings at Anthropic.",
} as const;
const refusesOf = (status: number, body: string): string | null => {
  const list = status === 200 ? obj(obj(parsed(body))?.ai)?.refuses : null;
  const x = Array.isArray(list) ? list.map(obj).find((r) => r?.hop === "anthropic") : null;
  return x?.why === "bill" || x?.why === "key" || x?.why === "requests" ? CLAUDE_REFUSES[x.why] : null;
};

/**
 * What the sanctions list alarm says (24 Dec 2026), from the live list's own age on /v1/health and its daily renewal
 * (cloud/src/sanctionsRenewal.ts): null while the list is young, or when the page does not say. This code's own words only.
 * A page that could not read the list ("unknown"), or how its renewal went ("unread"), does not say: `listSaid` is then
 * false, so no alarm starts and none is called over.
 */
const listSaid = (status: number, body: string): boolean => {
  const l = status === 200 ? obj(obj(parsed(body))?.sanctions) : null, age = l?.age_days;
  return typeof age === "number" && !(age > LIST_LATE_DAYS && obj(l?.renewal)?.code === "unread");
};
const listOf = (status: number, body: string): string | null => {
  const l = status === 200 ? obj(obj(parsed(body))?.sanctions) : null, renewal = obj(l?.renewal);
  if (!l) return null;
  const age = typeof l.age_days === "number" && Number.isFinite(l.age_days) ? l.age_days : null;
  const level = l.status === "missing" ? "missing" : l.status === "stale" || (age !== null && age >= LIST_OLD_DAYS) ? "old" : age !== null && age > LIST_LATE_DAYS && renewal?.ok === false && renewal.code !== "unread" ? "late" : null;
  return level && `${LIST_ALARM[level].en}${isRenewalCode(renewal?.code) ? ` ${RENEWAL_WHY[renewal.code].en}` : ""}`;
};
/** The list's alarm in both languages, from the English words a row keeps. */
function listWords(error: string | null | undefined): { level: keyof typeof LIST_ALARM; en: string; nl: string } | null {
  const level = (Object.keys(LIST_ALARM) as (keyof typeof LIST_ALARM)[]).find((k) => error?.startsWith(LIST_ALARM[k].en));
  if (!level) return null;
  const why = Object.values(RENEWAL_WHY).find((w) => error!.endsWith(` ${w.en}`));
  return { level, en: error!, nl: `${LIST_ALARM[level].nl}${why ? ` ${why.nl}` : ""}` };
}

/**
 * What the alarm says of the FIDO Alliance's list of unsafe kinds of approval key (26 Dec 2026; cloud/src/keyModels.ts), from
 * `key_models` on /v1/health: only while its reading fails and the last good one is past day KEYS_LATE_DAYS, so one attempt
 * that got nothing is no alarm. A page that does not say how old the list is, or could not read it, says nothing.
 */
const keysOf = (status: number, body: string): { said: boolean; late: string | null } => {
  const k = status === 200 ? obj(obj(parsed(body))?.key_models) : null, age = k?.age_days;
  if (!k || k.code === "unread") return { said: false, late: null };
  const late = k.ok === false && typeof age === "number" && age > KEYS_LATE_DAYS;
  return { said: k.ok === true || typeof age === "number", late: late ? `${KEYS_LATE.en}${isKeyModelsCode(k.code) ? ` ${KEY_MODELS_WHY[k.code].en}` : ""}` : null };
};

/** Sentinel Guard in Purser Cloud is quiet when this many looks in a row say `guard_ok: false` on /v1/health (cloud/src/monitor.ts), never for one. */
export const GUARD_LOOKS = 3;
const GUARD_QUIET = {
  en: "Sentinel Guard finished no round in Purser Cloud. Payments go on under every other check, but nobody is told of what only the guard sees. Look in the Worker's log for guard_failed and guard_company_failed.",
  nl: "Sentinel Guard maakte in Purser Cloud geen ronde af. Betalingen gaan door onder elke andere controle, maar niemand krijgt bericht van wat alleen de bewaking ziet. Kijk in het log van de Worker naar guard_failed en guard_company_failed.",
};
/** Whether the page says it: true or false, or null when it does not (no answer, no such field, its database down). */
const guardOf = (status: number, body: string): boolean | null => { const b = status === 200 ? obj(parsed(body)) : null; return b?.ok === true && typeof b.guard_ok === "boolean" ? b.guard_ok : null; };

/** The addresses probed every five minutes: each host's front page, its security page, its health routes. */
export const UPTIME_TARGETS: readonly UptimeTarget[] = [
  { key: "kit11_home", host: "kit11", label: "kit11 /", method: "GET", url: `${STATUS_PAGES}/`, expect: "200, an HTML page", pass: isHtml, p95_ms: PAGE_P95_MS },
  { key: "kit11_security", host: "kit11", label: "kit11 /security", method: "GET", url: `${STATUS_PAGES}/security`, expect: "200, an HTML page", pass: isHtml, p95_ms: PAGE_P95_MS },
  {
    key: "kit11_health", host: "kit11", label: "kit11 /health", method: "GET", url: `${STATUS_SITE}/health`, p95_ms: API_P95_MS,
    expect: "200 or 503 (an alarm), /health's JSON: a status and a list of alerts",
    // 503 is /health's own answer while an alarm stands (worker/src/core.ts): a security alarm, or the runner's while
    // one is expected (RUNNER_EXPECTED=on or LIVE_RUN=on). The site answered as designed.
    pass: (status, _t, body) => { const b = obj(parsed(body)); return (status === 200 || status === 503) && typeof b?.status === "string" && Array.isArray(b.alerts); },
  },
  {
    key: "kit11_health_live", host: "kit11", label: "kit11 API health (/health/live)", method: "GET", url: `${STATUS_SITE}/health/live`, p95_ms: API_P95_MS,
    expect: "200, or 503 while an alarm stands, with JSON naming its status and alerts",
    // With no runner expected (the demo runner retired 14 Nov 2026; RUNNER_EXPECTED off) /health/live is 200 unless a
    // security alarm stands; with one expected, a silent runner is a 503 (runner_down). Either is the route working.
    pass: (status, _t, body) => { const b = obj(parsed(body)); return (status === 200 || status === 503) && typeof b?.status === "string" && Array.isArray(b.alerts); },
  },
  { key: "try_home", host: "purser-try", label: "purser-try /", method: "GET", url: `${STATUS_CLOUD}/`, expect: "200, an HTML page", pass: isHtml, p95_ms: PAGE_P95_MS },
  {
    // purser-try serves no /security page (404); its security contact is security.txt (RFC 9116).
    key: "try_security", host: "purser-try", label: "purser-try /.well-known/security.txt", method: "GET", url: `${STATUS_CLOUD}/.well-known/security.txt`, p95_ms: PAGE_P95_MS,
    expect: "200, text/plain with a Contact: line", pass: (status, type, body) => status === 200 && type.startsWith("text/plain") && /^Contact:/m.test(body),
  },
  {
    key: "try_health", host: "purser-try", label: "purser-try API health (/v1/health)", method: "GET", url: `${STATUS_CLOUD}/v1/health`, p95_ms: API_P95_MS,
    expect: "200, JSON whose ok is true (its database and document store answer)", pass: (status, _t, body) => status === 200 && obj(parsed(body))?.ok === true,
  },
  // Purser Cloud itself, where customers log in (21 Dec 2026).
  { key: "app_home", host: "purser-cloud", label: "app.purseragent.com /", method: "GET", url: `${STATUS_APP}/`, expect: "200, an HTML page", pass: isHtml, p95_ms: PAGE_P95_MS },
  {
    key: "app_health", host: "purser-cloud", label: "app.purseragent.com API health (/v1/health)", method: "GET", url: `${STATUS_APP}/v1/health`, p95_ms: API_P95_MS,
    expect: "200, JSON whose ok is true (its database and document store answer)", pass: (status, _t, body) => status === 200 && obj(parsed(body))?.ok === true,
  },
];

/** Alarms read from a page that answers (GitHub's independent probe does not ask them: one alarm, not two). */
export const ALARM_TARGETS: readonly UptimeTarget[] = [
  {
    key: "claude", host: "purser-cloud", label: "Claude, as app.purseragent.com/v1/health sees it", method: "GET", url: `${STATUS_APP}/v1/health`, p95_ms: API_P95_MS, alarm: "claude",
    expect: "200, JSON that names no refusal by Claude (ai.refuses)", pass: (status, _t, body) => status === 200 && obj(parsed(body))?.ok === true && refusesOf(status, body) === null, why: refusesOf,
  },
  // Each Worker keeps its own list (purser-cloud, purser-try), so each has its own alarm.
  ...([["list_app", "purser-cloud", "the portal", STATUS_APP], ["list_try", "purser-try", "the demo", STATUS_CLOUD]] as const).map(([key, host, name, at]): UptimeTarget => ({
    key, host, label: `Sanctions list, ${name}`, method: "GET", url: `${at}/v1/health`, p95_ms: API_P95_MS, alarm: "list",
    expect: `200, JSON whose sanctions list is under ${LIST_OLD_DAYS} days old`, pass: (status, _t, body) => listSaid(status, body) && listOf(status, body) === null, why: listOf,
  })),
  // And its own reading of the list of unsafe kinds of key.
  ...([["keys_app", "purser-cloud", "the portal", STATUS_APP], ["keys_try", "purser-try", "the demo", STATUS_CLOUD]] as const).map(([key, host, name, at]): UptimeTarget => ({
    key, host, label: `Unsafe keys list, ${name}`, method: "GET", url: `${at}/v1/health`, p95_ms: API_P95_MS, alarm: "keys",
    expect: `200, JSON whose list of unsafe kinds of key was read in the last ${KEYS_LATE_DAYS} days`, pass: (status, _t, body) => { const k = keysOf(status, body); return k.said && k.late === null; }, why: (status, body) => keysOf(status, body).late,
  })),
  // Purser Cloud's own: the demo's guard passes by the hour, and nobody's money waits there.
  {
    key: "guard_app", host: "purser-cloud", label: "Sentinel Guard, the portal", method: "GET", url: `${STATUS_APP}/v1/health`, p95_ms: API_P95_MS, alarm: "guard",
    expect: "200, JSON that says the guard finished a round lately (guard_ok)", pass: (status, _t, body) => guardOf(status, body) === true, why: (status, body) => (guardOf(status, body) === false ? GUARD_QUIET.en : null),
  },
];
/** What the Worker's cron asks each round. */
const ROUND_TARGETS: readonly UptimeTarget[] = [...UPTIME_TARGETS, ...ALARM_TARGETS];

/** The availability objective, per host, over a rolling 30 days ([docs/ops/slo.md](../../docs/ops/slo.md), objective 1). */
export const SLO = {
  availability_pct: 99.5,
  window_days: 30,
  /** An address is down after this many failed probes in a row (one failed probe is a blip, not an outage). */
  down_after: 2,
  /** The budget burns too fast when, over 6 hours, failures run at 6 times the rate the budget allows (it would be spent in 5 days). */
  burn_window_h: 6,
  burn_rate: 6,
  /** No objective is judged on fewer probes than these (so a fresh deploy alerts on nothing but an address that is down). */
  min_probes_budget: 288,
  min_probes_burn: 36,
  min_probes_latency: 24,
} as const;

export const PROBE_INTERVAL = "every 5 minutes";
export const RECORD_FORMAT = "purser-uptime-record/v1";

export type ConditionKind = "down" | "budget" | "burn" | "latency" | "refuses" | "list" | "keys" | "guard";
export interface Condition {
  /** Stable: an alert's identity across runs, e.g. down:kit11_home, budget:kit11. */
  key: string;
  kind: ConditionKind;
  firing: boolean;
  /** Too few probes to judge: a firing alert is left as it stands, a quiet one stays quiet. */
  insufficient: boolean;
  summary: string;
  /** The notice's subject, where the summary's first words do not say it. */
  subject?: string;
}

const pct = (n: number) => `${(Math.round(n * 100) / 100).toFixed(2)}%`;

/**
 * Two conditions for one list: `late` from the first renewal that fails past day 3, and `old` from day 5 (or none at
 * all), so the owner is told a second time two days before payments wait. While `old` stands, `late` is left as it is.
 */
function listConditions(t: UptimeTarget, last: CheckRow | undefined): Condition[] {
  const w = listWords(last?.error), nl = t.host === "purser-try" ? "de demo" : "het portaal", en = t.host === "purser-try" ? "the demo" : "the portal";
  const of = (key: "late" | "old", firing: boolean, insufficient: boolean): Condition => {
    const s = firing ? LIST_SUBJECT[w!.level] : LIST_FRESH;
    return {
      key: `${t.key}:${key}`, kind: "list", firing, insufficient,
      subject: `${s.en}, ${en} / ${s.nl}, ${nl}`,
      summary: w ? `${t.label}: ${w.en} ${LIST_FIX.en}\nSanctielijst, ${nl}: ${w.nl} ${LIST_FIX.nl}` : last?.ok ? `${t.label}: young enough (${last.at})` : `${t.label}: not known, the health page did not say`,
    };
  };
  const old = w !== null && w.level !== "late";
  return [of("late", w?.level === "late", old || (!w && !last?.ok)), of("old", old, !w && !last?.ok)];
}

/** One condition for the list of unsafe kinds of key: nothing waits for it, so there is no second step. */
function keysCondition(t: UptimeTarget, last: CheckRow | undefined): Condition {
  const nl = t.host === "purser-try" ? "de demo" : "het portaal", en = t.host === "purser-try" ? "the demo" : "the portal";
  const firing = last?.error?.startsWith(KEYS_LATE.en) === true, s = firing ? KEYS_SUBJECT : KEYS_READ, why = Object.values(KEY_MODELS_WHY).find((w) => last?.error?.endsWith(` ${w.en}`));
  return {
    key: `${t.key}:late`, kind: "keys", firing, insufficient: !firing && !last?.ok, subject: `${s.en}, ${en} / ${s.nl}, ${nl}`,
    summary: firing ? `${t.label}: ${last!.error} ${KEYS_MEANS.en}\nLijst met onveilige sleutels, ${nl}: ${KEYS_LATE.nl}${why ? ` ${why.nl}` : ""} ${KEYS_MEANS.nl}` : last?.ok ? `${t.label}: read (${last.at})` : `${t.label}: not known, the health page did not say`,
  };
}

/** The guard went quiet: the last GUARD_LOOKS looks that said anything all say so. One good look, and it is over. */
function guardCondition(t: UptimeTarget, mine: readonly CheckRow[]): Condition {
  const said = mine.filter((r) => r.ok || r.error === GUARD_QUIET.en).slice(-GUARD_LOOKS), last = said.at(-1), firing = said.length === GUARD_LOOKS && said.every((r) => !r.ok);
  return {
    key: `${t.key}:quiet`, kind: "guard", firing, insufficient: !firing && !(last?.ok && last === mine.at(-1)),
    subject: firing ? "Sentinel Guard has gone quiet / Sentinel Guard is stil" : "Sentinel Guard runs again / Sentinel Guard draait weer",
    summary: firing ? `${t.label}: ${GUARD_QUIET.en}\nSentinel Guard, het portaal: ${GUARD_QUIET.nl}` : last?.ok ? `${t.label}: it finishes its rounds (${last.at})` : `${t.label}: not known, or not for long enough`,
  };
}

/** The objectives evaluated over the stored probes, as of `nowMs`. Rows in the future are ignored. */
export function evaluate(all: readonly CheckRow[], nowMs: number, targets: readonly UptimeTarget[] = ROUND_TARGETS): Condition[] {
  const rows = all.filter((r) => { const t = Date.parse(r.at); return Number.isFinite(t) && t <= nowMs; }).sort((a, b) => a.at.localeCompare(b.at));
  const since = (ms: number) => rows.filter((r) => Date.parse(r.at) > nowMs - ms);
  const out: Condition[] = [];
  for (const t of targets) {
    const mine = rows.filter((r) => r.target === t.key);
    if (t.alarm === "guard") { out.push(guardCondition(t, mine)); continue; }
    if (t.alarm === "keys") { out.push(keysCondition(t, mine.at(-1))); continue; }
    if (t.alarm === "list") { out.push(...listConditions(t, mine.at(-1))); continue; }
    if (t.alarm) {
      const l = mine.at(-1), words = Object.values(CLAUDE_REFUSES).find((w) => w === l?.error);
      out.push({
        key: `${t.key}:refuses`, kind: "refuses", firing: !!words, insufficient: !words && !l?.ok, subject: words ?? "Claude answers again",
        summary: words ? `${words}. Seen since ${mine.slice(mine.findLastIndex((r) => r.ok) + 1).find((r) => r.error === l!.error)!.at}. Every company's invoices are read by the next service, or by Purser's own code and held for a person. Fix it in the Claude Console: ${words === CLAUDE_REFUSES.bill ? "Billing and Spend limits" : "API keys, then the Worker's secret"}`
          : l?.ok ? `Claude refuses nothing (${l.at})` : "not known: the health page did not say",
      });
      continue;
    }
    const lastN = mine.slice(-SLO.down_after);
    const down = lastN.length === SLO.down_after && lastN.every((r) => !r.ok);
    const last = mine.at(-1);
    out.push({
      key: `down:${t.key}`, kind: "down", firing: down, insufficient: mine.length === 0,
      summary: down ? `${t.label} is down: ${SLO.down_after} probes in a row failed, the last at ${last!.at} (${last!.status || "no answer"}${last!.error ? `: ${last!.error}` : ""})` : `${t.label} answers (${last ? `${last.status}, ${last.ms} ms at ${last.at}` : "no probe yet"})`,
    });
    const day = since(24 * 3600_000).filter((r) => r.target === t.key && r.status > 0).map((r) => r.ms).sort((a, b) => a - b);
    const p95 = percentile(day, 95);
    const slow = day.length >= SLO.min_probes_latency && p95 !== null && p95 > t.p95_ms;
    out.push({
      key: `latency:${t.key}`, kind: "latency", firing: slow, insufficient: day.length < SLO.min_probes_latency,
      summary: `${t.label}: p95 ${p95 ?? "—"} ms over 24 h (${day.length} answers), objective under ${t.p95_ms} ms`,
    });
  }
  const allowed = 1 - SLO.availability_pct / 100;
  for (const host of [...new Set(targets.map((t) => t.host))]) {
    const keys = new Set(targets.filter((t) => t.host === host && !t.alarm).map((t) => t.key));
    const win = since(SLO.window_days * 86_400_000).filter((r) => keys.has(r.target));
    const failed = win.filter((r) => !r.ok).length;
    const avail = win.length ? (1 - failed / win.length) * 100 : null;
    const left = win.length ? 1 - failed / (allowed * win.length) : null;
    out.push({
      key: `budget:${host}`, kind: "budget", insufficient: win.length < SLO.min_probes_budget,
      firing: win.length >= SLO.min_probes_budget && left !== null && left < 0,
      summary: `${host}: availability ${avail === null ? "—" : pct(avail)} over ${SLO.window_days} days (${win.length} probes, ${failed} failed), objective ${SLO.availability_pct}%; error budget left ${left === null ? "—" : pct(Math.max(left, -9.99) * 100)}`,
    });
    const burnRows = since(SLO.burn_window_h * 3600_000).filter((r) => keys.has(r.target));
    const burnFailed = burnRows.filter((r) => !r.ok).length;
    const rate = burnRows.length ? burnFailed / burnRows.length / allowed : null;
    out.push({
      key: `burn:${host}`, kind: "burn", insufficient: burnRows.length < SLO.min_probes_burn,
      firing: burnRows.length >= SLO.min_probes_burn && rate !== null && rate > SLO.burn_rate,
      summary: `${host}: error budget burning at ${rate === null ? "—" : `${Math.round(rate * 10) / 10}x`} over ${SLO.burn_window_h} h (${burnFailed} of ${burnRows.length} probes failed), alert above ${SLO.burn_rate}x`,
    });
  }
  return out;
}

/** One alert's stored state. `incident` counts this alert's incidents: a notice's id carries it, so each goes out once. */
export interface AlertState { key: string; firing: boolean; since: string; summary: string; incident: number }
/** "info" (10 Dec): a notice that is neither an outage nor its end, such as a pilot request from /business (worker/src/pilotDesk.ts). */
export type NoticeKind = "alert" | "recovery" | "info";
export interface Notice { id: string; key: string; kind: NoticeKind; at: string; subject: string; text: string }

const KIND_WORDS: Record<ConditionKind, string> = { down: "DOWN", budget: "SLO missed (availability)", burn: "SLO at risk (error budget burning)", latency: "SLO missed (latency)", refuses: "ALARM", list: "ALARM", keys: "ALARM", guard: "ALARM" };

/**
 * The alerts after this run, and the notices to send: one when an alert starts firing, one when it stops. An alert
 * that keeps firing, or keeps quiet, sends nothing (deduplicated); too few probes leave an alert as it stands.
 */
export function transitions(prev: readonly AlertState[], conds: readonly Condition[], nowMs: number, from = "the kit11 Worker"): { next: AlertState[]; notices: Notice[] } {
  const at = new Date(nowMs).toISOString();
  const before = new Map(prev.map((a) => [a.key, a]));
  const next = new Map(before);
  const notices: Notice[] = [];
  for (const c of conds) {
    const p = before.get(c.key);
    if (c.firing && !p?.firing) {
      const incident = (p?.incident ?? 0) + 1;
      next.set(c.key, { key: c.key, firing: true, since: at, summary: c.summary, incident });
      notices.push({ id: `${c.key}#${incident}:alert`, key: c.key, kind: "alert", at, subject: c.subject ? `Purser: ${c.subject}` : `Purser ${KIND_WORDS[c.kind]}: ${c.summary.split(":")[0]}`, text: `${c.summary}\n\nSeen by ${from} at ${at}. Runbook: docs/runbook.md#uptime-and-slo-alerts-added-5-december. Status: ${STATUS_SITE}/status/uptime.json` });
    } else if (!c.firing && !c.insufficient && p?.firing) {
      next.set(c.key, { ...p, firing: false, since: at, summary: c.summary });
      notices.push({ id: `${c.key}#${p.incident}:recovery`, key: c.key, kind: "recovery", at, subject: c.subject ? `Purser: ${c.subject}` : `Purser RECOVERED: ${c.summary.split(":")[0]}`, text: `${c.summary}\n\nFiring since ${p.since}; recovered at ${at}, seen by ${from}.` });
    } else if (c.firing && p?.firing) {
      next.set(c.key, { ...p, summary: c.summary });
    }
  }
  return { next: [...next.values()].sort((a, b) => a.key.localeCompare(b.key)), notices };
}

/** An address that stays down is told again after this long, and then this often, until it answers or the owner has seen it. */
export const REPEAT = { first_ms: 15 * 60_000, every_ms: 30 * 60_000 } as const;
/** Which incident of which alarm, as the owner's "Seen" names it. */
export const incidentId = (a: Pick<AlertState, "key" | "incident">): string => `${a.key}#${a.incident}`;
export const REPEAT_MARK = ":again:";

/**
 * The reminder that is due now, or null (22 Dec 2026: one message in the night was all there was, and who slept through it
 * found the portal down in the morning). Only for an address that is down: a missed objective can wait for the morning. One
 * message for all of them. Its id carries the turn, so a turn is sent once.
 */
export function repeatNotice(alerts: readonly AlertState[], seen: ReadonlySet<string>, nowMs: number): Notice | null {
  const open = alerts.filter((a) => a.firing && a.key.startsWith("down:") && !seen.has(incidentId(a))).sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : a.key < b.key ? -1 : 1)), first = open[0];
  if (!first) return null;
  const waited = nowMs - Date.parse(first.since);
  if (!(waited >= REPEAT.first_ms)) return null;
  const turn = 1 + Math.floor((waited - REPEAT.first_ms) / REPEAT.every_ms), at = new Date(nowMs).toISOString();
  return {
    id: `${incidentId(first)}${REPEAT_MARK}${turn}`, key: first.key, kind: "alert", at, subject: `Purser STILL DOWN (${Math.floor(waited / 60_000)} minutes): ${open.map((a) => a.summary.split(" is down")[0]).join(", ")}`,
    text: `${open.map((a) => a.summary).join("\n")}\n\nTold again every ${REPEAT.every_ms / 60_000} minutes until it answers, or until you tap "I saw it" on Today: ${STATUS_PAGES}/inbox`,
  };
}

// ── The owner's alert channels ──

/** The channels set by one https URL (and an optional token). */
export type UrlChannelKind = "email_webhook" | "ntfy" | "slack";
/**
 * Every channel kind. telegram and whatsapp (14 Dec 2026, the owner: "build something we can receive these requests on,
 * like WhatsApp") are set from their own secrets (worker/src/pilotDesk.ts pilotMessengers): for telegram the url holds
 * the bot's sendMessage address (its token in the path) and `token` the chat id; for whatsapp (CallMeBot) the url holds
 * the phone and `token` the API key; for discord the url is the channel's webhook (its token in the path). These urls are
 * secrets: a delivery error never quotes them.
 */
export type ChannelKind = UrlChannelKind | "telegram" | "whatsapp" | "discord" | "email";
export interface Channel { kind: ChannelKind; url: string; token: string | null }
/** The secrets' names, the same in the Worker (wrangler secret put) and in GitHub Actions (repository secrets). */
export const CHANNEL_ENV: Record<UrlChannelKind, { url: string; token: string | null }> = {
  email_webhook: { url: "UPTIME_EMAIL_WEBHOOK_URL", token: "UPTIME_EMAIL_WEBHOOK_TOKEN" },
  ntfy: { url: "UPTIME_NTFY_URL", token: "UPTIME_NTFY_TOKEN" },
  slack: { url: "UPTIME_SLACK_WEBHOOK_URL", token: null },
};
export interface Alerting { ok: boolean; channels: ChannelKind[]; problems: string[]; list: Channel[] }

/**
 * The channels the owner set, from the environment (by default the uptime monitor's names; another set of names, such as
 * the pilot requests' PILOT_CHANNEL_ENV in worker/src/pilotDesk.ts, reads that set the same way). Fails closed: no channel, a URL that is not https, a URL with a
 * user name or password in it, or a token without its URL make `ok` false with the reason (names only, never a value).
 */
export function alertingFrom(env: Record<string, unknown>, channelEnv: Partial<Record<ChannelKind, { url: string; token: string | null }>> = CHANNEL_ENV): Alerting {
  const list: Channel[] = [];
  const problems: string[] = [];
  for (const kind of Object.keys(channelEnv) as ChannelKind[]) {
    const names = channelEnv[kind]!;
    const raw = typeof env[names.url] === "string" ? (env[names.url] as string).trim() : "";
    const token = names.token && typeof env[names.token] === "string" && (env[names.token] as string).trim() ? (env[names.token] as string).trim() : null;
    if (!raw) { if (token) problems.push(`${names.token} is set without ${names.url}`); continue; }
    let u: URL;
    try { u = new URL(raw); } catch { problems.push(`${names.url} is not a URL`); continue; }
    if (u.protocol !== "https:") { problems.push(`${names.url} is not https`); continue; }
    if (u.username || u.password) { problems.push(`${names.url} carries a user name or password: use its token secret`); continue; }
    list.push({ kind, url: u.toString(), token });
  }
  if (!list.length && !problems.length) problems.push(`no alert channel is set: set at least one of ${Object.values(channelEnv).map((n) => n.url).join(", ")}`);
  return { ok: list.length > 0 && problems.length === 0, channels: list.map((c) => c.kind), problems, list };
}

/** The request one channel gets for one notice. ntfy's headers must be ASCII, so its title is reduced to it. */
export function noticeRequest(n: Notice, ch: Channel): { url: string; init: RequestInit } {
  const auth: Record<string, string> = ch.token ? { authorization: `Bearer ${ch.token}` } : {};
  if (ch.kind === "ntfy") {
    return { url: ch.url, init: { method: "POST", headers: { ...auth, "content-type": "text/plain; charset=utf-8", title: n.subject.replace(/[^\x20-\x7e]/g, "?").slice(0, 200), priority: n.kind === "alert" ? "urgent" : n.kind === "info" ? "high" : "default", tags: n.kind === "alert" ? "rotating_light" : n.kind === "info" ? "inbox_tray" : "white_check_mark" }, body: n.text } };
  }
  if (ch.kind === "telegram") return { url: ch.url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: ch.token, text: `${n.subject}\n${n.text}`, disable_web_page_preview: true }) } };
  if (ch.kind === "whatsapp") return { url: `${ch.url}&text=${encodeURIComponent(`*${n.subject}*\n${n.text}`)}&apikey=${encodeURIComponent(ch.token ?? "")}`, init: { method: "GET" } };
  if (ch.kind === "discord") return { url: ch.url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: `**${n.subject}**\n${n.text}`.slice(0, 2000), allowed_mentions: { parse: [] } }) } };
  if (ch.kind === "slack") return { url: ch.url, init: { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `*${n.subject}*\n${n.text}` }) } };
  return { url: ch.url, init: { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ subject: n.subject, text: n.text, kind: n.kind, id: n.id, at: n.at }) } };
}

export interface Delivery { channel: ChannelKind; ok: boolean; status: number; error: string | null }
export const DELIVERY_TIMEOUT_MS = 10_000;

/** Sends one notice to the given channels; a 2xx is delivered, anything else (or no answer in 10 s) is not. */
export async function deliver(n: Notice, channels: readonly Channel[], fetchFn: FetchLike, timeoutMs = DELIVERY_TIMEOUT_MS): Promise<Delivery[]> {
  const out: Delivery[] = [];
  for (const ch of channels) {
    const { url, init } = noticeRequest(n, ch);
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), timeoutMs);
    try {
      const res = await fetchFn(url, { ...init, redirect: "manual", signal: ac.signal });
      await res.body?.cancel().catch(() => undefined);
      out.push({ channel: ch.kind, ok: res.status >= 200 && res.status < 300, status: res.status, error: res.status >= 200 && res.status < 300 ? null : `HTTP ${res.status}` });
    } catch (e) {
      // The error's text only: a fetch error can quote the URL, which is a secret.
      out.push({ channel: ch.kind, ok: false, status: 0, error: ac.signal.aborted ? "no answer within 10 s" : `network error (${(e as Error)?.name ?? "Error"})` });
    } finally { clearTimeout(timer); }
  }
  return out;
}

// ── What /status/uptime.json and a record show ──

export interface TargetStatus { key: string; host: Host; label: string; url: string; expect: string; last: CheckRow | null; p95_24h_ms: number | null; p95_objective_ms: number; uptime_24h_pct: number | null }
export interface UptimeStatus {
  format: typeof RECORD_FORMAT;
  generated_at: string;
  from: string;
  interval: string;
  last_run_at: string | null;
  alerting: { ok: boolean; channels: ChannelKind[]; problems: string[] };
  slo: { availability_pct: number; window_days: number; conditions: Condition[] };
  targets: TargetStatus[];
  open_alerts: AlertState[];
  notices: { id: string; kind: NoticeKind; at: string; subject: string; delivered: boolean; deliveries: Delivery[] }[];
}

export function uptimeStatus(rows: readonly CheckRow[], nowMs: number, opts: { from: string; alerting: Alerting; alerts: readonly AlertState[]; notices?: UptimeStatus["notices"]; targets?: readonly UptimeTarget[] }): UptimeStatus {
  const targets = opts.targets ?? ROUND_TARGETS;
  const day = rows.filter((r) => { const t = Date.parse(r.at); return t > nowMs - 86_400_000 && t <= nowMs; });
  return {
    format: RECORD_FORMAT, generated_at: new Date(nowMs).toISOString(), from: opts.from, interval: PROBE_INTERVAL,
    last_run_at: rows.length ? rows.reduce((m, r) => (r.at > m ? r.at : m), rows[0]!.at) : null,
    alerting: { ok: opts.alerting.ok, channels: opts.alerting.channels, problems: opts.alerting.problems },
    slo: { availability_pct: SLO.availability_pct, window_days: SLO.window_days, conditions: evaluate(rows, nowMs, targets) },
    targets: targets.map((t) => {
      const mine = day.filter((r) => r.target === t.key);
      const ms = mine.filter((r) => r.status > 0).map((r) => r.ms).sort((a, b) => a - b);
      const last = [...rows].filter((r) => r.target === t.key).sort((a, b) => a.at.localeCompare(b.at)).at(-1) ?? null;
      return { key: t.key, host: t.host, label: t.label, url: t.url, expect: t.expect, last, p95_24h_ms: percentile(ms, 95), p95_objective_ms: t.p95_ms, uptime_24h_pct: mine.length ? Math.round((mine.filter((r) => r.ok).length / mine.length) * 10_000) / 100 : null };
    }),
    open_alerts: opts.alerts.filter((a) => a.firing),
    notices: opts.notices ?? [],
  };
}

/** One round of probes (the shared runner of ./syntheticChecks.ts, with the uptime targets). */
export const probeOnce = (fetchFn: FetchLike, now: () => number, targets: readonly UptimeTarget[] = ROUND_TARGETS): Promise<CheckRow[]> => runChecks(fetchFn, now, targets);
