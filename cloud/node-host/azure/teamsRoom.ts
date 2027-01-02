// Payment day in a chat of several (./teams.ts): one card, posted on the company's payment day at its hour (../../src/payday.ts) and then changed
// where it stands: so many ready and how much, then so many wait for a passkey, signed, and so many of so many paid, with what stays behind.
// Everybody in the chat sees the same card, so it has counts and totals, and no supplier, no number and no account. One link, into Purser; nothing
// in it signs or pays, and it asks Teams for nothing but an ordinary link.
//
//   the place     comes from Teams itself: an owner whose account is tied puts Purser in the chat (./teamsDoor.ts "installationUpdate"). Only
//                 that owner is offered it, for a day, and it shows nothing yet.
//   the yes       is that owner's in Purser, after a fresh passkey: whoever is in the chat, or comes into it later, can read the card.
//   its end       an owner or the CFO takes it away with one press; Purser is taken out of the chat; or the tie of that owner ends.
//
//   https://learn.microsoft.com/en-us/microsoftteams/platform/bots/how-to/conversations/send-proactive-messages (22 December 2026)
import { z } from "zod";
import { plain } from "../../src/alertWords.js";
import { ConnectRefused } from "../../src/connect.js";
import { randomToken, sha256Hex } from "../../src/crypto.js";
import { logEvent } from "../../src/log.js";
import { paydayToday, type PaydayEngine } from "../../src/payday.js";
import type { Sql } from "../../src/store.js";
import { within } from "../../src/within.js";
import { BotRefused, type Bot, type Chat } from "./teamsBot.js";
import { card, message, run } from "./teamsNotices.js";
import type { Ties } from "./teamsTies.js";
import { INVOICE_ID, paymentsOf, together, type Payment } from "./teamsView.js";
import { capital, dayWords, localClock, say, word, type Lang } from "./teamsWords.js";

// `tied_at`: null while it is only offered. `bills`: the invoices the card of `day` is about, by their id in Purser. `activity`: that card.
export const ROOM_TABLES = [
  `CREATE TABLE IF NOT EXISTS teams_rooms (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, id TEXT NOT NULL, chat TEXT NOT NULL UNIQUE, service TEXT NOT NULL, added_at INTEGER NOT NULL, tied_at INTEGER, day TEXT, bills TEXT, activity TEXT,
    says_sha256 TEXT, name TEXT, trouble TEXT, not_before INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, id)) WITHOUT ROWID`,
];
/** An offer that nobody took up. */
export const OFFER_MS = 86_400_000;
/** How long a card is followed when something in it is still on its way. */
const FOLLOW_MS = 5 * 86_400_000, ENGINE_WAIT_MS = 20_000, MINUTE = 60_000;
export const RoomBody = z.object({ id: z.string().regex(/^[A-Za-z0-9_-]{8,80}$/) }).strict();

interface Row { tenant_id: string; user_id: string; id: string; chat: string; service: string; added_at: number; tied_at: number | null; day: string | null; bills: string | null; activity: string | null; says_sha256: string | null; trouble: "not_there" | "busy" | null; not_before: number; name: string | null }
export interface RoomView { /** The chat this owner put Purser in, and has not said yes to. `name`: as Teams calls it, "" where it does not say. */ offer: { id: string; name: string; added_at: string } | null; /** The chat that shows it. */ room: { id: string; name: string; by: string; since: string; day: string | null; trouble: string | null } | null }

