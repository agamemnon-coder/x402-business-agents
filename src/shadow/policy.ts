// Shadow mode: the CFO policy a replay runs under (src/shadow/replay.ts). Read from a ledger: the company's own in
// Purser Cloud's engine (its policy in force: the limit to pay alone only when the CFO signed it), or a new, empty one
// on the command line, which holds Purser's secure defaults (no limit to pay alone: the CFO signs every payment). Any
// override is for the replay only and is said so in the report; nothing here writes to the ledger.

import { blockedPayees } from "../ap/checks.js";
import type { DB } from "../db/open.js";
import { aloneLimitInForce, sourceWords } from "../policy/aloneLimit.js";
import { policyValue } from "../policy/rules.js";
import { plainCents } from "../policy/withinLimit.js";
import { checkWindows } from "../world/settings.js";
import type { ShadowPolicy } from "./replay.js";

export interface ShadowOverrides {
  /** The limit to pay alone for this replay, in EUR ("2000.00"); null: none; undefined: the ledger's own. */
  aloneLimit?: string | null;
  /** Other policy values for this replay, by key (approval.anomaly_multiple: "4"). */
  values?: Record<string, string>;
}

/** The policy in force in `db`, with the overrides on top. Throws on an override that is not a plain amount. */
export function shadowPolicyOf(db: DB, o: ShadowOverrides = {}): ShadowPolicy {
  const own = aloneLimitInForce(db);
  let aloneLimit: ShadowPolicy["aloneLimit"] = own ? { currency: own.currency, amount: own.amount } : null;
  let aloneLimitSource = own ? sourceWords(own.source) : "none set: the CFO signs every payment (Purser's default)";
  if (o.aloneLimit !== undefined) {
    if (o.aloneLimit !== null && !((plainCents(o.aloneLimit) ?? 0) > 0)) throw new Error(`the limit to pay alone is a plain amount in EUR above zero, like 2000.00, not ${JSON.stringify(o.aloneLimit)}`);
    aloneLimit = o.aloneLimit === null ? null : { currency: "EUR", amount: o.aloneLimit };
    aloneLimitSource = o.aloneLimit === null ? "none, set for this replay" : "set for this replay only (--alone-limit): not signed by the CFO";
  }
  const values = o.values ?? {};
  return {
    value: (key) => (key === "ap.alone_eur" ? aloneLimit?.amount ?? "" : key in values ? values[key]! : policyValue(db, key)),
    aloneLimit, aloneLimitSource, windows: checkWindows(db), blocked: blockedPayees(db), db,
  };
}
