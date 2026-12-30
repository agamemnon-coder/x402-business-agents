// What Purser's lists and pages say when it runs on somebody's own computer (../local.ts), given to the Worker and to the
// engine as their ELSEWHERE (cloud/src/aiReader.ts): nobody else keeps the data, so the sentences about Cloudflare are put
// right. The sentences are the live product's own; test/local-start.test.ts reads the pages after it and finds none left.
import type { Elsewhere } from "../../cloud/src/aiReader.js";
import { connectHere } from "./connect.js";

const RIGHT: readonly (readonly [RegExp, string])[] = [
  [/ is not tied to the EU: Cloudflare may keep it in another region\./g, " is on this computer."],
  [/, is niet aan de EU gebonden: Cloudflare kan hem in een andere regio bewaren\./g, ", staat op deze computer."],
  [/The storage they are in is encrypted by Cloudflare\./g, "They are as private as this computer's disk."],
  [/De opslag waar ze in staan is versleuteld door Cloudflare\./g, "Ze zijn zo privé als de schijf van deze computer."],
  [/Cloudflare encrypts it at rest/g, "it is as private as this computer's disk"],
  [/Cloudflare versleutelt het in opslag/g, "het is zo privé als de schijf van deze computer"],
  // Nothing here makes a backup, so nothing keeps what was deleted.
  [/ (?:The backups keep a deleted message|De back-ups bewaren een verwijderd bericht)[^"]*/g, ""],
  // The address and the token are for any AI program here, LM Studio first.
  [/Purser's address for Claude/g, "Purser's address for your AI"], [/Het adres van Purser voor Claude/g, "Het adres van Purser voor je AI"],
  [/Claude's connection with it/g, "the connection with it"], [/de koppeling van Claude ermee/gi, "de koppeling ermee"],
  [/\bCloudflare\b/g, "Purser"], [/\bD1\b/g, "SQLite"],
];
const NONE = "scripts/local.ts";

/**
 * `slug`: the one company here. Its invoices stay on the person's own computer, so no agreement with anybody is asked before
 * they are taken in.
 */
export function onThisComputer(slug: string): () => Elsewhere {
  const it: Elsewhere = {
    reader: null, own: true, madeUp: [slug], connect: connectHere,
    named: (text) => RIGHT.reduce((t, [was, is]) => t.replace(was, is), text),
    backups: {
      en: { kind: "Backups", how_long: "None", then: "No backup is made. Copy the folder yourself while Purser is stopped", rule: NONE },
      nl: { kind: "Back-ups", how_long: "Geen", then: "Er wordt geen back-up gemaakt. Kopieer de map zelf terwijl Purser uit staat", rule: NONE },
    },
  };
  return () => it;
}
