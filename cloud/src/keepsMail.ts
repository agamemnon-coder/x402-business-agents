// The mails a pilot company gets, as a person reads them on a phone (24 Dec 2026): six, each one screen, one button that
// opens Purser, and the same words as plain text. This file only writes them; when a mail goes out, and to whom, stays
// with the senders (./alerts.ts, ./monthlyDigest.ts, ./pilotEnd.ts).
//
//   welcome   the pilot is ready                     no sender yet
//   waits     a payment waits for a signature        ./alerts.ts emailNotifier
//   stopped   Purser stopped an invoice              no sender yet
//   monthly   last month in a few figures            ./monthlyDigest.ts
//   ending    the pilot ends in a few days           ./pilotEnd.ts may use it (the words there stay the rule)
//   ended     it ended; what is deleted, and when    the same
//
// Held by test/keeps-mail.test.ts: no amount, supplier, invoice number or account in the subject or in what an inbox shows
// before the mail is opened (PREVIEW letters); the only link is Purser's own page, behind the sign-in, and it approves
// nothing; no picture, script or address of anybody else; a supplier's words are cleaned (./alertWords.ts) and escaped.
import { dlpText } from "../../src/lib/dlp.js";
import { hideAccounts } from "../../src/lib/personalData.js";
import { noLinks, plain } from "./alertWords.js";

type Lang = "en" | "nl";
/** What an inbox may show of a mail that is not opened, at most, in letters. */
export const PREVIEW = 140;

export type KeepMailInput = { /** The portal's own address (or a page in it). None: the mail has no button. */ open: string | null; /** Whose Purser it is about, said at the foot. */ company?: string } & (
  | { kind: "welcome"; ends: string; invoices: number }
  | { kind: "waits"; test_money: boolean; amount: string; currency: string; payee: string; invoice: string; /** The supplier's own number, when it is known. */ invoice_no?: string; due: string; why: string }
  | { kind: "stopped"; test_money: boolean; /** It asks for money on another account than the one on file. */ account_changed: boolean; amount: string; currency: string; payee: string; invoice: string; why: string }
  | { kind: "monthly"; month: string; paid: number; signed: number; /** Paid, and nobody on record who decided. */ unsigned?: number; /** Held in the month, and nobody decided on it yet. */ held: number; /** Paid by the own bank in an earlier month, and read from its statement in this one: not in `bank`. */ bank_late?: { n: number; total: Record<string, string> }; /** Released, and turned down, by a person in the month. */ released?: number; turned_down?: number; /** Held when the report was made, since whenever. */ still?: number; /** Paid by the company's own bank. */ bank?: { n: number; total: Record<string, string> }; /** In a file for that bank, not known to be paid. */ sent?: number; /** Decided, on its way. */ way?: number; /** Sent, and no answer when the report was made: it may have been paid. */ unsure?: { n: number; total: Record<string, string> }; /** Sent, and then failed or came back. */ failed?: { n: number; total: Record<string, string> }; /** Nothing found, but it names a real account. */ checked?: number; /** Whose payment has an amount that does not read: in no sum. */ unread?: string[]; /** There is more than the report read. */ cut?: boolean; /** Practice invoices, in no other figure. */ practice?: { paid: number; held: number; failed: number; unsure?: number; waiting: number }; /** Changes to limits and suppliers; exports of data, null when that is not known. */ changes: number; exports: number | null; paid_total: Record<string, string>; /** What waits for a signature when the mail is made: how many, the sums (none when there are too many to add) and the suppliers, the largest first (of two currencies: the longest waiting first). */ waiting?: { n: number; day: string; total: Record<string, string>; names: string[] }; test_money: boolean }
  | { kind: "ending"; ends: string }
  | { kind: "ended"; ends: string; closes: string; receipt: string }
);
export interface KeepMail { subject: string; text: string; html: string }
interface Letter { subject: string; title: string; /** The first words: also all that an inbox shows. */ first: string; facts?: [string, string][]; /** The left column, in points: wider when the names are long and the values short. */ names?: number; then?: string[]; foot: string; /** Something is wrong: the bar over the title is red. */ alarm?: boolean }

