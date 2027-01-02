// One company's engine as the cloud's routes see it (cloud/src/engine/routes.ts): the actions of the engine host
// (src/engine/host.ts), every one async, with plain data going in and coming out (a document's bytes as a
// Uint8Array), so the same interface is answered by an engine in this process (cloud/src/engine/node.ts, for tests
// and local runs) and by a Durable Object behind a stub. The cloud hands the company in when it asks for the engine
// (CloudEnv.engine(tenantId)); no method names a company.
//
// Only types are imported here: nothing of the engine reaches the Worker's bundle through this file.
import type { BookedLine, BookingLineInput, BookingView } from "../../../src/ap/changeBooking.js";
import type { BooksPlan, BooksRepaired, RepairRefusal } from "./booksRepair.js";
import type { OutsideAct } from "../../../src/ap/paidElsewhere.js";
import type { EngineEvent } from "../../../src/engine/events.js";
import type { FinderResult } from "../../../src/finder/ledger.js";
import type { ScanName } from "../../../src/ap/scanName.js";
import type { MonthEndView } from "../../../src/accounting/monthEnd.js";
import type { SheetView, StatementView } from "../../../src/statement/ledger.js";
import type { ProposeVia } from "../../../src/engine/requestedBy.js";
export type { ProposeVia } from "../../../src/engine/requestedBy.js";
import type { PayeeOnFile } from "../../../src/engine/payeeOnFile.js";
import type { InvoicesAsked, InvoiceView, NegotiatedFacts, OrderRecord, OrdersView, PaySignedResult, PayeeView, ProposalView, ReconExceptionView, RemoveLineRefusal, Settled, StoppedFile, TermsView, UploadResult, VaultFile } from "../../../src/engine/host.js";
import type { ComposeInput, ComposeRefusal, SupplierOnFile } from "../../../src/engine/tryWorld.js";
import type { SandboxInvoice } from "../../../src/sandbox/generator.js";
import type { BankFileView, NameCheckView, PasskeyFinished } from "../../../src/engine/host.js";
import type { SecurityArea, SecurityChange } from "../../../src/policy/securitySettings.js";
import type { LedgerSealed } from "../../../src/db/sealedCount.js";
import type { MoneySli } from "../../../src/ops/moneySli.js";
import type { BillCalls, BillCallView, CallbackQueue, CallbackTaskView, ContactView } from "../../../src/engine/callbacks.js";
import type { PolicyWait, SecondPerson } from "../../../src/policy/loosenWait.js";
import type { ContactErasure, ContactPerson } from "../../../src/policy/callbackVerify.js";
export type { CallbackQueue, CallbackTaskView, ContactView };
import type { AloneDeclined, PaidAlone } from "../../../src/ap/pay.js";
import type { Peer } from "../../../src/ap/supplierQuestion.js";
import type { CorrectionFields } from "../../../src/lib/correctionFields.js";
import type { SelfPayAnswer, SelfPayState } from "../../../src/engine/selfPay.js";
import type { AwxView } from "../../../src/engine/awxActions.js";
import type { CheckpointHealth } from "../../../src/audit/checkpointer.js";
import type { PaymentDossier } from "../../../src/dossier/dossier.js";
import type { OutlineAnswer, ProofPeriod, RowsAnswer } from "../../../src/audit/proofPeriod.js";
import type { EvidenceAnswer } from "../../../src/evidence/disputePack.js";
import type { ShadowReport } from "../../../src/shadow/replay.js";
import type { PasskeyProof } from "../../../src/guard/undo.js";
import type { ImportBy, ImportResult } from "../../../src/payouts/statementRecon.js";
import type { OwnAccountView, OwnBankState } from "../../../src/payouts/ownBank.js";
import type { BankAnswer, FlaggedLine } from "../../../src/lib/ownBankWords.js";
import type { ApprovalLogAnswer } from "../../../src/approvallog/log.js";
import type { KeyLogAnswer } from "../../../src/keylog/log.js";
import type { ConfirmationMessage } from "../alerts.js";

export type { AwxView, BankFileView, NameCheckView, PasskeyFinished };
import type { FxQuoteNote } from "./liveFx.js";
import type { PayoutNote, SimulateReason } from "./livePayout.js";

export type { ComposeInput, ComposeRefusal, EngineEvent, InvoicesAsked, InvoiceView, PaySignedResult, ProposalView, Settled, StoppedFile, SupplierOnFile, TermsView, UploadResult, VaultFile };

/** Where the engine stands: always test money (the stand-in bank), the approval passkey, the bank's balances, both chains. */
export interface EngineStatus {
  mode: "test_money";
  passkey: { credential_id: string; label: string } | null;
  /** Every active approval key: whose (the cloud's id for the person), how it was authorised, until when it cools off (src/engine/host.ts). */
  passkeys?: { credential_id: string; label: string; person: string | null; how: "first" | "endorsed" | "cosigned" | "recovery" | "restart"; cooling_until: string | null; /** When it was added. */ enrolled_at?: string; /** Its model is reported unsafe: it approves nothing new (src/passkey/modelStatus.ts). */ model_stopped?: { model: string; status: string }; /** The approval key that confirmed it, in its cooling-off, is of such a model by now. */ confirmer_stopped?: true; /** No post-quantum key can be bound to it (src/passkey/pqLeg.ts legRefusal), where payments need one. */ no_leg?: true }[];
  /** Whether an approval also needs a post-quantum key: switched on, and in force once one is bound (src/engine/host.ts). */
  require_hybrid?: { on: boolean; enforced: boolean; large_above?: string | null };
  /** The recovery of a lost post-quantum key that runs or is ready (src/passkey/pqLegRecovery.ts OpenRecovery), only while there is one. */
  pq_recovery?: { recovery_id: string; partner_credential_id: string; confirmed_by: string[]; not_before: string; use_until: string; ready: boolean };
  /** The active security keys (the second key of high-risk payments) and whose each is (null: nobody on record). */
  security_keys?: { credential_id: string; label: string; person: string | null; model_stopped?: { model: string; status: string } }[];
  balances: Record<string, string>;
  chains: { audit: boolean; ledger: boolean };
  /** The CFO's emergency stop (src/policy/emergencyStop.ts): on, nothing of this company is paid; since when, by which proposal. */
  emergency_stop?: { on: boolean; since: string | null; proposal_id: string | null };
  /** The alarm pause a critical alarm armed (src/policy/alarmPause.ts), only while it stands: nothing is paid until `until`. */
  alarm_pause?: { id: string; armed_at: string; until: string; trigger: string };
  /** No supplier's account can be read at Airwallex (src/policy/payeeAtBank.ts), only while that lasts: since when, for how many payees. */
  payees_unreadable?: { since: string; payees: number };
  /** A pilot that has not seen a payment go out yet: the practice invoice its first signature can pay at once (src/engine/host.ts). */
  practice_first?: string;
  practice_limit?: { currency: string; amount: string };
  /** The discounts suppliers print for paying early that can still be taken (src/ap/printedDiscount.ts): shown only, never acted on. */
  discounts?: { id: string; vendor: string; currency: string; until: string; keep: string }[];
  /** A person's stop of all payments (src/policy/personStop.ts), only while it stands: who, since when, and what it does not reach. */
  person_stop?: { id: string; at: string; by: string; by_id: string | null; sent: number; files: number; waiting: number };
  /**
   * 30 Nov: the audit log against its latest signed checkpoint (./checkpoints.ts): state off (PURSER_CLOUD_CHECKPOINT_KEY
   * not set, as before), ok, mismatch (payments, loosening policy changes and key enrolments are refused) or broken; the
   * company's checkpoint key's id and public key (what npm run verify-audit trusts), the latest checkpoint, the alarms.
   */
  audit_checkpoints?: CheckpointHealth & {
    /** 30 Nov (security review item 4): each time the company's checkpoints started afresh, newest last; each a critical security event told to every owner. */
    resets?: { at: string; reason: "first_use" | "owner_reset" | "anchor_missing"; stored: number; key_id: string; told_at: string | null }[];
  };
  /** The CFO's cancel window (src/policy/cooldown.ts): its minutes (0: off) and the approved payments waiting in it. */
  cancel_window?: { minutes: number; waiting: { proposal_id: string; not_before: string }[]; held?: { proposal_id: string; state: "awaiting" | "held"; at: string; reason: string | null }[] };
  /** The CFO's rule for high-risk payments as it stands: each setting (src/policy/secondKey.ts SECOND_KEY_KEYS) and its value, "" or "off" when not in force. */
  second_key_rule?: Record<string, string>;
}