export interface RoomFacts { /** The invoices of that day's card. */ bills: readonly Payment[]; /** Of everything that is open: stopped, maybe paid already, and sent back by the own bank. */ stopped: number; unsure: number; back?: number; /** Not everything that is open could be counted. */ cut?: boolean }
/** The card, and what it says without its time: the same again is not sent. */
export function roomMessage(f: RoomFacts, o: { day: string; now: Date; lang: Lang; origin: string }): { activity: object; says: string; done: boolean } {
  const { lang: l } = o, of = (...s: Payment["state"][]) => f.bills.filter((p) => s.includes(p.state)).length, n = f.bills.length, ready = of("ready"), waits = of("waits"), signed = of("signed"), paid = of("paid"), left = n - ready - waits - signed - paid;
  const head = !n ? word(l, "d_none") : ready + waits + signed === 0 ? word(l, "d_paid", { n: paid, of: n }) : waits ? word(l, waits === 1 ? "a_w1" : "a_w", { n: waits }) : ready ? word(l, ready === 1 ? "a_r1" : "a_r", { n: ready }) : word(l, "d_signed", { n: paid, of: n });
  const behind = f.cut ? "" : [f.stopped ? word(l, f.stopped === 1 ? "sum_stop1" : "sum_stop", { n: f.stopped }) : "", f.unsure ? word(l, f.unsure === 1 ? "a_maybe1" : "a_maybe", { n: f.unsure }) : "", f.back ? word(l, f.back === 1 ? "a_back1" : "a_back", { n: f.back }) : ""].filter(Boolean).join(", ");
  const sum = n ? together(f.bills, l) : null, title = word(l, "d_h", { day: dayWords(o.day, o.day, l) }), steps = ([["d_s1", ready + waits], ["d_s2", signed], ["d_s3", paid]] as const).map(([k, x]) => [word(l, k), x] as const);
  const done = ready + waits + signed === 0, says = JSON.stringify([title, sum, head, steps, behind, left, !!f.cut]), all = done && n > 0 && paid === n;
  const column = ([label, x]: readonly [string, number], i: number) => ({ type: "Column", width: "stretch", items: [run(String(x), { size: "Large", weight: "Bolder", ...(i === 2 && x ? { color: "Good" } : {}) }), { type: "TextBlock", text: label, wrap: true, isSubtle: true, spacing: "None" }] });
  return { says, done, activity: message(`${title}.`, card(l, [
    run(title, { weight: "Bolder" }), ...(sum ? [run(sum, { size: "ExtraLarge", weight: "Bolder" }, { spacing: "Small" })] : []), run(`${capital(head)}.`, { size: "Large", weight: "Bolder", ...(all ? { color: "Good" } : {}) }, { spacing: sum ? "None" : "Small" }),
    ...(n ? [{ type: "ColumnSet", spacing: "Medium", separator: true, columns: steps.map(column) }] : []), ...(behind ? [run(`${word(l, "d_behind")}: ${behind}.`, {}, { spacing: "Medium" })] : f.cut ? [run(`${word(l, "d_behind")}: ${word(l, "cut")}`, {}, { spacing: "Medium" })] : []),
    { type: "TextBlock", text: `${word(l, "test")}. ${word(l, "d_at", { t: localClock(o.now) })}${ready + waits ? ` ${word(l, "foot")}` : ""}`, isSubtle: true, wrap: true, spacing: "Large" },
  ], word(l, "d_go"), `${o.origin}/#/payday`, ready + waits > 0 || !n)) };
}
/** To the owner who put Purser in a chat, and to nobody else there. */
export const offerMessage = (l: Lang, origin: string): object => message(`${word(l, "d_offer")}.`, card(l, [run(`${word(l, "d_offer")}.`, { size: "Large", weight: "Bolder" }), run(word(l, "d_offer_say"), {}, { spacing: "Small" })], word(l, "d_offer_go"), `${origin}/#/connections`));

export class Rooms {
  private halted = false;
  constructor(private readonly d: { sql: Sql; bot: Bot; ties: Ties; origin: string; now: () => Date; engine: ((tenantId: string) => PaydayEngine) | null }) {}
  halt(): void { this.halted = true; }

