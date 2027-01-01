// The messages in Teams (./teams.ts): one for each payment that waits for this person or is stopped, kept up to date until it is paid;
// and a short summary in the morning. A message only tells. It has one link, to the invoice in Purser, and no button, word or code that
// does anything (test/teams-notices.test.ts holds that). Off for everyone until they switch it on themselves, after tying their account.
//
//   the same state, other words   the message is changed where it stands
//   signed, on its way, paid      the same
//   it needs the person anew      (stopped after it was signed, or sent without an answer; to sign after it was stopped) a new message, because a changed one may make no
//                                 sound, and then the old one goes: one message for each payment, never two for long
// In the quiet hours nothing is sent or changed. After them each message says how it stands then.
//
// What was open when somebody switches it on gets no message until it changes, or the first minute would bring all of them.
// Where nobody knows whether Teams took a new message (its answer was lost, or was an error of its own) it is sent again, twice rather than
// never; three times at most for each time it needs the person. What is said once only (the first message, the morning's, the one before a
// tie ends) is not sent again then.
import { z } from "zod";
import { withinRate } from "../../src/auth.js";
import { ConnectRefused } from "../../src/connect.js";
import { sha256Hex } from "../../src/crypto.js";
import { localDay } from "../../src/localDay.js";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import { BotRefused, type Bot, type Chat } from "./teamsBot.js";
import type { Side } from "./teamsReason.js";
import { TIE_ENDS_SOON_MS, type Tied, type Ties } from "./teamsTies.js";
import { dueWords, pageOf, paymentsOf, together, whyWords, type Payment, type State } from "./teamsView.js";
import { dayWords, localClock, money, say, word, type Lang } from "./teamsWords.js";

// `end_told`: the end of the tie the person was told of, so a tie made anew is told of again.
export const NOTICE_TABLES = [
  `CREATE TABLE IF NOT EXISTS teams_notices (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, is_on INTEGER NOT NULL, quiet_from TEXT NOT NULL, quiet_to TEXT NOT NULL, summary_at TEXT, hello INTEGER NOT NULL DEFAULT 1, chat TEXT, service TEXT,
    trouble TEXT, not_before INTEGER NOT NULL DEFAULT 0, summary_day TEXT, sent_at TEXT, end_told INTEGER, PRIMARY KEY (tenant_id, user_id)) WITHOUT ROWID`,
  // `state` and `needs`: what the person was last told of. `tries`: those of a message under way that nobody knows of whether it arrived; while
  // it is not 0 the two stay as they were. `activity`: the message, by the id Teams gave it; null: none was sent. `old`: one that a
  // newer one took the place of, still to be taken away.
  `CREATE TABLE IF NOT EXISTS teams_messages (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, invoice_id TEXT NOT NULL, state TEXT NOT NULL, needs INTEGER NOT NULL, says_sha256 TEXT NOT NULL, activity TEXT, old TEXT,
    tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id, invoice_id)) WITHOUT ROWID`,
];

/** What hangs on a tie to one account and goes with it: the settings of the messages, their chat, and which message is which. */
export const forgetting = (t: string, u: string): { sql: string; params: string[] }[] => ["teams_notices", "teams_messages", "teams_rooms"].map((x) => ({ sql: `DELETE FROM ${x} WHERE tenant_id = ? AND user_id = ?`, params: [t, u] }));

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/, clock = z.string().regex(CLOCK);
export const NoticesBody = z.union([
  z.object({ on: z.literal(false) }).strict(),
  z.object({ on: z.literal(true), quiet_from: clock.default("19:00"), quiet_to: clock.default("07:30"), summary_at: clock.nullable().default("08:00") }).strict(),
]);
export type NoticesBody = z.infer<typeof NoticesBody>;
/** What the console says of the last run, by a word of ours (./teamsCard.ts). */
export type NoticeTrouble = "not_there" | "busy" | "purser";
export interface NoticesView { on: boolean; quiet_from: string; quiet_to: string; summary_at: string | null; trouble: NoticeTrouble | null; sent_at: string | null }

