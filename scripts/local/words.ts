// What Purser's lists and pages say when it runs on somebody's own computer (../local.ts), given to the Worker and to the
// engine as their ELSEWHERE (cloud/src/aiReader.ts): nobody else keeps the data and no company's AI reads it, so the
// sentences about Cloudflare and Claude are put right. The sentences are the live product's own; test/local-start.test.ts reads the pages after it and finds none left.
import type { Elsewhere } from "../../cloud/src/aiReader.js";
import { READER } from "../../src/azure/elsewhere.js";
import { aiName } from "../../src/lib/readBy.js";
import { askWith } from "./ai/ask.js";
import type { LocalReader } from "./ai/reader.js";
import type { LocalAi } from "./ai/turn.js";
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
  // Whose AI answers in Ask Purser, and where the question goes: nowhere (cloud/src/ask/page.ts).
  [/If Claude is on for your company, your question[^"]*?nothing is sent\./g, "A model you chose answers on this computer; without one, Purser's code answers. Nothing leaves this computer."],
  [/Staat Claude aan voor je bedrijf, dan gaan je vraag[^"]*?niets verstuurd\./g, "Een model dat je zelf koos antwoordt, op deze computer; zonder model antwoordt de code van Purser. Er gaat niets van deze computer af."],
  [/Your question and any file are sent to Anthropic \(Claude\)[^"]*?real invoices\./g, "A model on this computer answers. Nothing leaves this computer."],
  [/Je vraag en een eventueel bestand gaan naar Anthropic \(Claude\)[^"]*?echte facturen\./g, "Een model op deze computer antwoordt. Er gaat niets van deze computer af."],
  [/an AI \(Claude, made by Anthropic\)/g, "an AI on this computer"], [/een AI \(Claude, gemaakt door Anthropic\)/g, "een AI op deze computer"],
  // Then every other sentence in which Claude is the one that reads, is asked or answers. The name of the model stands beside it.
  [/The dollars are Anthropic's list price of \{day\}\. This is what Claude costs\./g, "A model on your own computer costs nothing here."], [/De dollars zijn de lijstprijs van Anthropic van \{day\}\. Dit is wat Claude kost\./g, "Een model op je eigen computer kost hier niets."],
  [/Claude · live/g, "AI · live"], [/answered · Claude/g, "answered · AI"], [/Claude's antwoord/g, "Het antwoord van de AI"], [/\bClaude \((?:Anthropic|Haiku)\)/g, aiName("own")], [READER, aiName("own")],
  [/(nothing|goes|sent) to Anthropic/g, "$1 to another company"], [/(niets|factuurtekst) naar Anthropic/g, "$1 naar een ander bedrijf"],
  // How the pages draw what a reader of its own wrote in the log: as they draw Claude's (src/ui/engineEvents.ts).
  [/\/\^azure\\\.\//g, "/^(?:azure|own_ai)\\./"],
  // Nobody here is in a pilot: the first page says what this is.
  [/Welcome to your pilot/g, "Welcome to Purser"], [/Welkom bij je pilot/g, "Welkom bij Purser"], [/Open my pilot/g, "Open Purser"], [/Open mijn pilot/g, "Open Purser"], [/"pass":"Purser[ -]pilot"/g, '"pass":"Purser"'],
  [/Purser counts the steps you take here, to see whether the pilot works\. No names, suppliers or amounts\./g, "Everything you do here stays on this computer."],
  [/Purser telt welke stappen je hier zet, om te zien of de pilot werkt\. Zonder namen, leveranciers of bedragen\./g, "Alles wat je hier doet blijft op deze computer."],
  [/A pilot never pays a real bank account/g, "Purser on your own computer never pays a real account"], [/Een pilot betaalt nooit een echte rekening/g, "Purser op je eigen computer betaalt nooit een echte rekening"],
  [/None of them can approve a payment, and the pilot needs none\./g, "None of them can approve a payment, and you need none to begin."], [/Geen ervan keurt een betaling goed, en de pilot heeft ze niet nodig\./g, "Geen ervan keurt een betaling goed, en je hebt er geen nodig om te beginnen."],
  // So its page is not in the menu, and the page for one's AI is named after that (cloud/src/consoleShell.ts tabName and the line on top).
  [/show\('pilot',[^)]*\)/g, "show('pilot',false)"], [/function tabName\(k\)\{/g, "$&if(k==='claude')return NL?'Je AI':'Your AI';"], [/t\('cs\.cx\.own'\):sub\)/g, "t('cs.cx.own'):sub==='claude'?tabName(sub):sub)"],
  [/"claude":"Claude","cl_h":"Claude and your AI"/g, '"claude":"Your AI","cl_h":"Your AI"'], [/"claude":"Claude","cl_h":"Claude en je AI"/g, '"claude":"Je AI","cl_h":"Je AI"'],
  [/\bCloudflare\b/g, "Purser"], [/\bD1\b/g, "SQLite"],
];
const NONE = "scripts/local.ts";

/**
 * `slug`: the one company here. Its invoices stay on the person's own computer, so no agreement with anybody is asked before
 * they are taken in. `own`: the way to the model the person chose, or chooses later (./ai/).
 */
export function onThisComputer(slug: string, own: { ai: LocalAi; reader: LocalReader }): () => Elsewhere {
  const model = askWith(own.ai);
  const it: Elsewhere = {
    // Always this one, on or off: whether it is asked anything is the person's choice, which it looks at each time.
    reader: Object.assign(() => { throw new Error("it brings its own access"); }, { access: own.reader.access }), own: true, madeUp: [slug], connect: connectHere,
    get ask() { return own.ai.chosen ? model : undefined; },
    named: (text) => RIGHT.reduce((t, [was, is]) => t.replace(was, is), text),
    backups: {
      en: { kind: "Backups", how_long: "None", then: "No backup is made. Copy the folder yourself while Purser is stopped", rule: NONE },
      nl: { kind: "Back-ups", how_long: "Geen", then: "Er wordt geen back-up gemaakt. Kopieer de map zelf terwijl Purser uit staat", rule: NONE },
    },
  };
  return () => it;
}