const MONTHS = { en: "January February March April May June July August September October November December", nl: "januari februari maart april mei juni juli augustus september oktober november december" };
const dayOf = (iso: string, lang: Lang): string => { const m = /^(\d{4})-(\d{2})(?:-(\d{2}))?/.exec(iso), name = m && MONTHS[lang].split(" ")[Number(m[2]) - 1]; return m && name ? `${m[3] ? `${Number(m[3])} ` : ""}${name} ${m[1]}` : ""; };
const SIGN: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };
/** "1850.00" as people write it; anything that is not a plain amount stays as it came. */
function money(amount: string, currency: string, lang: Lang): string {
  const m = /^(\d{1,13})\.(\d{2})$/.exec(amount), cur = /^[A-Z]{3}$/.test(currency) ? currency : "";
  if (!m) return plain(`${cur} ${amount}`, 40);
  const figure = `${m[1]!.replace(/\B(?=(\d{3})+(?!\d))/g, lang === "nl" ? "." : ",")}${lang === "nl" ? "," : "."}${m[2]}`, sign = SIGN[cur];
  return sign ? `${sign}${lang === "nl" ? " " : ""}${figure}` : `${cur} ${figure}`;
}

/** Purser's own standing sentences in the reader's language; a reason from the records stays in the words it was kept in. */
const WHY: { from: string; en: string; nl: string }[] = [{ from: "Purser holds this payment until the CFO approves it with Face ID.", en: "Purser may not pay this one alone.", nl: "Purser mag deze niet zelf betalen." }, { from: "AI review (advice only): ", en: "AI review (advice only): ", nl: "AI-beoordeling (alleen advies): " }];
const whyOf = (why: string, lang: Lang): string => plain(WHY.reduce((t, w) => (t.startsWith(w.from) ? w[lang] + t.slice(w.from.length) : t), why), 200);

/** Whose payments wait: three names at most, never an account number that a name may carry. */
function waitsFor(w: { n: number; day: string; names: string[] } | undefined, lang: Lang): string[] {
  if (!w?.n) return [];
  const list = namesOf(w.names, lang), on = dayOf(w.day, lang);
  return list ? [lang === "en" ? `Still waiting on ${on}: ${list}.` : `Wacht op ${on} nog: ${list}.`] : [];
}
/** Three suppliers at most, never an account number that a name may carry; "" when no name is left. */
function namesOf(names: readonly string[], lang: Lang): string {
  const all = [...new Set(names.map((x) => plain(hideAccounts(x, () => "", [/\b[A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]){8,30}\b|\d(?:[ .-]?\d){6,}/gi]).replace(/ {2,}/g, " "), 60)).filter((x) => /\p{L}/u.test(x)))], some = all.slice(0, 3);
  return all.length > 3 ? `${some.join(", ")} ${lang === "en" ? "and others" : "en andere"}` : some.length > 1 ? `${some.slice(0, -1).join(", ")} ${lang === "en" ? "and" : "en"} ${some.at(-1)}` : some[0] ?? "";
}

