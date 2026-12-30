// What the API says about the connections by OAuth (./connect.ts), in English. The console says the same in both languages
// from its own catalogue (src/ui/i18n.ts cs.conn.unused).
import type { OAuthProviderName } from "../../src/lib/oauth.js";

/** What each is called, wherever a person reads it. */
export const PROVIDER_NAME: Readonly<Record<OAuthProviderName, string>> = { airwallex: "Airwallex", moneybird: "Moneybird", xero: "Xero", quickbooks: "QuickBooks Online", exact: "Exact Online" };

/** A connection Purser would do nothing with: it is not offered, and whoever asks for it reads this. A company that has one can still disconnect. */
export const NOT_OFFERED: Partial<Record<OAuthProviderName, string>> = {
  quickbooks: "Purser does not send bills to QuickBooks yet, so there is nothing to connect. Download the QuickBooks file under Books and import it there.",
};
