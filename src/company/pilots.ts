// The Pilots agent (22 Dec 2026, no model): for each company that asked for or runs a pilot, where it stands, the next
// step, and the words ready to send: an answer, a check-in on day 7, 14 and 25, the end report, and a sheet for the call.
// It uses what the pilot desk already holds (the request's name and reference, the days) and the counts the owner typed
// from the company's own progress page; never an invoice, never a book: those are in Purser Cloud, which this desk cannot
// read. The owner sends every word. Each sentence about Purser is from the list of src/growth/claims.ts or from PILOT_FACTS
// below, each with its record; src/growth/rules.ts reads every draft before it is shown.
import type { Words } from "./api.js";
import { CLAIMS, claimById, SANDBOX_LINE, type Lang } from "../growth/claims.js";
import { signature, wordRefusals, type Refusal, type Sender } from "../growth/rules.js";
import { DAY_MS, dayWords } from "./when.js";

export const STEPS = ["reply", "day7", "day14", "day25", "end_report"] as const;
export type Step = (typeof STEPS)[number];
export const STEP_WORDS: Record<Step, { do: Words; sent: Words }> = {
  reply: { do: { en: "Answer the pilot request", nl: "Beantwoord de pilotaanvraag" }, sent: { en: "You answered the request", nl: "Je beantwoordde de aanvraag" } },
  day7: { do: { en: "Ask how the first week went", nl: "Vraag hoe de eerste week ging" }, sent: { en: "You asked about the first week", nl: "Je vroeg naar de eerste week" } },
  day14: { do: { en: "Ask how it goes halfway", nl: "Vraag hoe het halverwege gaat" }, sent: { en: "You asked halfway", nl: "Je vroeg halverwege hoe het ging" } },
  day25: { do: { en: "Tell them the pilot ends soon", nl: "Meld dat de pilot bijna afloopt" }, sent: { en: "You told them the end is near", nl: "Je meldde het naderende einde" } },
  end_report: { do: { en: "Send the end report", nl: "Stuur het eindverslag" }, sent: { en: "You sent the end report", nl: "Je stuurde het eindverslag" } },
};
export const PILOT_DAYS = 30;
const DAY_OF: Record<Exclude<Step, "reply">, number> = { day7: 7, day14: 14, day25: 25, end_report: PILOT_DAYS };

/** What the drafts say about a pilot beyond the list of claims, with the passage of the record each rests on. */
export const PILOT_FACTS: readonly { id: string; en: string; nl: string; record: string; proof: string }[] = [
  { id: "ends", record: "cloud/src/pilotWindow.ts", proof: "everything stays readable: invoices, payments, the books, the audit trail, the report",
    en: "After that day Purser takes in nothing new, and everything stays readable.", nl: "Na die dag neemt Purser niets nieuws aan, en blijft alles leesbaar." },
  { id: "closes", record: "docs/pilot/sandbox.md", proof: "Nobody extended it 14 days later: Purser closes the company, the books go after 30 days more",
    en: "If we do not extend it, Purser closes your company 14 days later and deletes its books 30 days after that. If you ask to go on, it first waits for our answer, at most 60 days longer.", nl: "Verlengen we niet, dan sluit Purser uw bedrijf 14 dagen later en verwijdert het 30 dagen daarna de boeken. Vraagt u om verder te gaan, dan wacht het eerst op ons antwoord, hoogstens 60 dagen langer." },
  { id: "progress", record: "docs/pilot/onboarding-checklist.md", proof: "The answer gives kinds and counts only, never who.",
    en: "Your Onboarding progress page in Purser shows which steps are done.", nl: "De pagina Onboarding progress in Purser laat zien welke stappen klaar zijn." },
];

/** What the owner typed from the company's own progress page: numbers only. */
export interface PilotCounts { invoices: number; for_cfo: number; stopped: number; first_minutes: number | null }
export interface PilotFacts {
  name: string; reference: string | null;
  asked: { at: number; answered: boolean } | null;
  pilot: { started: string; ended: string | null } | null;
  counts: PilotCounts | null; done: readonly Step[];
}
export interface Draft { subject: Words; text: Words; refusals: Refusal[] }
export interface Help { step: Step; title: Words; /** The day it is for, ISO. */ at: string; draft: Draft }