  async view(tenantId: string, user: string): Promise<RoomView> {
    const rows = await this.d.sql.all<Row & { display_name: string }>("SELECT r.*, u.display_name FROM teams_rooms r JOIN users u ON u.tenant_id = r.tenant_id AND u.id = r.user_id WHERE r.tenant_id = ? ORDER BY r.added_at DESC", [tenantId]);
    const room = rows.find((r) => r.tied_at !== null), offer = room ? null : rows.find((r) => r.tied_at === null && r.user_id === user && r.added_at > this.d.now().getTime() - OFFER_MS);
    return { offer: offer ? { id: offer.id, name: offer.name ?? "", added_at: new Date(offer.added_at).toISOString() } : null, room: room ? { id: room.id, name: room.name ?? "", by: room.display_name, since: new Date(room.tied_at!).toISOString(), day: room.activity ? room.day : null, trouble: room.trouble } : null };
  }
  /** An owner put Purser in this chat. A chat that somebody said yes to stays as it is, whoever adds Purser anew. True: it is this owner's to say yes to. */
  async offer(tenantId: string, user: string, chat: Chat, name: string): Promise<boolean> {
    await this.d.sql.run("INSERT INTO teams_rooms (tenant_id, user_id, id, chat, service, added_at, name) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (chat) DO UPDATE SET tenant_id = excluded.tenant_id, user_id = excluded.user_id, id = excluded.id, service = excluded.service, added_at = excluded.added_at, name = excluded.name WHERE teams_rooms.tied_at IS NULL", [tenantId, user, randomToken(12), chat.id, chat.service, this.d.now().getTime(), plain(name, 60)]);
    return !!(await this.d.sql.first("SELECT 1 FROM teams_rooms WHERE chat = ? AND tenant_id = ? AND user_id = ? AND tied_at IS NULL", [chat.id, tenantId, user]));
  }
  /** Purser was taken out of the chat: the company that showed it there, if one did. */
  async gone(chat: string): Promise<string | null> {
    const r = await this.d.sql.first<Row>("SELECT * FROM teams_rooms WHERE chat = ?", [chat]);
    await this.d.sql.run("DELETE FROM teams_rooms WHERE chat = ?", [chat]);
    return r?.tied_at ? r.tenant_id : null;
  }
  async tie(tenantId: string, user: string, id: string): Promise<void> {
    const now = this.d.now().getTime();
    if (await this.d.sql.first("SELECT 1 FROM teams_rooms WHERE tenant_id = ? AND tied_at IS NOT NULL", [tenantId])) throw new ConnectRefused(409, say("room_other"));
    if ((await this.d.sql.run("UPDATE teams_rooms SET tied_at = ? WHERE tenant_id = ? AND user_id = ? AND id = ? AND tied_at IS NULL AND added_at > ? AND NOT EXISTS (SELECT 1 FROM teams_rooms x WHERE x.tenant_id = ? AND x.tied_at IS NOT NULL)", [now, tenantId, user, id, now - OFFER_MS, tenantId])).changes !== 1) throw new ConnectRefused(404, say("no_room"));
  }
  /** False: there is none of that name. The card that is there goes too, where Teams lets it. */
  async end(tenantId: string, id: string): Promise<boolean> {
    const r = await this.d.sql.first<Row>("SELECT * FROM teams_rooms WHERE tenant_id = ? AND id = ?", [tenantId, id]);
    if (!r || (await this.d.sql.run("DELETE FROM teams_rooms WHERE tenant_id = ? AND id = ?", [tenantId, id])).changes !== 1) return false;
    await this.away(r);
    return true;
  }
  /** The card that stands in a chat goes, where Teams lets it. */
  private async away(r: Pick<Row, "chat" | "service" | "activity">): Promise<void> { if (r.activity) try { await this.d.bot.remove({ id: r.chat, service: r.service }, r.activity); } catch (e) { if (!(e instanceof BotRefused)) throw e; } }
  /** What this person said yes to, before their tie changes; and afterwards: of each that went with the tie, its card goes too. */
  of(tenantId: string, user: string): Promise<Row[]> { return this.d.sql.all<Row>("SELECT * FROM teams_rooms WHERE tenant_id = ? AND user_id = ? AND tied_at IS NOT NULL", [tenantId, user]); }
  async left(rows: readonly Row[]): Promise<void> { for (const r of rows) if (!(await this.d.sql.first("SELECT 1 FROM teams_rooms WHERE tenant_id = ? AND id = ?", [r.tenant_id, r.id]))) await this.away(r); }

  async round(): Promise<void> {
    const { sql } = this.d, now = this.d.now().getTime();
    // A tie that ended by itself: its card goes before the row that knows which one it was.
    for (const r of await sql.all<Row>("SELECT * FROM teams_rooms WHERE activity IS NOT NULL AND NOT EXISTS (SELECT 1 FROM teams_ties t WHERE t.tenant_id = teams_rooms.tenant_id AND t.user_id = teams_rooms.user_id)")) await this.away(r);
    await sql.run("DELETE FROM teams_rooms WHERE (tied_at IS NULL AND added_at <= ?) OR NOT EXISTS (SELECT 1 FROM teams_ties t WHERE t.tenant_id = teams_rooms.tenant_id AND t.user_id = teams_rooms.user_id)", [now - OFFER_MS]);
    for (const r of await sql.all<Row>("SELECT * FROM teams_rooms WHERE tied_at IS NOT NULL AND not_before <= ? ORDER BY tenant_id", [now])) if (!this.halted) await this.run(r).catch(async (e: unknown) => {
      const b = e instanceof BotRefused ? e : null, trouble = b?.kind === "not_there" || b?.kind === "gone" ? "not_there" : "busy";
      logEvent(b ? "warn" : "error", "teams_room_failed", { tenant: r.tenant_id, trouble, status: b?.status ?? null, ...(b ? {} : { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }) }, this.d.now());
      await sql.run("UPDATE teams_rooms SET trouble = ?, not_before = ? WHERE tenant_id = ? AND id = ?", [trouble, now + Math.max(b?.waitMs ?? 0, (trouble === "busy" ? 2 : 30) * MINUTE), r.tenant_id, r.id]);
    });
  }

