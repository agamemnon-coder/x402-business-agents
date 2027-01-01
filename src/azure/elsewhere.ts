// What Purser's lists and pages say in the sandbox on Azure (29 Dec 2026), in one place: the host gives it to the Worker and to
// the engine as their ELSEWHERE (cloud/src/aiReader.ts). There Microsoft keeps the data, and, once the two readers are on
// (./readers.ts readersFor), its AI reads the invoices. The sentences are the live product's own, with the names put right:
// test/other-reader-words.test.ts reads every page after it and finds none that is left.

import type { Elsewhere, Speaks } from "../../cloud/src/aiReader.js";
import type { AskModel } from "../../cloud/src/ask/model.js";
import { aiName } from "../lib/readBy.js";

/** Claude as the app a person connects, not as the reader: those sentences stay ("In Claude, open Settings", "Claude, ChatGPT or"). */
export const READER = /(?<!\b(?:for|voor|Connect|Koppel|In|in|Ask|Vraag|and|en|makes|maakt) |· )\bClaude\b(?!,(?! from| uit)| (?:Desktop|Code|·|opens?|about|iets|reads your books|leest je boek|should file|betalingen ter|\()|'s connection| ermee|\.ai| ?'\+)/g;
/** The two lines about Cloudflare that are about Microsoft there, English and Dutch; the one service then reads too. */
const KEEPS = /(Runs Purser and keeps your data|Keeps everything Purser holds for your company: invoices, books and people)/g, BEWAART = /(Hier draait Purser en staan je gegevens|Bewaart alles wat Purser van je bedrijf heeft: facturen, boekhouding en mensen)/g;
/** The end of the row about deleted e-mail, about copies that nothing makes there. */
const COPIES = / (?:The backups keep a deleted message|De back-ups bewaren een verwijderd bericht)[^"]*/g;

/** The second check of a text, where it is on: its two lines, beside those of who keeps the data. The live product's page has none. */
const KEEPER_LINE = /"(sv_|cs\.rec\.acc\.r\.)microsoft-azure":"(Hier|Bewaart)?/g;
const CHECKS = { en: "Looks in the text of an invoice for orders to the software that reads it. Only an invoice that nothing else holds, and only while your company reads with AI", nl: "Zoekt in de tekst van een factuur naar opdrachten aan de software die hem leest. Alleen bij een factuur die niets anders tegenhoudt, en alleen zolang je bedrijf met AI leest" } as const;

/** The same for a translator. */
export const TRANSLATOR = "azure-translator";
const MORE: Readonly<Record<string, { en: string; nl: string }>> = {
  [TRANSLATOR]: { en: "Translates the words of an invoice when someone at your company asks for it. It keeps nothing.", nl: "Vertaalt de woorden van een factuur als iemand van je bedrijf daarom vraagt. Het bewaart niets." },
};
/** What else of Azure's gets a company's words there, for the row of who keeps the data. */
export interface AlsoThere { /** A model that answers in Ask Purser (./ask.ts). */ ask?: AskModel | null; /** Its voice (cloud/node-host/azure/speech.ts). */ speaks?: Speaks | null; /** Others that get some of its words, by their names above. */ more?: readonly string[]; /** Azure Backup has a copy of the nightly backups too (`defence`). */ apart?: boolean }
const DOES = {
  en: (r: boolean, a: boolean, v: boolean) => `${r || a ? `, and its AI ${[r && "reads the text of what comes in as an invoice at made-up companies", a && "answers in Ask Purser"].filter(Boolean).join(" and ")} until your company turns that off` : ""}${v ? ". What you say with the button on Ask held down becomes text there, and an answer is read out; none of that is kept" : ""}`,
  nl: (r: boolean, a: boolean, v: boolean) => `${r || a ? `, en de AI ervan ${[r && "leest de tekst van wat als factuur binnenkomt bij verzonnen bedrijven", a && "antwoordt in Vraag Purser"].filter(Boolean).join(" en ")} tot je bedrijf dat uitzet` : ""}${v ? ". Wat je zegt terwijl je de knop bij Vraag ingedrukt houdt wordt daar tekst, en een antwoord wordt er voorgelezen; daarvan wordt niets bewaard" : ""}`,
} as const;
/**
 * Where there is a voice, the microphones of the console and of Ask's panel lead to the screen where it is held down and talked to
 * (cloud/node-host/azure/talk.ts), in this same tab, which has the session: the browser's own recognition, which can send a voice to
 * the browser's maker, is not begun. At the end of the console's script. The panel is known by its window.
 */
const TALK_JS = `
{const go=(e)=>{if(e){e.preventDefault();e.stopImmediatePropagation()}location.href='/v1/azure/ask'+(document.documentElement.lang==='nl'?'?lang=nl':'')};
const f=document.getElementById('pvoice-fab');if(f)f.addEventListener('click',go,true);
addEventListener('message',(e)=>{const p=document.querySelector('#pask-panel iframe');if(p&&e.source===p.contentWindow&&e.data&&e.data.type==='purser-ask:talk')go()})}`;
/** The sentences of Ask Purser's own page about who answers and where a question goes (cloud/src/ask/page.ts, pageNl.ts): with a model of Azure's, and with none. */
const ASK_WORDS: readonly (readonly [RegExp, string, string])[] = [
  [/If Claude is on for your company, your question[^"]*?nothing is sent\./g, "If AI is on for your company, your question and the records needed to answer it go to a model of Azure OpenAI, which works inside the EU. If it is off, Purser's code answers and nothing is sent.", "Purser's code answers, and nothing is sent to an AI."],
  [/Staat Claude aan voor je bedrijf, dan gaan je vraag[^"]*?niets verstuurd\./g, "Staat AI aan voor je bedrijf, dan gaan je vraag en de gegevens die nodig zijn voor het antwoord naar een model van Azure OpenAI, dat binnen de EU werkt. Staat het uit, dan antwoordt de code van Purser en wordt er niets verstuurd.", "De code van Purser antwoordt, en er gaat niets naar een AI."],
  [/Your question and any file are sent to Anthropic \(Claude\)[^"<]*?real invoices\./g, "Your question goes to a model of Azure OpenAI, inside the EU, to answer it; do not type real personal data.", ""],
  [/Je vraag en een eventueel bestand gaan naar Anthropic \(Claude\)[^"<]*?echte facturen\./g, "Je vraag gaat naar een model van Azure OpenAI, binnen de EU, om hem te beantwoorden; typ geen echte persoonsgegevens.", ""],
  [/an AI \(Claude, made by Anthropic\)/g, "an AI (a model of Azure OpenAI)", ""], [/een AI \(Claude, gemaakt door Anthropic\)/g, "een AI (een model van Azure OpenAI)", ""],
  [/Claude · live/g, "Azure OpenAI · live", ""], [/answered · Claude/g, "answered · Azure OpenAI", ""], [/\bClaude \(Haiku\)/g, "Azure OpenAI", ""],
];

/** How long what was erased can still be in a nightly backup (infra/azure/services/backup.bicep: gone after 35 days, and to be brought back for 14 more). */
export const BACKED_UP_DAYS = 50;
/** The same where those backups are copied once more by Azure Backup: 35 days, 14 more in that copy, and 14 in which nobody can destroy one (infra/azure/services/defence-outside.bicep). */
export const COPIED_APART_DAYS = 65;
const STILL_THERE = { The: (days: number) => ` The nightly backups keep a deleted message for up to ${days} days`, De: (days: number) => ` De nachtelijke back-ups bewaren een verwijderd bericht nog tot ${days} dagen` } as const;

/** `backedUp`: the nightly backup is on (cloud/node-host/azure/backup.ts). `textCheck`: the second check of an invoice's text is on (cloud/node-host/azure/shield.ts). `madeUp`: the companies the owner of that sandbox says are made up, by their short names (cloud/src/pilotAgreement.ts). */
export function azureElsewhere(reader: Elsewhere["reader"], madeUp: readonly string[] = [], textCheck = false, backedUp = false, also: AlsoThere = {}): () => Elsewhere {
  const { ask = null, speaks = null, more = [], apart = false } = also, days = apart ? COPIED_APART_DAYS : BACKED_UP_DAYS, does = { en: DOES.en(!!reader, !!ask, !!speaks), nl: DOES.nl(!!reader, !!ask, !!speaks) };
  const it: Elsewhere = {
    reader, madeUp, ...(textCheck ? { textCheck } : {}), ...(ask ? { ask } : {}), ...(speaks ? { speaks, connect: { card: "", token: "", page: TALK_JS } } : {}), ...(more.length ? { more } : {}),
    named: (text) => {
      const t = ASK_WORDS.reduce((x, [was, on, off]) => (ask || off ? x.replace(was, ask ? on : off) : x), text).replace(/\b(sv_|cs\.rec\.acc\.r\.)cloudflare\b/g, "$1microsoft-azure")
        .replace(KEEPS, `$1${does.en}`).replace(BEWAART, `$1${does.nl}`)
        .replace(COPIES, (was) => (backedUp ? STILL_THERE[was.startsWith(" The") ? "The" : "De"](days) : "")).replace(KEEPER_LINE, (line, key: string, dutch?: string) => `${textCheck ? `"${key}azure-content-safety":"${CHECKS[dutch ? "nl" : "en"]}.",` : ""}${more.map((m) => `"${key}${m}":"${MORE[m]![dutch ? "nl" : "en"]}",`).join("")}${line}`).replace(/\bCloudflare\b/g, "Microsoft Azure").replace(/\bD1\b/g, "SQLite");
      return reader ? t.replace(READER, aiName("azure")).replace(/\bAnthropic\b/g, "Microsoft") : t;
    },
    backups: backedUp ? {
      en: { kind: "Backups: a copy of everything, made each night", how_long: `Up to ${days} days`, then: `What was erased or deleted is still in those copies for up to ${days} days, then gone. They are used only to restore after an outage`, rule: "infra/azure/services/backup.bicep" },
      nl: { kind: "Back-ups: elke nacht een kopie van alles", how_long: `Tot ${days} dagen`, then: `Wat gewist of verwijderd is, staat nog tot ${days} dagen in die kopieën; daarna is het weg. Ze worden alleen gebruikt om na een storing terug te zetten`, rule: "infra/azure/services/backup.bicep" },
      // infra/azure/foundation.bicep: a deleted share or container is kept for 14 days.
    } : {
      en: { kind: "Backups", how_long: "None", then: "No backup is made here yet. A store that is deleted as a whole can be brought back for 14 days", rule: "infra/azure/foundation.bicep" },
      nl: { kind: "Back-ups", how_long: "Geen", then: "Hier wordt nog geen back-up gemaakt. Een opslag die in zijn geheel wordt verwijderd, is 14 dagen terug te halen", rule: "infra/azure/foundation.bicep" },
    },
  };
  return () => it;
}
