// What Purser's own code writes in English and the console shows, in Dutch (27 Nov, the owner: English first, Dutch
// second; with Nederlands chosen the console shows no English). The console's own words live in the catalogue
// (src/ui/i18n.ts) and the per-file word tables; this file holds the rest: the sentences the API returns (the activity
// feed, the agents' records and roster, the connections catalogue, the partner rails, the authority map, the recorded
// negotiation, the tokenisation records, a gateway's reason) and the demo company's own lines.
//
// Two kinds, both sent to the page in the Dutch catalogue only (cloud/src/console.ts):
//   NL_EXACT     a whole English string and its Dutch; built from the sources' own constants where it can be, so a
//                changed English sentence is a missing Dutch one (test/cloud-console-nl.test.ts), never a wrong one
//   NL_PATTERNS  a template's pattern and its Dutch, first match wins; ⟦$1⟧ in the Dutch puts that part through the
//                same translation again (a proposal's kind, a reason, a detail)
// The page translates what it reads from a few read-only GETs (NL_DATA_PATHS) as it arrives, and an error's words
// always. A name, a code, an id or an amount is never in here, so it stays as it is. The API stays English.

import { PERSON_UNREAD } from "./sameBill.js";
import { BOOK_CODES_NL } from "./consoleBookCodes.js";
import { BOOK_FILES_NL } from "./consoleBookFiles.js";
import { CREDIT_NL } from "./consoleCredit.js";
import { NO_DECISION, NO_PROPOSAL } from "../../src/lib/noProposal.js";
import { ORDERS_NL } from "./consoleOrders.js";
import { ACCOUNT_DIFFERS_NL } from "./consoleBatchOut.js";
import { STOPPED_NL } from "./consoleStopped.js";
import { IN_BATCH_NL } from "./afterSign.js";
import { AGENT_DISPLAY, AP_AGENT_DISPLAY } from "../../src/config/brand.js";
import { MCC_WORDS } from "../../src/config/policy.js";
import { RAIL_LABELS } from "../../src/money/registerShape.js";
import { MESSAGES } from "../../src/ui/i18n.js";
import { CATEGORY_WORDS, OUTCOME_WORDS, type Category, type Outcome } from "../../src/learning/precedent.js";
import { RULES, type RuleId } from "../../src/negotiate/rails.js";
import RUN from "../../docs/runs/2026-11-20-partner-rails.json" with { type: "json" };
import VIC from "../../docs/runs/2026-11-14-vic-5.json" with { type: "json" };
import { CLOSED_FORMATS } from "../../src/lib/closedFormats.js";
import { FILE_REFUSED } from "../../src/lib/fileRefusal.js";
import { STOP_WORDS } from "../../src/lib/stopWords.js";
import { MODEL_STOPPED } from "../../src/lib/modelStoppedWords.js";
import { LAST_DEVICE_BOUND_KEY, NO_DEVICE_BOUND_KEY, SYNCED_VOUCHES_NOT } from "../../src/policy/deviceBoundWords.js";
import { ROSTER } from "./agentRoster.js";
import { ASK_WHERE } from "./pilot.js";
import { AGREEMENT_DRAFT, AGREEMENT_MISSING, AGREEMENT_WITHDRAWN, LEAK_CONTACT_MISSING, TRANSFER_MISSING } from "./pilotAgreement.js";
import { FROZEN_ACCOUNT_WORDS, FROZEN_WORDS } from "./platformFreeze.js";
import { connectionsCatalogue } from "./connections.js";
import { AGENT_CAN, AGENT_ROLE, type PaperAgent } from "./consoleData.js";

// ---- The agents: their names, roles and jobs ----------------------------------------------------------------------

/** Each agent's name in Dutch, by its id (the roster's, the records' and the brand's names are the same English). */
export const AGENT_NAMES_NL: Readonly<Record<string, string>> = {
  sourcing: "Inkoopagent", support: "Supportagent", treasury: "Treasury-agent", checker: "Controleagent", payer: "Betaalagent",
  dispute_desk: "Geschillendesk", x402_desk: "Datadesk via x402", controller: "Controller-agent", books: "Boekhoudagent",
};
/** In a sentence ("the sourcing agent's token"): the same names, lower case. */
const agentNl = (id: string) => (AGENT_NAMES_NL[id] ?? id).toLowerCase();

/** The roster's words in Dutch (cloud/src/agentRoster.ts), by id. */
export const ROSTER_NL: Readonly<Record<string, { role: string; job: string; model_note: string; limit: string; see?: string }>> = {
  sourcing: {
    role: "Inkoop en onderhandeling",
    job: "Koopt per vraag actuele voorraadchecks bij Stockline via x402, kiest voor elke aankoop de rail en vangt een prijsverhoging van een leverancier op. Onderhandelt ook over korting voor vroeg betalen met de agent van een leverancier.",
    model_note: "Haiku stelt voor; de code controleert elke voorwaarde, rail en elk bedrag voordat er iets betaald wordt",
    limit: "Zijn mandaat op Alta begrenst elke aankoop en zijn budget; zijn Airwallex-kaart draagt de limieten van de CFO",
    see: "Bekijk een onderhandeling",
  },
  checker: {
    role: "Crediteuren: de controle",
    job: "Beslist wat er met elke leveranciersfactuur gebeurt: betalen, de CFO vragen, vasthouden of afwijzen. De eigen controles van de code kunnen dat alleen strenger maken.",
    model_note: "Haiku beslist met zijn tools; een bevinding van de controles van de code houdt de factuur vast, wat hij ook zegt",
    limit: "Betaalt niets; boven de limieten van de CFO wacht een factuur op Face ID",
  },
  payer: {
    role: "Crediteuren: het betaalplan",
    job: "Stelt voor hoe en wanneer een gecontroleerde factuur betaald wordt: de rail, de dag en de valuta waaruit betaald wordt.",
    model_note: "Haiku stelt voor op het eigen plan van de engine; de code houdt tegen wat een ondergrens van de treasury doorbreekt",
    limit: "Betaalt nooit zelf: de CFO tekent de exacte voorwaarden met Face ID",
  },
  treasury: {
    role: "Treasury",
    job: "Houdt de uitgaven bij, verdeelt de mandaten van de agents opnieuw na een prijsverhoging, boekt definitieve opbrengsten over naar Airwallex en betaalt de licentie in EUR, met advies over wanneer te betalen.",
    model_note: "Opus maakt het plan en kiest het moment; de code controleert het, en bij een weigering neemt het vaste plan van de code het over",
    limit: "Er verandert niets op de chain of bij Airwallex tot de CFO het goedkeurt met Face ID",
  },
  support: {
    role: "Geschillen met klanten",
    job: "Handelt het geschil van een klant af: controleert elke bestelling op de chain en elke geleverde voorraadcheck tegen de correctie van de leverancier, betaalt de verkeerde terug en stuurt de rest met zijn advies naar de CFO.",
    model_note: "Sonnet leest en adviseert; de code bewaakt elke terugbetaling en betaalt alleen naar de eigen rekening van de klant",
    limit: "Betaalt terug binnen de automatische limieten van de CFO; daarboven wacht de terugbetaling op Face ID",
  },
  dispute_desk: {
    role: "Geschillendesk van de verkoper",
    job: "Als een klant een aankoop van een agent betwist, beslist hij op wat Northwind kan bewijzen: de getekende bestelling, de betaling op de chain gecontroleerd tegen het mandaat, de afwikkeling en de geleverde data.",
    model_note: "De code beslist; Opus legt het besluit uit aan de hand van het bewijs",
    limit: "Een terugbetaling boven de limieten van de CFO wacht op Face ID, net als elke andere",
  },
  x402_desk: {
    role: "Verkoper en koper van data",
    job: "Verkoopt per x402-betaling één actuele voorraadcheck aan de agents van andere bedrijven, elk met een getekende bestelling, en koopt dezelfde check in bij Stockline via het mandaat van de inkoopagent. Wordt de inkoop geweigerd, dan betaalt de klant niets.",
    model_note: "Alleen code: geen model beslist over een verkoop",
    limit: "Een verkoop telt pas als de betaling is afgewikkeld; de inkoop blijft binnen het inkoopmandaat",
  },
  controller: {
    role: "Maandafsluiting",
    job: "Beoordeelt de leveranciersfacturen van de maand in het opgeslagen grootboek en stelt tegenboekingen of btw-correcties voor, elk berekend door de code.",
    model_note: "Sonnet stelt voor met tools die alleen lezen; alleen de goedkeuring van een mens boekt iets",
    limit: "USD 0.40 en drie minuten per run; boekt zelf niets",
  },
  books: {
    role: "Vragen over de boeken",
    job: "Beantwoordt de vragen van de CFO over de boeken in woorden, met cijfers die de code controleert tegen de grootboekregels die hij aanhaalt.",
    model_note: "Sonnet zoekt met tools die alleen lezen; de code controleert elk cijfer dat hij aanhaalt",
    limit: "USD 0.25 en twee minuten per vraag; boekt, betaalt en stelt niets voor",
  },
};

/**
 * The reader, the second reader and the Coder, who hold no card (./agentRoster.ts PAPER_ROSTER): all their words. The Agents page
 * brings them itself (./agentWallet.ts PAPERS), so they are not in the dictionary that every page loads first.
 */
export const PAPER_NL: Readonly<Record<PaperAgent, { name: string; role: string; job: string; model_note: string; limit: string; did: string; may: string[]; may_not: string[] }>> = {
  reader: {
    name: "Lezer", role: "Crediteuren: het lezen",
    job: "Leest elke factuur die binnenkomt.",
    model_note: "Haiku leest; de code houdt elke lezing naast het document, en wat niet klopt leest een sterker model opnieuw",
    limit: "Leest alleen: hij beslist niets en betaalt niets",
    did: "Las een factuur", may: ["Lezen wat er op een factuur staat"], may_not: ["Een lezing laten gebruiken die niet met het document klopt", "Iets betalen"],
  },
  second_reader: {
    name: "Tweede lezer", role: "Crediteuren: een scan, nog eens gelezen",
    job: "Leest een scan nog een keer, met een ander model.",
    model_note: "Sonnet leest dezelfde pagina en ziet de eerste lezing niet; de code vergelijkt de twee",
    limit: "Een verschil lost nooit een model op: iemand kijkt op de pagina",
    did: "Las een scan nog een keer", may: ["Een scan nog een keer lezen, zonder de eerste lezing te zien"], may_not: ["Beslissen welke van twee lezingen klopt", "Iets betalen"],
  },
  coder: {
    name: "Boeker", role: "Crediteuren: de boeking",
    job: "Kiest de grootboekrekening en de btw, en onthoudt hoe jij boekte.",
    model_note: "Haiku kiest; de code weigert een rekening of btw-code die niet bij de factuur past",
    limit: "Boekt niets dat niet tot op de cent optelt tot de factuur",
    did: "Koos een grootboekrekening", may: ["De grootboekrekening en de btw van een factuur kiezen"], may_not: ["Iets boeken dat niet optelt tot de factuur", "Iets betalen"],
  },
  caseworker: {
    name: "Dossierwerker", role: "Crediteuren: een factuur die wacht",
    job: "Zoekt uit waarom een factuur wacht en wat de volgende stap is. Eerst met de eigen regels van Purser, en alleen met AI waar die het niet weten.",
    model_note: "Haiku wijst een order of factuur uit een lijst aan; de code zoekt die op en schrijft zelf elk woord en elk bedrag",
    limit: "Stelt één stap voor en doet er zelf geen: een mens drukt",
    did: "Zocht een factuur uit die wacht", may: ["Zeggen wat een factuur die wacht nodig heeft: één stap, met waar die op rust"], may_not: ["Die stap zelf doen: een mens drukt", "Kijken naar een factuur die wacht om fraude, de rekening of de afzender", "Iets betalen"],
  },
};

