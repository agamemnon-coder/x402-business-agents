// The words about the daily reading of the FIDO Alliance's list of unsafe kinds of approval key in Purser Cloud
// (cloud/src/keyModels.ts), in Dutch and English: why it was not read, and what the owner's alarm says
// (src/ops/uptime.ts). Data only: a page or a source's answer never puts a word in here.
import type { TwoWords } from "../compliance/sanctions/renewalWords.js";

/** Why the list was not read. One of these, word for word; the details are in the Worker's log. */
export const KEY_MODELS_WHY = {
  source_down: { en: "The FIDO Alliance's site did not give the file.", nl: "De site van de FIDO Alliance gaf het bestand niet." },
  busy: { en: "The site with the file is busy and asked Purser to come back later.", nl: "De site met het bestand is druk en vroeg Purser later terug te komen." },
  wrong_host: { en: "The FIDO Alliance's site, or its file, pointed to an address Purser does not ask.", nl: "De site van de FIDO Alliance, of het bestand, verwees naar een adres dat Purser niet vraagt." },
  size: { en: "The file has a size that cannot be right.", nl: "Het bestand heeft een grootte die niet kan kloppen." },
  not_verified: { en: "The file's signature could not be trusted. Nothing in it was used.", nl: "De handtekening onder het bestand was niet te vertrouwen. Er is niets uit gebruikt." },
  broken: { en: "The file was signed well but could not be read.", nl: "Het bestand was goed getekend maar niet te lezen." },
  stale: { en: "The FIDO Alliance's file is past its own end date.", nl: "Het bestand van de FIDO Alliance is over zijn eigen einddatum." },
  older: { en: "The file is older than the list in use.", nl: "Het bestand is ouder dan de lijst in gebruik." },
  not_stored: { en: "The new list could not be stored.", nl: "De nieuwe lijst kon niet worden opgeslagen." },
  unfinished: { en: "The reading started and did not finish.", nl: "Het lezen begon en kwam niet af." },
  not_tried: { en: "The daily reading did not run.", nl: "Het dagelijkse lezen heeft niet gelopen." },
  unread: { en: "How the last reading went could not be read.", nl: "Hoe het laatste lezen ging, was niet op te vragen." },
} as const satisfies Record<string, TwoWords>;
export type KeyModelsCode = keyof typeof KEY_MODELS_WHY;
export const isKeyModelsCode = (x: unknown): x is KeyModelsCode => typeof x === "string" && Object.hasOwn(KEY_MODELS_WHY, x);

/** The alarm: the last good reading is more than this many days ago, and the reading fails. As patient as the sanctions list's. */
export const KEYS_LATE_DAYS = 3;
export const KEYS_LATE: TwoWords = { en: "The list of unsafe kinds of key was not read for more than 3 days.", nl: "De lijst met onveilige soorten sleutels is al meer dan 3 dagen niet gelezen." };
export const KEYS_MEANS: TwoWords = {
  en: "Every key keeps working, and a kind that was already on the list stays stopped. A kind reported since then is stopped once the list is read. Purser asks again by itself; the Worker's log (key_models_not_read) has the details.",
  nl: "Elke sleutel blijft werken, en een soort die al op de lijst stond blijft gestopt. Een soort die sindsdien is gemeld, stopt zodra de lijst is gelezen. Purser vraagt het vanzelf opnieuw; de details staan in het log van de Worker (key_models_not_read).",
};
export const KEYS_SUBJECT: TwoWords = { en: "List of unsafe keys not read", nl: "Lijst met onveilige sleutels niet gelezen" };
export const KEYS_READ: TwoWords = { en: "List of unsafe keys read again", nl: "Lijst met onveilige sleutels weer gelezen" };
