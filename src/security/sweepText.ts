// Which kinds of personal data or secret a stored text holds (P15-010): a key, a whole account number or an e-mail
// address. Pure (no Node module), so the runner's sweep (./storeSweep.ts) and Purser Cloud's (cloud/src/storeSweep.ts)
// use the same test.

import { accountsMasked } from "../lib/personalData.js";
import { withoutSecretForms } from "../lib/secretForms.js";

export type Kind = "secret" | "account" | "address";
export interface Finding { where: string; row: number; kinds: Kind[] }

/** A bearer token; not a WWW-Authenticate challenge's parameter (Bearer resource_metadata="…"). */
const BEARER = /\bBearer\s+(?!\[)[A-Za-z0-9._~+/-]{16,}=*(?![="\\\w])/i;
/** An e-mail address as a log writes one: no spaces round the @, a domain that ends in letters (so neither
 *  "CPU @ 2.10GHz" nor "lighthouse@13.6.0" is one). */
const ADDRESS = /(?<![\w.%+-])[\w.%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/;

/** Which kinds of personal data or secret the text holds. A masked account (…4300), a [redacted] key, a hash or an id
 *  is none. */
export function sweepText(text: string): Kind[] {
  const out: Kind[] = [];
  if (withoutSecretForms(text) !== text || BEARER.test(text)) out.push("secret");
  if (accountsMasked(text) !== text) out.push("account");
  if (ADDRESS.test(text)) out.push("address");
  return out;
}