const noon = (day: string): number => Date.parse(`${day}T12:00:00Z`);
export const dayOfPilot = (started: string, now: number): number => Math.floor((now - Date.parse(`${started}T00:00:00Z`)) / DAY_MS) + 1;
const endDay = (p: NonNullable<PilotFacts["pilot"]>): number => (p.ended ? noon(p.ended) : noon(p.started) + PILOT_DAYS * DAY_MS);
const moment = (p: NonNullable<PilotFacts["pilot"]>, step: Exclude<Step, "reply">): number => (step === "end_report" ? endDay(p) : noon(p.started) + (DAY_OF[step] - 1) * DAY_MS);

/** The step a pilot is at: the last one whose day has come and that was not sent (an older check-in is then too late), else the next to come. */
export function pilotStep(f: PilotFacts, now: number): { step: Exclude<Step, "reply">; at: number } | null {
  if (!f.pilot) return null;
  const p = f.pilot, open = (["day7", "day14", "day25", "end_report"] as const).filter((s) => !f.done.includes(s) && (s === "end_report" || moment(p, s) < endDay(p)));
  const came = open.filter((s) => moment(p, s) <= now && !f.done.some((d) => d !== "reply" && DAY_OF[d] > DAY_OF[s])).at(-1), step = came ?? open.find((s) => moment(p, s) > now);
  return step ? { step, at: moment(p, step) } : null;
}

const claim = (id: string, l: Lang): string => claimById(id)![l];
const fact = (id: string, l: Lang): string => PILOT_FACTS.find((x) => x.id === id)![l];
const first = (name: string): string => name.trim().split(/\s+/)[0] ?? "";
const hello = (name: string, l: Lang): string => (first(name) ? (l === "en" ? `Hi ${first(name)},` : `Beste ${first(name)},`) : l === "en" ? "Hello," : "Goedendag,");
const plural = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

