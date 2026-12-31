// What Purser's lists and pages say in the sandbox on Azure (29 Dec 2026), in one place: the host gives it to the Worker and to
// the engine as their ELSEWHERE (cloud/src/aiReader.ts). There Microsoft keeps the data, and, once the two readers are on
// (./readers.ts readersFor), its AI reads the invoices. The sentences are the live product's own, with the names put right:
// test/other-reader-words.test.ts reads every page after it and finds none that is left.

import type { Elsewhere } from "../../cloud/src/aiReader.js";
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

/** How long what was erased can still be in a nightly backup (infra/azure/services/backup.bicep: gone after 35 days, and to be brought back for 14 more). */
export const BACKED_UP_DAYS = 50;
const STILL_THERE = { The: ` The nightly backups keep a deleted message for up to ${BACKED_UP_DAYS} days`, De: ` De nachtelijke back-ups bewaren een verwijderd bericht nog tot ${BACKED_UP_DAYS} dagen` } as const;

/** `backedUp`: the nightly backup is on (cloud/node-host/azure/backup.ts). `textCheck`: the second check of an invoice's text is on (cloud/node-host/azure/shield.ts). `madeUp`: the companies the owner of that sandbox says are made up, by their short names (cloud/src/pilotAgreement.ts). */
export function azureElsewhere(reader: Elsewhere["reader"], madeUp: readonly string[] = [], textCheck = false, backedUp = false, more: readonly string[] = []): () => Elsewhere {
  const it: Elsewhere = {
    reader, madeUp, ...(textCheck ? { textCheck } : {}), ...(more.length ? { more } : {}),
    named: (text) => {
      const t = text.replace(/\b(sv_|cs\.rec\.acc\.r\.)cloudflare\b/g, "$1microsoft-azure")
        .replace(KEEPS, reader ? "$1, and its AI reads the invoices until your company turns that off" : "$1").replace(BEWAART, reader ? "$1, en de AI ervan leest de facturen tot je bedrijf dat uitzet" : "$1")
        .replace(COPIES, (was) => (backedUp ? STILL_THERE[was.startsWith(" The") ? "The" : "De"] : "")).replace(KEEPER_LINE, (line, key: string, dutch?: string) => `${textCheck ? `"${key}azure-content-safety":"${CHECKS[dutch ? "nl" : "en"]}.",` : ""}${more.map((m) => `"${key}${m}":"${MORE[m]![dutch ? "nl" : "en"]}",`).join("")}${line}`).replace(/\bCloudflare\b/g, "Microsoft Azure").replace(/\bD1\b/g, "SQLite");
      return reader ? t.replace(READER, aiName("azure")).replace(/\bAnthropic\b/g, "Microsoft") : t;
    },
    backups: backedUp ? {
      en: { kind: "Backups: a copy of everything, made each night", how_long: `Up to ${BACKED_UP_DAYS} days`, then: `What was erased or deleted is still in those copies for up to ${BACKED_UP_DAYS} days, then gone. They are used only to restore after an outage`, rule: "infra/azure/services/backup.bicep" },
      nl: { kind: "Back-ups: elke nacht een kopie van alles", how_long: `Tot ${BACKED_UP_DAYS} dagen`, then: `Wat gewist of verwijderd is, staat nog tot ${BACKED_UP_DAYS} dagen in die kopieën; daarna is het weg. Ze worden alleen gebruikt om na een storing terug te zetten`, rule: "infra/azure/services/backup.bicep" },
      // infra/azure/foundation.bicep: a deleted share or container is kept for 14 days.
    } : {
      en: { kind: "Backups", how_long: "None", then: "No backup is made here yet. A store that is deleted as a whole can be brought back for 14 days", rule: "infra/azure/foundation.bicep" },
      nl: { kind: "Back-ups", how_long: "Geen", then: "Hier wordt nog geen back-up gemaakt. Een opslag die in zijn geheel wordt verwijderd, is 14 dagen terug te halen", rule: "infra/azure/foundation.bicep" },
    },
  };
  return () => it;
}
