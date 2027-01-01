// The engine's actions as routes of the cloud's API: one block of the route table (cloud/src/app.ts ROUTES), behind
// the cloud's own gates (the caller's key or session, its scope, the rate limits, the same-origin check on writes).
// The company is always the caller's own (c.caller.tenantId): no route takes one from the request. A cloud with no
// engine wired (CloudEnv.engine absent) answers 404 on every one of them.
//
// Test money only: the engine behind these routes pays on its stand-in bank (GET /v1/engine says mode "test_money").
//
// A key cannot run a passkey ceremony for a person: setting up the approval passkey and approving with it are for a
// signed-in person's session only.
//
// Only the engine's interface is imported (cloud/src/engine/api.ts, types): the engine itself is never part of the
// Worker's bundle through this file.
import { z } from "zod";
import { verifyAssertion } from "../../../worker/src/webauthn.js";
import { onOneBrowser } from "../sameBrowser.js";
import { hiddenNotice } from "../../../src/lib/hiddenData.js";
import { approvalsWait, AuthError, companyHasCfo, deviceOfAttestKey, FLOW_KEY_PURPOSE, hasScope, ownAccountGate, type Caller, PasskeyRequired } from "../auth.js";
import { openLeaves } from "../cfoGone.js";
import { continuityOf, vetoRefusal } from "../continuity.js";
import { ownerMayConfirm, vouchingCfos, vouchRefusal, type VouchKey } from "../keyVouch.js";
import { cancelRecoveriesOf } from "../recovery.js";
import { noSecond, otherDeciders, type NoSecond } from "../deciders.js";
import { freshPasskey, stepUpPasskey, StepUpRequired } from "../stepUp.js";
import { boundText, clearCheckOther, throwFileOther, HoldChallengeBody, HoldProof, startHoldAction, takeHoldAction, ownAccountText, type HoldStatement } from "../holdActions.js";
import { BadRequest } from "../read.js";
import { sentSince } from "../questions.js";
import { mayBeOut } from "../stands.js";
import { ownMail, withSelfPay } from "../selfPayRun.js";
import { doublesOf, PERSON_UNREAD, personFirst, withDouble } from "../sameBill.js";
import { billsAsked, MAYBE_PAID, withEarlier, withUnsettled } from "../billState.js";
import { INVOICES_STAY, notFound, PERSON_SEARCH_MIN, SEARCHED } from "../../../src/lib/personSearch.js";
import { randomToken } from "../crypto.js";
import { inboxRefusal } from "./inboxRefusal.js";
import type { TenantDb } from "../tenant.js";
import type { Sql } from "../store.js";
import { reserveStorage, type PlatformStorage, type StorageQuota } from "../storageQuota.js";
import { companyMode, money, PilotRefused, pilotPrecheck, reserveIntake } from "../pilot.js";
import { isEml } from "../../../src/lib/mailFile.js";
import { pilotWindow } from "../pilotWindow.js";
import { requireOwnUploadOpen } from "../ownReadConsent.js";
import { ownInvoicesRefusal, requireOwnInvoicesOpen } from "../pilotAgreement.js";
import { AaguidRefused, requirePasskeyAaguid } from "../passkeyAaguid.js";
import { CorrectionSchema } from "../../../src/lib/correctionFields.js";
import { BANK_ANSWERS } from "../../../src/lib/ownBankWords.js";
import { correctionBy, correctionHold, correctionViews, CORRECTION_UNREADABLE, endCorrection, notApproved, notProposed, setAsideNow, setAsideOnlyWords, setAsideWords, type SetAside } from "../a2aCorrections.js";
import type { OrderRecord, ProposalView } from "../../../src/engine/host.js";
import type { GateProposal } from "../guard.js";
import { askBankWords, clearCheckWords, clearHoldWords, closeDifferenceWords, giveBackWords, ownAccountWords, rejectionWords, releaseDebitWords, releaseWords, throwFileWords } from "../../../src/lib/holdWords.js";
import { ownAccountProblem } from "../../../src/lib/sepaAccount.js";
import { SlowDown, type EngineApi, type InvoiceView } from "./api.js";
import { withOwn, withoutAccountHash } from "../ownInvoice.js";
import { logEvent } from "../log.js";
import { payeeMarks } from "../payeeMarks.js";
import { AcceptCreditBody, outsideRoutes, PaidElsewhereBody, ReopenBody } from "./outsideRoutes.js";
import { exceptions, isHeld, NOTE_MAX, recordWork, workPerson } from "../apWork.js";
import { liveTargetsOf, type ConfirmationMessage } from "../alerts.js";
// The shadow report's pages: pure functions over the report the engine answers (no engine code comes with them).
import { shadowHtml, shadowMarkdown } from "../../../src/shadow/report.js";

/** What a handler needs of the request's context (cloud/src/app.ts Ctx is one). */
export interface EngineCtx {
  env: { engine?: (tenantId: string) => EngineApi; rpId: string; origin: string; approvalKeyCoolingHours?: number; production?: boolean; sql?: Sql; storageQuota?: StorageQuota; platformStorage?: PlatformStorage; sessionSecret?: string };
  req: Request;
  url: URL;
  params: string[];
  caller: Caller | null;
  db: TenantDb | null;
  /** The request's time (the cloud's clock). */
  now: Date;
  /** What the security log is told of this request (../securityAudit.ts). */
  audit?: { detail?: Record<string, unknown>; refused?: "signature" | "other" | "unread" };
}

/** The route table's own helpers, handed in by cloud/src/app.ts (it imports this file, so this file cannot import it). */
export interface EngineKit<C extends EngineCtx> {
  json(status: number, body: unknown): Response;
  err(status: number, error: string): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** A body of one of `types` (text/csv), read with a running byte count up to maxBytes; any other type is refused (415) unread. */
  text?(c: C, types: readonly string[], maxBytes: number): Promise<string>;
  /** Told of each approval's answer (stage mode's wall, cloud/src/try/stage.ts); never fails the request. */
  approved?(c: C, answer: { status: string }): Promise<void>;
  /**
   * 30 Nov (layer 4): what a person just signed, as the engine holds it, sent to the company's alert targets (a channel
   * the approval page's script does not control) with how to cancel; never fails the request.
   */
  confirmed?(c: C, confirmation: ConfirmationMessage, cooldownUntil?: string | null): Promise<void>;
  /**
   * A change to the approval keys or a refusal, told to every owner: a security event they read in the console (GET
   * /v1/security/events, actor the caller) and an event to the company's alert webhook (security.<kind, dots as _>).
   * `approvers`: the people who hold an approval key and are told too, by e-mail, when they are no owner; it answers whose went.
   */
  tellOwners?(c: C, kind: string, detail: Record<string, string | null>, approvers?: string[]): Promise<readonly string[] | void>;
  /**
   * The company's legal hold (cloud/src/privacy.ts legalHold), or null. Asked before anything of a person is erased;
   * it throws when the hold cannot be read, and the erasure is then refused too (fail closed; review a6246, M1).
   */
  legalHold(c: C): Promise<{ reason: string } | null>;
  /** The same, answering whether the owners' security event was written: a route that must not go on untold fails closed without it. */
  /** An approval key signed and the engine took it (cloud/src/keyUse.ts): counted, and every owner told when it is unusual. Never throws. */
  approvalKeyUsed?(c: C, u: { keyId: string; person: string; proposal: string; kind: "approval" | "policy" }): Promise<void>;
  /** A person's passkey signed another act that was taken (cloud/src/keyUse.ts). Never throws. */
  passkeyUsed?(c: C, kind: "callback" | "action", u: { keyId: string; person: string; ref: string }): Promise<void>;
  toldOwners?(c: C, kind: string, detail: Record<string, string | null>): Promise<boolean>;
  /**
   * Sentinel Guard's restrictions (cloud/src/guard.ts guardGate): a hold, a frozen payee, a paused paying agent or a
   * step-up the guard asked for, on the routes that approve, release or pay. It only refuses; null lets the route go on.
   * A policy change is never gated (the CFO's emergency stop and pause must work in an incident).
   */
  guard?(c: C, route: "approve" | "release" | "pay" | "batch", proposal?: GateProposal | null): Promise<{ status: number; code: string; error: string } | null>;
  /** One person alone starts something the others can stop (26 Dec 2026, ../ownerNotice.ts untoldRefusal): why nobody could be told of it now, or null. */
  untold?(c: C): Promise<string | null>;
  /**
   * The CFOs beside whoever makes a new approval key (../cfoStop.ts cfosBeside): `some`, one of them has a passkey, so the
   * company's first key waits too; `moved`, the notice might not reach them, since when and in words.
   */
  cfosBeside?(c: C, person: string): Promise<{ some: boolean; moved: { from: string; words: string } | null }>;
  /**
   * A CFO hears of a new approval key of somebody else's, also one who holds no key and one deactivated lately, and how to
   * stop it (../cfoStop.ts). `mailed`: who was told of it already. False when a CFO who can stop it has an address and no
   * mail went to any: the key then does not go on waiting.
   */
  cfosHear?(c: C, person: string, until: string | null, mailed: readonly string[]): Promise<boolean>;
  /** Tells every owner and CFO; true only when it was written down and every one of them with an address was mailed. */
  toldEach?(c: C, kind: string, detail: Record<string, string | null>): Promise<boolean>;
  /** Whether the platform freeze stands (cloud/src/platformFreeze.ts): the emergency stop may then be pulled, never lifted. */
  frozen?(c: C): Promise<boolean>;
}

/** The default cooling-off of a new approval key (src/engine/host.ts APPROVAL_KEY_COOLING_OFF_MS), and its floor in production. */
export const COOLING_OFF_HOURS = 72;
export const COOLING_OFF_MIN_PRODUCTION_HOURS = 24;
/** How long after a recovery its owner may enrol one approval key on the recovery's strength alone. */
export const RECOVERY_KEY_GRANT_DAYS = 7;
export const TRY_COOLING_NOTE = "A test company of /try: no cooling-off. In a real company a new or recovered approval key waits 72 hours before it approves.";

/**
 * How long a new approval key of this company waits before it approves (review finding 2): APPROVAL_KEY_COOLING_HOURS,
 * 72 by default, never under 24 hours in production (the deployed Worker); a test company of /try waits 0, labelled.
 */
export function coolingOffMs(env: { approvalKeyCoolingHours?: number; production?: boolean }, tenantId: string): number {
  if (tenantId.startsWith("t_try_")) return 0;
  const set = env.approvalKeyCoolingHours;
  const hours = typeof set === "number" && Number.isFinite(set) && set >= 0 ? set : COOLING_OFF_HOURS;
  return Math.round((env.production ? Math.max(COOLING_OFF_MIN_PRODUCTION_HOURS, hours) : hours) * 3_600_000);
}

export interface EngineRoute<C extends EngineCtx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "admin" | "propose" | "approve" | "ap"; run: (c: C) => Promise<Response> }

/** An upload's whole request body, and the document in it once decoded (the inbox's own limit, src/ap/inbox.ts; it checks again). */
export const UPLOAD_BODY_MAX_BYTES = 22_000_000;
export const DOCUMENT_MAX_BYTES = 15 * 1024 * 1024;
/** A shadow mode CSV's largest body in Purser Cloud (the command line takes up to 8 MB: src/shadow/csv.ts MAX_BYTES). */
export const SHADOW_BODY_MAX_BYTES = 2 * 1024 * 1024;
/** A camt.053 statement's largest body: the engine's own cap (src/payouts/camt053.ts CAMT053_MAX_BYTES; test/cloud-bank-statements.test.ts holds them equal). */
export const BANK_STATEMENT_BODY_MAX_BYTES = 4 * 1024 * 1024;

const Upload = z.object({
  // eslint-disable-next-line no-control-regex
  filename: z.string().min(1).max(200).regex(/^[^\u0000-\u001f\u007f]+$/, "a file name has no control characters"),
  mime: z.string().min(1).max(100).optional(),
  base64: z.string().min(1).max(UPLOAD_BODY_MAX_BYTES),
}).strict();
/** A WebAuthn credential as the browser gives it; the engine checks every field of it itself (src/passkey/process.ts). */
const Credential = z.record(z.string(), z.unknown());
const Assertion = z.object({ authenticatorData: z.string().max(4000), clientDataJSON: z.string().max(8000), signature: z.string().max(400) }).strict();
/**
 * The new approval key; while another is active, with an `endorsement` (an active approval key's WebAuthn assertion
 * over the challenge the first answer named) or a `cosign` (another owner's sign-in passkey over that same challenge).
 */
const PasskeyFinish = z.object({ code: z.string().min(1).max(32), credential: Credential, endorsement: Credential.optional(),
  cosign: z.object({ credential_id: z.string().min(8).max(400), assertion: Assertion }).strict().optional() }).strict();
/** The suppliers' marks for the security log. They are made after a signature counted, so a fault there is a line in the log and never the answer: who is told "error" signs again. */
const marksOf = async (tenantId: string, names: readonly string[]): Promise<{ payees?: string }> => { try { return await payeeMarks(tenantId, names); } catch (error) { logEvent("error", "payee_mark_failed", { error }); return {}; } };
const Approve = z.object({ terms_sha256: z.string().regex(/^[0-9a-f]{64}$/, "the SHA-256 of the terms, in hex"), credential: Credential, pq: Credential.optional() }).strict();
const RemoveLine = z.object({ credential: Credential }).strict();
/** 4 Dec: a post-quantum leg (src/passkey/pqLeg.ts): the new ML-DSA credential and both keys' signatures binding them. */
/**
 * wrap: the hybrid post-quantum approval's default kind of leg (src/passkey/pqWorker.ts), its ML-DSA seed wrapped under
 * the passkey's PRF output (the engine keeps it and cannot open it): { version 1, partner_credential_id, company_id,
 * wrapped_seed (48 bytes), iv (12 bytes) }, base64url. Required for that kind of leg, refused for any other.
 */
const PqWrap = z.object({ version: z.literal(1), partner_credential_id: z.string().max(1024), company_id: z.string().max(64), wrapped_seed: z.string().regex(/^[A-Za-z0-9_-]+$/).max(64), iv: z.string().regex(/^[A-Za-z0-9_-]+$/).max(16) }).strict();
const PqLegFinish = z.object({ credential: Credential, partner_binding: Credential, pq_binding: Credential, vouch: Credential.optional(), wrap: PqWrap.optional() }).strict();
const PqLegRevoke = z.object({ assertion: Credential }).strict();
const PqLegRecoveryAsk = z.object({ partner: z.string().regex(/^[A-Za-z0-9_-]{8,1024}$/), reason: z.string().trim().min(10).max(500) }).strict();
const PqLegRecoveryConfirm = z.object({ assertion: Credential }).strict();
const RECOVERY_ID = /^R-[0-9a-f]{16}$/;
/** The attestation feed (src/notary/deviceFeed.ts): the engine checks the policy and the evidence itself, strictly. */
const NotaryDeviceRegister = z.object({ key_id: z.string().regex(/^[0-9a-f]{16,64}$/), policy: z.record(z.string(), z.unknown()) }).strict();
/** A lost laptop's re-enrolment: the pin, and the TPM's EK and new AK (base64), so the engine makes the credential itself. */
const NotaryDeviceReenrol = NotaryDeviceRegister.extend({ ek_public: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2048), ak_public: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2048) }).strict();
const WithdrawBody = z.object({ value: z.string().regex(/^[0-9a-f]{64}$/), reason: z.string().trim().min(3).max(300) }).strict();
const ReenrolProof = z.object({ answer: z.string().regex(/^[0-9a-f]{64}$/) }).strict();
const REENROL_ID = /^r[A-Za-z0-9_-]{22}$/;
const NotaryAttest = z.object({ nonce: z.string().regex(/^[A-Za-z0-9_-]{43}$/), evidence: z.record(z.string(), z.unknown()) }).strict();
const DEVICE = /^[a-z0-9-]{1,64}$/;
/** `add` (2 Dec): one more approval key beside the person's own (a security key for the company safe, a second device). */
/** Try again, as the payment's page asks it: only when nothing of the payment may have left (src/engine/host.ts retry). No body: as before. */
const Retry = z.object({ never_left: z.literal(true) }).strict();
const PasskeyStart = z.object({ add: z.boolean().optional() }).strict();

const Supplier = z.object({
  how: z.string().trim().min(20, "say how the account was confirmed: who you called, on which number from your own records").max(300),
  street: z.string().trim().min(1).max(120), city: z.string().trim().min(1).max(80), postcode: z.string().trim().min(1).max(20),
}).strict();
const Batch = z.object({ invoice_ids: z.array(z.string().min(1).max(64)).min(1).max(20),
  expected: z.array(z.object({ id: z.string().min(1).max(64), currency: z.string().min(1).max(8), total: z.string().min(1).max(24) }).strict()).max(20).optional() }).strict();
/** Money in on the bank's simulation: at most 500.00 at a time (the daily caps apply on top at Airwallex). */
const DepositIn = z.object({ amount: z.string().regex(/^\d{1,3}\.\d{2}$/, "an amount such as 25.00, at most 500.00") }).strict();
/** The emergency stop: on (pull it) or off (lift it); either is a policy change the CFO approves with the passkey. */
const EmergencyStop = z.object({ on: z.boolean() }).strict();
const PaymentStop = z.object({ on: z.boolean() }).strict();

/** A change in the Security settings area (src/policy/securitySettings.ts): existing policy keys and their new values. */
const SecurityChangeBody = z.object({ changes: z.array(z.object({ key: z.string().min(1).max(60), to: z.string().max(200) }).strict()).min(1).max(30) }).strict();

/** The CFO's cancel window (src/policy/cooldown.ts): minutes an approved payment waits; 0 is off. */
const Cooldown = z.object({ minutes: z.union([z.literal(0), z.literal(5), z.literal(10), z.literal(15), z.literal(30)]) }).strict();

/**
 * The out-of-band call-back of a new or changed payee account (X-PLAN-062; src/policy/callbackVerify.ts): the fixed
 * sources a supplier contact may come from ("invoice" and "email" are not among them) and the fixed outcomes a person
 * records, no free text. The library's own lists, written out here so the Worker's bundle carries none of the engine
 * (test/cloud-callback-routes.test.ts holds them equal).
 */
export const CALLBACK_CONTACT_SOURCES = ["master_data", "contract", "onboarding_call", "prior_correspondence"] as const;
/** What a person may note of a call about a held bill (src/policy/billCall.ts BILL_CALL_OUTCOMES, held equal by test/cloud-bill-call.test.ts). */
export const BILL_CALL_CODES = ["THEIRS", "NOT_THEIRS", "NO_ANSWER"] as const;
export const CALLBACK_OUTCOME_CODES = ["CONFIRMED_ON_KNOWN_CONTACT", "NO_ANSWER", "DENIED_BY_SUPPLIER", "DETAILS_DIFFER", "CONTACT_UNREACHABLE"] as const;
const CALLBACK_TASK_ID = /^CB-\d{4,9}$/;
const ContactAdd = z.object({
  vendor: z.string().trim().min(2).max(200), kind: z.enum(["phone", "email"]), value: z.string().trim().min(5).max(200),
  source: z.enum(CALLBACK_CONTACT_SOURCES), source_ref: z.string().trim().max(120).optional(),
  bill: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/).optional(),
}).strict();
const CallbackOpen = z.object({ account: z.string().regex(/^C-\d{4,9}$/, "the account's id in the queue, C-…"), contact_id: z.string().regex(/^K-\d{4,9}$/).optional() }).strict();
const CallbackPhone = z.object({ value: z.string().trim().min(6).max(40), where: z.string().trim().min(3).max(120), printed: z.literal(true).optional() }).strict();
const BillCallBody = z.object({
  contact_id: z.string().regex(/^K-\d{4,9}$/), outcome: z.enum(BILL_CALL_CODES),
  recorded_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "the recorded_at of the statement signed"),
  credential: z.record(z.string(), z.unknown()),
}).strict();
const BillCallWithdraw = BillCallBody.omit({ contact_id: true, outcome: true }).extend({ note_id: z.string().regex(/^BC-\d{4,9}$/) }).strict();
const CallbackOutcomeBody = z.object({
  outcome: z.enum(CALLBACK_OUTCOME_CODES),
  recorded_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, "the recorded_at of the statement signed"),
  credential: z.record(z.string(), z.unknown()),
}).strict();

// A person ends a possible invoice clone's hold, or asks the payee's bank again after a "no match" (round 7,
// docs/security/fraud-defense.md "6. The same invoice under another supplier"). Each loosens what holds a payment.
// Each takes the person's passkey over a one-time challenge bound to the action, the company, the invoice or payee and
// the text (../holdActions.ts, POST /v1/engine/hold-actions/challenge), not a five-minute step-up.
const InvoiceRejection = z.object({ reason: z.string().trim().min(3).max(300), ...HoldProof }).strict();
/** Why a hold is not a person's to end, for the page: the code names what ends it instead. */
class HoldRefused extends Error { constructor(readonly status: 404 | 409, readonly code: string, reason: string) { super(reason); } }
/** A purchase order as typed: each a line of text; the engine checks the number, the amount and the currency (src/ap/purchaseOrders.ts). */
const PoText = z.string().trim().min(1).max(200).regex(/^[^\p{Cc}]*$/u, "one line");
const PoNew = z.object({ po_no: PoText, vendor: PoText, currency: PoText, amount: PoText }).strict();
const PoReceipt = z.object({ po_no: PoText, amount: PoText, seen: PoText.optional() }).strict();
const PoClose = z.object({ po_no: PoText }).strict();
const PoLink = z.object({ invoice_id: PoText, po_no: PoText }).strict(), PoUnlink = z.object({ invoice_id: PoText }).strict();
const PoList = z.object({ csv: z.string().min(1).max(200_000) }).strict();
const DoNotPay = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
const HoldCleared = z.object({ note: z.string().trim().min(10).max(300), ...HoldProof }).strict();
/** The latest notice that says the supplier collects, as the page showed it (src/engine/host.ts InvoiceView.debit_hold). */
const DebitRelease = z.object({ other: z.string().regex(/^N-\d{1,12}$/, "the notice shown, N-…"), note: z.string().trim().min(10).max(300), ...HoldProof }).strict();
const CopyRelease = z.object({ other: z.string().regex(/^AP-\d{4,9}$/, "the other invoice's id, AP-…"), note: z.string().trim().min(10).max(500), ...HoldProof }).strict();
/** A supplier's correction set aside: which one, and its invoice as the page showed it (../a2aCorrections.ts setAsideOther). */
const SetAsideBody = z.object({ other: z.string().regex(/^cor_[0-9a-f]{32}:(AP-\d{4,9}|none)$/, "the correction shown, cor_…:AP-… or cor_…:none"), note: z.string().trim().min(10).max(300), ...HoldProof }).strict();
const BankAgain = z.object({ iban: z.string().trim().min(15).max(42), ...HoldProof }).strict();

/** No body, or an empty one. */
const Nothing = z.object({}).strict();
const SignOff = z.object({ note: z.string().trim().min(3).max(500), challenge_id: HoldProof.challenge_id.optional(), credential_id: HoldProof.credential_id.optional(), assertion: HoldProof.assertion.optional() }).strict();
/** Who may take and close a difference with the bank. */
const CLOSERS = ["owner", "cfo", "clerk"] as const;
const LetIn = z.object({ note: z.string().trim().min(10).max(300) }).strict();
/** The company's own account for bank files (src/payouts/ownBank.ts): the engine takes a published test IBAN only. */
const OwnAccount = z.object({ name: z.string().trim().min(1).max(140).regex(/^[^\p{Cc}]*$/u, "one line"), iban: z.string().trim().min(15).max(42), bic: z.string().trim().min(8).max(11), ...HoldProof }).strict();
/** An owner checked a flagged bank statement line with the bank (src/payouts/ownBank.ts clearOwnBankCheck). */
const CheckCleared = z.object({ answer: z.enum(BANK_ANSWERS), reason: z.string().trim().min(10).max(300), ...HoldProof }).strict();
/** An owner says a file for the own bank was never uploaded (src/payouts/thrownAway.ts): exactly the file with this SHA-256. */
const FileThrown = z.object({ xml_sha256: z.string().regex(/^[0-9a-f]{64}$/), reason: z.string().trim().min(10).max(300), ...HoldProof }).strict();
/** What a confirmation of the company's own account is about, where another act names an invoice or a payee. */
const OWN_ACCOUNT_TARGET = "own-account";
/**
 * Which way an invoice is paid: as usual without `from`, or as a file for the company's own bank. `pressed`: sent by the button that says it
 * pays, when somebody presses it, and never by a page that files by itself (test/pay-press-pages.test.ts). It counts for a signed-in person alone.
 */