interface Row { tenant_id: string; user_id: string; is_on: number; quiet_from: string; quiet_to: string; summary_at: string | null; hello: number; chat: string | null; service: string | null; trouble: NoticeTrouble | null; not_before: number; summary_day: string | null; sent_at: string | null; end_told: number | null }
interface Message { invoice_id: string; state: string; needs: number; says_sha256: string; activity: string | null; old: string | null; tries: number; next_at: number; at: string }

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
/** New messages for one person in an hour: whoever mails a company a heap of invoices does not ring its owner's phone for each. The rest follow, and the tab has them all. */
export const NEW_AN_HOUR = 12;
/** How long after the first try the second comes, and after that one the third: the last is on the other side of an hour that Teams was away. */
const AGAIN_MIN = [2, 60] as const, MOST_TRIES = AGAIN_MIN.length + 1;
const CHANGES_AN_HOUR = 120, KEPT_DAYS = 30, SUMMARY_WITHIN_MIN = 180;

const minutes = (hhmm: string): number => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
/** Whether `at` is in the quiet hours; from 19:00 to 07:30 goes over midnight. The same twice: there are none. */
export const isQuiet = (at: string, from: string, to: string): boolean => (from === to ? false : from < to ? at >= from && at < to : at >= from || at < to);

// --- The words of a message --------------------------------------------------------------------------------------------

/** No "Accent": in Teams that is Teams' own purple, and Purser has none. Red for what is refused, green for what is well, and always with a word. */
const COLOR: Record<State, string> = { waits: "Default", ready: "Good", stopped: "Attention", unsure: "Default", sent_back: "Default", signed: "Default", paid: "Good", ended: "Default" };
/** Words that may come from outside go in a TextRun, which knows no markup, without the braces a card reads as a formula. */
export const run = (text: string, o: object = {}, of: object = {}) => ({ type: "RichTextBlock", ...of, inlines: [{ type: "TextRun", text: text.replace(/[{}]/g, ""), ...o }] });
/** Schema 1.5, which has every part used here. Teams takes up to 1.6, on a phone too, and at most three columns:
 *  https://learn.microsoft.com/en-us/microsoftteams/platform/task-modules-and-cards/cards/cards-reference (22 December 2026) */
export const card = (l: Lang, body: object[], title: string, url: string, /** Whether it asks something of the person: then it has a button. Otherwise the card itself is the link, since Teams gives no button another look (the page above: no positive or destructive styling). */ asks = true) => {
  const open = { type: "Action.OpenUrl", title, url };
  return { contentType: "application/vnd.microsoft.card.adaptive", content: { $schema: "http://adaptivecards.io/schemas/adaptive-card.json", type: "AdaptiveCard", version: "1.5", lang: l, body, ...(asks ? { actions: [open] } : { selectAction: open }) } };
};
/** `summary`: what a phone shows before Teams is opened. No amount and no name. */
export const message = (toast: string, attachment: object) => ({ type: "message", summary: `Purser. ${toast}`, attachments: [attachment] });
const foot = (text: string) => ({ type: "TextBlock", text, isSubtle: true, wrap: true, spacing: "Large" });
/** What Purser knows beside what this invoice says, each in the ground Teams gives it by day, by night and in high contrast. */
const sides = (known: Side, here: Side) => ({ type: "ColumnSet", spacing: "Medium", columns: [[known, "emphasis"], [here, "attention"]].map(([x, style]) => { const v = x as Side; return { type: "Column", width: "stretch", style, verticalContentAlignment: "bottom", items: [{ type: "TextBlock", text: v.label, wrap: true }, run(v.big, { size: v.big.length > 10 ? "Medium" : "Large", weight: "Bolder" }, { spacing: "Small" }), ...(v.small ? [run(v.small, {}, { spacing: "None" })] : [])] }; }) });