/** What each agent does, as the company's records say it (src/config/brand.ts), by id. */
const JOB_NL: Readonly<Record<string, string>> = {
  sourcing: "koopt per vraag data in (actuele voorraadchecks bij de magazijn-API) en betaalt de magazijnsoftware",
  support: "betaalt klanten terug als een geschil terecht is en betaalt de helpdesksoftware",
  treasury: "houdt de uitgaven bij, boekt definitieve opbrengsten over naar Airwallex en betaalt de maandelijkse licentie in EUR (Airwallex FX en SWIFT, na de Face ID van de CFO)",
  checker: "beslist wat er met elke leveranciersfactuur gebeurt: betalen, de CFO vragen, vasthouden of afwijzen; de eigen controles van de code kunnen dat alleen strenger maken",
  payer: "stelt voor hoe en wanneer een gecontroleerde factuur betaald wordt: de rail, de dag en de valuta; de code houdt tegen wat een ondergrens doorbreekt, en de CFO tekent de exacte voorwaarden",
};

/** What each agent may and may not do (cloud/src/consoleData.ts AGENT_CAN), in the same order. */
const CAN_NL: Readonly<Record<string, { may: string[]; may_not: string[] }>> = {
  sourcing: { may: ["Data en de magazijnsoftware kopen met de eigen kaart, binnen de limieten", "De CFO om een hogere limiet vragen"], may_not: ["Zijn eigen limiet verhogen", "Een leveranciersfactuur betalen", "Een winkel buiten de categorieën van zijn kaart betalen"] },
  support: { may: ["Klanten terugbetalen als een geschil terecht is", "De helpdesksoftware betalen met de eigen kaart, binnen de limieten"], may_not: ["Zijn eigen limiet verhogen", "Een leveranciersfactuur betalen", "Een winkel buiten de categorieën van zijn kaart betalen"] },
  treasury: { may: ["De uitgaven bijhouden en definitieve opbrengsten overboeken naar Airwallex", "De betaling van een leveranciersfactuur voorstellen aan de CFO", "Kleine softwarekosten betalen met de eigen kaart, binnen de limieten"], may_not: ["Een leveranciersfactuur betalen zonder de Face ID van de CFO op de exacte voorwaarden", "Een limiet of het beleid wijzigen", "Een leverancier toevoegen"] },
  checker: { may: ["Beslissen wat er met elke leveranciersfactuur gebeurt: betalen, de CFO vragen, vasthouden of afwijzen"], may_not: ["De eigen controles van de code versoepelen (hij kan ze alleen strenger maken)", "Iets betalen"] },
  payer: { may: ["Voorstellen hoe en wanneer een gecontroleerde factuur betaald wordt: rail, dag en valuta"], may_not: ["Betalen zonder de Face ID van de CFO op de exacte voorwaarden", "Een ondergrens van de treasury doorbreken"] },
};
const ROLE_NL: Readonly<Record<string, string>> = { sourcing: "Inkoop", support: "Support", treasury: "Treasury", checker: "Crediteuren (controle)", payer: "Crediteuren (betaling)" };

// ---- The connections catalogue (cloud/src/connections.ts), by id ---------------------------------------------------

/** Each connection's name (where it is more than a product's own name), what it does and what a company needs, in Dutch. */
export const CONNECTIONS_NL: Readonly<Record<string, { name?: string; what: string; needs: string }>> = {
  airwallex: { what: "Betaalt je leveranciers. Boven je limiet pas na je Face ID.", needs: "Purser moet eerst zijn app aanmelden bij Airwallex. Daarna koppel je je eigen rekening. Tot dan betaalt Purser vanaf een eigen testrekening, met testgeld." },
  alta: { name: "Alta (voorheen Metal)", what: "Zet de bestedingslimiet van elke agent op een openbaar testnetwerk. Een wijziging vraagt twee passkeys.", needs: "Je draait Purser op je eigen computer, met een toegangsadres van Alta en een wallet per agent. Alleen testgeld." },
  "visa-airi": { what: "Een agent betaalt één aankoop met een Visa-testkaart. Boven je limiet wacht hij op je Face ID.", needs: "Je draait Purser op je eigen computer, met een testrekening van Airwallex en de testkaart van Airi, de wallet van Airwallex." },
  "agent-api": { name: "Agent-API op de runner (lokale MCP)", what: "Een AI-agent van buiten vraagt een bedrijfskaart aan en betaalt ermee. Jij keurt elke kaart en elke hogere limiet goed met Face ID.", needs: "Je draait Purser op je eigen computer, met een testrekening van Airwallex, en geeft de agent een naam." },
  t0: { name: "T:0 (extern grootboek)", what: "Kopieert de journaalposten van Purser naar T:0, een tweede grootboek, en vergelijkt de twee per rekening. Er wordt niets betaald.", needs: "Je draait Purser op je eigen computer met een sleutel van T:0. Je verstuurt de posten en leest daarna de vergelijking." },
  mcp: { name: "MCP-server (koppel elke AI)", what: "Claude, ChatGPT of een andere AI-app leest je boeken en beantwoordt je vragen. Goedkeuren of betalen kan hij nooit.", needs: "Je maakt een token bij Koppel je AI. Daarna plak je het adres van Purser en het token in je AI-app." },
  claude: { what: "Claude leest je boeken en beantwoordt je vragen.", needs: "Je maakt een token bij Koppel je AI. In Claude open je Instellingen, Connectors, Aangepaste connector toevoegen. Plak het adres van Purser en daarna je token." },
  chatgpt: { what: "ChatGPT leest je boeken en beantwoordt je vragen.", needs: "Je maakt een token bij Koppel je AI. In ChatGPT voeg je het adres van Purser toe en log je in met het token. Elke stap staat bij Instellen per AI." },
  cursor: { what: "Cursor, een code-editor, leest je boeken.", needs: "Je maakt een token bij Koppel je AI. Druk daarna op Add to Cursor bij Instellen per AI en log in met het token." },
  vscode: { what: "VS Code, een code-editor, leest je boeken via GitHub Copilot.", needs: "Je maakt een token bij Koppel je AI. Druk daarna op Add to VS Code bij Instellen per AI en log in met het token." },
  gemini: { what: "Gemini van Google leest je boeken vanaf de opdrachtregel.", needs: "Je maakt een token bij Koppel je AI. Kopieer daarna de regel voor Gemini bij Instellen per AI, zet je token erin en voer hem uit." },
  windsurf: { what: "Windsurf, een code-editor, leest je boeken.", needs: "Je maakt een token bij Koppel je AI. Kopieer daarna de instellingen voor Windsurf bij Instellen per AI en zet je token erin." },
  "ms-copilot": { what: "Een Copilot-agent die je zelf bouwt, leest je boeken in Microsoft 365 en Teams.", needs: "Je maakt een token bij Koppel je AI. In Copilot Studio voeg je Purser toe als tool en log je in met het token." },
  "gh-copilot": { name: "GitHub Copilot (cloud-agent en CLI)", what: "GitHub Copilot leest je boeken terwijl je ontwikkelaars werken.", needs: "Je maakt een token bij Koppel je AI. Je ontwikkelaar voegt het toe aan GitHub, met de instellingen van Instellen per AI." },
  lechat: { what: "Le Chat, de assistent van Mistral, leest je boeken.", needs: "Je maakt een token bij Koppel je AI. Je beheerder van Le Chat voegt het adres van Purser toe als connector en logt in met het token." },
  "awx-codemode": { name: "Airwallex-sandbox, alleen lezen (Code Mode MCP)", what: "Een AI-app zoekt saldi, overboekingen, koersen en kaarten op in de testrekening van Purser bij Airwallex. Wijzigen kan hij niets.", needs: "Je maakt een token bij Koppel je AI. Daarna plak je het token en het Airwallex-adres dat daar staat in je AI-app." },
  rest: { name: "Lees-API (REST) en de OpenAPI", what: "Je eigen software, of die van je boekhouder, leest je facturen, leveranciers, betalingen en grootboek. Wijzigen kan hij niets.", needs: "Je maakt een sleutel die alleen mag lezen, bij Instellingen, API-sleutels. Een ontwikkelaar koppelt de software met de handleiding." },
  webhook: { what: "Purser meldt je software dat een betaling wacht, dat er betaald is of dat de boeken sluiten, en stuurt zijn waarschuwingen.", needs: "Je vult een eigen webadres in. Purser toont één keer een geheim; je ontwikkelaar controleert daarmee elk bericht." },
  sdks: { name: "TypeScript- en Python-SDK's", what: "Kant-en-klare code in TypeScript en Python die je gegevens leest en betalingen voorstelt. Goedkeuren kan de code niet.", needs: "Je maakt een sleutel bij Instellingen, API-sleutels. Je ontwikkelaar zet de code in je software." },
  a2a: { what: "Een openbare kaart die andere AI-agents vertelt wat Purser kan lezen en voorstellen.", needs: "Je doet niets: Purser zet de kaart zelf online." },
  "zapier-make": { name: "Zapier en Make (HTTP-modules)", what: "Recepten waarmee Zapier of Make je facturen leest en betalingen voorstelt. Goedkeuren kunnen ze nooit.", needs: "Je maakt een sleutel die mag lezen en voorstellen, bij Instellingen, API-sleutels. Daarna volg je het recept in de handleiding." },
  n8n: { name: "n8n-node", what: "Een kant-en-klaar blok voor n8n dat je facturen leest en betalingen voorstelt. Goedkeuren kan het niet.", needs: "Je installeert het blok van Purser in n8n, bij Settings, Community Nodes. Daarna geef je het een sleutel die mag lezen en voorstellen." },
  "power-automate": { name: "Power Automate (eigen connector)", what: "Je flows horen wanneer een betaling wacht of een factuur is tegengehouden, en leveren bestanden aan. Goedkeuren kunnen ze nooit.", needs: "Je hebt Microsofts premiumlicentie nodig. Maak een sleutel bij Instellingen, API-sleutels, en volg de handleiding." },
  "xero-csv": { what: "Je inkoopfacturen en journaalposten als bestanden, in de kolommen die Xero importeert.", needs: "Je downloadt een bestand in Purser, bij Boeken, en importeert het in Xero. Controleer de eerste keer de btw-codes." },
  "xero-runner": { what: "Stuurt je leveranciers en journaalposten naar Xero. De posten komen aan als concept, zodat je boekhouder ze controleert.", needs: "Je meldt je eigen app aan bij Xero en draait Purser op je eigen computer. Elke stap staat in de handleiding." },
  "quickbooks-csv": { what: "Je inkoopfacturen als bestand, in de kolommen die QuickBooks vraagt.", needs: "Je downloadt een bestand in Purser, bij Boeken, en importeert het in QuickBooks. Controleer de eerste keer de btw-codes." },
  "exact-csv": { what: "Je inkoopboekingen en memoriaalboekingen als bestanden, in de kolommen van de import van Exact.", needs: "Je downloadt een bestand in Purser, bij Boeken, en importeert het in Exact. Controleer de eerste keer de btw-codes." },
  exact: { what: "Stuurt de facturen die je klaarzet om te betalen naar je eigen Exact Online.", needs: "Purser moet eerst zijn app aanmelden bij Exact. Daarna druk je op Koppel Exact Online, log je in, geef je toestemming en draai je Purser op je eigen computer." },
  xero: { name: "Xero-facturen (gekoppeld in Purser Cloud)", what: "Stuurt je inkoopfacturen als concept naar Xero. Purser keurt daar nooit een factuur goed en betaalt er nooit een.", needs: "Purser moet eerst zijn app aanmelden bij Xero. Daarna druk je op Koppel Xero, kies je je organisatie, stuur je de facturen en controleer je ze daar." },
  quickbooks: { what: "Stuurt je inkoopfacturen rechtstreeks naar QuickBooks Online. Gepland, niet gebouwd.", needs: "Je gebruikt tot dan het bestand: download het in Purser, bij Boeken, en importeer het in QuickBooks." },
  moneybird: { what: "Stuurt de facturen die je klaarzet om te betalen naar Moneybird, met hun pdf en betaling.", needs: "Je maakt een sleutel in Moneybird en draait Purser op je eigen computer. Koppelen zonder sleutel kan zodra Purser zijn app bij Moneybird aanmeldt." },
  "bc-odoo": { name: "Business Central en Odoo (API)", what: "Stuurt je leveranciers, inkoopfacturen en journaalposten naar Business Central of Odoo.", needs: "Je draait Purser op je eigen computer, met toegang tot je systeem. Eerst doe je een proefrun: die toont wat er verstuurd zou worden en verstuurt niets." },
  "peppol-ubl": { name: "Peppol-facturen (UBL, BIS Billing 3.0)", what: "Leest een Peppol-factuur of -creditnota uit het bestand en controleert die als een pdf.", needs: "Je voegt het bestand toe in Purser, of mailt het naar je factuuradres. Purser heeft er nog nooit een ontvangen via het Peppol-netwerk." },
  iso20022: { what: "Schrijft één betaalde factuur als een standaard bankbericht. Geen bank heeft het verstuurd: je eigen systemen lezen ermee wat er betaald is.", needs: "Je draait Purser op je eigen computer en geeft het commando uit de handleiding." },
  "slack-teams": { name: "Berichten in Slack en Microsoft Teams", what: "Plaatst een bericht in je kanaal als een betaling wacht, als er betaald is of als de boeken sluiten. Goedkeuren kan daar niemand.", needs: "Je maakt een webhook in Slack of Teams, plakt die in Purser bij Slack en Teams en drukt op Stuur een test." },
  inbox: { name: "Facturen per e-mail (doorgestuurd uit Gmail of Outlook)", what: "Leest de pdf's en e-facturen die je doorstuurt uit Gmail of Outlook. Is de afzender niet te controleren, dan kijkt eerst een mens.", needs: "Purser moet eerst zijn mailadres instellen. Daarna kopieer je je eigen adres bij Instellingen en maak je een doorstuurregel." },
  "sign-in": { name: "Inloggen met Google, Microsoft, GitHub en Apple", what: "Je logt in met een account dat je al hebt, alleen om te lezen. Goedkeuren vraagt nog steeds je passkey.", needs: "Purser moet zich eerst aanmelden bij Google, Microsoft, GitHub en Apple. Daarna koppelt iedereen het eigen account bij Instellingen, met de passkey." },
  alerts: { name: "Goedkeuringsmeldingen (e-mail, Slack, Teams)", what: "Meldt dat een betaling wacht: hoeveel, aan wie, waarom en waar je kijkt. Goedkeuren vanuit een melding kan niemand.", needs: "Je kiest bij Meldingen wie het hoort. Voor e-mail moet Purser eerst zijn dienst instellen." },
  workplace: { name: "Google Workspace en Microsoft 365", what: "Haalt facturen op uit Gmail, Google Drive, Outlook en OneDrive en schrijft een lijst naar Google Sheets.", needs: "Je meldt je eigen app aan bij Google of Microsoft en draait Purser op je eigen computer. Elke stap staat in de handleiding." },
  export: { name: "Volledige export", what: "Alles wat Purser van je bedrijf bewaart, als bestanden.", needs: "Je downloadt het als eigenaar, bij Instellingen, Je gegevens." },
  "peppol-network": { name: "Peppol-netwerk (een Access Point)", what: "Facturen die rechtstreeks via het Peppol-netwerk bij Purser komen, niet als bestand dat je toevoegt.", needs: "Je moet eerst een gecertificeerde Peppol-aanbieder kiezen en je daar aanmelden. Purser heeft de koppeling nog niet gebouwd." },
};
const CX_RULE_NL = "Elke koppeling leest, meldt of exporteert. Geen enkele verplaatst geld, keurt een betaling goed, wijzigt een limiet of schrijft in de boeken van Purser; een boekhoudpakket krijgt concepten of boekingen die iemand daar controleert. Elke betaling vraagt de Face ID van de CFO in Purser Cloud.";
const CX_MONEY_RULE_NL = "Geld gaat alleen hierover, en alleen binnen de limieten die de CFO tekende of na de Face ID van de CFO op de exacte voorwaarden. Alleen testgeld: sandboxes en een testnet.";

