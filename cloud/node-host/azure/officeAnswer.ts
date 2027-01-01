// What the pane in Outlook, Word, Excel and PowerPoint is told of a file it handed in (./teamsOutlook.ts): while Purser works on it, what the
// company's engine wrote of this one file and nothing else (docs/engine-events.md); and then the verdict in a few large words, the paper,
// the checks and the reason, as the tab in Teams has them (./teamsPaper.ts). It reads, and decides nothing. What the engine did not
// say is not here: no step is shown before its event, and no check that did not run.
import { LIVE_WORDS } from "../../src/consoleLive.js";
import { WHY } from "../../src/consoleToday.js";
import type { EngineApi } from "../../src/engine/api.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { officeSay, type OfficeWord } from "./officeWords.js";
import { invoiceAnswer, type OneAnswer } from "./teamsPaper.js";
import { checkRows, findingsOf, type CheckRow, type Finding } from "./teamsReason.js";
import type { Person } from "./teamsView.js";
import type { Lang } from "./teamsWords.js";

/** Where a paper lands: ready (or further), waits for this person, stopped for what the checks found, may be paid already (a payment of it is out and nobody knows), or no invoice at all. */
export type Pile = "ready" | "waits" | "stopped" | "unsure" | "sent_back" | "not";
export interface OfficeAnswer extends Pick<OneAnswer, "paper" | "checks" | "reason"> {
  id: string; url: string; pile: Pile; head: string; say: string; supplier: string; amount: string; label: string; act: string;
  /** The invoice this one looks like a copy of. */
  copy_of: string;
}

/** What holds an invoice only until this person did their part: nothing was found that is wrong. */
const THEIRS: ReadonlySet<string> = new Set(["came_unseen", "came_by_flow", "new_supplier", "credit_note"]);
const NO_BILL: ReadonlySet<string> = new Set(["not_an_invoice", "receipt", "reminder"]);

export async function officeAnswer(sql: Sql, p: Person, id: string, o: { now: Date; lang: Lang; origin: string; there: boolean }): Promise<OfficeAnswer | null> {
  const one = await invoiceAnswer(sql, p, id, o);
  if (!one) return null;
  const row = await new TenantDb(sql, p.tenantId).one<{ body_json: string }>("invoices", { id }), l = o.lang;
  let body: { findings?: unknown; doc_kind?: unknown } = {};
  try { body = JSON.parse(row?.body_json ?? "{}") as typeof body; } catch { /* nothing is known of it: it is stopped, below */ }
  const holds = (findingsOf(body.findings) ?? [{ code: "unknown", level: "review", detail: "" } satisfies Finding]).filter((f) => !["info", "warn"].includes(f.level) && !f.cleared), has = (c: string) => holds.some((f) => f.code === c);
  const { state } = one.row, held = state === "stopped" && holds.length > 0;
  const none = held && holds.some((f) => NO_BILL.has(f.code)), mine = held && !none && holds.every((f) => THEIRS.has(f.code));
  // Its day has passed, by the day itself or by what the check said when it came in: then it is not simply ready.
  const late = one.row.late || (findingsOf(body.findings) ?? []).some((f) => WHY[f.code] === "w_late" && f.level !== "info" && !f.cleared);
  const head: OfficeWord = none ? "v_not" : has("credit_note") && mine ? "v_credit" : mine ? has("came_unseen") || has("came_by_flow") ? "v_look" : "v_new"
    : { waits: one.row.label && one.paper.sign ? "v_waits" : "v_other", ready: late ? "v_late" : "v_ready", stopped: "v_stop", unsure: "v_unsure", sent_back: "v_back", signed: "v_signed", paid: "v_paid", ended: "v_ended" }[state] as OfficeWord;
  const why = one.reason ? [one.reason.why, one.reason.next].filter(Boolean).join(" ") : one.says;
  const tag = none ? { icon: "file-text", label: officeSay(l, "t_not") } : head === "v_credit" ? { icon: "file-text", label: officeSay(l, "t_credit") } : head === "v_look" ? { icon: "clock", label: officeSay(l, "t_look") } : one.paper.tag;
  return {
    id, url: one.row.url, pile: none ? "not" : mine || state === "waits" ? "waits" : state === "stopped" ? "stopped" : state === "unsure" || state === "sent_back" ? state : "ready", head: officeSay(l, head),
    say: `${o.there ? `${officeSay(l, "s_there")} ` : ""}${none ? officeSay(l, "s_not") : head === "v_look" ? officeSay(l, "s_look") : why || (state === "ready" ? officeSay(l, "s_ok") : "")}`.trim(),
    supplier: one.row.supplier, amount: one.row.amount, label: tag.label, act: one.row.act, copy_of: holds.find((f) => f.code === "duplicate")?.of ?? "",
    // What waits for a look is no mistake: nothing on its paper is red.
    paper: { ...one.paper, tag, ...(mine ? { wrong: "" } : {}) }, checks: mine ? one.checks.map((c) => (c.is === "stop" ? { ...c, is: "look" as const } : c)) : one.checks, reason: one.reason,
  };
}

export interface LiveRow { is: CheckRow["is"] | "busy"; text: string }
/** `stage`: what it is busy with now, in the words of the portal's own stage (../../src/consoleLive.ts). `next`: where to ask on. */
export interface LiveAnswer { next: number; stage: string; rows: LiveRow[]; more: boolean }

const PAGE = 200;
/** Of the engine's events after `after`, those of the document whose hash begins with `doc`: in words, in the order they came. */
export async function liveAnswer(engine: Pick<EngineApi, "events">, doc: string, after: number, l: Lang): Promise<LiveAnswer> {
  const { items, next } = await engine.events(after, PAGE), w = LIVE_WORDS[l], rows: LiveRow[] = [];
  let stage = "";
  const say = (is: LiveRow["is"], text: string) => { const at = rows.findIndex((r) => r.is === "busy"); if (at >= 0) rows.splice(at, 1); rows.push({ is, text }); };
  for (const e of items) {
    const f = e.fields as Record<string, unknown>;
    if (f.doc !== doc && !(e.subject ?? "").includes(doc)) continue;
    const of = e.subject ?? "";
    if (e.event === "ap.filed") { stage = w.mine; say("well", w.s_file); }
    else if (e.event === "claude.asking") { const judge = of.startsWith("ap.check"); if (of.startsWith("ap.code")) continue; stage = judge ? w.judge : w.read; say("busy", judge ? w.s_judge : w.s_read); }
    else if (e.event === "claude.read" && of.startsWith("ap.read")) { stage = w.check; say("well", w.s_read); }
    else if (e.event === "claude.fallback" || e.event === "claude.capped") { stage = w.check; say("well", w.s_read_own); }
    else if (e.event === "ap.checks") {
      stage = w.check;
      // The last row of a document counts (docs/engine-events.md): it takes the place of what an earlier one said.
      const codes = (v: unknown, level: string) => (Array.isArray(v) ? v.filter((c): c is string => typeof c === "string").map((code) => ({ code, level })) : []);
      const told = checkRows(codes(f.passed, "").map((c) => c.code), [...codes(f.failed, "review"), ...codes(f.noted, "warn")], l);
      for (let i = rows.length - 1; i >= 0; i--) if (told.some((t) => t.text === rows[i]!.text) || rows[i]!.is === "busy") rows.splice(i, 1);
      rows.push(...told);
    } else if (e.event === "ap.checker_decided") say("well", w.s_judge);
  }
  return { next, stage, rows, more: items.length === PAGE };
}
