// The one ask that must not wait for a key (24 Dec 2026): stop the agents. While the key to a company's papers is away
// (../sealedContent.ts), such an ask is kept readable, and then only as one of the fixed texts here: which agent, and one
// fixed reason. Nobody's own words, no name and no account stand in it, and its hash gives nothing away. Everything else
// that may only stand sealed is still refused when it stands readable. The CFO signs the stop itself as ever (./asks.ts).
import { askTermsSha256 } from "../../../src/headless/terms.js";

export const STOP_REASON = "asked while the key to this company's papers was away; the reason given was not kept";
const TERMS = (["all", "reader", "checker", "coder", "payer"] as const).map((agent) => ({ agent, reason: STOP_REASON }));
const TEXTS = new Set(TERMS.map((t) => JSON.stringify(t)));
const HASHES = new Set(TERMS.map((t) => askTermsSha256("pause_agent", t)));

/** The terms of a stop as they are kept without a key. */
export const stopTerms = (terms: Record<string, unknown>) => TERMS.find((t) => t.agent === terms.agent)!;

/** Whether a stored value is such a stop's terms or their hash, word for word. */
export const isFixedStop = (table: string, column: string, stored: string): boolean =>
  table === "headless_asks" && (column === "terms_json" ? TEXTS.has(stored) : column === "terms_sha256" && HASHES.has(stored));