// ---- Words of the learning (src/learning/precedent.ts), the negotiation's rails and the merchant categories ------------

const CATEGORY_NL: Readonly<Record<Category, string>> = { supplier_payment: "leveranciersbetaling", card_raise: "verhoging van de kaartlimiet", card_purchase: "kaartaankoop", invoice_check: "factuurcontrole", other: "ander voorstel" };
const OUTCOME_NL: Readonly<Record<Outcome, string>> = {
  signed: "de CFO tekende het", rejected: "de CFO wees het af", expired: "niemand tekende het voordat het verliep",
  overridden: "de controles van Purser maakten het besluit strenger", refused: "het slot van de kaart weigerde het", waiting: "wacht nog",
};
const RULES_NL: Readonly<Record<RuleId, string>> = {
  max_amount: "Het beleid van de CFO: de inkoopagent betaalt hoogstens het totaal van de factuur.",
  pay_by_window: "Het beleid van de CFO: niet eerder betalen dan vandaag en niet later dan de vervaldatum van de factuur.",
  invoice_only: "Het beleid van de CFO: niets buiten de factuur (dezelfde factuur, dezelfde valuta, geen extra regels of kosten).",
  payee_unchanged: "Het beleid van de CFO: de bankgegevens van de begunstigde blijven die in de administratie. In een onderhandeling wordt nooit een nieuwe rekening afgesproken.",
};
const MCC_NL: Readonly<Record<string, string>> = { "5734": "Software", "7372": "Softwarediensten", "7311": "Advertenties", "5192": "Boeken en rapporten", "4511": "Luchtvaart", "7011": "Hotels", "4112": "Treinen", "8931": "Boekhouding" };

// ---- The partner rails' recorded run (docs/runs/2026-11-20-partner-rails.json), by its keys --------------------------

const RUN_WHAT_NL: Readonly<Record<string, string>> = {
  a: "het token van de inkoopagent betaalt Packwise EUR 1.00 (magazijnsoftware, MCC 5734)",
  b: "het token van de supportagent betaalt Replyhub EUR 1.25 (helpdesksoftware, MCC 7372)",
  c: "de betaalagent betaalt Stockline Data GmbH EUR 1.00 met een Airwallex-overboeking, binnen de limiet van de CFO om zelf te betalen",
  d: "de inkoopagent betaalt Stockline 0.05 test-USD op het Alta-testnet onder zijn eigen mandaat",
  e: "het token van de supportagent, EUR 60.01: boven zijn EUR 60.00 per aankoop",
  f: "het token van de supportagent bij een winkel in magazijnsoftware (MCC 5734): niet zijn categorie",
  g: "het token van de supportagent nadat de agent was ingetrokken, EUR 1.25 binnen het oude mandaat",
  h: "het kaartnummer van de supportagent rechtstreeks belast, zonder het token (EUR 1.25): de kaart is bevroren bij Airwallex",
};

// ---- Everything else Purser's code writes whole ---------------------------------------------------------------------

const SENTENCES: Readonly<Record<string, string>> = {
  // The activity feed's who (cloud/src/dashboard.ts) and the spend's labels.
  "The CFO": "De CFO", "Purser's code": "De code van Purser", "Other": "Overig",
  "Supplier invoices, CFO-approved": "Leveranciersfacturen, goedgekeurd door de CFO", "Supplier invoices, paid by Purser within the limit": "Leveranciersfacturen, betaald door Purser binnen de limiet",
  // Why a card declined (dashboard.ts reasonWords).
  "over the card's limit": "boven de limiet van de kaart", "a merchant category this card may not pay": "een winkelcategorie die deze kaart niet mag betalen",
  // A proposal's kind, as the feed says it.
  "invoice payment": "factuurbetaling", "supplier payment": "leveranciersbetaling", "policy change": "beleidswijziging", "payee change": "wijziging van een begunstigde",
  "payee add": "nieuwe begunstigde", "task card": "taakkaart", "mandate replace": "nieuw mandaat", "quarantine release": "vrijgave uit quarantaine",
  "convert shortfall": "omwisseling voor een tekort", "pay from eur": "betaling uit EUR", "pay alone": "zelf betalen", "agent purchase": "aankoop door een agent",
  // The agents' records (cloud/src/consoleData.ts).
  "Purser's code (fallback: no model answered)": "De code van Purser (terugval: geen model antwoordde)",
  "Pausing or revoking an agent is the CFO's decision, signed with Face ID on the company's runner; this view shows the state its records report.": "Een agent pauzeren of intrekken is de beslissing van de CFO, getekend met Face ID op de runner van het bedrijf. Deze weergave toont de stand die de administratie meldt.",
  // Tokenisation (cloud/src/consoleData.ts tokenisation, the records' own labels).
  "prototype": "prototype", "test money": "testgeld", "financier simulated": "financier nagebootst", "Alta testnet": "Alta-testnet",
  "Minted": "Gemunt", "Offered": "Aangeboden", "Financed": "Gefinancierd", "Debtor approved": "Debiteur akkoord", "Settled and burned": "Voldaan en verbrand",
  "Minted to the creditor": "Gemunt voor de crediteur", "Financed: offered, approved and accepted by the financier": "Gefinancierd: aangeboden, goedgekeurd en aanvaard door de financier",
  "Settled by the debtor: face value to the holder, token burned": "Voldaan door de debiteur: nominale waarde naar de houder, token verbrand",
  "Fund the issuer's key": "De sleutel van de uitgever van geld voorzien", "Fund the creditor's key": "De sleutel van de crediteur van geld voorzien",
  "Fund the financier's key": "De sleutel van de financier van geld voorzien", "Fund the payer's key": "De sleutel van de betaler van geld voorzien",
  "Deploy PurserInvoiceToken": "PurserInvoiceToken uitrollen", "Mint to the creditor": "Munten voor de crediteur", "Offer to the financier": "Aanbieden aan de financier",
  "Financier approves the price": "De financier keurt de prijs goed", "Financier accepts: advance to the creditor": "De financier aanvaardt: voorschot naar de crediteur",
  "Debtor approves the face value": "De debiteur keurt de nominale waarde goed", "Debtor settles: face value to the holder, token burned": "De debiteur voldoet: nominale waarde naar de houder, token verbrand",
  "Airwallex sandbox · test money": "Airwallex-sandbox · testgeld", "Airwallex sandbox": "Airwallex-sandbox",
  "sourcing agent: warehouse and data software": "inkoopagent: magazijn- en datasoftware", "support agent: helpdesk software": "supportagent: helpdesksoftware",
  "treasury agent: bookkeeping": "treasury-agent: boekhouding", "warehouse and data software": "magazijn- en datasoftware", "helpdesk software": "helpdesksoftware", "bookkeeping": "boekhouding",
  [VIC.label]: "live: airi-cli en de Airwallex-sandbox (testgeld, de testkaart van Airi); afrekenen: de Hosted Payment Page in de Airwallex-sandbox, ingevuld door de agent zoals een klant dat doet (onze eigen testwinkel; testgeld)",
  "Alta testnet, test money; the financier is simulated": "Alta-testnet, testgeld; de financier is nagebootst",
  "Northwind Outdoor test shop (Airwallex sandbox)": "testwinkel van Northwind Outdoor (Airwallex-sandbox)",
  // The partner rails (cloud/src/partnerRails.ts).
  "This company's own records": "De eigen gegevens van dit bedrijf",
  // The recorded negotiation (cloud/src/agentPhoneCard.ts negotiationPreview).
  "Recorded negotiation: written in advance, not a live model call; the rails' answers are computed": "Opgenomen onderhandeling: vooraf geschreven, geen live modelaanroep; de antwoorden van de rails worden berekend",
  // A gateway this deployment does not have (cloud/src/awxLive.ts, the engine's Airwallex guard).
  "this deployment has no Airwallex gateway": "deze omgeving heeft geen Airwallex-gateway",
  "this deployment has no link to the site's Airwallex webhook": "deze omgeving heeft geen koppeling met de Airwallex-webhook van de site",
  "this deployment has no card gateway": "deze omgeving heeft geen kaartgateway",
  // The authority map's rows (src/policy/authorityMap.ts), word for word where they have no figure in them.
  "Live stock checks from the warehouse API, per query (x402)": "Actuele voorraadchecks bij de magazijn-API, per vraag (x402)",
  "metal (on chain, test USD)": "Metal (op de chain, test-USD)", "no mandate bound on chain": "geen mandaat op de chain gebonden",
  "its own mandate on Metal (Alta)": "zijn eigen mandaat op Metal (Alta)", "the warehouse (its supplier)": "het magazijn (zijn leverancier)",
  "any time while it is working": "altijd, zolang hij aan het werk is", "cap.sourcing; its on-chain mandate": "cap.sourcing; zijn mandaat op de chain",
  "a supplier price above its limit (it stops, proposes options and waits)": "een leveranciersprijs boven zijn limiet (hij stopt, stelt opties voor en wacht)",
  "Purchases on its own company card": "Aankopen met de eigen bedrijfskaart", "card (Airwallex Issuing, Visa)": "kaart (Airwallex Issuing, Visa)",
  "its own company card at Airwallex (frozen outside a purchase window Purser opens)": "de eigen bedrijfskaart bij Airwallex (bevroren buiten een aankoopvenster dat Purser opent)",
  "its card's merchant categories": "de winkelcategorieën van zijn kaart",
  "Refunds when a dispute holds": "Terugbetalingen als een geschil terecht is", "the customer of the disputed sale": "de klant van de betwiste verkoop",
  "approval.refund_each, approval.refund_per_dispute; its on-chain mandate": "approval.refund_each, approval.refund_per_dispute; zijn mandaat op de chain",
  "Sweeps of final earnings to Airwallex": "Overboekingen van definitieve opbrengsten naar Airwallex", "metal, then Airwallex": "Metal, daarna Airwallex",
  "the company's own Airwallex account": "de eigen Airwallex-rekening van het bedrijf", "cap.treasury; its on-chain mandate": "cap.treasury; zijn mandaat op de chain",
  "nothing else: a sweep only ever goes to the company's own account": "niets anders: een overboeking gaat altijd naar de eigen rekening van het bedrijf",
  "Supplier invoices, alone (invoice payment, supplier payment)": "Leveranciersfacturen, zelf (factuurbetaling, leveranciersbetaling)",
  "Airwallex payout (LOCAL or SWIFT)": "Airwallex-uitbetaling (LOCAL of SWIFT)",
  "none: no limit to pay alone is in force, so the CFO signs every invoice": "geen: er geldt geen limiet om zelf te betalen, dus de CFO tekent elke factuur",
  "no total beyond the limit per payment": "geen totaal boven de limiet per betaling", "only inside a task mandate in force (rows below)": "alleen binnen een geldend taakmandaat (regels hieronder)",
  "suppliers on file, verified and approved with Face ID": "bekende leveranciers, gecontroleerd en goedgekeurd met Face ID", "only a task mandate's payees": "alleen de begunstigden van een taakmandaat",
  "Single-use task cards you ask for at the runner (Ask Purser)": "Taakkaarten voor één gebruik die je op de runner aanvraagt (Vraag Purser)",
  "card (Airwallex Issuing, single use)": "kaart (Airwallex Issuing, één gebruik)", "a new single-use card at Airwallex": "een nieuwe kaart voor één gebruik bij Airwallex",
  "the task's merchant categories": "de winkelcategorieën van de taak", "a new payee or changed bank details": "een nieuwe begunstigde of gewijzigde bankgegevens",
  "any merchant": "elke winkel", "paused by the CFO": "gepauzeerd door de CFO", "the emergency stop is on": "de noodstop staat aan",
};

