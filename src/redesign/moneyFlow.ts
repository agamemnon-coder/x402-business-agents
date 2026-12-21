// Home's explainer of the money flow (the owner, 20 Nov: "one tasteful animated explainer"): an agent proposes a
// payment, Purser's code checks the limits, above the limit the CFO signs the exact terms with a passkey, it is paid on
// the rail; then one cent is changed after signing and the signature breaks.
//
// Every value is read from /try's two proof files (docs/proof/try-paid.json and try-refused.json, the live /try of
// 15 Nov, a test company, test money): the supplier and amount the CFO signed, the fingerprint (SHA-256) of the signed
// terms, the amount asked one cent later and its own fingerprint. The broken-signature panel shows only while the
// records hold exactly that: a refusal whose signature did not verify, the amount the one field changed, one cent apart,
// and no transfer made. The rails are named as Purser uses them: Airwallex (sandbox) and Alta (testnet).
//
// CSS only, no script. Every word is in sight and drawn in its own colours in every frame (no opacity or wipe on
// text; site audit, 19 Nov), so no frame leaves an empty block: what moves is a dot down the rail, the rail filling,
// the steps' icons lighting up in turn, the passkey ring closing, then the refusal's panel turning red and the changed
// cent ringed once (the owner, 20 Nov: "smooth, purposeful, not busy": one slow loop, nothing bounces or shakes). The
// final state is the default: with reduced motion (or no animation support) the whole flow stands, every step done and
// the refusal in sight.

import { readFileSync } from "node:fs";
import { esc, icon } from "./ui.js";

/** The two records the explainer reads. */
export const MONEY_FLOW_RECORDS = ["docs/proof/try-paid.json", "docs/proof/try-refused.json"] as const;

interface Terms { vendor: string; amount: string; currency: string }
interface Decision { outcome: string; signature: { verified: boolean }; signed_sha256: string; sent_sha256: string; changed: string[]; transfers_before: number; transfers_after: number }
interface Bundle { terms: Terms; terms_sha256: string; decision: Decision; asked: { terms: Terms } | null }

const readBundle = (f: string) => JSON.parse(readFileSync(new URL(`../../${f}`, import.meta.url), "utf8")) as Bundle;
const money = (a: string) => Number(a).toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const cents = (a: string) => Math.round(Number(a) * 100);

export interface MoneyFlowFacts {
  vendor: string;
  /** "EUR 1,850.00": what the CFO signed. */
  amount: string;
  /** The first 8 hex characters of the signed terms' SHA-256. */
  signed: string;
  /** The one-cent change, only while the refused record holds it. */
  cent: { currency: string; asked: string; sent: string } | null;
}

/** The explainer's values from the two records (paid, refused); none when the paid record is not a paid, verified signature. */
export function moneyFlowFacts(paid: Bundle = readBundle(MONEY_FLOW_RECORDS[0]), refused: Bundle | null = readBundle(MONEY_FLOW_RECORDS[1])): MoneyFlowFacts | null {
  const d = paid.decision;
  if (d.outcome !== "paid" || !d.signature.verified || d.signed_sha256 !== paid.terms_sha256 || d.sent_sha256 !== d.signed_sha256) return null;
  const t = paid.terms;
  const r = refused?.decision, asked = refused?.asked?.terms;
  const oneCent = !!(r && asked && r.outcome === "refused" && !r.signature.verified && r.signed_sha256 === d.signed_sha256 && r.sent_sha256 !== r.signed_sha256
    && r.changed.length === 1 && r.changed[0] === "amount" && r.transfers_after === r.transfers_before
    && asked.currency === t.currency && asked.vendor === t.vendor && cents(asked.amount) - cents(t.amount) === 1);
  return {
    vendor: t.vendor, amount: `${t.currency} ${money(t.amount)}`, signed: d.signed_sha256.slice(0, 8),
    cent: oneCent ? { currency: asked!.currency, asked: money(asked!.amount), sent: r!.sent_sha256.slice(0, 8) } : null,
  };
}

/** The four steps' titles, a few words each (the explainer's own words; test/home-story.test.ts holds them). */
export const MONEY_FLOW_STEPS = ["An agent proposes a payment", "Purser's code checks the limits", "The CFO signs the exact terms", "Paid on the rail"] as const;