function countLines(c: PilotCounts | null, l: Lang): string {
  if (!c) return l === "en" ? "The counts are on your own progress page; I do not see your invoices." : "De aantallen staan op uw eigen voortgangspagina; ik zie uw facturen niet.";
  return l === "en"
    ? `In numbers: ${plural(c.invoices, "invoice", "invoices")} in, ${c.for_cfo} to the CFO, ${c.stopped} stopped by a check.`
    : `In cijfers: ${plural(c.invoices, "factuur", "facturen")} binnen, ${c.for_cfo} naar de CFO, ${c.stopped} gestopt door een controle.`;
}
function body(step: Step, f: PilotFacts, l: Lang): { subject: string; lines: string[] } {
  const en = l === "en", end = f.pilot ? dayWords(endDay(f.pilot))[l] : "", ref = f.reference ? ` (${f.reference})` : "";
  switch (step) {
    case "reply": return { subject: en ? `Your pilot request${ref}` : `Uw pilotaanvraag${ref}`, lines: [
      en ? "Thank you for asking for a pilot." : "Dank voor uw aanvraag voor een pilot.",
      `${claim("agents-propose", l)} ${claim("cfo-signs", l)}`, `${claim("pilot", l)} ${SANDBOX_LINE[l]}`,
      en ? "Shall I call you for 20 minutes? I would like to hear how many supplier invoices come in each month, who approves them, and where you keep your books. Which moments suit you this week?" : "Zal ik u 20 minuten bellen? Ik hoor graag hoeveel leveranciersfacturen er per maand binnenkomen, wie ze goedkeurt en waar u uw boeken bijhoudt. Welke momenten komen u deze week uit?",
    ] };
    case "day7": return { subject: en ? "Your first week" : "Uw eerste week", lines: [
      en ? "Your pilot has run for a week. How did it go?" : "Uw pilot loopt een week. Hoe ging het?",
      en ? "- Were the invoices read right?\n- Was something held that should have gone on, or the other way round?\n- Did you look for something and not find it?" : "- Zijn de facturen goed gelezen?\n- Werd er iets vastgehouden dat door mocht, of andersom?\n- Zocht u iets en vond u het niet?",
      en ? "One line is enough. If you would rather talk, I will call you for 10 minutes." : "Eén zin is genoeg. Praat u liever, dan bel ik u 10 minuten.",
    ] };
    case "day14": return { subject: en ? "Halfway through your pilot" : "Halverwege uw pilot", lines: [
      en ? "You are about halfway. Has the person who approves payments signed one with Face ID yet?" : "U bent ongeveer halverwege. Heeft degene die betalingen goedkeurt er al een getekend met Face ID?",
      fact("progress", l),
      en ? "If a step is still open, I will do it with you in 10 minutes. When does that suit you?" : "Staat er nog een stap open, dan doe ik die samen met u in 10 minuten. Wanneer komt dat uit?",
    ] };
    case "day25": return { subject: en ? `Your pilot ends on ${end}` : `Uw pilot loopt af op ${end}`, lines: [
      en ? `Your pilot ends on ${end}.` : `Uw pilot loopt af op ${end}.`, `${fact("ends", l)} ${fact("closes", l)}`,
      en ? "Do you want to go on, or is there something you still want to try first? Tell me before that day and I will see to it." : "Wilt u verder, of wilt u eerst nog iets proberen? Laat het me voor die dag weten, dan regel ik het.",
    ] };
    case "end_report": return { subject: en ? "Your pilot: what it showed" : "Uw pilot: wat hij liet zien", lines: [
      en ? `Your pilot ran from ${dayWords(noon(f.pilot!.started)).en} to ${end}, on test money.` : `Uw pilot liep van ${dayWords(noon(f.pilot!.started)).nl} tot ${end}, met testgeld.`,
      countLines(f.counts, l),
      en ? "Before you decide, I would like to hear:\n- What worked for you?\n- What was missing?\n- What would have to change before you would use it every day?" : "Voor u beslist, hoor ik graag:\n- Wat werkte voor u?\n- Wat ontbrak er?\n- Wat moet er anders voordat u het elke dag zou gebruiken?",
      fact("closes", l),
    ] };
  }
}
/** One draft in both languages, read by the rules: a refusal is shown and the words cannot be copied. */
export function pilotDraft(step: Step, f: PilotFacts, sender: Sender): Draft {
  const made = (l: Lang) => { const b = body(step, f, l); return { subject: b.subject, text: [hello(f.name, l), ...b.lines, signature(sender)].join("\n\n") }; }, en = made("en"), nl = made("nl");
  // Known: what the owner typed and the days, so that a figure from nowhere is still refused.
  const known = [f.name, ...(f.counts ? [f.counts.invoices, f.counts.for_cfo, f.counts.stopped].map(String) : [])].join(" ");
  const own = (t: string) => (f.reference ? t.replaceAll(f.reference, "") : t), fixed = [...CLAIMS, ...PILOT_FACTS].flatMap((c) => [c.en, c.nl]).concat(signature(sender));
  const refusals = [en, nl].flatMap((d) => wordRefusals(own(`${d.subject}.\n${d.text}`), { known, fixed }));
  return { subject: { en: en.subject, nl: nl.subject }, text: { en: en.text, nl: nl.text }, refusals: refusals.filter((r, i) => refusals.findIndex((x) => x.why === r.why) === i) };
}

/** What waits for this company, with its words ready; null when nothing does. */
export function pilotHelp(f: PilotFacts, sender: Sender | null, now: number): Help | null {
  const s = f.asked && !f.asked.answered && !f.pilot ? { step: "reply" as Step, at: f.asked.at } : pilotStep(f, now);
  // A check-in is written the day before at the earliest: before that it would only be read too soon.
  if (!s || !sender || s.at > now + DAY_MS) return null;
  return { step: s.step, title: STEP_WORDS[s.step].do, at: new Date(s.at).toISOString(), draft: pilotDraft(s.step, f, sender) };
}