/** What the engine answers about the company's own bank account and a bill paid from it (src/payouts/ownBank.ts). */
const OWN_BANK_NL: Readonly<Record<string, string>> = {
  "the account's name is missing: letters and digits, as your bank has it": "de naam van de rekening ontbreekt: letters en cijfers, zoals je bank hem kent",
  "this is not a valid IBAN: check the number": "dit is geen geldige IBAN: controleer het nummer",
  "Purser takes test IBANs only for now: use one of the published example IBANs. A real account number is never used in the pilot, and nothing was saved": "Purser neemt nu alleen test-IBANs aan: gebruik een van de gepubliceerde voorbeeld-IBANs. Een echt rekeningnummer wordt in de pilot nooit gebruikt, en er is niets bewaard",
  "this is not a BIC: 8 or 11 letters and digits, such as ABNANL2A": "dit is geen BIC: 8 of 11 letters en cijfers, zoals ABNANL2A",
  "an owner recorded that your bank paid this: the file is not handed out again, so it is not paid twice": "een eigenaar legde vast dat je bank dit heeft betaald: het bestand wordt niet nog eens uitgegeven, zodat er niet dubbel betaald wordt",
  "your company's own bank account is not set yet: an owner sets it under Settings, then this bill can be paid from it": "de eigen bankrekening van je bedrijf is nog niet ingesteld: een eigenaar doet dat bij Instellingen, daarna kan deze factuur ervan betaald worden",
  "this bill was agreed by negotiation, and a payment from your own bank can't carry that agreement in what you sign: pay it on Purser's usual route": "over deze factuur is onderhandeld, en een betaling via je eigen bank kan die afspraak niet meenemen in wat je tekent: betaal hem op Pursers gewone route",
  [STOP_WORDS]: "de CFO trok de noodstop: er wordt niets betaald tot die eraf is",
  "the emergency stop is on: the file is not handed out until it is lifted": "de noodstop staat aan: het bestand wordt pas uitgegeven als die eraf is",
  "your bank's statement already shows this payment: the file is not handed out again, so it is not paid twice": "je bankafschrift toont deze betaling al: het bestand wordt niet nog eens uitgegeven, zodat er niet dubbel betaald wordt",
  "your bank's statement shows something else than was signed: the file is not handed out until an owner has checked it": "je bankafschrift toont iets anders dan er getekend is: het bestand wordt pas uitgegeven als een eigenaar het heeft nagekeken",
  "this payment is held until it is confirmed once more: the file is not handed out": "deze betaling wacht tot hij nog een keer bevestigd is: het bestand wordt niet uitgegeven",
  "Purser could not check whether this bill was already paid, or put in a file for your own bank. Nothing is planned or paid until it can; try again in a few minutes": "Purser kon niet nagaan of deze factuur al betaald is, of al in een bestand voor je eigen bank zit. Tot dat kan wordt er niets klaargezet of betaald; probeer het over een paar minuten opnieuw",
  "Airwallex could not be asked whether it already holds a payment of this bill. No file is made until it answers; try again in a few minutes": "Airwallex gaf geen antwoord op de vraag of het al een betaling van deze factuur heeft. Tot het antwoordt wordt er geen bestand gemaakt; probeer het over een paar minuten opnieuw",
  "Purser could not note that this file was made, so it is not handed out yet: try again in a few minutes": "Purser kon niet vastleggen dat dit bestand gemaakt is, dus het wordt nog niet uitgegeven: probeer het over een paar minuten opnieuw",
  "Purser is stopped for every company: the file is not handed out until that is lifted": "Purser staat stil voor elk bedrijf: het bestand wordt pas uitgegeven als dat voorbij is",
  "no line of a bank statement asks for a check on this payment": "geen regel van een bankafschrift vraagt om een controle van deze betaling",
  "another bank statement line came in since: read it first": "er kwam intussen nog een regel van een bankafschrift binnen: lees die eerst",
  "this payment's exact terms hold your company's full bank account number: a signed-in person who approves payments, or an owner, reads them; a key does not": "de exacte voorwaarden van deze betaling bevatten het volledige rekeningnummer van je bedrijf: wie is ingelogd en betalingen goedkeurt, of een eigenaar, leest ze; een sleutel niet",
  "the invoice asks to pay your company's own account: a person checks it first": "de factuur vraagt om betaling op je eigen rekening: een mens controleert dat eerst",
};

/** Whole strings, English to Dutch. */
export const NL_EXACT: Readonly<Record<string, string>> = (() => {
  const out: Record<string, string> = { ...SENTENCES, ...OWN_BANK_NL };
  const add = (en: string | undefined, nl: string | undefined) => { if (en && nl && en !== nl) out[en] = nl; };
  // An agent ran and gave no usable answer (src/ap/pay.ts payAlone).
  add(NO_DECISION, "De controle-agent gaf geen duidelijk antwoord. Jij beslist.");
  add(NO_PROPOSAL, "De agent stelde deze betaling niet voor. Jij beslist.");
  // What an ended pilot did not do (./pilotWindow.ts endedWords; the sentence around it is a pattern below).
  add(PERSON_UNREAD, "Purser kon niet lezen of dit dubbel betaald kan worden, dus een mens kijkt er eerst naar");
  add("no invoice was taken in", "er is geen factuur ingelezen");
  add("no payment was filed or sent", "er is geen betaling ingediend of verstuurd");
  // Device-bound approval keys (src/policy/deviceBound.ts): the switch refused, and a synced key that vouched for a new one.
  add(NO_DEVICE_BOUND_KEY.en, NO_DEVICE_BOUND_KEY.nl);
  add(LAST_DEVICE_BOUND_KEY.en, LAST_DEVICE_BOUND_KEY.nl);
  add(`${SYNCED_VOUCHES_NOT}. The new key was not enrolled.`, "De sleutel die voor de nieuwe tekende is een gesynchroniseerde passkey, en dit bedrijf vraagt goedkeuringssleutels die op hun eigen apparaat blijven: teken met zo'n sleutel, of laat een tweede eigenaar de nieuwe bevestigen. De nieuwe sleutel is niet toegevoegd.");
  // The field a refused correction names (src/ap/correct.ts; the sentences are patterns below).
  for (const [en, nl] of [["the supplier", "de leverancier"], ["the invoice number", "het factuurnummer"], ["the payment reference", "het betalingskenmerk"], ["the currency", "de valuta"], ["the amount before VAT", "het bedrag zonder btw"], ["the VAT", "de btw"], ["the total", "het totaal"]]) add(en, nl);
  // The access review's sign-off (./accessReviewSign.ts) and the bank file's refusal of a changed invoice (src/payouts/ownBank.ts).
  add("the list changed since it was shown (someone was added, removed or given another role, or a key, a link or a place where data goes changed, or Claude was turned on or off): look at it again, then sign", "de lijst is veranderd sinds je hem opende (iemand is toegevoegd, verwijderd of kreeg een andere rol, of er veranderde een sleutel, een link of een plek waar gegevens heen gaan, of Claude werd aan- of uitgezet): kijk opnieuw en teken dan");
  add("Purser's payment records hold an earlier version of this invoice (another amount, day, account or document), so no bank file is planned from it: a person checks which one is right", "in Pursers betaalgegevens staat een eerdere versie van deze factuur (een ander bedrag, een andere dag, een andere rekening of een ander document), dus er komt geen bankbestand: een mens controleert welke klopt");
  add("the file is not handed out", "het bestand wordt niet uitgegeven");
  add("no practice invoice was released", "er is geen oefenfactuur gekomen");
  add(FROZEN_WORDS, "Purser Cloud is stilgezet door de beheerder wegens een incident op het platform: er wordt niets opgeslagen, goedgekeurd of betaald tot het voorbij is; lezen kan nog wel");
  add(FROZEN_ACCOUNT_WORDS, "Purser Cloud is stilgezet door de beheerder wegens een incident op het platform. Log in met je passkey: inloggen met een account kan weer als het voorbij is");
  // A file the malware scan refused (./engine/inboxRefusal.ts).
  for (const w of Object.values(FILE_REFUSED)) add(w.en, w.nl);
  // The agreement gate (./pilotAgreement.ts): what happened, what to do, what still works.
  add(AGREEMENT_MISSING, "Je eigen facturen kunnen nog niet binnenkomen: Purser heeft je getekende pilotovereenkomst nog niet vastgelegd. Er is niets binnengekomen. Stuur de getekende overeenkomst naar je contactpersoon bij Purser, die legt hem vast; tot dan kun je met oefenfacturen werken.");
  add(AGREEMENT_WITHDRAWN, "Je eigen facturen kunnen niet meer binnenkomen: de vastlegging van je pilotovereenkomst is ingetrokken. Er is niets binnengekomen. Wat hier al is, blijft. Vraag je contactpersoon bij Purser; tot die tijd kun je met oefenfacturen werken.");
  add(AGREEMENT_DRAFT, "Je eigen facturen kunnen nog niet binnenkomen: Purser heeft geen definitieve tekst vastgelegd van de pilotovereenkomst die je tekende; het is een concept, of er zijn open punten. Er is niets binnengekomen. Purser maakt de tekst af en vraagt je die te tekenen; tot die tijd kun je met oefenfacturen werken.");
  add(LEAK_CONTACT_MISSING, "Je eigen facturen kunnen nog niet binnenkomen: Purser heeft niet vastgelegd wie het bij jouw bedrijf moet bellen als er misschien gegevens zijn gelekt. Er is niets binnengekomen. Geef je contactpersoon bij Purser een naam, een e-mailadres en een telefoonnummer; tot die tijd kun je met oefenfacturen werken.");
  add(TRANSFER_MISSING, "Je eigen facturen kunnen nog niet binnenkomen: Pursers vastlegging van een dienst die ze zou verwerken is niet compleet. Er is niets binnengekomen. Dit moet Purser afmaken, niet jij; tot dan kun je met oefenfacturen werken.");
  for (const r of ROSTER) {
    const nl = ROSTER_NL[r.id];
    add(r.name, AGENT_NAMES_NL[r.id]);
    if (!nl) continue;
    add(r.role, nl.role); add(r.job, nl.job); add(r.model_note, nl.model_note); add(r.limit, nl.limit); add(r.see?.label, nl.see);
  }
  for (const [id, d] of Object.entries({ ...AGENT_DISPLAY, ...AP_AGENT_DISPLAY })) { add(d.name, AGENT_NAMES_NL[id]); add(d.job, JOB_NL[id]); }
  for (const [id, c] of Object.entries(AGENT_CAN)) { c.may.forEach((s, i) => add(s, CAN_NL[id]?.may[i])); c.may_not.forEach((s, i) => add(s, CAN_NL[id]?.may_not[i])); }
  for (const [id, r] of Object.entries(AGENT_ROLE)) add(r, ROLE_NL[id]);
  const cat = connectionsCatalogue("");
  add(cat.rule, CX_RULE_NL); add(cat.money_rule, CX_MONEY_RULE_NL);
  for (const c of [...cat.money, ...cat.connections, ...cat.planned]) { const nl = CONNECTIONS_NL[c.id]; add(c.name, nl?.name); add(c.what, nl?.what); add(c.needs, nl?.needs); }
  for (const [k, v] of Object.entries(CATEGORY_WORDS)) add(v, CATEGORY_NL[k as Category]);
  for (const [k, v] of Object.entries(OUTCOME_WORDS)) add(v, OUTCOME_NL[k as Outcome]);
  for (const [k, v] of Object.entries(RULES)) add(v, RULES_NL[k as RuleId]);
  for (const [k, v] of Object.entries(MCC_WORDS)) add(v, MCC_NL[k]);
  for (const [k, v] of Object.entries(RAIL_LABELS)) add(v, MESSAGES.nl[`rail.${k}` as keyof typeof MESSAGES.nl]);
  for (const p of [...(RUN as { payments: { key: string; what: string }[] }).payments, ...(RUN as { refusals: { key: string; what: string }[] }).refusals]) add(p.what, RUN_WHAT_NL[p.key]);
  return out;
})();

