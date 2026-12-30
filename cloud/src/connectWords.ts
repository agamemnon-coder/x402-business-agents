// What the API says about the connections by OAuth (./connect.ts) and the bills to Xero (./books/xero.ts), in English. The
// console says the same in both languages from its own catalogue (src/ui/i18n.ts cs.conn.unused, cs.conn.xero_why).
import type { OAuthProviderName } from "../../src/lib/oauth.js";

/** What each is called, wherever a person reads it. */
export const PROVIDER_NAME: Readonly<Record<OAuthProviderName, string>> = { airwallex: "Airwallex", moneybird: "Moneybird", xero: "Xero", quickbooks: "QuickBooks Online", exact: "Exact Online" };

/** A connection Purser would do nothing with: it is not offered, and whoever asks for it reads this. A company that has one can still disconnect. */
export const NOT_OFFERED: Partial<Record<OAuthProviderName, string>> = {
  quickbooks: "Purser does not send bills to QuickBooks yet, so there is nothing to connect. Download the QuickBooks file under Books and import it there.",
};

/** Why a bill was not sent to Xero, or not yet, by its code. What Xero itself says about a bill stays in its own words. */
export const XERO_SAID = {
  taken: "Another push is sending this bill now. Look again in a minute.",
  unseen: "An earlier try had no answer, and Purser cannot see now whether Xero has this bill. It was not sent. Try again later.",
  no_answer: "Xero gave no clear answer. The next time, Purser first looks whether the bill arrived.",
  refused: "Xero refused the connection. Connect Xero again.",
  slow: "Xero asked to slow down. Send again in a minute.",
} as const;
