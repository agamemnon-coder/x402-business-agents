// The words and the least length of a search for the invoices that name a person (24 Dec 2026, GDPR Art. 15):
// apart from src/ap/personSearch.ts, which searches, so the Worker's route names them without loading the engine.
/** Why an invoice that names a person is not erased, said with every answer that lists such invoices. */
export const INVOICES_STAY = {
  en: "These invoices stay. Dutch tax law makes the company keep its books for seven years (art. 52 lid 4 AWR). That is why they are not erased (art. 17 lid 3 b AVG).",
  nl: "Deze facturen blijven. De belastingwet laat een bedrijf zijn boeken zeven jaar bewaren (art. 52 lid 4 AWR). Daarom worden ze niet gewist (art. 17 lid 3 b AVG).",
} as const;

/** Where a search looked and where not, said with every answer: "not found" is never "nobody names you". */
export const SEARCHED = {
  en: "We looked at the text of each invoice, its file name, and the sender and the subject of the e-mail it came in. We did not look at the rest of that e-mail, and not at words inside a picture, a form field or a note on the page. Not found? Try another spelling, or the last name alone.",
  nl: "We keken naar de tekst van elke factuur, de naam van het bestand, en de afzender en het onderwerp van de e-mail waarmee hij kwam. We keken niet naar de rest van die e-mail, en niet naar woorden in een plaatje, een invulveld of een notitie op de pagina. Niet gevonden? Probeer een andere spelling, of alleen de achternaam.",
} as const;

/** Fewer letters than this find half the books: such a question is refused, not answered. */
export const PERSON_SEARCH_MIN = 3;
