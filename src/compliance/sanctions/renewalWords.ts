// The words about the sanctions list's own daily renewal in Purser Cloud (cloud/src/sanctionsRenewal.ts), in Dutch and
// English: why a renewal did not happen, and what the owner's alarm says (src/ops/uptime.ts). Data only, no imports: a
// page or a source's answer never puts a word in here.

export interface TwoWords { en: string; nl: string }

/** Why the list was not renewed. One of these, word for word; the details are in the Worker's log. */
export const RENEWAL_WHY = {
  source_down: { en: "The EU's site did not give the file.", nl: "De site van de EU gaf het bestand niet." },
  busy: { en: "The EU's site is busy and asked Purser to come back later.", nl: "De site van de EU is druk en vroeg Purser later terug te komen." },
  wrong_host: { en: "The EU's site pointed to another address. That is not followed.", nl: "De site van de EU verwees naar een ander adres. Dat wordt niet gevolgd." },
  size: { en: "The EU's file has a size that cannot be right.", nl: "Het bestand van de EU heeft een grootte die niet kan kloppen." },
  broken: { en: "The EU's file could not be read as a sanctions list.", nl: "Het bestand van de EU was niet te lezen als sanctielijst." },
  old_source: { en: "The EU made this file more than 60 days ago.", nl: "De EU maakte dit bestand meer dan 60 dagen geleden." },
  older: { en: "The EU's file is older than the list in use.", nl: "Het bestand van de EU is ouder dan de lijst in gebruik." },
  same_date: { en: "The EU's file changed but kept its date.", nl: "Het bestand van de EU is veranderd maar hield dezelfde datum." },
  shrunk: { en: "Many names on the list in use are gone from the EU's file.", nl: "Veel namen op de lijst in gebruik staan niet meer in het bestand van de EU." },
  no_measure: { en: "Purser's own copy of the list could not be read, so there was nothing to compare the EU's file with.", nl: "De eigen kopie van de lijst was niet te lezen. Het bestand van de EU kon dus nergens mee worden vergeleken." },
  other_lists: { en: "The list in use also holds UN or US names. Only a person can renew that one.", nl: "In de lijst in gebruik staan ook namen van de VN of de VS. Die kan alleen een mens vernieuwen." },
  not_stored: { en: "The new list could not be stored.", nl: "De nieuwe lijst kon niet worden opgeslagen." },
  unfinished: { en: "The renewal started and did not finish.", nl: "Het vernieuwen begon en kwam niet af." },
  not_tried: { en: "The daily renewal did not run.", nl: "Het dagelijkse vernieuwen heeft niet gelopen." },
  unread: { en: "How the last renewal went could not be read.", nl: "Hoe het laatste vernieuwen ging, was niet te lezen." },
} as const satisfies Record<string, TwoWords>;
export type RenewalCode = keyof typeof RENEWAL_WHY;
export const isRenewalCode = (x: unknown): x is RenewalCode => typeof x === "string" && Object.hasOwn(RENEWAL_WHY, x);

/** The alarm's two steps: `late` once the list is past day 3 and was not renewed, `old` from day 5, or when there is none. */
export const LIST_LATE_DAYS = 3;
export const LIST_OLD_DAYS = 5;
export const LIST_ALARM = {
  late: { en: "The sanctions list is more than 3 days old and does not renew itself.", nl: "De sanctielijst is meer dan 3 dagen oud en vernieuwt zichzelf niet." },
  old: { en: "The sanctions list is 5 days old or more. From day 7 payments above the limit wait.", nl: "De sanctielijst is 5 dagen oud of ouder. Vanaf dag 7 wachten betalingen boven de limiet." },
  missing: { en: "There is no sanctions list. Payments above the limit wait now.", nl: "Er is geen sanctielijst. Betalingen boven de limiet wachten nu." },
} as const satisfies Record<string, TwoWords>;
export const LIST_FIX: TwoWords = { en: "To renew it by hand: npm run sanctions:update, merge and deploy.", nl: "Zelf vernieuwen: npm run sanctions:update, mergen en deployen." };
export const LIST_FRESH: TwoWords = { en: "Sanctions list renewed", nl: "Sanctielijst vernieuwd" };
export const LIST_SUBJECT = {
  late: { en: "Sanctions list not renewed", nl: "Sanctielijst niet vernieuwd" },
  old: { en: "Sanctions list too old", nl: "Sanctielijst te oud" },
  missing: { en: "No sanctions list", nl: "Geen sanctielijst" },
} as const satisfies Record<keyof typeof LIST_ALARM, TwoWords>;
