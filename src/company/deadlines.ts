// Deadlines, no model: every date the repository already holds, read from the page that keeps it. The list
// (docs/evidence/company-deadlines.json, `npm run deadlines`) is made from those pages and never typed; a test makes it
// again and compares. To change a date, change its page.
import type { Deadline, Item, Words } from "./api.js";
import { DAY_MS, dayWords, hourWords } from "./when.js";
import { SANCTIONS_MAX_AGE_DEFAULT } from "../compliance/sanctions/rule.js";
import type { ModelRetirement } from "../claude/deprecations.js";

export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";
export const DEADLINES_FILE = "docs/evidence/company-deadlines.json";
export const ACCESS_PAGE = "docs/security/access-recertification.md", KEYS_PAGE = "docs/security/key-management.md", LAW_PAGE = "docs/compliance/regulatory-perimeter.md";
export const BREACH_PAGE = "docs/compliance/breach-register.md", REQUESTS_PAGE = "docs/privacy/data-subject-requests.md";
export const EXCEPTIONS_FILE = "docs/security/exceptions/register.json", SANCTIONS_RECORD = "docs/evidence/sanctions/record.json";

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad = (n: number) => String(n).padStart(2, "0");
/** The earliest date a text names ("26 May 2027" or 2027-05-26), or null. */
export function dateIn(text: string): string | null {
  const found = [...text.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)].map((m) => m[1]!);
  for (const m of text.matchAll(/\b(\d{1,2}) ([A-Z][a-z]+) (\d{4})\b/g)) { const i = MONTHS.indexOf(m[2]!.toLowerCase()); if (i >= 0) found.push(`${m[3]}-${pad(i + 1)}-${pad(Number(m[1]))}`); }
  return found.sort()[0] ?? null;
}
const plain = (md: string): string => md.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*|`/g, "").replace(/(^|\s)\*([^*]+)\*/g, "$1$2").trim();
/** The rows of every table whose header holds all of `columns`, by column name. */
function tables(md: string, columns: readonly string[]): Record<string, string>[] {
  const lines = md.split("\n"), cells = (l: string) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim()), out: Record<string, string>[] = [];
  for (let i = 0; i < lines.length - 2; i++) {
    if (!lines[i]!.startsWith("|") || !/^\|[\s:|-]+\|\s*$/.test(lines[i + 1]!)) continue;
    const head = cells(lines[i]!);
    if (!columns.every((c) => head.includes(c))) continue;
    for (let j = i + 2; j < lines.length && lines[j]!.startsWith("|"); j++) { const row = cells(lines[j]!); out.push(Object.fromEntries(head.map((h, k) => [h, row[k] ?? ""]))); }
  }
  return out;
}
const h1 = (md: string, file: string): string => plain(/^# (.+)$/m.exec(md)?.[1] ?? file);
const addDays = (day: string, n: number): string => new Date(Date.parse(day) + n * DAY_MS).toISOString().slice(0, 10);
/** The same day `n` months on, or that month's last day. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number], last = new Date(Date.UTC(y, m - 1 + n + 1, 0));
  return `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(Math.min(d, last.getUTCDate()))}`;
}
/** A crypto-period as days ("90 days at most", "1 year; at once on suspicion"), or null when the key has none of its own. */
export function periodDays(text: string): number | null {
  const m = /(\d+) (day|month|year)s?\b/.exec(text);
  return m ? Number(m[1]) * { day: 1, month: 30, year: 365 }[m[2] as "day" | "month" | "year"] : null;
}
const empty = (s: string | undefined): boolean => !s || /^\*?none yet\*?$/i.test(s);

/**
 * The law page's dated actions as the owner reads them, by their date: what to do in plain words, and what happens if it is
 * not done. A date on that page without its words here stops `npm run deadlines`.
 */
const LAW_WORDS: Readonly<Record<string, { title: Words; miss: Words }>> = {
  "2027-01-31": { title: { en: "Sign Purser up where security holes must be reported", nl: "Meld Purser aan waar beveiligingslekken gemeld moeten worden" }, miss: { en: "Without it you cannot report a hole that is being abused within the 24 hours the law gives. It is ENISA's Single Reporting Platform; note the Dutch contact point (CSIRT) too.", nl: "Zonder aanmelding kun je een misbruikt lek niet binnen de wettelijke 24 uur melden. Het is het Single Reporting Platform van ENISA; noteer ook het Nederlandse meldpunt (CSIRT)." } },
  "2027-06-30": { title: { en: "Decide whether you will sell the Purser Key", nl: "Besluit of je de Purser Key gaat verkopen" }, miss: { en: "Decide later, and there may be no time left for the tests a device needs before it may be sold in the EU.", nl: "Besluit je later, dan is er misschien geen tijd meer voor de keuringen die een apparaat nodig heeft voor verkoop in de EU." } },
  "2027-07-10": { title: { en: "Check whether the money-laundering rules reach Purser", nl: "Ga na of de witwasregels voor Purser gaan gelden" }, miss: { en: "If they do and you missed it, Purser would have duties to check its customers that it does not carry out.", nl: "Gelden ze en heb je dat gemist, dan heeft Purser plichten om klanten te controleren die het niet nakomt." } },
  "2027-12-11": { title: { en: "Have the EU product papers ready", nl: "Zorg dat de EU-productpapieren klaar zijn" }, miss: { en: "From this day software and devices without them may not be put on the EU market (the Cyber Resilience Act).", nl: "Vanaf deze dag mogen software en apparaten zonder die papieren niet op de EU-markt komen (de Cyber Resilience Act)." } },
  "2030-07-01": { title: { en: "Send Purser's own invoices as e-invoices", nl: "Stuur Pursers eigen facturen als e-factuur" }, miss: { en: "After this day an ordinary PDF is no longer a valid invoice between businesses in two EU countries.", nl: "Na deze dag is een gewone pdf geen geldige factuur meer tussen bedrijven in twee EU-landen." } },
};

/** The law page's tasks without a date, in plain words, with the page to start from. */
const TASK_WORDS: Readonly<Record<string, { id: string; title: Words; miss: Words; source: string }>> = {
  "Texts to the lawyer": { id: "lawyer", title: { en: "Send the pilot texts to a lawyer", nl: "Stuur de pilotteksten naar een advocaat" }, miss: { en: "No lawyer has read them. An owner can already hand in an invoice with a tick, so let that text be read too. This can take weeks, so start now.", nl: "Nog geen advocaat heeft ze gelezen. Een eigenaar kan al een factuur inleveren met een vink, dus laat ook die tekst lezen. Dit kan weken duren, dus begin nu." }, source: `${LAW_PAGE}#tasks-without-a-date` },
  "Free question to DNB and AFM": { id: "dnb_afm", title: { en: "Ask DNB and AFM your free question", nl: "Stel DNB en AFM je gratis vraag" }, miss: { en: "Their answer decides which way of paying may start first. The page is written; you read it and send it.", nl: "Hun antwoord bepaalt welke manier van betalen het eerst mag. De pagina ligt klaar; jij leest en verstuurt hem." }, source: "docs/compliance/innovationhub.md" },
};