/** Each agent as a sentence names it ("the sourcing agent's"), with its Dutch name in lower case. */
const IN_SENTENCE = Object.keys(AGENT_NAMES_NL).map((id) => [id.replace(/_/g, " "), agentNl(id)] as const);

/** Where a pilot asks Purser for more (./pilot.ts ASK_WHERE): as a pattern, and in Dutch. */
const ASK_RE = ASK_WHERE.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ASK_NL = "(Jouw pilot in het menu, dan Meld een probleem)";

/** Templates, first match wins. The receivables', feed's and learning's sentences, the authority map's figures. */
export const NL_PATTERNS: readonly (readonly [string, string])[] = [
  // The agreement gate, which names the provider (./pilotAgreement.ts SUBPROCESSOR_MISSING).
  ["^Your own invoices cannot come in yet: Purser has not recorded its agreement with (.+), a service the data processing agreement names\\. Nothing was taken in\\. This is for Purser to finish, not for you; until then you can work with practice invoices\\.$", "Je eigen facturen kunnen nog niet binnenkomen: Purser heeft zijn overeenkomst met $1 nog niet vastgelegd, een dienst die de verwerkersovereenkomst noemt. Er is niets binnengekomen. Dit moet Purser afmaken, niet jij; tot die tijd kun je met oefenfacturen werken."],
  ...BOOK_CODES_NL, ...BOOK_FILES_NL, ...CREDIT_NL, ...STOPPED_NL, ...ACCOUNT_DIFFERS_NL,
  // A licence invoice for another amount than the contract in code (src/agents/invoice.ts), on the payment day's page and in the log of a batch.
  ["^the licence fee in code is (EUR [\\d.,]+); this invoice from (.+) asks (EUR [\\d.,]+): a person checks the contract first$", "het contract zegt $1, en deze factuur van $2 vraagt $3: kijk eerst in het contract"],
  // One that a batch leaves out (./billState.ts MAYBE_PAID).
  ["^it may have been paid already: look at your bank first$", "hij kan al betaald zijn: kijk eerst bij je bank"],
  // The closing page's sixth request in a day (./pilotNext.ts saveAsk).
  ["^your company asked (\\d+) times today already; every one of them is read$", "je bedrijf vroeg vandaag al $1 keer iets; elke vraag wordt gelezen"],
  // A key whose kind is reported unsafe (src/passkey/modelStatus.ts): at an approval, and where it was to confirm a new key or a call-back.
  ...([["", "", "", ""], ["", "\\. The new key was not enrolled\\.", "", ". De nieuwe sleutel is niet toegevoegd."], ["call-back outcome refused: ", "", "Niet vastgelegd: ", ""]] as const).map(([a, b, na, nb]): readonly [string, string] =>
    [`^${a}${MODEL_STOPPED.en.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")} \\((.+): ([A-Z_]+), FIDO Metadata Service no (\\d+)\\)${b}$`, `${na}${MODEL_STOPPED.nl} ($1: $2, lijst $3)${nb}`]),
  ...ORDERS_NL,
  // The refusals of a company's first week (24 Dec 2026): an upload, a correction, the people, the server itself. Above
  // the general patterns, because the first match wins; test/cloud-console-nl.test.ts holds each to its source file.
  // An Office file, an archive or a program (../../src/lib/closedFormats.ts closedWords).
  ...Object.values(CLOSED_FORMATS).map((w): readonly [string, string] => [`^(.+) is ${w.en.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}\\. Purser does not open files like that; ask the supplier for a PDF; nothing was filed$`, `$1 is ${w.nl}. Purser opent zulke bestanden niet; vraag de leverancier om een pdf. Er is niets ingelezen`]),
  ["^(.+) is not a PDF: only PDF invoices, photos of invoices \\(JPEG or PNG\\), Peppol UBL invoices \\(XML\\), or e-mails \\(\\.eml\\) with one attached, are taken in; nothing was filed$", "$1 is geen pdf. Purser neemt pdf's, foto's (JPEG of PNG), Peppol-facturen (XML) en e-mails (.eml) met een bijlage aan. Er is niets ingediend"],
  ["^the passkey's signature is not over this list \\((.+)\\)$", "De handtekening van je passkey hoort niet bij deze lijst. Open de lijst opnieuw en teken dan"],
  ["^the document is larger than (\\d+) MB$", "Het bestand is groter dan $1 MB. Er is niets ingediend"],
  ["^(.+) is larger than (\\d+) MB; nothing was filed$", "$1 is groter dan $2 MB. Er is niets ingediend"],
  ["^the image is (\\d+) by (\\d+) pixels: wider or taller than the (\\d+) a page needs; nothing was filed$", "De foto is $1 bij $2 pixels. Dat is te groot: hooguit $3 breed en hoog. Er is niets ingediend"],
  ["^the image has (\\d+) pixels, more than the (\\d+) a page needs; nothing was filed$", "De foto heeft $1 pixels. Dat is te groot: hooguit $2. Er is niets ingediend"],
  ["^HEIC/AVIF photos are not taken in yet: .+; nothing was filed$", "Purser leest nog geen HEIC- of AVIF-foto's. Bewaar de foto als JPEG, of stuur een pdf. Er is niets ingediend"],
  ["^(.+) is an e-mail inside an e-mail; it is not opened \\(forward its PDF instead\\); nothing was filed$", "$1 is een e-mail in een e-mail. Die opent Purser niet: stuur de pdf zelf door. Er is niets ingediend"],
  ["^(.+) is XML but not a Peppol invoice Purser can read \\((.+)\\); nothing was filed$", "$1 is XML, maar geen Peppol-factuur die Purser kan lezen ($2). Er is niets ingediend"],
  ["^(.+) was refused by the malware scan: (.+); nothing was filed \\(.+\\)$", "$1 is tegengehouden door de virusscan: $2. Er is niets ingediend"],
  ["^(the supplier|the invoice number|the payment reference) is empty$", "Vul ⟦$1⟧ in"],
  ["^the invoice number has no letter or digit in it$", "In het factuurnummer staat geen letter of cijfer"],
  ["^(the invoice date|the due date) (\".*\") is no calendar date \\(year-month-day\\)$", "Dit is geen datum: $2. Typ jaar-maand-dag, bijvoorbeeld 2026-12-31"],
  ["^the currency is three letters, for example EUR$", "De valuta is drie letters, bijvoorbeeld EUR"],
  ["^(the amount before VAT|the VAT|the total) has a minus: only a credit note takes one$", "Er staat een min voor ⟦$1⟧. Dat kan alleen bij een creditnota"],
  ["^(the amount before VAT|the VAT|the total) (\".*\") is not one amount: type it with two decimals, for example 1234\\.56$", "Dit is geen bedrag: $2. Typ het met twee decimalen, bijvoorbeeld 1234,56"],
  ["^the total is nothing$", "Het totaal is nul"],
  ["^the account is no IBAN: its length or its check digits are wrong$", "Dit is geen geldig IBAN. Controleer het nummer"],
  ["^the BIC is 8 or 11 letters and digits, for example INGBNL2A$", "Een BIC heeft 8 of 11 letters en cijfers, bijvoorbeeld INGBNL2A"],
  ["^only a credit note credits another invoice$", "Alleen een creditnota hoort bij een andere factuur"],
  ["^type (the supplier|the invoice number|the currency|the total) too: Purser could not read it$", "Typ ook ⟦$1⟧: Purser kon dat niet lezen"],
  ["^(\\S+) is paid: it is closed$", "$1 is betaald en dus afgesloten"], ["^(\\S+) is rejected: it is closed$", "$1 is afgewezen en dus afgesloten"],
  ["^(\\S+) is no invoice or credit note, so there is nothing of it to correct$", "$1 is geen factuur of creditnota, dus er is niets te verbeteren"],
  ["^a payment of (\\S+) was sent: what it was paid on is never changed$", "Er is al een betaling van $1 verstuurd. Waarop die is betaald, verandert nooit meer"],
  ["^(\\S+) is filed for payment: what is being signed is never changed$", "$1 is ingediend om te betalen. Wat wordt getekend, verandert nooit"],
  ["^nothing was changed: these are the values as they stand$", "Er is niets veranderd: dit zijn de waarden zoals ze al waren"],
  ["^the company must keep an owner who can sign in: add or reactivate another owner \\(with a passkey\\) first$", "Er moet een eigenaar overblijven die kan inloggen. Voeg eerst een andere eigenaar met een passkey toe"],
  ["^no other CFO of this company signs yet, .+$", "Er is nog geen andere CFO die tekent. Wis deze persoon (dat wacht 72 uur en de CFO kan het stoppen), of wacht tot de goedkeuringssleutel van een andere CFO werkt"],
  ["^the removal of this CFO waits already.*$", "Deze CFO verwijderen wacht al. De CFO kan het nog stoppen"],
  ["^nobody can be told: no owner or CFO has an e-mail address here\\. .+$", "Niemand kan een bericht krijgen: geen eigenaar of CFO heeft hier een e-mailadres. Vul het jouwe in bij Instellingen, Mensen, en vraag dit 72 uur later opnieuw"],
  ["^nobody can be told: this Purser Cloud sends no e-mail, .+$", "Niemand kan een bericht krijgen: deze Purser Cloud stuurt geen e-mail. Daarom kan één persoon dit niet alleen starten"],
  ["^(?:an owner's or )?the CFO's e-mail address changed less than 72 hours ago, .+ ask again from (.+)$", "Een e-mailadres van een eigenaar of de CFO is net veranderd, dus het bericht komt misschien niet aan. Vraag het opnieuw vanaf $1"],
  ["^Not every owner and CFO could be told by e-mail, so nothing was started\\. .+$", "Niet elke eigenaar en CFO kreeg de e-mail, dus er is niets gestart. Probeer het zo opnieuw"],
  ["^The CFO could not be told by e-mail, so the new approval key was stopped\\. .+$", "De CFO kreeg geen e-mail, dus de nieuwe goedkeuringssleutel is gestopt. Voeg hem zo opnieuw toe. Lukt het niet? Verbeter dan het e-mailadres van de CFO bij Instellingen, Mensen"],
  ["^The CFO could not be told by e-mail, .+$", "De CFO kreeg geen e-mail, dus er is niets gestart. Vraag het zo opnieuw. Lukt het niet? Verbeter dan het e-mailadres bij Instellingen, Mensen"],
  ["^The new approval key still waits, but the CFO could not be told by e-mail\\. .+$", "De nieuwe goedkeuringssleutel wacht nog, maar de CFO kreeg geen e-mail. Stop de sleutel bij Instellingen en voeg hem opnieuw toe"],
  ["^nothing was erased: .+ changed at this moment\\. .+$", "Er is niemand gewist: iets veranderde op dit moment. Kijk opnieuw en vraag het nog een keer"],
  ["^this approval key is of a kind reported unsafe, so it takes no new post-quantum key: .+$", "Deze goedkeuringssleutel is van een onveilige soort. Daar kan geen nieuwe post-kwantumsleutel bij. Zorg eerst voor een nieuwe goedkeuringssleutel (bij Instellingen staat hoe). Keurt die goed, vraag dit dan opnieuw"],
  ["^no other approval key confirmed this one, so it takes no new post-quantum key: .+$", "Deze goedkeuringssleutel is niet door een andere goedkeuringssleutel bevestigd. Daar kan geen nieuwe post-kwantumsleutel bij. Voeg eerst nog een goedkeuringssleutel toe en bevestig die met deze. Keurt die goed, vraag dit dan opnieuw"],
  ["^a recovery of a post-quantum key already runs in this company: .+$", "Er wordt al een post-kwantumsleutel vervangen. Wacht tot dat klaar is, of stop het eerst"],
  ["^\\S+ is already deactivated$", "Deze persoon is al gedeactiveerd"], ["^\\S+ is not deactivated$", "Deze persoon is niet gedeactiveerd"], ["^\\S+ already has the role \\S+$", "Deze persoon heeft deze rol al"],
  ["^the person's role changed meanwhile; nothing of this request was written: look again$", "De rol van deze persoon is intussen veranderd. Er is niets bewaard. Kijk opnieuw"],
  ["^the invoice shows no valid IBAN, so no bank file can be made for (.+)$", "Op de factuur staat geen geldig IBAN, dus er kan geen bankbestand komen voor $1"],
  ["^the bank of (.+) answered that this name does not belong to this account: nothing is planned until a person checks the supplier$", "De bank van $1 antwoordde dat deze naam niet bij deze rekening hoort. Er wordt niets gepland tot een mens de leverancier controleert"],
  // The Security settings page (src/policy/securitySettings.ts planSecurityChange).
  ["^this company has no co-signers yet: with this on, nothing would be paid$", "Je bedrijf heeft nog geen medeondertekenaars. Met dit aan zou er niets betaald worden"],
  ["^no bank key is sealed to your co-signers yet: with this on, nothing would be paid$", "De banksleutel is nog niet over je medeondertekenaars verdeeld. Met dit aan zou er niets betaald worden"],
  ["^The rule changed here and holds now, but Purser could not note it outside this company's engine yet\\. .+$", "De regel is hier veranderd en geldt nu, maar Purser kon dat nog niet buiten de administratie van je bedrijf vastleggen. Druk zo nog eens, dan geldt het ook na een herstel"],
  ["^this company's file storage is full \\((\\d+) files, (\\d+) MB at most\\); nothing was stored$", "De opslag van dit bedrijf is vol (hooguit $1 bestanden, $2 MB). Er is niets bewaard"],
  ["^Purser cannot store more files right now; nothing was stored\\. .+$", "Purser kan nu geen bestanden meer bewaren. Er is niets bewaard. Purser heeft hier een melding van. Probeer het later opnieuw."],
  ["^too many requests; wait a minute$", "Te veel aanvragen. Wacht een minuut"],
  ["^internal error \\(reference (.+)\\)$", "Er ging iets mis bij Purser (code $1). Blijft het gebeuren, geef deze code dan door"],
  ["^another change for this company landed at the same time; nothing of this request was written: send it again$", "Er kwam net een andere wijziging tussendoor. Er is niets bewaard. Probeer het opnieuw"],
  // Already paid another way (src/ap/paidElsewhere.ts, 24 Dec 2026).
  ["^the stored e-mail is not there any more: ask the sender to send it again$", "de mail is er niet meer: vraag de afzender hem opnieuw te sturen"],
  ["^this e-mail is still on its way in$", "deze mail is nog onderweg"],
  ["^(AP-\\d+) waits for the CFO: approve or reject its payment first$", "$1 wacht op de CFO: keur de betaling eerst goed of wijs hem af"],
  ["^(AP-\\d+): its payment (P-\\d+) is running now: look again when it is done$", "de betaling van $1 ($2) loopt nu: kijk opnieuw als die klaar is"],
  ["^(AP-\\d+): its payment (P-\\d+) was signed and its time runs until (.+) UTC: close the bill after that, or cancel the payment first if it can be cancelled$", "de betaling van $1 ($2) is getekend en haar tijd loopt tot $3 UTC: sluit de factuur daarna, of annuleer eerst de betaling als dat kan"],
  // A bill found in a batch at Airwallex that the records do not hold (src/payouts/openBatches.ts).
  ...IN_BATCH_NL.map(([re, nl]): [string, string] => [`^(?:P-\\d+: )?${re}$`, nl]),
  ["^(AP-\\d+) was paid by Purser already$", "$1 is al door Purser betaald"],
  ["^(AP-\\d+) looks like a copy of (.+): decide on the copy first, then close the bill that was paid$", "$1 lijkt op een kopie van $2: beslis eerst over de kopie en sluit dan de factuur die betaald is"],
  ["^(AP-\\d+) has a payment already \\((P-\\d+), .+\\): it is not closed as paid another way$", "$1 heeft al een betaling ($2), dus hij kan niet gesloten worden als anders betaald"],
  ["^(AP-\\d+): .+; it is not closed as paid another way$", "$1 is in de boeken al afgehandeld, dus hij kan niet gesloten worden als anders betaald"],
  ["^a person closed it as paid .+ and opened it again on (\\d{4}-\\d{2}-\\d{2}): the CFO signs its payment, whatever the amount$", "een mens sloot hem als anders betaald en opende hem weer op $1: de CFO tekent de betaling, hoe klein het bedrag ook is"],
  // The pilot's end (./pilotWindow.ts endedWords).
  ["^This payment does not wait any more, so nothing was let go\\. It may be cancelled or paid already$", "Deze betaling wacht niet meer, dus er is niets vrijgegeven. Ze is misschien al geannuleerd of betaald"],
  ["^Purser is still telling your alert channels what was signed, so there is nothing to let go yet$", "Purser meldt nog aan je meldkanalen wat er is getekend, dus er is nog niets om vrij te geven"],
  // One conversion per bill (src/policy/conversions.ts): why nothing is planned or paid while the bank has not answered.
  ["^a conversion for this bill \\((.+?)\\) was sent to the bank and its answer never came; nothing more is converted for this bill until the bank answers$", "er is voor deze factuur een omwisseling naar de bank gestuurd ($1) en het antwoord kwam nooit aan; er wordt voor deze factuur niets meer omgewisseld tot de bank antwoordt"],
  ["^a conversion for this bill \\((.+?)\\) was sent to the bank and its answer never came, and asking the bank again failed \\((.+)\\); nothing more is converted for this bill until the bank answers$", "er is voor deze factuur een omwisseling naar de bank gestuurd ($1) en het antwoord kwam nooit aan; het opnieuw vragen mislukte ($2). Er wordt voor deze factuur niets meer omgewisseld tot de bank antwoordt"],
  ["^a conversion for this bill \\((.+?)\\) was sent to the bank and its answer never came\\. Asking the bank again failed \\((.+)\\)\\. Nothing is paid or converted for it until the bank answers; Purser asks again by itself$", "er is voor deze factuur een omwisseling naar de bank gestuurd ($1) en het antwoord kwam nooit aan. Het opnieuw vragen mislukte ($2). Er wordt niets betaald of omgewisseld tot de bank antwoordt; Purser vraagt het vanzelf opnieuw"],
  ["^([A-Z]{3} [\\d.]+) was bought for this bill already and is not in yet \\((.+)\\); nothing more is converted for this bill until it is$", "$1 is al voor deze factuur gekocht en is nog niet binnen ($2); er wordt voor deze factuur niets meer omgewisseld tot het binnen is"],
  ["^This payment is not held, so there is nothing to let go$", "Deze betaling wordt niet vastgehouden, dus er is niets om vrij te geven"],
  ["^Your pilot ended on (\\d{4}-\\d{2}-\\d{2}): (.+)\\. Everything stays readable\\. To go on, open Home and press \"See and choose\"\\.$", "Je pilot is geëindigd op $1: ⟦$2⟧. Alles blijft leesbaar. Wil je verder, open dan Start en druk op \"Bekijk en kies\"."],
  ["^Your pilot's (\\d+) invoices are used: (.+)\\. Everything stays readable\\. To go on, open Home and press \"See and choose\"\\.$", "De $1 facturen van je pilot zijn gebruikt: ⟦$2⟧. Alles blijft leesbaar. Wil je verder, open dan Start en druk op \"Bekijk en kies\"."],
  // A file the scan refused at the upload (src/lib/fileScan.ts), said with what to send instead; then any other finding.
  ["^(.+) was refused by the malware scan: an encrypted PDF, which cannot be scanned \\(send an unencrypted copy\\) \\(kept apart for review as (\\S+)\\); nothing was filed$", "$1 is geweigerd door de virusscan: de pdf is beveiligd. Stuur een kopie zonder beveiliging. Er is niets ingediend (apart gezet als $2)"],
  ["^(.+) was refused by the malware scan: a PDF with a file attached inside it \\(an e-invoice such as Factur-X\\): send the PDF without the attachment, or the XML on its own \\(kept apart for review as (\\S+)\\); nothing was filed$", "$1 is geweigerd: er zit een bestand in de pdf (een e-factuur zoals Factur-X). Stuur de pdf zonder bijlage, of alleen de XML. Er is niets ingediend (apart gezet als $2)"],
  ["^(.+) was refused by the malware scan: .+ \\(kept apart for review as (\\S+)\\); nothing was filed$", "$1 is geweigerd door de virusscan: er zit iets in dat niet in een factuur hoort, of het bestand is niet te scannen. Vraag de leverancier om een gewone pdf. Er is niets ingediend (apart gezet als $2)"],
  ["^(.+) is blocked by the CFO policy: the file is not handed out$", "$1 is geblokkeerd door het CFO-beleid: het bestand wordt niet uitgegeven"],
  ["^(.+) has no BIC on file, and a bank file needs one: it is read from the invoice when the supplier is added\\. Pay this bill on Purser's usual route$", "van $1 is geen BIC bekend, en een bankbestand heeft er een nodig: die wordt van de factuur gelezen als de leverancier wordt toegevoegd. Betaal deze factuur op Pursers gewone route"],
  ["^a payment from your own bank is in EUR; this invoice is in ([A-Z]{3})$", "een betaling via je eigen bank is in EUR; deze factuur is in $1"],
  // A pilot's monthly invoice quota and test-money caps (./pilot.ts quotaUsedWords, capRefusedWords): what happened and
  // what to do, in Dutch too (pilot readiness, 16 Dec 2026). Built from the English constant, so the two stay together.
  [`^this company's (\\d+) invoices for (\\d{4}-\\d{2}) are used \\(the pilot's fair use\\); nothing was filed\\. The count starts again on (\\d{4}-\\d{2}-\\d{2}); to go on sooner, ask Purser to raise the quota ${ASK_RE}$`,
    `de $1 facturen van dit bedrijf voor $2 zijn gebruikt (fair use in de pilot); er is niets ingediend. De telling begint opnieuw op $3; om eerder verder te gaan, vraag Purser het maximum te verhogen ${ASK_NL}`],
  ["^(.+): nothing was filed and nothing is sent\\. What to do: (.+)$", "⟦$1⟧: er is niets ingediend en niets verstuurd. Wat te doen: ⟦$2⟧"],
  ["^this pilot's cap per payment is EUR (\\S+) of test money and this payment is EUR (\\S+)$", "de limiet per betaling van deze pilot is EUR $1 testgeld en deze betaling is EUR $2"],
  ["^this pilot's cap a day is EUR (\\S+) of test money; EUR (\\S+) moved today and this payment is EUR (\\S+)$", "de daglimiet van deze pilot is EUR $1 testgeld; vandaag ging er EUR $2 uit en deze betaling is EUR $3"],
  ["^this pilot's cap a month is EUR (\\S+) of test money; EUR (\\S+) moved this month and this payment is EUR (\\S+)$", "de maandlimiet van deze pilot is EUR $1 testgeld; deze maand ging er EUR $2 uit en deze betaling is EUR $3"],
  ["^this pilot's balance is EUR (\\S+) of its EUR (\\S+) of test money, and this payment is EUR (\\S+)$", "het saldo van deze pilot is EUR $1 van de EUR $2 testgeld, en deze betaling is EUR $3"],
  [`^pay a smaller invoice, or ask Purser to raise the cap per payment ${ASK_RE}$`, `betaal een kleinere factuur, of vraag Purser de limiet per betaling te verhogen ${ASK_NL}`],
  [`^try again after midnight UTC, when the day's cap starts again, or ask Purser to raise it ${ASK_RE}$`, `probeer het opnieuw na middernacht UTC, als de daglimiet opnieuw begint, of vraag Purser hem te verhogen ${ASK_NL}`],
  [`^the month's cap starts again on (\\d{4}-\\d{2}-\\d{2}); to go on sooner, ask Purser to raise it ${ASK_RE}$`, `de maandlimiet begint opnieuw op $1; om eerder verder te gaan, vraag Purser hem te verhogen ${ASK_NL}`],
  [`^ask Purser to top up the pilot's test money ${ASK_RE}$`, `vraag Purser het testgeld van de pilot aan te vullen ${ASK_NL}`],
  // The activity feed (cloud/src/dashboard.ts feedLine); a fallback's note stays as written: the page takes it off and says it.
  ["^Paid (\\S+) (\\S+) at (.+) on its own card, within its limit$", "$1 $2 betaald bij $3 met de eigen kaart, binnen de limiet"],
  ["^Airwallex declined (\\S+) (\\S+) at (.+?): (.+)$", "Airwallex weigerde $1 $2 bij $3: ⟦$4⟧"],
  ["^Read the decline and asked the CFO for a higher limit \\((\\S+)\\)( \\(code's fallback, no model\\))?$", "Las de weigering en vroeg de CFO om een hogere limiet ($1)$2"],
  ["^Read the decline and asked for nothing: a higher limit would not help( \\(code's fallback, no model\\))?$", "Las de weigering en vroeg niets: een hogere limiet zou niet helpen$1"],
  ["^Matched a payment in: (.+)$", "Binnengekomen betaling gekoppeld: ⟦$1⟧"],
  ["^Proposed (.+) (\\S+) for the CFO$", "Voorstel voor de CFO: ⟦$1⟧ $2"],
  ["^Approved (\\S+) by signing its exact terms with a passkey$", "$1 goedgekeurd door de exacte voorwaarden met een passkey te tekenen"],
  ["^A proposal carried out: (.+)$", "Een voorstel uitgevoerd: ⟦$1⟧"], ["^A proposal carried out$", "Een voorstel uitgevoerd"],
  ["^(\\S+) carried out: paid$", "$1 uitgevoerd: betaald"], ["^(\\S+) carried out: failed$", "$1 uitgevoerd: mislukt"], ["^(\\S+) carried out: converted$", "$1 uitgevoerd: omgewisseld"],
  ["^(\\S+) carried out: (.+)$", "$1 uitgevoerd: ⟦$2⟧"], ["^(\\S+) carried out$", "$1 uitgevoerd"],
  ["^A proposal expired without a decision; nothing moved$", "Een voorstel verliep zonder besluit; er is niets betaald"],
  ["^(\\S+) expired without a decision; nothing moved$", "$1 verliep zonder besluit; er is niets betaald"],
  ["^Invoice (.+) received and read by Claude$", "Factuur $1 ontvangen en gelezen door Claude"],
  ["^Invoice (.+) received and read by Purser's code$", "Factuur $1 ontvangen en gelezen door de code van Purser"],
  ["^Invoice (.+) read again by Claude$", "Factuur $1 opnieuw gelezen door Claude"],
  ["^Invoice (.+) read again by Purser's code$", "Factuur $1 opnieuw gelezen door de code van Purser"],
  ["^(\\S+) filed for the CFO's Face ID$", "$1 klaargezet voor de Face ID van de CFO"],
  ["^another invoice of this supplier, ([A-Za-z0-9_.:-]+), may be the same bill, so a person checks it first$", "een andere factuur van deze leverancier, $1, is misschien dezelfde, dus een mens kijkt er eerst naar"],
  ["^(\\S+) waits: its supplier is new$", "$1 wacht: de leverancier is nieuw"],
  ["^A second copy of an invoice \\((.+)\\) was stopped as a duplicate$", "Een tweede exemplaar van een factuur ($1) is als dubbel tegengehouden"],
  ["^Asked to add a new supplier, (.+) \\((.+)\\)$", "Vroeg om een nieuwe leverancier toe te voegen: $1 ($2)"],
  ["^Verified (.+)'s account out of band: (.+)$", "Rekening van $1 buiten Purser om gecontroleerd: $2"],
  ["^Put the test supplier (.+) on file; its first payment is signed$", "Testleverancier $1 vastgelegd; de eerste betaling wordt getekend"],
  ["^Added (.+) as a payee after the CFO's approval$", "$1 toegevoegd als begunstigde na goedkeuring van de CFO"],
  ["^([A-Z]+-\\d+) paid$", "$1 betaald"],
  // A payment in, matched (src/agents/receivables.ts).
  ["^(\\S+) from (.+) paid in full, (.+)$", "$1 van $2 volledig betaald, $3"],
  ["^(\\S+) from (.+): paid (.+), short by (.+); the rest stays open and the customer is asked$", "$1 van $2: $3 betaald, $4 te weinig; de rest blijft open en de klant krijgt de vraag"],
  ["^(\\S+) from (.+): paid (.+), over by (.+); the excess waits in suspense and a refund is the CFO's decision$", "$1 van $2: $3 betaald, $4 te veel; het teveel staat op de tussenrekening en over terugbetalen beslist de CFO"],
  // Each detail src/agents/receivables.ts audits (receivable.matched, receivable.escalated, money.in): without the
  // customer's name, as the runner now writes it (no name reaches Purser Cloud).
  ["^(\\S+) paid in full, (.+)$", "$1 volledig betaald, $2"],
  ["^(\\S+): paid (.+), short by (.+); the rest stays open and the customer is asked$", "$1: $2 betaald, $3 te weinig; de rest blijft open en de klant krijgt de vraag"],
  ["^(\\S+): paid (.+), over by (.+); the excess waits in suspense and a refund is the CFO's decision$", "$1: $2 betaald, $3 te veel; het teveel staat op de tussenrekening en over terugbetalen beslist de CFO"],
  ["^(\\S+ \\S+) names no open invoice: held in suspense until the CFO identifies it$", "$1 noemt geen openstaande factuur: staat op de tussenrekening tot de CFO weet waar de betaling bij hoort"],
  ["^(\\S+ \\S+) for (\\S+), invoiced in (\\S+): held in suspense; the CFO decides whether to accept or return it$", "$1 voor $2, gefactureerd in $3: staat op de tussenrekening; de CFO beslist of het wordt aangenomen of teruggestuurd"],
  // The demo company's name, and a supplier the negotiation simulates.
  ["^(.+) \\(demo company\\)$", "$1 (demobedrijf)"],
  ["^(.+) \\(simulated supplier\\)$", "$1 (nagebootste leverancier)"],
  ["^(.+) \\(test payee\\)$", "$1 (testbegunstigde)"],
  // The agents' learning (src/learning/precedent.ts).
  ["^same supplier$", "dezelfde leverancier"],
  ["^same kind \\((.+)\\)$", "hetzelfde soort (⟦$1⟧)"],
  ["^same amount band \\((\\S+) (\\S+) to (\\S+)\\)$", "dezelfde bedragklasse ($1 $2 tot $3)"],
  ["^same amount band \\((\\S+) (\\S+) and more\\)$", "dezelfde bedragklasse ($1 $2 en meer)"],
  ["^a nearby amount band$", "een naburige bedragklasse"],
  ["^(.+)'s card: most per purchase$", "Kaart van ⟦$1⟧: hoogstens per aankoop"],
  ["^The CFO signed all (\\d+) of (.+?)'s (.+)s for (.+?)( up to \\S+ \\S+)?, and rejected none\\. No setting lets an agent do this alone, so nothing is proposed: each one still waits for the CFO's Face ID\\.$",
    "De CFO tekende alle $1 ⟦$3⟧en van de ⟦$2⟧ voor $4⟦$5⟧, en wees er geen af. Geen instelling laat een agent dit zelf doen, dus er wordt niets voorgesteld: elke betaling wacht nog op de Face ID van de CFO."],
  ["^The CFO signed all (\\d+) of (.+?)'s (.+)s for (.+?)( up to \\S+ \\S+)?, and rejected none\\. Raise \"(.+)\" from EUR (\\S+) to EUR (\\S+)\\? It changes only when the CFO signs it with Face ID\\.$",
    "De CFO tekende alle $1 ⟦$3⟧en van de ⟦$2⟧ voor $4⟦$5⟧, en wees er geen af. \"⟦$6⟧\" verhogen van EUR $7 naar EUR $8? Het verandert pas als de CFO het tekent met Face ID."],
  ["^ up to (\\S+) (\\S+)$", " tot $1 $2"],
  // The authority map's rows with a figure (src/policy/authorityMap.ts).
  ["^(\\S+) (\\S+) a month$", "$1 $2 per maand"],
  ["^(\\S+) (\\S+) a purchase$", "$1 $2 per aankoop"],
  ["^(\\S+) (\\S+) monthly$", "$1 $2 per maand"],
  ["^a purchase above EUR (\\S+) or past EUR (\\S+) in the month; a higher card limit$", "een aankoop boven EUR $1 of voorbij EUR $2 in de maand; een hogere kaartlimiet"],
  ["^(\\S+) test USD$", "$1 test-USD"],
  ["^(\\S+) test USD per dispute; (.+)$", "$1 test-USD per geschil; ⟦$2⟧"],
  ["^(\\S+) test USD on chain \\((\\S+) spent, (\\S+) left\\)$", "$1 test-USD op de chain ($2 uitgegeven, $3 over)"],
  ["^(\\S+) test USD \\(the on-chain mandate's cap\\)$", "$1 test-USD (de grens van het mandaat op de chain)"],
  ["^a refund above (\\S+) each or (\\S+) per dispute$", "een terugbetaling boven $1 per stuk of $2 per geschil"],
  ["^EUR (\\S+) per card, 3 a day$", "EUR $1 per kaart, 3 per dag"],
  ["^a task card above EUR (\\S+), or asked from the phone or by an agent$", "een taakkaart boven EUR $1, of aangevraagd vanaf de telefoon of door een agent"],
  ["^anything above the limit; (.+)$", "alles boven de limiet; ⟦$1⟧"],
  ["^more than (\\S+)x the payee's median of its last (\\d+) paid invoices; (.+)$", "meer dan $1x de mediaan van de laatste $2 betaalde facturen van de begunstigde; ⟦$3⟧"],
  // The other parts of that sentence (src/policy/authorityMap.ts supplierAsks), each before the rest of it.
  ["^a first payment to a payee above EUR (\\S+); (.+)$", "een eerste betaling aan een begunstigde boven EUR $1; ⟦$2⟧"],
  ["^above EUR (\\S+): two people; (.+)$", "boven EUR $1: twee mensen; ⟦$2⟧"],
  ["^at or above EUR (\\S+): Face ID and a security key; (.+)$", "vanaf EUR $1: Face ID en een beveiligingssleutel; ⟦$2⟧"],
  ["^more than (\\S+)x the payee's median of its last (\\d+) paid invoices$", "meer dan $1x de mediaan van de laatste $2 betaalde facturen van de begunstigde"],
  ["^any time until (.+)$", "altijd, tot $1"],
  ["^(.+) \\(MCC (\\d+)\\)$", "⟦$1⟧ (MCC $2)"],
  ["^(.+) \\(outside agent\\)$", "$1 (agent van buiten)"],
  // The partner rails: a token's refusal ("CODE: what") and the recorded run's label.
  ["^([A-Z_]+): (.+)$", "$1: ⟦$2⟧"],
  ["^Recorded live sandbox run of (\\S+) \\(Purser's own test world, test money\\): not this company's figures$", "Vastgelegde live sandboxrun van $1 (de eigen testwereld van Purser, testgeld): niet de cijfers van dit bedrijf"],
  ["^declined (.+)$", "geweigerd $1"],
  // A label of parts ("prototype · Alta testnet · test money"): each part on its own.
  ["^(.+?) · (.+)$", "⟦$1⟧ · ⟦$2⟧"],
  // Tokenisation's facts.
  ["^(\\S+) (\\S+) \\(the invoice's amount scaled down by (\\d+)\\)$", "$1 $2 (het factuurbedrag gedeeld door $3)"],
  ["^(\\S+)% \\(price (\\S+)\\)$", "$1% (prijs $2)"],
  // A card's nickname ("sourcing agent: warehouse and data software"), an agent's own words in a sentence.
  ...IN_SENTENCE.flatMap(([en, nl]) => [
    [`^the ${en} agent's token(.*)$`, `het token van de ${nl}$1`] as const,
    [`^${en} agent: (.+)$`, `${nl}: ⟦$1⟧`] as const,
  ]),
];

