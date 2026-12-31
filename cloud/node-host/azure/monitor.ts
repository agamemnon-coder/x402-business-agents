// Azure Monitor for the Node host: what its alarms need and nothing else tells them. infra/azure/services/monitor.bicep makes
// the table, the way in and the alarms; monitor.md beside it says what they do and do not do. Every five minutes, one after the other:
//
//   payments   each company's ledger is asked for payouts that stand SUBMITTING longer than a quarter of an hour: written
//              down before the bank was called, and still without its answer. A line in the server's log for each such payment
//              (azure_monitor_payment_stuck), and one for each ledger that could not be asked: not known is not "none". Both
//              come again every round for as long as it is so: an alarm in Azure is over once its lines stay away
//   the log    the security log's new rows go to Azure (./monitorLog.ts)
//   held       once an hour: how many invoices came in today and yesterday, how many of them the checks held and what kind of
//              thing was wrong (./monitorHeld.ts; azure_monitor_invoices). Figures of all companies together, for the picture
//   the beat   one line (azure_monitor_beat). It is only written when the cloud's database answered; the alarm rings when it stays away.
//              It also says which parts are on, and how long the engines took to answer since the last one: figures only
//
// The server's own log reaches the workspace through the platform (foundation.bicep), without this part. It only reads
// ledgers; it pays, changes and stops nothing. Off without its settings; with some of them the server does not start.
import { z } from "zod";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import type { Fetch } from "../../../src/ops/logShip.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { MONITOR_RESOURCE, shipToAzure } from "./monitorLog.js";

export interface MonitorSettings { endpoint: string; rule: string; identity: string; /** The company that the fraud lab attacks (its short name): not among the invoices that are counted. */ lab?: string }

