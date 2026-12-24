// The words and the least length of a search for the invoices that name a person (24 Dec 2026, GDPR Art. 15):
// apart from src/policy/callbackVerify.ts, which searches, so the Worker's route names them without loading the engine.
/** Why an invoice that names a person is not erased, said with every answer that lists such invoices. */
export const INVOICES_STAY = {
  en: "These invoices stay. Dutch tax law makes the company keep its books for seven years (art. 52 lid 4 AWR). That is why they are not erased (art. 17 lid 3 b AVG).",
  nl: "Deze facturen blijven. De belastingwet laat een bedrijf zijn boeken zeven jaar bewaren (art. 52 lid 4 AWR). Daarom worden ze niet gewist (art. 17 lid 3 b AVG).",
} as const;

/** Fewer letters than this find half the books: such a question is refused, not answered. */
export const PERSON_SEARCH_MIN = 3;