export interface EngineApi {
  status(): Promise<EngineStatus>;
  /** The treasury's test money, floors and payees on the stand-in bank; safe to repeat. */
  seed(): Promise<void>;
  /** A document through the inbox: filed, read and checked. What the inbox refuses is thrown, in its own words ("...; nothing was filed"). */
  upload(doc: { bytes: Uint8Array; filename: string; mime?: string; sender_auth?: string; /** Handed in by a flow (../flow.ts), or without a look at who sent it: held for a person. */ came_by?: "flow" | "unseen"; /** When the mail came to the company's own address: said by ../edge/inbox.ts fileMail alone. */ arrived_at?: string }): Promise<{ kind: string; sha256: string; invoice: InvoiceView | null; filed?: number; mail?: { brought: number; left: { n: number; why: string }[] } }>;
  /** All of them, or a part, read from the ledger once: only these ids, only what came in from a moment on, or none in these states. */
  invoices(o?: InvoicesAsked): Promise<InvoiceView[]>;
  /** The short row of every invoice (src/engine/host.ts peers): reads only, and looks nothing up. */
  peers(): Promise<Peer[]>;
  /** What the company's invoices say together (src/finder/ledger.ts): reads only. `paid`, `refused`: ids the company marked so in its own process. */
  finder(paid: string[], refused?: string[]): Promise<FinderResult>;
  /** The supplier's name cut out of a held scan, and the one on file (src/ap/scanName.ts): a piece of the document, so its caller looks first whether the document may be opened. Null: nothing to show. */
  scanName(invoiceId: string): Promise<ScanName | null>;
  /** The month-end clerk (src/engine/monthEnd.ts): the list of a month that is over (null: it is not), a person's press on a line, the Controller's look, and the month's package. It pays nothing and closes no month. */
  monthEnd(month: string): Promise<MonthEndView | null>;
  monthEndPress(p: { month: string; id: string; about: string; answer: "book" | "leave" | "open"; invoices?: string[]; person: string }): Promise<{ ok: true; view: MonthEndView } | { ok: false; code: string; reason: string }>;
  monthEndLook(month: string): Promise<MonthEndView | null>;
  monthEndPackage(month: string, names?: Record<string, string>, lang?: "en" | "nl"): Promise<{ name: string; bytes: Uint8Array } | null>;
  /** A supplier's statement of account beside its invoices (src/statement/ledger.ts): reads only. Null: no such document in this company. */
  statement(id: string, paid: { id: string; on: string | null }[], refused: string[], unsure?: string[]): Promise<StatementView | null>;
  /** The same for the text of a sheet somebody has open in Excel, a row of it a line (../../node-host/azure/officeExcel.ts): with what each line came to. Nothing of it is kept. */
  statementText(text: string, paid: { id: string; on: string | null }[], refused: string[], unsure?: string[]): Promise<SheetView>;
  invoice(id: string): Promise<InvoiceView | null>;
  /** Files the invoice's payment for approval; a reason not to comes back in the engine's words, and no proposal is made. */
  /** Within the company's limit to pay alone, the agent's payment also runs: `alone` and `settled` say so (src/engine/host.ts propose). */
  /** `via` (v1.7.0, agent identity): an outside agent's channel and key id, recorded on the proposal (src/engine/requestedBy.ts). */
  /** `from` "own_bank": as a file for the company's own bank (src/payouts/ownBank.ts): always a person's Face ID, never paid alone. */
  /** `by` "pressed": somebody signed in pressed a button that says it pays. Without it nothing is paid alone that only a model reads so (src/ap/pay.ts). */
  propose(invoiceId: string, via?: ProposeVia, from?: "own_bank", personFirst?: string, by?: "pressed"): Promise<{ ok: true; proposal: ProposalView; alone?: PaidAlone; settled?: Settled; airwallex_payout?: PayoutNote; alone_declined?: AloneDeclined } | { ok: false; reason: string }>;
  proposal(id: string): Promise<ProposalView | null>;
  /**
   * `rp`: the relying party of the request's host (cloud/src/hostOrigin.ts); without it, the engine's own. `add`: one more
   * key of this person beside theirs (a security key for the company safe, a second device), at most
   * MAX_APPROVAL_KEYS_PER_PERSON (src/engine/host.ts); without it the new key replaces the one under the person's name.
   * `by`: the signed-in person, the only one who may finish this registration. `user_id`: its own user handle.
   */
  passkeyStart(rp?: { rpId: string; origin: string }, add?: { person: string }, by?: { person: string }): Promise<{ challenge: string; code: string; exclude: string[]; user_id: string }>;
  /**
   * label: the person's name, shown; person: the cloud's id for them, by which forgetPasskey finds the passkey. While
   * another key is active the new one needs `endorsement` (an active key's signature, checked by the engine), or the
   * cloud's word in `cosigned` (a second owner's passkey, checked by the cloud) or `recovered` (two platform admins);
   * then it cools off for `coolingOffMs` (src/engine/host.ts passkeyFinish).
   */
  passkeyFinish(a: { code: string; credential: unknown; label: string; person: string; endorsement?: unknown; cosigned?: { by: string }; cosignRefused?: string; recovered?: { by: string }; coolingOffMs?: number; /** The company has another CFO: its first key cools off as well. */ notAlone?: true }): Promise<PasskeyFinished>;
  /** A security key (the second key of high-risk payments) for `person` (the cloud's id; label: their name, shown), who has an approval passkey; `rp` as for passkeyStart. */
  securityKeyStart(a: { label: string; person: string; rp?: { rpId: string; origin: string } }): Promise<{ ok: true; challenge: string; user_id: string; exclude: string[] } | { ok: false; reason: string }>;
  securityKeyFinish(a: { label: string; person: string; credential: unknown }): Promise<{ ok: true; credential_id: string } | { ok: false; reason: string }>;
  /**
   * The CFO's rule for high-risk payments as a policy change to approve with Face ID (its keys only). `by`: the signed-in
   * person who asks, as their passkey is labelled, signed into the terms as the proposer, who then never approves it.
   */
  proposeSecondKey(changes: { key: string; to: string }[], by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }>;
  /** The CFO's emergency stop, pulled (true) or lifted (false), as a policy change that changes nothing until the CFO approves it with the passkey; `by` as for proposeSecondKey. */
  emergencyStop(on: boolean, by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }>;
  /** A signed-in person stops every payment at once, with no signature (src/policy/personStop.ts); stopping twice is one stop. */
  paymentStop(a: { by: string; by_id: string }): Promise<{ stop: { id: string; at: string; by: string; by_id: string | null }; already: boolean; sent: number; files: number; waiting: number }>;
  /** Started again: a policy change that names exactly the stop standing now, and changes nothing until an approval passkey signs it. */
  paymentStart(by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }>;
  /** A passkey's signature over a proposal's exact terms; only an approval pays, and what follows is in settled. */
  /** A key in its cooling-off is refused: code cooling_off, with cooling_until. */
  /**
   * 30 Nov (layer 4): a payment's answer carries `confirmation`, what was signed as the engine holds it, for the cloud to
   * send to the company's alert targets; in the CFO's cancel window it is not paid yet and `cooldown_until` says until when.
   */
  /** `person`: the signed-in person, by the cloud's id; a key that is not theirs is refused (code not_your_key), and nothing is stored. */
  approve(a: { proposal_id: string; terms_sha256: string; credential: unknown; person: string; hold?: boolean; pq?: unknown }): Promise<{ status: string; message: string; settled: Settled | null; held?: true; /** The signature itself was not a right one of a right key: for the security log, never in the answer. */ signature_refused?: true; code?: "cooling_off" | "copy_held" | "supplier_collects" | "account_differs" | "not_your_key" | "pq_key_missing"; cooling_until?: string; cooldown_until?: string; confirmation?: ConfirmationMessage }>;
  /** The company's Security settings area (src/policy/securitySettings.ts): existing policy keys, grouped, as they stand. */
  securitySettings(): Promise<SecurityArea & { self_pay?: SelfPayState }>;
  /** The company's money SLIs over a window of days (X-PLAN-103; src/ops/moneySli.ts), from its own ledger. */
  moneySlo(days?: number): Promise<MoneySli>;
  /**
   * A change there: what tightens applies at once (audited); what loosens needs `freshPasskey` and then goes as a policy
   * change the CFO signs with the passkey (a second person above approval.policy_sod_eur). `by`, `byId` as for proposeSecondKey.
   */
  changeSecurity(changes: { key: string; to: string }[], a: { by: string; byId?: string; freshPasskey: boolean }): Promise<{ ok: true; applied: SecurityChange[]; proposed: SecurityChange[]; proposal: ProposalView | null; not_kept?: string } | { ok: false; code: string; reason: string }>;
  /** The CFO's cancel window (approval.cooldown_minutes) as a policy change to approve with the passkey; `by` as for proposeSecondKey. */
  proposeCooldown(minutes: number, by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }>;
  /** The signed changes that make a rule less strict and wait a day, or for a second person (src/policy/loosenWait.ts). */
  policyWaits(): Promise<PolicyWait[]>;
  /** A second person's passkey over exactly these terms (../looseningWait.ts checked it); `retry` then starts the change. */
  policyWaitConfirm(a: SecondPerson & { proposal_id: string; terms_sha256: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** A person stops one that waits: closed for good, the old rule stays. */
  policyWaitStop(a: { proposal_id: string; by: string; by_id: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** One line out of a waiting batch, with the person's own passkey over exactly that batch and line; the others wait as a new batch (null: none left). Pays nothing. */
  removeLine(a: { batch_id: string; line: string; credential: unknown; person: string }): Promise<{ ok: true; removed: string; proposal: ProposalView | null } | { ok: false; code: RemoveLineRefusal; reason: string; cooling_until?: string }>;
  /** The CFO cancels an approved payment before it is paid (a batch with its lines, also one not signed yet); closed for good and audited. */
  cancel(proposalId: string, by: string): Promise<{ ok: true; cancelled: string[] } | { ok: false; reason: string }>;
  /**
   * Try again: an approved payment whose execution failed while its payout may be at the bank is run once more by the
   * executor's own resume path (never a second payment), then followed, booked, archived and fed. One that failed before
   * anything was sent is closed already: its invoice is filed and signed again. Anything else answers nothing_to_retry
   * and nothing runs. `not_begun`: still approved, refused by no check; the alarm asks again later.
   * neverLeft: refused while a payout of it may be at the bank (the payment's page asks so).
   */
  retry(proposalId: string, o?: { neverLeft?: boolean }): Promise<{ status: "retried" | "nothing_to_retry"; message: string; settled: Settled | null; again_at?: string; not_begun?: true }>;
  /**
   * 30 Nov (security review item 2): whether the confirmation of an approval in the cancel window reached an alert
   * target. Delivered: it is paid when its window ends. Not: it is held (retry refuses it) until a person releases or
   * cancels it. Only a payment still awaiting its confirmation moves (state none otherwise).
   */
  confirmation(a: { proposal_id: string; delivered: boolean; reason?: string }): Promise<{ state: "delivered" | "held" | "none" }>;
  /** A signed-in approver releases a payment held for its confirmation; cooldown_until: when its window ends (the object's alarm pays it then). */
  releaseHold(a: { proposal_id: string; by: string }): Promise<{ ok: true; cooldown_until: string | null } | { ok: false; reason: string }>;
  /**
   * Sentinel Guard's hold on one payment in the engine (src/engine/host.ts guardHold): on by the guard; off only after an
   * owner's undo with a fresh passkey assertion (cloud/src/guard.ts). cooldown_until: when a lifted payment is due.
   */
  guardHold(a: { proposal_id: string; on: boolean; by: string }): Promise<{ ok: true; cooldown_until: string | null } | { ok: false; reason: string }>;
  /**
   * Sentinel Guard's freeze of one payee in the engine (src/engine/host.ts guardFreeze; `payee`: src/guard/types.ts
   * payeeKey): on by the guard, off only after an owner's undo with a fresh passkey assertion (cloud/src/guard.ts).
   */
  guardFreeze(a: { payee: string; on: boolean; by: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** Sentinel Guard's pause of one agent in the engine (src/engine/host.ts guardPause): on by the guard, off only after an owner's undo with a fresh passkey assertion. */
  guardPause(a: { agent: string; on: boolean; by: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The agents the guard paused in the engine: read only, for the guard's rows; none while its key is not accepted (./freezesKept.ts frozenForRows). */
  guardPaused(): Promise<string[]>;
  /** The keys of the payees frozen in the engine (src/engine/host.ts guardFrozen): read only, for the guard's rows; none while its key is not accepted (./freezesKept.ts frozenForRows). */
  guardFrozen(): Promise<string[]>;
  /**
   * The alarm pause in the engine (src/engine/host.ts alarmPause, src/policy/alarmPause.ts): armed by the Worker's guard on a
   * critical alarm, for at most an hour; lifted early only after an owner's undo with a fresh passkey assertion.
   */
  alarmPause(a: { op: "arm"; trigger: string; alarm_at: string; finding: string | null; reason: string } | { op: "lift"; pause_id: string; proof: PasskeyProof | null }): Promise<{ ok: true; outcome: "armed" | "already_on" | "limited" | "seen" | "lifted" | "not_standing"; pause_id: string | null; until: string | null } | { ok: false; reason: string; not_standing?: true }>;
  /** Follows the payments, books, archives and feeds the read model; safe to repeat. */
  sync(): Promise<Settled>;
  /** After a practice invoice filed one at a time: null at once while others are still being read; the last one syncs for all. */
  syncBeside(): Promise<Settled | null>;
  /** What putting the company's read model back to this ledger would take out and set right, or why it is refused (./booksRepair.ts). Reads only. */
  booksPlan(): Promise<{ ok: true; plan: BooksPlan } | RepairRefusal>;
  /** Does it, for a plan of that hash, and feeds the read model again. The platform's alone: the route takes a named admin with a passkey step-up. */
  booksRepair(a: { by: string; reason: string; plan_sha256: string; /** Said by the admin, where the plan's engine_head is "unknown". */ engine_not_restored?: boolean | undefined }): Promise<(BooksRepaired & { fed: boolean; error: string | null }) | RepairRefusal>;
  events(after: number, limit?: number): Promise<{ items: EngineEvent[]; next: number }>;
  /** The seq of the newest event, 0 when there is none; not one of the reads of the events a second. */
  newestEvent(): Promise<number>;
  vaultFiles(): Promise<VaultFile[]>;
  /** A file's bytes, only for a path the archive's index lists. */
  vaultFile(path: string): Promise<Uint8Array | null>;
  /**
   * A person erased by the cloud, by the id passkeyFinish was given: their passkeys are revoked and their name leaves them;
   * safe to repeat. `voided`: what they signed that had not run, sent back for a new signature (src/engine/host.ts).
   */
  forgetPasskey(person: string, o?: { why?: "erasure" | "recovery" | "deactivation"; enrolledBefore?: string }): Promise<{ revoked: number; security_keys?: number; voided?: string[] }>;
  /** The person may add an approval key again: an erasure or a deactivation (forgetPasskey) closed that, with the registrations they had open. */
  admitPasskey(person: string): Promise<{ admitted: boolean }>;
  /**
   * A lost-laptop report the cloud verified (../deviceLost.ts): the notary keys it names and the device itself (`lost`,
   * every report, whatever keys it names). The guard stops counting them and the device's attestation feed is refused.
   */
  notaryRevoke(revocations: { key_id: string; kind: string; device: string; revoked_at: string; report_sha256: string }[], lost?: { device: string; revoked_at: string; report_sha256: string }): Promise<{ recorded: number }>;
  /**
   * The attestation feed (src/notary/deviceFeed.ts): a laptop's device policy and its N2 notary key pinned (only
   * tightens), a one-time nonce for its next TPM quote, and the quote checked by the engine against the pinned policy;
   * the payment guard counts that key's co-signatures only while the latest verdict passed (src/notary/guard.ts).
   */
  notaryDevice(a: { key_id: string; policy: unknown }): Promise<{ ok: true; device: string; key_id: string; policy_id: string } | { ok: false; reason: string }>;
  /** A lost laptop's TPM re-enrolled by two different people, or by one after a wait (src/notary/deviceFeed.ts requestReenrolment, P07-020). */
  notaryReenrolRequest(a: { key_id: string; policy: unknown; ek_public: string; ak_public: string; by: { person: string; name: string } }): Promise<{ ok: true; reenrolment_id: string; device: string; lost_device: string; expires_at: string; credential: string } | { ok: false; reason: string }>;
  notaryReenrolments(): Promise<import("../../../src/notary/deviceFeed.js").ReenrolmentView[]>;
  /** Every owner was told: the wait of the one who asked, alone, begins. */
  notaryReenrolTold(id: string): Promise<{ ok: true; alone_from: string } | { ok: false; reason: string }>;
  notaryReenrolProve(a: { reenrolment_id: string; answer: string; by: { person: string; name: string } }): Promise<{ ok: true; device: string; lost_device: string; proved_at: string } | { ok: false; reason: string }>;
  notaryReenrolConfirm(a: { reenrolment_id: string; by: { person: string; name: string }; owners: string[] }): Promise<{ ok: true; device: string; key_id: string; policy_id: string; lost_device: string; requested_by: string; confirmed_by: string; alone: boolean } | { ok: false; reason: string }>;
  notaryReenrolCancel(a: { reenrolment_id: string; by: { person: string; name: string } }): Promise<{ ok: true; cancelled: string } | { ok: false; reason: string }>;
  /** What the engine judged last for a laptop, whole (scripts/verify-laptop-evidence.py reads it); null when it kept none. */
  notaryEvidence(device: string): Promise<import("../../../src/notary/deviceFeed.js").KeptEvidence | null>;
  /** A release, a firmware value or a boot application no laptop may run any more. */
  notaryWithdraw(a: { value: string; reason: string; by: string }): Promise<{ ok: true; value: string; stopped: string[] } | { ok: false; reason: string }>;
  notaryAttestNonce(device: string): Promise<({ ok: true } & import("../../../src/notary/deviceFeed.js").NonceAnswer) | { ok: false; reason: string }>;
  /** X-591-053: the remote attestation view, every pinned laptop with the engine's own last verdict (read only). */
  /** What an owner took back, for the list the runner signs for the notaries (src/notary/trustList.ts). Reads only. */
  notaryTakenBack(): Promise<{ enrolled: number; revocations: { key_id: string; kind: "notary" | "device"; device: string; revoked_at: string; report_sha256: string }[]; withdrawn: string[] }>;
  notaryDeviceView(): Promise<import("../../../src/notary/deviceFeed.js").DeviceAttestationView[]>;
  notaryAttest(a: { device: string; nonce: string; evidence: unknown }): Promise<{ ok: true; device: string; at: string; max_age_seconds: number; recoveries: import("../../../src/notary/deviceFeed.js").DeviceRecovery[] } | { ok: false; reason: string }>;
  /**
   * An approval key stops (2 Dec, docs/security/approver-continuity.md): `veto`, a key in its cooling-off stopped by
   * another person; `own`, its own person drops it while keeping a trusted key. What it signed that has not run goes back.
   */
  /** 4 Dec: a post-quantum leg (src/passkey/pqLeg.ts) bound to the person's own approval key, removed only by its own signature. */
  pqLegStart(a: { person: string; rp?: { rpId: string; origin: string } }): Promise<{ ok: true; challenge: string; user_id: string; partner: string; exclude: string[]; vouch_keys: string[]; recovered?: true; pub_key_cred_params: { type: "public-key"; alg: number }[] } | { ok: false; reason: string }>;
  /** The person's worker legs (the hybrid default) with their wrapped seeds, and the company id the wrapping names (src/passkey/pqLeg.ts legWraps). */
  pqLegWraps(person: string): Promise<{ company_id: string; legs: { credential_id: string; partner_credential_id: string; company_id: string; alg: number; version: number; wrapped_seed: string; iv: string }[] }>;
  pqLegFinish(a: { person: string; credential: unknown; partner_binding: unknown; pq_binding: unknown; vouch?: unknown; wrap?: unknown }): Promise<{ ok: true; credential_id: string; partner_credential_id: string; label: string; replaced: string | null } | { ok: false; reason: string }>;
  pqLegRevoke(a: { credential_id: string; assertion: unknown }): Promise<{ ok: true; revoked: string } | { ok: false; reason: string }>;
  /**
   * 4 Dec: recovering a lost post-quantum leg (src/passkey/pqLegRecovery.ts): asked by a person, confirmed by two
   * different people (by account), or by the only one who holds an approval key, each with their own approval passkey, cancelled by any person; it then cools off, and
   * the passkey's next leg binds without a vouch (pqLegFinish).
   */
  pqLegRecoveryRequest(a: { by: string; partner: string; reason: string; /** One person alone: null, or why not (src/passkey/pqLegRecovery.ts AloneWord). */ alone?: { refused: string | null } }): Promise<{ ok: true; recovery_id: string; challenge: string; confirm_by: string } | { ok: false; reason: string }>;
  pqLegRecoveryConfirm(a: { person: string; recovery_id: string; response: unknown; alone?: { refused: string | null } }): Promise<{ ok: true; recovery_id: string; confirmed_by: string[]; not_before: string | null; alone?: true } | { ok: false; reason: string }>;
  pqLegRecoveryCancel(a: { by: string; recovery_id: string }): Promise<{ ok: true; cancelled: string } | { ok: false; reason: string }>;
  revokeKey(a: { credential_id: string; by: string; mode: "veto" | "own" }): Promise<{ ok: true; credential_id: string; person: string | null; how: string; voided: string[] } | { ok: false; reason: string }>;
  /** Forgets everything this company's engine holds (its ledger, its documents, its stand-in bank). */
  wipe(): Promise<void>;
  /** How much of the company's ledger is encrypted, counted now (src/db/sealedCount.ts): numbers only, no text. For the owner's page "What is encrypted". */
  sealedCount(): Promise<LedgerSealed>;

  // The hands-on demo (purser-try, cloud/src/try/): its sample invoices, the suppliers on file, "write your own".
  /** The sample invoices in the tray's order (none unless the deployment hands them in). */
  samples(): Promise<{ key: string; title: string; filename: string }[]>;
  /** A sample through the inbox; null for a key that is not a sample. The document cap applies, in the engine's words. */
  uploadSample(key: string): Promise<UploadResult | null>;
  /** The hands-on demo's sandbox override of a possible duplicate by the same total (src/engine/host.ts clearHold). */
  clearHold(id: string, twins: readonly string[]): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }>;
  /** A negotiation's agreed invoice: recorded, and replacing the original when there is one (src/engine/host.ts negotiated). */
  negotiated(replacementId: string, facts: NegotiatedFacts): Promise<{ ok: true; invoice: InvoiceView; superseded: InvoiceView | null } | { ok: false; reason: string }>;
  /**
   * A negotiation's agreed terms filed in one engine action: the original asked first, then the agreed invoice composed,
   * filed and recorded as replacing it; withdrawn again when it cannot be (src/engine/host.ts agreed).
   */
  agreed(input: ComposeInput, facts: NegotiatedFacts): Promise<{ ok: true; invoice: InvoiceView; superseded: InvoiceView | null } | { ok: false; code: "not_recorded" | "not_ready"; reason: string; invoice?: InvoiceView } | ComposeRefusal>;
  /** A signed-in owner's rejection of an invoice, which may end a possible clone's hold (src/engine/host.ts rejectInvoice). */
  rejectInvoice(a: { person: string; invoice_id: string; reason: string; frees: string[] }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }>;
  /** A person accepts a credit note they checked with its supplier (src/engine/host.ts acceptCredit): booked, never paid. */
  acceptCredit(a: { person: string; invoice_id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView; already: boolean } | { ok: false; code: "not_found" | "refused"; reason: string }>;
  /** A person who does the books changes a bill's account, cost centre and VAT code, never an amount (src/ap/changeBooking.ts). */
  changeBooking(a: { person: string; invoice_id: string; reason: string; lines: BookingLineInput[]; from_bill?: boolean }): Promise<{ ok: true; posts_in: string; lines: BookedLine[] } | { ok: false; reason: string }>;
  /** How a bill is booked now, and every booking before it (src/engine/host.ts booking). */
  booking(a: { invoice_id: string }): Promise<BookingView | null>;
  /** The invoices a rejection of this one would set free, sorted (src/engine/host.ts rejectionFrees). */
  rejectionFrees(invoiceId: string): Promise<string[]>;
  /** A signed-in owner releases two suppliers' invoices held as possible copies (src/engine/host.ts releaseCopyMatch). */
  releaseCopyMatch(a: { person: string; invoice_id: string; other_id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }>;
  /** The differences between the books and the bank that nobody closed yet, and what a signed-in person does with one (P25-027; src/finance/exceptions.ts). */
  reconExceptions(): Promise<ReconExceptionView[]>;
  reconException(a: { do: "take" | "sign_off"; id: string; user: string; person: string; note?: string; alone?: { sha256: string } }): Promise<{ ok: true } | { ok: false; reason: string }>;
  exceptionsOverdue(told?: string[]): Promise<{ id: string; severity: "high" | "medium" }[]>;
  /** The company's purchase orders, and what a signed-in person records about one (P13-011; src/engine/host.ts recordOrder). */
  purchaseOrders(): Promise<OrdersView>;
  recordOrder(a: OrderRecord): Promise<{ ok: true; checked_again: { id: string; status: string }[]; added?: number; received?: number } | { ok: false; reason: string }>;
  /** A signed-in person corrects what was read from an invoice, or types what could not be read (src/engine/host.ts correctInvoice). */
  correctInvoice(a: { person: string; user?: string; invoice_id: string; fields: CorrectionFields }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }>;
  /** The files the malware scan refused, newest first (src/engine/host.ts stoppedFiles). */
  stoppedFiles(): Promise<StoppedFile[]>;
  deleteStoppedFile(a: { person: string; id: string; note?: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** A signed-in person lets one in that could not be checked in full: filed, and always held (src/engine/host.ts letFileIn). */
  letFileIn(a: { person: string; id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView | null; new: boolean } | { ok: false; reason: string }>;
  /** A signed-in person asks for a document nobody could read to be read again (src/engine/host.ts readInvoiceAgain). */
  readInvoiceAgain(a: { person: string; user?: string; invoice_id: string; own_closed?: boolean }): Promise<{ ok: true; read: boolean; invoice: InvoiceView } | { ok: false; reason: string; own_closed?: true }>;
  /** A signed-in owner asks the payee's bank again after a no match (src/engine/host.ts askPayeeBank). */
  askPayeeBank(a: { person: string; beneficiary_id: string; iban: string }): Promise<{ ok: true; check_id: string; result: string; matched_name: string | null } | { ok: false; reason: string }>;
  /** The payees on file and what each payee's bank last said about its account (src/engine/host.ts payees). */
  payees(): Promise<{ on: boolean; items: PayeeView[] }>;
  /** The hands-on demo's Reject of a held invoice (src/engine/host.ts rejectHold). */
  rejectHold(id: string, credential?: unknown): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string; code?: "passkey_needed"; challenge?: string }>;
  /** The suppliers the seed put on file (test IBANs). */
  suppliers(): Promise<SupplierOnFile[]>;
  /** The visitor's typed invoice, checked, rendered to a PDF and filed; a refused field comes back naming it. */
  compose(input: ComposeInput): Promise<UploadResult | ComposeRefusal>;
  /**
   * The pilot sandbox (src/sandbox/generator.ts): a generated, typed or AI-submitted invoice rendered to its stamped
   * PDF and, when it came by e-mail, that e-mail, filed through the inbox as any document is (src/engine/host.ts).
   * `inbox`: the company's address the e-mail is to. `expectSha`: refused, nothing filed, when its PDF is not that one.
   */
  fileSandbox(doc: SandboxInvoice, inbox?: string, expectSha?: string, practice?: boolean): Promise<UploadResult>;
  /** One sandbox invoice's PDF, the bytes fileSandbox would file for this company; files and reads nothing (29 Dec 2026). */
  sandboxPaper(doc: SandboxInvoice): Promise<Uint8Array>;
  /** What the engine holds of one sandbox invoice's document: its PDF's SHA-256, whether it is filed, its invoice; `earlierSha`: whether the document an earlier try had is filed (files nothing; A2A, 21 Dec 2026). */
  sandboxDocument(doc: SandboxInvoice, earlierSha?: string): Promise<{ sha256: string; filed: boolean; earlier_filed: boolean; invoice: InvoiceView | null }>;
  /** A document filed already, by its SHA-256: its invoice, read now when it was filed and never read (files nothing new; A2A, 22 Dec 2026). */
  readFiled(sha256: string): Promise<{ filed: boolean; kind: string; invoice: InvoiceView | null }>;
  /**
   * What the company knows of an address whose e-mail passed its sender checks (../edge/newSenders.ts, 24 Dec 2026): it
   * brought an invoice the company has paid, it is a supplier's on file at its account on file, or null. Reads only.
   */
  knownMailSender(address: string): Promise<"paid" | "on_file" | null>;
  /**
   * The pilot sandbox's reset (src/engine/host.ts sandboxReset): never a wipe. Refused while any payment is not settled
   * or a payout at Airwallex is not reconciled; otherwise the invoices not yet paid are archived (rejected, audited).
   */
  /** 22 Dec: "Do not pay this", a held invoice ended for good by a person who may handle invoices (src/engine/host.ts doNotPay): refused when it sets another free. */
  doNotPay(a: { person: string; invoice_id: string; reason: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "not_found" | "not_held" | "frees_others" | "refused"; reason: string }>;
  /** 24 Dec: a bill closed as paid another way, or opened again, by a person (src/engine/host.ts outside). Neither pays. */
  outside(a: OutsideAct): Promise<{ ok: true; invoice: InvoiceView; already: boolean } | { ok: false; code: "not_found" | "refused"; reason: string }>;
  /** 22 Dec: "I checked it, carry on": a signed-in owner's passkey ends one invoice's hold for exactly the reasons shown (src/engine/host.ts clearInvoiceHold). */
  clearInvoiceHold(a: { person: string; invoice_id: string; note: string; hold_sha256: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "stopped" | "changed" | "refused"; reason: string }>;
  /** 22 Dec: a bill its supplier collects is paid by the company after all: a signed-in owner's passkey, for the notices up to the one shown (src/engine/host.ts releaseDebit). */
  releaseDebit(a: { person: string; invoice_id: string; note: string; notice: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "stopped" | "refused"; reason: string }>;
  /** 23 Dec: the approver switches the practice limit on or off, a sandbox company only (src/policy/practiceAlone.ts). */
  /**
   * An invoice that came in with the mail, paid without anybody pressing anything, when the CFO's own signed rule allows it
   * (src/engine/selfPay.ts). One try in the life of an invoice. ../selfPayRun.ts is the only caller: no route, key, agent,
   * tool or chat reaches it (test/self-pay-rule.test.ts).
   */
  selfPay(invoiceId: string): Promise<SelfPayAnswer>;
  /** Where that rule stands, and how much of today is used; `of`: with why this invoice would wait now (`refused`). Reads only. */
  selfPayState(of?: string): Promise<SelfPayState>;
  practiceLimit(by: string, on?: boolean): Promise<{ ok: true; state: "on" | "off" | "own_limit" } | { ok: false; reason: string }>;
  /** 22 Dec: a practice copy of the company's own invoice, a sandbox company only (src/engine/host.ts practiceCopy): the original is not touched. */
  practiceCopy(id: string, by: string): Promise<{ ok: true; copy: InvoiceView; of: string; again: boolean } | { ok: false; code: string; reason: string }>;
  sandboxReset(by: string): Promise<{ ok: true; archived: string[] } | { ok: false; reason: string }>;
  /**
   * A proposal's stored terms, their canonical text and hash, and whether an approval is stored; fx_quote: on purser-try,
   * the note on the FX quote the terms carry (./liveFx.ts), not part of what is signed (the terms themselves are).
   */
  terms(proposalId: string): Promise<(TermsView & { fx_quote?: FxQuoteNote }) | null>;
  /** The whole account number on file for each payment of a proposal (src/engine/payeeOnFile.ts): for a person who may sign it, never part of what is signed. */
  payeeOnFile(proposalId: string): Promise<PayeeOnFile[]>;
  /** The one pay route: the sent terms with the browser's own signature, through the verifier and the executor's gate; pays only the signed terms. */
  paySigned(proposalId: string, sent: Record<string, unknown>, credential: unknown, pq?: unknown): Promise<(PaySignedResult & { airwallex_payout?: PayoutNote }) | { bad: string } | null>;
  /**
   * purser-try's "Sandbox: move to PAID" (./livePayout.ts): the proposal's Airwallex sandbox transfer moved by the
   * sandbox's own simulation; the note as it now stands, or why it was not moved. Elsewhere: { ok: false, no_binding }.
   */
  payoutSimulate(proposalId: string): Promise<{ ok: true; note: PayoutNote } | { ok: false; reason: SimulateReason; note: PayoutNote | null }>;
  // Purser Cloud's Airwallex actions (src/engine/awxActions.ts): each at the Airwallex sandbox when the admin's switch
  // and the caps allow it, else on the simulated bank, labelled. Test money either way.
  /** A new supplier from an invoice waiting for one: the owner's verification, the payee's bank check, a payee_add for the CFO's passkey. */
  addSupplier(invoiceId: string, v: { by: string; how: string; address: { street: string; city: string; postcode: string } }): Promise<{ ok: true; proposal: ProposalView; name_check: NameCheckView | null } | { ok: false; reason: string; name_check: NameCheckView | null }>;
  /** The supplier of a sandbox company's own test invoice, put on file by a person's press, with no signature of its own (src/engine/host.ts practiceSupplier). */
  practiceSupplier(invoiceId: string, v: { by: string; person: string; how: string; address: { street: string; city: string; postcode: string } }): Promise<{ ok: true; filed: true; name_check: NameCheckView | null } | { ok: false; reason: string; name_check: NameCheckView | null }>;
  /** Pay all ready invoices with one passkey signature: one batch proposal over each invoice's own exact terms. */
  proposeBatch(invoiceIds: string[]): Promise<{ ok: true; proposal: ProposalView; planned: { id: string; proposal_id: string }[]; not_planned: { id: string; reason: string }[] } | { ok: false; reason: string; not_planned?: { id: string; reason: string }[] }>;
  /** Money in: a deposit on the bank's simulation into the USD account, booked. */
  depositIn(a: { amountCents: number; reference: string; payer: string }): Promise<{ ok: true; deposit_id: string; status: string; amount: string; currency: string; settled: Settled } | { ok: false; reason: string }>;
  /** Which bank each invoice was planned and paid at, with Airwallex's ids, the bank check, the caps and the labels. */
  airwallex(): Promise<AwxView>;
  /** The company in the product's sync format (the batches a runner's push sends), with no archive files. */
  exportBatch(): Promise<{ format: "purser.cloud-sync/v1"; company: string; made_at: string; batches: Record<string, unknown>[] }>;
  /** The same records as an A4 PDF a person reads (src/engine/recordsPdf.ts). */
  exportPdf(): Promise<Uint8Array>;
  /** v1.7.0: the SEPA credit transfer file (pain.001.001.09) an approved bank_file_payment was executed as; null when none was filed. It makes no file; `by` who takes it goes on an audit row, and it is refused while the emergency stop is on, for a blocked payee and once a statement line shows it. */
  bankFile(proposalId: string, by: ImportBy): Promise<BankFileView | { refused: string } | null>;
  /** The flagged bank statement lines that keep a payment on "check" (src/payouts/ownBank.ts openFlags). */
  ownBankFlags(proposalId: string, answer: BankAnswer): Promise<{ lines: FlaggedLine[]; reopens: boolean; gives_back?: true; maybe?: true }>;
  /** What the bank said of exactly those lines (it paid, or it did not); the route takes an owner's passkey over it. No second payment comes free. */
  clearOwnBankCheck(a: { proposal_id: string; flags: string[]; answer: BankAnswer; reason: string; by: string }): Promise<{ ok: true; state: OwnBankState } | { ok: false; reason: string }>;
  /** The file for the own bank an owner may say was never uploaded, by its SHA-256 (src/payouts/thrownAway.ts), or why not. */
  fileToThrow(proposalId: string): Promise<{ ok: true; xml_sha256: string; downloads: number } | { ok: false; reason: string }>;
  /** Throws it away; the route takes an owner's passkey over exactly that file. It pays nothing. */
  throwAwayFile(a: { proposal_id: string; xml_sha256: string; downloads: number; reason: string; by: string }): Promise<{ ok: true } | { ok: false; reason: string }>;
  /** The company's own account that bank files are paid from (src/payouts/ownBank.ts): the last four digits only. */
  ownAccount(): Promise<OwnAccountView>;
  /** Sets it, a published test IBAN only. The route lets a signed-in owner alone ask, after a fresh passkey assertion. */
  setOwnAccount(a: { name: string; iban: string; bic: string; by: string }): Promise<{ ok: true; account: OwnAccountView } | { ok: false; reason: string }>;
  /** A payment's authorisation dossier (src/dossier/dossier.ts), for an auditor or a bank dispute, signed whole with the company's audit checkpoint key (company_signature; or saying plainly that it is not signed): read only; null when the engine holds no such payment. */
  dossier(id: string): Promise<PaymentDossier | null>;
  /** The same dossier as an A4 PDF (src/dossier/pdf.ts); null when the engine holds no such payment. */
  dossierPdf(id: string): Promise<Uint8Array | null>;
  /** "Proof of a period" (../proofPeriod.ts; src/audit/proofPeriod.ts): the period's outline, then the audit log's rows page by page. Reads only. */
  proofOutline(period: ProofPeriod, maxRows?: number): Promise<OutlineAnswer>;
  proofRows(a: { from: { seq: number; head: string }; to: number; limit: number }): Promise<RowsAnswer>;
  /**
   * A payment's or an agent card purchase's dispute evidence pack (src/evidence/disputePack.ts), signed with the
   * company's audit key: the intent commitment only, never the prompt. Read only; null when the engine holds no such
   * payment; { refused } when no key can sign it, when the approval on record does not stand, when the ledger does not
   * match its latest signed checkpoint, or when the signed terms hold an unsalted hash of the payee's account.
   */
  evidence(id: string): Promise<EvidenceAnswer | null>;
  /** The same pack with each committed intent opened (salt and prompt as sent): the route lets a signed-in owner alone ask, after a fresh passkey assertion. */
  evidenceReveal(id: string): Promise<EvidenceAnswer | null>;
  /**
   * Shadow mode (src/shadow/replay.ts): a CSV of past paid invoices replayed through the checks under this company's CFO
   * policy in force (aloneLimit: for this replay only). Code only: no model, no rail, nothing written.
   */
  shadow(csv: string, o: { aloneLimit?: string | null }): Promise<{ ok: true; report: ShadowReport } | { ok: false; reason: string }>;
  /**
   * camt.053 reconciliation (src/payouts/statementRecon.ts): a statement of the company's own bank account, each debit
   * matched to a FILED bank file payout only on the exact EndToEndId, amount, currency and creditor IBAN, or flagged.
   * It records and flags only: no money moves, no file is resent, no payout or terms change. The same statement again
   * changes nothing. A statement it cannot read, or of another account, comes back refused. `by`: the caller (a person
   * or a key of this company), named on every audit row.
   */
  importBankStatement(xml: string, by: ImportBy, onlyWithFile?: boolean): Promise<ImportResult>;
  /**
   * Key transparency (4 Dec; src/keylog, docs/security/key-transparency.md): the company's approver-key log as the
   * engine verified it (state off without the cloud's log secret): every key it holds with whether it can approve,
   * the keys active in the database that it does not hold, the signed tree head, every entry, and the proofs asked for
   * (consistency from the head of `from` entries a client saw; inclusion of `credential`'s enrolment). Reads only.
   */
  keyLog(q: { from?: number; credential?: string }): Promise<KeyLogAnswer>;
  /**
   * The approval log (25 Dec; src/approvallog/log.ts, docs/security/approval-log.md): every decision on a payment with its
   * opened leaf, the signed head over all of them and the proofs asked for. `me`: the caller's account, for which are
   * theirs. Reads only; no payment ever asks it.
   */
  approvalLog(q: { from?: number; after?: number; limit?: number; entry?: number; proofs?: boolean; me?: string | null }): Promise<ApprovalLogAnswer>;
  /**
   * The out-of-band call-back (X-PLAN-062; src/policy/callbackVerify.ts through src/engine/host.ts): what waits for a
   * call-back, the open tasks with the contact to call, the latest closed ones and the contacts on file (reads only).
   */
  callbacks(): Promise<CallbackQueue>;
  /** The contact id of the phone number on file a call about this bill can have been made to, or null (reads only). */
  phoneOnFile(invoiceId: string): Promise<string | null>;
  /** A contact added to a supplier's master data by a signed-in person (`by`: the cloud's id for them). */
  callbackContactAdd(a: { by: string; vendor: string; kind: string; value: string; source: string; source_ref?: string | null; bill?: string }): Promise<{ ok: true; contact: ContactView } | { ok: false; code?: "not_usable" | "not_found"; reason: string }>;
  /** A phone number a person found themselves for an account whose supplier has none from before the change (its id in the queue). */
  callbackPhoneFound(a: { by: string; account: string; value: string; where: string; printed?: boolean }): Promise<{ ok: true; contact: ContactView; unreachable: string[] } | { ok: false; code: "not_found" | "conflict"; reason: string } | { ok: false; code: "printed_on_bill"; reason: string; printed_on: string; how: "yes" | "unknown" | "unread" }>;
  /** A supplier's contact person's own data (GDPR Art. 15): their rows on file and the call-backs naming them; null when unknown. */
  callbackContactExport(contactId: string): Promise<(ContactPerson & { bill_calls: { note_id: string; vendor: string; outcome: string; recorded_at: string }[] }) | null>;
  /** The tokens of these accounts' hashes under the engine's own key (src/ap/accountToken.ts), for the company's supplier list. */
  accountTokens(accountSha256: string[]): Promise<string[]>;
  /** The invoices that name a person (GDPR Art. 15; src/ap/personSearch.ts), one part at a time from the one after `after`: `next` is null when all were looked at; `not_opened` could not be read whole. Null when the question is too short. */
  personSearch(q: string, after?: string): Promise<{ found_in: string[]; not_opened: string[]; looked: number; total: number; next: string | null } | null>;
  /** Which of these inbound mails (their ids) a document kept here came from (../mailEnds.ts: such a mail is never deleted). */
  mailsWithDocument(mailIds: string[]): Promise<string[]>;
  /** Erases a supplier's contact person (GDPR Art. 17); refused while a signed call-back names them (it is kept with the books). */
  callbackContactErase(a: { by: string; contact_id: string }): Promise<ContactErasure & { bill_calls?: { note_id: string; vendor: string; outcome: string; recorded_at: string }[] }>;
  /** A call-back task opened for a new or changed account (its id in the queue), on a contact from before the change. */
  callbackOpen(a: { by: string; account: string; contact_id?: string }): Promise<{ ok: true; task: CallbackTaskView } | { ok: false; code: "not_found" | "conflict"; reason: string }>;
  /** The statement the person's passkey signs for this outcome now, its challenge, and the person's own keys to sign with. */
  callbackStatement(a: { person: string; task_id: string; outcome: string }): Promise<{ ok: true; task: CallbackTaskView; outcome: string; recorded_at: string; statement: Record<string, string>; outcome_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "conflict" | "refused"; reason: string }>;
  /** The outcome recorded with the person's own passkey, verified by the engine; `lifted`: a CONFIRMED outcome now stands. */
  callbackRecord(a: { person: string; task_id: string; outcome: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; task: CallbackTaskView; lifted: boolean } | { ok: false; code: "not_found" | "conflict" | "refused"; reason: string }>;
  /** The bills held for their account, the numbers a person may call and what was noted (src/policy/billCall.ts). A note pays nothing and ends no hold. */
  billCalls(): Promise<BillCalls>;
  /** One bill's, for its own page: its `bill` is null when it is not held for its account; null when there is no such bill. */
  billCall(id: string): Promise<{ bill: BillCallView | null } | null>;
  /** Another owner withdraws a "this is not our account" noted by mistake: what to sign, and the signed withdrawal. */
  billCallWithdrawStatement(a: { person: string; invoice_id: string; note_id: string }): Promise<{ ok: true; note_id: string; recorded_at: string; statement: Record<string, string>; statement_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "refused"; reason: string }>;
  billCallWithdraw(a: { person: string; invoice_id: string; note_id: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; denied: BillCallView["denied"] } | { ok: false; code: "not_found" | "refused"; reason: string }>;
  /** What a person's passkey signs for a note of such a call. */
  billCallStatement(a: { person: string; invoice_id: string; contact_id: string; outcome: string }): Promise<{ ok: true; outcome: string; recorded_at: string; statement: Record<string, string>; statement_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "refused"; reason: string }>;
  /** The note, signed. */
  billCallRecord(a: { person: string; invoice_id: string; contact_id: string; outcome: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; note_id: string; bill: BillCallView } | { ok: false; code: "not_found" | "refused"; reason: string }>;
}

/**
 * The engine asked to be read less often: a company's object answers at most EVENTS_PER_SECOND reads of its events a
 * second (cloud/src/engine/object.ts), and the route answers 429 slow_down with retryMs.
 */
export class SlowDown extends Error {
  constructor(readonly retryMs: number, message: string) { super(message); this.name = "SlowDown"; }
}
export const EVENTS_PER_SECOND = 2;

/** Every action of the interface by name, held to the interface by the compiler. */
const everyMethod = <T extends readonly (keyof EngineApi)[]>(names: keyof EngineApi extends T[number] ? T : never): T => names;

/** What a caller across a boundary may ask a company's engine for (the Worker's stub of its Durable Object passes the name on). */
export const ENGINE_METHODS = everyMethod(["selfPay", "selfPayState", "reconExceptions", "reconException", "exceptionsOverdue", "purchaseOrders", "recordOrder", "accountTokens", "proofOutline", "proofRows", "personSearch", "mailsWithDocument", "policyWaits", "policyWaitConfirm", "policyWaitStop", "status", "seed", "upload", "invoices", "peers", "finder", "scanName", "monthEnd", "monthEndPress", "monthEndLook", "monthEndPackage", "statement", "statementText", "invoice", "propose", "proposal", "payeeOnFile", "passkeyStart", "passkeyFinish", "removeLine", "securityKeyStart", "securityKeyFinish", "proposeSecondKey", "emergencyStop", "approve", "securitySettings", "moneySlo", "changeSecurity", "proposeCooldown", "cancel", "retry", "confirmation", "releaseHold", "guardHold", "guardFreeze", "guardFrozen", "guardPause", "guardPaused", "alarmPause", "sync", "syncBeside", "booksPlan", "booksRepair", "events", "newestEvent", "vaultFiles", "vaultFile", "forgetPasskey", "admitPasskey", "notaryRevoke", "notaryDevice", "notaryReenrolRequest", "notaryReenrolments", "notaryReenrolTold", "notaryReenrolProve", "notaryReenrolConfirm", "notaryReenrolCancel", "notaryAttestNonce", "notaryEvidence", "notaryWithdraw", "notaryTakenBack", "notaryDeviceView", "notaryAttest", "revokeKey", "wipe", "samples", "uploadSample", "suppliers", "compose", "terms", "paySigned", "clearHold", "rejectHold", "rejectInvoice", "acceptCredit", "changeBooking", "booking", "rejectionFrees", "releaseCopyMatch", "correctInvoice", "readInvoiceAgain", "stoppedFiles", "deleteStoppedFile", "letFileIn", "askPayeeBank", "payees", "negotiated", "agreed", "payoutSimulate", "exportBatch", "exportPdf", "bankFile", "ownBankFlags", "clearOwnBankCheck", "fileToThrow", "throwAwayFile", "ownAccount", "setOwnAccount", "addSupplier", "practiceSupplier", "proposeBatch", "depositIn", "airwallex", "dossier", "dossierPdf", "shadow", "importBankStatement", "keyLog", "approvalLog", "pqLegStart", "pqLegFinish", "pqLegRevoke", "pqLegWraps", "pqLegRecoveryRequest", "pqLegRecoveryConfirm", "pqLegRecoveryCancel", "callbacks", "phoneOnFile", "callbackContactAdd", "callbackContactExport", "callbackContactErase", "callbackOpen", "callbackStatement", "callbackRecord", "fileSandbox", "sandboxPaper", "sandboxDocument", "readFiled", "knownMailSender", "sandboxReset", "evidence", "evidenceReveal", "paymentStop", "paymentStart", "practiceCopy", "practiceLimit", "doNotPay", "outside", "clearInvoiceHold", "callbackPhoneFound", "releaseDebit", "billCalls", "billCall", "billCallWithdrawStatement", "billCallWithdraw", "billCallStatement", "billCallRecord", "sealedCount"] as const);
