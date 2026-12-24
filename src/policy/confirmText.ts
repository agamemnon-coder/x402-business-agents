// The confirmation of an approval in words (30 Nov, layer 4; src/policy/cooldown.ts builds it from the signed terms).
// Its own module with one import, so Purser Cloud's Worker (cloud/src/alerts.ts) says it without the ledger's code.

import { grouped, inert } from "../lib/inert.js";

export interface ConfirmedLine { proposal_id: string; amount: string; currency: string; payee: string; account_last4: string | null; invoice_no: string | null }

/** What a person signed, read from the signed terms; nothing in it comes from the page they signed on. */
export interface Confirmation extends ConfirmedLine {
  kind: string;
  terms_sha256: string;
  approver: string;
  approved_at: string;
  /** The cancel window, or 0 when none is set: the payment runs at once. */
  minutes: number;
  not_before: string | null;
  /** When the signed terms run out: after that nothing runs on them. */
  expires_at: string;
  /** A batch's lines (empty for one payment). */
  lines: ConfirmedLine[];
  test_money: boolean;
  /** A practice payment that goes out at once (./practiceNow.ts): the window it does not wait is said to be there. */
  practice?: true;
}

const when = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
const money = (currency: string, amount: string) => (currency ? `${inert(currency, 3)} ${grouped(amount)}` : inert(amount, 120));
const lineWords = (l: ConfirmedLine) =>
  `${money(l.currency, l.amount)} to ${inert(l.payee, 80)}${l.account_last4 ? `, account ending ${inert(l.account_last4, 4)}` : ""}${l.invoice_no ? `, invoice ${inert(l.invoice_no, 60)}` : ""}`;

/**
 * The message: what was signed, when it runs, and how to cancel (`cancelHow`, Purser's own words: where and how the
 * CFO cancels, a link to the console at most). It approves nothing and carries no token or code.
 */
export function confirmationText(c: Confirmation, cancelHow: string): { subject: string; text: string } {
  const tag = c.test_money ? "[TEST MONEY] " : "";
  // The title is on a lock screen and in a mail provider's index: no amount, name or number. What was signed is in the text.
  const subject = `${tag}You approved ${c.lines.length ? `${c.lines.length} payments` : "a payment"}`;
  const runs = c.not_before
    ? `It runs at ${when(c.not_before)}, at the end of your cancel window (${c.minutes} minutes). To cancel it before then: ${cancelHow}.`
    : c.practice ? `It goes out now: this is a practice invoice that Purser made, paid by the made-up bank inside Purser. Your own payments wait in your cancel window first.`
    : `It runs now: no cancel window is set (approval.cooldown_minutes in the CFO policy). If it has not run yet, to cancel it: ${cancelHow}.`;
  const text = [
    `${tag}Purser: a payment was approved (${inert(c.approver, 80)}). This is what was signed, as Purser holds it:`,
    c.lines.length ? `${c.lines.length} payments, ${money(c.currency, c.amount)} in all:` : `${lineWords(c)}.`,
    ...c.lines.slice(0, 10).map((l) => `- ${lineWords(l)} (${inert(l.proposal_id, 20)})`),
    ...(c.lines.length > 10 ? [`- and ${c.lines.length - 10} more`] : []),
    `Proposal ${c.proposal_id}, terms SHA-256 ${c.terms_sha256.slice(0, 12)}…, approved ${when(c.approved_at)}.`,
    runs,
    // Approved late in the terms' life: they run out inside the window, so nothing runs on them; the invoice is planned again.
    ...(c.not_before && c.expires_at && Date.parse(c.expires_at) <= Date.parse(c.not_before) ? [`But its terms run out at ${when(c.expires_at)}, before the window ends: nothing is paid on them, and the invoice is planned again for a new signature.`] : []),
    "If you did not approve exactly this, cancel it and tell your team: the page you signed on may not have been Purser's own.",
    "This message approves nothing.",
  ].join("\n");
  return { subject, text };
}

/** The confirmation as Purser Cloud's engine hands it to the Worker to send: rendered in the engine, from the signed terms. */
export interface ConfirmationMessage { proposal_id: string; terms_sha256: string; approved_at: string; subject: string; text: string }

/**
 * How the CFO cancels in Purser Cloud, in the confirmation's words: the console, signed in with the passkey. No token or
 * code: the console asks for the passkey session, and a key cannot cancel (POST /v1/engine/proposals/{id}/cancel).
 */
export const cloudCancelHow = (origin: string, proposalId: string) => `sign in to Purser Cloud with your passkey (${origin}/) and press "Cancel this payment" on ${proposalId}`;