const PayFrom = z.object({ from: z.enum(["own_bank"]).optional(), pressed: z.literal(true).optional() }).strict();

/** The request bodies of the engine's routes, as the OpenAPI document shows them (cloud/src/app.ts openApi). */
export const ENGINE_BODIES: Record<string, z.ZodType> = {
  "POST /v1/engine/documents": Upload, "POST /v1/engine/passkey/start": PasskeyStart, "POST /v1/engine/passkey/finish": PasskeyFinish, "POST /v1/engine/proposals/{id}/approve": Approve, "POST /v1/engine/proposals/{id}/lines/{line}/remove": RemoveLine, "POST /v1/engine/proposals/{id}/retry": Retry, "POST /v1/engine/passkey/pq/finish": PqLegFinish, "POST /v1/engine/passkey/pq/{credential}/revoke": PqLegRevoke,
  "POST /v1/engine/invoices/{id}/supplier": Supplier, "POST /v1/engine/invoices/{id}/practice-supplier": Supplier, "POST /v1/engine/batch": Batch, "POST /v1/engine/deposit": DepositIn,
  "POST /v1/engine/emergency-stop": EmergencyStop, "POST /v1/engine/payment-stop": PaymentStop, "POST /v1/engine/policy/cooldown": Cooldown, "POST /v1/engine/policy/security": SecurityChangeBody,
  "POST /v1/engine/own-account": OwnAccount, "POST /v1/engine/proposals/{id}/own-bank-check": CheckCleared, "POST /v1/engine/proposals/{id}/file-thrown-away": FileThrown, "POST /v1/engine/invoices/{id}/pay": PayFrom,
  "POST /v1/engine/supplier-contacts": ContactAdd, "POST /v1/engine/callbacks/open": CallbackOpen, "POST /v1/engine/callbacks/accounts/{id}/phone": CallbackPhone, "POST /v1/engine/callbacks/{id}/outcome": CallbackOutcomeBody, "POST /v1/engine/bill-calls/{id}/note": BillCallBody, "POST /v1/engine/bill-calls/{id}/withdraw": BillCallWithdraw,
  "POST /v1/engine/purchase-orders": PoNew, "POST /v1/engine/purchase-orders/receipt": PoReceipt, "POST /v1/engine/purchase-orders/close": PoClose, "POST /v1/engine/purchase-orders/link": PoLink, "POST /v1/engine/purchase-orders/unlink": PoUnlink, "POST /v1/engine/purchase-orders/import": PoList,
  "POST /v1/engine/invoices/{id}/correction": CorrectionSchema, "POST /v1/engine/invoices/{id}/read-again": Nothing, "POST /v1/engine/stopped-files/{id}/let-in": LetIn, "POST /v1/engine/stopped-files/{id}/delete": Nothing,
  "POST /v1/engine/hold-actions/challenge": HoldChallengeBody, "POST /v1/engine/invoices/{id}/rejection": InvoiceRejection, "POST /v1/engine/invoices/{id}/release-copy": CopyRelease, "POST /v1/engine/invoices/{id}/do-not-pay": DoNotPay, "POST /v1/engine/invoices/{id}/paid-elsewhere": PaidElsewhereBody, "POST /v1/engine/invoices/{id}/paid-elsewhere/reopen": ReopenBody, "POST /v1/engine/invoices/{id}/accept-credit": AcceptCreditBody, "POST /v1/engine/invoices/{id}/hold-cleared": HoldCleared, "POST /v1/engine/invoices/{id}/correction-set-aside": SetAsideBody, "POST /v1/engine/invoices/{id}/release-debit": DebitRelease, "POST /v1/engine/payees/{id}/ask-bank": BankAgain,
};

/** Standard base64 into bytes, refused before it is decoded when it is not base64 or holds more than the limit. */
function documentBytes(base64: string): Uint8Array {
  const pad = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  if (base64.length % 4 !== 0 || /[^A-Za-z0-9+/]/.test(base64.slice(0, base64.length - pad))) throw new BadRequest("base64 is not base64 (the standard alphabet, padded)");
  const size = (base64.length / 4) * 3 - pad;
  if (size > DOCUMENT_MAX_BYTES) throw new BadRequest(`the document is larger than ${DOCUMENT_MAX_BYTES / 1024 / 1024} MB`);
  // In pieces of whole groups of four, so the decoded document is held once, not twice.
  const bytes = new Uint8Array(size);
  const STEP = 4 * 16_384;
  let at = 0;
  for (let i = 0; i < base64.length; i += STEP) {
    const bin = atob(base64.slice(i, i + STEP));
    for (let j = 0; j < bin.length; j++) bytes[at++] = bin.charCodeAt(j);
  }
  return bytes;
}

/** A whole number from the query, or the default when it is not there. */
function whole(c: EngineCtx, name: string, min: number, max: number, fallback: number): number {
  const raw = c.url.searchParams.get(name);
  if (raw === null) return fallback;
  const n = /^\d{1,15}$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= min && n <= max)) throw new BadRequest(`${name} is a whole number from ${min} to ${max}`);
  return n;
}

/** The signed-in person behind the call; a key is refused, whatever its scopes. */
function signedIn(c: EngineCtx): string {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person sets up the approval passkey or approves with it; a key cannot");
  return who.user;
}

/**
 * Why the company's AAGUID allowlist refuses this registration, or null (../passkeyAaguid.ts): read for the caller's own
 * tenant only. Without a Cloud database (a bare engine) there is no list to set, so none applies.
 */
async function aaguidRefusal(c: EngineCtx, credential: unknown): Promise<AaguidRefused | null> {
  if (!c.env.sql) return null;
  try { await requirePasskeyAaguid(c.env.sql, c.caller!.tenantId, credential); return null; } catch (x) {
    if (x instanceof AaguidRefused) return x;
    throw x;
  }
}

async function displayName(c: EngineCtx, userId: string): Promise<string> {
  const person = await c.db!.one<{ display_name: string }>("users", { id: userId });
  if (!person) throw new AuthError(403, "this sign-in is no longer valid");
  return person.display_name;
}

/**
 * A second owner's co-signature over a new approval key's challenge: a sign-in passkey of this company, of an owner who
 * is not the person enrolling, not erased and not deactivated (their passkey stays on record for a reactivation), and
 * whom the rule lets confirm this person (../keyVouch.ts), verified here (as a sign-in is). Answers that owner's id.
 */
