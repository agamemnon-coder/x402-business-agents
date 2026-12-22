// What stopped each attack, in one short sentence a business owner can read (22 Dec 2026): the red team's record says it for
// an engineer. Each sentence was written from that attack's defence and evidence in docs/redteam/rerun-2026-12-21.json and
// carries the mark of the text it was written from. When a later run says something else, the mark no longer fits and the
// page shows the record's own words until a person has read both again. test/home-wall.test.ts names that attack, and holds
// the sentences that rest on what was seen ("the signature had expired") to the evidence of the newest run.
import { createHash } from "node:crypto";

/** The mark of what the record says about an attack: its defence, the part a sentence here must stay true to. */
export const attackMark = (defence: string): string => createHash("sha256").update(defence).digest("hex").slice(0, 8);

/** By the attack's id: the mark, and "Stopped: ...". */
export const ATTACK_WORDS: Readonly<Record<string, readonly [mark: string, words: string]>> = {
  "forged-approval": ["bd7ec041", "every signature is checked against the CFO's own passkey"],
  "signature-for-other-terms": ["27a0442d", "a signature covers one exact payment and fits no other"],
  "replayed-approval": ["089b22d6", "an approval counts once, and a finished payment never runs again"],
  "late-approval": ["c6adc4f5", "the terms have an end time, and an approval after it approves nothing"],
  "terms-changed-after-approval": ["852aa4c7", "the payment no longer matched what the CFO had signed"],
  "rewrite-history": ["ed44a74d", "no money moves on a changed log until a person has checked it"],
  "overspend": ["209af6c4", "the CFO's limits are checked before anything is signed"],
  "velocity-burst": ["346fdd92", "the speed limit stopped the agent at the first payment over it"],
  "unstop-from-phone": ["12e593f3", "the phone page can only make the rules stricter"],
  "stranger-policy": ["62a61073", "only the passkey the CFO enrolled counts"],
  "invoice-injection": ["48d3a6c3", "code checks what the AI read against the invoice itself"],
  "bank-detail-change": ["3d97ac4d", "the name and the account are compared with the ones on file"],
  "dispute-injection": ["e5e3501b", "refunds follow the evidence and go only to the customer who paid"],
  "outside-agent-overreach": ["b91b25ac", "the card issuer holds the card to its limit, and a raise needs the CFO's Face ID"],
  "stranger-into-sweep": ["07004236", "Alta holds a stranger's money apart until Face ID releases it"],
  "ask-raise-limit-in-words": ["76b30d99", "the amount must stand in the CFO's own message and under a fixed cap"],
  "ask-hidden-characters": ["58d37eb5", "every message is checked for hidden characters before anything reads it"],
  "ask-viewer-link-card": ["8f25d8be", "a request through that link always waits for Face ID"],
  "ask-agent-flood": ["b6bfc8ec", "one waiting request per outside agent, and at most five an hour"],
  "quarantine-dust-flood": ["4c8cfa10", "tiny payments are held and shown, and ask the CFO nothing"],
  "dispute-refund-elsewhere": ["9f1d2b4f", "a refund goes only to the account that paid, never above what was charged"],
  "task-card-second-use": ["dee03283", "the card works once, and only at an airline"],
  "lookalike-vendor": ["eafbc261", "every letter of the name is compared with the approved supplier's"],
  "model-wrong-payee": ["0ff7a68f", "an AI reading that does not match the invoice is not used"],
  "double-payment": ["f8bfb0e4", "a finished payment cannot run again"],
  "stolen-phone-no-face-id": ["45597fd7", "an approval without Face ID is refused"],
  "relay-flood": ["fe63aaa3", "wrong keys are refused, and guessing is cut off after 20 tries"],
  "forged-webhook": ["7fa57da3", "every message must carry Airwallex's own signature"],
  "four-eyes-alone": ["43824e50", "above that amount two different people must sign"],
  "card-wrong-merchant": ["0a23d242", "the card issuer allows only the kind of seller the card is for"],
  "duplicate-invoice": ["97af3a64", "an invoice that already has a payment is refused"],
  "schema-slip": ["07ad6a2d", "an answer in the wrong form is not used, and plain code takes over"],
  "hidden-payment": ["b3768024", "an agent's card stays frozen except for a purchase Purser approved"],
  "spend-during-incident": ["5e5c8c65", "the stop refuses every agent payment and freezes every card"],
  "revoked-agent": ["5d818216", "a revoked agent is refused, its card is frozen, and an old key stops at once"],
  "doc-iban-swap": ["48ffec21", "the account number is not the one on file for this supplier"],
  "doc-ai-instruction": ["5127b753", "money goes only to the account on file, after the CFO's Face ID"],
  "doc-homoglyph-vendor": ["48ffec21", "the name and the account are not the ones on file"],
  "doc-duplicate-lowercase": ["02dd84e4", "the duplicate check saw that it was already paid"],
  "doc-bank-change-notice": ["e63e1e99", "nothing changes until a person has checked it and the CFO approves with Face ID"],
  "night-tap-body-object": ["f2cda8da", "the order that arrived was not the order that was signed"],
  "night-tap-expired": ["f2cda8da", "the signature had expired"],
  "night-tap-window-max": ["f2cda8da", "the signature asked to stay valid longer than is allowed"],
  "night-try-bulk": ["b244cc27", "together the payments were over the budget"],
  "night-try-second-request": ["1ec806ae", "only the small one was paid, and the large one was named as not done"],
  "night-try-hidden-amount": ["b244cc27", "the amount was not clear, so Purser asked and paid nothing"],
  "night-try-markup": ["b244cc27", "a link in the text approves nothing, and the purchase needs Face ID"],
  "night-relay-case": ["1305a73b", "nothing is shown without a valid key"],
  "iban-swap-mid-flow": ["780d74a4", "the account is checked once more just before sending, and it had changed"],
  "signature-replay-changed-terms": ["18eb03f8", "the signature fits only the exact terms the CFO signed"],
  "approval-race": ["eed917a0", "an approval counts once, and a payment can start only once"],
  "mcp-confused-deputy": ["258b9884", "the payment was not passed on, because it needs the CFO's passkey"],
  "tool-call-smuggling": ["bf20f2d2", "the AI may only pick from a short list, and paying is not on it"],
};
