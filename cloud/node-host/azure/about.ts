// The page about the sandbox on Azure (30 Dec 2026; infra/azure/services/about.md): GET /v1/azure for everybody, and what it is made
// of as JSON at GET /v1/azure/state. It says which parts are on, when each last gave a sign of life, which commit runs and since
// when. No service of Azure's: it is a switch in the server, off unless AZURE_ABOUT_PAGE says "on" (./parts.ts).
//
//   knows    only this server's own settings, the two rows in which the backup and the monitor keep how they went, the lab's nights
//            as the lab's own page has them, how many findings Microsoft had at the last look, and when the mail's drop last answered. It asks no table of a company's, and no service
//   says     nothing of a company, no address, no identifier and no words of an error. A part whose work follows a company's (a mail,
//            a payment, a question) has no time here, since that time would be the company's. What it cannot find out it calls not known
//   costs    one look in half a minute, however many ask; the Worker's own limit per address stands before it (../../src/app.ts)
//
// The Worker on Cloudflare never loads this.
import { ROUTES } from "../../src/app.js";
import { randomToken } from "../../src/crypto.js";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import { SHA } from "../../../src/ui/buildStamp.js";
import { aboutHeaders, aboutPage, type Lang } from "./aboutPage.js";
import { BACKUP_LATE_MS, DRILL_LATE_MS, keptBackup } from "./backup.js";
import type { Watched } from "./defence.js";
import { counted } from "./defenceRecord.js";
import type { labNights } from "./fraudLab.js";
import type { LiveOnPage } from "./live.js";
import type { OpenOnPage } from "./openCompany.js";
import { count, dueNight, lastNight, mayRun } from "./fraudLabPage.js";
import { lastShipped } from "./monitorLog.js";
import type { PartsSettings } from "./parts.js";

type Route = (typeof ROUTES)[number];
export const ABOUT_PATH = "/v1/azure", STATE_PATH = "/v1/azure/state";
const LOOK_AGAIN_MS = 30_000;
/** Three rounds of the monitor (./monitor.ts), and two of the mail's look into its drop (./mail.ts) with a little to spare. */
/** The server reads the drills once an hour. What it read longer ago says nothing of the ones since: a newer one may have failed. */
const DRILL_READ_MS = 3 * 3_600_000;
const MONITOR_LATE_MS = 15 * 60_000, MAIL_LATE_MS = 130 * 60_000;

/** The parts, in the order of infra/azure/parts.json; this page is not among them. */
export const PART_NAMES = ["vault", "monitor", "sentinel", "backup", "defence", "mail", "m365", "events", "teams", "copilot", "readers", "ask", "speech", "shield", "translate", "fraudlab", "load", "auditCopy", "evidence"] as const;
export type PartName = (typeof PART_NAMES)[number];

/** The last sign of life of a part that has one. `late`: longer ago than it should be. */
export type Life =
  | { of: "vault"; keys_opened_at: string }
  | { of: "monitor"; last_round_at: string | null; /** Whether the security log had all been sent then, in part, or could not be sent; null: there was no round yet. */ log_sent: "all" | "in_part" | "failed" | null; last_good_at: string | null; late: boolean }
  | { of: "backup"; last_backup_at: string | null; backup_late: boolean; /** Null: whether there was a drill is not known. */ drill: { last_at: string | null; passed: boolean | null; late: boolean } | null }
  | { of: "mail"; last_look_at: string | null; late: boolean }
  /** How many findings of Microsoft's security services stood open at the last look, and never which. Null: none of them said. `part`: not all of them did. */
  | { of: "defence"; last_look_at: string | null; open: number | null; part: boolean; late: boolean }
  | { of: "readers" | "ask" | "speech"; asked: boolean }
  | {
    of: "fraudlab";
    /** The night that should be on record by now, and what became of it. */
    night: string; came_to: "done" | "cut_short" | "running" | "no_figures";
    /** The newest night with figures, which may be an older one. */
    last: { night: string; finished_at: string; forged: Tally; honest: Tally } | null;
  };