export interface DeadlineSources {
  /** Every Markdown page under docs/ and at the root, path to text. */
  pages: ReadonlyMap<string, string>;
  sanctions: { built_at: string; version: string };
  exceptions: readonly { control?: string; id?: string; expires?: string }[];
  retirements: readonly ModelRetirement[];
  securityTxtExpires: string;
  /** The dated proofs of the controls that a person makes again (../compliance/fresh.ts, proofDeadlines). */
  proofs: readonly Deadline[];
}

export function deadlinesFrom(s: DeadlineSources): Deadline[] {
  const out: Deadline[] = [], page = (f: string): string => { const t = s.pages.get(f); if (t === undefined) throw new Error(`${f} is gone: Deadlines reads its dates there`); return t; };
  out.push({ id: "sanctions", kind: "sanctions", title: { en: "Update the sanctions list", nl: "Werk de sanctielijst bij" }, due: new Date(Date.parse(s.sanctions.built_at) + Number(SANCTIONS_MAX_AGE_DEFAULT) * DAY_MS).toISOString(), when: `${SANCTIONS_MAX_AGE_DEFAULT} days after ${s.sanctions.built_at}`, source: SANCTIONS_RECORD });
  for (const [file, md] of [...s.pages].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const row = tables(md, ["Owner", "Version", "Review by"])[0];
    if (row) { const name = h1(md, file); out.push({ id: `review:${file}`, kind: "review", title: { en: `Read again: ${name}`, nl: `Lees opnieuw: ${name}` }, due: dateIn(row["Review by"]!), when: plain(row["Review by"]!), source: file }); }
  }
  const access = tables(page(ACCESS_PAGE), ["Date", "Reviewer"]).map((r) => dateIn(r.Date!)).filter((d) => d !== null).sort().at(-1);
  out.push({ id: "access", kind: "access", title: { en: "Review who has access", nl: "Loop na wie toegang heeft" }, due: access ? addMonths(access, 3) : null, when: access ? `Every quarter; last on ${access}` : "Every quarter; no review is recorded yet", source: ACCESS_PAGE });

  const keys = tables(page(KEYS_PAGE), ["Name", "Crypto-period"]), set = new Map(tables(page(KEYS_PAGE), ["Name", "Set on"]).flatMap((r) => { const d = dateIn(r["Set on"]!); return d ? [[plain(r.Name!), d] as const] : []; }));
  let undated = 0;
  for (const k of keys) {
    const name = plain(k.Name!), days = periodDays(k["Crypto-period"]!), on = set.get(name);
    if (days === null) continue;
    if (!on) { undated++; continue; }
    out.push({ id: `key:${name}`, kind: "key", title: { en: `Change ${name}`, nl: `Vervang ${name}` }, due: addDays(on, days), when: `Set on ${on}; ${plain(k["Crypto-period"]!)}`, source: KEYS_PAGE });
  }
  if (undated) out.push({ id: "key:undated", kind: "key", title: { en: "Write down when each key was last set", nl: "Schrijf op wanneer elke sleutel is gezet" }, due: null, when: `${undated} keys have a longest life and no date they were set on`, source: `${KEYS_PAGE}#when-each-was-last-set` });

  out.push({ id: "security-txt", kind: "expiry", title: { en: "Renew security.txt", nl: "Vernieuw security.txt" }, due: s.securityTxtExpires.slice(0, 10), when: `Expires: ${s.securityTxtExpires}`, source: "src/lib/securityTxt.ts" });
  for (const r of s.retirements) out.push({ id: `model:${r.model}`, kind: "expiry", title: { en: `Stop using ${r.model}`, nl: `Stop met ${r.model}` }, due: r.retires, when: r.notice, source: "src/claude/deprecations.ts" });
  for (const x of s.exceptions) { const name = x.control ?? x.id ?? "a control"; out.push({ id: `exception:${name}`, kind: "exception", title: { en: `End or renew the exception for ${name}`, nl: `Beëindig of verleng de uitzondering voor ${name}` }, due: x.expires ? dateIn(x.expires) : null, when: x.expires ?? "no expiry", source: EXCEPTIONS_FILE }); }
  for (const r of tables(page(LAW_PAGE), ["When", "Action", "Row"])) { const due = dateIn(r.When!); if (!due) continue; const w = LAW_WORDS[due]; if (!w) throw new Error(`${LAW_PAGE}: say the action of ${due} in plain words too (LAW_WORDS)`); out.push({ id: `law:${due}`, kind: "law", ...w, due, when: `${plain(r.When!)}: ${plain(r.Action!)}`, source: `${LAW_PAGE}#owner-actions-with-deadlines` }); }

  // What only the owner can do and no rule puts a date on: open until the page says on which day it was done.
  for (const r of tables(page(LAW_PAGE), ["Task", "What waits for it", "Done on"])) {
    const name = plain(r.Task!), w = TASK_WORDS[name];
    if (!w) throw new Error(`${LAW_PAGE}: say "${name}" in plain words too (TASK_WORDS)`);
    if (empty(r["Done on"])) out.push({ id: `task:${w.id}`, kind: "task", title: w.title, miss: w.miss, due: null, when: plain(r["What waits for it"]!), source: w.source });
  }

  // The two registers a clock runs from: a personal data breach (GDPR Art. 33: 72 hours to the authority; 48 hours to a
  // company, the DPA) and a person's request about their data (Art. 12(3): one month).
  for (const r of tables(page(BREACH_PAGE), ["Id", "Role", "Aware at / occurred", "Closed"])) {
    const aware = /\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.exec(r["Aware at / occurred"]!)?.[0]?.replace(" ", "T");
    if (empty(r.Id) || !empty(r.Closed) || !empty(r.Told)) continue;
    const own = /controller/i.test(r.Role!), at = Date.parse(aware ? `${aware}Z` : dateIn(r["Aware at / occurred"]!) ?? "");
    out.push({ id: `breach:${plain(r.Id!)}`, kind: "legal_clock", title: own ? { en: `Tell the Autoriteit Persoonsgegevens about ${plain(r.Id!)}`, nl: `Meld ${plain(r.Id!)} bij de Autoriteit Persoonsgegevens` } : { en: `Tell the companies about ${plain(r.Id!)}`, nl: `Meld ${plain(r.Id!)} aan de bedrijven` },
      due: Number.isFinite(at) ? new Date(at + (own ? 72 : 48) * 3_600_000).toISOString() : null, when: `${own ? 72 : 48} hours after ${plain(r["Aware at / occurred"]!)}`, source: `${BREACH_PAGE}#the-register` });
  }
  tables(page(REQUESTS_PAGE), ["Received", "Right", "Answered"]).forEach((r, i) => {
    const got = empty(r.Received) ? null : dateIn(r.Received!);
    if (got && empty(r.Answered)) out.push({ id: `request:${got}:${i + 1}`, kind: "legal_clock", title: { en: "Answer a request about someone's data", nl: "Beantwoord een verzoek over iemands gegevens" }, due: addMonths(got, 1), when: `One month after ${got}`, source: `${REQUESTS_PAGE}#register-of-requests` });
  });
  out.push(...s.proofs);
  return out.sort((a, b) => (a.due ?? "9999") < (b.due ?? "9999") ? -1 : (a.due ?? "9999") > (b.due ?? "9999") ? 1 : a.id < b.id ? -1 : 1);
}

