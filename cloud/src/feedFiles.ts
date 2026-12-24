// The two files a company's read-only links answer (24 Dec 2026; ./feeds.ts, docs/integrations/feeds.md), as text:
// the invoice list as CSV (RFC 4180) and the calendar of what is due (iCalendar, RFC 5545). No account number, no
// document and no review note goes in, and what a supplier wrote (its name, its invoice number) is data: a cell cannot
// start a formula, and no line break, control character or "BEGIN:VEVENT" in a name can start a line of its own.
import { createHash } from "node:crypto";

export interface FeedInvoice { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; updated_at: string; version: number; doc_kind: string | null }

export const SHEET_MAX = 10_000;
export const CALENDAR_MAX = 500;
/** The calendar's window: what was due up to a year ago and is still open, and what is due within 400 days. */
export const CALENDAR_BACK_DAYS = 365, CALENDAR_AHEAD_DAYS = 400;
/** A paid or rejected invoice stays in the calendar this long, as cancelled, so a calendar that keeps old events drops it. */
export const CALENDAR_DONE_DAYS = 30;
export const DONE = ["paid", "rejected"] as const;

/** One line of plain text: control characters (line breaks too) and the marks that turn text around become a space. */
const line = (s: string, max = 200): string => [...s.replace(/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]+/gu, " ").replace(/ {2,}/g, " ").trim()].slice(0, max).join("");

/**
 * A CSV cell, by the rule of the accounting exports (./connections.ts): a cell that would start a spreadsheet formula
 * is prefixed with ' (OWASP CSV injection) unless it is a plain number; quoted when it holds a comma, quote or line break.
 */
export function csvCell(v: string | number): string {
  let s = String(v);
  if (/^[=+\-@\t\r\uff1d\uff0b\uff0d\uff20]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const HEADER = ["invoice_number", "supplier", "amount", "currency", "due_day", "status"];
export function invoicesCsv(rows: readonly FeedInvoice[], more: boolean): string {
  const lines: (string | number)[][] = [HEADER, ...rows.map((r) => [line(r.invoice_no), line(r.vendor), amountOf(r.total) ?? "", line(r.currency, 3), realDay(r.due_date) ? r.due_date : "", r.status])];
  if (more) lines.push(["", `Only the ${SHEET_MAX} invoices due last are listed; the rest are in Purser`, "", "", "", ""]);
  return lines.map((l) => l.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const amountOf = (total: string): string | null => (/^-?\d{1,15}(\.\d{1,2})?$/.test(total) ? total : null);

/** Whether the text is a day that exists. */
export function realDay(d: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}
export const dayFrom = (now: Date, days: number): string => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/** "EUR 1,234.50", or "EUR 1.234,50" in Dutch. */
export function moneyWords(currency: string, total: string, lang: "en" | "nl"): string {
  const [whole = "0", part = ""] = total.split(".");
  const [thousand, decimal] = lang === "nl" ? [".", ","] : [",", "."];
  return `${line(currency, 3)} ${whole.replace(/\B(?=(\d{3})+(?!\d))/g, thousand)}${decimal}${part.padEnd(2, "0")}`;
}

/** Text of a property (RFC 5545 3.3.11): backslash, semicolon and comma escaped; line breaks were taken out before. */
const text = (s: string): string => s.replace(/[\\;,]/g, (c) => `\\${c}`);

/** A content line folded at 75 octets (RFC 5545 3.1), never inside a character. */
export function fold(l: string): string {
  const out: string[] = [];
  let cur = "", octets = 0;
  for (const ch of l) {
    const n = Buffer.byteLength(ch, "utf8");
    if (octets + n > 75) { out.push(cur); cur = " "; octets = 1; }
    cur += ch; octets += n;
  }
  return [...out, cur].join("\r\n");
}

const stamp = (iso: string, fallback: Date): string => { const t = new Date(iso); return (Number.isNaN(t.getTime()) ? fallback : t).toISOString().replace(/[-:]|\.\d{3}/g, ""); };
const WORDS = {
  en: { due: (m: string) => `${m} to pay`, note: "Purser only shows this here. Nothing in a calendar approves or pays.", more: (n: number) => `${n} more invoices are due; see Purser`, name: "Purser: what is due" },
  nl: { due: (m: string) => `${m} te betalen`, note: "Purser laat dit hier alleen zien. Niets in een agenda keurt goed of betaalt.", more: (n: number) => `Nog ${n} facturen te betalen; zie Purser`, name: "Purser: wat er te betalen is" },
} as const;

export interface CalendarOptions { tenantId: string; origin: string; lang: "en" | "nl"; withNames: boolean; testMoney: boolean; now: Date; /** Open invoices left out by the cap. */ more: number }

/**
 * The calendar: one all-day event per invoice on its due day. The UID stays the invoice's own and names no company; a
 * changed invoice (another day or amount) has a higher SEQUENCE; one that is paid or rejected is CANCELLED; one the
 * checks still hold is TENTATIVE.
 */
export function dueCalendar(rows: readonly FeedInvoice[], o: CalendarOptions): string {
  const w = WORDS[o.lang], mark = o.testMoney ? "[TEST MONEY] " : "";
  const out = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Purser//Due invoices 1.0//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", `X-WR-CALNAME:${text(w.name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  const event = (uid: string, day: string, summary: string, url: string, at: string, sequence: number, status: string) => out.push("BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:${stamp(at, o.now)}`, `DTSTART;VALUE=DATE:${day.replace(/-/g, "")}`,
    `DTEND;VALUE=DATE:${dayFrom(new Date(`${day}T00:00:00Z`), 1).replace(/-/g, "")}`, `SUMMARY:${text(summary)}`, `DESCRIPTION:${text(w.note)}`, `URL:${url}`, `SEQUENCE:${sequence}`, `STATUS:${status}`, "TRANSP:TRANSPARENT", "CLASS:PRIVATE", "END:VEVENT");
  const uidOf = (id: string) => `${createHash("sha256").update(`purser/feed-uid/v1|${o.tenantId}|${id}`).digest("hex").slice(0, 32)}@purser`;
  let events = 0;
  for (const r of rows) {
    const amount = amountOf(r.total);
    if (!realDay(r.due_date) || amount === null) continue;
    const who = o.withNames ? line(r.vendor, 120) : "";
    const status = (DONE as readonly string[]).includes(r.status) ? "CANCELLED" : ["ready", "waiting_cfo"].includes(r.status) ? "CONFIRMED" : "TENTATIVE";
    event(uidOf(r.id), r.due_date, `${mark}${w.due(moneyWords(r.currency, amount, o.lang))}${who ? `: ${who}` : ""}`, `${o.origin}/#/invoices/${encodeURIComponent(r.id)}`, r.updated_at, Math.max(0, Math.floor(r.version) - 1), status);
    events++;
  }
  if (o.more > 0) { event(uidOf("|more|"), dayFrom(o.now, 0), `${mark}${w.more(o.more)}`, `${o.origin}/#/invoices`, `${dayFrom(o.now, 0)}T00:00:00Z`, Math.floor(o.now.getTime() / 86_400_000), "CONFIRMED"); events++; }
  // A calendar holds at least one component (RFC 5545 3.6): with nothing due, a time zone and no event.
  if (!events) out.push("BEGIN:VTIMEZONE", "TZID:Etc/UTC", "BEGIN:STANDARD", "DTSTART:19700101T000000", "TZOFFSETFROM:+0000", "TZOFFSETTO:+0000", "END:STANDARD", "END:VTIMEZONE");
  out.push("END:VCALENDAR");
  return out.map(fold).join("\r\n") + "\r\n";
}