/** The sheet for the call: what to ask, what to agree and what not to say. Fixed words; the owner's own page, never sent. */
export function callSheet(running: boolean): Words[] {
  return running ? [
    { en: "Ask what they did last, and let them show it.", nl: "Vraag wat ze het laatst deden, en laat het ze tonen." },
    { en: "Do the first open step together, on their screen.", nl: "Doe de eerste open stap samen, op hun scherm." },
    { en: "Let the CFO sign one payment with Face ID.", nl: "Laat de CFO één betaling tekenen met Face ID." },
    { en: "Ask what would stop them from using it every day.", nl: "Vraag wat ze ervan weerhoudt het elke dag te gebruiken." },
    { en: "Agree when you speak again. Do not ask to see their invoices.", nl: "Spreek af wanneer je weer belt. Vraag niet om hun facturen te zien." },
  ] : [
    { en: "How many supplier invoices come in each month?", nl: "Hoeveel leveranciersfacturen komen er per maand binnen?" },
    { en: "Who checks them, and who approves the payment?", nl: "Wie controleert ze, en wie keurt de betaling goed?" },
    { en: "Which limit should the CFO sign above?", nl: "Boven welk bedrag moet de CFO tekenen?" },
    { en: "Say it early: test money only, no real payment, 30 days or 100 invoices.", nl: "Zeg het vroeg: alleen testgeld, geen echte betaling, 30 dagen of 100 facturen." },
    { en: "Promise no date, no price and no link that is not there yet.", nl: "Beloof geen datum, geen prijs en geen koppeling die er nog niet is." },
  ];
}

// ── What to know of every pilot company, and the agreement ──

/** Asked at the first talk; what is not known yet stays on Today until it is filled in. */
export const FIRM_QUESTIONS = ["bookkeeping", "direct_debit", "g_account", "second_person"] as const;
export type FirmQuestion = (typeof FIRM_QUESTIONS)[number];
export const FIRM_WORDS: Record<FirmQuestion, { ask: Words; short: Words }> = {
  bookkeeping: { ask: { en: "Which bookkeeping package does your bookkeeper use?", nl: "Welk boekhoudpakket gebruikt uw boekhouder?" }, short: { en: "bookkeeping package", nl: "boekhoudpakket" } },
  direct_debit: { ask: { en: "Which suppliers collect by direct debit?", nl: "Welke leveranciers schrijven automatisch af?" }, short: { en: "direct debits", nl: "automatische incasso's" } },
  g_account: { ask: { en: "Do you use a G-account (G-rekening)?", nl: "Gebruikt u een G-rekening?" }, short: { en: "G-account", nl: "G-rekening" } },
  second_person: { ask: { en: "Who is the second person who can sign, or let you back in?", nl: "Wie is de tweede persoon die kan tekenen, of u weer binnenlaat?" }, short: { en: "second person", nl: "tweede persoon" } },
};
export type FirmAnswers = Partial<Record<FirmQuestion, string>>;
export const openQuestions = (a: FirmAnswers | undefined): FirmQuestion[] => FIRM_QUESTIONS.filter((q) => !a?.[q]);
/** "Still to ask: bookkeeping package, G-account." */
export const openWords = (qs: readonly FirmQuestion[]): Words => ({ en: `Still to ask: ${qs.map((q) => FIRM_WORDS[q].short.en).join(", ")}.`, nl: `Nog te vragen: ${qs.map((q) => FIRM_WORDS[q].short.nl).join(", ")}.` });

/**
 * Where the pilot agreement stands, as the owner wrote it down, and later the agreed price in cents a month with its first
 * day. A note for the owner and nothing more: what keeps a real invoice out until the agreement is recorded is Purser
 * Cloud's own gate, and this desk neither reads nor opens it.
 */
export interface Agreement { state: "sent" | "signed"; version: string; date: string; price_cents: number | null; price_from: string | null }
export const PORTAL_URL = "https://app.purseragent.com/";
