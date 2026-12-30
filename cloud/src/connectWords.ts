// What the connections by OAuth (./connect.ts) say to a person, in both languages: the API answers the English, the
// console shows the Dutch (./consoleNl.ts). Only words here, so the console's page never carries the token code.
import type { OAuthProviderName } from "../../src/lib/oauth.js";

/** A connection Purser would do nothing with: it is not offered, and whoever asks for it reads this. A company that has one can still disconnect. */
export const NOT_OFFERED: Partial<Record<OAuthProviderName, { en: string; nl: string }>> = {
  quickbooks: {
    en: "Purser does not send bills to QuickBooks yet, so there is nothing to connect. Download the QuickBooks file under Books and import it there.",
    nl: "Purser stuurt nog geen facturen naar QuickBooks, dus er is niets te koppelen. Download het QuickBooks-bestand bij Boeken en importeer het daar.",
  },
};

/** Why a bill was not sent to Xero, or not yet (./books/xero.ts). What Xero itself says about a bill stays in its own words. */
export const XERO_SAID = {
  taken: { en: "Another push is sending this bill now. Look again in a minute.", nl: "Een andere verzending stuurt deze factuur nu. Kijk over een minuut opnieuw." },
  unseen: { en: "An earlier try had no answer, and Purser cannot see now whether Xero has this bill. It was not sent. Try again later.", nl: "Een eerdere poging kreeg geen antwoord, en Purser kan nu niet zien of Xero deze factuur heeft. Hij is niet verstuurd. Probeer het later opnieuw." },
  no_answer: { en: "Xero gave no clear answer. The next time, Purser first looks whether the bill arrived.", nl: "Xero gaf geen duidelijk antwoord. De volgende keer kijkt Purser eerst of de factuur is aangekomen." },
  refused: { en: "Xero refused the connection. Connect Xero again.", nl: "Xero weigerde de koppeling. Koppel Xero opnieuw." },
  slow: { en: "Xero asked to slow down. Send again in a minute.", nl: "Xero vraagt om het rustiger aan te doen. Verstuur over een minuut opnieuw." },
} as const;