export function paymentMessage(p: Payment, o: { now: Date; lang: Lang; origin: string; /** Somebody asked for it (./teamsAsk.ts): then it has its button, and is whole also when it is done. */ asked?: boolean }): { activity: object; says: string } {
  const { lang: l } = o, due = dueWords(p, o.now, l), sign = p.state === "waits" && p.mine;
  // Of a sentence that was found in a document only that it is there: what somebody else wrote is not brought into a chat, where it would stay.
  const why = p.reason?.(l) ?? null, pair = why?.known && why.here && (why.kind === "account" || why.kind === "sum") ? [why.known, why.here] as const : null;
  // Of one that the bank sent back, or refused, "before payment" would not be so.
  const label = word(l, p.label === "stopped" && p.why.own !== "came_back" && p.why.today !== "at_refused_there" ? "stopped_long" : p.label), supplier = p.supplier || word(l, "supplier"), toast = `${word(l, p.label)}.`, url = pageOf(o.origin, p.id);
  const lines = [money(p.amount, p.currency, l), label, supplier, due ? `${due.text[0]!.toUpperCase()}${due.text.slice(1)}` : "", `${whyWords(p.why, l)}.`, why?.next ?? ""] as const, says = JSON.stringify([...lines, ...(pair ?? []), sign]);
  // Done: two lines, so that an old chat is a list and no wall. What may be paid already is not done.
  if (!o.asked && (p.state === "signed" || p.state === "paid" || p.state === "ended")) return { activity: message(toast, card(l, [run(`${supplier}, ${lines[0]}`, { weight: "Bolder" }), { type: "TextBlock", text: `${label}. ${lines[4]}`, color: COLOR[p.state], wrap: true, spacing: "Small" }], word(l, "open"), url, false)), says };
  const body = [
    // Who, then how much and largest, then what it is.
    run(supplier, { size: "Medium", weight: "Bolder" }), run(lines[0], { size: "ExtraLarge", weight: "Bolder" }, { spacing: "None" }), { type: "TextBlock", text: label, size: "Large", weight: "Bolder", color: COLOR[p.state], wrap: true, spacing: "None" },
    ...(lines[3] ? [{ type: "TextBlock", text: lines[3], wrap: true, spacing: "Small", ...(due!.late ? { color: "Warning", weight: "Bolder" } : {}) }] : []),
    run(lines[4], {}, { spacing: "Medium" }), ...(pair ? [sides(...pair)] : []), ...(lines[5] ? [{ type: "TextBlock", text: lines[5], weight: "Bolder", wrap: true, spacing: "Medium" }] : []),
    // Where signing is done is said where there is something to sign, and in the first message.
    foot(`${word(l, "test")}. ${localClock(o.now)}.${sign ? ` ${word(l, "foot")}` : ""}`),
  ];
  // Without the time: a message whose words are the same is left alone.
  return { activity: message(toast, card(l, body, word(l, sign ? "sign" : "open"), url, p.mine || o.asked)), says };
}

/** The morning's few lines; null when nothing waits for this person. */
export function summaryMessage(items: readonly Payment[], o: { now: Date; lang: Lang; origin: string; /** Not all of them: then no sum, and it says so. */ cut?: boolean }): object | null {
  const { lang: l } = o, sign = items.filter((p) => p.state === "waits" && p.mine), stopped = items.filter((p) => p.state === "stopped" && p.mine), unsure = items.filter((p) => p.state === "unsure" && p.mine), back = items.filter((p) => p.state === "sent_back" && p.mine);
  if (!sign.length && !stopped.length && !unsure.length && !back.length) return null;
  const today = localDay(o.now.toISOString()), sum = o.cut ? null : together(sign, l), due = sign.flatMap((p) => (p.due ? [p.due] : [])).sort(), late = due.filter((d) => d < today).length;
  const cap = (t: string) => `${t[0]!.toUpperCase()}${t.slice(1)}.`, stop = stopped.length ? word(l, stopped.length === 1 ? "sum_stop1" : "sum_stop", { n: stopped.length }) : "";
  const maybe = unsure.length ? `${word(l, unsure.length === 1 ? "sum_unsure1" : "sum_unsure", { n: unsure.length })}.` : "", sent = back.length ? `${word(l, back.length === 1 ? "sum_back1" : "sum_back", { n: back.length })}.` : "";
  // The counts in one line: what is late, or when the first is due, and what is stopped.
  const counts = [late ? word(l, "sum_late", { n: late }) : due[0] ? word(l, "sum_first", { day: dayWords(due[0], today, l) }) : "", stop].filter(Boolean).join(", ");
  // The sum first, where there is one: it is what the morning is about. Then what is largest of the rest.
  const [head, ...lines] = [sign.length ? `${word(l, sign.length === 1 ? "sum_sign1" : "sum_sign", { n: sign.length })}.` : "", maybe, sent, counts ? cap(counts) : ""].filter(Boolean) as [string, ...string[]];
  return message(`${word(l, "sum_h")}.`, card(l, [
    ...(sum ? [run(sum, { size: "ExtraLarge", weight: "Bolder" })] : []), run(head, { size: "Large", weight: "Bolder" }, sum ? { spacing: "None" } : {}), ...lines.map((x) => run(x, {}, { spacing: "Medium" })), ...(o.cut ? [run(word(l, "cut"), {}, { spacing: "Medium" })] : []), foot(`${word(l, "test")}.${sign.length ? ` ${word(l, "foot")}` : ""}`),
  ], word(l, "sum_open"), `${o.origin}/`));
}
const helloMessage = (l: Lang, origin: string): object => message(`${word(l, "hello_h")}.`, card(l, [{ type: "TextBlock", text: word(l, "hello_h"), size: "Large", weight: "Bolder", wrap: true }, { type: "TextBlock", text: word(l, "hello"), wrap: true }, foot(`${word(l, "hello_off")} ${word(l, "foot")}`)], word(l, "sum_open"), `${origin}/`));
/** A colleague asks whether it is them, in a call, now (../../src/askKey.ts). It opens Purser in their own browser, where they answer with their passkey; the digits are not in it. */
export const keyMessage = (l: Lang, asks: string, url: string): object => message(`${word(l, "k_toast")}.`, card(l, [run(word(l, "k_h", { n: asks }), { size: "Large", weight: "Bolder" }), run(word(l, "k_say"), {}, { spacing: "Medium" }), foot(word(l, "k_foot"))], word(l, "k_go"), url));
/** Before a tie ends by itself: with it the messages stop, and silence would read as "nothing waits". */
const endMessage = (l: Lang, origin: string, until: number, now: Date): object => {
  const title = word(l, "end_h", { day: dayWords(localDay(new Date(until).toISOString()), localDay(now.toISOString()), l) });
  return message(`${word(l, "end_toast")}.`, card(l, [{ type: "TextBlock", text: title, size: "Large", weight: "Bolder", wrap: true }, { type: "TextBlock", text: word(l, "end"), wrap: true }, foot(word(l, "foot"))], word(l, "end_open"), `${origin}/#/connections`));
};