  private async run(r: Row): Promise<void> {
    const { sql, bot, ties, origin } = this.d, now = this.d.now(), t = r.tenant_id, tie = await ties.ofUser(t, r.user_id);
    // Whoever said yes is an owner no more, or not tied: as with a tie that ended, the last card goes, and nothing is told there until an owner says yes again.
    if (!tie || tie.role !== "owner") { await this.away(r); await sql.run("DELETE FROM teams_rooms WHERE tenant_id = ? AND id = ?", [t, r.id]); return; }
    const chat: Chat = { id: r.chat, service: r.service }, set = (sqlSet: string, v: (string | number | null)[]) => sql.run(`UPDATE teams_rooms SET ${sqlSet} WHERE tenant_id = ? AND id = ? AND tied_at IS NOT NULL`, [...v, t, r.id]), clear = () => set("trouble = NULL, not_before = 0", []);
    const facts = async (ids: readonly string[]): Promise<RoomFacts> => { const { items, cut } = await paymentsOf(sql, { tenantId: t, role: "owner" }, now, ids), by = new Map(items.map((p) => [p.id, p])); return { bills: ids.flatMap((i) => by.get(i) ?? []), stopped: items.filter((p) => p.state === "stopped").length, unsure: items.filter((p) => p.state === "unsure").length, back: items.filter((p) => p.state === "sent_back").length, cut }; };
    const lang = (await sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [t]))?.language === "nl" ? "nl" : "en", o = { now, lang, origin } as const;
    const engine = this.d.engine?.(t), today = engine ? await within(ENGINE_WAIT_MS, () => paydayToday(sql, t, engine, now, r.day)) : null;
    if (today) {
      const ids = today.ready.filter((i) => INVOICE_ID.test(i)), f = await facts(ids), m = roomMessage(f, { ...o, day: today.day });
      // Nothing to pay and nothing that stays behind: the day is taken, and the chat is left alone.
      const quiet = !ids.length && !f.stopped && !f.unsure && !f.back, sha = await sha256Hex(m.says);
      // Noted before it goes: a payment day without its card is better than the same card twice.
      if ((await set("day = ?, bills = ?, activity = NULL, says_sha256 = ?", [today.day, JSON.stringify(ids), sha])).changes !== 1) return;
      if (!quiet) {
        let id: string;
        // Only what Teams surely refused gives the day back. After anything else the card may stand there.
        try { id = await bot.post(chat, m.activity); } catch (e) { if (e instanceof BotRefused && !e.unsure) await set("day = ?, bills = ?, activity = ?, says_sha256 = ?", [r.day, r.bills, r.activity, r.says_sha256]); throw e; }
        // It stands there now. Where nobody can note which one it is (the chat was let go in between, or the note failed), it goes again: no card is left that nobody can take away.
        let noted = false;
        try { noted = (await set("activity = ?", [id])).changes === 1; } finally { if (!noted) await this.away({ ...r, activity: id }); }
        if (!noted) return;
      }
      await clear();
      return;
    }
    if (!r.activity || !r.day || !r.bills || now.getTime() - Date.parse(`${r.day}T00:00:00Z`) > FOLLOW_MS) return;
    const f = await facts(z.array(z.string().regex(INVOICE_ID)).parse(JSON.parse(r.bills))), m = roomMessage(f, { ...o, day: r.day }), sha = await sha256Hex(m.says);
    if (sha === r.says_sha256) { if (r.trouble) await clear(); return; }
    // Still there after all that was read: taken away in between, it is not written to again.
    if (!(await sql.first("SELECT 1 FROM teams_rooms WHERE tenant_id = ? AND id = ? AND tied_at IS NOT NULL", [t, r.id]))) return;
    try { await bot.change(chat, r.activity, m.activity); } catch (e) {
      // Somebody took the card away. It is not put back: the next payment day has its own.
      if (!(e instanceof BotRefused && e.kind === "gone")) throw e;
      await set("activity = NULL", []);
      return;
    }
    await set("says_sha256 = ?, trouble = NULL, not_before = 0", [sha]);
  }
}
