// The rule for the limit an agent may pay up to alone, on the last record of it (src/policy/aloneLimit.ts says where the
// limit comes from). Apart, with no ledger behind it, so the Worker can say the limit in words (cloud/src/ask/own.ts)
// without carrying the engine (test/cloud-engine.test.ts). It reads what it is given and decides nothing else.

import { repeatsEarlierChange } from "./policyRows.js";

/** A plain amount, as src/policy/withinLimit.ts plainCents reads one (test/alone-limit-signed.test.ts holds the two together). */
const PLAIN = /^(\d{1,9})\.(\d{2})$/;

export const ALONE_KEY = "ap.alone_eur";
/** The audit row of a payment code approved within a limit to pay alone. Here, at the bottom of the imports, because the audit pack reads it while it loads. */
export const WITHIN_LIMIT = "proposal.within_limit";
/** The audit event of a test company's default limit: not signed by the CFO. */
export const SYSTEM_DEFAULT = "policy.system_default";
/** How the record and verify name such a limit. */
export const SYSTEM_DEFAULT_LABEL = "system default of a /try test company (TRY_ALONE_LIMIT), not signed by the CFO";
/**
 * A trial's limit (21 Dec 2026, cloud/src/try/pilotFive.ts): the amount its visitor chose once at its start, in a test
 * company on test money; written by its seed like the demo's default, under its own label, never signed by the CFO.
 */
export const TRIAL_DEFAULT_LABEL = "the trial visitor's own limit, chosen once at the start of a test company (test money), not signed by the CFO";
/** The only labels a default may carry; any other label is no limit. */
export const DEFAULT_LABELS: readonly string[] = [SYSTEM_DEFAULT_LABEL, TRIAL_DEFAULT_LABEL];

export type AloneSource = { kind: "signed"; proposal_id: string } | { kind: "system_default"; label: string };
export interface AloneRecord { currency: "EUR"; amount: string; source: AloneSource; seq: number }

export const validLimit = (v: unknown): v is string => typeof v === "string" && PLAIN.test(v) && Number(v) > 0;

/** A row of the audit log about ap.alone_eur, and the events that count as its record. */
export interface AloneRow { seq: number; event: string; payload_json: string }
export const ALONE_EVENTS: readonly string[] = ["policy.changed", SYSTEM_DEFAULT, "setting.changed"];

/**
 * The rule itself, on every record of the limit in audit order (ALONE_EVENTS), wherever they are kept: the ledger
 * (aloneLimitRecord) or a company's copy of its audit log (cloud/src/ask/own.ts, to say the limit in words). The last one
 * counts, and the ones before it say whether it may: a signed change counts at its first row only (./policyRows.ts), and a
 * default nobody signed only while no change of the limit was ever recorded, which is when its seed writes one.
 * `signedBy` gives the policy change a person signed with a passkey that the last record comes from, or null.
 */
export function aloneFrom(rows: readonly AloneRow[], signedBy: (payload: { proposal_id?: unknown; to?: unknown }) => string | null): AloneRecord | null {
  const last = rows.at(-1);
  if (!last) return null;
  let payload: { proposal_id?: unknown; to?: unknown; value?: unknown; label?: unknown };
  try { payload = JSON.parse(last.payload_json) as typeof payload; } catch { return null; }
  if (last.event === SYSTEM_DEFAULT) {
    if (rows.some((r) => r.event === "policy.changed")) return null;
    return validLimit(payload.value) && typeof payload.label === "string" && DEFAULT_LABELS.includes(payload.label) ? { currency: "EUR", amount: payload.value, source: { kind: "system_default", label: payload.label }, seq: last.seq } : null;
  }
  if (last.event !== "policy.changed" || !validLimit(payload.to) || repeatsEarlierChange(rows, last)) return null;
  const signed = signedBy(payload);
  return signed ? { currency: "EUR", amount: payload.to, source: { kind: "signed", proposal_id: signed }, seq: last.seq } : null;
}
