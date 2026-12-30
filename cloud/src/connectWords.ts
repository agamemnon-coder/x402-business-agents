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