/** How many days ahead a deadline becomes something to do. */
const AHEAD: Record<Deadline["kind"], number> = { sanctions: 2, review: 14, access: 14, key: 30, expiry: 30, exception: 14, law: 45, legal_clock: 3650, task: 0, proof: 14 };
export const pageUrl = (source: string): string => `${REPO_URL}/blob/main/${source}`;
/** What happens when nothing is done, where the deadline does not say so itself: the first words the owner reads. */
const MISS: Record<Deadline["kind"], Words> = {
  sanctions: { en: "Payments above the limit are held once the list is too old.", nl: "Betalingen boven de limiet staan stil zodra de lijst te oud is." },
  review: { en: "The page may say something that is no longer so.", nl: "De pagina kan iets zeggen dat niet meer klopt." },
  access: { en: "Someone who no longer needs a login may still have one.", nl: "Iemand die geen toegang meer nodig heeft, kan die nog hebben." },
  key: { en: "The longer a key is in use, the more there is to lose when it leaks.", nl: "Hoe langer een sleutel in gebruik is, hoe meer er te verliezen is als hij lekt." },
  expiry: { en: "It stops working after its last day.", nl: "Na de laatste dag werkt het niet meer." },
  exception: { en: "A security rule stays switched off longer than was agreed.", nl: "Een beveiligingsregel blijft langer uit dan is afgesproken." },
  law: { en: "The law sets this day.", nl: "De wet stelt deze dag." },
  task: { en: "Other work waits for it.", nl: "Ander werk wacht erop." },
  proof: { en: "After that day nothing recent shows that this protection works.", nl: "Na die dag laat niets recents zien dat deze bescherming werkt." },
  legal_clock: { en: "The law sets this time; later is a breach of it.", nl: "De wet stelt deze termijn; later is een overtreding." },
};
const OPEN: Words = { en: "Open the page", nl: "Open de pagina" };
/** A date alone ends with its day; a time ends at that time. */
export const ends = (due: string): number => (due.length === 10 ? Date.parse(`${due}T22:00:00Z`) : Date.parse(due));