/** `wrong`: forged that got through, honest that were held. `no_answer`: it is not known what became of so many of those sent. */
export interface Tally { sent: number; wrong: number; no_answer: number }
export interface PartState {
  name: PartName; on: boolean;
  /** Of one that is on: whether it started with this server. */
  started: boolean | null;
  /** Null: this server keeps no sign of it. "not_known": it does, and could not read it now. */
  life: Life | "not_known" | null;
  /** Of the second copy of the log, when it is on: which of its two places it is in. */
  kept_in?: "files" | "database";
}
export interface AboutState {
  looked_at: string; running_since: string;
  /** The commit this program was built from; null: the server was not told. */
  commit: string | null;
  test_money_only: true; made_up_companies_only: true;
  /** Whether the server itself runs in Azure Container Apps. Elsewhere, on a developer's machine for one, the page says "this server". */
  on_azure: boolean;
  parts: PartState[];
}

export interface AboutOptions {
  settings: PartsSettings;
  /** Whether the server's keys came wrapped, and so were opened by the vault at this start (./vault.ts). */
  vault: boolean;
  /** Whether Azure's readers are asked, or are on and not asked yet (../../../src/azure/readers.ts). */
  readersAsked: boolean;
  /** The same of the model and of the voice in Ask Purser. */
  asksAsked?: { ask: boolean; speech: boolean };
  /** The parts that are on and did not start. */
  notStarted: ReadonlySet<string>;
  since: number;
  commit?: string | undefined;
  /** The cloud's own database: two rows of two parts are read there and nothing else. */
  sql: Sql;
  nights: ReturnType<typeof labNights> | null;
  mailLooked: (() => number | null) | null;
  /** What Microsoft's security services found here, as this server last read it (./defence.ts). */
  watched?: (() => Watched) | null;
  /** Whether a visitor can send an invoice from the page, and what became of today's (./live.ts); null: that is not on. Its own counts, no company's. */
  live?: (() => Promise<LiveOnPage>) | null;
  /** The open company at the head of the page (./openCompany.ts), and the one invoice of it that was asked for; null: that is not on. Its own rows, no other company's. */
  open?: ((l: Lang, asked: string | null) => Promise<OpenOnPage | null>) | null;
  now?: () => Date;
}

const iso = (ms: number): string => new Date(ms).toISOString();

/** What is known at this moment. Never throws: what cannot be read is "not_known", and is in the log. */
export async function aboutState(o: AboutOptions): Promise<AboutState> {
  const t = (o.now ?? (() => new Date()))(), now = t.getTime(), late = (at: string | null, most: number): boolean => now - (at ? Date.parse(at) : o.since) > most;
  const s = o.settings, on: Record<PartName, boolean> = {
    vault: o.vault, monitor: !!s.monitor, sentinel: s.beside.includes("sentinel"), load: s.beside.includes("load"), backup: !!s.backup, defence: !!s.defence, mail: !!s.mail, m365: !!s.m365, events: !!s.events, teams: !!s.teams, copilot: s.copilot,
    readers: !!s.readers, ask: !!s.ask, speech: !!s.speech, shield: !!s.shield, translate: !!s.translate, fraudlab: !!s.fraudlab, auditCopy: !!s.auditCopy, evidence: !!s.evidence,
  };
  const signs: Partial<Record<PartName, () => Promise<Life | null>>> = {
    vault: async () => ({ of: "vault", keys_opened_at: iso(o.since) }),
    readers: async () => ({ of: "readers", asked: o.readersAsked }), ask: async () => ({ of: "ask", asked: o.asksAsked?.ask ?? false }), speech: async () => ({ of: "speech", asked: o.asksAsked?.speech ?? false }),
    monitor: async () => {
      const r = await lastShipped(o.sql);
      return { of: "monitor", last_round_at: r?.last_attempt_at ?? null, log_sent: r ? (!r.ok ? "failed" : r.backlog ? "in_part" : "all") : null, last_good_at: r?.last_ok_at ?? null, late: late(r?.last_attempt_at ?? null, MONITOR_LATE_MS) };
    },
    backup: async () => {
      const k = await keptBackup(o.sql), last = k?.last?.at ?? null, old = (at: string | null, most: number): boolean => late(at ?? k?.since ?? null, most);
      return { of: "backup", last_backup_at: last, backup_late: old(last, BACKUP_LATE_MS), drill: k?.drill && now - Date.parse(k.drill.looked_at) < DRILL_READ_MS ? { last_at: k.drill.at, passed: k.drill.passed, late: old(k.drill.at, DRILL_LATE_MS) } : null };
    },
    defence: async () => {
      const w = o.watched?.();
      if (!w || w.unread) throw new Error("the last look at the findings could not be read");
      const c = w.look && counted(w.look);
      return { of: "defence", last_look_at: w.look?.at ?? null, open: c && c.silent.length < 3 ? c.open : null, part: !!c?.silent.length, late: w.late };
    },
    mail: async () => { const at = o.mailLooked?.() ?? null, looked = at === null ? null : iso(at); return { of: "mail", last_look_at: looked, late: late(looked, MAIL_LATE_MS) }; },
    fraudlab: async () => {
      const nights = await o.nights?.();
      if (!nights) throw new Error("the lab's nights could not be read");
      const n = lastNight(nights, t), last = nights.find((x) => x.end?.sent.length)?.end;
      const tally = (of: "forged" | "honest"): Tally => { const c = count(last!.sent, of); return { sent: c.sent, wrong: of === "forged" ? c.passed : c.seen + c.other, no_answer: c.unknown }; };
      return {
        of: "fraudlab", night: n?.night ?? dueNight(t),
        came_to: n?.end?.sent.length ? (n.end.result === "done" ? "done" : "cut_short") : n && !n.end && mayRun(n, t) ? "running" : "no_figures",
        last: last ? { night: last.night, finished_at: last.finished_at, forged: tally("forged"), honest: tally("honest") } : null,
      };
    },
  };
  const parts = await Promise.all(PART_NAMES.map(async (name): Promise<PartState> => {
    const started = on[name] ? !o.notStarted.has(name) : null;
    let life: PartState["life"] = null;
    if (started) try { life = (await signs[name]?.()) ?? null; } catch (e) { logEvent("warn", "azure_about_not_known", { part: name, error: e }, t); life = "not_known"; }
    return { name, on: on[name], started, life, ...(name === "auditCopy" && s.auditCopy ? { kept_in: "blobs" in s.auditCopy ? "files" as const : "database" as const } : {}) };
  }));
  return { looked_at: t.toISOString(), running_since: iso(o.since), commit: o.commit && SHA.test(o.commit) ? o.commit : null, test_money_only: true, made_up_companies_only: true, on_azure: s.onAzure, parts };
}