/** The read-only GETs whose English the Dutch page translates as it reads them. */
export const NL_DATA_PATHS = /^\/v1\/(dashboard|agents|authority-map|connections(\/mine)?|tokenisation|partner-rails|negotiation\/recorded|airwallex-live\/[a-z_-]+|cards)(\?|$)/;

/**
 * Which strings of each of those answers are Purser's own sentences, by path in the answer ([] for each item of a list).
 * Only these are translated: a name, a merchant, a vendor, a payee, an id or anyone's free text stays as it was synced,
 * even when it reads like a word of the catalogue ("Other", "Metal"). A path with "@name" holds a name with one of
 * Purser's labels after it ("Stockline (test payee)"): only that label is translated, never the name. "@name(key^prefix)"
 * marks it a name only in an item whose key, as synced, starts with that prefix, and a sentence in any other: the
 * authority map's "to" is a task mandate's payees on its "Task: ..." rows ("Metal", alone when it has one payee), and
 * Purser's own sentence on every other row (v1.5.4).
 * Tokenisation's answer is Purser's own record (no company's data), its test shop's name included.
 */
export const NL_DATA_FIELDS: Readonly<Record<string, readonly string[]>> = {
  dashboard: ["spend[].label", "feed[].who", "feed[].text"],
  agents: ["controls", ...["name", "role", "job", "may[]", "may_not[]", "card.pays_for", "rails[]", "decisions[].text", "decisions[].decided_by", "decisions[].precedent.cases[].kind",
    "decisions[].precedent.cases[].outcome_words", "decisions[].precedent.cases[].why[]", "learning.calibration[].kind", "learning.suggestions[].text"].map((f) => `agents[].${f}`)],
  "authority-map": ["name", ...["what", "rail", "per_payment", "in_all", "from", "to@name(what^Task: )", "when", "under", "needs_cfo"].map((f) => `rows[].${f}`)].map((f) => `authority_map.agents[].${f}`),
  connections: ["rule", "money_rule", ...["connections", "money", "planned"].flatMap((g) => ["name", "what", "needs"].map((f) => `${g}[].${f}`))],
  "connections/mine": ["rule", "items[].name", "items[].detail"],
  tokenisation: ["token_life.vic.label", "token_life.vic.purchase.merchant", "token_life.vic.misuse[].merchant", "token_life.agent_tokens.label", "invoice_token.label", "invoice_token.face_value",
    "invoice_token.discount", "invoice_token.stages[].label", "invoice_token.stages[].txs[].what", "invoice_token.steps[].label", "invoice_token.steps[].txs[].what", "agent_cards.label",
    "agent_cards.cards[].holder", "agent_cards.cards[].limits[]", "visa_credential.label"],
  "partner-rails": ["label", "t0.bookings[].what", "t0.bookings[].counterparty@name", "tokens[].events[].outcome", "refusals[].what"],
  "negotiation/recorded": ["label", "supplier@name", "turns[].refused"],
  cards: ["label", "why", "agents[].name", "agents[].reason"],
  "airwallex-live": ["reason"],
};