// --- Sending them -----------------------------------------------------------------------------------------------------

export interface NoticeDeps { sql: Sql; bot: Bot; ties: Ties; origin: string; now: () => Date }

export class Notices {
  private readonly going = new Map<string, Promise<void>>();
  private halted = false;
  constructor(private readonly d: NoticeDeps) {}

  private row(t: string, u: string): Promise<Row | null> { return this.d.sql.first<Row>("SELECT * FROM teams_notices WHERE tenant_id = ? AND user_id = ?", [t, u]); }
  async view(t: string, u: string): Promise<NoticesView> {
    const r = await this.row(t, u);
    return { on: r?.is_on === 1, quiet_from: r?.quiet_from ?? "19:00", quiet_to: r?.quiet_to ?? "07:30", summary_at: r ? r.summary_at : "08:00", trouble: r?.is_on === 1 ? r.trouble : null, sent_at: r?.sent_at ?? null };
  }

  /** On, or other hours while it is on: what is open now is noted, so only what changes from here on is told. */
  async on(tie: Tied, b: Extract<NoticesBody, { on: true }>): Promise<void> {
    if (b.summary_at && isQuiet(b.summary_at, b.quiet_from, b.quiet_to)) throw new ConnectRefused(400, say("summary_quiet"));
    const { tenant_id: t, user_id: u } = tie, was = await this.row(t, u), now = this.d.now();
    const { items } = was?.is_on === 1 ? { items: [] } : await paymentsOf(this.d.sql, { tenantId: t, role: tie.role }, now);
    for (let i = 0; i < items.length; i += 200) await this.d.sql.batch(items.slice(i, i + 200).map((p) => ({ sql: "INSERT OR IGNORE INTO teams_messages (tenant_id, user_id, invoice_id, state, needs, says_sha256, at) VALUES (?, ?, ?, ?, ?, '', ?)", params: [t, u, p.id, p.state, needs(p) ? 1 : 0, now.toISOString()] })));
    await this.d.sql.run(`INSERT INTO teams_notices (tenant_id, user_id, is_on, quiet_from, quiet_to, summary_at, hello) VALUES (?, ?, 1, ?, ?, ?, 1)
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET hello = CASE WHEN is_on = 1 THEN hello ELSE 1 END, is_on = 1, quiet_from = excluded.quiet_from, quiet_to = excluded.quiet_to, summary_at = excluded.summary_at, trouble = NULL, not_before = 0`, [t, u, b.quiet_from, b.quiet_to, b.summary_at]);
  }
  /** The one switch: from the next line on nothing is sent and nothing is changed. */
  async off(t: string, u: string): Promise<void> { await this.d.sql.run("UPDATE teams_notices SET is_on = 0, trouble = NULL WHERE tenant_id = ? AND user_id = ?", [t, u]); }
  /** The server stops: nothing new is sent, and a run under way ends at its next message. */
  halt(): void { this.halted = true; }