export function aboutRoutes(o: AboutOptions): Route[] {
  const now = o.now ?? (() => new Date());
  let had: { until: number; state: AboutState } | null = null, looking: Promise<AboutState> | null = null;
  const state = async (): Promise<AboutState> => {
    if (had && now().getTime() < had.until) return had.state;
    return (looking ??= aboutState(o).then((s) => { had = { until: now().getTime() + LOOK_AGAIN_MS, state: s }; return s; }).finally(() => { looking = null; }));
  };
  return [
    { method: "GET", path: ABOUT_PATH, summary: "What runs in this sandbox on Microsoft Azure, when each part last gave a sign of life, and which commit it is. A page, for everybody, in English and Dutch (?lang=nl); it holds nothing of a company.", need: "public", run: async (c) => {
      const lang: Lang = c.url.searchParams.get("lang") === "nl" ? "nl" : "en", nonce = randomToken(16);
      const live = await o.live?.() ?? null, open = await o.open?.(lang, c.url.searchParams.get("invoice")) ?? null;
      return new Response(aboutPage({ state: await state(), lang, nonce, live, open }), { status: 200, headers: aboutHeaders(nonce, lang, live !== null || open !== null) });
    } },
    { method: "GET", path: STATE_PATH, summary: "The same as data: { looked_at, running_since, commit, on_azure, parts: [{ name, on, started, life, kept_in? }] }. life: the part's last sign of life, not_known when it could not be read, null when this server keeps none.", need: "public", run: async () =>
      new Response(JSON.stringify(await state()), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex" } }) },
  ];
}

/** Adds both to the Worker's routes. Called once, before the first request, after every other part has started or not. */
export function startAbout(o: AboutOptions): { stop(): Promise<void> } {
  if (ROUTES.some((r) => r.path === ABOUT_PATH)) throw new Error("the page about the sandbox is there already");
  const mine = aboutRoutes(o);
  ROUTES.push(...mine);
  return { stop: async () => { for (const r of mine) { const at = ROUTES.indexOf(r); if (at >= 0) ROUTES.splice(at, 1); } } };
}
