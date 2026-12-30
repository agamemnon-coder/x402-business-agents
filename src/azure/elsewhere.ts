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

/** `madeUp`: the companies the owner of that sandbox says are made up, by their short names (cloud/src/pilotAgreement.ts). */
export function azureElsewhere(reader: Elsewhere["reader"], madeUp: readonly string[] = []): () => Elsewhere {
  const it: Elsewhere = {
    reader, madeUp,
    named: (text) => {
      const t = text.replace(/\b(sv_|cs\.rec\.acc\.r\.)cloudflare\b/g, "$1microsoft-azure")
        .replace(KEEPS, reader ? "$1, and its AI reads the invoices until your company turns that off" : "$1").replace(BEWAART, reader ? "$1, en de AI ervan leest de facturen tot je bedrijf dat uitzet" : "$1")
        .replace(COPIES, "").replace(/\bCloudflare\b/g, "Microsoft Azure").replace(/\bD1\b/g, "SQLite");
      return reader ? t.replace(READER, aiName("azure")).replace(/\bAnthropic\b/g, "Microsoft") : t;
    },
    // infra/azure/foundation.bicep: nothing writes a backup yet, and a deleted share or container is kept for 14 days.
    backups: {
      en: { kind: "Backups", how_long: "None", then: "No backup is made here yet. A store that is deleted as a whole can be brought back for 14 days", rule: "infra/azure/foundation.bicep" },
      nl: { kind: "Back-ups", how_long: "Geen", then: "Hier wordt nog geen back-up gemaakt. Een opslag die in zijn geheel wordt verwijderd, is 14 dagen terug te halen", rule: "infra/azure/foundation.bicep" },
    },
  };
  return () => it;
}