  async round(): Promise<void> {
    for (const x of ["teams_notices", "teams_messages"]) await this.d.sql.run(`DELETE FROM ${x} WHERE NOT EXISTS (SELECT 1 FROM teams_ties t WHERE t.tenant_id = ${x}.tenant_id AND t.user_id = ${x}.user_id)`);
    await this.d.sql.run("DELETE FROM teams_messages WHERE needs = 0 AND old IS NULL AND state IN ('paid', 'ended') AND at < ?", [new Date(this.d.now().getTime() - KEPT_DAYS * DAY).toISOString()]);
    for (const r of await this.d.sql.all<{ tenant_id: string; user_id: string }>("SELECT tenant_id, user_id FROM teams_notices WHERE is_on = 1 ORDER BY tenant_id, user_id")) if (!this.halted) await this.run(r.tenant_id, r.user_id);
  }

  /** One person's messages, one run at a time. Never throws: what went wrong is noted for the page. */
  run(t: string, u: string): Promise<void> {
    const key = `${t}|${u}`;
    let r = this.going.get(key);
    if (!r) {
      r = this.once(t, u).catch(async (e: unknown) => {
        const b = e instanceof BotRefused ? e : null, trouble: NoticeTrouble = b?.kind === "not_there" ? "not_there" : b?.kind === "busy" || b?.kind === "gone" ? "busy" : "purser";
        logEvent(trouble === "purser" ? "error" : "warn", "teams_notice_failed", { tenant: t, trouble, status: b?.status ?? null, ...(b ? {} : { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }) }, this.d.now());
        // The chat is not the one it was: the next run asks for it again.
        if (b?.kind === "gone") await this.d.sql.run("UPDATE teams_notices SET chat = NULL, service = NULL WHERE tenant_id = ? AND user_id = ?", [t, u]);
        await this.d.sql.run("UPDATE teams_notices SET trouble = ?, not_before = ? WHERE tenant_id = ? AND user_id = ?", [trouble, this.d.now().getTime() + Math.max(b?.waitMs ?? 0, trouble === "busy" ? 2 * MINUTE : 30 * MINUTE), t, u]);
      }).finally(() => { this.going.delete(key); });
      this.going.set(key, r);
    }
    return r;
  }