const SETTINGS = {
  AZURE_MONITOR_ENDPOINT: ["endpoint", "the rule's own address: https://<name>-<region>.logs.z1.ingest.monitor.azure.com", /^https:\/\/[a-z0-9][a-z0-9-]{1,100}(?:\.[a-z0-9-]{1,40}){0,3}\.ingest\.monitor\.azure\.com$/],
  AZURE_MONITOR_RULE: ["rule", "the data collection rule's immutable id: dcr- and 32 characters", /^dcr-[0-9a-f]{32}$/],
  AZURE_MONITOR_IDENTITY: ["identity", "the client id of the server's managed identity", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
} as const satisfies Record<string, readonly [keyof MonitorSettings, string, RegExp]>;
/** Set only while the fraud lab is on, so its absence is no mistake. */
const LAB = "AZURE_MONITOR_LAB", SHORT_NAME = /^[a-z0-9][a-z0-9-]{1,40}$/;

/** Null: this part is off. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export function readMonitorSettings(env: Record<string, string | undefined>): MonitorSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<MonitorSettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_MONITOR_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(SETTINGS, name) && name !== LAB) problems.push(`${name} is no setting of this server`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of Azure Monitor is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (at(LAB) && !SHORT_NAME.test(at(LAB))) problems.push(`${LAB} is not a company's short name`);
  else if (at(LAB)) out.lab = at(LAB);
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as MonitorSettings;
}

/** Made before the environment is emptied (../managedIdentity.ts). */
export const monitorToken = (s: MonitorSettings, env?: Record<string, string | undefined>): TokenSource =>
  managedIdentity({ resource: MONITOR_RESOURCE, clientId: s.identity, ...(env ? { env } : {}) });

/** One company's ledger, for a read. null: it is not open here, so nothing is known of it. */
export interface CompanyLedger { company: string; read: ((query: string) => unknown[]) | null }

/** What the host measured of its engines' calls since it was last asked (../host.ts times): how many, and how long half of them, all but the slowest twentieth, and the longest took. Null: there was none. */
export interface EngineTimes { calls: number; half_ms: number | null; slow_ms: number | null; most_ms: number | null }

/** The host asks the bank again two minutes after a payment broke off, and a minute after that: what still stands now needs a person. */
const STUCK_AFTER_MS = 15 * 60_000;
/**
 * So many of one company's payments have a line, and with it an alarm and an e-mail, of their own, the oldest first; the others
 * share one. Azure sends an address 100 e-mails an hour, and one company must not use those up for all.
 */
const OWN_LINE = 20;
/** A little less than an hour, so that a round every five minutes hits each hour. */
const HELD_EVERY_MS = 58 * 60_000;
const Submitting = z.array(z.object({ payment: z.string().min(1).max(100), since: z.string() }));

/**
 * The payouts of this ledger that stand SUBMITTING too long, by their request id (what the bank knows them by; it stays the same
 * for as long as the payment does), and for how many minutes; the oldest first. Throws when it cannot be read.
 */
export function stuckPayments(read: (query: string) => unknown[], now: number): { payment: string; minutes: number }[] {
  // A company that never opened its engine has no payouts, and no table for them.
  if (!read("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'transfers'").length) return [];
  return Submitting.parse(read("SELECT request_id AS payment, updated_at AS since FROM transfers WHERE status = 'SUBMITTING' ORDER BY request_id"))
    .map(({ payment, since }) => ({ payment, ms: now - Date.parse(since) }))
    // A time that cannot be read, or that has yet to come, says nothing about how long it stands: it counts.
    .filter(({ ms }) => !(ms > -60_000 && ms < STUCK_AFTER_MS))
    .map(({ payment, ms }) => ({ payment, minutes: Number.isFinite(ms) ? Math.max(0, Math.floor(ms / 60_000)) : 0 }))
    .sort((a, b) => b.minutes - a.minutes);
}

export interface MonitorOptions {
  settings: MonitorSettings;
  token: TokenSource;
  /** The cloud's own database. */
  sql: Sql;
  /** Every company this host has a file for (../host.ts ledgers), those whose file is not open too. */
  ledgers: () => CompanyLedger[];
  /** The names of the parts that are on (infra/azure/parts.json), as the beat says them (`parts`). */
  on?: readonly string[];
  times?: () => EngineTimes;
  fetch?: Fetch;
  now?: () => number;
  everyMs?: number;
}
export interface AzureMonitor {
  /** One round. Never throws; what failed is in the log. */
  round(): Promise<void>;
  /** A round now and every five minutes. stop(): no new one, and over when the one under way is. */
  start(): { stop(): Promise<void> };
}

export function azureMonitor(o: MonitorOptions): AzureMonitor {
  const now = o.now ?? Date.now, fetchFn: Fetch = o.fetch ?? ((u, i) => fetch(u, i));

  const payments = (): { companies: number; stuck: number; unknown: number } => {
    const n = { companies: 0, stuck: 0, unknown: 0 };
    for (const { company, read } of o.ledgers()) {
      n.companies++;
      try {
        if (!read) throw new Error("its ledger is not open");
        const s = stuckPayments(read, now());
        n.stuck += s.length;
        for (const p of s.slice(0, OWN_LINE)) logEvent("error", "azure_monitor_payment_stuck", { company, ...p, payments: s.length });
        if (s.length > OWN_LINE) logEvent("error", "azure_monitor_payment_stuck", { company, payment: `more than ${OWN_LINE}`, minutes: s[OWN_LINE]!.minutes, payments: s.length });
      } catch (e) {
        n.unknown++;
        logEvent("error", "azure_monitor_payments_unknown", { company, error: e instanceof z.ZodError ? "its answer is not what a ledger gives" : e });
      }
    }
    return n;
  };

  let heldAt = -Infinity;
  /** Once an hour, a line for each of the two days. Not said when it is not known: the picture has a gap then, and not a nought. */
  const held = async (): Promise<void> => {
    if (now() - heldAt < HELD_EVERY_MS) return;
    try {
      const { heldInvoices } = await import("./monitorHeld.js"), { days, ...rest } = await heldInvoices(o.sql, o.ledgers().map((l) => l.company), now(), o.settings.lab ?? null);
      for (const d of days) logEvent("info", "azure_monitor_invoices", { ...d, ...rest });
      heldAt = now();
    } catch (e) { logEvent("warn", "azure_monitor_invoices_unknown", { error: e }); }
  };

  const round = async (): Promise<void> => {
    let seen: ReturnType<typeof payments> | null = null, shipped: { ok: boolean; backlog: number } | null = null;
    try { seen = payments(); } catch (e) { logEvent("error", "azure_monitor_payments_unknown", { company: null, error: e }); }
    try { shipped = await shipToAzure({ target: o.settings, token: o.token, sql: o.sql, fetch: fetchFn, now: new Date(now()) }); } catch (e) { logEvent("error", "azure_monitor_log_failed", { error: e }); }
    await held();
    try {
      await o.sql.first("SELECT 1 AS here");
      logEvent("info", "azure_monitor_beat", { ...seen, log_ok: shipped?.ok ?? false, log_waits: shipped?.backlog ?? null, ...(o.on ? { parts: o.on.join(" ") } : {}), ...(o.times ? { engine: o.times() } : {}) });
    } catch (e) { logEvent("error", "azure_monitor_no_beat", { error: e }); }
  };

  return {
    round,
    start: () => {
      let under: Promise<void> | null = null;
      const go = (): void => { under ??= round().finally(() => { under = null; }); };
      const timer = setInterval(go, o.everyMs ?? 5 * 60_000);
      go();
      return { stop: async () => { clearInterval(timer); await under; } };
    },
  };
}
