// "Read me what waits today" (./speech.ts), for a CFO who is walking or cannot see well: written by code from the company's own
// records, with no model, the same rule as Ask Purser's own answer (../../src/ask/own.ts). Each line belongs to one invoice, so the
// page shows the one that is being read. A supplier's name is text and nothing more; no account number is in it.
import { waitsNow, type Waiting } from "../../src/ask/own.js";
import type { TenantDb } from "../../src/tenant.js";
import type { SpeechLang } from "./speechAzure.js";

export interface TodayItem extends Waiting { state: "sign" | "held" }
export interface TodayLine { text: string; item?: TodayItem }
export interface TodayRead { lines: TodayLine[]; sign: number; held: number }

const EACH = { sign: 5, held: 3 };
const day = (iso: string, l: SpeechLang): string => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString(l === "nl" ? "nl-NL" : "en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
export const money = (cur: string, cents: number, l: SpeechLang): string => `${cur === "EUR" ? "€" : `${cur} `}${(cents / 100).toLocaleString(l === "nl" ? "nl-NL" : "en-GB", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
const NUMBER = { en: ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"], nl: ["Geen", "Eén", "Twee", "Drie", "Vier", "Vijf", "Zes", "Zeven", "Acht", "Negen", "Tien"] } as const;
const count = (n: number, l: SpeechLang): string => NUMBER[l][n] ?? String(n);

/** `today`: YYYY-MM-DD, for what is late. */
export async function readToday(db: TenantDb, l: SpeechLang, today: string): Promise<TodayRead> {
  const { sign, held } = await waitsNow(db, l), nl = l === "nl", lines: TodayLine[] = [];
  // The one that is due first comes first.
  sign.sort((a, b) => (a.due ?? "9").localeCompare(b.due ?? "9"));
  const sum = new Map<string, number>();
  for (const w of sign) sum.set(w.currency, (sum.get(w.currency) ?? 0) + w.cents);
  const total = [...sum].map(([c, v]) => money(c, v, l)).join(nl ? " en " : " and ");
  lines.push({ text: !sign.length ? (nl ? "Er wacht niets op je handtekening." : "Nothing waits for your signature.")
    : nl ? `${count(sign.length, l)} ${sign.length === 1 ? "factuur wacht" : "facturen wachten"} op je handtekening${sign.length > 1 ? `, samen ${total}` : ""}.`
      : `${count(sign.length, l)} ${sign.length === 1 ? "invoice waits" : "invoices wait"} for your signature${sign.length > 1 ? `, ${total} together` : ""}.` });
  for (const w of sign.slice(0, EACH.sign)) {
    const late = !!w.due && w.due.slice(0, 10) < today;
    lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}${w.due ? (nl ? `, ${late ? "had betaald moeten zijn op" : "te betalen voor"} ${day(w.due, l)}` : `, ${late ? "was due on" : "due on"} ${day(w.due, l)}`) : ""}.`, item: { ...w, state: "sign" } });
  }
  if (sign.length > EACH.sign) lines.push({ text: nl ? `En nog ${sign.length - EACH.sign}.` : `And ${sign.length - EACH.sign} more.` });
  if (held.length) {
    lines.push({ text: nl ? `${count(held.length, l)} ${held.length === 1 ? "factuur wordt" : "facturen worden"} vastgehouden. Daar wordt niets van betaald.` : `${count(held.length, l)} ${held.length === 1 ? "invoice is" : "invoices are"} held. Nothing of that is paid.` });
    for (const w of held.slice(0, EACH.held)) lines.push({ text: `${w.vendor}, ${money(w.currency, w.cents, l)}. ${w.why ?? ""}`.replace(/\s*\.?\s*$/, "."), item: { ...w, state: "held" } });
    if (held.length > EACH.held) lines.push({ text: nl ? `En nog ${held.length - EACH.held}.` : `And ${held.length - EACH.held} more.` });
  }
  if (sign.length) lines.push({ text: nl ? "Tekenen doe je zelf, in Purser. Met je stem kan dat niet." : "You sign yourself, in Purser. Your voice can't." });
  return { lines, sign: sign.length, held: held.length };
}