  private async once(t: string, u: string): Promise<void> {
    const { sql } = this.d, now = this.d.now(), r = await this.row(t, u), tie = await this.d.ties.ofUser(t, u);
    if (this.halted || r?.is_on !== 1 || !tie || r.not_before > now.getTime()) return;
    /** Asked again before each thing that is sent: untied, or switched off, stops it in the middle. */
    const stands = async (): Promise<boolean> => !this.halted && (await this.row(t, u))?.is_on === 1 && (await this.d.ties.ofUser(t, u))?.person === tie.person;
    let chat: Chat | null = r.chat && r.service ? { id: r.chat, service: r.service } : null;
    const there = async (): Promise<Chat> => {
      if (chat) return chat;
      chat = await this.d.bot.chat(tie.person);
      await sql.run("UPDATE teams_notices SET chat = ?, service = ? WHERE tenant_id = ? AND user_id = ?", [chat.id, chat.service, t, u]);
      return chat;
    };
    const o = { now, lang: tie.lang, origin: this.d.origin };
    const sent = () => sql.run("UPDATE teams_notices SET sent_at = ? WHERE tenant_id = ? AND user_id = ?", [this.d.now().toISOString(), t, u]);
    /** Said once: noted before it goes, and taken back only where it is sure that it did not go and may go later. */
    const single = async (col: "hello" | "end_told", noted: number, before: number | null, m: object): Promise<void> => {
      const note = (v: number | null) => sql.run(`UPDATE teams_notices SET ${col} = ? WHERE tenant_id = ? AND user_id = ?`, [v, t, u]), to = await there();
      await note(noted);
      try { await this.d.bot.post(to, m); } catch (e) { if (!(e instanceof BotRefused && e.unsure) && !unfit(e)) await note(before); throw e; }
      await sent();
    };
    // The person just asked for it, so also in the quiet hours; and it shows them at once whether it works.
    if (r.hello === 1) await single("hello", 0, 1, helloMessage(tie.lang, this.d.origin));
    const clockNow = localClock(now);
    if (!isQuiet(clockNow, r.quiet_from, r.quiet_to)) {
      const had = new Map((await sql.all<Message>("SELECT * FROM teams_messages WHERE tenant_id = ? AND user_id = ?", [t, u])).map((m) => [m.invoice_id, m]));
      const { items, cut } = await paymentsOf(sql, { tenantId: t, role: tie.role }, now, [...had.values()].filter(followed).map((m) => m.invoice_id));
      const day = localDay(now.toISOString()), today = new Date(`${day}T12:00:00Z`).getUTCDay();
      if (r.summary_at && r.summary_day !== day && today !== 0 && today !== 6 && minutes(clockNow) >= minutes(r.summary_at) && minutes(clockNow) < minutes(r.summary_at) + SUMMARY_WITHIN_MIN) {
        // Noted first: a morning without one is better than the same one twice.
        await sql.run("UPDATE teams_notices SET summary_day = ? WHERE tenant_id = ? AND user_id = ?", [day, t, u]);
        const m = summaryMessage(items, { ...o, cut });
        if (m && await stands()) { await this.d.bot.post(await there(), m); await sent(); }
      }
      const seen = new Set(items.map((p) => p.id)), full = { new: false, change: false };
      // What waits for a signature, or may be paid already, before what is stopped: a heap of false invoices, which the checks stop, holds up no real one.
      const first = (p: Payment): string => `${p.state === "waits" || p.state === "unsure" || p.state === "sent_back" ? 0 : 1}${p.due ?? "9999"}`;
      for (const p of [...items].sort((a, b) => first(a).localeCompare(first(b)))) if (await this.payment(t, u, p, had.get(p.id) ?? null, o, { stands, there, sent, full }) === "stop") return;
      // The invoice is not in Purser any more: its message goes too.
      for (const m of had.values()) if (!seen.has(m.invoice_id) && followed(m)) {
        if (!(await stands())) return;
        if (m.activity) await this.remove(await there(), m.activity);
        await sql.run("DELETE FROM teams_messages WHERE tenant_id = ? AND user_id = ? AND invoice_id = ?", [t, u, m.invoice_id]);
      }
      if (tie.until - now.getTime() <= TIE_ENDS_SOON_MS && r.end_told !== tie.until && await stands()) await single("end_told", tie.until, r.end_told, endMessage(tie.lang, this.d.origin, tie.until, now));
    }
    await sql.run("UPDATE teams_notices SET trouble = NULL, not_before = 0 WHERE tenant_id = ? AND user_id = ?", [t, u]);
  }