async function cosigner(c: EngineCtx, enrolling: string, challenge: string, keys: readonly VouchKey[], cosign: { credential_id: string; assertion: z.infer<typeof Assertion> }): Promise<string> {
  const cred = await c.db!.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: cosign.credential_id });
  const owner = cred ? await c.db!.one<{ role: string; erased_at: string | null }>("users", { id: cred.user_id }) : null;
  const access = cred ? await c.db!.one<{ deactivated_at: string | null }>("people_access", { user_id: cred.user_id }) : null;
  if (!cred || cred.user_id === enrolling || !owner || owner.erased_at || owner.role !== "owner" || access?.deactivated_at) throw new AuthError(403, "a co-signature must come from another owner of this company, with their own passkey");
  const no = await vouchRefusal(c.db!, { enrolling, voucher: cred.user_id, with: "cosign", keys });
  if (no) throw new AuthError(403, no);
  const v = await verifyAssertion(cosign.assertion, { x: cred.x, y: cred.y }, { challenge, origin: c.env.origin, rpId: c.env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AuthError(403, `the second owner's co-signature does not verify (${v.why}): it must sign this new key's challenge`);
  if (!(await c.db!.takeCounter(cosign.credential_id, v.counter))) throw new AuthError(403, "the second owner's co-signature does not verify (counter): it must sign this new key's challenge");
  return cred.user_id;
}

/**
 * The person's recovery, when it may stand for a new approval key: a recovery of this person completed in the last
 * RECOVERY_KEY_GRANT_DAYS days (two platform admins issued it), not yet used for one. Its admins, or null.
 */
async function recoveryGrant(c: EngineCtx, user: string, now: Date): Promise<{ by: string } | null> {
  const since = new Date(now.getTime() - RECOVERY_KEY_GRANT_DAYS * 86_400_000).toISOString();
  const done = (await c.db!.select<{ at: string; detail_json: string }>("security_events", { kind: "recovery.completed", actor: user, at: { op: ">=", v: since } }, { order: ["at"] })).at(-1);
  if (!done) return null;
  const used = await c.db!.select<{ detail_json: string }>("security_events", { kind: "approval_key.added", actor: user, at: { op: ">=", v: done.at } });
  if (used.some((u) => /"how":"recovery"/.test(u.detail_json))) return null;
  const key = (JSON.parse(done.detail_json) as { recovery_key?: string }).recovery_key;
  const issued = (await c.db!.select<{ detail_json: string }>("security_events", { kind: "recovery.issued" })).map((r) => JSON.parse(r.detail_json) as { recovery_key?: string; requested_by?: string; approved_by?: string }).find((d) => d.recovery_key === key);
  return { by: issued?.requested_by && issued.approved_by ? `recovery ${key ?? ""} (platform admins ${issued.requested_by} and ${issued.approved_by})` : `recovery ${key ?? ""}` };
}

/** The clerk's work (cloud/src/apWork.ts): a note; a call-back asked for; a call-back recorded, with no number in it. */
const Note = z.object({ text: z.string().trim().min(1).max(NOTE_MAX) }).strict();
const CallbackRequest = z.object({ note: z.string().max(NOTE_MAX).optional() }).strict();
const CallbackConfirmed = z.object({ on_file: z.literal(true) }).strict();
const CALLBACK_NOTE = "Recorded: the bank details were confirmed on a call to a number already on file. This approves nothing; the invoice is still paid only on the CFO's passkey.";


/**
 * Who works the call-backs: a signed-in person who works the payables or approves (the AP clerk, an owner, the CFO),
 * never a key: an agent, a tool or a model reads the supplier's text, which may be the fraudster's. `write`: a Google,
 * Microsoft or Apple sign-in reads only. The person's id; the passkey that records an outcome must be theirs (the engine).
 */
function callbackPerson(c: EngineCtx, write: boolean): string {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person works a call-back, with their own passkey; a key, an agent or a model cannot");
  if (write && who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to work a call-back");
  // Looking around before the first passkey: it is their work, and it opens with the passkey (the pages offer to make it).
  if (who.via === "starter") throw new PasskeyRequired("work the call-backs");
  if (!hasScope(who.scopes, "ap") && !hasScope(who.scopes, "approve")) throw new AuthError(403, "only an owner, the CFO or the AP clerk works the call-backs");
  return who.user;
}
/** Who withdraws a note of a call: an owner. That it is another one than who noted it is the engine's to check. */
function withdrawingOwner(c: EngineCtx): string {
  const user = callbackPerson(c, true);
  if (c.caller!.role !== "owner") throw new AuthError(403, "only an owner withdraws a note, and another one than who noted it");
  return user;
}

/**
 * Who stops all payments at once (src/policy/personStop.ts): an owner, or whoever may sign, signed in with their own
 * passkey; never a key, an agent or a model. No signature and no fresh passkey check: it only holds money back. The
 * person's id.
 */
function stopPerson(c: EngineCtx): string {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person stops all payments or starts them again; a key, an agent or a model cannot");
  if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to stop all payments");
  // A CFO whose approval still waits (../cfoGone.ts) stops them too: it only holds money back.
  if (who.role !== "owner" && who.role !== "cfo" && !hasScope(who.scopes, "approve")) throw new AuthError(403, "only an owner or whoever may sign payments stops them");
  return who.user;
}

const FILE_TYPES: Record<string, string> = { pdf: "application/pdf", json: "application/json; charset=utf-8", csv: "text/csv; charset=utf-8" };

/**
 * The caller of a leg-recovery route (src/passkey/pqLegRecovery.ts): a signed-in owner or CFO of this company (the role,
 * not a scope), with their passkey (an OIDC sign-in reads only), after a fresh passkey assertion. The tenant is
 * the caller's own: the engine named is c.caller.tenantId's. Their user id, or an AuthError / StepUpRequired.
 */
/**
 * Who fetches a laptop's attestation nonces and posts its quotes: that laptop's own device-attest key, nothing else
 * (../auth.ts DEVICE_ATTEST_PREFIX). An admin key or a session could otherwise spend the laptop's nonces or post a
 * failing quote that takes its N2 key's trust away; the narrow key can do only that, for one device.
 */
const ATTEST_KEY_ONLY = "only this laptop's own device-attest key (POST /v1/security/device-attest-keys) fetches its attestation nonces and posts its quotes; an admin key, a session or another device's key cannot";

/** A signed-in owner after a fresh passkey assertion, never a key: who pins a laptop's attestation policy. */
async function deviceOwner(c: EngineCtx): Promise<string> {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in owner pins a laptop's attestation policy, with their passkey; a key cannot");
  if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to pin a laptop's attestation policy");
  if (who.role !== "owner") throw new AuthError(403, "only an owner of this company pins a laptop's attestation policy");
  if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
  return who.user;
}

/**
 * A lost laptop's re-enrolment (P07-020): an owner asks, sends the laptop's answer or cancels; an owner or the CFO
 * confirms. Each signed in with their own passkey (not a Google, Microsoft, GitHub or Apple sign-in) and after a fresh assertion.
 */
async function reenrolPerson(c: EngineCtx, roles: readonly string[]): Promise<{ person: string; name: string }> {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "a lost laptop is re-enrolled by people signed in with their own passkeys; a key cannot");
  if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to re-enrol a laptop");
  if (!roles.includes(who.role ?? "")) throw new AuthError(403, roles.length === 1 ? "only an owner of this company asks for or cancels a laptop's re-enrolment" : "only an owner or the CFO of this company confirms a laptop's re-enrolment");
  if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
  return { person: who.user, name: await displayName(c, who.user) };
}

/** Why this person is no second person for a re-enrolment (../deciders.ts), or null. */
const notSecond = (c: EngineCtx, r: { requested_by: string; requested_name: string; requested_at: string }, passkey: { id: string } | "any"): Promise<NoSecond | null> =>
  noSecond(c.env.sql!, c.caller!.tenantId, { person: c.caller!.user!, passkey, asker: r.requested_by, then: [r.requested_name], asked: new Date(r.requested_at) });
const REENROL_NOT_SECOND: Record<NoSecond, string> = {
  own_change: "you asked for this yourself, or under another account with your name: a lost laptop is re-enrolled by two different people",
  too_new: "a second person decided here, with this same passkey and under this same name, for a day before it was asked for; you did not yet. You can cancel it if you are an owner",
  asker_renamed: "whoever asked got another name here less than a day before, or since: nobody can confirm it for them. Cancel it and ask again",
  asker_new: "whoever asked, or their passkey, was here for less than a day: nobody can confirm it for them. Cancel it and ask again a day later",
};

/** A signed-in owner after a fresh passkey assertion, never a key: who reveals what an agent was asked (an intent commitment opened). */
async function revealOwner(c: EngineCtx): Promise<string> {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in owner reveals what an agent was asked, with their passkey; a key cannot");
  if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to reveal what an agent was asked");
  if (who.role !== "owner") throw new AuthError(403, "only an owner of this company reveals what an agent was asked");
  if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
  return who.user;
}

async function recoveryPerson(c: EngineCtx): Promise<string> {
  const who = c.caller!;
  if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in owner or CFO recovers a post-quantum key, with their passkey; a key cannot");
  if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to recover a post-quantum key");
  if (who.role !== "owner" && who.role !== "cfo") throw new AuthError(403, "only an owner or the CFO of this company asks for, confirms or stops the recovery of a post-quantum key");
  if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
  return who.user;
}

export function engineRoutes<C extends EngineCtx>(kit: EngineKit<C> & {
  /** A body the route can do without: null when none was sent; anything sent that is not JSON of this shape is a 400. */
  optionalBody<T>(c: C, schema: z.ZodType<T>, maxBytes: number): Promise<T | null>;
}): EngineRoute<C>[] {
  const { json, err } = kit;
  /** A held invoice of the caller's engine (the clerk's work is on those only): 404 when unknown, 409 when not held. */
  const held = async (c: C, e: EngineApi): Promise<InvoiceView | Response> => {
    workPerson(c.caller!);
    const inv = await e.invoice(c.params[0]!);
    if (!inv) return err(404, "no invoice");
    return isHeld(inv) ? inv : err(409, `the invoice is ${inv.status.replace(/_/g, " ")}, not held; only a held invoice is worked here`);
  };
  /**
   * A held invoice over the company's own cap for one payment (../pilot.ts) is not waved through (22 Dec 2026): the hold's
   * view says so, before a person is asked for anything. Every other invoice as the engine gave it.
   */
  const withCap = async (c: C, items: InvoiceView[]): Promise<InvoiceView[]> => {
    const cap = c.env.sql ? (await companyMode(c.env.sql, c.caller!.tenantId))?.caps?.invoice_max_cents ?? null : null;
    if (cap === null) return items;
    return items.map((i) => (i.hold?.clear && /^\d{1,12}\.\d{2}$/.test(i.total) && Math.round(Number(i.total) * 100) > cap
      ? { ...i, hold: { ...i.hold, clear: false, because: "over_cap", next: null, refusal: `${i.id} is over this company's cap for one payment (${money(cap)} of test money): nobody can wave that through` } } : i));
  };
  /** Each with `unsettled`, as the company's list has it (../billState.ts): a page that draws these (Welcome) says "waits for
   *  your signature" only when no payment of the invoice may be out, and without this answer it says that nobody knows. */
  const openSaid = async (c: C, items: InvoiceView[]) => (c.db ? withUnsettled(c.db, items.map((i) => ({ ...i, proposal_id: i.proposal?.id ?? null }))) : items);
  /** Whether one person alone may start the recovery of their post-quantum key: null, or why nobody could be told of it. */
  const aloneRefusal = async (c: C): Promise<string | null> => (kit.untold ? kit.untold(c) : "nobody can be told here, so one person alone cannot start this");
  /** The hold a person is asked about, as the engine holds it now; throws the refusal in the engine's words. */
  const heldNow = async (c: C, e: EngineApi, id: string): Promise<NonNullable<InvoiceView["hold"]>> => {
    const inv = await e.invoice(id);
    if (!inv) throw new HoldRefused(404, "no_invoice", "no invoice");
    const h = (await withCap(c, [inv]))[0]!.hold;
    if (!h) throw new HoldRefused(409, "not_held", `${id} is ${inv.status.replace(/_/g, " ")}, not held`);
    if (!h.clear) throw new HoldRefused(409, h.next ?? h.because ?? "refused", h.refusal ?? "this hold is not a person's to end");
    const st = await e.status();
    if (st.emergency_stop?.on || st.person_stop || st.alarm_pause) throw new HoldRefused(409, "stopped", "payments are stopped, so no hold ends now: start payments again first");
    return h;
  };
  /** What an owner is asked before a bill its supplier collects is paid after all, as the engine holds it now. */
  const debitNow = async (e: EngineApi, id: string, shown: string): Promise<{ notice: string; says: string }> => {
    const inv = await e.invoice(id);
    if (!inv) throw new HoldRefused(404, "no_invoice", "no invoice");
    const d = inv.debit_hold;
    if (d?.of) throw new HoldRefused(409, "not_held", `the supplier's words stand on ${d.of}, another copy of this bill: an owner releases it there`);
    if (!d) throw new HoldRefused(409, "not_held", `${id} is ${inv.status.replace(/_/g, " ")} and not held for a collection by its supplier`);
    if (d.notice !== shown) throw new HoldRefused(409, "changed", `another mail says the supplier collects ${id} since you were asked: look at it again`);
    const st = await e.status();
    if (st.emergency_stop?.on || st.person_stop || st.alarm_pause) throw new HoldRefused(409, "stopped", "payments are stopped, so no hold ends now: start payments again first");
    return d;
  };
  /** The correction an owner is asked to set aside, as it stands now (../a2aCorrections.ts setAsideNow); `shown`: what the page bound. */
  const asideNow = async (c: C, e: EngineApi, id: string, shown: string): Promise<SetAside & { ok: true }> => {
    if (!c.db) throw new HoldRefused(404, "not_open", "this cloud keeps no corrections");
    const a = await setAsideNow(c.db, e, id);
    if (!a.ok) throw new HoldRefused(409, a.code, a.reason);
    if (a.other !== shown) throw new HoldRefused(409, "changed", `the correction of ${id} changed since you were asked: look at it again`);
    return a;
  };
  /** Which invoices are one side of a supplier's open correction, for the page; the supplier's words for a signed-in person only. The doors refuse by themselves when it cannot be read. */
  const withCorrections = async (c: C, items: InvoiceView[]): Promise<(InvoiceView & { correction?: unknown })[]> => {
    if (!c.db) return items;
    try { const by = await correctionViews(c.db, items, { reason: c.caller!.kind === "session" }); return by.size ? items.map((i) => (by.has(i.id) ? { ...i, correction: by.get(i.id) } : i)) : items; } catch { return items; }
  };
  const refusedHold = (e: unknown): Response => { if (e instanceof HoldRefused) return json(e.status, { error: e.message, code: e.code }); throw e; };
  /** The caller's own company's engine, or 404 when this cloud has none. */
  /** The guard's answer as a response, or null to go on. */
  const guarded = async (c: C, e: EngineApi, route: "approve" | "release" | "pay" | "batch", of: { proposal?: ProposalView; invoices?: readonly string[] }): Promise<Response | null> => {
    const g = kit.guard ? await kit.guard(c, route, of.proposal) : null;
    if (g) return kit.json(g.status, { error: g.error, code: g.code });
    // 24 Dec 2026: an invoice its own supplier corrected is not filed or signed while a person has not decided
    // (../a2aCorrections.ts). Never asked for a policy change: the CFO's stop must work whatever is open.
    if (!c.db || of.proposal?.kind === "policy_change") return null;
    try {
      const h = await correctionHold(c.db, e, c.now, of);
      return h ? kit.json(409, { error: of.proposal ? notApproved(h) : notProposed(h), code: "correction_open" }) : null;
    } catch { return kit.json(503, { error: CORRECTION_UNREADABLE, code: "correction_unreadable" }); }
  };
  /** What a rejection is bound to: the invoices it sets free, and the one its supplier corrected with it. */
  const boundFrees = (frees: readonly string[], old: string | null): string | null => [...frees, ...(old ? [`corrects:${old}`] : [])].join(",") || null;
  /** The signed-in owner behind a route that loosens a hold; never a key, an agent or a federated sign-in. */
  const holdOwner = (c: C, what: string): string => {
    const who = c.caller!;
    if (who.kind !== "session" || !who.user) throw new AuthError(403, `only a signed-in owner ${what}; a key, an agent or a model cannot`);
    if (who.via) throw new AuthError(403, `a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey first (only a signed-in owner ${what})`);
    return who.user;
  };
  /**
   * The person's passkey over this exact action's one-time challenge (../holdActions.ts): bound to the action, the
   * company, the invoice or payee, the other invoice and the text; used once. Throws the refusal as a 403.
   */
  const proveHoldAction = async (c: C, person: string, statement: Omit<HoldStatement, "company">, proof: { challenge_id: string; credential_id: string; assertion: { authenticatorData: string; clientDataJSON: string; signature: string } }): Promise<void> => {
    if (!c.env.sql || !c.db) throw new AuthError(403, "this cloud cannot check a passkey confirmation");
    const cred = await c.db.one<{ user_id: string; x: string; y: string; counter: number }>("credentials", { credential_id: proof.credential_id });
    const user = cred ? await c.db.one<{ erased_at: string | null }>("users", { id: cred.user_id }) : null;
    const out = await takeHoldAction(c.env.sql, {
      tenantId: c.caller!.tenantId, user: person, statement: { ...statement, company: c.caller!.tenantId }, challengeId: proof.challenge_id, assertion: proof.assertion,
      signer: cred && user ? { ...cred, erased_at: user.erased_at } : null, origin: c.env.origin, rpId: c.env.rpId, now: c.now,
      bump: (counter) => c.db!.takeCounter(proof.credential_id, counter),
    });
    if (!out.ok) throw new AuthError(out.status === 429 ? 403 : out.status, out.reason);
    await kit.passkeyUsed?.(c, "action", { keyId: proof.credential_id, person, ref: statement.target });
  };
  /** Whether nobody but this person can close a difference here, now and in the last day (../deciders.ts). */
  const onlySigner = async (c: C, person: string): Promise<boolean> => !!c.env.sql && (await otherDeciders(c.env.sql, c.caller!.tenantId, person, c.now, CLOSERS)).length === 0;
  /** The difference this person may close alone now, by its hash; else why not. The engine checks all but the people again. */
  const closableAlone = async (c: C, e: EngineApi, person: string, id: string): Promise<{ ok: true; sha256: string; ref: string } | { ok: false; reason: string }> => {
    if (!(await onlySigner(c, person))) return { ok: false, reason: "somebody else can sign here, or could until today: another person closes what you took" };
    const x = (await e.reconExceptions()).find((d) => d.id === id);
    if (!x) return { ok: false, reason: "no such open difference" };
    if (x.owner_user !== person || !x.alone_from) return { ok: false, reason: "you take it first, and close it 24 hours later" };
    if (!x.alone_ready) return { ok: false, reason: `you are the only one who can sign here: you can close it 24 hours after you took it or it changed, from ${x.alone_from}` };
    return { ok: true, sha256: x.difference_sha256, ref: x.ref };
  };
  const on = (run: (c: C, engine: EngineApi) => Promise<Response>) => async (c: C): Promise<Response> => {
    const engine = c.env.engine?.(c.caller!.tenantId);
    return engine ? run(c, engine) : err(404, "the engine is not switched on for this cloud");
  };
  /** What an older request of the same invoice is, beside the button that signs (../billState.ts). Display only: the engine decides about paying. */
  const earlierSaid = async <T extends { id: string; kind: string; status: string }>(c: C, e: EngineApi, p: T): Promise<T> => {
    const asked = c.db ? await billsAsked(c.db, p, () => e.invoices()) : null; if (!c.db || !asked) return p;
    return withDouble(c.db, await withEarlier(c.db, p, () => e.invoices(), asked), asked.at, c.now, e);
  };
  return [
    { method: "GET", path: "/v1/engine", summary: "Where the company's engine stands: the mode (test_money: it pays on a stand-in bank), the approval passkey, the stand-in bank's balances, and whether the audit and ledger chains verify. 404 on every /v1/engine route when the cloud runs no engine.", need: "read", run: on(async (c, e) => {
      // The caller's own approval keys (2 Dec: a person may hold more than one), the one to sign with first (past its
      // cooling-off), and how long a new one waits here (review finding 2).
      const st = await e.status();
      const keys = st.passkeys ?? [];
      const mineAll = keys.filter((p) => p.person === c.caller!.user);
      const mine = mineAll.find((p) => !p.cooling_until && !p.model_stopped) ?? mineAll.find((p) => !p.cooling_until) ?? mineAll[0] ?? null;
      const ms = coolingOffMs(c.env, c.caller!.tenantId);
      // Can approvals survive the loss of one passkey and of one person? A warning, never a block (../continuity.ts).
      const people = (await c.db!.select<{ id: string; display_name: string; role: string; erased_at: string | null }>("users", {}, { order: ["id"] })).filter((p) => !p.erased_at);
      const hasCfo = c.env.sql ? await companyHasCfo(c.env.sql, c.caller!.tenantId) : false;
      const confirm = new Map<string, "yes" | "again" | "nobody">();
      if (!hasCfo) for (const p of new Set(keys.filter((k) => k.model_stopped && k.person !== null).map((k) => k.person!))) confirm.set(p, await ownerMayConfirm(c.db!, p, keys));
      // The removals of a CFO that wait (../cfoGone.ts): asked only when a key stopped, whose way back would be no way then.
      const leaving = c.env.sql && keys.some((k) => k.model_stopped) ? new Map((await openLeaves(c.env.sql, c.caller!.tenantId)).map((l) => [l.person, l.until])) : undefined;
      const continuity = continuityOf(people, keys, { ...(leaving ? { leaving } : {}), second: st.security_keys ?? [], confirm, hasCfo, waitsUntil: c.env.sql ? (await approvalsWait(c.env.sql, c.caller!.tenantId, c.now))?.until ?? null : null });
      // Channels that hear what was signed (../alerts.ts): with none, a payment in its waiting time is held, and the page says so first.
      const alert_channels = c.env.sql ? (await liveTargetsOf(c.env.sql, c.caller!.tenantId, c.now)).length : 0;
      // Why something signed may not go out when its waiting time ends, whatever the company does: Purser's own stop for every
      // company, or a pilot that is over by then (../pilotWindow.ts). Only looked at: this opens no window.
      const frozen = (await kit.frozen?.(c)) ?? false, pilot = c.env.sql ? await pilotWindow(c.env.sql, c.caller!.tenantId, c.now, { open: false }) : null;
      return json(200, { ...st, alert_channels, ...(frozen ? { frozen } : {}), ...(pilot ? { pilot_ends_at: pilot.ends_at } : {}), my_passkey: mine, my_passkeys: mineAll, my_security_keys: (st.security_keys ?? []).filter((k) => k.person === c.caller!.user), continuity, cooling_off: { hours: ms / 3_600_000, ...(ms === 0 ? { note: TRY_COOLING_NOTE } : {}) } });
    }) },
    { method: "POST", path: "/v1/engine/documents", summary: "Upload a supplier invoice to the engine: { filename (1 to 200 characters), mime?, base64 }, at most 15 MB once decoded. It is filed, read and checked; answers { kind, sha256, invoice }, and hidden: { parts, kept, en, nl } when the file also says where, when, with what or by whom it was made (a photo's is not kept; a PDF stays as sent). Without the admin scope (the AP clerk) the lists are brought up to date here too, as POST /v1/engine/sync does; error says what of that failed. The same file again answers kind duplicate_document. 422 when the malware scan refuses the file (a PDF with another file inside it, as Factur-X and ZUGFeRD are; a locked one; a script): error says why and what to do, and nothing is filed. An owner, an admin key or the AP clerk (the ap scope). 403 agreement_missing while the company's signed pilot agreement is not recorded, as on every way in for a company's own invoices: nothing is stored or read. One exception, this route only: a signed-in person of a sandbox company, while an owner of it has ticked that Purser and Claude may read its invoices (POST /v1/company/own-read).", need: "ap", run: on(async (c, e) => {
      const b = await kit.body(c, Upload, UPLOAD_BODY_MAX_BYTES);
      const bytes = documentBytes(b.base64);
      // A pilot's monthly invoice quota (../pilot.ts): counted before it is filed, given back for a duplicate or a refusal.
      // Its gate is the agreement, or the tick of an owner of a sandbox company (../ownReadConsent.ts), this way in only.
      // An e-mail holds what others wrote, and up to 20 invoices: the tick says "this invoice", so for one the agreement is asked as at the mail's own door.
      const mail = isEml(b), open = async () => { if (c.env.sql) await (mail ? requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now) : requireOwnUploadOpen(c.env.sql, c.caller!.tenantId, c.caller!, c.now)); };
      const intake = c.env.sql ? await reserveIntake(c.env.sql, c.caller!.tenantId, "upload", c.now, open) : null;
      // The file counts toward the company's storage quota (../storageQuota.ts; ASVS V12.1.3); a duplicate or a refusal gives it back.
      const release = c.env.sql ? await reserveStorage(c.env.sql, c.caller!.tenantId, bytes.length, 1, new Date(), c.env.storageQuota, c.env.platformStorage).catch(async (x: unknown) => {
        if (intake) await intake().catch(() => undefined);
        throw x;
      }) : null;
      try {
        // Asked once more at the moment the file is taken: a tick withdrawn meanwhile counts.
        await open();
        // A flow's (../flow.ts), or one of a pile out of Office: how it came is the server's own word about its caller, never from what was sent, and it holds the invoice for a person.
        const r = await e.upload({ bytes, filename: b.filename, ...(b.mime ? { mime: b.mime } : {}), ...(c.caller!.purpose === FLOW_KEY_PURPOSE ? { came_by: "flow" as const } : c.caller!.holds?.unseen ? { came_by: "unseen" as const } : {}), ...(c.caller!.holds?.sender ? { sender_auth: c.caller!.holds.sender } : {}) });
        if (r.kind === "duplicate_document") { if (release) await release(); if (intake) await intake(); }
        // Each further invoice of an e-mail takes its own count, as one that is mailed (../edge/inbox.ts); at the limit the rest are not counted past it.
        else if (intake) for (let i = 1; i < (r.filed ?? 1); i++) { try { await reserveIntake(c.env.sql!, c.caller!.tenantId, "upload", c.now, open); } catch (q) { if (q instanceof PilotRefused) break; throw q; } }
        // Filed. Who may not ask for a sync (the clerk) gets it here, as after a correction; its failure never unsays the filing.
        const s = r.kind === "duplicate_document" || c.caller!.scopes.has("admin") ? null : await e.sync().catch((x: unknown) => ({ error: x instanceof Error ? x.message : String(x) }));
        // What the file says besides what it shows (src/lib/hiddenData.ts): the kinds, to who sent it in, never the data.
        const hidden = r.kind === "duplicate_document" ? null : hiddenNotice(bytes);
        return json(200, { ...r, ...(s?.error ? { error: s.error } : {}), ...(hidden ? { hidden } : {}) });
      } catch (x) {
        if (release) await release().catch(() => undefined);
        if (intake) await intake().catch(() => undefined);
        // What the inbox refuses (not a PDF, a photo or an e-mail; too large; stopped by the malware scan) is said as such; anything else is an internal error.
        throw inboxRefusal(x) ?? x;
      }
    }) },
    { method: "GET", path: "/v1/engine/slo", summary: "The company's own service levels for its money (X-PLAN-103; docs/ops/slo.md, SLIs 4 to 6), measured from its engine's ledger over the window (?days=1 to 366, default 30): approval correctness (every payment executed ran on terms whose hash the approval signed: executed, correct, misses by proposal id), reconciliation (runs, clean, with differences, the longest gap in hours) and pay once (bills paid, any paid twice), and whether each objective was met. Each objective is all of them: one miss is a breach. Reads only; this company's own.", need: "read", run: on(async (c, e) => {
      return json(200, await e.moneySlo(whole(c, "days", 1, 366, 30)));
    }) },
    { method: "GET", path: "/v1/engine/exceptions", summary: "The exceptions queue: every invoice the engine holds (blocked, needs review, needs a new supplier), due date first, with its reason codes (the checks' finding codes), whether one concerns the bank details, the work people did on it (notes, call-backs asked for and recorded, who and when) and the last call-back recorded on a number on file; { items }. Reads only.", need: "read", run: on(async (c, e) => json(200, { items: await exceptions(c.db!, await e.invoices()) })) },
    { method: "GET", path: "/v1/engine/reconciliation", summary: "The differences between the books and the bank that nobody closed yet: { items: [{ id, area, ref, ledger, outside, first_seen, severity, due_at, late, owner, mine, alone_from, alone_ready, difference_sha256 }] }, the first day due first. alone_from: only on one you took where nobody else can sign: from when you may close it alone, and alone_ready once that is now. Reads only.", need: "read", run: on(async (c, e) => {
      const items = await e.reconExceptions(), me = c.caller!.user, alone = !!me && items.some((x) => x.owner_user === me) && await onlySigner(c, me);
      return json(200, { items: items.map(({ owner_user, ...x }) => ({ ...x, mine: !!owner_user && owner_user === me, ...(alone && owner_user === me ? {} : { alone_from: null, alone_ready: false }) })).sort((a, b) => (a.due_at < b.due_at ? -1 : 1)) });
    }) },
    ...([["take", Nothing, "Take one: you find out what happened"], ["sign-off", SignOff, "Close one another person took: { note } says what it was and what was done. Where nobody else can sign (no other owner, CFO or AP clerk with a passkey, now or in the last day), who took it closes it alone after 24 hours, with their passkey over exactly this difference and note (challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action close_difference and its difference_sha256 in other), and the record says one person closed it"]] as const).map(([what, schema, summary]) => ({ method: "POST" as const, path: `/v1/engine/reconciliation/{id}/${what}`, summary: `${summary}. A signed-in owner, CFO or AP clerk only, never a key; with two people who can sign, one person cannot do both (409). It changes no money and no booking.`, need: "read" as const, run: on(async (c: C, e: EngineApi) => {
      const who = c.caller!, user = workPerson(who);
      if (who.via || !(CLOSERS as readonly string[]).includes(who.role ?? "")) throw new AuthError(403, "an owner, the CFO or the AP clerk deals with a difference, signed in with their own passkey");
      const b = await kit.body(c, schema as z.ZodType<{ note?: string } & { challenge_id?: string; credential_id?: string; assertion?: z.infer<typeof HoldProof.assertion> }>, 16_000), id = c.params[0]!;
      let alone: { sha256: string } | null = null;
      if (what === "sign-off" && b.challenge_id && b.credential_id && b.assertion) {
        const x = await closableAlone(c, e, user, id);
        if (!x.ok) return err(409, x.reason);
        await proveHoldAction(c, user, { action: "close_difference", target: id, other: x.sha256, text: b.note! }, { challenge_id: b.challenge_id, credential_id: b.credential_id, assertion: b.assertion });
        alone = { sha256: x.sha256 };
      }
      const out = await e.reconException({ do: what === "take" ? "take" : "sign_off", id, user, person: await displayName(c, user), ...(b.note ? { note: b.note } : {}), ...(alone ? { alone } : {}) });
      return out.ok ? json(200, { ok: true }) : err(409, out.reason);
    }) })),
    { method: "POST", path: "/v1/engine/invoices/{id}/notes", summary: "Add a note to a held invoice (a session only; the ap scope: an owner or the AP clerk): { text } of 1 to 500 characters. Answers { work }. A note changes nothing else: the invoice stays held.", need: "ap", run: on(async (c, e) => {
      const inv = await held(c, e);
      if (inv instanceof Response) return inv;
      const b = await kit.body(c, Note, 2_000);
      return json(201, { work: await recordWork(c.db!, c.caller!, inv.id, "note", b.text.trim(), c.now) });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/callback-request", summary: "Ask for the supplier to be called back on a number already on file (a session only; the ap scope): { note? } of at most 500 characters, never a number. Answers { work }. It records the request and nothing else.", need: "ap", run: on(async (c, e) => {
      const inv = await held(c, e);
      if (inv instanceof Response) return inv;
      const b = await kit.body(c, CallbackRequest, 2_000);
      return json(201, { work: await recordWork(c.db!, c.caller!, inv.id, "callback_requested", b.note?.trim() || null, c.now) });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/callback-confirmed", summary: "Record that the supplier confirmed its bank details on a call-back to a number already on file (a session only; the ap scope): { on_file: true } and nothing else; the number itself is never sent nor stored. 409 no_number_on_file when the supplier has no phone number that was on file before the invoice came. Answers { work, approves: false }: it records the call-back only, who and when. It approves nothing, releases nothing and changes no payee; the invoice is still paid only on the CFO's passkey.", need: "ap", run: on(async (c, e) => {
      const inv = await held(c, e);
      if (inv instanceof Response) return inv;
      await kit.body(c, CallbackConfirmed, 200);
      // "On file" is checked, not taken on the person's word (24 Dec 2026): the contact's id is kept with the record.
      const contact = await e.phoneOnFile(inv.id);
      if (!contact) return json(409, { error: "no phone number of this supplier was on file before this invoice came, so this call cannot be recorded as made to one. A number from the invoice or its e-mail may be the fraudster's. An owner puts the supplier's number on file under Suppliers; write what you did in a note", code: "no_number_on_file" });
      return json(201, { work: await recordWork(c.db!, c.caller!, inv.id, "callback_confirmed", contact, c.now), approves: false, note: CALLBACK_NOTE });
    }) },
    // P13-011 (25 Dec 2026, src/ap/purchaseOrders.ts): the three-way match. An invoice that names an open purchase order of
    // its supplier may ask what was received against it, less what other invoices asked; more waits for a person.
    { method: "GET", path: "/v1/engine/purchase-orders", summary: "The company's purchase orders: { orders: [{ po_no, vendor, currency, ordered, received, invoiced, status (OPEN or CLOSED), invoices, by, at }], total }, open ones first, the newest 500.", need: "read", run: on(async (_c, e) => json(200, await e.purchaseOrders())) },
    ...([
      ["", PoNew, "add", "Record a purchase order: { po_no, vendor, currency, amount }. From then on an invoice of that supplier must name one of its open orders."],
      ["/receipt", PoReceipt, "receive", "Record what arrived against an open order: { po_no, amount, seen? }, never more than was ordered. seen: what was noted as received when you looked; another sum by now is refused, so the same goods are not noted twice."],
      ["/close", PoClose, "close", "Close an order: { po_no }."],
      ["/link", PoLink, "link", "Say which order an invoice is for that names none, or several (docs/casework.md): { invoice_id, po_no }, an open order of that very supplier, in the invoice's currency. The invoice may then ask what came in on it, and no more: refused when it asks more than is left of the order, names an order itself, or its words cannot be read."],
      ["/unlink", PoUnlink, "unlink", "Take back which order a person said an invoice is for: { invoice_id }, while nothing of it is filed for payment. It then waits again."],
      ["/import", PoList, "import", "Bring orders as a CSV: { csv } (at most 200 KB; columns po_no, vendor, currency, amount and received), whole or not at all."],
    ] as const).map(([path, schema, what, summary]) => ({ method: "POST" as const, path: `/v1/engine/purchase-orders${path}`, summary: `${summary} A session only (an owner or the AP clerk). Pays and approves nothing; the supplier's open bills are checked again. Answers { checked_again: [{ id, status }] }; 409 with the reason.`, need: "ap" as const, run: on(async (c, e) => {
      const user = workPerson(c.caller!), b = await kit.body(c, schema as z.ZodType<Record<string, string>>, 210_000);
      const out = await e.recordOrder({ ...b, do: what, person: await displayName(c, user) } as OrderRecord);
      if (!out.ok) return err(409, out.reason);
      return json(200, { checked_again: out.checked_again, ...(what === "import" ? { added: out.added, received: out.received } : {}) });
    }) })),
    // 22 Dec 2026 (src/ap/correct.ts): a person corrects what was read, or types what could not be read. It pays, approves
    // and releases nothing: every check runs again and the invoice is held for a person.
    { method: "POST", path: "/v1/engine/invoices/{id}/correction", summary: "Correct what was read from an invoice, or type what could not be read (a session only; the ap scope: an owner or the AP clerk; never a key, an agent or a model): any of { vendor, invoice_no, issue_date, due_date (YYYY-MM-DD), currency, subtotal, tax, total, iban, bic, reference, credit_note: true, credits_invoice_no }, each as text; what is left out stays as it was read. What was read is kept beside it with who and when, every check runs again, and the invoice is held until an owner carries on over exactly those fields with their passkey (/hold-cleared); its payment then always takes the CFO's own signature. Another account counts as a changed account. Answers { invoice }. 409 when it waits for a signature, was paid, rejected or sent for payment, or when a value is not one.", need: "ap", run: on(async (c, e) => {
      const user = workPerson(c.caller!), b = await kit.body(c, CorrectionSchema, 4_000);
      const out = await e.correctInvoice({ person: await displayName(c, user), user, invoice_id: c.params[0]!, fields: b });
      return out.ok ? json(200, { invoice: out.invoice }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/read-again", summary: "Read a document again that Purser could not read, where a model may read it (a session only; the ap scope). Answers { read, invoice }: read is false when it still could not be read, and then nothing changed. 409 when it was read or typed already, or when no model is available.", need: "ap", run: on(async (c, e) => {
      const user = workPerson(c.caller!);
      await kit.body(c, Nothing, 200);
      // The document goes to a model again: the company's own only once its agreement is recorded (../pilotAgreement.ts); practice goes on.
      const closed = c.env.sql ? await ownInvoicesRefusal(c.env.sql, c.caller!.tenantId, c.now) : null;
      const out = await e.readInvoiceAgain({ person: await displayName(c, user), user, invoice_id: c.params[0]!, own_closed: closed !== null });
      if (closed && !out.ok && out.own_closed) throw closed;
      return out.ok ? json(200, { read: out.read, invoice: out.invoice }) : err(409, out.reason);
    }) },
    // 25 Dec 2026: the files the malware scan refused, kept apart and encrypted (src/ap/fileQuarantine.ts). Their bytes are never answered.
    { method: "GET", path: "/v1/engine/stopped-files", summary: "The files the malware scan refused, newest first (the ap scope: an owner or the AP clerk), kept apart and never read: { items: [{ id, filename, from, reason (inside, locked, active, unchecked, virus, hidden or away), bytes, received_at, status (HELD, DELETED, RELEASED, KEPT, EXPIRED), deleted_on, may_let_in, decided_by, decided_at, note, invoice_id }] }. A file's bytes are never answered.", need: "ap", run: on(async (_c, e) => json(200, { items: await e.stoppedFiles() })) },
    { method: "POST", path: "/v1/engine/stopped-files/{id}/let-in", summary: "Let one refused file in (a signed-in owner with a fresh passkey assertion: x-purser-step-up; never a key, an agent or a model): { note } of 10 to 300 characters, why. Only a file that could not be checked in full (may_let_in); never a virus, one that does things by itself or one that is two files at once. It is read and checked as any upload, and its invoice is always held for a person. Answers { invoice }; 409 with the reason when it is not let in.", need: "admin", run: on(async (c, e) => {
      const user = holdOwner(c, "lets a stopped file in"), b = await kit.body(c, LetIn, 2_000);
      const file = (await e.stoppedFiles()).find((f) => f.id === c.params[0]);
      if (!file) return err(404, "no such file");
      const person = await displayName(c, user);
      // Counted as an upload is: the pilot's monthly quota and the storage, given back when nothing new was filed.
      const intake = c.env.sql ? await reserveIntake(c.env.sql, c.caller!.tenantId, "upload", c.now) : null;
      const release = c.env.sql ? await reserveStorage(c.env.sql, c.caller!.tenantId, file.bytes, 1, new Date(), c.env.storageQuota).catch(async (x: unknown) => { if (intake) await intake().catch(() => undefined); throw x; }) : null;
      const back = async (): Promise<void> => { if (release) await release().catch(() => undefined); if (intake) await intake().catch(() => undefined); };
      try {
        const out = await e.letFileIn({ person, id: file.id, note: b.note });
        if (!out.ok || !out.new) await back();
        return out.ok ? json(200, { invoice: out.invoice }) : err(409, out.reason);
      } catch (x) { await back(); throw x; }
    }) },
    { method: "POST", path: "/v1/engine/stopped-files/{id}/delete", summary: "Delete a refused file now (a session only; the ap scope), instead of when its time ends: {}. Its row stays: what was refused, when, and who deleted it. 409 when it was decided already.", need: "ap", run: on(async (c, e) => {
      const user = workPerson(c.caller!);
      await kit.body(c, Nothing, 200);
      const out = await e.deleteStoppedFile({ person: await displayName(c, user), id: c.params[0]! });
      return out.ok ? json(200, { deleted: true }) : err(/^no quarantined file/.test(out.reason) ? 404 : 409, out.reason);
    }) },
    // Paying from the company's own bank (src/payouts/ownBank.ts, docs/integrations/bank-file.md): the account its files
    // are paid from. The number goes in once and never comes back out here: a reader sees the last four digits.
    { method: "GET", path: "/v1/engine/own-account", summary: "The company's own bank account that a bank file is paid from: { account: { set, name, iban_last4, bic, set_at, waiting } }, where waiting counts the files made whose bank statement has not come in yet. The last four digits only, never the full number.", need: "read", run: on(async (_c, e) => json(200, { account: await e.ownAccount() })) },
    { method: "POST", path: "/v1/engine/own-account", summary: "Set the company's own bank account that a bank file is paid from (a signed-in owner, with their passkey over exactly these three values: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action own_account, target own-account and text the name, the IBAN and the BIC on a line each; never a key, an agent or a model): { name, iban, bic }. A published test IBAN only: a real account number is refused and not saved. Answers { account } with the last four digits; an audit row and a notice to every owner say who set it. A payment already proposed keeps the account it was signed with.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "sets the company's own bank account");
      const b = await kit.body(c, OwnAccount, 16_000), account = { name: b.name, iban: b.iban, bic: b.bic };
      await proveHoldAction(c, person, { action: "own_account", target: OWN_ACCOUNT_TARGET, other: null, text: ownAccountText(account) }, b);
      const out = await e.setOwnAccount({ ...account, by: person });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "own_account.set", { person, name: out.account.name, account_ending: out.account.iban_last4 });
      return json(200, { account: out.account });
    }) },
    // The out-of-band call-back of a new or changed payee account (X-PLAN-062, docs/security/fraud-defense.md): with
    // payee.callback_verify on (a real company's default), every payment to such an account is refused by the execution
    // guard until a person recorded a CONFIRMED call-back with their passkey. These routes are the company's own
    // engine's (the caller's tenant, never one from the request); the engine's library decides every check.
    { method: "POST", path: "/v1/engine/supplier-contacts", summary: "Add a contact to a supplier's master data (a signed-in owner with their passkey, after a fresh passkey assertion: x-purser-step-up; never a key, an agent or a model): { vendor, kind (phone or email), value, source (master_data, contract, onboarding_call or prior_correspondence; never the invoice or an e-mail), source_ref?, bill? }. With bill (an invoice held for its account, AP-…) the number is for a call about that bill, and one that may not be used for it is refused (409 not_usable) with nothing stored. A call-back uses only a contact added before the change it verifies, never one the change's own document carries, and only a phone number confirms: an e-mail address may bring a no. Answers 201 { contact }; every owner is told. 409 with the reason when it is refused (a value that is not a phone number or an address).", need: "admin", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in owner adds a supplier contact, from the company's own records; a key, an agent or a model cannot");
      if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to add a supplier contact");
      if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
      const b = await kit.body(c, ContactAdd, 2_000);
      const out = await e.callbackContactAdd({ by: who.user, vendor: b.vendor, kind: b.kind, value: b.value, source: b.source, source_ref: b.source_ref ?? null, ...(b.bill ? { bill: b.bill } : {}) });
      if (!out.ok) return out.code === "not_found" ? err(404, out.reason) : json(409, { error: out.reason, code: out.code ?? "conflict" });
      // The value is not in the notice: which supplier, which kind, from where, and the contact's id.
      await kit.tellOwners?.(c, "supplier_contact.added", { person: who.user, vendor: out.contact.vendor.slice(0, 120), kind: out.contact.kind, source: out.contact.source, contact: out.contact.contact_id });
      return json(201, { contact: out.contact });
    }) },
    // Round 7: ending a possible invoice clone's hold, and asking the payee's bank again. A signed-in owner only, with
    // their passkey over that one action's bound, one-time confirmation (../holdActions.ts; no five-minute step-up),
    // never a key, an agent or a model; the caller's own company's engine; refused while the platform freeze stands (the
    // router). Every owner is told.
    { method: "POST", path: "/v1/engine/hold-actions/challenge", summary: "Start the passkey confirmation of one action that ends a hold, sets the company's own account, clears a bank statement line, carries on with a held invoice or lets a bill be paid that its supplier collects (a signed-in owner; never a key): { action (reject, release_copy, ask_bank, own_account, clear_check, clear_hold, release_debit, set_aside, throw_file or close_difference), target (the invoice, AP-…, the payee's id, own-account, or the payment, P-…), other (release_copy: the other invoice; clear_check: what the bank said, paid or not_paid; release_debit: the notice shown, N-…; set_aside: the correction shown, cor_…:AP-… or cor_…:none; close_difference: its difference_sha256), text (the reason, the note, the IBAN, or the account's name, IBAN and BIC on a line each) }. Answers 200 { challenge_id, statement_sha256, nonce, says (en, nl: what the act does, to show before the prompt), frees (a rejection: the invoices it sets free), corrects (a rejection of a supplier's own correction: the old invoice that can then be paid again; what is signed is every id of frees, then corrects:<that id>), lines (clear_check: each statement line it is about: key, flag, amount, currency, on; what is signed is the answer and every key), reasons and content_sha256 (clear_hold: what holds the invoice, and the hash of the invoice as it is) }; 409 with the reason when the act would be refused (an account of your own that is no test account, a hold nobody can wave through), before any passkey is asked. The challenge is valid five minutes, used once: the page has the person's passkey sign SHA-256(\"purser/hold-action/v1\" || 0x01 || statement_sha256 || nonce) and sends it with the action. Nothing else changes.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "confirms an action that ends a hold");
      if (!c.env.sql) return err(404, "this cloud cannot issue a passkey confirmation");
      const b = await kit.body(c, HoldChallengeBody, 2_000);
      // A rejection is bound to the invoices it sets free, as the engine holds them now (sixth review, item 2): never a
      // list the page sends. They are answered, so the page can say which.
      if (b.action === "reject" && b.other !== undefined) return err(400, "a rejection takes no other invoice: the invoices it sets free are bound to it");
      if (b.action === "release_copy" && b.other === undefined) return err(400, "a release names the other invoice");
      if (b.action === "release_debit" && b.other === undefined) return err(400, "say in other which notice was shown, N-…");
      if (b.action === "set_aside" && b.other === undefined) return err(400, "say in other which correction was shown, cor_…");
      if ((b.action === "own_account" || b.action === "clear_hold") && b.other !== undefined) return err(400, "this confirmation names nothing else");
      const answer = b.action === "clear_check" ? BANK_ANSWERS.find((x) => x === b.other) : undefined;
      if (b.action === "clear_check" && !answer) return err(400, "say in other what the bank said: paid or not_paid");
      // The file a person throws away is the one the engine holds now, never one the page names.
      const thrown = b.action === "throw_file" ? await e.fileToThrow(b.target) : null;
      if (thrown && !thrown.ok) return err(409, thrown.reason);
      if (thrown?.ok && b.other !== thrown.xml_sha256) return err(400, "say in other the file's xml_sha256, as own_bank.throw_sha256 shows it");
      // A difference with the bank its only signer closes alone: as the engine holds it now, and as the page showed it.
      const differs = b.action === "close_difference" ? await closableAlone(c, e, person, b.target) : null;
      if (differs && !differs.ok) return err(409, differs.reason);
      if (differs?.ok && b.other !== differs.sha256) return err(409, "this difference changed since you looked: look at it again");
      const own = b.action === "own_account" ? b.text.split("\n") : null;
      if (own && (b.target !== OWN_ACCOUNT_TARGET || own.length !== 3 || own.some((x) => !x.trim()))) return err(400, "the account is its name, its IBAN and its BIC, a line each");
      // An account that would be refused is refused here, before anyone is asked for their passkey; setting it asks again.
      const wrong = own ? ownAccountProblem({ name: own[0]!, iban: own[1]!, bic: own[2]! }) : null;
      if (wrong) return err(409, wrong);
      // The lines a person clears are the ones the engine holds now, never a list the page sends.
      const flagged = answer ? await e.ownBankFlags(b.target, answer) : null, lines = flagged?.lines ?? null;
      if (lines && !lines.length && !flagged!.gives_back) return err(409, "no line of a bank statement asks for a check on this payment");
      const frees = b.action === "reject" ? await e.rejectionFrees(b.target) : null;
      // Its supplier's own correction (../a2aCorrections.ts): rejecting it lets the old invoice be paid again, so that one is bound too.
      const old = b.action === "reject" && c.db ? (await correctionBy(c.db, e, b.target))?.old_invoice_id ?? null : null;
      // The reasons a person carries on over are the ones the engine holds now, with the invoice as it is now.
      let hold: NonNullable<InvoiceView["hold"]> | null = null;
      if (b.action === "clear_hold") try { hold = await heldNow(c, e, b.target); } catch (x) { return refusedHold(x); }
      if (b.action === "release_debit") try { await debitNow(e, b.target, b.other!); } catch (x) { return refusedHold(x); }
      let aside: (SetAside & { ok: true }) | null = null;
      if (b.action === "set_aside") try { aside = await asideNow(c, e, b.target, b.other!); } catch (x) { return refusedHold(x); }
      const also = hold && c.db ? await sentSince(c.db, e, (await e.invoice(b.target))!) : null;
      const ownBill = (b.action === "clear_hold" || b.action === "release_debit") && (await e.invoice(b.target))?.own_checked !== undefined;
      // What the act does, in the engine's own words, made from what is bound here: the page shows it before the prompt.
      const says = old ? setAsideWords(b.target, old, frees!) : aside ? setAsideOnlyWords(b.target, aside.now) : frees ? rejectionWords(b.target, frees) : b.action === "release_copy" ? releaseWords(b.target, b.other!) : b.action === "release_debit" ? releaseDebitWords(b.target, ownBill)
        : own ? ownAccountWords(own[0]!.trim(), boundText("ask_bank", own[1]!).slice(-4), boundText("ask_bank", own[2]!))
        : differs?.ok ? closeDifferenceWords(differs.ref)
        : thrown?.ok ? throwFileWords(b.target, thrown.downloads)
        : flagged?.gives_back ? giveBackWords(b.target, flagged.maybe)
        : lines ? clearCheckWords(b.target, answer!, lines, flagged!.reopens)
        : hold ? (({ en, nl }) => (also ? { en: `${also.en} ${en}`, nl: `${also.nl} ${nl}` } : { en, nl }))(clearHoldWords(b.target, hold.reasons.length, ownBill))
        : askBankWords((await e.payees()).items.find((p) => p.beneficiary_id === b.target)?.name ?? null, boundText("ask_bank", b.text).slice(-4));
      const r = await startHoldAction(c.env.sql, { tenantId: c.caller!.tenantId, user: person, statement: { action: b.action, company: c.caller!.tenantId, target: b.target, other: hold ? hold.hold_sha256 : frees ? boundFrees(frees, old) : lines ? clearCheckOther(answer!, lines.map((l) => l.key)) : thrown?.ok ? throwFileOther(thrown.xml_sha256, thrown.downloads) : b.other ?? null, text: b.text }, now: c.now });
      return r.ok ? json(200, { challenge_id: r.challenge_id, statement_sha256: r.statement_sha256, nonce: r.nonce, says, ...(frees ? { frees } : {}), ...(old ? { corrects: old } : {}), ...(lines ? { lines } : {}), ...(hold ? { reasons: hold.reasons, content_sha256: hold.content_sha256 } : {}) }) : err(r.status, r.reason);
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/rejection", summary: "Reject an invoice (a signed-in owner, with their passkey over this exact action's one-time confirmation: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge; never a key, an agent or a model): { reason }. When another supplier's invoice is held as a possible copy of this one (the same number and total), the rejection ends that hold; a payment the CFO signed before is closed and signed again. Answers 200 { invoice }; every owner is told. 409 with the reason when it is refused (an invoice waiting for the CFO, paid, or not this company's).", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "rejects an invoice");
      const b = await kit.body(c, InvoiceRejection, 16_000);
      const frees = await e.rejectionFrees(c.params[0]!);
      const corrects = c.db ? await correctionBy(c.db, e, c.params[0]!) : null;
      await proveHoldAction(c, person, { action: "reject", target: c.params[0]!, other: boundFrees(frees, corrects?.old_invoice_id ?? null), text: b.reason }, b);
      const out = await e.rejectInvoice({ person, invoice_id: c.params[0]!, reason: b.reason, frees });
      if (!out.ok) return err(409, out.reason);
      // The correction is set aside only now, by this owner's passkey over both invoices.
      if (corrects) await endCorrection(c.db!, corrects.id, person, c.now);
      await kit.tellOwners?.(c, "invoice.rejected", { person, invoice: out.invoice.id });
      return json(200, { invoice: out.invoice });
    }) },
    // The two ways out of a held invoice (22 Dec 2026; docs/security/fraud-defense.md "8. The two ways out of a hold").
    { method: "POST", path: "/v1/engine/invoices/{id}/do-not-pay", summary: "Do not pay a held invoice: final, with a reason (a signed-in person who may handle invoices; never a key; no passkey, since it can only stop money): { reason }. Kept in the audit log, and every owner is told. Said of a credit note, it takes the note out of the books where it was accepted, and a bill the note named stays held until an owner clears that with their passkey (/hold-cleared). 409 frees_others when it would set another supplier's invoice free (then an owner rejects it with their passkey: /rejection), 409 not_held for an invoice that is not held.", need: "ap", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person says an invoice is not paid; a key, an agent or a model cannot");
      if (!(await e.invoice(c.params[0]!))) return err(404, "no invoice");
      const b = await kit.body(c, DoNotPay, 2_000);
      const corrects = c.db ? await correctionBy(c.db, e, c.params[0]!) : null;
      if (corrects) return json(409, { error: `${c.params[0]!} is its supplier's correction of ${corrects.old_invoice_id}: saying no to this one lets that one be paid again, so an owner decides it with their passkey`, code: "frees_others" });
      const out = await e.doNotPay({ person: who.user, invoice_id: c.params[0]!, reason: b.reason });
      if (!out.ok) return json(out.code === "not_found" ? 404 : 409, { error: out.reason, code: out.code });
      await kit.tellOwners?.(c, "invoice.not_paid", { person: who.user, invoice: out.invoice.id });
      return json(200, { invoice: out.invoice });
    }) },
    // 24 Dec 2026: "I paid this at my own bank", and opening that bill again (./outsideRoutes.ts).
    ...outsideRoutes(kit, on),
    { method: "POST", path: "/v1/engine/invoices/{id}/hold-cleared", summary: "I checked it, carry on: end the hold on one invoice (a signed-in owner, with their passkey over this invoice, its content and exactly the reasons shown: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action clear_hold; never a key, an agent or a model): { note }. It only ends the hold: the payment still takes its own signature and is never paid alone. Refused (409) for a changed bank account (callback), another supplier's copy (compare), a number seen before or a document that cannot be paid (reject), an amount over the cap (over_cap) and while payments are stopped (stopped); one new reason or a changed invoice makes it void.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "says they checked a held invoice"), id = c.params[0]!;
      if (!(await e.invoice(id))) return err(404, "no invoice");
      const b = await kit.body(c, HoldCleared, 16_000);
      try {
        const h = await heldNow(c, e, id);
        await proveHoldAction(c, person, { action: "clear_hold", target: id, other: h.hold_sha256, text: b.note }, b);
        const out = await e.clearInvoiceHold({ person, invoice_id: id, note: b.note, hold_sha256: h.hold_sha256 });
        if (!out.ok) return json(409, { error: out.reason, code: out.code });
        await kit.tellOwners?.(c, "invoice.hold_cleared", { person, invoice: out.invoice.id });
        return json(200, { invoice: out.invoice });
      } catch (x) { return refusedHold(x); }
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/correction-set-aside", summary: "Set a supplier's own correction of this invoice aside where no invoice of it is left to reject: it never came in, or it is rejected already (a signed-in owner, with their passkey over exactly this correction: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action set_aside; never a key, an agent or a model): { other (the correction shown: cor_…:AP-… or cor_…:none), note }. The invoice can then be paid as it was; the payment still takes its own signature. Answers 200 { invoice }; every owner is told. 409 decide_new when the correction's invoice can still be rejected (then /rejection of that one), not_open, not_read, changed.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "sets a supplier's correction aside"), id = c.params[0]!;
      if (!(await e.invoice(id))) return err(404, "no invoice");
      const b = await kit.body(c, SetAsideBody, 16_000);
      try {
        const a = await asideNow(c, e, id, b.other);
        await proveHoldAction(c, person, { action: "set_aside", target: id, other: a.other, text: b.note }, b);
        if (!(await endCorrection(c.db!, a.row.id, person, c.now))) return json(409, { error: `no correction of ${id} is open any more`, code: "not_open" });
        await kit.tellOwners?.(c, "invoice.correction_set_aside", { person, invoice: id });
        return json(200, { invoice: await e.invoice(id) });
      } catch (x) { return refusedHold(x); }
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/release-debit", summary: "Pay a bill yourself that its supplier says it collects by direct debit (a signed-in owner, with their passkey over this one release: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action release_debit; never a key, an agent or a model): { other (the notice shown, debit_hold.notice of the invoice, N-…), note (why, 10 to 300 characters) }. For an invoice held for that, for one that waits for its signature when the mail came later, and for a copy that is blocked or marked as not to be paid while its notice holds another payment of the bill (debit_hold.of on that other invoice names the copy). It ends that hold and no other: every signature given before for the bill is asked again, and the payment is signed as always, never paid alone. A mail that says it again after this holds it again. Answers 200 { invoice }; every owner is told. 409 with a code: not_held, changed (another notice came), stopped (payments are stopped), refused.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "releases a bill its supplier collects"), id = c.params[0]!;
      if (!(await e.invoice(id))) return err(404, "no invoice");
      const b = await kit.body(c, DebitRelease, 16_000);
      try {
        await debitNow(e, id, b.other);
        await proveHoldAction(c, person, { action: "release_debit", target: id, other: b.other, text: b.note }, b);
        const out = await e.releaseDebit({ person, invoice_id: id, note: b.note, notice: b.other });
        if (!out.ok) return json(409, { error: out.reason, code: out.code });
        await kit.tellOwners?.(c, "invoice.debit_released", { person, invoice: out.invoice.id });
        return json(200, { invoice: out.invoice });
      } catch (x) { return refusedHold(x); }
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/release-copy", summary: "Release two suppliers' invoices with the same number and total as both genuine, after checking both suppliers on contacts already on file (a signed-in owner, with their passkey over this exact action's one-time confirmation: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge; never a key, an agent or a model): { other (the other invoice, AP-…), note (how both were checked) }. Recorded both ways; a payment the CFO signed before the match was known is closed and signed again. Answers 200 { invoice }; every owner is told. 409 with the reason when the two are not held as copies of each other.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "releases two invoices held as possible copies");
      const b = await kit.body(c, CopyRelease, 16_000);
      await proveHoldAction(c, person, { action: "release_copy", target: c.params[0]!, other: b.other, text: b.note }, b);
      const out = await e.releaseCopyMatch({ person, invoice_id: c.params[0]!, other_id: b.other, note: b.note });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "invoice.copy_released", { person, invoice: out.invoice.id, other: b.other });
      return json(200, { invoice: out.invoice });
    }) },
    { method: "GET", path: "/v1/engine/payees", summary: "The payees on file and what each payee's bank last said about its account (Verification of Payee): { on (payee.vop), items: [{ beneficiary_id, name, iban_last4, bank (check_id, result, matched_name, checked_at) or null, no_match (its latest conclusive answer), not_asked (a later question that did not reach the bank) or null }] }. The account's last four only. Reads only; this company's own.", need: "read", run: on(async (_c, e) => json(200, await e.payees())) },
    { method: "POST", path: "/v1/engine/payees/{id}/ask-bank", summary: "After a Verification of Payee \"no match\", ask the payee's bank again about the account on file of one payee (a signed-in owner, with their passkey over this exact action's one-time confirmation: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge; never a key, an agent or a model): { iban (the payee's account on file; another is refused, nothing asked) }. Answers 200 { check_id, result (match, close_match, no_match, not_possible), matched_name }: only a match lets a payment to the account run again. 409 with the reason when it is refused (no provider set up, another account).", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "asks the payee's bank again");
      const b = await kit.body(c, BankAgain, 16_000);
      await proveHoldAction(c, person, { action: "ask_bank", target: c.params[0]!, other: null, text: b.iban }, b);
      const out = await e.askPayeeBank({ person, beneficiary_id: c.params[0]!, iban: b.iban });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "payee.bank_asked_again", { person, payee: c.params[0]!.slice(0, 80), result: out.result });
      return json(200, { check_id: out.check_id, result: out.result, matched_name: out.matched_name });
    }) },
    { method: "GET", path: "/v1/engine/supplier-contacts/{id}/export", summary: "A supplier's contact person's own data (GDPR Art. 15, a signed-in owner, CFO or AP clerk; never a key): every row on file with their number or address, at any supplier (a phone number and an address are separate rows; another country's number is another person), where each came from (source_ref), the call-backs naming them, the invoices whose read text carries them (found_in; with none, not_found says what that is worth), and what an erasure leaves (stays). Reads only.", need: "read", run: on(async (c, e) => {
      callbackPerson(c, false);
      const out = await e.callbackContactExport(c.params[0]!);
      return out ? json(200, { contact_person: { ...out, ...(out.found_in.length ? {} : { not_found: notFound("en") }) } }) : err(404, "no such contact");
    }) },
    { method: "POST", path: "/v1/engine/person-search", summary: "The invoices that name a person (GDPR Art. 15; a signed-in owner with their passkey, never a key): { q, after? }, where q is a name, an e-mail address or an IBAN, sent in the body so it is in no address or log. Answers the numbers of the company's own invoices that name them, a part at a time ({ looked } of { total }): send { q, after: next } until next is null, else not all of them were looked at. It looks in the text of each invoice (a scan's as Purser read it), its file name, and the sender and subject of the e-mail it came in; not in the rest of that e-mail, nor at words inside a picture (searched says so, and why they stay; ?lang=nl in Dutch). not_opened: those that could not be read whole (one with another file inside it, a PDF too; a page that is only a picture; hidden text), so nothing is known of them. A part that found nothing says so in not_found: \"Not found in the text Purser can read\", never that no invoice names the person, since a PDF can show a name its text does not hold; look yourself before you answer them. Written to the company's security events: that a search was made and how much it found, never what was asked. Erases nothing.", need: "read", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || who.role !== "owner" || who.via) throw new AuthError(403, "only a signed-in owner, with their passkey, searches the invoices for a person");
      const { q, after } = await kit.body(c, z.object({ q: z.string().trim().min(1).max(200), after: z.string().regex(/^[A-Za-z0-9-]{1,40}$/).optional() }).strict(), 2_000);
      const out = await e.personSearch(q, after);
      if (!out) return err(400, `write at least ${PERSON_SEARCH_MIN} letters of a name, a whole e-mail address or a whole IBAN`);
      await c.db!.apply([c.db!.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: c.now.toISOString(), kind: "person.searched", actor: who.user, detail_json: JSON.stringify({ found: out.found_in.length, not_opened: out.not_opened.length, looked: out.looked, of: out.total }) })]);
      const lang = c.url.searchParams.get("lang") === "nl" ? "nl" : "en";
      return json(200, { ...out, ...(out.found_in.length ? {} : { not_found: notFound(lang) }), searched: SEARCHED[lang], stays: INVOICES_STAY[lang] });
    }) },
    { method: "POST", path: "/v1/engine/supplier-contacts/{id}/erase", summary: "Erase a supplier's contact person (GDPR Art. 17; a signed-in owner with their passkey, after a fresh passkey assertion: x-purser-step-up; never a key): every row with their number or address, in place (value gone, row retired). 409 while a call-back names them: its outcome, signed with a passkey, covers that number's hash and is checked again before every payment to that account, so it is kept with the books. 409 under a legal hold, 503 when the hold cannot be read (nothing is erased). 409 too when the number is on file with two countries (which one?). The answer names the invoices that carry the number (found_in, bookkeeping, not erased; found_stopped when the look stopped at 200; with none, not_found says what that is worth), those whose encrypted text did not open (not_opened), and what stays. Every owner is told.", need: "admin", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || who.role !== "owner") throw new AuthError(403, "only a signed-in owner erases a supplier's contact person; a key, an agent or a model cannot");
      if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to erase a contact person");
      if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
      // Under a legal hold nothing of anyone is erased, a supplier's contact person included (as eraseUser); a hold that
      // cannot be read refuses as well. Asked before the engine is called, so nothing there changes.
      let hold: { reason: string } | null;
      try { hold = await kit.legalHold(c); } catch { return err(503, "the company's legal hold could not be read: nothing is erased until it can be"); }
      if (hold) return err(409, `the company's records are under a legal hold: no one's data is erased until the platform releases it. ${hold.reason.slice(0, 300)}`);
      const out = await e.callbackContactErase({ by: who.user, contact_id: c.params[0]! });
      if (!out.ok) return err(out.code === "not_found" ? 404 : 409, out.reason);
      await kit.tellOwners?.(c, "supplier_contact.erased", { person: who.user, contacts: out.erased.join(" ") });
      return json(200, { erased: out.erased, found_in: out.found_in, ...(out.found_in.length ? {} : { not_found: notFound("en") }), found_stopped: out.found_stopped, not_opened: out.not_opened, stays: out.stays, bill_calls: out.bill_calls ?? [] });
    }) },
    { method: "GET", path: "/v1/engine/callbacks", summary: "The call-backs (a signed-in owner, CFO or AP clerk; never a key): { on (payee.callback_verify), outcomes (the fixed codes), tasks (open: the supplier, the account's masked IBAN, the change, the contact to call from before the change), waiting (new or changed accounts with no call open or confirmed: the phone number to call, or how a person finds one; by_email when an e-mail confirmed it before, which no longer counts), done (the latest recorded), contacts (the master data) }. Reads only.", need: "read", run: on(async (c, e) => {
      callbackPerson(c, false);
      return json(200, await e.callbacks());
    }) },
    { method: "POST", path: "/v1/engine/callbacks/open", summary: "Open a call-back task for a new or changed account (a signed-in owner, CFO or AP clerk; never a key): { account (its id in waiting, C-…), contact_id? }. Its contact is one from the master data as it stood before the change, the one named, else the oldest phone number that qualifies; a contact added after the change, taken from the change's own document or printed in it or in its mail is refused with the reason. Answers 201 { task }; it changes nothing else. 404 for an unknown account; 409 with the reason when no task is opened.", need: "read", run: on(async (c, e) => {
      const user = callbackPerson(c, true);
      const b = await kit.body(c, CallbackOpen, 1_000);
      const out = await e.callbackOpen({ by: user, account: b.account, ...(b.contact_id ? { contact_id: b.contact_id } : {}) });
      return out.ok ? json(201, { task: out.task }) : err(out.code === "not_found" ? 404 : 409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/callbacks/accounts/{id}/phone", summary: "Put a phone number on file that a person found themselves, for a new or changed account whose supplier has none from before the change, or whose number a signed call for this account could not reach (a signed-in owner with their passkey, after a fresh passkey assertion: x-purser-step-up; never a key, an agent or a model): { value (the number), where (where it was found: an old contract, an earlier paid invoice, the company register; never this invoice or an e-mail), printed? (true: see below) }. The account's check starts again from there, so the call may be made on this number; it confirms nothing by itself. Of several numbers found, the last one is called; one a signed call could not reach is passed over. Answers 201 { contact (printed_on: the bill that prints the number too) }; every owner is told, with that bill and the numbers that could not be reached. 404 for an unknown account; 409 with the reason when a number from before the change is there to call, when the place named is the invoice or an e-mail, or when the supplier denied the account. A supplier's own number often stands on its bill too: then 409 with code printed_on_bill and printed_on, and it is taken only when the owner sends it again with printed: true, saying that they found it somewhere else. For a supplier already on file the yes is then recorded by someone else than this owner, where the company has someone else with an approval passkey (contact.other_person).", need: "admin", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in owner puts a number they found on file; a key, an agent or a model cannot");
      if (who.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to add a supplier contact");
      if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, who, c.now, { signIn: false }))) throw new StepUpRequired();
      const b = await kit.body(c, CallbackPhone, 2_000);
      const out = await e.callbackPhoneFound({ by: who.user, account: c.params[0]!, value: b.value, where: b.where, ...(b.printed ? { printed: true } : {}) });
      if (!out.ok && out.code === "printed_on_bill") return json(409, { error: out.reason, code: out.code, printed_on: out.printed_on, how: out.how });
      if (!out.ok) return err(out.code === "not_found" ? 404 : 409, out.reason);
      await kit.tellOwners?.(c, "supplier_contact.added", { person: who.user, vendor: out.contact.vendor.slice(0, 120), kind: out.contact.kind, source: "found by a person after the change", contact: out.contact.contact_id, ...(out.contact.printed_on ? { printed_on: out.contact.printed_on } : {}), ...(out.unreachable.length ? { not_reached: out.unreachable.join(" ").slice(0, 120) } : {}) });
      return json(201, { contact: out.contact });
    }) },
    { method: "GET", path: "/v1/engine/callbacks/{id}/statement", summary: "The statement to sign for one open task's outcome, now (a signed-in owner, CFO or AP clerk; never a key): ?outcome= one of the fixed codes (for an e-mail address any but CONFIRMED_ON_KNOWN_CONTACT: only a phone call confirms, 403). Answers { task, outcome, recorded_at, statement (canonical: the task, the supplier, the account's SHA-256, the contact's SHA-256, the code, the time), outcome_sha256, challenge (base64url SHA-256(\"purser/callback/v1\" || outcome_sha256)), rp_id, allow (the person's own approval keys) }; good for 15 minutes. 403 when the person holds no approval key past its cooling-off; 404 for no task; 409 when it is closed.", need: "read", run: on(async (c, e) => {
      const user = callbackPerson(c, true);
      const id = c.params[0]!;
      if (!CALLBACK_TASK_ID.test(id)) return err(404, "no call-back task with this id");
      const outcome = c.url.searchParams.get("outcome") ?? "";
      if (!(CALLBACK_OUTCOME_CODES as readonly string[]).includes(outcome)) throw new BadRequest(`outcome is one of ${CALLBACK_OUTCOME_CODES.join(", ")}`);
      const out = await e.callbackStatement({ person: user, task_id: id, outcome });
      if (!out.ok) return err(out.code === "not_found" ? 404 : out.code === "conflict" ? 409 : 403, out.reason);
      return json(200, { task: out.task, outcome: out.outcome, recorded_at: out.recorded_at, statement: out.statement, outcome_sha256: out.outcome_sha256, challenge: out.challenge, rp_id: out.rp_id, allow: out.allow });
    }) },
    { method: "POST", path: "/v1/engine/callbacks/{id}/outcome", summary: "Record a call-back's outcome with the person's own approval passkey (a signed-in owner, CFO or AP clerk with their passkey; never a key, an agent or a model): { outcome (a fixed code, no free text), recorded_at (the statement's), credential (the passkey's assertion over the statement's challenge) }. The engine verifies the assertion over the statement it recomputes, with a key of this person past its cooling-off, never twice. Answers { task, lifted, approves: false }: CONFIRMED_ON_KNOWN_CONTACT, on a phone number only, lets the account's payments run under every other rule (lifted); NO_ANSWER leaves the task open; any other code closes it, and a denial holds the account whatever the policy says. Every owner is told. 403 refused with the reason; 404 for no task; 409 when it is closed.", need: "read", run: on(async (c, e) => {
      const user = callbackPerson(c, true);
      const id = c.params[0]!;
      if (!CALLBACK_TASK_ID.test(id)) return err(404, "no call-back task with this id");
      const b = await kit.body(c, CallbackOutcomeBody, 64_000);
      const out = await e.callbackRecord({ person: user, task_id: id, outcome: b.outcome, recorded_at: b.recorded_at, credential: b.credential });
      if (!out.ok) {
        if (out.code === "refused") await kit.tellOwners?.(c, "callback.refused", { person: user, task: id, outcome: b.outcome, reason: out.reason.slice(0, 200) });
        return out.code === "refused" ? json(403, { error: out.reason, code: "refused" }) : err(out.code === "not_found" ? 404 : 409, out.reason);
      }
      const key = (b.credential as { id?: unknown }).id;
      if (typeof key === "string") await kit.passkeyUsed?.(c, "callback", { keyId: key.slice(0, 200), person: user, ref: id });
      await kit.tellOwners?.(c, "callback.recorded", { person: user, task: id, outcome: b.outcome, vendor: out.task.vendor.slice(0, 120), account: out.task.account_last4 });
      return json(200, { task: out.task, lifted: out.lifted, approves: false });
    }) },
    // A note of a call about a bill that is held for its account (src/policy/billCall.ts): it stands apart from the
    // call-back above, pays nothing, ends no hold, and no payment check reads it.
    { method: "GET", path: "/v1/engine/bill-calls", summary: "The bills held because of their bank account, to call the supplier about (a signed-in owner, CFO or AP clerk; never a key): { outcomes (THEIRS, NOT_THEIRS, NO_ANSWER), bills: [{ invoice_id, invoice_no, vendor, account_last4, received_at, contacts (the numbers on file that may be called: from before the bill came, or put on file since with where else it was found and printed on no bill with this account), notes (for this very account, each with who, when and whether its signature stands), denied (the first time somebody said this account is not theirs) }] }. Reads only.", need: "read", run: on(async (c, e) => {
      callbackPerson(c, false);
      return json(200, await e.billCalls());
    }) },
    { method: "GET", path: "/v1/engine/bill-calls/{id}", summary: "One bill, as GET /v1/engine/bill-calls lists it (a signed-in owner, CFO or AP clerk; never a key): { bill }, null when it is not held for its bank account. 404 for no such invoice. Reads only.", need: "read", run: on(async (c, e) => {
      callbackPerson(c, false);
      const out = await e.billCall(c.params[0]!);
      return out ? json(200, { bill: out.bill }) : err(404, "no invoice with this id");
    }) },
    { method: "GET", path: "/v1/engine/bill-calls/{id}/withdrawal", summary: "What to sign to withdraw a \"this is not our account\" that was noted by mistake (a signed-in owner, and another one than who noted it; never a key): ?note= (BC-…, denied.note_id of a bill that asks for that account). Answers { note_id, recorded_at, statement, statement_sha256, challenge (SHA-256(\"purser/bill-call-withdraw/v1\" || statement_sha256)), rp_id, allow }. 403 with the reason when this person may not.", need: "read", run: on(async (c, e) => {
      const user = withdrawingOwner(c), note = c.url.searchParams.get("note") ?? "";
      if (!/^BC-\d{4,9}$/.test(note)) throw new BadRequest("note is the id of a note, BC-…");
      const out = await e.billCallWithdrawStatement({ person: user, invoice_id: c.params[0]!, note_id: note });
      if (!out.ok) return err(out.code === "not_found" ? 404 : 403, out.reason);
      return json(200, { note_id: out.note_id, recorded_at: out.recorded_at, statement: out.statement, statement_sha256: out.statement_sha256, challenge: out.challenge, rp_id: out.rp_id, allow: out.allow });
    }) },
    { method: "POST", path: "/v1/engine/bill-calls/{id}/withdraw", summary: "Withdraw a \"this is not our account\" that was noted by mistake, with the owner's own approval passkey (a signed-in owner, and another one than who noted it; never a key, an agent or a model): { note_id, recorded_at (the statement's), credential (the assertion over its challenge) }. The note is kept and shown with the withdrawal; it warns again when the withdrawal's key is revoked. Nothing becomes payable, no hold ends, and a denial recorded on a call-back stays. Answers 200 { denied (what the bill now says), approves: false }; every owner is told, also of a refusal (403).", need: "read", run: on(async (c, e) => {
      const user = withdrawingOwner(c), b = await kit.body(c, BillCallWithdraw, 64_000);
      const out = await e.billCallWithdraw({ person: user, invoice_id: c.params[0]!, note_id: b.note_id, recorded_at: b.recorded_at, credential: b.credential });
      if (!out.ok) {
        if (out.code === "refused") await kit.tellOwners?.(c, "bill_call.refused", { person: user, invoice: c.params[0]!, note: b.note_id, reason: out.reason.slice(0, 200) });
        return out.code === "refused" ? json(403, { error: out.reason, code: "refused" }) : err(404, out.reason);
      }
      await kit.tellOwners?.(c, "bill_call.withdrawn", { person: user, note: b.note_id, invoice: c.params[0]! });
      return json(200, { denied: out.denied, approves: false });
    }) },
    { method: "GET", path: "/v1/engine/bill-calls/{id}/statement", summary: "What to sign for a note of a call about one held bill, now (a signed-in owner, CFO or AP clerk; never a key): ?contact= (K-…) and ?outcome= (THEIRS, NOT_THEIRS or NO_ANSWER). Answers { outcome, recorded_at, statement (canonical: the bill, its document, the supplier, the account's SHA-256, the contact, the code, the time), statement_sha256, challenge (base64url SHA-256(\"purser/bill-call/v1\" || statement_sha256)), rp_id, allow (the person's own approval keys) }; good for 15 minutes. 403 with the reason when the bill is not held for its account, the number may not be called about it, or the person holds no approval key past its cooling-off; 404 for no invoice.", need: "read", run: on(async (c, e) => {
      const user = callbackPerson(c, true), contact = c.url.searchParams.get("contact") ?? "", outcome = c.url.searchParams.get("outcome") ?? "";
      if (!/^K-\d{4,9}$/.test(contact)) throw new BadRequest("contact is the id of a phone number on file, K-…");
      if (!(BILL_CALL_CODES as readonly string[]).includes(outcome)) throw new BadRequest(`outcome is one of ${BILL_CALL_CODES.join(", ")}`);
      const out = await e.billCallStatement({ person: user, invoice_id: c.params[0]!, contact_id: contact, outcome });
      if (!out.ok) return err(out.code === "not_found" ? 404 : 403, out.reason);
      return json(200, { outcome: out.outcome, recorded_at: out.recorded_at, statement: out.statement, statement_sha256: out.statement_sha256, challenge: out.challenge, rp_id: out.rp_id, allow: out.allow });
    }) },
    { method: "POST", path: "/v1/engine/bill-calls/{id}/note", summary: "Note what the supplier said on a call about one held bill, with the person's own approval passkey (a signed-in owner, CFO or AP clerk with their passkey; never a key, an agent or a model): { contact_id, outcome (a fixed code, no free text), recorded_at (the statement's), credential (the passkey's assertion over the statement's challenge) }. Answers 201 { note_id, bill, approves: false }. It is a note: the bill stays held, nothing becomes payable, and a payment later still needs its own call-back. NOT_THEIRS is named first on every bill that asks for the same account. Every owner is told. 403 refused with the reason; 404 for no invoice.", need: "read", run: on(async (c, e) => {
      const user = callbackPerson(c, true);
      const b = await kit.body(c, BillCallBody, 64_000);
      const out = await e.billCallRecord({ person: user, invoice_id: c.params[0]!, contact_id: b.contact_id, outcome: b.outcome, recorded_at: b.recorded_at, credential: b.credential });
      if (!out.ok) {
        if (out.code === "refused") await kit.tellOwners?.(c, "bill_call.refused", { person: user, invoice: c.params[0]!, outcome: b.outcome, reason: out.reason.slice(0, 200) });
        return out.code === "refused" ? json(403, { error: out.reason, code: "refused" }) : err(404, out.reason);
      }
      await kit.tellOwners?.(c, "bill_call.noted", { person: user, invoice: out.bill.invoice_id, outcome: b.outcome, vendor: out.bill.vendor.slice(0, 120), account: out.bill.account_last4 });
      return json(201, { note_id: out.note_id, bill: out.bill, approves: false });
    }) },
    { method: "GET", path: "/v1/engine/invoices", summary: "The engine's invoices: status, whether it can be paid, what the checks found, its payment proposal if one was filed, and same_invoice where another supplier's invoice has the same number and total: held, and both side by side; correction where the supplier's own agent said an invoice is wrong and nobody decided yet: { id, side (old or new), other (the other invoice, or null: it has not come in), other_status, reason (the supplier's words, to a signed-in person only) }; unsettled as on GET /v1/invoices, for each that is not paid; own on a sandbox company's own invoice (a real bank account, never paid here): say pay (every check passed and the whole account is on the company's supplier list: pay it at your own bank), check or hold; self_paid on one that the CFO's own rule paid with nobody pressing anything: { at, signed_at }, and self_pay where that rule was on and it waits all the same: { outcome (waits or started), why, at }; { items }.", need: "read", run: on(async (c, e) => { const items = await openSaid(c, await withCorrections(c, await withCap(c, await e.invoices()))); const own = c.db ? await withOwn(c.db, items, (h) => e.accountTokens(h)) : items; return json(200, { items: c.env.sql ? await withSelfPay(c.env.sql, c.caller!.tenantId, own.map(withoutAccountHash)) : own.map(withoutAccountHash) }); }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/pay", summary: "File the invoice's payment for approval: answers { proposal } with the exact terms' hash and what the passkey signs; 409 with the engine's reason when it will not (the invoice is held, waiting or paid). Nothing is paid before the approval, except within the company's limit to pay alone when a signed-in person files it (never for a key: what a key files always waits for the CFO): when the agents and code's checks say pay, code approves the exact terms and the agent pays at once, and the answer adds { alone: { limit, by, why }, settled, airwallex_payout (the Airwallex sandbox transfer of the policy-approved terms, or why the simulated bank alone paid) }. Needs the propose scope (an admin key or an owner covers it); no key approves. Optional body { from: \"own_bank\" }: the payment is planned as a SEPA file for the company's own bank instead, always for a person's Face ID; refused when no own account is set, for a bill agreed by negotiation and for a payee with no BIC on file. Optional { pressed: true }: a signed-in person pressed a button that says it pays; without it, and for every key, nothing is paid alone that only an AI read and Purser's own rules did not read the same.", need: "propose", run: on(async (c, e) => {
      const inv = await e.invoice(c.params[0]!);
      if (!inv) return err(404, "no invoice");
      // As a file for the company's own bank, when the person chose that (src/payouts/ownBank.ts). Whatever body was sent
      // is read: one that cannot be read is a 400, never the usual route.
      const choice = await kit.optionalBody(c, PayFrom, 1_000);
      const paused = await guarded(c, e, "pay", { invoices: [inv.id] });
      if (paused) return paused;
      // A pilot company's test-money caps (../pilot.ts): over one, the payment is refused with the reason and nothing is filed.
      if (c.env.sql) await pilotPrecheck(c.env.sql, c.caller!.tenantId, [inv.total], c.now);
      // A key is outside (an AI, a script): what it files is never paid alone, always filed for the CFO (claims review).
      const via = c.caller!.kind === "key" ? { channel: "rest" as const, key_id: c.caller!.principal } : undefined;
      // Another invoice may be this very bill (../sameBill.ts): then a person looks first, whatever the limit. What a key files, or a file for
      // the own bank, is never paid alone; the sentence stands with every payment that waits.
      const two = c.db ? await doublesOf(c.db, c.now, { ids: [inv.id], engine: e }).catch(() => null) : new Map<string, never>();
      const out = await e.propose(c.params[0]!, via, choice?.from, two ? personFirst(two.get(inv.id)) : PERSON_UNREAD, ...(!via && choice?.pressed ? ["pressed"] as const : []));
      return out.ok ? json(200, { proposal: c.db && !out.alone ? await withDouble(c.db, out.proposal, new Map([[out.proposal.id, inv.id]]), c.now, e, two) : out.proposal, ...(out.alone ? { alone: out.alone, settled: out.settled ?? null, ...(out.airwallex_payout ? { airwallex_payout: out.airwallex_payout } : {}) } : {}), ...(out.alone_declined ? { alone_declined: out.alone_declined } : {}) }) : err(409, out.reason);
    }) },
    { method: "GET", path: "/v1/engine/proposals/{id}", summary: "One payment proposal: its status, the hash of its exact terms, the challenge a passkey signs and the facts a person reads; { proposal }. While it waits for a signature, `earlier` names what an older payment request of the same invoice (or of a batch line's) is, when there is one: out (at the bank, or in a file that was taken) or unknown, also when the company's own copy knows a payment by this very request. `one_browser: true` when two people signed it in the same browser.", need: "read", run: on(async (c, e) => {
      const proposal = await e.proposal(c.params[0]!);
      if (!proposal) return err(404, "no proposal");
      const same = c.env.sql ? await onOneBrowser(c.env.sql, c.caller!.tenantId, proposal.id) : false;
      return json(200, { proposal: { ...(await earlierSaid(c, e, proposal)), ...(same ? { one_browser: true } : {}) } });
    }) },
    { method: "GET", path: "/v1/engine/proposals/{id}/bank-file", summary: "The SEPA credit transfer file (ISO 20022 pain.001.001.09) an approved bank file payment was executed as: { bank_file: { proposal_id, request_id, terms_sha256, msg_id, format, xml, xml_sha256, filed_at, warning? } }; 404 when none was filed. A signed-in person who may approve, never a key: the file holds both full account numbers. The file is made once, by execution after the CFO's passkey over the exact terms, and every read returns the same bytes and writes one audit row: who took it, for which payment. 409, with the reason, once the passkey that signed it was stopped, the signed account is no longer the one on file or the file is no longer what was signed, while the emergency stop is on, when the payee was blocked since, once any line of the bank's statement is on record for the payment (pending and answered ones too), and while Purser cannot note that the file was made. Only after an owner recorded that the bank did not pay is it handed out again, with a warning. Purser sends it to no bank; test money only.", need: "approve", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) throw new AuthError(403, "only a signed-in person who approves payments takes the bank file; a key, an agent or a model cannot");
      if (await kit.frozen?.(c)) return err(409, "Purser is stopped for every company: the file is not handed out until that is lifted");
      const bankFile = await e.bankFile(c.params[0]!, { kind: "session", id: who.user });
      if (!bankFile) return err(404, "no bank file for this proposal");
      return "refused" in bankFile ? err(409, bankFile.refused) : json(200, { bank_file: bankFile });
    }) },
    // One mistaken bank statement must not leave a bill on "check" for ever (src/payouts/ownBank.ts clearOwnBankCheck).
    { method: "POST", path: "/v1/engine/proposals/{id}/own-bank-check", summary: "Record what the bank said of the flagged bank statement lines of a payment from the company's own bank: it paid the bill, or it did not (a signed-in owner, with their passkey over exactly that answer, those lines and this reason: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action clear_check; never a key, an agent or a model): { answer (paid or not_paid), reason }. Answers { own_bank }, what the payment then says. The lines stay as recorded; the payment stays filed, so no second file and no other payment of the bill becomes possible, but for one case: a file that may never be handed out again (the key that signed it was revoked, or the supplier's account was replaced) and no statement line shows. Then not_paid says the bank has nothing of it, and the bill is given back for a new proposal and a new signature. After paid the file is never handed out again; after not_paid the same file may be, with a warning that the bank may still hold it, unless another line still shows the payment. A not_paid that was wrong is put right with paid; both stay on record, and paid is never taken back. 409 when nothing asks for a check, or another line came in since. Audited; every owner is told.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "clears a bank statement line"), id = c.params[0]!;
      if (!(await e.proposal(id))) return err(404, "no proposal");
      const b = await kit.body(c, CheckCleared, 16_000), held = await e.ownBankFlags(id, b.answer), flags = held.lines.map((l) => l.key);
      if (!flags.length && !held.gives_back) return err(409, "no line of a bank statement asks for a check on this payment");
      await proveHoldAction(c, person, { action: "clear_check", target: id, other: clearCheckOther(b.answer, flags), text: b.reason }, b);
      const out = await e.clearOwnBankCheck({ proposal_id: id, flags, answer: b.answer, reason: b.reason, by: person });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "own_bank.check_cleared", { person, proposal: id, bank_said: b.answer, ...(held.gives_back ? { given_back: "yes" } : {}) });
      return json(200, { own_bank: out.state });
    }) },
    // A file nobody uploaded must not keep its bill waiting for ever (src/payouts/thrownAway.ts).
    { method: "POST", path: "/v1/engine/proposals/{id}/file-thrown-away", summary: "Record that a payment file for the company's own bank was never uploaded and is thrown away (a signed-in owner, with their passkey over exactly that file, how often it was downloaded and this reason: challenge_id, credential_id, assertion from POST /v1/engine/hold-actions/challenge with action throw_file and the file's xml_sha256 in other; never a key, an agent or a model): { xml_sha256, reason }. The file is never handed out again, nothing is paid, and the bill can be paid again under a new signature by a person. 409 with the reason once any line of the bank's statement shows the payment, or an unnamed one that may be it. A line that names the file later closes the bill to every payment and is an alarm. Answers { thrown_away: true }; every owner is told.", need: "admin", run: on(async (c, e) => {
      const person = holdOwner(c, "throws a payment file away"), id = c.params[0]!;
      if (!(await e.proposal(id))) return err(404, "no proposal");
      const b = await kit.body(c, FileThrown, 16_000), may = await e.fileToThrow(id);
      if (!may.ok) return err(409, may.reason);
      await proveHoldAction(c, person, { action: "throw_file", target: id, other: throwFileOther(b.xml_sha256, may.downloads), text: b.reason }, b);
      const out = await e.throwAwayFile({ proposal_id: id, xml_sha256: b.xml_sha256, downloads: may.downloads, reason: b.reason, by: person });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "own_bank.file_thrown_away", { person, proposal: id });
      return json(200, { thrown_away: true });
    }) },
    { method: "GET", path: "/v1/engine/proposals/{id}/dossier", summary: "One payment's authorisation dossier, for an auditor or a bank dispute (a proposal's id, or its invoice's): the payee and amount, the exact terms and their hash, who signed them (passkey id and label) and when, the CFO policy in force when filed and signed, the checks that ran and their results, the rail's transfer id and status, the audit rows with the chain head and the latest signed checkpoint, and how to check it offline (npm run dossier -- --verify). Answers { dossier }; ?format=pdf answers it as an A4 PDF. Read only. Test money only. A payment from the company's own bank: only someone who may approve, or an admin, since its terms hold the company's full account number.", need: "read", run: on(async (c, e) => {
      const format = c.url.searchParams.get("format") ?? "json";
      if (format !== "json" && format !== "pdf") throw new BadRequest("format is json or pdf");
      const dossier = await e.dossier(c.params[0]!);
      if (!dossier) return err(404, "no payment");
      ownAccountGate(c.caller!, dossier.payment.kind);
      if (format === "json") return json(200, { dossier });
      const pdf = await e.dossierPdf(c.params[0]!);
      if (!pdf) return err(404, "no payment");
      const name = `purser-dossier-${c.params[0]!.replace(/[^\w-]+/g, "_").slice(0, 60)}.pdf`;
      return new Response(new Uint8Array(pdf), { status: 200, headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
    { method: "POST", path: "/v1/engine/passkey/start", summary: "Start the approval passkey of the signed-in person (a session only, never a key): the challenge and code of a short enrolment window, the relying party, the person (user.id is a handle of this registration, so a device keeps the key it has), and the passkeys to exclude. Only the person who started it finishes it. Optional body { add: true }: one more approval key beside the person's own (a security key kept in the company safe, a second device; at most three each), which replaces nothing; without it the new key replaces the one under the person's name. Either way the new key needs an active key's endorsement or a second owner, and cools off before it approves. 409 when the person already holds three.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const name = await displayName(c, user);
      const add = c.req.headers.get("content-type") ? (await kit.body(c, PasskeyStart, 1_000)).add === true : false;
      // The relying party is this request's (../hostOrigin.ts): a passkey made on the site's /try is bound to the site.
      let s: { challenge: string; code: string; exclude: string[]; user_id: string };
      try { s = await e.passkeyStart({ rpId: c.env.rpId, origin: c.env.origin }, add ? { person: user } : undefined, { person: user }); } catch (x) {
        const said = x instanceof Error ? x.message : String(x);
        if (/their role does not approve payments/.test(said)) return err(403, said);
        if (add && /already holds \d+ approval keys/.test(said)) return err(409, said);
        throw x;
      }
      return json(200, { challenge: s.challenge, code: s.code, rp: { id: c.env.rpId, name: "Purser" }, user: { id: s.user_id, name, displayName: name }, exclude: s.exclude });
    }) },
    { method: "POST", path: "/v1/engine/passkey/finish", summary: "Finish the approval passkey (a session only; the approve scope): { code, credential } with the passkey the browser made for the challenge; it is labelled with the signed-in person's name. Answers { credential_id, how, cooling_until }. The company's first key needs nothing more; while another approval key is active, the first answer is 409 endorsement_required with the challenge (endorse), and the same request again must carry endorsement (an active approval key's assertion over it) or cosign { credential_id, assertion } (another owner's passkey over it); a recovered owner's first new key needs neither. 403 endorsement_refused for a bad one. Such a key approves nothing before cooling_until (72 hours; 0 on a /try test company, said in cooling_note); so does the first key where another CFO has a passkey, or where the CFO's account has a second one. 409 cfo_address_changed for 72 hours after an owner changed or removed another CFO's e-mail address. 409 with the engine's reason when it is refused otherwise.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, PasskeyFinish, 64_000);
      const tenant = c.caller!.tenantId;
      const ms = coolingOffMs(c.env, tenant);
      const tell = async (kind: string, detail: Record<string, string | null>) => { await kit.tellOwners?.(c, kind, detail); };
      // The company's list of authenticator models (../passkeyAaguid.ts, P08-006), before the engine sees the key.
      const off = await aaguidRefusal(c, b.credential);
      if (off) {
        await tell("approval_key.refused", { person: user, code: off.code, reason: off.message });
        return json(off.status, { error: off.message, code: off.code });
      }
      // A recovery of this person by two platform admins stands for one new key (it then cools off like any other).
      const recovered = b.endorsement ? null : await recoveryGrant(c, user, c.now);
      // Who holds the company's approval keys, read once before this one is written: who may confirm it, and who is told.
      let held: readonly VouchKey[] | null = null;
      const keys = async () => (held ??= (await e.status()).passkeys ?? []);
      // An endorsement by a key whose person may not confirm this one (../keyVouch.ts) goes to the engine as a refusal,
      // which it writes to its audit log.
      let notTheirs: string | null = null;
      // Whether an owner's or a CFO's key signed for it: kept in the log, where the rule reads it while this key waits.
      let byRole: string | null = null;
      if (b.endorsement) {
        const signer = (await keys()).find((k) => k.credential_id === (b.endorsement as { id?: unknown }).id);
        if (signer?.person) byRole = (await c.db!.one<{ role: string }>("users", { id: signer.person }))?.role ?? null;
        if (signer) notTheirs = await vouchRefusal(c.db!, { enrolling: user, voucher: signer.person, with: "key", keys: await keys() });
      }
      // The company's first approval key does not cool off, unless it has a CFO who is somebody else and signs in, or this
      // is a CFO's account with a second passkey on it (26 Dec 2026): an owner could add a CFO of their own, or a passkey
      // of their own to the CFO's account, before the real one made a key, and pay with it at once.
      const beside = (await kit.cfosBeside?.(c, user)) ?? { some: false, moved: null };
      // The CFO's address turned away first: nobody else's key begins to wait before they could hear of it.
      if (beside.moved && ms > 0 && byRole !== "cfo") return json(409, { error: beside.moved.words, code: "cfo_address_changed", from: beside.moved.from });
      const base = { code: b.code, credential: b.credential, label: await displayName(c, user), person: user, coolingOffMs: ms, ...(beside.some ? { notAlone: true as const } : {}),
        ...(notTheirs ? { cosignRefused: notTheirs } : b.endorsement ? { endorsement: b.endorsement } : {}), ...(recovered ? { recovered } : {}) };
      let out = await e.passkeyFinish(base);
      // A second owner's co-signature over the challenge the engine names for this new key.
      if (!out.ok && out.code === "endorsement_required" && b.cosign && out.endorse) {
        let by: string | null = null, refused: string | null = null;
        try { by = await cosigner(c, user, out.endorse.challenge, await keys(), b.cosign); } catch (x) {
          if (!(x instanceof AuthError)) throw x;
          refused = x.message;
        }
        // A refused co-signature goes to the engine too, which writes it to its audit log and refuses the key.
        out = await e.passkeyFinish(by ? { ...base, cosigned: { by } } : { ...base, cosignRefused: refused! });
      }
      if (!out.ok) {
        if (out.code === "endorsement_required") {
          // Only a CFO's key confirms it: the page offers those keys, and no owner's co-signature.
          const cfos = await vouchingCfos(c.db!, await keys());
          // Not those of a model reported unsafe, while another is left; else the CFO who signs with one is told why it does not count.
          const may = cfos ? (await keys()).filter((k) => k.person !== null && cfos.has(k.person) && !k.cooling_until) : [], good = may.filter((k) => !k.model_stopped);
          const theirs = (good.length ? good : may).map((k) => k.credential_id);
          return json(409, { error: out.reason, code: out.code, endorse: cfos ? { ...out.endorse, keys: theirs, needs: "cfo_key" } : out.endorse });
        }
        if (out.code === "endorsement_refused") {
          await tell("approval_key.refused", { person: user, code: out.code, reason: out.reason });
          return json(403, { error: out.reason, code: out.code });
        }
        return err(409, out.reason);
      }
      // Every new approval key, the company's first included, and the key it replaced, are told to every owner (outside
      // audit, finding 1.3; ../ownerNotice.ts), not only to whoever enrolled it.
      // So is everyone else who held an approval key (24 Dec 2026): a CFO is no owner, and is the one who would know that
      // a second CFO was never agreed. The key is in already, so an engine that does not answer now costs only that.
      const others = out.how === "first" ? [] : [...new Set((await keys().catch(() => [])).map((k) => k.person).filter((p): p is string => p !== null && p !== user))];
      const mailed = await kit.tellOwners?.(c, "approval_key.added", { person: user, how: out.how, by: out.by, ...(out.how === "endorsed" ? { confirmed_by_role: byRole } : {}), cooling_until: out.cooling_until, credential: out.credential_id.slice(0, 12) }, others);
      const heard = byRole === "cfo" || !kit.cfosHear || await kit.cfosHear(c, user, out.cooling_until, mailed ?? []).catch(() => false);
      if (out.replaced) await kit.tellOwners?.(c, "approval_key.replaced", { person: user, how: out.how, credential: out.credential_id.slice(0, 12), replaced: out.replaced.slice(0, 12), cooling_until: out.cooling_until }, others);
      // What the replaced key signed that had not run went back for a new signature (src/engine/host.ts voidSignedBy).
      if (out.voided?.length) await tell("approval.voided", { person: user, reason: "replaced", proposals: out.voided.join(" ") });
      // Its wait stands only when the CFO, who can stop it, was told: as for the CFO's own removal (../app.ts, cfo_not_told).
      if (!heard && out.cooling_until && Date.parse(out.cooling_until) > c.now.getTime()) {
        const r = await e.revokeKey({ credential_id: out.credential_id, by: "purser:cfo-not-told", mode: "veto" }).catch(() => ({ ok: false as const }));
        if (r.ok) await tell("approval_key.vetoed", { person: user, credential: out.credential_id.slice(0, 12), reason: "the CFO could not be told by e-mail", voided: r.voided.join(" ") || null });
        return json(503, { error: r.ok ? "The CFO could not be told by e-mail, so the new approval key was stopped. Add it again in a moment. If it goes on, correct their e-mail address in Settings, People." : "The new approval key still waits, but the CFO could not be told by e-mail. Stop it in Settings and add it again.", code: "cfo_not_told" });
      }
      return json(200, { credential_id: out.credential_id, how: out.how, cooling_until: out.cooling_until, ...(out.how !== "first" && ms === 0 ? { cooling_note: TRY_COOLING_NOTE } : {}) });
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/start", summary: "Start binding a post-quantum key (ML-DSA-65, made by the Purser PQ Authenticator browser extension, or a native ML-DSA-65 passkey of a standard authenticator, RFC 9964) to the signed-in person's own approval passkey (a session only): the challenge of a ten-minute window, the relying party, the person, the passkey it binds to (partner), the credentials to exclude, the active post-quantum keys that must vouch for a new one (vouch_keys), and the algorithms to ask the authenticator for (pub_key_cred_params: ML-DSA-65, -49, first; then ML-DSA-87, -50). Once a company has bound one, every approval needs both signatures over the same terms. 409 with the reason when there is no passkey to bind to.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const name = await displayName(c, user);
      const s = await e.pqLegStart({ person: user, rp: { rpId: c.env.rpId, origin: c.env.origin } });
      if (!s.ok) return err(409, s.reason);
      return json(200, { challenge: s.challenge, rp: { id: c.env.rpId, name: "Purser" }, user: { id: s.user_id, name, displayName: name }, partner: s.partner, exclude: s.exclude, vouch_keys: s.vouch_keys, ...(s.recovered ? { recovered: true } : {}), pub_key_cred_params: s.pub_key_cred_params });
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/finish", summary: "Finish binding the post-quantum key (a session only): { credential, partner_binding, pq_binding, vouch? }: the new ML-DSA credential (attestation none) and the signatures of the approval passkey and of the new key over SHA-256(\"purser/approve/v1\" || pqBindHash(passkey id, new key id, SHA-256 of its SPKI)); while another post-quantum key is active, vouch is that key's signature over the same. Answers { credential_id, partner_credential_id, label, replaced }. From then on an approval without both signatures is refused, and the post-quantum key alone approves nothing. 409 with the reason when it is refused.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, PqLegFinish, 64_000);
      const out = await e.pqLegFinish({ person: user, credential: b.credential, partner_binding: b.partner_binding, pq_binding: b.pq_binding, ...(b.vouch !== undefined ? { vouch: b.vouch } : {}), ...(b.wrap !== undefined ? { wrap: b.wrap } : {}) });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "approval_key.pq_bound", { person: user, credential: out.credential_id.slice(0, 12), partner: out.partner_credential_id.slice(0, 12), label: out.label, replaced: out.replaced ? out.replaced.slice(0, 12) : null });
      return json(200, out);
    }) },
    { method: "GET", path: "/v1/engine/passkey/pq/wraps", summary: "The hybrid post-quantum approval's default kind of leg (an ML-DSA-87 key in the console's own Web Worker, unlocked by the passkey's PRF; a session only): the signed-in person's such legs with their wrapped seeds, { company_id, legs: [{ credential_id, partner_credential_id, company_id, alg, version, wrapped_seed, iv }] }. The seed is wrapped with AES-256-GCM under a key only that passkey's PRF output gives; the engine never has the seed or the PRF output and cannot unwrap it. Only the caller's own legs: whoever holds no approval key gets none.", need: "read", run: on(async (c, e) => {
      // A key (or a session without a person) holds no approval key, so it has no leg: none, not a refusal.
      const who = c.caller!;
      if (who.kind !== "session" || !who.user) return json(200, { company_id: null, legs: [] });
      const user = who.user;
      return json(200, await e.pqLegWraps(user));
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/{credential}/revoke", summary: "Remove a post-quantum key (a session only): { assertion } is that very key's signature over SHA-256(\"purser/approve/v1\" || pqRevokeHash(its id)); nothing else removes it. The company keeps requiring a post-quantum signature beside the passkey: its passkey approves nothing until a new one is bound. Answers { revoked }; 409 with the reason when it is refused.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, PqLegRevoke, 16_000);
      const out = await e.pqLegRevoke({ credential_id: c.params[0]!, assertion: b.assertion });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "approval_key.pq_removed", { person: user, credential: out.revoked.slice(0, 12) });
      return json(200, out);
    }) },
    { method: "POST", path: "/v1/engine/notary/devices", summary: "Pin a Purser OS laptop's attestation policy and the notary key (N2) that lives on it (src/notary/deviceFeed.ts; a signed-in owner after a fresh passkey assertion, x-purser-step-up; never a key): { key_id, policy } where policy is the laptop's purser.device-attestation-policy/v1 from its enrolment. Only tightens: from then on that key's co-signatures count toward a payment only while the laptop's latest attestation, checked by the engine, passed within the policy's max age, and never after it was reported lost. A device's policy is pinned once. Every owner is told. Answers { device, key_id, policy_id }; 403 for a caller who is not an owner, 409 with the reason.", need: "admin", run: on(async (c, e) => {
      const user = await deviceOwner(c);
      const b = await kit.body(c, NotaryDeviceRegister, 64_000);
      const out = await e.notaryDevice({ key_id: b.key_id, policy: b.policy });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "notary.device_registered", { person: user, device: out.device, key: out.key_id.slice(0, 16) });
      return json(200, { device: out.device, key_id: out.key_id, policy_id: out.policy_id });
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/reenrolments", summary: "Ask to re-enrol a laptop reported lost (src/notary/deviceFeed.ts requestReenrolment, P07-020; a signed-in owner after a fresh passkey assertion, x-purser-step-up; never a key): { key_id, policy, ek_public, ak_public }, the laptop's new purser.device-attestation-policy/v1 after its TPM was cleared (a new device name, a new AK, the same TPM: its EK Name, ek_name) and the TPM's EK and AK themselves (purser-attest enrol). Nothing is pinned yet: the laptop first answers the credential (purser-attest activate; POST .../reenrolments/{id}/proof), then a second, different person, an owner or the CFO, confirms (POST .../reenrolments/{id}/confirm), or the one who asked alone from alone_from, 72 hours after every owner was told. The lost laptop's own name and its old AK are refused for good. Answers { reenrolment_id, device, lost_device, expires_at, credential, alone_from (null when the owners could not be told: then only a second person) }; 403 for a caller who is not an owner, 409 with the reason.", need: "admin", run: on(async (c, e) => {
      const by = await reenrolPerson(c, ["owner"]);
      const b = await kit.body(c, NotaryDeviceReenrol, 64_000);
      const out = await e.notaryReenrolRequest({ key_id: b.key_id, policy: b.policy, ek_public: b.ek_public, ak_public: b.ak_public, by });
      if (!out.ok) return err(409, out.reason);
      // The wait of one person alone begins only when the notice every owner reads was written.
      const told = await kit.toldOwners?.(c, "notary.device_reenrol_requested", { person: by.person, device: out.device, lost_device: out.lost_device, reenrolment: out.reenrolment_id, confirm_by: out.expires_at });
      const wait = told ? await e.notaryReenrolTold(out.reenrolment_id) : null;
      return json(200, { reenrolment_id: out.reenrolment_id, device: out.device, lost_device: out.lost_device, expires_at: out.expires_at, credential: out.credential, alone_from: wait?.ok ? wait.alone_from : null });
    }) },
    { method: "GET", path: "/v1/engine/notary/devices/reenrolments", summary: "The lost laptops someone asked to let back in and that wait now (P07-020): { reenrolments: [{ id, device, lost_device, requested_by, requested_name, requested_at, expires_at, proved (the laptop answered with the lost laptop's own TPM), alone_from (from when the one who asked may confirm alone, or null), mine, can_confirm, why_not }] }. A signed-in owner or CFO, with their passkey; 403 for everyone else.", need: "read", run: on(async (c, e) => {
      const who = c.caller!;
      if (who.kind !== "session" || !who.user || who.via || !["owner", "cfo"].includes(who.role ?? "")) return err(403, "only an owner or the CFO, signed in with their own passkey, sees which lost laptops wait to be let back in");
      const list = [];
      for (const r of await e.notaryReenrolments()) {
        const mine = r.requested_by === who.user;
        const why = !r.proved ? "not_proved" : mine ? (r.alone_from && c.now.toISOString() >= r.alone_from ? null : "wait") : await notSecond(c, r, "any");
        list.push({ ...r, mine, can_confirm: why === null, why_not: why });
      }
      return json(200, { reenrolments: list });
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/reenrolments/{id}/proof", summary: "The laptop's answer to the credential of its re-enrolment (P07-020; a signed-in owner after a fresh passkey assertion): { answer }, the 64 hex characters purser-attest activate printed on that laptop. Only the lost laptop's own TPM opens the credential, and only for the new AK, so a copied EK or another laptop's AK stops here. Nobody can confirm before it. Answers { device, lost_device, proved_at }; 404 for a malformed id, 409 with the reason.", need: "admin", run: on(async (c, e) => {
      const by = await reenrolPerson(c, ["owner"]);
      const id = c.params[0] ?? "";
      if (!REENROL_ID.test(id)) return err(404, "no such re-enrolment");
      const b = await kit.body(c, ReenrolProof, 1_000);
      const out = await e.notaryReenrolProve({ reenrolment_id: id, answer: b.answer, by });
      return out.ok ? json(200, { device: out.device, lost_device: out.lost_device, proved_at: out.proved_at }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/reenrolments/{id}/confirm", summary: "Confirm a lost laptop's re-enrolment (P07-020): a second person, an owner or the CFO, signed in with their own passkey after a fresh assertion (x-purser-step-up), never the person who asked (another account under the same name is the same person) nor an account or passkey that decides here for less than a day; or the person who asked, alone, from alone_from. The laptop has answered the credential first. Every rule of pinning is checked again, then the policy and its notary key are pinned, once. Every owner is told. Answers { device, key_id, policy_id, lost_device }; 403 for a caller who may not, 404 for a malformed id, 409 with the reason (unknown, expired, confirmed or cancelled; the same person too early; not proved).", need: "read", run: on(async (c, e) => {
      const by = await reenrolPerson(c, ["owner", "cfo"]);
      const id = c.params[0] ?? "";
      if (!REENROL_ID.test(id)) return err(404, "no such re-enrolment");
      const row = (await e.notaryReenrolments()).find((r) => r.id === id);
      if (!row) return err(409, "no such re-enrolment waiting (unknown, confirmed, cancelled or expired)");
      // A second person is one who already decided here (../deciders.ts): not an account or a passkey the asker just made.
      if (row.requested_by !== by.person) {
        const passkey = await stepUpPasskey(c.env.sessionSecret!, c.req, c.caller!, c.now);
        const no = passkey ? await notSecond(c, row, { id: passkey }) : "too_new";
        if (no) return err(409, REENROL_NOT_SECOND[no]);
      }
      // The company's current owners, not erased (this company's rows only): the one who asked must still be one.
      const owners = (await c.db!.select<{ id: string; role: string; erased_at: string | null }>("users", { role: "owner" })).filter((u) => u.role === "owner" && !u.erased_at).map((u) => u.id);
      const out = await e.notaryReenrolConfirm({ reenrolment_id: id, by, owners });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "notary.device_reenrolled", { person: by.person, device: out.device, lost_device: out.lost_device, key: out.key_id.slice(0, 16), requested_by: out.requested_by, reenrolment: id, ...(out.alone ? { how: "one person, after the wait" } : {}) });
      return json(200, { device: out.device, key_id: out.key_id, policy_id: out.policy_id, lost_device: out.lost_device });
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/reenrolments/{id}/cancel", summary: "Cancel a lost laptop's re-enrolment that waits (a signed-in owner after a fresh passkey assertion): an owner saw one they did not ask for. Every owner is told. Answers { cancelled }; 403 for a caller who is not an owner, 404 for a malformed id, 409 when it is not waiting.", need: "admin", run: on(async (c, e) => {
      const by = await reenrolPerson(c, ["owner"]);
      const id = c.params[0] ?? "";
      if (!REENROL_ID.test(id)) return err(404, "no such re-enrolment");
      const out = await e.notaryReenrolCancel({ reenrolment_id: id, by });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "notary.device_reenrol_cancelled", { person: by.person, reenrolment: id });
      return json(200, out);
    }) },
    { method: "GET", path: "/v1/engine/notary/devices", summary: "The remote attestation view (X-591-053; src/notary/deviceFeed.ts deviceAttestationView): every Purser OS laptop whose attestation policy is pinned, with its policy id, its notary key ids, the engine's own last verdict on its TPM quote (ok, when, the max age, the reason it failed), whether its N2 co-signature counts now and, if not, why; { devices }. Read only; a verdict is the engine's own check, never the laptop's word. An owner (signed in or by an admin key) only: which laptops co-sign, and when they fail, is the owner's to see.", need: "admin", run: on(async (_c, e) => json(200, { devices: await e.notaryDeviceView() })) },
    { method: "GET", path: "/v1/engine/notary/devices/{device}/evidence", summary: "What the engine judged last for a laptop, whole (P05-009): { schema: purser.laptop-evidence/v1, device, at, nonce, policy, withdrawn, verdict, evidence }, for someone who should not have to take Purser's word: scripts/verify-laptop-evidence.py checks the same bytes with code of its own and no network. An owner (signed in or by an admin key) only; 404 when the laptop never attested or its evidence was too large to keep.", need: "admin", run: on(async (c, e) => {
      const device = c.params[0] ?? "";
      const kept = DEVICE.test(device) ? await e.notaryEvidence(device) : null;
      return kept ? json(200, kept) : err(404, "no evidence kept for this laptop");
    }) },
    { method: "POST", path: "/v1/engine/notary/measurements/withdrawn", summary: "Take back what a laptop may run (P05-033; a signed-in owner after a fresh passkey assertion, x-purser-step-up; never a key): { value, reason }, value the SHA-256 of a release (its PCR 11 policy digest), of a firmware PCR or of a boot application. From then on no laptop that measured it attests, whatever its pinned policy or the release key says, and one whose last passing quote had it stops counting at once. Never undone: the laptop is updated. Every owner is told. Answers { value, stopped: [device] }.", need: "admin", run: on(async (c, e) => {
      const user = await deviceOwner(c);
      const b = await kit.body(c, WithdrawBody, 2_000);
      const out = await e.notaryWithdraw({ value: b.value, reason: b.reason, by: user });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "notary.measurement_withdrawn", { person: user, value: out.value, reason: b.reason, stopped: out.stopped.join(" ") || null });
      return json(200, { value: out.value, stopped: out.stopped });
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/{device}/nonce", summary: "A one-time nonce for a registered laptop's next TPM quote (src/notary/deviceFeed.ts): 32 bytes, base64url, valid five minutes, at most eight open. The laptop's purser-attest quotes over it and hands the evidence to POST .../attest. Only that laptop's own device-attest key (POST /v1/security/device-attest-keys) calls it: an admin key, a session or another device's key is refused (403). Answers { nonce, expires_at, bios, recovery, boot_log, release, pcrs }: what this engine takes with the quote (the BIOS settings and the recovery record inside it, the boot event log, the release key's signature over PCR 11) and the PCRs the pinned policy names; 409 for a device with no policy pinned or one reported lost (any lost-laptop report, whatever keys it names).", need: "read", run: on(async (c, e) => {
      const device = c.params[0] ?? "";
      if (!DEVICE.test(device)) return err(404, "no such device");
      if (deviceOfAttestKey(c.caller!.purpose) !== device) return err(403, ATTEST_KEY_ONLY);
      const out = await e.notaryAttestNonce(device);
      return out.ok ? json(200, { nonce: out.nonce, expires_at: out.expires_at, bios: out.bios, recovery: out.recovery, boot_log: out.boot_log, release: out.release, pcrs: out.pcrs }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/notary/devices/{device}/attest", summary: "A registered laptop's TPM quote over the engine's nonce: { nonce, evidence } (purser-attest's evidence: AK public area, the quote, its signature, the PCR values, optionally the IMA list). The engine checks it against the pinned policy (attestDevice) and records the verdict the payment guard reads: passing, the laptop's notary key counts until the policy's max age; failing, it does not count. The nonce is used once, whatever the quote says. Only that laptop's own device-attest key calls it: an admin key, a session or another device's key is refused (403). Answers { ok: true, at, max_age_seconds } or { ok: false, reason }; 409 for a used, expired or unknown nonce, or a device reported lost (nothing is recorded).", need: "read", run: on(async (c, e) => {
      const device = c.params[0] ?? "";
      if (!DEVICE.test(device)) return err(404, "no such device");
      if (deviceOfAttestKey(c.caller!.purpose) !== device) return err(403, ATTEST_KEY_ONLY);
      const b = await kit.body(c, NotaryAttest, 5_000_000);
      const out = await e.notaryAttest({ device, nonce: b.nonce, evidence: b.evidence });
      if (out.ok) {
        // P07-009: every exception to the laptop's trust checks reaches the owners, once. Those without a line are one
        // message: a TPM's new counter starts at the highest it ever held, so the first can stand for thirty.
        const bare = out.recoveries.filter((r) => r.reason === "no_line"), first = bare[0]?.count, last = bare.at(-1)?.count;
        if (bare.length) await kit.tellOwners?.(c, "notary.device_recovered", { device, what: "no_line", happened_at: null, version: null, count: first === last ? String(first) : `${first} to ${last}` });
        for (const r of out.recoveries.filter((x) => x.reason !== "no_line")) await kit.tellOwners?.(c, "notary.device_recovered", { device, what: r.reason, happened_at: r.at, version: r.version, count: String(r.count) });
        return json(200, { ok: true, at: out.at, max_age_seconds: out.max_age_seconds });
      }
      return /no open nonce|no attestation policy|was reported lost/.test(out.reason) ? err(409, out.reason) : json(200, { ok: false, reason: out.reason });
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/recovery", summary: "Ask to recover a lost post-quantum key (src/passkey/pqLegRecovery.ts; a signed-in owner or CFO after a fresh passkey assertion, x-purser-step-up; never a key): { partner, reason }, the approval passkey whose post-quantum key was lost. Answers { recovery_id, challenge, confirm_by }: two different people (another account and another display name: the same account or the same name is one person) confirm it within a day, each with their own approval passkey over the challenge (POST /v1/engine/passkey/pq/recovery/{id}/confirm). Where nobody else holds an approval key, nor held one in the last 72 hours, that person's own signature is enough, for their own passkey only and only when every owner and CFO can be told. It then waits 72 hours, any owner and the CFO can stop it, and after that the passkey's next post-quantum key binds without a vouch (POST /v1/engine/passkey/pq/finish), once. The company's hybrid requirement never lifts. One runs at a time. Every owner and CFO is told. 403 for another caller, 409 with the reason.", need: "read", run: on(async (c, e) => {
      const user = await recoveryPerson(c);
      const b = await kit.body(c, PqLegRecoveryAsk, 4_000);
      const out = await e.pqLegRecoveryRequest({ by: await displayName(c, user), partner: b.partner, reason: b.reason, alone: { refused: await aloneRefusal(c) } });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "approval_key.pq_recovery_requested", { person: user, partner: b.partner.slice(0, 12), recovery: out.recovery_id, confirm_by: out.confirm_by });
      return json(200, out);
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/recovery/{id}/confirm", summary: "Confirm a recovery of a post-quantum key (a signed-in owner or CFO after a fresh passkey assertion): { assertion } is the caller's own active approval passkey over the recovery's challenge. The second different person (another account and another name; one person's two keys, or two accounts under one name, count once) starts the 72-hour wait; so does the first one where nobody else could confirm (alone: true). Every owner and CFO is told; 503, and nothing waits, when one person started it and they could not all be mailed. Answers { recovery_id, confirmed_by, not_before, alone }; 403 for another caller, 409 with the reason.", need: "read", run: on(async (c, e) => {
      const user = await recoveryPerson(c);
      const id = c.params[0] ?? "";
      if (!RECOVERY_ID.test(id)) return err(404, "no such recovery");
      const b = await kit.body(c, PqLegRecoveryConfirm, 16_000);
      const out = await e.pqLegRecoveryConfirm({ person: user, recovery_id: id, response: b.assertion, alone: { refused: await aloneRefusal(c) } });
      if (!out.ok) return err(409, out.reason);
      const said = { person: user, recovery: id, confirmations: String(out.confirmed_by.length), not_before: out.not_before };
      if (!out.alone) await kit.tellOwners?.(c, "approval_key.pq_recovery_confirmed", said);
      // One person started it: the wait stands only when everyone who can stop it was told.
      else if (!(await kit.toldEach?.(c, "approval_key.pq_recovery_confirmed", said).catch(() => false))) {
        const s = await e.pqLegRecoveryCancel({ by: "Purser: not everyone could be told", recovery_id: id });
        return err(503, s.ok ? "Not every owner and CFO could be told by e-mail, so nothing was started. Ask for it again in a moment." : "Not every owner and CFO could be told by e-mail, and it still waits. Stop it in Settings and ask for it again.");
      }
      return json(200, out);
    }) },
    { method: "POST", path: "/v1/engine/passkey/pq/recovery/{id}/cancel", summary: "Stop a recovery of a post-quantum key that is not used yet (a signed-in owner or CFO after a fresh passkey assertion, with or without an approval key of their own): someone saw one they did not expect. Every owner and CFO is told. Answers { cancelled }; 403 for another caller, 409 when it is not waiting.", need: "read", run: on(async (c, e) => {
      const user = await recoveryPerson(c);
      const id = c.params[0] ?? "";
      if (!RECOVERY_ID.test(id)) return err(404, "no such recovery");
      const out = await e.pqLegRecoveryCancel({ by: await displayName(c, user), recovery_id: id });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "approval_key.pq_recovery_cancelled", { person: user, recovery: id });
      return json(200, out);
    }) },
    { method: "POST", path: "/v1/engine/passkeys/{credential}/revoke", summary: "Stop an approval key (a person signed in with their passkey, after a fresh passkey assertion: x-purser-step-up). Another person's key only while it is in its cooling-off (new, added or recovered): the veto, by an owner or by an approver whose own key is past its cooling-off, never by the key's own person; it also cancels that person's recovery that can still be stopped. One's own key (a lost phone, or a new one in its cooling-off that its person did not make) only while keeping another key past its cooling-off; one's own security key (the second key of high-risk payments) at any time. What the key signed that has not run goes back for a new signature (voided). Every owner and the webhook are told. Answers { revoked, person, mode (veto or own), how, voided, recoveries_cancelled }; 403 for a caller who may not, 404 for no such active key, 409 with the reason when the key may not be stopped so.", need: "read", run: on(async (c, e) => {
      const user = signedIn(c);
      if (c.caller!.via) throw new AuthError(403, "a Google, Microsoft, GitHub or Apple sign-in reads only: sign in with your passkey to stop a key");
      // A fresh passkey assertion, always (a stolen session alone stops nobody's key).
      if (!c.env.sessionSecret || !(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }))) throw new StepUpRequired();
      const keys = (await e.status()).passkeys ?? [];
      const key = keys.find((k) => k.credential_id === c.params[0]);
      // One's own security key (the second key of high-risk payments), when it is lost: at any time, and only one's own.
      const second = key ? undefined : ((await e.status()).security_keys ?? []).find((k) => k.credential_id === c.params[0] && k.person === user);
      if (second) {
        const out = await e.revokeKey({ credential_id: second.credential_id, by: user, mode: "own" });
        if (!out.ok) return err(409, out.reason);
        await kit.tellOwners?.(c, "security_key.removed", { person: user, credential: second.credential_id.slice(0, 12), label: second.label, voided: out.voided.join(" ") || null });
        return json(200, { revoked: second.credential_id, person: user, mode: "own", kind: "security_key", voided: out.voided, recoveries_cancelled: [] });
      }
      if (!key) return err(404, "no active approval key with this id");
      const own = key.person === user;
      if (!own) { const no = vetoRefusal(c.caller!, keys); if (no) throw new AuthError(403, no); }
      const out = await e.revokeKey({ credential_id: key.credential_id, by: user, mode: own ? "own" : "veto" });
      if (!out.ok) return err(409, out.reason);
      // The veto stops that person's recovery too, while it can still be stopped (../recovery.ts).
      const recoveries = !own && key.person && c.env.sql ? await cancelRecoveriesOf(c.env.sql, { tenantId: c.caller!.tenantId, ownerId: key.person, by: user, now: c.now }) : [];
      await kit.tellOwners?.(c, own ? "approval_key.removed" : "approval_key.vetoed", { person: key.person, credential: key.credential_id.slice(0, 12), label: key.label, how: out.how,
        reason: own ? (key.cooling_until ? "stopped in its cooling-off by its own person" : "removed by its own person") : "stopped in its cooling-off", voided: out.voided.join(" ") || null, recoveries_cancelled: recoveries.join(" ") || null });
      return json(200, { revoked: key.credential_id, person: key.person, mode: own ? "own" : "veto", how: out.how, voided: out.voided, recoveries_cancelled: recoveries });
    }) },
    { method: "POST", path: "/v1/engine/policy/second-key", summary: "Propose the CFO's rule for high-risk payments (off by default): { changes: [{ key, to }] } of approval.second_key_eur (an amount or \"\"), approval.second_key_new_payee, approval.second_key_bank_changed, approval.second_key_new_country (on or off). Answers { proposal }, a policy change the CFO approves with Face ID (POST /v1/engine/proposals/{id}/approve); nothing changes before that.", need: "admin", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, z.object({ changes: z.array(z.object({ key: z.string().max(60), to: z.string().max(20) }).strict()).min(1).max(4) }).strict(), 4_000);
      // The signed-in person proposes it, as their passkey is labelled: they never approve it (segregation of duties).
      // And by their user id too (red team round 2, finding B): their own key is refused by id, whatever its label.
      const out = await e.proposeSecondKey(b.changes, await displayName(c, user), user);
      return out.ok ? json(200, { proposal: out.proposal }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/emergency-stop", summary: "The CFO's emergency stop (a session only; the approve scope: the CFO, or an owner of a company with no CFO): { on: true } pulls it, { on: false } lifts it. Answers { proposal }, a policy change the CFO approves with the passkey (POST /v1/engine/proposals/{id}/approve); nothing changes before that, and a key cannot ask. Once approved, nothing of this company is paid: proposals are still filed, but every payment executor refuses when it begins and again immediately before each create at the bank (the rail asks too), the agent pays nothing alone and nothing is sent to the Airwallex sandbox. GET /v1/engine says { emergency_stop: { on, since, proposal_id } }; both directions are in the audit log (policy.changed) and told to every owner. 409 when it already stands as asked.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, EmergencyStop, 1_000);
      // During a platform freeze the stop may be pulled (it only tightens), never lifted.
      if (!b.on && (await kit.frozen?.(c))) return kit.json(503, { error: "the platform is frozen by its operator: the emergency stop can be pulled, not lifted, until the freeze is lifted", code: "platform_frozen" });
      const out = await e.emergencyStop(b.on, await displayName(c, user), user);
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, b.on ? "emergency_stop.requested" : "emergency_stop.lift_requested", { person: user, proposal: out.proposal.id });
      return json(200, { proposal: out.proposal });
    }) },
    { method: "POST", path: "/v1/engine/payment-stop", summary: "Stop all payments, or start them again (a session only). { on: true }: an owner, or whoever may sign, stops every payment at once, with no signature and also before anyone has a signing key; stopping twice is one stop. Answers { stop, already, sent, files, waiting }: sent payments are not called back, nor is a file made for your own bank. { on: false }: only whoever may sign asks; answers { proposal }, a policy change that names exactly this stop and changes nothing until it is approved with the approval passkey (POST /v1/engine/proposals/{id}/approve). Starting again pays nothing by itself. Every owner is told who stopped.", need: "read", run: on(async (c, e) => {
      const user = stopPerson(c);
      const b = await kit.body(c, PaymentStop, 1_000);
      if (b.on) {
        const out = await e.paymentStop({ by: await displayName(c, user), by_id: user });
        if (!out.already) await kit.tellOwners?.(c, "payments.stopped", { person: user, name: out.stop.by, stop: out.stop.id, since: out.stop.at, already_sent: String(out.sent) });
        return json(200, out);
      }
      if (!hasScope(c.caller!.scopes, "approve")) return err(403, "whoever may sign payments starts them again, with their approval passkey");
      if (await kit.frozen?.(c)) return kit.json(503, { error: "the platform is frozen by its operator: payments can be stopped, not started again, until the freeze is lifted", code: "platform_frozen" });
      const st = await e.status();
      if (st.person_stop && !st.passkeys?.length) return kit.json(409, { error: "nobody of this company has an approval passkey yet: make one first, then start payments again with it", code: "no_approval_key" });
      const out = await e.paymentStart(await displayName(c, user), user);
      return out.ok ? json(200, { proposal: out.proposal }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/security-key/start", summary: "Start registering a security key for the signed-in person (a session only): the second key of high-risk payments (USB or NFC, such as a YubiKey), beside their approval passkey, which must exist. Answers the challenge, the user handle, the relying party and the credentials to exclude; the page asks with authenticatorAttachment cross-platform.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const name = await displayName(c, user);
      const s = await e.securityKeyStart({ label: name, person: user, rp: { rpId: c.env.rpId, origin: c.env.origin } });
      return s.ok ? json(200, { challenge: s.challenge, user: { id: s.user_id, name, displayName: name }, rp: { id: c.env.rpId, name: "Purser" }, exclude: s.exclude }) : err(409, s.reason);
    }) },
    { method: "POST", path: "/v1/engine/security-key/finish", summary: "Finish registering the security key (a session only): { credential } as the browser made it; a credential the browser reports as a platform authenticator (Face ID, Touch ID) is refused, and so is one already registered.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, z.object({ credential: Credential }).strict(), 64_000);
      // The security key of high-risk payments is an approval key too: the same list of models (../passkeyAaguid.ts).
      const off = await aaguidRefusal(c, b.credential);
      if (off) {
        await kit.tellOwners?.(c, "approval_key.refused", { person: user, code: off.code, reason: off.message });
        return json(off.status, { error: off.message, code: off.code });
      }
      const out = await e.securityKeyFinish({ label: await displayName(c, user), person: user, credential: b.credential });
      if (out.ok) await kit.tellOwners?.(c, "security_key.added", { person: user, credential: out.credential_id.slice(0, 12) });
      return out.ok ? json(200, { credential_id: out.credential_id }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/approve", summary: "Approve a proposal with the approval passkey (a session only; the approve scope: the CFO, or an owner of a company with no CFO): { terms_sha256, credential } with the passkey's signature over the proposal's challenge. Answers { status, message, settled }: only status approved pays (on the stand-in bank), and settled says paid, booked, archived and fed; a signature over other terms is refused and nothing runs. The key must be the signed-in person's own: another person's, or one with nobody on record, is refused (403 not_your_key) and nothing is stored. A key still in its cooling-off (new or recovered) is refused: 403 cooling_off with cooling_until, nothing paid, told to the owners. A payment of an invoice held as a possible copy of another supplier's is refused before any signature is taken: 409 copy_held; so is one, or a batch with one, whose payee now has another account on file than the terms name: 409 account_differs.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const p = await e.proposal(c.params[0]!);
      if (!p) return err(404, "no proposal");
      const held = await guarded(c, e, "approve", { proposal: p });
      if (held) return held;
      const b = await kit.body(c, Approve, 64_000);
      // A policy change may pull or lift the emergency stop: what it stood at before, to tell every owner when it moves.
      const before = p.kind === "policy_change" ? await e.status() : null;
      const stopBefore = before?.emergency_stop?.on ?? null;
      // A visitor's test company (hands-on demo): the approval is stored and the payment held for the one pay route.
      const out = await e.approve({ proposal_id: c.params[0]!, terms_sha256: b.terms_sha256, credential: b.credential, person: user, ...(b.pq !== undefined ? { pq: b.pq } : {}), ...(c.caller!.tenantId.startsWith("t_try_") ? { hold: true } : {}) });
      const { signature_refused: forged, ...answer } = out;
      // Every answer below is a 200, so the log is told what came of the signature (25 Dec: a refused one was logged as a
      // passkey that verified, and no burst of false signatures was ever seen); and which payment an approval was for.
      if (c.audit) {
        const key = (b.credential as { id?: unknown } | null)?.id;
        c.audit.detail = { ...(c.audit.detail ?? {}), ...(typeof key === "string" && /^[A-Za-z0-9_-]{12,}$/.test(key) ? { credential_id: key.slice(0, 12) } : {}), ...(out.status === "refused" ? {} : { proposal: p.id, signed_for: p.kind, ...(p.kind === "policy_change" ? { loosens: p.loosens !== false } : await marksOf(c.caller!.tenantId, p.payees)) }) };
        if (out.status === "refused") c.audit.refused = forged ? "signature" : "other";
        // Answered from what stands, the signature not looked at: no passkey verified, and no act of this person.
        else if (out.status === "already") c.audit.refused = "unread";
      }
      // A key in its cooling-off (review finding 2): refused with its reason, in the security log (a 403) and told to the owners.
      if (out.code === "cooling_off") {
        await kit.tellOwners?.(c, "approval.refused_cooling_off", { person: c.caller!.user, proposal: c.params[0]!, cooling_until: out.cooling_until ?? null });
        return json(403, { error: out.message, code: "cooling_off", status: "refused", message: out.message, cooling_until: out.cooling_until ?? null });
      }
      // Somebody else's key in this person's session: a 403, so it is in the security log.
      if (out.code === "not_your_key") return json(403, { error: out.message, code: "not_your_key", status: "refused", message: out.message });
      // Held as a possible copy of another supplier's invoice, a bill its supplier collects itself, or a payee whose account on file changed: a conflict to settle first, not a refused signature.
      if (out.code === "copy_held" || out.code === "supplier_collects" || out.code === "account_differs") return json(409, { error: out.message, code: out.code, status: "refused", message: out.message });
      if (kit.approved && c.caller!.tenantId.startsWith("t_try_")) await kit.approved(c, out).catch(() => undefined);
      // 30 Nov (layer 4): the confirmation of what was signed goes to the company's alert targets, not in the answer only.
      // With the CFO's cancel window set (cooldown_until), a confirmation that reached no one holds the payment (item 2).
      if (out.confirmation && kit.confirmed) await kit.confirmed(c, out.confirmation, out.cooldown_until ?? null).catch(() => undefined);
      // The signature verified: this key was used, counted once the confirmation above is out. Not in a visitor's test company, whose passkey lives an hour.
      if (!c.caller!.tenantId.startsWith("t_try_") && out.status !== "refused" && out.status !== "already" && typeof b.credential.id === "string") await kit.approvalKeyUsed?.(c, { keyId: b.credential.id.slice(0, 200), person: user, proposal: c.params[0]!, kind: p.kind === "policy_change" ? "policy" : "approval" });
      if (stopBefore !== null) {
        const after = await e.status();
        const now = after.emergency_stop ?? null;
        // A person's stop this signature ended (src/policy/personStop.ts).
        if (before?.person_stop && after.person_stop?.id !== before.person_stop.id) await kit.tellOwners?.(c, "payments.started", { person: c.caller!.user, proposal: c.params[0]!, stop: before.person_stop.id });
        if (now && now.on !== stopBefore) await kit.tellOwners?.(c, now.on ? "emergency_stop.on" : "emergency_stop.lifted", { person: c.caller!.user, proposal: c.params[0]!, since: now.since });
        // Any other policy the CFO signed is told to every owner, and counts as the pilot's step "policy set"
        // (../pilotProgress.ts); the emergency stop has its own notice above. Whether it loosens the policy is the engine's
        // reading (src/engine/host.ts onlyTightens), for Sentinel Guard: a rule that only got tighter is no alarm.
        // One that waits a day or for a second person says so, and when (src/policy/loosenWait.ts).
        else if (out.status === "approved" && out.cooldown_until) {
          // Whoever can stop it must hear of it: a wait nobody could be told of ends here, and the old rule stays.
          const told = kit.toldOwners ? await kit.toldOwners(c, "policy.waits", { person: c.caller!.user, proposal: c.params[0]!, starts_at: out.cooldown_until, asked_by: c.caller!.user }).catch(() => false) : false;
          if (!told) {
            const s = await e.policyWaitStop({ proposal_id: c.params[0]!, by: "Purser: nobody could be told", by_id: "purser" });
            return json(503, { error: s.ok ? "Nobody could be told that this rule gets less strict, so nothing was changed. Ask for it again in a moment." : "Nobody could be told that this rule gets less strict, and it still waits. Stop it in Settings, Security, and ask for it again.", code: "not_told" });
          }
        } else if (out.status === "approved") await kit.tellOwners?.(c, "policy.signed", { person: c.caller!.user, proposal: c.params[0]!, less_strict: p.loosens === false ? "no" : "yes" });
      }
      return json(200, answer);
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/cancel", summary: "Cancel an approved payment before it is paid (a session only; the approve scope: the CFO, or an owner of a company with no CFO), typically in the CFO's cancel window after the confirmation on another channel showed terms you did not mean. A batch is cancelled with its lines, also one that still waits for its signature: it and its payments are then SUPERSEDED (proposal.superseded in the audit log) and its invoices are ready to pay again. Answers { cancelled }; an approved proposal is closed for good (NEEDS_REAPPROVAL), proposal.cancelled is in the audit log, and every owner is told. 409 with the reason when it is neither (paid, running, a single payment never approved, one payment of a batch, already cancelled). A key cannot cancel.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const was = await e.proposal(c.params[0]!);
      if (!was) return err(404, "no proposal");
      const out = await e.cancel(c.params[0]!, await displayName(c, user));
      if (!out.ok) return err(409, out.reason);
      // Every owner hears of an approved payment that will not go out; a batch nobody signed was never on its way.
      if (was.status !== "PENDING_APPROVAL") await kit.tellOwners?.(c, "payment.cancelled", { person: user, proposal: c.params[0]!, cancelled: out.cancelled.join(" ") });
      return json(200, { cancelled: out.cancelled });
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/lines/{line}/remove", summary: "Take one payment out of a batch that waits for its signature (a session only; the approve scope: the CFO, or an owner of a company with no CFO): { credential }, the person's own approval passkey over the challenge the batch's proposal gives for that line (removals). It pays and approves nothing: the batch is closed, the line's invoice can be paid on its own later, always with a signature, and the other payments wait as a new batch with a new hash. Answers { removed, proposal }, the new batch or null when nothing is left; batch.line_removed is in the audit log and every owner is told. 404 no such batch in this company; 409 not_a_batch, not_waiting (signed, sent, closed or past its time), not_in_batch, may_be_paid; 403 bad_signature, not_your_key, cooling_off. A key or an agent cannot.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c), id = c.params[0]!, line = c.params[1]!;
      const p = await e.proposal(id);
      if (!p) return err(404, "no proposal");
      // Sentinel Guard's stops only: a bill its supplier corrected may be taken out, and is signed by nobody here.
      const g = kit.guard ? await kit.guard(c, "approve", p) : null;
      if (g) return json(g.status, { error: g.error, code: g.code });
      const b = await kit.body(c, RemoveLine, 32_000);
      const out = await e.removeLine({ batch_id: id, line, credential: b.credential, person: user });
      if (!out.ok) {
        if (out.code === "cooling_off") await kit.tellOwners?.(c, "approval.refused_cooling_off", { person: user, proposal: id, cooling_until: out.cooling_until ?? null });
        const status = out.code === "not_found" ? 404 : ["bad_signature", "not_your_key", "cooling_off"].includes(out.code) ? 403 : 409;
        return json(status, { error: out.reason, code: out.code, ...(out.cooling_until ? { cooling_until: out.cooling_until } : {}) });
      }
      await kit.tellOwners?.(c, "batch.line_removed", { person: user, proposal: id, line, next: out.proposal?.id ?? null });
      return json(200, { removed: out.removed, proposal: out.proposal });
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/release", summary: "Release an approved payment held because the confirmation of what was signed reached no alert target (a session only, with a fresh passkey check in x-purser-step-up; the approve scope: the CFO, or an owner of a company with no CFO). It is then paid when its cancel window ends, at once when that has passed, every check asked again. Answers { released, status, settled }; payment.hold_released is in the audit log and every owner is told. 409 with the reason when it is not held or a channel is still being told. A key cannot release.", need: "approve", run: on(async (c, e) => {
      const user = signedIn(c);
      const rp = await e.proposal(c.params[0]!);
      if (!rp) return err(404, "no proposal");
      const held = await guarded(c, e, "release", { proposal: rp });
      if (held) return held;
      const out = await e.releaseHold({ proposal_id: c.params[0]!, by: await displayName(c, user) });
      if (!out.ok) return err(409, out.reason);
      await kit.tellOwners?.(c, "payment.hold_released", { person: user, proposal: c.params[0]! });
      // Its window over: paid now. Still in it: the object's alarm pays it when it ends.
      const due = !out.cooldown_until || Date.parse(out.cooldown_until) <= Date.now();
      const paid = due ? await e.retry(c.params[0]!) : null;
      return json(200, { released: c.params[0]!, status: paid ? paid.status : "waits_in_window", settled: paid?.settled ?? null, ...(out.cooldown_until ? { cooldown_until: out.cooldown_until } : {}) });
    }) },
    { method: "GET", path: "/v1/engine/policy/security", summary: "The company's Security settings area (X-PLAN-098, X-PLAN-099): its limits per agent, card and payee, four eyes, cooling-off, the post-quantum leg, the call-back, the second person for a loosening, the name check at the payee's bank and an unusual amount, and (only for a company that has co-signers) the bank key that opens only with them, and the rule by which invoices that come by mail are paid by themselves (ap.self_pay, with self_pay: on, when it was signed and how much of today is used; own_mail: the mail domains Purser takes for the company's own), each an existing CFO policy key with its label, unit, bounds and value as it stands. { groups: [{ id, settings: [{ key, label, unit, kind, choices?, min?, max?, value }] }], second_person_eur, cosigners: { count, currency, tiers: [{ above, sign }], stands } | null }.", need: "read", run: on(async (c, e) => {
      const s = await e.securitySettings();
      // Which mail domains Purser takes for the company's own: where it knows none, nothing that comes by mail is paid by itself.
      return json(200, s.self_pay && c.env.sql ? { ...s, self_pay: { ...s.self_pay, own_mail: await ownMail(c.env.sql, c.caller!.tenantId, s.self_pay.own) } } : s);
    }) },
    { method: "POST", path: "/v1/engine/policy/security", summary: "Change the Security settings (a signed-in person with a fresh passkey check; never a key): { changes: [{ key, to }] } of the area's keys only. What tightens applies at once and is audited (policy.changed, tightened_at_once). The limit an agent pays alone (ap.alone_eur) counts only once signed: any change of it is a policy change for the CFO's passkey. What loosens needs a fresh passkey assertion (x-purser-step-up; the sign-in alone does not count) and then goes as a policy change the CFO signs with the passkey over its exact terms; above approval.policy_sod_eur a second person signs too, and whoever asked never approves it. Every change is told to every owner. Answers { applied, proposed, proposal }; 403 step_up_required for a loosening without the fresh assertion (nothing changed), 409 with the reason when refused.", need: "admin", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, SecurityChangeBody, 8_000);
      const fresh = !!c.env.sessionSecret && await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false });
      const out = await e.changeSecurity(b.changes, { by: await displayName(c, user), byId: user, freshPasskey: fresh });
      if (!out.ok) {
        if (out.code === "fresh_passkey_required") throw new StepUpRequired();
        return err(409, out.reason);
      }
      const list = (cs: { key: string; from: string; to: string }[]) => cs.map((x) => `${x.key}: ${x.from || "not set"} -> ${x.to || "not set"}`).join("; ").slice(0, 900) || null;
      if (out.applied.length) await kit.tellOwners?.(c, "security_settings.tightened", { person: user, changes: list(out.applied) });
      if (out.proposal) await kit.tellOwners?.(c, "security_settings.change_proposed", { person: user, proposal: out.proposal.id, changes: list(out.proposed) });
      return json(200, { applied: out.applied, proposed: out.proposed, proposal: out.proposal, ...(out.not_kept ? { not_kept: out.not_kept } : {}) });
    }) },
    { method: "POST", path: "/v1/engine/policy/cooldown", summary: "Propose the CFO's cancel window (off by default): { minutes } of 0, 5, 10, 15 or 30. With it set, an approved payment waits that long before it is paid, so the CFO can read the confirmation sent to the company's alert targets and cancel it (POST /v1/engine/proposals/{id}/cancel). Answers { proposal }, a policy change the CFO approves with the passkey; nothing changes before that. A session only.", need: "admin", run: on(async (c, e) => {
      const user = signedIn(c);
      const b = await kit.body(c, Cooldown, 1_000);
      const out = await e.proposeCooldown(b.minutes, await displayName(c, user), user);
      return out.ok ? json(200, { proposal: out.proposal }) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/proposals/{id}/retry", summary: "Try again: an approved payment whose execution failed while its payout may be at the bank (its answer was lost, say), or that the executor refused before it began (approved while the emergency stop was on, say), or whose run never began at all, is run once more by the executor's own resume path, every check asked again, which never pays twice; so is an approved payment whose cancel window is over (one still in it answers 409 with until when). { never_left: true } (the payment's page sends it) refuses it while a payout of it may be at the bank, so nothing is ever sent after an answer that did not come; one whose time passed needs a new signature. Answers { status: retried, message, settled } with where things stand; 409 with the engine's reason when there is nothing to retry (paid, never approved, refused, or failed before anything was sent: that payment is closed, and its invoice is filed and signed again).", need: "admin", run: on(async (c, e) => {
      if (!(await e.proposal(c.params[0]!))) return err(404, "no proposal");
      const neverLeft = c.req.headers.get("content-type") ? (await kit.body(c, Retry, 200)).never_left : false;
      const out = await e.retry(c.params[0]!, { neverLeft });
      return out.status === "retried" ? json(200, out) : err(409, out.message);
    }) },
    // Purser Cloud's Airwallex actions (src/engine/awxActions.ts): each at the Airwallex sandbox when the admin's switch
    // and the daily caps allow it, else on the simulated bank, labelled. Test money either way; every payment still
    // waits for the CFO's passkey over its exact terms (POST /v1/engine/proposals/{id}/approve).
    { method: "GET", path: "/v1/engine/airwallex", summary: "Which bank each invoice was planned and paid at (the Airwallex sandbox or the simulated bank, test money either way), with Airwallex's ids: the payee (beneficiary id), the payee's bank check, the quote and conversion for a shortfall, the transfer (id, request_id, status, approval hash), a batch; the caps used today; and the labels of every fallback. { airwallex: { on, why }, caps, invoices, deposits, notes }.", need: "read", run: on(async (_c, e) => json(200, await e.airwallex())) },
    { method: "POST", path: "/v1/engine/invoices/{id}/supplier", summary: "A new supplier from an invoice waiting for one (a session only): { how, street, city, postcode }, how you confirmed the account on a contact you already had. The payee's bank is asked whether the account carries the supplier's name (Airwallex's account verification, or a labelled stand-in), then a payee_add proposal waits for the CFO's passkey; once signed, the supplier is added at the bank (Airwallex: schema, validation, create). Answers { proposal, name_check }; 409 with the reason and the check when it is refused.", need: "admin", run: on(async (c, e) => {
      const user = signedIn(c);
      if (!(await e.invoice(c.params[0]!))) return err(404, "no invoice");
      const b = await kit.body(c, Supplier, 4_000);
      const out = await e.addSupplier(c.params[0]!, { by: await displayName(c, user), how: b.how, address: { street: b.street, city: b.city, postcode: b.postcode } });
      return out.ok ? json(201, out) : json(409, { error: out.reason, name_check: out.name_check });
    }) },
    { method: "POST", path: "/v1/engine/invoices/{id}/practice-supplier", summary: "The new supplier of a sandbox company's own test invoice, put on file by the press of a signed-in person: { how, street, city, postcode }. Only for a published test account at Purser's own test bank, in a company where nobody else can sign; it pays nothing and no signature is asked, because the payment that follows is signed over terms that name this supplier and this account. Anything else: 409 with the reason, and POST /v1/engine/invoices/{id}/supplier is the way.", need: "admin", run: on(async (c, e) => {
      const user = signedIn(c);
      const inv = await e.invoice(c.params[0]!);
      if (!inv) return err(404, "no invoice");
      const b = await kit.body(c, Supplier, 4_000);
      const out = await e.practiceSupplier(c.params[0]!, { by: await displayName(c, user), person: user, how: b.how, address: { street: b.street, city: b.city, postcode: b.postcode } });
      // No signature puts this one on file, so the security log has it from here.
      if (out.ok && c.audit) c.audit.detail = { ...(c.audit.detail ?? {}), signed_for: "payee_add", ...(await marksOf(c.caller!.tenantId, [inv.vendor])) };
      return out.ok ? json(201, out) : json(409, { error: out.reason, name_check: out.name_check });
    }) },
    { method: "POST", path: "/v1/engine/batch", summary: "Pay all approved: { invoice_ids } (1 to 20 ready invoices). Optional: expected, [{ id, currency, total }] as the person saw them; when one of them is another amount now, 409 amount_changed and nothing is filed. Each is planned as on its own (its own exact terms, FX for its shortfall only), then one batch proposal over them waits for one passkey signature over the batch's totals and every line. At the Airwallex sandbox the signed batch runs as one batch transfer. Answers { proposal, planned, not_planned }; 409 when none could be planned. One that may have been paid already, also by a line on the bank's statement, is left out (not_planned): look at the bank first. One that may be the same bill as another invoice of its supplier says so among its line's warnings.", need: "admin", run: on(async (c, e) => {
      const b = await kit.body(c, Batch, 4_000);
      const paused = await guarded(c, e, "batch", { invoices: b.invoice_ids });
      if (paused) return paused;
      // Read once, for all that is asked of them below.
      const asked = await e.invoices({ ids: b.invoice_ids });
      // What the person had in front of them, when the page says it: another amount since is another payment than the one they ticked.
      const now = new Map(asked.map((i) => [i.id, i])), moved = (b.expected ?? []).filter((x) => b.invoice_ids.includes(x.id) && ((i) => !i || i.currency !== x.currency || i.total !== x.total)(now.get(x.id)));
      if (moved.length) return json(409, { error: `${moved.map((x) => `${x.id} ${((i) => (i ? `is ${i.currency} ${i.total} now, not ${x.currency} ${x.total}` : "is not there any more"))(now.get(x.id))}`).join("; ")}: look at the list again; nothing was filed`, code: "amount_changed", changed: moved.map((x) => x.id) });
      // A pilot company's test-money caps (../pilot.ts): over one, nothing is filed.
      if (c.env.sql) await pilotPrecheck(c.env.sql, c.caller!.tenantId, asked.map((i) => i.total), c.now);
      // One of which a payment may be out goes in no batch: a person looks at the bank first, and decides on its own page. The payment day
      // asks the same function. The engine's own guard stands behind this; it does not know what an earlier copy of its ledger lost.
      const maybe = c.db ? await mayBeOut(c.db, asked) : new Set<string>(), left = [...maybe].map((id) => ({ id, reason: MAYBE_PAID }));
      const ids = b.invoice_ids.filter((id) => !maybe.has(id));
      if (!ids.length) return json(409, { error: `${left.map((x) => x.id).join(", ")}: ${MAYBE_PAID}; nothing was filed`, code: "maybe_paid", not_planned: left });
      const out = await e.proposeBatch(ids);
      return out.ok ? json(201, { ...out, not_planned: [...left, ...out.not_planned], proposal: await earlierSaid(c, e, out.proposal) }) : json(409, { error: out.reason, not_planned: [...left, ...(out.not_planned ?? [])] });
    }) },
    { method: "POST", path: "/v1/engine/deposit", summary: "Money in (a session only): { amount } up to 500.00 USD, a deposit on the bank's simulation into the company's USD account (the Airwallex sandbox's deposit simulation, or the simulated bank), recorded once and booked as a payment that names no invoice (held in suspense). Test money. Answers { deposit_id, status, amount, currency, settled }.", need: "admin", run: on(async (c, e) => {
      signedIn(c);
      const b = await kit.body(c, DepositIn, 1_000);
      const cents = Math.round(Number(b.amount) * 100);
      if (!(cents > 0 && cents <= 50_000)) return err(400, "an amount above 0.00 and at most 500.00");
      const out = await e.depositIn({ amountCents: cents, reference: `PURSER-IN-${Date.now().toString(36).toUpperCase()}`, payer: "Test customer (simulation)" });
      return out.ok ? json(201, out) : err(409, out.reason);
    }) },
    { method: "POST", path: "/v1/engine/sync", summary: "Follow the payments, book them, archive and feed the read model again; safe to repeat. Answers where things stand (ledger_entries, vault_added, fed, error).", need: "admin", run: on(async (_c, e) => json(200, await e.sync())) },
    { method: "GET", path: "/v1/engine/events", summary: "What the engine did, oldest first: ?after=<seq>&limit=<1 to 200>; { items, next }, where next is the seq to ask after. ?after=now: no items, only where to begin, for a page that follows what it is about to ask for. An event carries a short list of fields, never a bank account. 429 slow_down with retry_ms past 2 reads a second per company.", need: "read", run: on(async (c, e) => {
      if (c.url.searchParams.get("after") === "now") return json(200, { items: [], next: await e.newestEvent() });
      const after = whole(c, "after", 0, Number.MAX_SAFE_INTEGER, 0), limit = whole(c, "limit", 1, 200, 100);
      try { return json(200, await e.events(after, limit)); } catch (x) {
        if (x instanceof SlowDown) return json(429, { error: x.message, code: "slow_down", retry_ms: x.retryMs });
        throw x;
      }
    }) },
    { method: "GET", path: "/v1/engine/vault", summary: "The files of the company's archive as its indexes list them: { files: [{ path, kind, bytes, sha256, added_at }] }.", need: "read", run: on(async (_c, e) => json(200, { files: await e.vaultFiles() })) },
    { method: "GET", path: "/v1/engine/keylog", summary: "Key transparency (docs/security/key-transparency.md): the company's approver-key log, every approval key ever enrolled, replaced or revoked and what authorised it, as the engine verified it. { on, state (off, ok, or the alarm: fork, rollback, tampered, bad_head), log_id (blinded), public_keys { ed25519, ml_dsa_65 }, head (the signed tree head: Ed25519 + ML-DSA-65), keys (each with can_approve: these are all the keys that can approve for the company), unlogged (approval keys in the database that the log does not hold: they approve nothing), problems, entries, consistency, inclusion }. ?from=<size> adds the consistency proof from the head of that size a client saw before; ?credential=<id> the inclusion proof of that key's enrolment. purser-client/keylog checks all of it on the client's side. Reads only; this company's log only.", need: "read", run: on(async (c, e) => {
      const from = c.url.searchParams.has("from") ? whole(c, "from", 0, 1_000_000, 0) : undefined;
      const credential = c.url.searchParams.get("credential") ?? undefined;
      if (credential !== undefined && !/^[A-Za-z0-9_-]{8,400}$/.test(credential)) throw new BadRequest("credential is a passkey's credential id (base64url)");
      return json(200, await e.keyLog({ ...(from !== undefined ? { from } : {}), ...(credential ? { credential } : {}) }));
    }) },
    { method: "GET", path: "/v1/engine/approval-log", summary: "The approval log (docs/security/approval-log.md): every decision on a payment (approved, refused, a first of two signatures, too late, or paid by code within the CFO's limit) in an append-only Merkle log. { on, state (off, ok, or what is wrong: fork, rollback, bad_head, tampered, left_out; it never stops or allows a payment), log_id (blinded), public_keys { ed25519, ml_dsa_65 }, head (signed with Ed25519 + ML-DSA-65), entries (each { entry, key, leaf, subject, by, payment, mine: signed with the caller's own key, signature: verified, code, typed or unsigned, why }; the newest, or from ?after= on, ?limit= up to 500), next, consistency, inclusion, not_logged (payments with a stored signature that no entry stands for) }. ?from=<size> adds the consistency proof from the head of that size a client saw before; ?entry=<i> an inclusion proof, ?proofs=1 each entry's passkey answer (assertion) and the text of each signed list (batches, by its hash). purser-client/approval-log checks it on the client's side. Reads only; this company's log only.", need: "read", run: on(async (c, e) => {
      const n = (k: string, min: number, max: number) => (c.url.searchParams.has(k) ? { [k]: whole(c, k, min, max, min) } : {});
      return json(200, await e.approvalLog({ ...n("from", 0, 1_000_000), ...n("after", 0, 1_000_000), ...n("limit", 1, 500), ...n("entry", 0, 1_000_000), proofs: c.url.searchParams.get("proofs") === "1", me: c.caller?.user ?? null }));
    }) },
    { method: "GET", path: "/v1/engine/vault/file", summary: "One file of the archive, ?path= as the list gives it; 404 for a path the archive's index does not list.", need: "read", run: on(async (c, e) => {
      const path = c.url.searchParams.get("path") ?? "";
      const bytes = path && path.length <= 1000 ? await e.vaultFile(path) : null;
      if (!bytes) return err(404, "no file");
      const name = path.slice(path.lastIndexOf("/") + 1).replace(/[^\w.-]+/g, "_");
      const type = FILE_TYPES[name.slice(name.lastIndexOf(".") + 1).toLowerCase()] ?? "application/octet-stream";
      return new Response(new Uint8Array(bytes), { status: 200, headers: { "content-type": type, "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
    { method: "POST", path: "/v1/engine/shadow", summary: "Shadow mode, the back-test: past paid supplier invoices as a CSV body (Content-Type: text/csv, at most 2 MB; the columns and their variants: docs/shadow/README.md) replayed oldest first through Purser's checks under the company's CFO policy in force: for each row what Purser would have done (paid alone within the limit, sent to the CFO, held for a person) and why, and a summary (duplicates, IBAN changes, amounts above usual, totals by outcome). ?alone_limit=<EUR amount> or none sets the limit for this replay only. Answers { report }; ?format=md or html answers the report as a page. Code only: no model, no rail, nothing written. A file it cannot read: 400 with the line. Test money only.", need: "read", run: on(async (c, e) => {
      const format = c.url.searchParams.get("format") ?? "json";
      if (!["json", "md", "html"].includes(format)) throw new BadRequest("format is json, md or html");
      const limit = c.url.searchParams.get("alone_limit");
      if (limit !== null && limit !== "none" && !/^\d{1,9}\.\d{2}$/.test(limit)) throw new BadRequest("alone_limit is an amount in EUR like 2000.00, or none");
      if (!kit.text) return err(404, "no such route");
      // The company's own past invoices: not before its agreement is recorded (../pilotAgreement.ts).
      if (c.env.sql) await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      const csv = await kit.text(c, ["text/csv", "text/plain"], SHADOW_BODY_MAX_BYTES);
      const out = await e.shadow(csv, limit === null ? {} : { aloneLimit: limit === "none" ? null : limit });
      if (!out.ok) return err(400, out.reason);
      if (format === "json") return json(200, { report: out.report });
      const page = format === "md" ? shadowMarkdown(out.report) : shadowHtml(out.report);
      return new Response(page, { status: 200, headers: { "content-type": format === "md" ? "text/markdown; charset=utf-8" : "text/html; charset=utf-8", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    }) },
    // camt.053 reconciliation (src/payouts/statementRecon.ts). need "read" lets the request in; the handler then admits
    // only an owner (admin: an owner's session or an admin key) or the approver (approve: the CFO, or an owner of a
    // company with no CFO), before a byte of the body is read. The company is the caller's own: the engine is chosen by
    // c.caller.tenantId, and every query runs on that company's ledger alone.
    { method: "POST", path: "/v1/engine/bank-statements", summary: "Import a camt.053 bank statement of the company's own account (Content-Type: application/xml or text/xml, at most 4 MB; the account must be the one bank files are paid from). Each debit is matched to a bank file payout that was FILED only on the exact EndToEndId, amount, currency and creditor IBAN: booked, pending, returned (with its reason), or flagged for a person (amount_mismatch, currency_mismatch, iban_mismatch, unknown_end_to_end_id, duplicate_booking, return_reversed, conflicting_restatement, booked_before_file); the importer (the signed-in person, or the key) is named on every audit row. Answers { statement: { statement_sha256, msg_id, again, lines, counts, ... } }; the same statement again answers again: true and records nothing. It only records and flags: no money moves, no file is resent, no payout or terms change. An owner or the approver only; 400 with the reason for a statement it cannot read (a DOCTYPE, an entity, a bad amount) or of another account. 403 agreement_missing while the company's signed pilot agreement is not recorded, unless Purser already made a bank file for it. Test money only: no bank is called.", need: "read", run: on(async (c, e) => {
      const who = c.caller!;
      if (!who.scopes.has("admin") && !who.scopes.has("approve")) return err(403, "only an owner or the approver imports a bank statement");
      if (!kit.text) return err(404, "no such route");
      // Before the company's agreement is recorded (../pilotAgreement.ts) only a company with a bank file already made
      // brings its statement in: that payment is finished by nothing else, and it can come back later. The engine says so.
      const closed = c.env.sql ? await ownInvoicesRefusal(c.env.sql, c.caller!.tenantId, c.now) : null;
      const xml = await kit.text(c, ["application/xml", "text/xml"], BANK_STATEMENT_BODY_MAX_BYTES);
      // Who imports it, on every audit row: the signed-in person, or the key (an admin key keeps its own id).
      const out = await e.importBankStatement(xml, who.kind === "session" ? { kind: "session", id: who.user ?? who.principal } : { kind: "key", id: who.principal }, closed !== null);
      if (closed && !out.ok && out.code === "no_bank_file") throw closed;
      // Read. Who may not ask for a sync (the CFO) gets it here, as after an upload; its failure never unsays the import.
      if (out.ok && !who.scopes.has("admin")) await e.sync().catch(() => undefined);
      return out.ok ? json(200, { statement: out.import }) : err(400, `${out.code}: ${out.reason}`);
    }) },
    { method: "GET", path: "/v1/payments/{id}/evidence", summary: "One agent payment's (a proposal's id, its invoice's or its transfer's) or agent card purchase's (its transaction id) dispute evidence pack, purser.dispute-evidence/v1 (docs/evidence-for-disputes.md): the mandate (the CFO's passkey signature over the exact terms with their hash and WebAuthn assertion, or the policy limit in force), what the agent did (payee, amount as a decimal string, currency, time, rail, request id), the checks code ran with their verdicts and row hashes, the intent commitment of each agent run behind it (never the prompt), and the audit-chain position; signed with the company's audit key, Ed25519 and ML-DSA. Answers { evidence }; check it offline with npm run verify-evidence. The company's own payments only (another company's answers 404); 409 when no key can sign it, when the approval on record does not stand (its signature, or the limit it was paid within), when the ledger does not match its latest signed audit checkpoint, or when its signed terms hold an unsalted hash of the payee's account (a bank file payment), which no pack carries. Read only. Test money only.", need: "read", run: on(async (c, e) => {
      const a = await e.evidence(c.params[0]!);
      if (!a) return err(404, "no payment");
      return "refused" in a ? err(409, a.refused) : json(200, { evidence: a.evidence });
    }) },
    { method: "POST", path: "/v1/payments/{id}/evidence/reveal", summary: "The same dispute evidence pack with each agent run's intent opened: the salt and the prompt exactly as sent to the model (already redacted and minimised), which the verifier checks against the signed commitment. A signed-in owner after a fresh passkey assertion only, never a key or another role; every owner is told first, and when they cannot be told nothing is revealed (503). 404 for a payment the company does not hold; 409 when no agent run committed an intent, or its prompt was erased, and for every reason the pack itself is refused: the approval on record does not stand, or the ledger does not match its latest signed audit checkpoint. Answers { evidence }. Test money only.", need: "admin", run: on(async (c, e) => {
      const user = await revealOwner(c);
      const a = await e.evidenceReveal(c.params[0]!);
      if (!a) return err(404, "no payment");
      if ("refused" in a) return err(409, a.refused);
      // Every owner is told before anything is answered; when they cannot be, nothing is revealed (fail closed).
      const told = kit.toldOwners ? await kit.toldOwners(c, "evidence.revealed", { person: user, payment: c.params[0]!.slice(0, 120), runs: a.evidence.reveal?.map((r) => r.run_id).join(",").slice(0, 400) ?? null }).catch(() => false) : false;
      if (!told) return err(503, "every owner is told of a reveal, and they could not be told now: nothing was revealed; try again later");
      return json(200, { evidence: a.evidence });
    }) },
  ];
}