/**
 * What of the list is due now. The sanctions list is Watch's (./watch.ts), who reads the one that is live. Reviews of one
 * day are one item: twelve pages to read are one sitting, not twelve things to do.
 */
export function dueItems(list: readonly Deadline[], now: number): Item[] {
  const soon = list.filter((d) => d.kind !== "sanctions" && d.due !== null && ends(d.due) - now < AHEAD[d.kind] * DAY_MS), out: Item[] = [];
  const reviews = new Map<string, Deadline[]>();
  for (const d of soon.filter((x) => x.kind === "review")) reviews.set(d.due!, [...(reviews.get(d.due!) ?? []), d]);
  for (const [due, ds] of reviews) {
    const w = dayWords(due), n = ds.length, late = ends(due) < now;
    out.push({ id: `deadlines:review:${due}:${late ? "late" : "soon"}`, from: "deadlines", group: "other", due: new Date(ends(due)).toISOString(),
      title: n === 1 ? ds[0]!.title : { en: `Read ${n} policy pages again`, nl: `Lees ${n} beleidspagina's opnieuw` },
      why: { en: `${MISS.review.en} ${late ? "This was due on" : "Due on"} ${w.en}. Read ${n === 1 ? "it" : "each"}, then change the version and the next date on the page.`, nl: `${MISS.review.nl} ${late ? "Dit moest op" : "Uiterlijk op"} ${w.nl}. Lees ${n === 1 ? "de pagina" : "ze"} door en zet de versie en de volgende datum erop.` },
      act: n === 1 ? { do: "open", url: pageUrl(ds[0]!.source), label: OPEN } : { do: "go", to: "deadlines", label: { en: "Show the pages", nl: "Toon de pagina's" } } });
  }
  for (const d of soon.filter((x) => x.kind !== "review")) {
    const late = ends(d.due!) < now, w = d.due!.length === 10 ? dayWords(d.due!) : hourWords(d.due!);
    const day: Words = { en: `${late ? "This was due on" : "Due on"} ${w.en}.`, nl: `${late ? "Dit moest op" : "Uiterlijk op"} ${w.nl}.` }, miss = d.miss ?? MISS[d.kind];
    out.push({ id: `deadlines:${d.id}:${late ? "late" : "soon"}`, from: "deadlines", group: d.kind === "legal_clock" ? "legal" : d.kind === "key" || d.kind === "expiry" || d.kind === "exception" || d.kind === "proof" ? "security" : "other", due: new Date(ends(d.due!)).toISOString(), title: d.title,
      why: { en: `${miss.en} ${day.en}`, nl: `${miss.nl} ${day.nl}` }, act: { do: "open", url: pageUrl(d.source), label: OPEN } });
  }
  for (const d of list.filter((x) => x.kind === "task")) out.push({ id: `deadlines:${d.id}`, from: "deadlines", group: "other", due: null, title: d.title, why: d.miss!, act: { do: "open", url: pageUrl(d.source), label: OPEN } });
  // A duty with no date to count from: said once, among the rest.
  const access = list.find((d) => d.kind === "access" && d.due === null);
  if (access) out.push({ id: "deadlines:access:never", from: "deadlines", group: "other", due: null, title: access.title, why: { en: "Someone who no longer needs a login may still have one. It is due every quarter and no review is recorded yet. Go through the four rows and write the date on the page.", nl: "Iemand die geen toegang meer nodig heeft, kan die nog hebben. Dit moet elk kwartaal en er staat nog geen controle genoteerd. Loop de vier regels na en zet de datum op de pagina." }, act: { do: "open", url: pageUrl(access.source), label: OPEN } });
  const keys = list.find((d) => d.id === "key:undated");
  if (keys) out.push({ id: "deadlines:key:undated", from: "deadlines", group: "other", due: null, title: keys.title, why: { en: `${keys.when}. Without a date nobody can say when one is too old.`, nl: `Van ${/^\d+/.exec(keys.when)?.[0] ?? "een aantal"} sleutels is niet genoteerd wanneer ze zijn gezet. Zonder datum weet niemand wanneer er een te oud is.` }, act: { do: "open", url: pageUrl(keys.source), label: OPEN } });
  return out;
}