/**
 * The page's half: nx(text) for one string, nxAll(value, fields) for an answer's sentence fields (nlFields(path) names
 * them), nxOwn(value) for Purser's own constants (every string). Put after I18N_JS; L.x and L.p are the Dutch
 * catalogue's (an English page has neither, and translates nothing).
 * A ⟦ or ⟧ in the text itself is set aside before any pattern runs and put back after, so synced text can never open a
 * translation of its own: only the markers Purser's patterns write are followed. A name's labels (NLN) are the patterns
 * that put a label after the name as it is ("$1 (testbegunstigde)"), never through the catalogue.
 *
 * Served in parts (./parts/page.ts), a Dutch page gets the patterns (L.p) in a file of their own, asked for as the shell
 * starts: api() waits for it before it puts an answer in Dutch (nlReady), four seconds at most and once. Without it an
 * answer's sentence stays English, as it came; nothing else waits for it.
 */
export const NL_JS = String.raw`
const NLX=L.x||{};let NLP=[],NLN=[];
const nlSentences=(p)=>{NLP=p.map(([re,to])=>[new RegExp(re),to]);NLN=NLP.filter(([r,to])=>/^\^\(\.\+\) \\\(/.test(r.source)&&/^\$1 \([^$⟦]*\)$/.test(to))};
nlSentences(L.p||[]);
let nlAsked=null;
const nlReady=()=>nlAsked||(nlAsked=!NL||L.p||typeof partOne!=='function'?Promise.resolve():Promise.race([partOne('dutch'),new Promise((ok)=>setTimeout(ok,4000))]).catch(()=>{}));
const NL_DATA_FIELDS=` + JSON.stringify(NL_DATA_FIELDS) + String.raw`;
function nxIn(s,depth){if(Object.prototype.hasOwnProperty.call(NLX,s))return NLX[s];
  for(const [r,to] of NLP)if(r.test(s)){const out=s.replace(r,to);return depth>6?out.replace(/[⟦⟧]/g,''):out.replace(/⟦([^⟦⟧]*)⟧/g,(m,x)=>nxIn(x,depth+1))}return s}
${/* An amount inside one of Purser's own sentences, as Dutch writes it: "EUR 1850.00" is EUR 1.850,00. */""}
const nlGroup=(n)=>n.replace(/,/g,'').replace(/\B(?=(?:\d{3})+$)/g,'.');
const nlNum=(s)=>{const say=(n,d)=>nlGroup(n)+(d?','+d:'');return s.replace(/((?:\b(?:EUR|USDZ?|GBP)|[€$£])\s?)(\d{1,3}(?:,\d{3})+|\d+(?=\.\d\d))(?:\.(\d\d))?(?!\d|\.\d)/g,(m,c,n,d)=>c+say(n,d)).replace(/(^|[^\d.,])(\d{1,3}(?:,\d{3})+|\d+(?=\.\d\d))(?:\.(\d\d))?(?= (?:EUR|USDZ?|GBP|test-USD)\b)/g,(m,b,n,d)=>b+say(n,d))};
function nx(s){if(!NL||typeof s!=='string'||!s)return s;return nlNum(nxIn(s.replace(/⟦/g,'').replace(/⟧/g,''),0).replace(//g,'⟦').replace(//g,'⟧'))}
function nxName(s){if(!NL||typeof s!=='string'||!s)return s;for(const [r,to] of NLN)if(r.test(s))return s.replace(r,to);return s}
function nxAt(v,p,i,f,up){if(i===p.length)return typeof v==='string'?f(v,up):v;if(p[i]==='[]')return Array.isArray(v)?v.map((x)=>nxAt(x,p,i+1,f,up)):v;
  if(!v||typeof v!=='object'||Array.isArray(v)||!Object.prototype.hasOwnProperty.call(v,p[i]))return v;const o=Object.assign({},v);o[p[i]]=nxAt(v[p[i]],p,i+1,f,v);return o}
function nxAll(v,fields){if(!NL||!fields)return v;const when=(k)=>/@name\(.*\)$/.test(k);
  for(const k of [...fields.filter(when),...fields.filter((x)=>!when(x))]){const c=/@name(?:\((\w+)\^(.*)\))?$/.exec(k);
    const f=!c?nx:c[1]===undefined?nxName:(s,up)=>up&&typeof up[c[1]]==='string'&&up[c[1]].startsWith(c[2])?nxName(s):nx(s);
    v=nxAt(v,k.replace(/@name.*$/,'').replace(/\[\]/g,'.[]').split('.').filter(Boolean),0,f)}return v}
function nlFields(path){const k=String(path).replace(/^\/v1\//,'').replace(/\?.*$/,'').replace(/^airwallex-live\/.*$/,'airwallex-live');return Object.prototype.hasOwnProperty.call(NL_DATA_FIELDS,k)?NL_DATA_FIELDS[k]:null}
function nxOwn(v){if(!NL)return v;if(typeof v==='string')return nx(v);if(Array.isArray(v))return v.map(nxOwn);if(v&&typeof v==='object'){const o={};for(const k of Object.keys(v))o[k]=nxOwn(v[k]);return o}return v}
`;