/** The company's own name, as it is: "Fietsen.nl B.V." is a name. Anything but letters, figures and a name's own signs is cleaned as an invoice's words are; a web address is one only before a legal form. */
const NAME_WITH_DOMAIN = /^(?:[\p{L}\p{N}&'’-]+ )?[\p{L}\p{N}-]+\.[a-z]{2,24}(?: [\p{L}\p{N}&'’-]+){0,2} (?:B\.?V|N\.?V|V\.?O\.?F|GmbH|AG|S\.?A|S\.?R\.?L|Ltd|LLC|Inc|PLC)\.?$/iu;
export const companyOf = (name: string): string => ((noLinks(name) === name || NAME_WITH_DOMAIN.test(name.trim())) && /^(?!www\.)[\p{L}\p{M}\p{N} .,&'’()+-]{1,80}$/iu.test(name) ? dlpText("alert", name.trim()) : plain(name));

function letterOf(m: KeepMailInput, lang: Lang): Letter {
  const en = lang === "en", none = en ? "Nothing in this mail can approve or pay." : "Niets in deze mail kan iets goedkeuren of betalen.";
  const test = en ? "Test money: no real euro moves." : "Testgeld: er beweegt geen echte euro.";
  switch (m.kind) {
    case "welcome": return en
      ? { subject: "Your Purser pilot is ready", title: "Your pilot is ready", first: "You can send Purser your own invoices now. It reads and checks each one, and tells you what it would do with it.",
          then: [`Start with one invoice you know well, and see whether Purser reads it right. The pilot runs until ${dayOf(m.ends, lang)}, for at most ${m.invoices} of your invoices. Every payment in it is test money.`], foot: none }
      : { subject: "Je Purser-pilot staat klaar", title: "Je pilot staat klaar", first: "Je kunt Purser nu je eigen facturen sturen. Het leest en controleert ze stuk voor stuk en zegt wat het ermee zou doen.",
          then: [`Begin met één factuur die je goed kent en kijk of Purser hem goed leest. De pilot loopt tot ${dayOf(m.ends, lang)}, voor hoogstens ${m.invoices} van je facturen. Elke betaling erin is testgeld.`], foot: none };
    case "waits": {
      const facts: [string, string][] = [[en ? "Amount" : "Bedrag", money(m.amount, m.currency, lang)], [en ? "To" : "Aan", plain(m.payee)], [en ? "Invoice" : "Factuur", plain(m.invoice_no || m.invoice, 60)],
        ...(m.due ? [[en ? "Due" : "Vervalt", dayOf(m.due, lang) || plain(m.due, 20)] as [string, string]] : []), [en ? "Why you" : "Waarom jij", whyOf(m.why, lang)]];
      return en
        ? { subject: `A payment waits for your signature${m.test_money ? " (test money)" : ""}`, title: "A payment waits for you", first: "Purser has checked a payment and asks you to decide. Sign in and look at it there. If it is right, you sign it with your passkey.", facts, foot: `${none}${m.test_money ? ` ${test}` : ""}` }
        : { subject: `Een betaling wacht op je handtekening${m.test_money ? " (testgeld)" : ""}`, title: "Een betaling wacht op jou", first: "Purser heeft een betaling gecontroleerd en vraagt jou om te beslissen. Log in en bekijk hem daar. Klopt hij, dan teken je met je passkey.", facts, foot: `${none}${m.test_money ? ` ${test}` : ""}` };
    }
    case "stopped": {
      const facts: [string, string][] = [[en ? "From" : "Van", plain(m.payee)], [en ? "Invoice" : "Factuur", plain(m.invoice, 60)], [en ? "Amount" : "Bedrag", money(m.amount, m.currency, lang)], [en ? "Why" : "Waarom", plain(m.why, 200)]];
      return en
        ? { subject: "Purser stopped an invoice", title: "An invoice was stopped", alarm: true, first: "Something on it was not right, so it has not been paid and it will not be until somebody has looked. You do not have to hurry.", facts,
            then: m.account_changed ? ["Call the supplier about the new account, on a number you already had and not one from the invoice."] : [], foot: `${none}${m.test_money ? ` ${test}` : ""}` }
        : { subject: "Purser heeft een factuur gestopt", title: "Er is een factuur gestopt", alarm: true, first: "Er klopte iets niet aan, dus hij is niet betaald. Dat gebeurt ook niet voordat iemand heeft gekeken. Er is geen haast bij.", facts,
            then: m.account_changed ? ["Bel de leverancier over de nieuwe rekening, op een nummer dat je al had en niet op een nummer van de factuur."] : [], foot: `${none}${m.test_money ? ` ${test}` : ""}` };
    }
    case "monthly": {
      const sums = (n: number, total: Record<string, string>) => [String(n), ...Object.entries(total).map(([c, v]) => money(v, c, lang))].join(" · "), p = m.practice;
      const other = p ? ([[p.paid, en ? "paid" : "betaald"], [p.failed, en ? "failed or back" : "mislukt of terug"], [p.unsure ?? 0, en ? "may be paid already" : "misschien al betaald"], [p.held, en ? "held" : "tegengehouden"], [p.waiting, en ? "waiting" : "wacht"]] as const).filter(([n]) => n > 0).map(([n, x]) => `${n} ${x}`).join(", ") : "";
      const facts: [string, string][] = [...Object.entries(m.paid_total).map(([c, v]): [string, string] => [en ? "Paid in all" : "Samen betaald", money(v, c, lang)]), ...(m.unread?.length ? [[en ? "Not in that sum" : "Niet in die som", `${m.unread.length} · ${en ? "amount does not read" : "bedrag niet leesbaar"} · ${namesOf(m.unread, lang)}`] as [string, string]] : []),
        [en ? "Paid" : "Betaald", String(m.paid)], [en ? "Of those, signed" : "Daarvan getekend", String(m.signed)], ...(m.unsigned ? [[en ? "Decision not on record" : "Besluit niet vastgelegd", String(m.unsigned)] as [string, string]] : []),
        ...(m.failed?.n ? [[en ? "Failed or came back" : "Mislukt of teruggekomen", sums(m.failed.n, m.failed.total)] as [string, string]] : []), ...(m.unsure?.n ? [[en ? "May be paid already: look at the bank" : "Misschien al betaald: kijk bij de bank", sums(m.unsure.n, m.unsure.total)] as [string, string]] : []), ...(m.bank?.n ? [[en ? "Paid by your own bank" : "Betaald door je eigen bank", sums(m.bank.n, m.bank.total)] as [string, string]] : []), ...(m.bank_late?.n ? [[en ? "Read from your bank later, for an earlier month" : "Later van je bank gelezen, over een eerdere maand", sums(m.bank_late.n, m.bank_late.total)] as [string, string]] : []), ...(m.sent ? [[en ? "In a file for your bank, not confirmed" : "In een bestand voor je bank, niet bevestigd", String(m.sent)] as [string, string]] : []), ...(m.way ? [[en ? "Decided, on its way" : "Besloten, onderweg", String(m.way)] as [string, string]] : []),
        [en ? "Held that month, still open" : "Die maand tegengehouden, nog open", String(m.held)], ...(m.released ? [[en ? "Held, released by a person" : "Tegengehouden, vrijgegeven door een persoon", String(m.released)] as [string, string]] : []), ...(m.turned_down ? [[en ? "Turned down by a person" : "Afgewezen door een persoon", String(m.turned_down)] as [string, string]] : []), ...(m.still !== undefined ? [[en ? "Still held now" : "Nu nog tegengehouden", String(m.still)] as [string, string]] : []), ...(m.checked ? [[en ? "Checked, not paid in a pilot" : "Gecontroleerd, niet betaald in een pilot", String(m.checked)] as [string, string]] : []),
        ...(m.waiting?.n ? [[en ? "Waiting to be signed" : "Wacht op handtekening", sums(m.waiting.n, m.waiting.total)] as [string, string]] : []),
        [en ? "Limits and suppliers changed" : "Grens, leverancier gewijzigd", String(m.changes)], [en ? "Exports of data" : "Exports van gegevens", m.exports === null ? (en ? "not known" : "niet bekend") : String(m.exports)],
        ...(other ? [[en ? "Practice invoices" : "Oefenfacturen", other] as [string, string]] : []),
      ], month = dayOf(m.month, lang), then = [...waitsFor(m.waiting, lang), ...(m.cut ? [en ? "There is more than this report read: it took the newest first." : "Er is meer dan dit verslag las: het nam de nieuwste eerst."] : [])];
      return en
        ? { subject: `Purser in ${month}`, title: month, first: "What Purser paid last month, what a person signed and what it held. The full report has every line, with who decided.", facts, names: 206, then, foot: `The report is in Records, Monthly report. An owner can switch this mail off there.${m.test_money ? ` ${test}` : ""}` }
        : { subject: `Purser in ${month}`, title: month.charAt(0).toUpperCase() + month.slice(1), first: "Wat Purser vorige maand betaalde, wat iemand tekende en wat het tegenhield. In het verslag staat elke regel en wie besliste.", facts, names: 206, then, foot: `Het verslag staat bij Verantwoording, Maandverslag. Een eigenaar kan deze mail daar uitzetten.${m.test_money ? ` ${test}` : ""}` };
    }
    case "ending": return en
      ? { subject: `Your Purser pilot ends on ${dayOf(m.ends, lang)}`, title: "Your pilot ends soon", first: `It runs until ${dayOf(m.ends, lang)}, and until then nothing changes. If you want to go on, ask for more time: open Help, then Report a problem.`,
          then: ["Before it ends, download two things: the report of your month, for whoever decides, and your export, under Settings, Your data."], foot: none }
      : { subject: `Je Purser-pilot eindigt op ${dayOf(m.ends, lang)}`, title: "Je pilot eindigt bijna", first: `Hij loopt tot ${dayOf(m.ends, lang)} en tot dan verandert er niets. Wil je verder, vraag dan om meer tijd: open Hulp en dan Meld een probleem.`,
          then: ["Download voor die tijd twee dingen: het verslag van je maand, voor wie beslist, en je export, bij Instellingen, Je gegevens."], foot: none };
    case "ended": return en
      ? { subject: "Your Purser pilot has ended", title: "Your pilot has ended", first: `It ended on ${dayOf(m.ends, lang)}. Purser takes in no new invoices and pays nothing more. You can still read everything.`,
          facts: [["First", "Take your export: Settings, Your data. You may have to keep your books for years; Purser will not."], ["Go on", `Ask for more time before ${dayOf(m.closes, lang)}: open Help, then Report a problem.`], ["Or stop", `Purser closes your account on ${dayOf(m.closes, lang)} and deletes its data 30 days later.`]],
          then: [`Afterwards you can check that the data is gone. Keep this address: ${m.receipt}`], foot: none }
      : { subject: "Je Purser-pilot is afgelopen", title: "Je pilot is afgelopen", first: `Hij eindigde op ${dayOf(m.ends, lang)}. Purser neemt geen facturen meer aan en betaalt niets meer. Je kunt alles nog lezen.`,
          facts: [["Eerst", "Maak je export: Instellingen, Je gegevens. Misschien moet je je boeken jaren bewaren; Purser doet dat niet."], ["Verder", `Vraag vóór ${dayOf(m.closes, lang)} om meer tijd: open Hulp en dan Meld een probleem.`], ["Of stoppen", `Purser sluit je account op ${dayOf(m.closes, lang)} en verwijdert de gegevens 30 dagen later.`]],
          then: [`Daarna kun je controleren dat de gegevens weg zijn. Bewaar dit adres: ${m.receipt}`], foot: none };
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/** One mail: its subject, its plain text and the same words as a page that needs no picture. */
export function keepMail(m: KeepMailInput, lang: Lang): KeepMail {
  const said = letterOf(m, lang), l = m.company ? { ...said, foot: `${lang === "en" ? "For" : "Voor"} ${companyOf(m.company).replace(/\.$/, "")}. ${said.foot}` } : said, button = "Open Purser", open = m.open && /^https?:\/\//.test(m.open) ? m.open : null;
  // The fixed first words fill what an inbox shows; a short one is followed by the line that says the mail can do nothing.
  const text = [l.facts && l.first.length < PREVIEW ? `${l.first} ${l.foot}` : l.first, ...(l.facts ? [l.facts.map(([k, v]) => `${k}: ${v}`).join("\n")] : []), ...(l.then ?? []), ...(open ? [`${button}: ${open}`] : []), ...(l.facts && l.first.length < PREVIEW ? [] : [l.foot])].join("\n\n");
  const p = (t: string, style: string, cls = "") => `<p${cls ? ` class="${cls}"` : ""} style="margin:0;${style}">${esc(t)}</p>`;
  const facts = l.facts ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:28px 0 0;border-collapse:collapse">${l.facts.map(([k, v]) => `<tr><td class="line soft" width="${l.names ?? 104}" valign="top" style="width:${l.names ?? 104}px;padding:11px 12px 11px 0;border-top:1px solid #d5dcdf;font-size:15px;line-height:22px;color:#4a5a66">${esc(k)}</td><td class="line" valign="top" style="padding:11px 0;border-top:1px solid #d5dcdf;font-size:15px;line-height:22px;word-break:break-word${l.names ? ";text-align:right;font-variant-numeric:tabular-nums" : ""}">${esc(v)}</td></tr>`).join("")}</table>` : "";
  // What an inbox shows next to the subject is this line, then room that shows as nothing, so that no fact below follows it.
  const pre = `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;opacity:0">${esc(l.first)}${"&#847;&zwnj;&nbsp;".repeat(PREVIEW)}</div>`;
  const html = `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><title>${esc(l.subject)}</title>`
    + `<style>:root{color-scheme:light dark}@media (prefers-color-scheme:dark){.page{background:#0b1720!important;color:#eaf0f2!important}.soft{color:#a3b4be!important}.line{border-color:#2b3b46!important}.stop{background:#ff7a5c!important}.go{background:#eaf0f2!important}.go a{color:#0b1c2c!important}}[data-ogsc] .page{color:#eaf0f2!important}[data-ogsc] .soft{color:#a3b4be!important}</style></head>`
    + `<body class="page" style="margin:0;padding:0;background:#ffffff;color:#0b1c2c;-webkit-text-size-adjust:100%">${pre}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="page" style="background:#ffffff;color:#0b1c2c"><tr><td style="padding:28px 24px 36px"><div style="max-width:520px;font-family:${FONT}">`
    + `<p style="margin:0 0 30px;font-size:17px;line-height:22px;font-weight:700;letter-spacing:-.01em">Purser</p>`
    + `${l.alarm ? `<div class="stop" style="width:36px;height:4px;margin:0 0 18px;background:#c4290a;font-size:0;line-height:0">&nbsp;</div>` : ""}<h1 style="margin:0 0 14px;font-size:27px;line-height:33px;font-weight:600;letter-spacing:-.02em">${esc(l.title)}</h1>${p(l.first, "font-size:16px;line-height:25px")}${facts}`
    + (l.then ?? []).map((t) => p(t, "margin-top:20px;font-size:16px;line-height:25px;word-break:break-word")).join("")
    + (open ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:30px 0 0"><tr><td class="go" style="background:#0b1c2c;border-radius:6px"><a href="${esc(open)}" style="display:inline-block;padding:14px 26px;font-size:16px;line-height:20px;font-weight:600;color:#ffffff;text-decoration:none">${button}</a></td></tr></table>` : "")
    + `${p(l.foot, "margin-top:30px;font-size:13px;line-height:20px;color:#4a5a66", "soft")}</div></td></tr></table></body></html>`;
  return { subject: l.subject, text, html };
}
