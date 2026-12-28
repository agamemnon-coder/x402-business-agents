// The words and the least length of a search for the invoices that name a person (24 Dec 2026, GDPR Art. 15):
// apart from src/ap/personSearch.ts, which searches, so the Worker's route names them without loading the engine.
/** Why an invoice that names a person is not erased, said with every answer that lists such invoices. */
export const INVOICES_STAY = {
  en: "These invoices stay. Dutch tax law makes the company keep its books for seven years (art. 52 lid 4 AWR). That is why they are not erased (art. 17 lid 3 b AVG).",
  nl: "Deze facturen blijven. De belastingwet laat een bedrijf zijn boeken zeven jaar bewaren (art. 52 lid 4 AWR). Daarom worden ze niet gewist (art. 17 lid 3 b AVG).",
} as const;

/**
 * What an answer says when a search found nothing: the only words for it, on the page, in the API and in a download. A
 * PDF can show a name that its text does not hold, and no code can tell, so it says where the name was not found and what
 * the owner still does. Never "not found" alone.
 */
export const NOT_FOUND = {
  en: { said: "Not found in the text Purser can read.", then: "Purser can miss a name. Before you answer this person, open the invoices of the supplier they work for and look yourself." },
  nl: { said: "Niet gevonden in de tekst die Purser kan lezen.", then: "Purser kan een naam missen. Open de facturen van de leverancier waar deze persoon werkt en kijk zelf, voordat je antwoord geeft." },
} as const;
export const notFound = (lang: "en" | "nl"): string => `${NOT_FOUND[lang].said} ${NOT_FOUND[lang].then}`;

/** Where a search looked and where not, said with every answer: "not found" is never "nobody names you". */
export const SEARCHED = {
  en: "We looked at the text of each invoice, its file name, and the sender and the subject of the e-mail it came in. We did not look at the rest of that e-mail, and not at words inside a picture. An invoice can still be missing: try another spelling, or the last name alone.",
  nl: "We keken naar de tekst van elke factuur, de naam van het bestand, en de afzender en het onderwerp van de e-mail waarmee hij kwam. We keken niet naar de rest van die e-mail, en niet naar woorden in een plaatje. Er kan toch een factuur ontbreken: probeer ook een andere spelling, of alleen de achternaam.",
} as const;

/** Fewer letters than this find half the books: such a question is refused, not answered. */
export const PERSON_SEARCH_MIN = 3;
