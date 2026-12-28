// The papers of a case, filled in from its record, in Dutch and English: the notice to a customer, the fields the
// supervisor's form asks for, the message to people concerned, a short status line, and the row for a register. Drafts
// only: code writes them, a person reads and sends them, and nothing here sends anything. What is not known is written
// as not known, and what only a person can fill in is a marked gap, counted (gapsIn), never a guess. Short sentences:
// the AP asks for about ten words, fifteen at most, in a message to people.
import { KIND_WORDS, type Auto, type CaseState, type Kind } from "./cases.js";
import { encryptionHelps, GROUP_WORDS, GROUPS, UNKNOWN_WORDS, type Impact, type Unknown } from "./impact.js";
import type { Lang, Words } from "./law.js";
import { csvCell } from "../lib/csv.js";

export const CONTACT = "privacy@purseragent.com";
/** A place only a person can fill in. */
const GAP: Words = { en: "[FILL IN: ", nl: "[VUL IN: " };
const gap = (l: Lang, en: string, nl: string) => `${GAP[l]}${l === "nl" ? nl : en}]`;
export const gapsIn = (text: string): number => (text.match(/\[(?:FILL IN|VUL IN): /g) ?? []).length;

/** A moment in Dutch time, with the zone said: the form and the customer read a clock on a wall. */
export function moment(iso: string | null, l: Lang): string {
  if (!iso) return l === "nl" ? "niet bekend" : "not known";
  return new Intl.DateTimeFormat(l === "nl" ? "nl-NL" : "en-GB", { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso)) + (l === "nl" ? " (Nederlandse tijd)" : " (Dutch time)");
}
const num = (n: number | null, l: Lang) => (n === null ? (l === "nl" ? "niet bekend" : "not known") : new Intl.NumberFormat(l === "nl" ? "nl-NL" : "en-GB").format(n));
const li = (xs: string[]) => xs.map((x) => `- ${x}`).join("\n");

/** What happened, in one or two sentences a customer can repeat. Names no other customer. */
export const HAPPENED: Record<Kind, Words> = {
  our_device: { en: "A device of Purser's was lost or stolen. It was signed in to our system.", nl: "Een apparaat van Purser is kwijt of gestolen. Het was ingelogd in ons systeem." },
  device: { en: "A device at your company was lost or stolen. It was signed in to Purser.", nl: "Een apparaat van uw bedrijf is kwijt of gestolen. Het was ingelogd bij Purser." },
  api_key: { en: "A key that gives programs access to your data in Purser became known to others.", nl: "Een sleutel waarmee programma's bij uw gegevens in Purser kunnen, is bij anderen bekend geworden." },
  account: { en: "Someone signed in to your company in Purser who should not have.", nl: "Iemand heeft bij uw bedrijf in Purser ingelogd die dat niet mocht." },
  supplier: { en: "A company that works for Purser was hacked. Your data may have been there.", nl: "Een bedrijf dat voor Purser werkt is gehackt. Uw gegevens stonden daar mogelijk." },
  wrong_recipient: { en: "Data of your company was shown or sent to someone it was not meant for.", nl: "Gegevens van uw bedrijf zijn getoond of gestuurd aan iemand voor wie ze niet waren." },
  unknown: { en: "We found signs that others could reach data of your company. We do not know the cause yet.", nl: "Wij zagen tekenen dat anderen bij gegevens van uw bedrijf konden. De oorzaak weten we nog niet." },
};

/** What the customer must do, besides deciding whether to report. */
const CHECK: Words = { en: "Check the lists of people, passkeys, keys and webhooks in Purser. Remove what you do not know.", nl: "Controleer de lijsten met mensen, passkeys, sleutels en webhooks in Purser. Verwijder wat u niet kent." };
const DO: Record<Kind, Words[]> = {
  our_device: [],
  device: [{ en: "Lock and wipe the device, if you have not yet.", nl: "Vergrendel en wis het apparaat, als dat nog niet is gebeurd." }, { en: "Remove the passkey of that device in Purser, under People.", nl: "Verwijder de passkey van dat apparaat in Purser, bij Mensen." }, CHECK],
  api_key: [{ en: "Make a new key in Purser. The old one no longer works.", nl: "Maak in Purser een nieuwe sleutel. De oude werkt niet meer." }, { en: "Find out where the old key was kept, and take it away there.", nl: "Zoek uit waar de oude sleutel stond en haal hem daar weg." }, CHECK],
  account: [CHECK],
  supplier: [], wrong_recipient: [], unknown: [],
};
/** A leaked supplier list is used for false invoices: said to every customer. */
const WATCH: Words = { en: "Be extra careful with a changed account number. Call the supplier on a number you already had.", nl: "Wees extra alert op een gewijzigd rekeningnummer. Bel de leverancier op een nummer dat u al had." };
const DECIDE: Words = { en: "Decide whether you must report this to the Dutch supervisor (AP). The law gives 72 hours from when you know, in principle from this message. Unsure? The AP advises to report.", nl: "Beslis of u dit moet melden bij de Autoriteit Persoonsgegevens (AP). De wet geeft 72 uur vanaf het moment dat u het weet: in principe vanaf dit bericht. Twijfelt u? De AP raadt aan te melden." };
const REGISTER: Words = { en: "Write it in your own register of data breaches, also when you do not report it. The file in Purser helps.", nl: "Zet het in uw eigen datalekregister, ook als u niet meldt. Het bestand in Purser helpt daarbij." };

export const todo = (kind: Kind): Words[] => [DECIDE, REGISTER, ...DO[kind], WATCH];

const measuresOf = (s: CaseState, l: Lang): string[] => (Object.values(s.frozen).filter((f) => f.ok).map((f) => f.action) as Auto[]).filter((a) => a !== "seal_evidence").map((a) => AUTO_DONE[a][l]).concat(s.manual.filter((m) => m.done_at && !m.action.startsWith("customer_")).map((m) => MEASURE_DONE[m.action]?.[l] ?? "").filter(Boolean));
/** A freeze as something done, for a reader outside: never "these companies", which says there are others. */
const AUTO_DONE: Record<Auto, Words> = {
  platform_freeze: { en: "Changes in Purser were stopped for everyone", nl: "Wijzigingen in Purser zijn voor iedereen stilgezet" }, end_sessions: { en: "Everyone at your company was signed out", nl: "Iedereen bij uw bedrijf is uitgelogd" },
  end_new_access: { en: "Keys and open invitations made at your company in this period were revoked", nl: "Sleutels en open uitnodigingen die in deze periode bij uw bedrijf zijn gemaakt, zijn ingetrokken" },
  revoke_key: { en: "The leaked key was revoked", nl: "De gelekte sleutel is ingetrokken" }, revoke_all_keys: { en: "All keys of your company were revoked", nl: "Alle sleutels van uw bedrijf zijn ingetrokken" }, seal_evidence: { en: "The security log was kept as evidence", nl: "Het beveiligingslog is als bewijs bewaard" },
};
/** A manual step as something done, for a reader outside. */
const MEASURE_DONE: Partial<Record<string, Words>> = {
  wipe_device: { en: "The device was locked and wiped", nl: "Het apparaat is vergrendeld en gewist" }, replace_admin_key: { en: "The access of that device to our system was replaced", nl: "De toegang van dat apparaat tot ons systeem is vervangen" },
  sign_out_accounts: { en: "The device was signed out of our other accounts", nl: "Het apparaat is uitgelogd bij onze andere accounts" }, rotate_supplier_secret: { en: "The keys and passwords that company had were replaced", nl: "De sleutels en wachtwoorden die dat bedrijf had zijn vervangen" },
  ask_supplier: { en: "That company was asked in writing what was taken", nl: "Aan dat bedrijf is schriftelijk gevraagd wat er is gepakt" }, ask_recipient: { en: "Whoever got the data was asked to delete it", nl: "Aan wie de gegevens kreeg is gevraagd ze te wissen" },
};

const groupsOf = (im: Impact, l: Lang): string[] => GROUPS.filter((g) => im.groups[g] !== 0).map((g) => `${GROUP_WORDS[g][l]}: ${num(im.groups[g] ?? null, l)}`);

export function encryptionSays(kind: Kind, im: Impact, l: Lang): string {
  const f = im.encryption, nl = l === "nl";
  const key = f.key === "customer" ? (nl ? "uw eigen sleutel" : "your own key") : (nl ? "een sleutel van Purser" : "a key of Purser's");
  const files = f.files === "all" ? (nl ? `De bestanden waren versleuteld met ${key}.` : `The files were encrypted with ${key}.`)
    : f.files === "some" ? (nl ? `Een deel van de bestanden was versleuteld met ${key}. Niet versleuteld: ${num(f.plain, l)}.` : `Some files were encrypted with ${key}. Not encrypted: ${num(f.plain, l)}.`)
      : f.files === "none" ? (nl ? "De bestanden waren niet apart versleuteld." : "The files had no encryption of their own.")
        : f.files === "no_files" ? (nl ? "Er waren geen bestanden." : "There were no files.") : (nl ? "Of alle bestanden versleuteld waren, is niet bekend." : "Whether all files were encrypted is not known.");
  const rows = nl ? "Namen, bedragen en datums stonden alleen op een versleutelde schijf." : "Names, amounts and dates were only on an encrypted disk.";
  const help = encryptionHelps(kind) === "no" ? (nl ? "Dat helpt hier niet: wie zo binnenkomt, ziet alles leesbaar." : "That does not help here: whoever gets in this way sees it all readable.")
    : (nl ? "Dat helpt alleen als de sleutel veilig is gebleven." : "That helps only if the key stayed safe.");
  return `${files} ${rows} ${help}`;
}

export const unknownsOf = (s: CaseState, im: Impact | null): Unknown[] => [...new Set<Unknown>([...(s.answers.since ? [] : ["since" as const]), ...(im?.unknown ?? [])])];
const sharedFacts = (s: CaseState, state: "known" | "unknown") => s.facts.filter((f) => f.share && f.state === state).map((f) => f.text);

const period = (s: CaseState, l: Lang) => l === "nl"
  ? `Begin: ${moment(s.answers.since, l)}. Einde: ${s.ongoing === "no" ? moment(s.stopped_at, l) : s.ongoing === "yes" ? "het loopt nog" : "niet bekend"}.`
  : `Start: ${moment(s.answers.since, l)}. End: ${s.ongoing === "no" ? moment(s.stopped_at, l) : s.ongoing === "yes" ? "still going on" : "not known"}.`;

const drill = (s: CaseState, l: Lang) => (s.drill ? (l === "nl" ? "OEFENING. Er is niets gelekt.\n\n" : "DRILL. Nothing leaked.\n\n") : "");

export interface Paper { subject: string; text: string }

/** To one customer: only its own numbers, and nothing about any other. */
export function customerNotice(s: CaseState, company: string, im: Impact | null, l: Lang): Paper {
  const nl = l === "nl", k = s.answers.kind, doing = measuresOf(s, l);
  const counts = im ? li(groupsOf(im, l).concat(im.oldest ? [nl ? `Facturen van ${im.oldest} tot en met ${im.newest}` : `Invoices from ${im.oldest} to ${im.newest}`] : [])) || (nl ? "- Wij vonden geen gegevens van uw bedrijf." : "- We found no data of your company.") : (nl ? "- Nog niet geteld." : "- Not counted yet.");
  const unknown = [...unknownsOf(s, im).map((u) => UNKNOWN_WORDS[u][l]), ...sharedFacts(s, "unknown")];
  const known = sharedFacts(s, "known");
  return {
    subject: `${s.drill ? (nl ? "OEFENING: " : "DRILL: ") : ""}${nl ? "Belangrijk: datalek met gegevens van uw bedrijf" : "Important: data breach with data of your company"} (${s.id})`,
    text: drill(s, l) + [
      `${nl ? "Aan" : "To"}: ${company}`,
      `${nl ? "Wat is er gebeurd" : "What happened"}\n${HAPPENED[k][l]}${known.length ? `\n${li(known)}` : ""}\n${period(s, l)}`,
      `${nl ? "Om welke gegevens het kan gaan" : "Which data it may be"}\n${nl ? "Dit konden anderen bereiken. Of ze het deden, weten we niet zeker." : "Others could reach this. Whether they did, we do not know for sure."}\n${counts}`,
      ...(im ? [`${nl ? "Was het versleuteld?" : "Was it encrypted?"}\n${encryptionSays(k, im, l)}`] : []),
      `${nl ? "Wat we nog niet weten" : "What we do not know yet"}\n${unknown.length ? li(unknown) : nl ? "- Niets dat we kennen." : "- Nothing we are aware of."}`,
      `${nl ? "Wat wij hebben gedaan" : "What we did"}\n${doing.length ? li(doing) : nl ? "- Nog niets dat uw gegevens raakt." : "- Nothing yet that touches your data."}`,
      `${nl ? "Wat u moet doen" : "What you must do"}\n${li(todo(k).map((w) => w[l]))}`,
      nl ? `Vragen? Mail ${CONTACT} en noem ${s.id}. Wij sturen meer zodra we het weten.` : `Questions? Mail ${CONTACT} and name ${s.id}. We send more as soon as we know it.`,
      gap(l, "your name and a phone number that is answered", "je naam en een telefoonnummer dat wordt opgenomen"),
    ].join("\n\n") };
}

/** To the people concerned: for Purser's own data by Purser, or for a customer to adapt for its own people. */
export function peopleMessage(s: CaseState, l: Lang, sender: string | null): Paper {
  const nl = l === "nl", k = s.answers.kind;
  const what: Words = k === "supplier" ? { en: "A company that works for us was hacked.", nl: "Een bedrijf dat voor ons werkt is gehackt." } : k === "wrong_recipient" ? { en: "Your data went to someone it was not meant for.", nl: "Uw gegevens gingen naar iemand voor wie ze niet waren." }
    : k === "our_device" || k === "device" ? { en: "A device with access to your data was lost or stolen.", nl: "Een apparaat met toegang tot uw gegevens is kwijt of gestolen." } : { en: "Someone could reach your data who should not.", nl: "Iemand kon bij uw gegevens die dat niet mocht." };
  return {
    subject: `${s.drill ? (nl ? "OEFENING: " : "DRILL: ") : ""}${nl ? "Belangrijk: datalek met uw persoonsgegevens" : "Important: data breach with your personal data"}`,
    text: drill(s, l) + [
      nl ? `Dit bericht gaat over een datalek bij ${sender ?? gap(l, "", "de naam van uw organisatie")}.` : `This message is about a data breach at ${sender ?? gap(l, "the name of your organisation", "")}.`,
      `${nl ? "Wat is er gebeurd" : "What happened"}\n${what[l]}\n${period(s, l)}`,
      `${nl ? "Welke gegevens van u" : "Which data of yours"}\n${gap(l, "exactly which data, for example name, e-mail address, account number", "precies welke gegevens, bijvoorbeeld naam, e-mailadres, rekeningnummer")}`,
      `${nl ? "Wat er kan gebeuren" : "What can happen"}\n${nl ? "Iemand kan zich voordoen als een bedrijf dat u kent. U kunt een valse mail, een vals telefoontje of een valse factuur krijgen." : "Someone may pretend to be a company you know. You may get a false e-mail, call or invoice."}`,
      `${nl ? "Wat u kunt doen" : "What you can do"}\n${li(nl ? ["Klik niet op links in onverwachte berichten.", "Betaal niet op een nieuw rekeningnummer zonder te bellen.", "Bel met een nummer dat u al had.", "Geef nooit codes of wachtwoorden door."] : ["Do not click links in messages you did not expect.", "Do not pay to a new account number without calling.", "Call a number you already had.", "Never pass on codes or passwords."])}`,
      `${nl ? "Wat wij doen" : "What we do"}\n${li(measuresOf(s, l).length && sender ? measuresOf(s, l) : [nl ? "De toegang is gestopt en we zoeken uit wat er is gebeurd." : "Access was stopped and we are finding out what happened."])}`,
      `${nl ? "Vragen" : "Questions"}\n${sender ? CONTACT : gap(l, "who people can call or mail", "wie mensen kunnen bellen of mailen")}`,
    ].join("\n\n") };
}

export interface Field { n: string; field: string; value: string; by: "code" | "person" }

/**
 * The AP's form, field by field, as its question list of September 2022 numbers it (docs/compliance/breach-law.md): for
 * Purser's own data (company null), or as a help for one customer to file its own.
 */
export function supervisorFields(s: CaseState, im: Impact | null, l: Lang, company: { id: string; name: string } | null): Field[] {
  const nl = l === "nl", out: Field[] = [], own = company === null, k = s.answers.kind;
  const add = (n: string, en: string, n2: string, value: string | null, ge = "", gn = "") => out.push({ n, field: nl ? n2 : en, value: value ?? gap(l, ge || "by hand", gn || "met de hand"), by: value === null ? "person" : "code" });
  const g = im?.groups;
  const yes = (v: number | null | undefined) => v === null || v === undefined || v > 0;
  add("1.1", "Kind of notice", "Soort melding", nl ? "Nieuwe melding" : "New notice");
  add("1.2", "Law", "Wet", nl ? "AVG" : "GDPR");
  add("1.3", "Reported to other supervisors", "Gemeld bij andere toezichthouders", null, "yes or no, and which", "ja of nee, en welke");
  add("2", "People in more than one country", "Mensen in meer dan één land", null, "yes or no, and which countries", "ja of nee, en welke landen");
  add("3.1", "Organisation", "Organisatie", own ? null : `${company.name}. ${gap(l, "KvK number, address and sector", "KvK-nummer, adres en sector")}`, "Purser's legal name, KvK number, address and sector", "Pursers officiële naam, KvK-nummer, adres en sector");
  add("3.2", "Reporter and contact", "Melder en contactpersoon", null, "name, function, e-mail, direct phone", "naam, functie, e-mail, direct telefoonnummer");
  add("3.3", "Other organisations involved", "Andere betrokken organisaties", own ? null : nl ? `Purser (verwerker), ${CONTACT}, zaak ${s.id}` : `Purser (processor), ${CONTACT}, case ${s.id}`, "for example the supplier it went wrong at", "bijvoorbeeld de leverancier waar het misging");
  add("4.1", "Still going on", "Loopt het nog", s.ongoing === "unknown" ? (nl ? "Niet bekend" : "Not known") : s.ongoing === "yes" ? (nl ? "Ja" : "Yes") : nl ? "Nee" : "No");
  add("4.1.1", "Start", "Begin", moment(s.answers.since, l));
  add("4.1.2", "End", "Einde", s.stopped_at ? moment(s.stopped_at, l) : nl ? "Niet bekend" : "Not known");
  add("4.2", "Found on", "Ontdekt op", moment(s.opened_at, l));
  add("4.3", "How it was found", "Hoe het is ontdekt", null, "a message, a sign in the log, a call", "een bericht, een teken in het log, een telefoontje");
  const known = own ? s.aware_at : s.told[company.id]?.when ?? null;
  add("4.4", "Known since", "Bekend sinds", known ? moment(known, l) : own ? (nl ? "Nog niet besloten" : "Not decided yet") : null, "when you read Purser's message", "wanneer u het bericht van Purser las");
  add("4.5", "Reason, if later than 72 hours", "Reden, als het later dan 72 uur is", null, "only when late", "alleen als het te laat is");
  add("5.1", "What happened to the data", "Wat er met de gegevens gebeurde", nl ? "Mogelijk ingezien of gekopieerd door anderen" : "Possibly viewed or copied by others");
  add("5.2", "Kind of incident", "Soort incident", KIND_WORDS[k][l]);
  add("5.3", "Description", "Beschrijving", [own ? null : HAPPENED[k][l], ...sharedFacts(s, "known")].filter(Boolean).join(" ") || null, "what happened, in your words", "wat er gebeurde, in je eigen woorden");
  const kinds = im ? [yes(g!.people) || yes(g!.suppliers) ? (nl ? "Naam" : "Name") : "", yes(g!.people) || yes(g!.mail) ? (nl ? "Contactgegevens" : "Contact details") : "", yes(g!.accounts) || yes(g!.payments) ? (nl ? "Financiële gegevens (rekeningnummer, bedragen)" : "Financial data (account number, amounts)") : ""].filter(Boolean).join("; ") : "";
  add("6.1", "Kinds of data", "Soorten gegevens", kinds || null, "name, contact details, financial data, other", "naam, contactgegevens, financiële gegevens, anders");
  add("6.2", "Special kinds of data (health and such)", "Bijzondere gegevens (zoals gezondheid)", null, "none that Purser asks for; an invoice may still hold some", "Purser vraagt ze niet; op een factuur kunnen ze toch staan");
  const rec = g && [g.people, g.suppliers, g.invoices, g.payments, g.files, g.mail].reduce<number | null>((a, x) => (a === null || x === null || x === undefined ? null : a + x), 0);
  add("6.3.1", "Number of records (one row is one record)", "Aantal gegevensrecords (één rij is één record)", im ? num(rec ?? null, l) : null, "count or estimate", "tel of schat");
  add("7.1", "Groups of people", "Groepen mensen", im ? (nl ? "Medewerkers; leveranciers en hun contactpersonen" : "Employees; suppliers and their contact persons") : null, "for example visitors, people who asked for a pilot", "bijvoorbeeld bezoekers, mensen die een pilot aanvroegen");
  add("7.3", "Number of people", "Aantal mensen", im ? (g!.people === null || g!.suppliers === null ? (nl ? "Niet bekend" : "Not known") : nl ? `Minstens ${num(g!.people!, l)} mensen met een login. Leveranciers: ${num(g!.suppliers!, l)}; hoeveel daarvan een persoon zijn, is niet bekend.` : `At least ${num(g!.people!, l)} people with a login. Suppliers: ${num(g!.suppliers!, l)}; how many of them are a person is not known.`) : null, "lowest and highest number", "laagste en hoogste aantal");
  add("8.1", "Encrypted", "Versleuteld", im ? encryptionSays(k, im, l) : null, "how, and with which key", "hoe, en met welke sleutel");
  add("9.2", "Consequences for people", "Gevolgen voor mensen", nl ? "Valse facturen, oplichting en nepberichten in hun naam" : "False invoices, fraud and fake messages in their name");
  const risk = own ? s.supervisor.decision?.risk : null;
  add("9.3", "How serious", "Hoe ernstig", risk ? `${{ unlikely: nl ? "Verwaarloosbaar of beperkt" : "Negligible or limited", risk: nl ? "Beperkt of aanzienlijk" : "Limited or significant", high: nl ? "Aanzienlijk of zeer groot" : "Significant or very large" }[risk]}. ${s.supervisor.decision!.reason}` : null, "negligible, limited, significant or very large, and why", "verwaarloosbaar, beperkt, aanzienlijk of zeer groot, en waarom");
  const pd = s.people.decision;
  add("10.1", "Telling the people", "De mensen informeren", own && (s.people.told || pd) ? (s.people.told ? (nl ? `Ja, op ${moment(s.people.told.when, l)}` : `Yes, on ${moment(s.people.told.when, l)}`) : pd!.report ? (nl ? "Ja, dat gaat nog gebeuren" : "Yes, that is still to come") : `${nl ? "Nee" : "No"}: ${pd!.reason}`) : null, "yes, when and how; or no, and why", "ja, wanneer en hoe; of nee, en waarom");
  add("10.2", "Measures", "Maatregelen", measuresOf(s, l).join("; ") || null, "what was done", "wat er is gedaan");
  add("11", "Preliminary or final", "Voorlopig of volledig", s.ongoing === "no" && !unknownsOf(s, im).length ? (nl ? "Volledig" : "Final") : nl ? "Voorlopig; aanvulling binnen vier weken" : "Preliminary; the rest within four weeks");
  return out;
}

/** One line for whoever asks how it stands. No customer's name, no number that identifies one. */
export function statusLine(s: CaseState, now: string, l: Lang): string {
  const nl = l === "nl", told = s.companies.filter((t) => s.told[t]).length, d = s.drill ? (nl ? "OEFENING. " : "DRILL. ") : "";
  const st = s.closed ? (nl ? "gesloten" : "closed") : s.no_breach ? (nl ? "geen datalek, met reden vastgelegd" : "no breach, with the reason on record") : s.aware_at ? (nl ? "datalek vastgesteld" : "breach confirmed") : nl ? "in onderzoek" : "being looked into";
  const run = s.ongoing === "no" ? (nl ? "gestopt" : "stopped") : nl ? "nog niet zeker gestopt" : "not surely stopped";
  return nl ? `${d}${s.id}, ${moment(now, l)}: ${st}; ${run}; ${told} van ${s.companies.length} geraakte klanten ingelicht${s.own_data ? `; AP: ${s.supervisor.told ? "gemeld" : s.supervisor.decision && !s.supervisor.decision.report ? "besloten niet te melden" : "nog niet gemeld"}` : ""}.`
    : `${d}${s.id}, ${moment(now, l)}: ${st}; ${run}; ${told} of ${s.companies.length} affected customers told${s.own_data ? `; AP: ${s.supervisor.told ? "reported" : s.supervisor.decision && !s.supervisor.decision.report ? "decided not to report" : "not reported yet"}` : ""}.`;
}

/** What a customer sees in its portal and gets as a file: made once when the owner shows it, then kept as it was. */
export interface Shown {
  format: "purser.breach-notice/v1"; case: string; drill: boolean; kind: Kind; since: string | null; ongoing: CaseState["ongoing"]; stopped_at: string | null; told_at: string | null;
  impact: Impact | null; unknown: Unknown[];
  words: Record<Lang, { happened: string; facts: string[]; period: string; data: string[]; encryption: string | null; unknown: string[]; did: string[]; todo: string[] }>;
}
export function shownTo(s: CaseState, tenant: string, im: Impact | null): Shown {
  const w = (l: Lang) => ({ happened: HAPPENED[s.answers.kind][l], facts: sharedFacts(s, "known"), period: period(s, l), data: im ? groupsOf(im, l) : [], encryption: im ? encryptionSays(s.answers.kind, im, l) : null,
    unknown: [...unknownsOf(s, im).map((u) => UNKNOWN_WORDS[u][l]), ...sharedFacts(s, "unknown")], did: measuresOf(s, l), todo: todo(s.answers.kind).map((x) => x[l]) });
  return { format: "purser.breach-notice/v1", case: s.id, drill: s.drill, kind: s.answers.kind, since: s.answers.since, ongoing: s.ongoing, stopped_at: s.stopped_at, told_at: s.told[tenant]?.when ?? null, impact: im, unknown: unknownsOf(s, im), words: { en: w("en"), nl: w("nl") } };
}

/** The customer's file for its own register: the columns the AP names (facts, consequences, measures) and the gaps it fills in itself. */
export function registerCsv(n: Shown, l: Lang, shownAt: string): string {
  const nl = l === "nl", w = n.words[l];
  const rows: [string, string][] = [
    [nl ? "Kenmerk bij Purser" : "Reference at Purser", n.case + (n.drill ? (nl ? " (OEFENING)" : " (DRILL)") : "")],
    [nl ? "Ingelicht door Purser op" : "Told by Purser on", moment(n.told_at ?? shownAt, l)],
    [nl ? "Wat is er gebeurd" : "What happened", [w.happened, ...w.facts].join(" ")],
    [nl ? "Periode" : "Period", w.period],
    [nl ? "Welke gegevens en hoeveel" : "Which data and how much", w.data.join("; ") || (nl ? "Niet geteld" : "Not counted")],
    [nl ? "Versleuteling" : "Encryption", w.encryption ?? (nl ? "Niet bekend" : "Not known")],
    [nl ? "Nog niet bekend" : "Not known yet", w.unknown.join(" ")],
    [nl ? "Gevolgen voor mensen" : "Consequences for people", gap(l, "what it can mean for your people and suppliers", "wat het kan betekenen voor uw mensen en leveranciers")],
    [nl ? "Maatregelen van Purser" : "Measures by Purser", w.did.join("; ") || (nl ? "Nog geen" : "None yet")],
    [nl ? "Uw eigen maatregelen" : "Your own measures", gap(l, "what you did", "wat u deed")],
    [nl ? "Gemeld bij de AP" : "Reported to the AP", gap(l, "yes, with date and number; or no, and why", "ja, met datum en nummer; of nee, en waarom")],
    [nl ? "Mensen ingelicht" : "People told", gap(l, "yes, when and how; or no, and why", "ja, wanneer en hoe; of nee, en waarom")],
    [nl ? "Besloten door" : "Decided by", gap(l, "who decided", "wie dit besloot")],
  ];
  return "\ufeff" + [[nl ? "Onderdeel" : "Item", nl ? "Inhoud" : "Content"], ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}