  private async payment(t: string, u: string, p: Payment, was: Message | null, o: { now: Date; lang: Lang; origin: string }, by: { stands: () => Promise<boolean>; there: () => Promise<Chat>; sent: () => Promise<unknown>; /** The hour's share is used: the rest of this run asks no more. */ full: { new: boolean; change: boolean } }): Promise<"stop" | void> {
    const { sql, bot } = this.d, need = needs(p), at = o.now.toISOString(), { activity, says } = paymentMessage(p, o), sha = await sha256Hex(says);
    const keep = (m: { activity: string | null; old: string | null; tries?: number; next_at?: number; told?: { state: string; needs: number }; says?: string }) => sql.run(`INSERT INTO teams_messages (tenant_id, user_id, invoice_id, state, needs, says_sha256, activity, old, tries, next_at, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, user_id, invoice_id) DO UPDATE SET state = excluded.state, needs = excluded.needs, says_sha256 = excluded.says_sha256, activity = excluded.activity, old = excluded.old, tries = excluded.tries, next_at = excluded.next_at, at = excluded.at`,
      [t, u, p.id, m.told?.state ?? p.state, m.told?.needs ?? (need ? 1 : 0), m.says ?? sha, m.activity, m.old, m.tries ?? 0, m.next_at ?? 0, at]);
    // One that a newer message took the place of, and that is still there.
    if (was?.old) { if (!(await by.stands())) return "stop"; await this.remove(await by.there(), was.old); await sql.run("UPDATE teams_messages SET old = NULL WHERE tenant_id = ? AND user_id = ? AND invoice_id = ?", [t, u, p.id]); }
    // Rung for: something this person can do, that they were not told of in this state.
    if (need && (!was || was.state !== p.state || was.needs !== 1)) {
      if (was && was.next_at > o.now.getTime()) return;
      by.full.new ||= !(await withinRate(sql, `teamsnew:${t}:${u}`, o.now, { windowSec: 3600, max: NEW_AN_HOUR }));
      if (by.full.new) return;
      if (!(await by.stands())) return "stop";
      // Before the try: where the chat cannot be had, nothing went out and no try is counted.
      const to = await by.there();
      let id: string;
      try { id = await bot.post(to, activity); } catch (e) {
        if (!(e instanceof BotRefused && e.unsure) && !unfit(e)) throw e;
        // Nobody knows whether it arrived, or Teams does not take this very one: again, a few times, and then it counts as told. The tab and
        // the morning have it all the same.
        const tries = (was?.tries ?? 0) + 1, over = tries >= MOST_TRIES;
        await keep({ activity: was?.activity ?? null, old: null, ...(over ? { says: "" } : { says: was?.says_sha256 ?? "", tries, next_at: o.now.getTime() + AGAIN_MIN[tries - 1]! * MINUTE, told: { state: was?.state ?? "new", needs: was?.needs ?? 0 } }) });
        if (unfit(e)) { this.unfitSaid(t, e); return; }
        throw e;
      }
      await keep({ activity: id, old: was?.activity ?? null });
      await by.sent();
      if (was?.activity) { await this.remove(await by.there(), was.activity); await keep({ activity: id, old: null }); }
      return;
    }
    if (!was) return;
    // It needs the person no more, or is again as they were told: the tries end here, and what comes next has its own.
    if (was.tries) await sql.run("UPDATE teams_messages SET tries = 0, next_at = 0 WHERE tenant_id = ? AND user_id = ? AND invoice_id = ?", [t, u, p.id]);
    if (!was.activity) { if (was.state !== p.state || was.needs !== (need ? 1 : 0)) await keep({ activity: null, old: null }); return; }
    if (was.says_sha256 === sha) return;
    by.full.change ||= !(await withinRate(sql, `teamschange:${t}:${u}`, o.now, { windowSec: 3600, max: CHANGES_AN_HOUR }));
    if (by.full.change) return;
    if (!(await by.stands())) return "stop";
    try { await bot.change(await by.there(), was.activity, activity); } catch (e) {
      // One that Teams does not take keeps no other waiting: it stays as it was, with its time, until its words change.
      if (unfit(e)) { this.unfitSaid(t, e); await keep({ activity: was.activity, old: null }); return; }
      if (!(e instanceof BotRefused && e.kind === "gone")) throw e;
      // Not there any more, so nothing can be changed. It is told anew when it needs the person anew.
      await keep({ activity: null, old: null });
      return;
    }
    await keep({ activity: was.activity, old: null });
  }

  private unfitSaid(t: string, e: BotRefused): void { logEvent("error", "teams_message_unfit", { tenant: t, status: e.status }, this.d.now()); }
  /** Gone already is gone. */
  private async remove(c: Chat, id: string): Promise<void> { try { await this.d.bot.remove(c, id); } catch (e) { if (!(e instanceof BotRefused && e.kind === "gone")) throw e; } }
}

/** Teams looked at this one message and does not take it; that says nothing of the next. */
const unfit = (e: unknown): e is BotRefused => e instanceof BotRefused && (e.status === 400 || e.status === 413);
/** Looked at until it is told of its end: a message is there, or was tried, or the person was told that it needs them. */
const followed = (m: Message): boolean => !!m.activity || m.needs === 1 || m.tries > 0;
/** What rings: something to sign, something stopped, or something that may be paid already, that is this person's to decide or to look up. */
const needs = (p: Payment): boolean => p.mine && (p.state === "waits" || p.state === "stopped" || p.state === "unsure" || p.state === "sent_back");
