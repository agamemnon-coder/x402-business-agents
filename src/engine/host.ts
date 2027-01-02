// One company's engine as a small set of actions on a ledger handle. The same class runs in the Node tests (on
// better-sqlite3) and in a Durable Object (on its own SQLite, through src/db/doSql.ts): it takes the ledger and its
// outside world as arguments and holds no state of its own beyond the order of its actions. Every call it makes is the
// engine's own, unchanged: the inbox reads and checks an upload (src/ap/inbox.ts), the payment is filed for approval
// (src/ap/pay.ts), a passkey signs the exact terms (src/passkey), the executor pays on the rails it is handed
// (src/executors), then the payment is followed, booked (src/ledger/feed.ts) and archived (src/vault).
//
// What the host adds is small: one action at a time, the passkey's confirmation (a signed-in person is the confirmation
// a person gives on a runner, for a company's first key; a later key needs an active key's endorsement, a second owner
// or a recovery, then cools off: passkeyFinish), and what a page needs to show of an invoice, a proposal and the events.
//
// It has no payables folder: the ledger must have its own document store (src/ap/docStore.ts useDocStore) before a
// host is made over it, so no file is ever written.
import { DocUnopenable } from "../db/ledgerSeal.js";
import { accountMark, AccountsHeld, isMarked, sameAccount } from "../db/accountMark.js";
import { openColumn } from "../db/sealedColumns.js";
import type Anthropic from "@anthropic-ai/sdk";
import { measuredSwiftFeesCents, seedTreasury, treasuryState } from "../agents/euroBill.js";
import { cashCheck, type CashView } from "../ap/cashCheck.js";
import { ledgerHistory, useCompany } from "../ap/checks.js";
import { isOwnBill, ownCheckStands, ownDebit, recheckOwnBills, type OwnDebit } from "../ap/ownBills.js";
import { feeReserveCents } from "../policy/treasury.js";
import { feeReserveFor } from "../payouts/plan.js";
import { readIsAi } from "../lib/aiMark.js";
import { isEml } from "../lib/mailFile.js";
import { toCents } from "../lib/money.js";
import { besideInReading } from "../ap/oneAccount.js";
import { besideIban, SECOND_ACCOUNT_FINDING, secondAccountWords } from "../lib/oneIban.js";
import { limitRule, payableAccount, statusOf, type Finding } from "../ap/checkerCore.js";
import type { NoteBehind } from "../ap/review.js";
import { supplierChecks } from "../ap/passedChecks.js";
import { CFO_FINDINGS } from "../policy/simulate.js";
import { aloneLimit, fxMarkupLimitBps, getSetting, setSetting } from "../world/settings.js";
import { setSystemDefaultAloneLimit, TRIAL_DEFAULT_LABEL } from "../policy/aloneLimit.js";
import { applyCompanyDefaults, type CompanyDefaults } from "../policy/companyDefaults.js";
import { acceptCreditNote, creditCounts, creditUnverified } from "../ap/credits.js";
import { creditNamed, creditNow, heldByCredit, type CreditNamed } from "../ap/fraudFacts.js";
import { actionsFor } from "../ap/detail.js";
import { bookable, SEEDED_PAID_REASON, vatIdCountry } from "../ap/books.js";
import { bookedLines, bookingChanges, changeBooking, firstLines, type BookedLine, type BookingLineInput, type BookingView } from "../ap/changeBooking.js";
import { docStoreOf, readDoc } from "../ap/docStore.js";
import { checkedWords } from "../ap/checkedWords.js";
import { decideQuarantined, mayRelease, purgeQuarantine, quarantinedFiles, released, toRelease, type Carry } from "../ap/fileQuarantine.js";
import { refusalOf, type FileRefusal } from "../lib/fileRefusal.js";
import { holdAsked, type HoldAsked } from "../ap/holdClearance.js";
import { checkHeldAgain, clearPossibleDuplicate, clearReasons, correctReading, debitAsked, holdClearRefusal, ingestDocument, nothingSent, recheckUnsent, releaseCloneMatch, releaseDirectDebit, unreadYet, type IncomingDocument, type IngestOptions, type IngestResult, type LeftOut } from "../ap/inbox.js";
import { correctionOf, correctionState, correctionView, wasCorrected, type CorrectFirst } from "../ap/correct.js";
import type { CorrectionFields } from "../lib/correctionFields.js";
import { billsWithDiscount, discountNow, discountOf, type PrintedDiscount } from "../ap/printedDiscount.js";
import { checkWaits, findingsTold, keepNotRead, nextRead, notReadYet, READ_AGAIN_MS } from "../ap/notRead.js";
import { directDebitRefusal, directDebitWarnings, heldBills, heldThrough, latestNotice, type Held } from "../policy/debitHold.js";
import { DIRECT_DEBIT_SAYS } from "../policy/directDebit.js";
import { deviceBoundOn, deviceBoundRefusal, keysThatMayApprove } from "../policy/deviceBound.js";
import { LAST_DEVICE_BOUND_KEY, SYNCED_VOUCHES_NOT } from "../policy/deviceBoundWords.js";
import { creditWarnings } from "../policy/creditHold.js";
import { cloneHoldRefusal, cloneHoldWarnings, holdsNaming, openCloneHolds } from "../policy/cloneHold.js";
import { paidElsewhereSql } from "../policy/paidOutside.js";
import { actOutside, outsideView, type OutsideAct, type OutsideResult, type OutsideView } from "../ap/paidElsewhere.js";
import { createHash, randomBytes } from "node:crypto";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { askPayeeBankAgain, vopOn, vopProviderFromNames, vopStanding, type VopProvider, type VopStanding, vopRefusal } from "../policy/vop.js";
import { CHECKER_ENDED } from "../lib/holdClear.js";
import { rejectionWords } from "../lib/holdWords.js";
import { earlyPayer, namingIndex, namingInvoices, payApInvoice, rejectApInvoice, syncPayments, type AloneDeclined, type PaidAlone } from "../ap/pay.js";
import type { EarlyPayer } from "../ap/payerAgent.js";
import type { Asker } from "../ap/read.js";
import { statementTextView, statementView, type SheetView, type StatementView } from "../statement/ledger.js";
import { finderRun, type FinderResult } from "../finder/ledger.js";
import { endedMonth, monthEndLook, monthEndNow, monthEndPackage, monthEndPress, type MonthEndDesk } from "./monthEnd.js";
import { MonthEndRefused, type MonthEndView } from "../accounting/monthEnd.js";
import { caseOf } from "../ap/caseLedger.js";
import type { CaseView } from "../ap/caseWords.js";
import { toWorkOut, workOut, type CaseDesk } from "./casework.js";
import { addPurchaseOrder, closePurchaseOrder, importPurchaseOrdersCsv, linkByPerson, linkedView, unlinkByPerson, orderVendor, ordersMayBeOf, PO_IMPORT_MAX_ROWS, PoRefused, purchaseOrders, recordReceipt, type PurchaseOrderView } from "../ap/purchaseOrders.js";
import { scanName, type ScanName } from "../ap/scanName.js";
import { apInvoice, apInvoices, nextApId, setStatus, type ApInvoiceRow } from "../ap/store.js";
import { NOT_IN_FULL } from "../ap/textBounds.js";
import { opinionKept, type OpinionKept } from "../ap/textOpinion.js";
import { invoiceKey } from "../lib/invoiceKey.js";
import { keptSender } from "../lib/mailAuth.js";
import { SELF_PAY_KEY, selfPayDutch } from "../policy/selfPayRule.js";
import { selfPayMark } from "../policy/selfPayInForce.js";
import { noteSelfPaid, noteSelfWaits, mayStillPay, selfPaidBy, startedItself, selfPaidView, selfPayRefusal, selfPayState, startSelfPay, whyDeclined, type SelfPayAnswer, type SelfPayAsk, type SelfPayState, type SelfPayWhy } from "./selfPay.js";
import { batchCard, batchFacts, describeTerms, stopsLifted, documentFacts, firstScreenFacts, isPayablesPayment, payablesFacts, type BatchCard } from "../approve/client.js";
import { nearSuppliers } from "../policy/fraudCore.js";
import { audit, verifyAuditChain } from "../audit/log.js";
import { proofOutline, proofRows, type OutlineAnswer, type ProofPeriod, type RowsAnswer } from "../audit/proofPeriod.js";
import { checkpointHealth, CheckpointConfigError, type CheckpointHealth } from "../audit/checkpointer.js";
import { buildDisputePack, EvidenceRefusal, revealIntent, type EvidenceAnswer } from "../evidence/disputePack.js";
import type { DB } from "../db/open.js";
import { execute, type Rails } from "../executors/index.js";
import { closedThrough, postingDay, verifyLedger } from "../ledger/core.js";
import { syncLedger } from "../ledger/feed.js";
import { fromCents } from "../lib/money.js";
import { confirmPasskey, activePasskey, openEnrolment, openWindow, passkeyById, pendingPasskeys } from "../passkey/ledger.js";
import { stoppedKeys, stoppedModelRefusal, stoppedModels, type ModelStopped } from "../passkey/modelStatus.js";
import { sealRefusal } from "../passkey/seal.js";
import { takeCounter } from "../passkey/counter.js";
import { FORGED_FAILURES } from "../passkey/failures.js";
import { processAssertion, processRegistration, type InboxItem } from "../passkey/process.js";
import { finishSecurityKey, securityKeyById, startSecurityKey } from "../passkey/securityKey.js";
import { vouchText } from "../airwallex/gatewayProof.js";
import { logEnrolment, logRevocation } from "../keylog/hooks.js";
import { revokeLegRow, revokeLegsOfPasskey } from "../passkey/pqLegRevoke.js";
import { cancelLegRecovery, confirmLegRecovery, endLegRecoveriesAgain, openLegRecovery, requestLegRecovery, usableLegRecovery, type AloneWord, type OpenRecovery } from "../passkey/pqLegRecovery.js";
import { activeLegOf, activeLegs, checkPqLeg, CLASSICAL_LABEL, finishPqLeg, hybridPolicyOf, legLabel, legRefusal, legWraps, pqAsked, pqLargeOffer, pqRequired, recordPqAssertion, revokePqLeg, startPqLeg, type PqLegFinished } from "../passkey/pqLeg.js";
import { markDemoLedger } from "../passkey/pqLegGuard.js";
import { fourEyes, splitWarning } from "../policy/fourEyes.js";
import { ensureSecondKeyTables, factorsByPerson, SECOND_KEY_KEYS, secondKeyMessage, secondKeyReasons } from "../policy/secondKey.js";
import { proposePolicyChange } from "../executors/policyChange.js";
import { changeSecuritySettings, securityArea, type SecurityArea, type SecurityChange } from "../policy/securitySettings.js";
import type { MoneySli } from "../ops/moneySli.js";
import { coolingRefusal } from "../policy/payeeCooling.js";
import { policyValue, halt } from "../policy/rules.js";
import { haltWords, STOP_KEY, stopState, type StopState } from "../policy/emergencyStop.js";
import { blockedApprovals, CANNOT_RUN_AS_SIGNED, isBlocked, lastBlock, neverAnew } from "../policy/blocked.js";
import { accountOf, sameHolder, signerOf } from "../policy/samePeople.js";
import { sendBack } from "../policy/sendBack.js";
import { payoutUnderWay } from "../policy/signedApproval.js";
import { adoptableRow, adoptionRefused } from "../payouts/adoptable.js";
import { rowConflict } from "../payouts/rowConflict.js";
import { anyThrown, copyLinks, thrownFileWarnings, type CopyLinks } from "../ap/billFamily.js";
import { secureTimes } from "../time/secureClock.js";
import { confirmPolicyWait, openPolicyWaits, policyWaitOf, policyWaitRefusal, WAIT_STOPPED, waitingChanges, type AskedWait, type PolicyWait, type SecondPerson } from "../policy/loosenWait.js";
import { sodChanges } from "../policy/policySod.js";
import { proposeViaRefusal, withRequester, type ProposeVia } from "./requestedBy.js";
import { approvalRule, challengeFor, verifyApprovalSignature } from "../passkey/webauthn.js";
import { spcRequestOf, spcTermsOf, type SpcRequest } from "../passkey/spc.js";
import { browserConfirmRequired } from "../policy/browserConfirmed.js";
import { findingLine, phonePhrases, spacedWords, t } from "../ui/i18n.js";
import { syncVault, type YearIndex } from "../vault/build.js";
import { closedPeriods, invoiceDocs, receipts } from "../vault/data.js";
import { yearIndexPath } from "../vault/layout.js";
import { sha256, type VaultSink } from "../vault/sink.js";
import { actionBudget, type ClaudeAccess } from "./budget.js";
import { publicEvent, type EngineEvent, type EventRow } from "./events.js";
import { invoicePdf } from "./invoicePdf.js";
import { copyInputs, copyRangeRefusal, copyVat, type CopyVat, heldByChecks, PRACTICE } from "../lib/practiceCopy.js";
import { sandboxEml, sandboxPdf, senderAuthOf } from "./sandboxDocs.js";
import { fileNameOf, totalOf, type SandboxInvoice } from "../sandbox/generator.js";
import { endAgreed, openAgreed, recordedAsAgreed, startAgreed, type AgreedStart } from "../policy/agreedStart.js";
import { practiceLimitInForce, switchPracticeLimitOff, switchPracticeLimitOn } from "../policy/practiceAlone.js";
import { oneCouldSign, onlyTheirKeys, oneSigns, recordOneSigns, stillOne, type TestSupplier } from "../policy/testSupplier.js";
import { PRACTICE_MADE, practiceFirst, practiceNowIfSigned, recordPracticeMade, recordPracticePlanned, recordTestPlanned } from "../policy/practiceNow.js";
/** An A2A task's document key (cloud/src/a2aCounterparty.ts): a2a-<task id>, printed into its PDF (./sandboxDocs.ts). */
const A2A_DOC_KEY = /^a2a-tsk_[0-9a-f]{32}$/;
import { BILL_TO_SAMPLE, CASH_COMMITTED, CASH_SAMPLE, CLEAN, CLEAN_SAMPLE, checkCompose, PAID_ORIGINAL, PAID_SAMPLE, rowOf, sampleLater, samplePdf, sampleShift, SEEDED_SUPPLIERS, supplierKey, type ComposeInput, type InvoiceFields, type ComposeRefusal, type Sample, type SupplierOnFile } from "./tryWorld.js";
import { ibanSha } from "../agents/invoice.js";
import { accountKey, type BankDetails } from "../payouts/routes.js";
import { canonicalTerms, sha256Hex, termsHash, type Terms } from "../lib/terms.js";
import { proofBundle } from "./proofBundle.js";
import { BANK_FILE_FORMAT, BANK_FILE_KIND, bankFileOf, begunWithoutFile, type BankFileTerms } from "../payouts/bankFile.js";
import { ownBankWords, type BankAnswer, type FlaggedLine } from "../lib/ownBankWords.js";
import { laterPaymentRefusal, NOT_NOTED, outsideOf } from "../payouts/outside.js";
import { payeesUnreadable } from "../policy/payeeAtBank.js";
import { unmatchedWarning, type UnmatchedLine } from "../payouts/unmatchedLines.js";
import { fileToThrow, throwAwayFile } from "../payouts/thrownAway.js";
import { bankFileFacts, clearOwnBankCheck, FILE_READ_EVENT, fileMaybeBooked, fileReadRefusal, fileWarning, givesBack, openFlags, ownAccountView, ownBankState, reopens, setOwnAccount, type OwnAccountView, type OwnBankState } from "../payouts/ownBank.js";
import type { ProofBundle } from "../proof/bundle.js";
import { recordsPdf } from "./recordsPdf.js";
import { paymentDossier, type PaymentDossier } from "../dossier/dossier.js";
import { dossierPdf } from "../dossier/pdf.js";
import { parseShadowCsv } from "../shadow/csv.js";
import { shadowPolicyOf } from "../shadow/policy.js";
import { replayShadow, type ShadowReport } from "../shadow/replay.js";
import { importBankStatement, type ImportBy, type ImportResult } from "../payouts/statementRecon.js";
import { beginExecution, cancelApproved, closeAsStale, onlyTightens, pastExpiry, signedExpiry } from "../policy/approvals.js";
import { withdrawBatch } from "../policy/batch.js";
import { BATCH_KIND, batchLinesOf, openBatchOf } from "../policy/batchLines.js";
import { isAloneAgent } from "../lib/aloneAgents.js";
import { batchRemovalSha256 } from "../policy/batch.js";
import { accountDiffers } from "../policy/accountOnFile.js";
import { frozenPayee, frozenPayees, guardHoldRefusal, guardKeys, isGuardKey, pausedAgents, payeeKey, setAgentPause, setPayeeFreeze } from "../policy/guardHold.js";
import { payeeNamesOf } from "../policy/payeeNames.js";
import { PERSON_STOP_KEY, setPersonStop, standingPersonStop, stopReach, type PersonStop } from "../policy/personStop.js";
import { activeAlarmPause, ALARM_PAUSE_TRIGGERS, armAlarmPause, liftAlarmPauseByOwner, type AlarmPause, type AlarmTrigger } from "../policy/alarmPause.js";
import type { PasskeyProof } from "../guard/undo.js";
import { signedNote, type SignedNote } from "../policy/signedNote.js";
import { cancelWindowOf, confirmationOf, confirmationText, COOLDOWN_CHOICES, COOLDOWN_KEY, cooldownMinutes, cooldownRefusal, dueAfterWindow, signedBatchOf, waitingInWindow } from "../policy/cooldown.js";
import { resumeInterrupted } from "../policy/saga.js";
import { allStandAt, standsAt, whereItStands } from "../payouts/atBank.js";
import { keepSigned, sentUnread } from "../payouts/sentBeforeRestore.js";
import { closeDone, settleLeft, unsettled } from "../executors/settleLeft.js";
import { aloneFrom, assignException, differenceSha256, dueAt, ExceptionRefused, openExceptions, overdueExceptions, resolveAlone, resolveException, severityOf, type Severity } from "../finance/exceptions.js";
import { draftsLeft, finishDrafts, type DraftRails } from "../executors/batchDrafts.js";
import { batchNamed } from "../payouts/openBatches.js";
import { foundOpen, openPayouts, reconcileOpenPayouts, type OpenReconciliation, type PayoutFilter } from "../payouts/reconcileOpen.js";
import type { AdoptRail } from "../payouts/webhookAdopt.js";
import { cloudCancelHow, type ConfirmationMessage } from "../policy/confirmText.js";
import { batchesFor } from "../cloudsync/client.js";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { addedAccount, checkPayeeAddName, checkThenProposePayeeAdd, filePracticePayee, recordPayeeAddVerification, requestPayeeAddForInvoice, unreadAccountTold } from "../ap/vendors.js";
import { BatchRefused, payApInvoices } from "../ap/batchPay.js";
import { FakePayeeNames, STAND_IN_LABEL, type PayeeNameVerifier } from "../airwallex/payeeName.js";
import { matchReceipt } from "../agents/receivables.js";
import { markSecureTimeUnavailable, SECURE_TIME_UNAVAILABLE_IN_ENGINE } from "../time/secureClock.js";
import { addFoundPhone, addSupplierContact, CALLBACK_OUTCOMES, callbackTask, ensureCallbackTables, finderRefusal, openCallbackTask, PrintedOnBill, recordCallbackOutcome, standingConfirmation, statementToSign, unreachableFor, type CallbackOutcome, type CallbackTask, callbackRefusal } from "../policy/callbackVerify.js";
import { accountTokens } from "../ap/accountToken.js";
import { maskedReading } from "../ap/public.js";
import { strayLines } from "../ap/strayLines.js";
import type { Peer } from "../ap/supplierQuestion.js";
import { invoicesNaming, type PersonFound } from "../ap/personSearch.js";
import { contactPerson, eraseContactPerson, type ContactErasure, type ContactPerson } from "../policy/callbackVerify.js";
import { type AccountDenied, accountDenied, BILL_CALL_STAYS, billCallsNaming, billCallToSign, billNumberRefusal, recordBillCall, recordWithdrawal, withdrawToSign } from "../policy/billCall.js";
import { accountById, assertionTaken, billCallOf, billCalls, billCallView, callbackQueue, phoneOnFileFor, callbackTaskView, changeOfAccount, contactView, signedSha256, takeAssertion, type BillCalls, type BillCallView, type CallbackQueue, type CallbackTaskView, type ContactView } from "./callbacks.js";
export type { BillCalls, BillCallView, CallbackQueue, CallbackTaskView, ContactView } from "./callbacks.js";
import { useNotaryGenesis } from "../notary/policyChain.js";
import { recordNotaryRevocations } from "../notary/guard.js";
import { useNotaryLinkFromEnv } from "../notary/client.js";
import { payeeOnFile, type PayeeOnFile } from "./payeeOnFile.js";

/** The reader that always takes the parser: no model is asked, and the invoice says it was read by the parser. */
export const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no model is asked: the parser reads" }) } as Asker;

/** What an action hands the payables agents (task A6): whether they run, and their client within the action's budget (null: code decides, labelled). */
interface ActionAgents { on: boolean; client: Anthropic | null }

export interface EngineDeps {
  /** The company's ledger, with its own document store (useDocStore). */
  db: DB;
  reader: Asker;
  /** The payment rails: the stand-in bank on test money (src/engine/standInBank.ts). */
  rails: Rails;
  /** Called after an action that used the rails (the seed, a filed payment, an executed one): the host of a stand-in bank saves it here. */
  afterMoney?: () => void;
  /** Puts what the ledger holds now on disk (a Durable Object writes behind): asked before a document is opened once more. */
  keep?: () => Promise<void>;
  /** The passkey's relying party: the deployment's host name and origin. */
  rp: { rpId: string; origin: string };
  company: { name: string; lang: "en" | "nl"; /** Where it is established, from its identity check; absent: not known. */ country?: string };
  /** Purser Cloud's id of this company: what an owner's passkey proof must name to lift the alarm pause. Absent: nothing is lifted that way. */
  tenantId?: string;
  /** Where the archive is written; null: nothing is archived. */
  vault: VaultSink | null;
  /** Brings the cloud's read model up to the ledger (src/engine/feed.ts); null: nothing is fed. */
  feed: ((db: DB, now: Date) => Promise<unknown>) | null;
  now?: () => Date;
  /** Why nothing may be paid now, or null: a pilot past its last day (cloud/src/pilotWindow.ts pilotOver). Asked before a retry and a resume begin a payment. */
  over?: () => Promise<string | null>;
  /**
   * The other owners and CFOs with a passkey, now or within the last day, by the Cloud's id, `person` left out (cloud/src/
   * deciders.ts otherDeciders). Absent (a runner): nobody knows, so a loosening gets no waiting time.
   */
  others?: (person: string | null) => Promise<string[]>;
  /** Whether this person decides here, with every passkey they have, for a day or longer (cloud/src/deciders.ts askedBefore). Absent: nobody who asks counts as a second person. */
  decidesLong?: (person: string) => Promise<boolean>;
  /** Keeps, outside this ledger, which rule pays invoices by themselves now (src/policy/selfPayInForce.ts selfPayMark): a ledger put back from a backup never brings an older one back. Throws when it could not be kept. */
  keepSelfPay?: (mark: string) => Promise<void>;
  /** The bank a payment to this payee is planned at now (cloud/src/engine/awxWire.ts); absent: nobody knows, so no practice payment goes out at once. */
  planBank?: (beneficiaryId: string) => "simulated" | "airwallex";
  /** The bank the company is on now. */
  bankNow?: () => "simulated" | "airwallex";
  /**
   * The bank a new supplier would be added at if it were asked for now (src/airwallex/routedRail.ts supplierBank), which only
   * the switches know: bankNow is the bank of the action under way, and outside one it is always the simulated one. Absent: bankNow.
   */
  supplierBank?: () => Promise<"simulated" | "airwallex">;
  /** The hands-on demo's sample invoices (cloud/src/engine/samples.gen.ts); absent: none. */
  samples?: readonly Sample[];
  /** At most this many documents in the company's ledger, whatever route brings them (8 for a try company); absent: no limit. */
  maxDocuments?: number;
  /**
   * Claude under caps (src/engine/budget.ts): each action that may ask Claude reserves its ceiling first, reads within
   * it, and settles to what it cost; refused, the parser reads and a claude.capped row says why. Absent: `reader` reads.
   */
  claude?: ClaudeAccess;
  /**
   * Whether Pay asks Claude for the advisory review note beside the proposal (default true). The hands-on demo says no
   * (speed, 12 Nov): code writes the note, and the Payer agent's own reason is already on the screen.
   */
  reviewNoteOnPay?: boolean;
  /**
   * The Payer, early (speed, 13 Nov): once an invoice is filed ready to pay, the Payer proposes in the background, and Pay
   * uses that answer when its plan is the same case (startEarlyPayer). Default false; the cloud's Worker turns it on.
   */
  earlyPayer?: boolean;
  /** 1 Jan 2027: held invoices are worked out beside everything else (./casework.ts). Absent: nobody does. */
  casework?: boolean;
  /** How long Pay waits for an early Payer that is under way on this very invoice before it runs its own (takeEarlyPayer). Default: EARLY_PAYER_WAIT_MS. */
  earlyPayerWaitMs?: number;
  /**
   * The hands-on demo (try-fixes, 13 Nov): the test company starts with one invoice already paid, the PDF of the sample
   * keyed `paid` (a supplier's earlier invoice), so the two duplicate samples meet a paid original and are caught.
   * Filed through the inbox with the parser (no model), then marked paid before the visitor arrived: no money moved
   * for it on the simulated bank, and the audit row says so. Default false; only a try company turns it on.
   */
  seedPaid?: boolean;
  /**
   * Who asks the payee's bank whether a new supplier's account carries its name (Purser Cloud: Airwallex's
   * verify_account through the gateway, falling back to the labelled stand-in). Absent: the stand-in, labelled
   * "stand-in, test world: no bank was asked" wherever its answer is shown.
   */
  payeeVerifier?: () => PayeeNameVerifier;
  /**
   * This company's FX limit (basis points over the market's current rate a locked quote may cost), written by the seed
   * as its setting fx.max_markup_bps. Absent: FX_QUOTE_MAX_MARKUP_BPS. Only a try company sets it (TRY_FX_QUOTE_MAX_MARKUP_BPS).
   */
  fxMarkupBps?: number;
  /**
   * The CFO's limit an agent may pay a supplier invoice alone up to (owner, 16 Nov), written by the seed as the company's
   * setting ap.alone_eur, labelled in the record as a system default the CFO did not sign (src/policy/aloneLimit.ts).
   * Absent: none unless the CFO signs one, and the CFO signs every invoice. Only a try company sets it (TRY_ALONE_LIMIT).
   */
  aloneLimit?: { currency: "EUR"; amount: string; /** A trial's own limit (cloud/src/try/pilotFive.ts): its own label in the record. */ trial?: true };
  /**
   * The policy this company starts with, written by the seed where it has no value yet and labelled in the record
   * (src/policy/companyDefaults.ts, 30 Nov): Purser Cloud's secure defaults for a real company (a 10-minute cancel
   * window), or the hands-on demo's own values for a /try test company. Absent: the rules' own defaults only.
   */
  companyDefaults?: CompanyDefaults;
  /**
   * The public demo's company (a /try visitor's test company), decided by its engine from the tenant id alone
   * (src/policy/companyDefaults.ts isDemoCompany): its first passkey does not switch the post-quantum requirement on
   * (src/passkey/pqLegGuard.ts markDemoLedger, X-PLAN-029). Absent or false: a real company.
   */
  demoCompany?: boolean;
  /**
   * Every person's approval here is held for the one pay route (paySigned): the hands-on demo's /try companies, whose
   * approve always holds (cloud/src/engine/routes.ts). A restart's resume then never begins an APPROVED proposal, even
   * one approved before approvals were marked as held (engine_held_for_pay); it still finishes one left EXECUTING.
   */
  approvalsHeldForPay?: boolean;
  /**
   * This company's genesis pins of its notary policy (src/notary/policyChain.ts): Purser Cloud's Worker hands this
   * company's own entry of PURSER_NOTARY_GENESIS_BY_TENANT (notaryGenesisFor). Absent or null: none. Never read from the
   * process's environment, which every company in the isolate shares.
   */
  notaryGenesis?: string[] | null;
  /**
   * Where the post-quantum notary link is configured (src/notary/linkSetup.ts: PURSER_NOTARY_LINK_SEED and _PINS):
   * this host's environment unless given. Configured, the engine's co-signature asks and, where it is an executor
   * (PURSER_BANK_KEY_EXECUTOR), its bank-key releases go over the link (src/notary/client.ts useNotaryLinkFromEnv); a
   * half or malformed configuration refuses every notary call (the payment waits). Not configured: HTTPS, as before.
   * The link is Purser's own identity, the same for every company of the host, like the executor's identity.
   */
  notaryLinkEnv?: NodeJS.ProcessEnv;
  /**
   * A sandbox company of Purser Cloud (the pilot sandbox, cloud/src/pilot.ts): an invoice whose IBAN is not one of the
   * published test IBANs is blocked as it is filed (finding sandbox_real_iban; it is never payable), and is never added
   * as a supplier. Absent (every other company): as before. freeEurCents: the free test euros its first day starts with
   * at the made-up bank (src/config/practice.ts).
   */
  sandbox?: { ibanAllowed(iban: string): boolean; freeEurCents?: number };
}

/** Why a sandbox company's invoice is blocked: its IBAN is not a published test IBAN. */
export const SANDBOX_REAL_IBAN = "the bank account on this invoice is not one of the published test IBANs: a sandbox company pays test IBANs only, so this invoice is blocked and is never paid";

/**
 * What a restart's resume did (EngineHost.resume, open item A of docs/security/approval-resilience.md): each proposal it
 * ran and what became of it; what is still unfinished afterwards (stuck: the Durable Object tries again later); the
 * approved payments waiting in their cancel window, with when it ends (the object's alarm pays them then); and the
 * follow-up, books and archive after the run, when anything ran.
 */
export interface ResumeReport {
  resumed: { id: string; outcome: string }[];
  stuck: string[];
  waiting: { proposal_id: string; not_before: string }[];
  settled: Settled | null;
}

/** What an upload, a sample or a composed invoice answers. */
/** A file the malware scan refused, as a page shows it: `reason` names the sentence (src/lib/fileRefusal.ts FILE_REFUSED). EXPIRED: its time ended before anybody decided. */
export interface StoppedFile {
  id: string; filename: string; from: string; reason: FileRefusal; bytes: number; received_at: string;
  status: "HELD" | "KEPT" | "DELETED" | "RELEASED" | "EXPIRED"; deleted_on: string; may_let_in: boolean;
  decided_by: string | null; decided_at: string | null; note: string | null; invoice_id: string | null;
}
export interface UploadResult {
  kind: string; sha256: string; invoice: InvoiceView | null;
  /** How many invoices the upload filed (an e-mail's attachments each); absent on an older engine: one at most. */
  filed?: number;
  /** 1 Jan 2027: those invoices, by their id; a copy of one that was here already is not among them. */
  filed_ids?: string[];
  /** 24 Dec 2026, an e-mail only: how many of its files are invoices here (one filed before counts), and which were not filed, each with a code. */
  /** beside (1 Jan 2027): how many other files were attached that are never opened, such as a Word file. */
  mail?: { brought: number; left: LeftOut[]; beside?: number; /** Its files that were here already: the invoice each has. */ had?: string[] };
  /**
   * 17 Nov: an invoice ready to pay inside the agent's limit: its financial context and code's cash check (src/ap/cashCheck.ts),
   * read from the company's ledger and bank now. outcome hold: the agent does not pay it alone, and nothing is sent.
   */
  cash?: CashView;
}

export interface ProposalView {
  id: string;
  kind: string;
  status: string;
  terms_sha256: string;
  /** While it waits: when its time is over, as its terms say. Its invoices are free again at the first sync after that. */
  expires_at?: string;
  /** What the passkey signs: the WebAuthn challenge of exactly these terms. */
  challenge: string;
  /** The details in these terms were read from the invoice by a model (src/lib/aiMark.ts readIsAi): the approval screens say so. */
  read_by_ai?: true;
  /** Once a person signed it: what the payment's note shows (src/policy/signedNote.ts). Absent when code approved it, or nobody yet. */
  signed_note?: SignedNote;
  /** Every payee name in these terms, as written there and on file, a batch's lines included; empty when they pay nobody. */
  payees: string[];
  /** While it waits: a payment above this many euros also takes the post-quantum key's signature (src/policy/pqLarge.ts), asked (`required`) once the company has such a key, offered until then. */
  pq_large?: { above: string; required: boolean };
  /** Sentinel Guard froze a payee of these terms, by its name or its account (src/policy/guardHold.ts): it is not signed or paid until an owner undoes that. */
  payee_frozen?: true;
  /** What the phone's approval page shows of the terms, in the company's language. */
  facts: [string, string][];
  /** What the phone's approval page warns about (a payee that is not the supplier, an amount that is not on the invoice). */
  warnings: string[];
  /** The same facts and warnings in the other language, for a reader who does not read the company's. Absent when they are the same. */
  other_language?: { lang: "en" | "nl"; facts: [string, string][]; warnings: string[]; batch_card?: BatchCard };
  /**
   * A batch only: every line with its payee, amount and account, and the total per currency, from the signed terms, and at
   * each line what Purser warns about for that payment. `problem`: why it cannot be signed; no page then offers a button.
   */
  batch_card?: BatchCard;
  /**
   * A high-risk payment (src/policy/secondKey.ts), while it waits: why, what the page says, which security keys may sign
   * (their credential ids, for allowCredentials), and which of the two keys have signed these terms so far.
   */
  second_key?: { reasons: string[]; message: string; security_keys: string[]; signed: { passkey: boolean; security_key: boolean };
    /** Each person with a key in: the passkey they signed with (null while only their security key is in), whether their security key is in, their
     *  active approval passkeys (so a page can tell its reader from a colleague), and what is left for them, in words. Absent when nobody has. */
    people?: { passkey: string | null; security_key: boolean; passkeys: string[]; message: string }[];
    /** The sentence for a person with neither key in; there only when somebody has one in. */ message_new?: string };
  /** The approval keys that signed these terms while another person's signature is still needed (four eyes); absent when none did. */
  cosigned_by?: string[];
  /** While it waits for a signature: one person is not enough for it (src/policy/fourEyes.ts), so a page can say so before the first one signs. */
  needs_two?: true;
  /** 28 Dec 2026: a new supplier with a word to read beyond what every new supplier's terms say: no page goes on to the passkey by itself. */
  read_first?: true;
  /** The signed batch this payment is a line of: it runs, is held and is let go with it. */
  batch?: string;
  /** The waiting batch this payment is in: it is signed or cancelled only as that batch, never on its own. */
  in_batch?: string;
  /** Signed, and refused by a check before it began: which one (src/policy/blocked.ts). Nothing was paid on it. */
  blocked?: { check: string; /** The batch at Airwallex that has its bill, and that this ledger does not hold (src/payouts/openBatches.ts). */ in_batch?: string };
  /** While it waits for a signature: signed now, it goes out at once, a practice payment on the made-up bank (src/policy/practiceNow.ts). */
  practice_now?: true;
  /** An invoice it pays is held as a possible copy of another supplier's: nobody can sign it until an owner decides (approve refuses, 409). */
  copy_held?: true;
  /** An invoice it pays is collected by its supplier itself (src/policy/debitHold.ts): nobody can sign it until a person releases it (approve refuses, 409). */
  supplier_collects?: true;
  /** While it waits: the payee's account on file is another than the one in these terms (src/policy/accountOnFile.ts): nobody can sign it (approve refuses, 409). */
  account_differs?: true;
  /** A waiting batch only: for each line, the challenge a passkey signs to take that line out (EngineHost.removeLine). */
  removals?: { line: string; challenge: string }[];
  /**
   * Secure Payment Confirmation (src/passkey/spc.ts), while it waits: what the browser's own dialog must show for these
   * terms (payee, total, instrument with our icon), from the signed terms, and `required` when the company refuses a plain
   * passkey signature for it (approval.browser_confirmed_eur). The engine checks what the browser signed against the terms.
   */
  spc?: SpcRequest & { required?: true };
  /**
   * A policy change only: whether it loosens the policy (any change that src/policy/loosens.ts counts as loosening, or
   * terms that cannot be read). Sentinel Guard's gate (cloud/src/guard.ts guardGate) lets a tightening one through
   * always, and holds a loosening one to its active require_step_up.
   */
  loosens?: boolean;
  /**
   * An approved payment that did not go through, and what a person can do about it (22 Dec 2026, the payment's page).
   * `by`: a person's passkey signature, or Purser's code within the limit to pay alone; `check`: which check refused it.
   *   not_started  approved, and its run never began (the bank could not be read, say): nothing left; try again
   *   stopped      a check refused it before it began (`why`): nothing left; try again once the cause is gone
   *   dead         a check refused it that these signed terms can never pass (`why`): cancel it, sign a new one
   *   expired      its time to pay passed: nothing left; a new signature
   *   unknown      the bank's answer never came: it may have been paid, so it is looked up, never sent again from the page
   *   mismatch     the bank holds a payout under its request id that is not exactly these terms: a person decides
   * Absent for every other payment (paid, waiting, in its window, held for its confirmation, a line of a batch).
   */
  again?: PaymentAgain;
}

/** Why a line was not taken out of a batch (EngineHost.removeLine). */
export type RemoveLineRefusal = "not_found" | "not_a_batch" | "not_waiting" | "not_in_batch" | "may_be_paid" | "bad_signature" | "not_your_key" | "cooling_off";

export interface PaymentAgain { state: "not_started" | "stopped" | "dead" | "expired" | "unknown" | "mismatch" | "at_bank" | "refused_there"; by?: "person" | "code"; check?: string; why?: string }

/** The kinds that pay: only these are tried again. */
const PAYS = new Set(["invoice_payment", "supplier_payment", "payment_batch"]);

/**
 * One check's finding, in the engine's words, with the evidence that triggered it (14 Nov, owner: /try shows why, big
 * and first): the earlier invoice a copy matches (`earlier`, from `of` or `twin_of`), and for possible fraud the signals
 * with what the invoice asks beside what is on file.
 */
/**
 * The confirmation of an approval in the CFO's cancel window (security review item 2, 30 Nov): awaiting until the cloud
 * says whether it reached an alert target; delivered; held (it reached none: not paid when its window ends); released by
 * a person. A payment awaiting or held is never paid by retry.
 */
export interface ConfirmationHold { proposal_id: string; state: "awaiting" | "held"; at: string; reason: string | null }
const CONFIRMATIONS_TABLE = "CREATE TABLE IF NOT EXISTS engine_confirmations (proposal_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('awaiting', 'delivered', 'held', 'released')), at TEXT NOT NULL, reason TEXT, by TEXT)";
/**
 * The approvals stored with hold (the hands-on demo: approve with hold, then paySigned): APPROVED on purpose, never begun
 * by a restart's resume. Written before the approval is, so no crash leaves one unmarked.
 */
const HELD_FOR_PAY_TABLE = "CREATE TABLE IF NOT EXISTS engine_held_for_pay (proposal_id TEXT PRIMARY KEY, at TEXT NOT NULL)";
/** Security keys switched off as the engine opened, and the payments that sent back, until every owner was told (stoppedAtOpen): ids only. */
const STOPPED_UNTOLD = "CREATE TABLE IF NOT EXISTS engine_stopped_untold (id TEXT PRIMARY KEY, what TEXT NOT NULL)";
/** Why a windowed approval found without its confirmation is held: the engine stopped before the confirmation was made. */
export const CONFIRMATION_LOST = "the engine stopped after the approval was stored and before the confirmation of what was signed was sent";
/** Telling an alert channel takes seconds. Still under way after this long, nobody will say how it went: it is held, and a person may let it go. */
export const CONFIRMATION_SILENT_MS = 10 * 60_000;
/** The object's alarm asks again for a payment that may not run yet: while a channel is being told, and past a pilot's last day. */
const TELLING_RECHECK_MS = 60_000, OVER_RECHECK_MS = 3_600_000;
export const CONFIRMATION_SILENT = "whether an alert channel was told what was signed was never recorded";

export interface FindingView {
  level: string; code: string; message: string;
  twin_of?: string;
  /** rejected_before: the invoice a person took in the place of the refused one (src/ap/checkerCore.ts Finding). */
  replaced_by?: string;
  /** An owner looked at this one and carried on (src/ap/holdClearance.ts): it stands as a note. */
  cleared?: true;
  signals?: { code: string; detail: string; asked?: string; on_file?: string }[];
  earlier?: { id: string; vendor: string; invoice_no: string; currency: string; total: string; issue_date: string; paid_at: string | null; status: string; status_words: string };
}

/** One of two invoices with the same number and total, as a page puts them side by side (InvoiceView.same_invoice). */
export interface InvoiceSide {
  id: string; vendor: string; invoice_no: string; currency: string; total: string; issue_date: string; received_at: string; status: string; status_words: string;
  /** The last four of the account the invoice asks to be paid on; empty when none was read. */
  iban_last4: string;
  /** The supplier's active payee on file, by its exact name; null when the company has none. */
  payee: { beneficiary_id: string; iban_last4: string } | null;
}

export interface OrdersView { orders: PurchaseOrderView[]; total: number }
/** What a person records about a purchase order (EngineHost.recordOrder): amounts as text, checked in src/ap/purchaseOrders.ts. */
export type OrderRecord = { person: string } & (
  | { do: "add"; po_no: string; vendor: string; currency: string; amount: string }
  | { do: "receive"; po_no: string; amount: string; seen?: string }
  | { do: "close"; po_no: string }
  | { do: "link"; po_no: string; invoice_id: string }
  | { do: "unlink"; invoice_id: string }
  | { do: "import"; csv: string });
/** A difference between the books and the bank that nobody closed yet, for the people who deal with it. */
export interface ReconExceptionView {
  id: string; area: string; ref: string; ledger: string; outside: string; first_seen: string; times_seen: number;
  severity: Severity; due_at: string; late: boolean; owner: string | null; owner_user: string | null;
  /** When who took it could close it alone, whether that is now, and the hash their passkey signs then (src/finance/exceptions.ts). Only where nobody else can sign: the caller decides. */
  alone_from: string | null; alone_ready: boolean; difference_sha256: string;
}
/** How many purchase orders one company's engine keeps. */
const PO_MAX = 20_000;

/** Which invoices of the list: only these, only what came in from this moment on, none in these states; each narrows it further. */
export interface InvoicesAsked { ids?: readonly string[]; since?: string; without?: readonly string[] }

/** One reading of the ledger, start to end without a pause: a question asked again for every invoice is prepared once. */
function preparedOnce<T>(db: DB, read: () => T): T {
  const own = Object.getOwnPropertyDescriptor(db, "prepare"), real = db.prepare, kept = new Map<string, ReturnType<DB["prepare"]>>();
  db.prepare = ((sql: string) => { let s = kept.get(sql); if (!s) kept.set(sql, s = real.call(db, sql) as ReturnType<DB["prepare"]>); return s; }) as DB["prepare"];
  try { return read(); } finally { if (own) Object.defineProperty(db, "prepare", own); else delete (db as { prepare?: unknown }).prepare; }
}

export interface InvoiceView {
  id: string; status: string; status_words: string; payable: boolean; vendor: string; invoice_no: string; currency: string; total: string; due_date: string; read_by: string;
  /** The invoice's own date and, once paid, when (14 Nov: /try's held answer shows when the earlier copy was paid). */
  issue_date?: string; paid_at?: string | null;
  /** When it came in (14 Nov: /try's finish says how long from upload to paid, from these two). */
  received_at?: string;
  findings: FindingView[];
  /** Somebody called about this very account before and was told it is not theirs (src/policy/billCall.ts): who said it, when, on which bill and who noted it, and whether another owner withdrew that. It only warns. */
  account_denied?: AccountDenied;
  /**
   * 14 Nov (jury): the checks code ran on this invoice that left no finding, so a page lists what was checked, never a
   * fixed list. not_paid_before: a supplier and a number were read and no copy was found; bank_on_file and
   * known_supplier: bank details were read, matched the supplier on file and raised no fraud signal.
   */
  checks_passed?: ("not_paid_before" | "bank_on_file" | "known_supplier")[];
  doc_sha256: string;
  /** 1 Jan 2027: nobody pressed Pay: it was paid by the CFO's own rule (./selfPay.ts). When it was started, and when that rule was signed. */
  self_paid?: { at: string; signed_at: string };
  /** 1 Jan 2027: what the Caseworker worked out of a held invoice (./casework.ts): one step, its facts and its sentence. Absent: nothing, or it is another case by now. */
  case?: CaseView;
  /** 1 Jan 2027: the order a person said this invoice is for, and who; can: whether that can still be taken back (src/ap/purchaseOrders.ts). */
  linked_order?: { po_no: string; by: string; can: boolean };
  /** 30 Dec 2026: what a second opinion on its words came to (src/ap/textOpinion.ts). Absent where nobody is asked, so always on the live product. It is only told: what it holds stands in findings. */
  text_opinion?: OpinionKept;
  proposal: ProposalView | null;
  /**
   * 22 Dec 2026: another supplier's invoice with the same number and total (src/policy/cloneHold.ts, the Checker's
   * finding): this invoice beside each of those, for a person to compare. held: a hold stands on this one, so
   * the executor pays it for no signature until a person decides. Absent when there is none; a rejected one is left out. Read only: what ends a hold is the owner's own act.
   */
  same_invoice?: { held: boolean; mine: InvoiceSide; others: InvoiceSide[] };
  /**
   * Paid from the company's own bank (src/payouts/ownBank.ts), once its file was made: filed (made, not paid), or what the
   * bank's statement says (pending, booked, returned, or check: a person reads the line). Read from the statement lines on
   * record; the invoice's own status and the books do not follow it.
   */
  own_bank?: OwnBankState;
  /**
   * 22 Dec 2026: payments on the company's bank statement without Purser's reference, of this amount to this supplier's
   * account (src/payouts/unmatchedLines.ts): this bill may be paid already, outside Purser. It only tells; absent when there is none.
   */
  unmatched_lines?: UnmatchedLine[];
  /**
   * 16 Nov: the company's limit to pay an invoice alone, and whether this invoice's total is within it (src/ap/checkerCore.ts
   * limitRule); null when the company sets none (the CFO signs every invoice). Within it, Pay lets the agent pay alone
   * when the agents and code's checks say pay (src/ap/pay.ts payAlone).
   */
  alone_limit?: { currency: string; amount: string; within: boolean } | null;
  /**
   * 18 Dec 2026 (the owner: a pilot company must see Purser on its own invoices): a sandbox company's own invoice that is
   * blocked only because its bank account is a real one (finding sandbox_real_iban) carries what Purser would do with it
   * if it were live: pay it alone (within the limit, nothing for the CFO), ask the CFO, hold it for a person, wait for
   * the supplier, or block it, with the finding that decides. It is a reading of the same checks, never an action:
   * the invoice stays blocked and nothing is proposed, signed or paid.
   */
  would?: { route: "pay_alone" | "ask_cfo" | "hold" | "wait" | "block"; code: string | null; reason: string | null; copy?: "amount" | "currency" | null };
  /**
   * The discount the supplier itself prints for paying early (24 Dec 2026; src/ap/printedDiscount.ts), only while it can
   * be taken and never on a held bill. To show: Purser changes no amount for it (`purser_pays_all`: this one Purser pays,
   * in full); `check_first`: the supplier is new.
   */
  printed_discount?: PrintedDiscount & { check_first: boolean; purser_pays_all: boolean };
  /** Beside `would`, on the whole list only (every other answer goes out as it is): the hash of the account it asks to be paid to, so Purser Cloud can set it beside the company's own supplier list (cloud/src/ownInvoice.ts). The engine reads nothing back from that. */
  account_sha256?: string;
  /** The same as a token, which is how the list keeps an account where the company's accounts are not marked (src/ap/accountToken.ts). */
  account_token?: string;
  /**
   * 22 Dec 2026: on an invoice the checks hold, what a person can do (src/lib/holdClear.ts): whether "I checked it, carry
   * on" is theirs to say (clear), the reasons it would be about and their hash, or why not (refusal) and what ends the hold
   * instead (next). Every held invoice can be "not paid" (doNotPay). An act is checked again when it is made.
   */
  hold?: HoldAsked & { refusal: string | null };
  /** 30 Dec 2026: credit notes that still hold this bill though a person refused one, or corrected it so that it names this bill no more: which, and when. */
  credited_by?: { id: string; is: "refused" | "corrected"; at: string }[];
  /**
   * 22 Dec 2026: the supplier says it collects this bill itself, and no person released that: its words, and the latest
   * notice (a release is of exactly that one). Also on an invoice that waits for its signature, where the mail came later.
   * `of`: the notice stands on that other copy of the same bill (blocked as a duplicate, or marked as not to be paid); an
   * owner releases it there, and nothing pays this one before that.
   */
  debit_hold?: { notice: string; says: string; of?: string };
  /** 22 Dec 2026: on a practice copy, the invoice it was made of; on that invoice, its copy (src/lib/practiceCopy.ts). */
  practice_copy?: { of: string } | { id: string };
  /** 23 Dec 2026: a practice invoice Purser made itself (src/policy/practiceNow.ts PRACTICE_MADE), never one a person brought in. */
  practice?: true;
  /**
   * 28 Dec 2026: on an invoice that waits for a new supplier, what putting that supplier on file takes, said before a person
   * starts. test_account: a sandbox company's published test IBAN, behind which there is nobody to call. two_people: the
   * company's rule asks two people to sign it (src/policy/fourEyes.ts). proposal: the request that waits for a signature
   * already. To show only: the routes and the guard decide, as before.
   */
  new_supplier?: { test_account: boolean; two_people: boolean; proposal: ProposalView | null };
  /**
   * 21 Dec 2026 (the pilot in 5 minutes, cloud/src/try/pilotFive.ts): a sandbox company's own invoice shows the last
   * four characters of the account it names, never the whole IBAN, so its visitor knows which invoice is which.
   */
  account_ending?: string;
  /**
   * 24 Dec 2026: on a sandbox company's own bill (blocked for its real account), whether its last check was made against
   * the company's bills as they are now (src/ap/ownBills.ts). Only then may a page say it passed.
   */
  own_checked?: boolean;
  /** Beside it: what says that the supplier collects this bill itself, here or on another copy (`of`), not released; null for nothing. */
  own_debit?: OwnDebit | null;
  /** 24 Dec 2026: whether a person closed it as paid another way, and whether they can (src/ap/paidElsewhere.ts). */
  outside?: OutsideView;
  /** 22 Dec 2026: a credit note, and the number of the invoice it credits ("" when it names none). Its amounts are money owed back: shown and added as a minus, never paid. */
  /** accepted: when a person accepted it (src/ap/credits.ts); can: whether a person can accept it now. */
  /** holds: the bills that wait because of it; refusing it ends none of those waits. */
  credit_note?: { of: string; accepted: string | null; can: boolean; holds?: string[] };
  /**
   * 22 Dec 2026 (src/ap/correct.ts): what a person may do about the reading, and did. can: it may be corrected now; unread:
   * Purser could not read the document and nobody typed it; again: a model may be asked to read it again. fields: each
   * field a person changed, as it was read and as it is now (an account by its last four); times: who corrected it, when.
   */
  /** can: a person may correct it now; first: what makes that possible, where something does (src/ap/correct.ts correctionState). */
  fix?: { can: boolean; first?: CorrectFirst; unread: boolean; again: boolean; fields: { field: string; read: string; now: string }[]; times: { by: string; at: string }[] };
  /** What a correction starts from: the fields as they stand that no other field here carries (never the account). */
  reading?: { subtotal: string; tax: string; bic: string; reference: string };
}

/** What a negotiation agreed, as the hands-on demo's route hands it to the engine (EngineHost.negotiated). */
export interface NegotiatedFacts {
  original_id: string | null; original_invoice_no: string; original_amount: string; agreement_sha256: string; turns: number;
  /** The agreement's canonical JSON (its SHA-256 is agreement_sha256), every signed offer's SHA-256 in order, and the agents' key ids: kept with the proof. */
  agreement?: string; offers?: string[]; keys?: { sourcing: string; supplier: string };
}

/** Whether a payee of these terms is frozen, for a page: where the account cannot be told now, it is shown as frozen (its payment is refused then too). */
const frozenNow = (db: DB, terms: unknown): boolean => { try { return frozenPayee(db, terms) !== null; } catch (e) { if (e instanceof DocUnopenable) return true; throw e; } };

/** Where an invoice waits for a person because of its checks. */
const HELD: ReadonlySet<string> = new Set(["needs_review", "needs_vendor", "blocked"]);

/** An invoice whose reading is kept encrypted and does not open now: it is listed and can be marked as not to be paid, nothing else. */
const UNOPENED: FindingView = { level: "block", code: "reading_unopened", message: "what was read of this invoice is kept encrypted and does not open now: no payment of it is filed until it does. A payment filed before goes by its own signed terms. Its amount and supplier are shown as they were filed" };

/** The checks examine() (src/ap/checkerCore.ts) ran on an invoice that left no finding: InvoiceView.checks_passed. */
const checksPassed = (inv: ApInvoiceRow): NonNullable<InvoiceView["checks_passed"]> => (inv.unopened ? [] : supplierChecks(inv, new Set(inv.findings.map((f) => f.code))));

/** Where things stand after the payments were followed, booked, archived and fed. */
export interface Settled {
  /** After an approval: the invoice's status and its transfer's; null after a plain sync. */
  invoice_status: string | null;
  transfer_status: string | null;
  /** Purser closed this payment's row itself before the bank was called (held_by_purser): the bank refused nothing. */
  never_asked?: true;
  /** The entries the ledger holds now. */
  ledger_entries: number;
  /** The archive's new files, by path. */
  vault_added: string[];
  fed: boolean;
  /** What failed, in the engine's words; null when nothing did. */
  error: string | null;
}

/** A new supplier's bank check as a page shows it. */
export interface NameCheckView { vendor: string; code: string; match: string | null; label: string; checked_at: string; source: "airwallex" | "stand-in" }

export interface VaultFile { path: string; kind: string; bytes: number; sha256: string; added_at: string }

/** The inbox's folder argument. It is never used: the ledger has its own document store (checked when the host is made). */
const NO_FOLDER = "/purser-engine-has-no-folder";
/** Whose each passkey is, by the id the caller (the cloud) gives its person; the host's own table, as feed.ts keeps one. */
const PASSKEY_PEOPLE = "CREATE TABLE IF NOT EXISTS engine_passkey_people (credential_id TEXT PRIMARY KEY, person TEXT NOT NULL)";
/** Who started each registration of an approval key, by the same id: only they finish it (22 Dec 2026). */
const ENROLMENT_PEOPLE = "CREATE TABLE IF NOT EXISTS engine_enrolment_people (window_id TEXT PRIMARY KEY, person TEXT NOT NULL)";
/** The people whose access ended or whose role changed: no approval key for them until the host takes them back (forgetPasskey, admitPasskey; 24 Dec 2026). */
const BARRED_PEOPLE = "CREATE TABLE IF NOT EXISTS engine_barred_people (person TEXT PRIMARY KEY, at TEXT NOT NULL)";
export const BARRED = "this person's access ended or their role does not approve payments: they get no approval key until an owner takes them back";

// The approval key's life (review finding 2, 20 Nov). The first key of a company is enrolled as before: the signed-in
// person is the confirmation. A key added while one is active (another person's, or a replacement) needs more than a
// sign-in: an active approval key's signature over the new key's id and public-key hash (the endorsement), or the
// host's word that a second owner co-signed, or that the person's account was recovered by two platform admins. Such
// a key then waits a cooling-off before it approves anything, so every owner hears of it and can stop it first.
/** How each approval key was authorised and until when it may not approve; the host's own table, as PASSKEY_PEOPLE. */
const PASSKEY_TRUST = "CREATE TABLE IF NOT EXISTS engine_passkey_trust (credential_id TEXT PRIMARY KEY, how TEXT NOT NULL, by TEXT, enrolled_at TEXT NOT NULL, cooling_until TEXT)";
/** The signature by which one approval key let another in, kept for the bank gateway, which checks it itself (cloud/src/engine/proofForGateway.ts). */
export const PASSKEY_VOUCHES = "CREATE TABLE IF NOT EXISTS engine_passkey_vouches (credential_id TEXT PRIMARY KEY, by TEXT NOT NULL, assertion_json TEXT NOT NULL)";
/** The default cooling-off of a key added by replacement, by endorsement or co-signature, or after a recovery. */
export const APPROVAL_KEY_COOLING_OFF_MS = 72 * 3_600_000;
/**
 * How a key was authorised. "restart" (2 Dec): the first key after every earlier approval key of the company was
 * revoked (its approvers erased, say). It is not the company's first key, so it cools off like any other: whoever
 * erased the last approver does not approve on a key of their own at once (docs/security/approver-continuity.md).
 */
export type KeyHow = "first" | "endorsed" | "cosigned" | "recovery" | "restart";
/**
 * How many active approval keys one person may hold in Purser Cloud (2 Dec): their phone, a second device, and a
 * security key kept in the company safe, say. Each signs the same exact terms; each new one is vouched for and cools off.
 */
export const MAX_APPROVAL_KEYS_PER_PERSON = 3;
/** What an active key signs to vouch for a new one: the new key's id and the SHA-256 of its public key (SPKI), and nothing else. */
export function endorsementHash(credentialId: string, spkiSha256: string): string {
  return sha256Hex(vouchText(credentialId, spkiSha256));
}
/** The WebAuthn challenge of that endorsement (base64url of the hash's 32 bytes, as a proposal's challenge is). */
export const endorsementChallenge = (credentialId: string, spkiSha256: string): string => challengeFor(endorsementHash(credentialId, spkiSha256));
export const ENDORSEMENT_REQUIRED = "An approval key is already active in this company: a new one counts only when an active approval key signs for it, or a second owner confirms it with their passkey.";
const HOW_WORDS: Record<KeyHow, string> = { first: "the company's first key", endorsed: "vouched for by an active key", cosigned: "confirmed by a second owner", recovery: "after an account recovery", restart: "the first key after every earlier approval key was removed" };
const credentialIdOf = (c: unknown): string | null => (c && typeof c === "object" && typeof (c as { id?: unknown }).id === "string" ? (c as { id: string }).id : null);

/** A payee on file and what its bank last said about its account (EngineHost.payees). */
export interface PayeeView extends VopStanding { beneficiary_id: string; name: string; iban_last4: string }

/** The answer to a new approval key. */
export type PasskeyFinished =
  | { ok: true; credential_id: string; how: KeyHow; by: string | null; cooling_until: string | null; replaced?: string; voided?: string[] }
  | { ok: false; reason: string; code?: "endorsement_required" | "endorsement_refused"; endorse?: { credential_id: string; spki_sha256: string; challenge: string; keys: string[] } };
/** The invoices a rejection of `invoiceId` would set free: held as its possible copies, or named by their clone finding; sorted. `naming`: the index, where it was made for a whole list. */
function freedBy(db: DB, invoiceId: string, naming?: ReadonlyMap<string, string[]>): string[] {
  return [...new Set([...holdsNaming(db, invoiceId).map((h) => h.invoice_id), ...(naming ? naming.get(invoiceId) ?? [] : namingInvoices(db, invoiceId))])].sort();
}

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 500);
/** A call-back refusal in words: the library's own sentence, or, for what its schema refused, which kind of input it was. */
const callbackWords = (e: unknown): string => (e instanceof Error && e.name === "ZodError" ? "the request does not fit: a fixed outcome code, a contact of a known kind and source, no free text" : message(e));

/** What the phone's approval page shows of these terms, in the company's language, and what it warns about. */
export function termsFacts(terms: Record<string, unknown>, lang: "en" | "nl"): { facts: [string, string][]; warnings: string[]; batch_card?: BatchCard } {
  // The phone page's words come with the page (src/relay/assets.ts ships them as PURSER_PHRASES); here they are the same catalogue's.
  const g = globalThis as { PURSER_PHRASES?: unknown };
  g.PURSER_PHRASES ??= phonePhrases();
  // A bank file's own facts, then what its terms say of the invoice: its total line, and what a person changed in it.
  if (terms.kind === BANK_FILE_KIND) {
    const f = bankFileFacts(terms as unknown as BankFileTerms, lang), d = documentFacts(terms, lang);
    return { facts: [...f.facts, ...d.facts], warnings: [...f.warnings, ...d.warnings] };
  }
  // A batch: its total, its number of payments and every line, read from the terms that are hashed.
  if (terms.kind === BATCH_KIND) { const card = batchCard(terms, lang); return { facts: batchFacts(card, lang), warnings: card.problem ? [card.problem] : [], batch_card: card }; }
  if (!isPayablesPayment(terms)) return otherFacts(terms, lang);
  const p = payablesFacts(terms, lang);
  const facts: [string, string][] = [[t(lang, "ph.amount"), p.amount], ...p.first, ...p.details];
  return { facts: facts.map(([k, v]): [string, string] => [k === t(lang, "ph.bank_fee") ? STAND_IN_FEE[lang] : k, v]), warnings: p.warnings };
}

/**
 * What the terms of every other kind say: a payment's amount and payee first, then the rows the phone page shows for it. A new
 * supplier in the two languages; the rest in the words their own terms and the phone page use. Terms no page can read: nothing,
 * so a kind that pays gets no button (cloud/src/batchCard.ts noSign).
 */
function otherFacts(terms: Record<string, unknown>, lang: "en" | "nl"): { facts: [string, string][]; warnings: string[] } {
  if (terms.kind === "payee_add" || terms.kind === "payee_change") return supplierFacts(terms, lang);
  const f = describeTerms(terms, {});
  if (terms.kind === "policy_change") {
    if (lang === "en") return { facts: f.rows, warnings: f.warnings };
    const lifted = stopsLifted(terms).map(([, v]) => v), nl = stopsLifted(terms, "nl");
    return { facts: f.rows.map((r) => nl[lifted.indexOf(r[1])] ?? [selfPayDutch(r[0]), selfPayDutch(r[1])]), warnings: f.warnings.map((w) => selfPayDutch(LOOSENS_NL(w))) };
  }
  if (terms.kind === "dev_test") return { facts: f.rows, warnings: [] };
  // Agents' new budgets: what the CFO signs as money is their total, as the terms bind it, not the price of one query.
  if (terms.kind === "mandate_replace") {
    const total = f.rows.at(-1)!, sum = typeof terms.total_budget === "string" && terms.total_budget ? total : null;
    return { facts: sum && f.recipient ? [sum, [t(lang, "ph.payee"), f.recipient], ...f.rows.slice(0, -1)] : [], warnings: f.warnings };
  }
  if (!f.approvable || !f.amount || !f.recipient) return { facts: [], warnings: f.warnings };
  const rows = f.rows.filter(([k, v]) => !(k === "Amount" && v === f.amount));
  return { facts: [[f.amountLabel ?? t(lang, "ph.amount"), f.amount], [t(lang, "ph.payee"), f.recipient], ...rows, ...firstScreenFacts(terms).filter(([k]) => !rows.some(([r]) => r === k))], warnings: f.warnings };
}

const LOOSENS_NL = (w: string): string => (w.startsWith("This loosens ") ? `Dit maakt een regel minder streng: ${w.slice(13)}` : "Dit zet functiescheiding uit: één persoon alleen kan daarna het beleid van de CFO versoepelen");
/** Whether these terms are what this SHA-256 covers. */
const hashIs = (terms: unknown, sha: unknown): boolean => { try { return termsHash(terms as Terms) === sha; } catch { return false; } };
/** What a check found on an invoice, in the reader's language where the catalogue has it (the invoice's own page says the same). */
const findingWords = (f: Finding, lang: "en" | "nl"): string => {
  const w = lang === "nl" && f.code === "no_text" && f.detail.includes(NOT_IN_FULL) ? t("nl", "finding.not_in_full") : (lang === "nl" && f.code === "ambiguous_total" && spacedWords("nl", f.detail)) || findingLine(f, lang);
  // The document's own line, which the Dutch words do not carry (src/ui/i18n.ts offerSays).
  const line = lang === "nl" && f.code === "offer_not_invoice" ? /: (".*")\. Check whether/.exec(f.detail)?.[1] : undefined;
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}${line ? `. ${t("nl", "finding.offer_line")}: ${line}` : ""}`;
};

/** The account a new or changed supplier will be paid on, whole: the person compares it with what the supplier told them. */
function supplierFacts(terms: Record<string, unknown>, lang: "en" | "nl"): { facts: [string, string][]; warnings: string[] } {
  const obj = (v: unknown) => (v && typeof v === "object" ? v : {}) as Record<string, unknown>, s = (v: unknown) => (typeof v === "string" ? v : "");
  const b = obj(terms.bank), a = obj(terms.address), v = obj(terms.verification), w = SUPPLIER_WORDS[lang];
  const iban = s(terms.new_iban) || s(terms.iban) || s(b.iban), number = s(b.accountNumber), bic = s(terms.new_bic) || s(terms.bic) || s(b.swiftCode);
  const facts: [string, string][] = [
    [w.supplier, s(terms.vendor)], [w.account, iban ? iban.replace(/(.{4})/g, "$1 ").trim() : number], [w.old, s(terms.old_iban_last4) ? `…${s(terms.old_iban_last4)}` : ""],
    [w.routing, [s(b.routingType) ? `${s(b.routingType).replace(/_/g, " ").toUpperCase()} ${s(b.routingValue)}` : "", bic ? `BIC ${bic}` : ""].filter(Boolean).join(", ")],
    [w.paid_in, [s(b.currency), s(b.method)].filter(Boolean).join(" · ")], [w.address, [s(a.street), [s(a.postcode), s(a.city)].filter(Boolean).join(" ")].filter(Boolean).join(", ")],
    [w.checked, [s(v.by), s(v.how)].filter(Boolean).join(": ")],
  ];
  return { facts: facts.filter(([, x]) => x !== ""), warnings: [w.warn] };
}
const NEAR_WARNING = {
  en: (n: string) => `This name looks like ${n}, a supplier on file. Check that it is another company, with an account of its own`,
  nl: (n: string) => `Deze naam lijkt op ${n}, een leverancier die al is vastgelegd. Controleer of het een ander bedrijf is, met een eigen rekening`,
} as const;
const SUPPLIER_WORDS = {
  en: { supplier: "Supplier", account: "Account", old: "Old account", routing: "Bank code", paid_in: "Paid in", address: "Address", checked: "Confirmed by", warn: "Sign only if this account matches what the supplier told you on a number you already had. Nothing is paid now." },
  nl: { supplier: "Leverancier", account: "Rekening", old: "Oude rekening", routing: "Bankcode", paid_in: "Betaald in", address: "Adres", checked: "Bevestigd door", warn: "Teken alleen als deze rekening klopt met wat de leverancier je zei op een nummer dat je al had. Er wordt nu niets betaald." },
} as const;

/** The phone page's fee label (ph.bank_fee) names Airwallex; the host's bank is the stand-in, so its facts name that instead. */
const STAND_IN_FEE = { en: "Bank fee (stand-in bank, test money)", nl: "Bankkosten (nagebootste bank, testgeld)" } as const;

/**
 * A refused signature in plain words. The engine passes on the WebAuthn library's own sentence when the library
 * refuses (src/passkey/webauthn.ts): a person at the screen reads what was wrong instead, and that nothing was paid.
 * The engine's own refusals (written in our words: "this passkey is not enrolled", "P-0001 expired at ...") stay.
 */
/** The answer to a signature over other terms than the proposal's: the screens show it as it is. */
export const REFUSED_OTHER_TERMS = "This signature is over other terms than the ones on screen. Nothing was paid.";
/** An approval whose request names other terms than the proposal holds: refused before the signature is read. */
export const REFUSED_TERMS_NOT_ON_SCREEN = "The terms sent with this approval are not the ones on screen. Nothing was paid.";
const LIBRARY_REFUSALS: [RegExp, string][] = [
  [/^Unexpected authentication response challenge\b/, REFUSED_OTHER_TERMS],
  [/^Unexpected (authentication response origin|response origin|cross-origin|top origin)\b|^Detected cross-origin\b/, "This signature was made on another website than this one. Nothing was paid."],
  [/\bRP ID\b/, "This signature belongs to a passkey of another website. Nothing was paid."],
  [/^User (verification required|not present)\b/, "The passkey did not confirm it was you (Face ID, fingerprint or PIN). Nothing was paid."],
  [/^Response counter value\b/, "This signature is older than one this passkey already gave, so it may be a copy. Nothing was paid."],
];
/** The library's other refusals of a response it cannot read (@simplewebauthn/server verifyAuthenticationResponse). */
const LIBRARY_UNREADABLE = /^(Unexpected |Credential |Missing credential|ClientDataJSON |Custom challenge )/;
function plainRefusal(message: string): string {
  for (const [library, plain] of LIBRARY_REFUSALS) if (library.test(message)) return plain;
  return LIBRARY_UNREADABLE.test(message) ? "This signature could not be read. Nothing was paid." : message;
}

/** A proposal's terms as the hands-on demo's pay route shows them. */
export interface TermsView {
  proposal_id: string; status: string; terms: Terms; canonical: string; terms_sha256: string; approved: boolean; expires_at: string | null;
  /** Terms that convert: this company's FX limit (basis points over the market's current rate), as its checks applied it. */
  fx_limit_bps?: number;
}

/** What the one pay route answers; a layer that did not run says so (null). */
export interface PaySignedResult {
  outcome: "paid" | "refused" | "paid_once" | "not_signed" | "expired" | "failed";
  layers: { signature: { verified: boolean | null; reason: string }; executor: { accepted: boolean | null; said: string | null } };
  signed_sha256: string; sent_sha256: string; changed: string[]; transfers_before: number; transfers_after: number; settled: Settled | null;
  /** Paid or refused: the file anyone can check without our server (src/proof/bundle.ts); null when there is nothing to check. */
  proof?: ProofBundle | null;
}

/**
 * The keys the visitor may change on the pay screen ("Try to change it", 15 Nov: every field a person reads on the
 * approval sheet, not one preset): the amount and its currency, the payee, the account ending, the BIC and the invoice
 * number. Every other key must be the stored one. A change of any of them gives other terms, so another hash.
 */
export const CHANGEABLE_TERMS = ["amount", "currency", "beneficiary_name", "iban_last4", "bic", "invoice_no"] as const;

/** Why the sent terms cannot be tried at all (their shape), or null. */
function checkSent(stored: Record<string, unknown>, sent: Record<string, unknown>): string | null {
  const keys = Object.keys(stored).sort(), got = Object.keys(sent).sort();
  if (keys.length !== got.length || keys.some((k, i) => k !== got[i])) return "the terms must have exactly the keys of the signed terms";
  for (const k of keys) {
    if ((CHANGEABLE_TERMS as readonly string[]).includes(k)) continue;
    if (JSON.stringify(stored[k]) !== JSON.stringify(sent[k])) return "only the amount, the currency, the payee, the account ending, the BIC and the invoice number can be changed here";
  }
  if (typeof sent.currency !== "string" || !/^[A-Z]{3}$/.test(sent.currency)) return "the currency is three capital letters, such as EUR";
  if (typeof sent.bic !== "string" || !/^[A-Z0-9]{8}([A-Z0-9]{3})?$/.test(sent.bic)) return "the BIC is 8 or 11 capital letters or digits";
  if (typeof sent.invoice_no !== "string" || sent.invoice_no.length < 1 || sent.invoice_no.length > 64) return "the invoice number is 1 to 64 characters";
  if (typeof sent.amount !== "string" || !/^\d{1,9}\.\d{2}$/.test(sent.amount)) return "the amount is a number with two decimals, such as 1850.00";
  if (typeof sent.iban_last4 !== "string" || !/^[A-Za-z0-9]{4}$/.test(sent.iban_last4)) return "the account ending is four letters or digits";
  if (typeof sent.beneficiary_name !== "string" || sent.beneficiary_name.length < 1 || sent.beneficiary_name.length > 140) return "the payee is 1 to 140 characters";
  return null;
}

const firstInvoice = (r: IngestResult): ApInvoiceRow | null =>
  r.kind === "invoice" ? r.invoice : r.kind === "email" ? r.results.map(firstInvoice).find((i) => i !== null) ?? null : null;
/** Every invoice an ingest filed (an e-mail's attachments each). */
const allInvoices = (r: IngestResult): ApInvoiceRow[] =>
  r.kind === "invoice" ? [r.invoice] : r.kind === "email" ? r.results.flatMap(allInvoices) : [];

/** Documents filed beside each other: where the group starts in the queue, how many are open, and what came in ready to pay. */
interface Beside { start: Promise<unknown>; open: number; end: () => void; ready: string[] }


/** Said where a rule for paying by itself changed and could not be noted outside the engine. */
export const NOT_KEPT = "The rule changed here and holds now, but Purser could not note it outside this company's engine yet. Press it again in a moment, so that it also holds after a restore";

/** How long Pay waits for an early Payer under way: about one run of it (each turn some seconds); after that it asks itself. */
const EARLY_PAYER_WAIT_MS = 15_000;
/** One early Payer: the invoice's row as it began (of), whether Claude was asked, and its answer once it is done. */
interface EarlySlot { of: string; asked: boolean; done: boolean; value: EarlyPayer | null; settled: Promise<void> }
export class EngineHost {
  private readonly deps: EngineDeps;
  /** The end of the last write: the next one starts after it. */
  private tail: Promise<unknown> = Promise.resolve();
  /** The practice invoices being filed beside each other now (beside), and the numbers held for documents being read. */
  private group: Beside | null = null;
  private heldIds = new Set<string>();
  /** The Payer's early answers, by invoice, while they are worked out and once they are (startEarlyPayer). */
  private early = new Map<string, EarlySlot>();

  /** Security keys switched off as this engine opened, or at an earlier open the owners were not told of, and what they signed that went back (22 Dec 2026): the cloud tells every owner, then says so (stoppedAtOpenTold). */
  readonly stoppedAtOpen: { keys: string[]; voided: string[] };

  constructor(deps: EngineDeps) {
    if (!docStoreOf(deps.db)) throw new Error("the engine host needs the ledger's own document store (useDocStore): it has no payables folder to write to");
    // 4 Dec review (B1): nothing here measures Roughtime, so time.secure_required is refused rather than left to stop every payment.
    markSecureTimeUnavailable(deps.db, SECURE_TIME_UNAVAILABLE_IN_ENGINE);
    // Note on finding 1 (4 Dec review): this company's notary genesis pins, or none; never PURSER_NOTARY_GENESIS.
    useNotaryGenesis(deps.db, deps.notaryGenesis ?? null);
    useCompany(deps.db, deps.company);
    useNotaryLinkFromEnv(deps.db, deps.notaryLinkEnv ?? (typeof process === "undefined" ? {} : process.env));
    if (deps.demoCompany === true) markDemoLedger(deps.db);
    this.deps = deps;
    // Before anything runs, the alarm's payments too: whose each security key is (22 Dec 2026). What a key that stops with
    // that signed, and has not run, goes back to be signed again.
    const now = this.now();
    this.stoppedAtOpen = deps.db.transaction(() => {
      const keys = ensureSecondKeyTables(deps.db, now);
      const voided = this.voidSignedBy(keys, "a security key from before keys were kept by person", now);
      deps.db.exec(STOPPED_UNTOLD);
      const keep = deps.db.prepare("INSERT OR IGNORE INTO engine_stopped_untold (id, what) VALUES (?, ?)");
      for (const id of keys) keep.run(id, "key");
      for (const id of voided) keep.run(id, "proposal");
      const untold = (what: string) => (deps.db.prepare("SELECT id FROM engine_stopped_untold WHERE what = ? ORDER BY rowid").all(what) as { id: string }[]).map((r) => r.id);
      return { keys: untold("key"), voided: untold("proposal") };
    })();
  }

  /** Every owner was told of stoppedAtOpen: the next open does not name them again. */
  stoppedAtOpenTold(): void {
    this.deps.db.prepare("DELETE FROM engine_stopped_untold").run();
  }

  private now(): Date {
    return this.deps.now ? this.deps.now() : new Date();
  }

  /** Actions that stop something (urgent) asked and not yet done: while one is, no action before it waits for a turn at Claude. */
  private stopsAsked = 0;

  /** One engine action at a time: a write starts when the one before it has ended, whether that one failed or not. */
  private act<T>(fn: () => Promise<T>): Promise<T> {
    // Practice invoices filed after this one wait behind it (beside, below).
    this.group = null;
    const run = this.tail.then(async () => { this.ruleKept ??= selfPayMark(this.deps.db); try { return await fn(); } finally { await this.keepRule(); await this.ownAgain(true); } });
    this.tail = run.catch(() => undefined);
    void this.tail.then(() => this.caseworkSoon());
    return run;
  }

  private caseworking = false;
  /**
   * The Caseworker, after an action and beside the next (./casework.ts): held invoices that stand otherwise than when they were last
   * worked out. Nobody waits for it, and nothing of it is in an action but its one row in the log. What it may spend is reserved
   * as the early Payer's is, only with room to spare; with no model, code's own part is done all the same.
   */
  private caseworkSoon(): void {
    const { db, claude } = this.deps;
    if (!this.deps.casework || this.caseworking) return;
    let ids: string[] = [];
    try { ids = toWorkOut(db, this.now()); } catch { return; /* the ledger is closed, or cannot be read now */ }
    if (!ids.length) return;
    this.caseworking = true;
    const desk: CaseDesk = { db, now: () => this.now(), company: this.deps.company.name, write: (fn) => this.act(async () => fn()),
      ask: async (id) => {
        const got = claude?.agents ? await claude.reserve({ spare: true }) : null;
        if (!got?.ok) return null;
        const { micros, settle } = got.reservation, budget = actionBudget(micros);
        return { client: claude!.agents!(budget, this.aboutOf(id)), done: (cost) => settle(Math.max(cost, micros - budget.left())) };
      } };
    const work = (async () => {
      let some = false;
      for (const id of ids) try { if (await workOut(desk, id)) some = true; } catch { /* this one stands as it stood */ }
      if (some && this.deps.feed) await this.act(() => this.tell());
    })().catch(() => undefined).then(() => { this.caseworking = false; });
    this.notes = Promise.all([this.notes, work]);
  }

  /** After a person's press on an order: what is worked out of the invoices it touched is there when the page is read again. Code's own part takes a moment; a model is never waited for long. */
  private async workedOutSoon(): Promise<void> {
    await new Promise((r) => setTimeout(r, 0));
    await Promise.race([this.notes.catch(() => undefined), new Promise((r) => setTimeout(r, 1_500))]);
  }

  private ruleKept: string | null = null;
  /** The rule as it stands now, kept outside the ledger once it changed. One that could not be kept is tried again after the next action; until then a restart leaves it off. */
  private async keepRule(): Promise<boolean> {
    if (!this.deps.keepSelfPay) return true;
    try {
      const mark = selfPayMark(this.deps.db);
      if (mark !== this.ruleKept) { await this.deps.keepSelfPay(mark); this.ruleKept = mark; }
      return true;
    } catch { return false; /* tried again after the next action */ }
  }
  /** What could not be checked again, and against which bills (src/ap/ownBills.ts). */
  private readonly ownTried = new Map<string, string>();
  /** An own bill was checked again since the read model was fed. */
  private ownUntold = false;
  /**
   * A sandbox company's own bills, checked again where the action changed what they are compared with (24 Dec 2026): a
   * copy that came in, a bill closed, opened again, corrected or rejected. By code alone, inside the queue only. It
   * changes no answer of the action: one that could not be checked says so by itself (own_checked). `feed`: the read
   * model is told of what was checked, in this call or an earlier one of the same action.
   */
  private async ownAgain(feed = false): Promise<void> {
    if (!this.deps.sandbox) return;
    try { if (await recheckOwnBills(this.deps.db, { now: () => this.now() }, this.ownTried)) this.ownUntold = true; } catch { /* it is not checked, and says so */ }
    if (feed && this.ownUntold) { this.ownUntold = false; await this.tell(); }
  }

  /**
   * Beside each other (24 Dec 2026, the owner: ten practice invoices took far too long): only documents Purser made
   * itself for a sandbox company (fileSandbox, practice), which are read and checked and pay nothing. A group of them holds
   * one place in the queue: it starts when the action before it has ended, and the next action, every payment among them,
   * starts when the last of the group has. An action that asked meanwhile goes before the ones filed after it. What is
   * filed is still decided one at a time: the inbox runs code's checks again in the same step as it stores the invoice
   * (src/ap/inbox.ts), so of two copies the second is always held.
   */
  private beside<T>(fn: (group: Beside) => Promise<T>): Promise<T> {
    if (!this.group) {
      let end!: () => void;
      const done = new Promise<void>((r) => { end = r; });
      this.group = { start: this.tail, open: 0, end, ready: [] };
      this.tail = done;
    }
    const g = this.group;
    g.open++;
    this.besideOpen++;
    const run = g.start.then(() => fn(g));
    const left = (): void => {
      this.besideOpen--;
      if (--g.open > 0) return;
      if (this.group === g) this.group = null;
      g.end();
      // After those of the group before it: two at a time in all, and earlySettled() waits for every one.
      // And after the group's notes, whose reservations are still open: it would find no room beside them.
      const next = (): Promise<void> => this.notesPaid.then(() => this.earlyPayers(g.ready));
      this.earlies = this.earlies.then(next, next);
    };
    run.then(left, left);
    return run;
  }

  /** Practice invoices asked for and not done yet, over every group. */
  private besideOpen = 0;
  /** A sync that waits for its turn, asked for by syncBeside: shared by those who ask before it begins. */
  private quiet: Promise<Settled> | null = null;
  /**
   * The read model fed after a practice invoice filed one at a time (28 Dec 2026, POST /v1/sandbox/generate { at }). While
   * others of them are still being read it answers at once: a sync is an action like any other, so it would wait for all of
   * them, and what is asked next would wait behind it. Whoever ends last asks for the sync, once for all of them.
   */
  syncBeside(): Promise<Settled | null> {
    if (this.besideOpen > 0) return Promise.resolve(null);
    return this.quiet ??= this.act(() => { this.quiet = null; return this.settle(null); });
  }

  private earlies: Promise<void> = Promise.resolve();
  /** The Payer early for what a group filed, two at a time: started during the group it would find no room under the caps. */
  private async earlyPayers(ids: string[]): Promise<void> {
    const next = [...ids];
    const lane = async (): Promise<void> => {
      for (let id = next.shift(); id !== undefined; id = next.shift()) { this.startEarlyPayer(id); await this.early.get(id)?.settled; }
    };
    await Promise.all([lane(), lane()]);
  }

  async status(): Promise<{
    mode: "test_money"; passkey: { credential_id: string; label: string } | null; balances: Record<string, string>; chains: { audit: boolean; ledger: boolean };
    /** Every active approval key: whose (the host's id for the person), how it was authorised, and until when it cools off. */
    passkeys: { credential_id: string; label: string; person: string | null; how: KeyHow; cooling_until: string | null; /** When it was added. */ enrolled_at: string; /** Its model is reported unsafe: it approves nothing new (src/passkey/modelStatus.ts). */ model_stopped?: ModelStopped; /** The approval key that confirmed it, in its cooling-off, is of such a model by now. */ confirmer_stopped?: true; /** No post-quantum key can be bound to it (src/passkey/pqLeg.ts legRefusal), where payments need one. */ no_leg?: true }[];
    /** Who reads the next document: Claude (when the caps allow it), or the parser. */
    reader: "claude" | "azure" | "own" | "parser";
    /** Who decides: the payables agents with Claude (when Claude may be asked), or code (task A6). */
    agents: "live" | "code";
    /**
     * What this company's Claude calls cost so far, in micro-USD at list price: as the caps count it where the cloud keeps
     * that (with calls counted at their worst case and reservations in flight), else this ledger's rows; and its cap.
     */
    spent_micros: number;
    cap_micros: number | null;
    /** The CFO's emergency stop (src/policy/emergencyStop.ts): on, nothing is paid; since when, by which approved proposal. */
    emergency_stop: StopState;
    /** The alarm pause, while one stands (src/policy/alarmPause.ts): nothing is paid until `until`, or an owner's passkey lifts it. */
    alarm_pause?: AlarmPause;
    /** No supplier's account could be read at Airwallex since then, for so many payees (src/policy/payeeAtBank.ts): nothing goes to them. */
    payees_unreadable?: { since: string; payees: number };
    /** A pilot that has not seen a payment go out yet: the practice invoice its first signature can pay at once (src/policy/practiceNow.ts practiceFirst). */
    practice_first?: string;
    /** The discounts suppliers print for paying early that can still be taken (src/ap/printedDiscount.ts): shown only. */
    discounts?: { id: string; vendor: string; currency: string; until: string; keep: string }[];
    /** The practice limit, while an owner has it on (src/policy/practiceAlone.ts): only what Purser made itself is paid alone under it. */
    practice_limit?: { currency: string; amount: string };
    /** A person's stop of all payments, while one stands (src/policy/personStop.ts), and what it does not reach. */
    person_stop?: PersonStop & { sent: number; files: number; waiting: number };
    /** 30 Nov: the audit log against its latest signed checkpoint (src/audit/checkpointer.ts): off, ok, mismatch or broken. */
    audit_checkpoints: CheckpointHealth;
    /** The CFO's cancel window (src/policy/cooldown.ts, 30 Nov): its minutes (0: off) and the approved payments waiting in it. */
    cancel_window: { minutes: number; waiting: { proposal_id: string; not_before: string }[]; held: ConfirmationHold[] };
    /** The CFO's rule for high-risk payments as it stands (src/policy/secondKey.ts SECOND_KEY_KEYS). */
    second_key_rule: Record<string, string>;
    /** 4 Dec: the post-quantum legs bound to approval keys (src/passkey/pqLeg.ts), and whether every approval needs one. */
    pq?: { required: boolean; legs: ReturnType<typeof activeLegs> };
    /** 4 Dec, the hybrid post-quantum approval's default: the company's "require hybrid approvals" (on, in force, how, since). */
    require_hybrid: ReturnType<typeof hybridPolicyOf>;
    /** The recovery of a lost post-quantum key that runs or is ready (src/passkey/pqLegRecovery.ts), only while there is one. */
    pq_recovery?: OpenRecovery;
    security_keys: { credential_id: string; label: string; person: string | null; model_stopped?: ModelStopped }[];
  }> {
    const { db, rails } = this.deps;
    const pk = activePasskey(db);
    const balances = await rails.rail.balances();
    const claude = this.deps.claude ? await this.deps.claude.status() : { on: false, cap_micros: null, spent_micros: null };
    db.exec(PASSKEY_PEOPLE);
    db.exec(PASSKEY_TRUST);
    const now = this.now();
    const keys = (db.prepare(`SELECT k.credential_id, k.label, k.enrolled_at, p.person, t.how, t.by, t.cooling_until FROM passkeys k LEFT JOIN engine_passkey_people p ON p.credential_id = k.credential_id
      LEFT JOIN engine_passkey_trust t ON t.credential_id = k.credential_id WHERE k.status = 'ACTIVE' ORDER BY k.enrolled_at, k.credential_id`).all() as
      { credential_id: string; label: string; enrolled_at: string; person: string | null; how: KeyHow | null; by: string | null; cooling_until: string | null }[])
      .map((k) => ({ credential_id: k.credential_id, label: k.label, person: k.person, how: k.how ?? "first", by: k.by, cooling_until: k.cooling_until && Date.parse(k.cooling_until) > now.getTime() ? k.cooling_until : null, enrolled_at: k.enrolled_at }));
    const off = new Map(stoppedKeys(db).map((k) => [k.credential_id, { model: k.description ?? k.aaguid, status: k.status }] as const));
    const stoppedNow = (id: string): { model_stopped?: ModelStopped } => { const m = off.get(id); return m ? { model_stopped: m } : {}; };
    // Whether the approval key that confirmed one still in its cooling-off (engine_passkey_trust: the start of its id) is of such a model now.
    const anyOff = stoppedModels(db).length > 0;
    const confirmerOff = (k: { how: KeyHow; by: string | null; cooling_until: string | null }): boolean => anyOff && k.how === "endorsed" && k.cooling_until !== null && k.by !== null
      && (db.prepare("SELECT aaguid FROM passkeys WHERE substr(credential_id, 1, ?) = ?").all(k.by.length, k.by) as { aaguid: string | null }[]).some((x) => stoppedModelRefusal(db, x.aaguid) !== null);
    const hybrid = hybridPolicyOf(db), legsNeeded = hybrid.enforced || hybrid.large_above !== null;
    return {
      mode: "test_money",
      passkey: pk ? { credential_id: pk.credential_id, label: pk.label } : null,
      ...(pqRequired(db) ? { pq: { required: true, legs: activeLegs(db) } } : {}),
      // Each approval key says whether it is hybrid (a post-quantum leg bound) or classical (no post-quantum leg).
      passkeys: keys.map(({ by, ...k }) => { const l = activeLegOf(db, k.credential_id); return { ...k, ...(confirmerOff({ ...k, by }) ? { confirmer_stopped: true as const } : {}), ...(legsNeeded && legRefusal(db, k.credential_id, now) ? { no_leg: true as const } : {}), kind: l ? "hybrid" as const : "classical" as const, kind_words: l ? legLabel(l) : CLASSICAL_LABEL, ...stoppedNow(k.credential_id) }; }),
      // The active security keys (the second key of high-risk payments) and whose each is (null: nobody on record).
      security_keys: (ensureSecondKeyTables(db), db.prepare("SELECT credential_id, label, person FROM security_keys WHERE status = 'ACTIVE' ORDER BY enrolled_at, rowid").all() as { credential_id: string; label: string; person: string | null }[]).map((k) => ({ ...k, ...stoppedNow(k.credential_id) })),
      require_hybrid: hybrid,
      ...((r) => (r ? { pq_recovery: r } : {}))(openLegRecovery(db, now)),
      balances: Object.fromEntries(Object.entries(balances).map(([currency, b]) => [currency, fromCents(b?.availableCents ?? 0)])),
      chains: { audit: verifyAuditChain(db).ok, ledger: verifyLedger(db).ok },
      reader: claude.on ? this.deps.claude?.by ?? "claude" : "parser", agents: claude.on && this.deps.claude?.agents ? "live" : "code", spent_micros: claude.spent_micros ?? claudeCost(db, 0), cap_micros: claude.cap_micros,
      emergency_stop: stopState(db),
      // A person's stop (src/policy/personStop.ts), only while it stands: nothing is paid until an approval passkey lifts it.
      ...((s) => (s ? { person_stop: { ...s, ...stopReach(db) } } : {}))(standingPersonStop(db)),
      // The alarm pause a critical alarm armed (src/policy/alarmPause.ts), only while it stands: nothing is paid until it ends.
      ...((p) => (p ? { alarm_pause: p } : {}))(activeAlarmPause(db, now)),
      // No supplier's account can be read at Airwallex (src/policy/payeeAtBank.ts), only while that lasts: told once, here.
      ...((p) => (p ? { payees_unreadable: p } : {}))(payeesUnreadable(db)),
      ...this.practiceStart(now),
      ...this.discountsNow(),
      audit_checkpoints: checkpointHealth(db, now),
      cancel_window: { minutes: cooldownMinutes(db), waiting: waitingInWindow(db, now).map((w) => ({ proposal_id: w.proposal_id, not_before: w.not_before })), held: this.holds() },
      // The CFO's rule for high-risk payments as it stands, for the form that changes it (proposeSecondKey).
      second_key_rule: Object.fromEntries(SECOND_KEY_KEYS.map((k) => [k, policyValue(db, k)])),
    };
  }

  /** What an action's calls are about: the invoice's document, by its hash, whether the action names the document or the invoice. */
  private aboutOf(idOrSha: string): string { return apInvoice(this.deps.db, idOrSha)?.doc_sha256.slice(0, 16) ?? idOrSha; }

  /**
   * One action that may ask Claude: its ceiling reserved first. Refused, the parser reads and a claude.capped row says
   * why. Reserved, `run` gets a reader spending from the action's budget, and afterwards the reservation is settled to
   * what the action's calls cost: the rows' costs, or what the budget counted (a call that failed after it was sent is
   * counted at its worst case), also when that is more than was reserved. Without Claude access, the host's own reader reads.
   */
  // `beside`: other documents are read at the same time, so the ledger's new rows are not this action's alone; its own
  // budget is, and counts every call it sent (a reading at its cost, an agent's turn at its worst case).
  // 28 Dec 2026: the note on an irregular invoice, and beside a proposal, is asked for behind the action's answer
  // (`notes`, src/ap/review.ts): on the same reservation, which is settled when the note has come, so the caps and the
  // cost are what they were. Without Claude there is nothing to wait for, and the note is written as before.
  private async withClaude<T>(task: string, run: (reader: Asker, agents: ActionAgents, notes?: NoteBehind) => Promise<T>, beside = false): Promise<T> {
    const { db, claude } = this.deps;
    // Task A6: the payables agents run wherever the engine has Claude access that offers them. Refused a reservation
    // (a switch, no key, a cap), they still run, with no client: each writes its run as unavailable and code's own
    // decision stands, labelled as the fallback.
    const agentsOn = !!claude?.agents;
    if (!claude) return run(this.deps.reader, { on: false, client: null });
    // No action waits for its turn at Claude while the emergency stop waits behind it: code reads then.
    const got = await claude.reserve({ task, stop: async () => (this.stopsAsked > 0 ? "busy" : null) });
    if (!got.ok) {
      audit(db, "system", "claude.capped", task, { reason: got.reason });
      return run(parserOnly, { on: agentsOn, client: null });
    }
    const { micros, settle } = got.reservation;
    const budget = actionBudget(micros);
    const from = lastSeq(db), behind: Promise<boolean>[] = [];
    const notes: NoteBehind = { run: (work) => { behind.push(work.catch(() => false)); }, now: () => this.now() };
    try {
      const about = this.aboutOf(task.slice(task.lastIndexOf(":") + 1));
      return await run(claude.reader(db, budget, about), { on: agentsOn, client: claude.agents?.(budget, about) ?? null }, notes);
    } finally {
      const rows = beside ? 0 : claudeCost(db, from, true), pay = (): Promise<void> => settle(Math.max(rows, micros - budget.left()));
      if (behind.length) this.afterNotes(behind, pay); else await pay();
    }
  }

  private notesOpen = 0;
  private notesWritten = false;
  private notes: Promise<unknown> = Promise.resolve();
  private notesPaid: Promise<unknown> = Promise.resolve();
  /** The notes of one action that has answered: settled when they have come, and the read model told when the last one open was written. */
  private afterNotes(behind: readonly Promise<boolean>[], pay: () => Promise<void>): void {
    this.notesOpen++;
    const paid = Promise.all(behind).then(async (wrote) => { if (wrote.some(Boolean)) this.notesWritten = true; await pay(); }).catch(() => undefined);
    const told = paid.then(async () => {
      if (--this.notesOpen > 0 || !this.notesWritten) return;
      this.notesWritten = false;
      // In the queue like every feed: nothing it reads is half done.
      if (this.deps.feed) await this.act(() => this.tell());
    }).catch(() => undefined);
    this.notesPaid = Promise.all([this.notesPaid, paid]);
    this.notes = Promise.all([this.notes, told]);
  }
  /** Waits until every note asked for behind an answer has come, or failed, and the read model was told (tests, and a host that is closing). */
  async notesSettled(): Promise<void> {
    for (let seen: Promise<unknown> | null = null; seen !== this.notes;) { seen = this.notes; await seen; }
  }

  /**
   * The Payer, early (speed, 13 Nov; Max's yes): once an invoice is filed ready to pay, the Payer proposes on its plan
   * in the background (src/ap/pay.ts earlyPayer: nothing filed, locked or written but the agent's own run), so Pay can
   * read the finished answer instead of asking Claude while the visitor waits. Its Claude calls count against the same
   * caps, under their own reservation, and only with room to spare (cloud/src/engine/spend.ts: never when the day's cap,
   * the company's or the total is near). Under way when Pay comes: Pay waits for it (takeEarlyPayer). Failed, or not finished in time: Pay runs the Payer as before. Outside the
   * action queue: it only reads, and its one write (the agent's run row) is a single statement.
   */
  private startEarlyPayer(invoiceId: string): void {
    const { db, claude, rails } = this.deps;
    if (!this.deps.earlyPayer || !claude?.agents || this.early.has(invoiceId)) return;
    const inv = apInvoice(db, invoiceId);
    if (!inv || inv.status !== "ready" || !actionsFor(inv).pay.allowed) return;
    // A company holds at most a few unpaid answers; the oldest goes first.
    if (this.early.size >= 16) this.early.delete(this.early.keys().next().value!);
    const slot: EarlySlot = { of: JSON.stringify(inv), asked: false, done: false, value: null, settled: Promise.resolve() };
    this.early.set(invoiceId, slot);
    slot.settled = (async () => {
      try {
        const got = await claude.reserve({ spare: true });
        if (!got.ok) return;
        const { micros, settle } = got.reservation;
        const budget = actionBudget(micros);
        let cost = 0;
        slot.asked = true;
        try {
          slot.value = await earlyPayer(db, rails.rail, invoiceId, this.now(), claude.agents!(budget, this.aboutOf(invoiceId)));
          cost = slot.value?.out.run.costMicros ?? 0;
        } finally {
          slot.done = true;
          await settle(Math.max(cost, micros - budget.left()));
        }
      } catch {
        slot.value = null;
      } finally {
        slot.done = true;
      }
    })();
  }

  /**
   * The Payer's early answer for Pay; taken once. While Claude is still at it for exactly this invoice as it stands now,
   * Pay waits for that answer instead of asking the same a second time (28 Dec 2026: a second run doubled the wait and
   * the cost). It is no more than an answer that came early: payerGate uses it only when Pay's own plan, made after this,
   * is the same case, and code enforces it there. null, and Pay runs the Payer itself, as before: nothing was asked yet,
   * the invoice's row is another one than the run began on (before the wait or after it), the run failed, it took too
   * long, or somebody stops the payments meanwhile, who waits behind this action. No Claude budget is held while it waits.
   */
  private async takeEarlyPayer(invoiceId: string): Promise<EarlyPayer | null> {
    const slot = this.early.get(invoiceId);
    if (!slot) return null;
    this.early.delete(invoiceId);
    if (slot.done) return slot.value;
    const same = (): boolean => JSON.stringify(apInvoice(this.deps.db, invoiceId)) === slot.of;
    if (!slot.asked || !same()) return null;
    const until = Date.now() + (this.deps.earlyPayerWaitMs ?? EARLY_PAYER_WAIT_MS);
    while (!slot.done && Date.now() < until && this.stopsAsked === 0) await new Promise((r) => setTimeout(r, 25));
    return slot.done && same() ? slot.value : null;
  }

  /** Waits until every early Payer started so far has finished and settled (tests, and a host that is closing). */
  async earlySettled(): Promise<void> {
    await this.earlies;
    await Promise.all([...this.early.values()].map((s) => s.settled));
  }

  /** The treasury's test money, floors and payees on the rails, once; safe to repeat. */
  seed(): Promise<void> {
    return this.act(async () => {
      const { db, rails } = this.deps;
      const fx = this.deps.fxMarkupBps;
      if (fx !== undefined && getSetting(db, "fx.max_markup_bps", "") !== String(fx)) setSetting(db, "system", "fx.max_markup_bps", String(fx), this.now());
      const alone = this.deps.aloneLimit;
      // A test company's default limit to pay alone, labelled as one in the record (never over a limit the CFO signed).
      if (alone && alone.currency === "EUR") setSystemDefaultAloneLimit(db, alone.amount, this.now(), alone.trial ? TRIAL_DEFAULT_LABEL : undefined);
      if (this.deps.companyDefaults) applyCompanyDefaults(db, this.deps.companyDefaults, this.now());
      // At the made-up bank a sandbox company's two euro suppliers are paid as a firm pays them, by SEPA; at the Airwallex
      // sandbox they are the account's own payees, made for SWIFT, and stay so.
      const sepa = this.deps.sandbox !== undefined && this.deps.bankNow?.() === "simulated";
      try { await seedTreasury(db, rails.rail, rails.sim, this.deps.sandbox?.freeEurCents, sepa ? "LOCAL" : "SWIFT"); } finally { this.deps.afterMoney?.(); }
      if (this.deps.seedPaid) await this.seedPaidOriginal();
    });
  }

  /** The try company's paid original (seedPaid): once, safe to repeat; it never moves money on the stand-in bank. */
  private async seedPaidOriginal(): Promise<void> {
    const { db } = this.deps;
    const s = (this.deps.samples ?? []).find((x) => x.key === PAID_SAMPLE);
    if (!s || this.paidOriginal()) return;
    const bytes = await this.sampleBytes(s);
    if (db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(sha256(bytes))) return;
    const now = this.now();
    const out = await ingestDocument(db, { dir: NO_FOLDER, reader: parserOnly, now: () => now, agents: false }, { bytes, filename: s.filename, mime: "application/pdf", source: "upload" });
    const inv = firstInvoice(out);
    if (inv) setStatus(db, inv.id, "paid", "system", { paid_at: now.toISOString(), reason: `${SEEDED_PAID_REASON} paid before this test company started (simulated, no money moved)` }, now);
  }

  /** The paid original this test company started with, as its ledger has it; its dates say by how much they were moved. */
  private paidOriginal(): { doc_sha256: string; issue_date: string } | undefined {
    if (!this.deps.seedPaid) return undefined;
    return this.deps.db.prepare("SELECT doc_sha256, issue_date FROM ap_invoices WHERE invoice_no = ? AND status = 'paid' ORDER BY received_at, id LIMIT 1").get(PAID_ORIGINAL.invoiceNo) as { doc_sha256: string; issue_date: string } | undefined;
  }

  /**
   * The days a sample's dates are moved by (./tryWorld.ts sampleShift): as this company's paid original was, while that is
   * recent, so its files stay the same for as long; the original itself and its renumbered copy always as it was.
   */
  private sampleDays(key: string): number {
    const now = this.now(), own = Date.parse(`${this.paidOriginal()?.issue_date ?? ""}T00:00:00Z`);
    const days = Number.isNaN(own) ? null : Math.max(0, Math.round((own - Date.parse(`${PAID_ORIGINAL.issueDate}T00:00:00Z`)) / 86_400_000));
    if (days !== null && (key === PAID_SAMPLE || key === "renumbered" || sampleShift(new Date(now.getTime() - days * 86_400_000)) === 0)) return days;
    return sampleShift(now);
  }

  /** A sample's file: the one kept, or, once that is old, the same invoice with later dates. */
  private async sampleBytes(s: Sample): Promise<Buffer> {
    const days = this.sampleDays(s.key), later = days ? sampleLater(s.key, days) : null;
    return later ? samplePdf(later) : Buffer.from(s.base64, "base64");
  }

  /** A document through the inbox: filed, read and checked. What the inbox refuses (not a PDF, too large) is thrown. */
  /**
   * `sender_auth`: for an e-mail the cloud received, Cloudflare's SPF, DKIM and DMARC verdict in words (cloud/src/mailAuth.ts);
   * anything but a pass holds its invoices for a person (src/ap/inbox.ts, finding sender_unverified).
   * `came_by`: "flow" for a file that a flow in another program handed in, "unseen" for one that was handed in without a look at who sent
   * it (one of a pile): each is held for a person too (came_by_flow, came_unseen).
   * `arrived_at`: when the mail came to the company's own address, said by the mail's own way in alone (cloud/src/edge/inbox.ts
   * fileMail). A mail somebody saved and handed in has none, whatever it says of itself.
   * One whose first filing was cut off after its file was kept and before its invoice was, is read now: it was answered as a copy
   * of nothing, and stood on no list (30 Dec 2026, found by npm run azure:exercise).
   */
  upload(doc: { bytes: Uint8Array; filename: string; mime?: string; sender_auth?: string; came_by?: "flow" | "unseen"; arrived_at?: string }): Promise<UploadResult> {
    return this.act(() => this.ingest(doc, { resumeUnread: true }));
  }

  /** The inbox, inside the queue: filed, read (within the Claude caps when they are on) and checked, within the company's document cap. */
  // 18 Dec 2026: an e-mail (the cloud's inbox files each one as an .eml) is filed as source "email", so its event says so.
  // `practice`: an invoice Purser generated for a pilot, so its read counts apart (cloud/src/pilotReads.ts); nothing else differs.
  // 21 Dec 2026: `task` names the reservation; a written invoice (compose) is "engine.compose:<16 hex>", so a company
  // held to an allowance of Claude's reads spends none on an invoice Purser wrote itself: Claude reads it, uncounted.
  // A practice copy is both: written by Purser (uncounted), and practice (no card says an invoice came in).
  // `source`: where a document filed before came from (filedDoc): an e-mail's PDF is no .eml.
  // `readKey`: the reservation it was first filed under, when that is not its own hash (an e-mail's: its PDFs share the
  // .eml's, kept with each as read_key), so a second reading is the same read of the allowance, not another one.
  private async ingest(doc: { bytes: Uint8Array; filename: string; mime?: string; sender_auth?: string; came_by?: "flow" | "unseen"; arrived_at?: string; seen_on_device?: string; source?: IncomingDocument["source"] }, opts: IngestOptions & { practice?: boolean; /** Which practice invoice it is, so a page finds it in the events (ap.filed). */ practiceKey?: string; task?: string; readKey?: string; group?: Beside; carry?: Carry } = {}): Promise<UploadResult> {
    const { db } = this.deps;
    const bytes = Buffer.isBuffer(doc.bytes) ? doc.bytes : Buffer.from(doc.bytes.buffer, doc.bytes.byteOffset, doc.bytes.byteLength);
    this.pdfOnly(bytes, doc.filename);
    this.roomFor(sha256(bytes));
    const { practice, practiceKey, task = practice ? "engine.practice" : "engine.upload", readKey, group, carry, ...inbox } = opts;
    // Its number is held while it is read, so two read beside each other never start on the same one.
    const ids: string[] = [];
    const newId = (): string => { const id = nextApId(db, this.heldIds); this.heldIds.add(id); ids.push(id); return id; };
    const key = readKey ?? sha256(bytes).slice(0, 16);
    const eml = isEml(doc);
    const out = await this.withClaude(`${task}:${key}`, (reader, agents, notes) =>
      // Task A6: the Checker decides on the invoice as it is read, and the Coder codes it before its accrual is booked.
      ingestDocument(db, { dir: NO_FOLDER, companyName: this.deps.company.name, reader, now: () => this.now(), agents: agents.on, claude: agents.client, coder: agents.client, readInParallel: true, readsAgain: true, newId, ...(notes ? { notes } : {}), ...(this.deps.maxDocuments === undefined ? {} : { keepsRefused: false as const }), ...(this.deps.keep ? { keep: this.deps.keep } : {}) }, { bytes, filename: doc.filename, ...(doc.mime ? { mime: doc.mime } : {}), source: doc.source ?? (eml ? "email" : "upload"), ...(carry?.mail ? { mail: carry.mail } : {}), ...(carry?.message ? { message: carry.message } : {}), ...(carry?.collects ? { collects: carry.collects } : {}), meta: { ...carry?.meta, ...(typeof doc.sender_auth === "string" ? { sender_auth: doc.sender_auth.slice(0, 200) } : {}), ...(doc.came_by ? { came_by: doc.came_by } : {}), ...(doc.arrived_at ? { arrived_at: doc.arrived_at } : {}), ...(typeof doc.seen_on_device === "string" ? { seen_on_device: doc.seen_on_device.slice(0, 200) } : {}), ...(task === "engine.upload" ? {} : { read_task: task }), ...(practice ? { practice: "yes" } : {}), ...(practice && practiceKey ? { practice_key: practiceKey.slice(0, 120) } : {}), ...(eml ? { read_key: key } : {}) } }, 0, inbox), !!group).finally(() => { for (const id of ids) this.heldIds.delete(id); });
    if (out.kind === "duplicate_document") {
      // The same file again: its invoice as it stands, with its cash check while the agent could still pay it (a second filing of the cash sample).
      const was = out.invoice_id ? this.invoice(out.invoice_id) : null;
      const cash = was ? await this.cashOf(was) : null;
      return { kind: out.kind, sha256: out.sha256, invoice: was, ...(cash ? { cash } : {}) };
    }
    // A sandbox company (deps.sandbox): every invoice filed with an IBAN that is not a test IBAN is blocked before anything else may pay it.
    // The same for one that names another account beside its test IBAN.
    const realIban = this.deps.sandbox ? allInvoices(out).map((each) => this.blockRealIban(each)).some(Boolean) : false;
    const inv = firstInvoice(out);
    if (inv && !realIban) { if (group) group.ready.push(inv.id); else this.startEarlyPayer(inv.id); }
    // Read again: a note written after the checks is on the row, not on what the inbox returned.
    if (realIban) await this.ownAgain();
    await this.askSupplierBank();
    const view = inv ? this.invoice(inv.id) : null;
    const cash = view ? await this.cashOf(view) : null;
    // 18 Dec 2026 (red team): how many invoices this one upload filed (an e-mail's attachments each), so a quota that
    // counts invoices counts each of them, not the e-mail once.
    return { kind: out.kind, sha256: out.kind === "invoice" ? out.invoice.doc_sha256 : sha256(bytes), invoice: view, filed: allInvoices(out).length, filed_ids: allInvoices(out).map((i) => i.id), ...(out.kind === "email" ? { mail: { brought: out.results.filter((r) => r.kind === "invoice" || (r.kind === "duplicate_document" && !!r.invoice_id)).length, left: out.left ?? [], ...(out.beside ? { beside: out.beside } : {}), had: out.results.flatMap((r) => (r.kind === "duplicate_document" && r.invoice_id ? [r.invoice_id] : [])) } } : {}), ...(cash ? { cash } : {}) };
  }

  /**
   * A sandbox company's invoice whose IBAN is read and is not a test IBAN: blocked, with finding sandbox_real_iban added
   * to what the checks found (never payable; a person may only reject it). True when it blocked it.
   * One account, one IBAN: a test IBAN with another account beside it is blocked the same way, as sandbox_second_account.
   */
  private blockRealIban(inv: ApInvoiceRow): boolean {
    const sandbox = this.deps.sandbox;
    // Not opened now, it is not paid either; the next check that reads it looks again.
    if (inv.unopened) return false;
    const iban = inv.reading.iban;
    if (!sandbox || !iban || inv.status === "paid" || inv.status === "rejected" || inv.status === "paid_elsewhere") return false;
    const real = !sandbox.ibanAllowed(iban), beside = real ? null : besideInReading(inv.reading);
    if (!real && !beside) return false;
    const now = this.now();
    const why = beside ? { code: SECOND_ACCOUNT_FINDING, level: "block" as const, detail: secondAccountWords(beside, "this invoice is blocked and is never paid") } : { code: "sandbox_real_iban", level: "block" as const, detail: SANDBOX_REAL_IBAN };
    const findings = [...inv.findings.filter((f) => f.code !== why.code), why];
    setStatus(this.deps.db, inv.id, "blocked", "system", { findings, reason: real ? "sandbox: not a test IBAN" : "sandbox: another account beside the test IBAN" }, now);
    return true;
  }

  /**
   * The cash check on an invoice the agent may pay alone (ready, inside the company's limit): the EUR position as the
   * treasury reads it now (the bank's balance, the commitments, the payouts in flight, the floor) and the fee reserve the
   * engine would hold back; null for any other invoice, or a company with no limit to pay alone. Reads only.
   */
  private async cashOf(inv: InvoiceView): Promise<CashView | null> {
    const { db, rails } = this.deps;
    const limit = aloneLimit(db);
    if (!limit || inv.status !== "ready" || !inv.alone_limit?.within || inv.currency !== limit.currency) return null;
    const s = treasuryState(db, await rails.rail.balances());
    return cashCheck({
      invoice: { id: inv.id, invoiceNo: inv.invoice_no, payee: inv.vendor, iban: "", amount: inv.total, currency: inv.currency, dueDate: inv.due_date ?? "" },
      position: { currency: "EUR", balance: signedCents(s.eurAvailableCents), committed: signedCents(s.eurObligationsCents), inFlight: signedCents(s.eurInFlightCents ?? 0), floor: signedCents(s.eurFloorCents) },
      // The rail of the payee on file (30 Nov, src/payouts/sepa.ts): SEPA's fee for a local beneficiary in EUR, else SWIFT's reserve.
      ...this.railOnFile(inv.vendor), aloneLimit: limit, today: this.now().toISOString().slice(0, 10),
    });
  }

  /** The rail and fee reserve the cash check reads for a supplier on file: its beneficiary's method (SWIFT when none). */
  private railOnFile(vendor: string): { rail: "bank_local" | "bank_swift"; feeReserve: string } {
    const { db } = this.deps;
    const b = db.prepare("SELECT method FROM beneficiaries WHERE name = ? AND status = 'ACTIVE' ORDER BY rowid DESC").get(vendor.trim()) as { method: string } | undefined;
    if (b?.method === "LOCAL") return { rail: "bank_local", feeReserve: fromCents(feeReserveFor(db, "LOCAL", "EUR")) };
    return { rail: "bank_swift", feeReserve: fromCents(feeReserveCents(measuredSwiftFeesCents(db))) };
  }

  /**
   * The cash sample's own context (CASH_SAMPLE, src/engine/tryWorld.ts): the company's commitments rise once by
   * CASH_COMMITTED, a test value, so its EUR above the floor is spoken for; recorded as treasury.commitment_added and
   * the setting's own change. Safe to repeat: a second filing adds nothing.
   */
  private commitForCashSample(): void {
    const { db } = this.deps;
    if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'treasury.commitment_added' AND subject = ?").get(CASH_SAMPLE)) return;
    const now = this.now();
    const before = getSetting(db, "eur_obligations", "0.00");
    const after = fromCents(toCents(before) + toCents(CASH_COMMITTED));
    audit(db, "system", "treasury.commitment_added", CASH_SAMPLE, { currency: "EUR", amount: CASH_COMMITTED, before, after, note: "test value: the cash sample's context, EUR committed to other bills" }, now);
    setSetting(db, "treasury", "eur_obligations", after, now);
  }

  /** The invoices, or a part of them: what is not asked for is left out before anything else is looked up about it. */
  invoices(o: InvoicesAsked = {}): InvoiceView[] {
    const ids = o.ids && new Set(o.ids), without = new Set(o.without ?? []), from = o.since === undefined ? null : Date.parse(o.since);
    if (ids?.size === 0) return [];
    // One reading of the ledger for the whole list, not one for each invoice.
    return preparedOnce(this.deps.db, () => {
      const every = apInvoices(this.deps.db), all = every.filter((i) => (!ids || ids.has(i.id)) && !without.has(i.status) && (from === null || Date.parse(i.received_at) >= from)); if (!all.length) return [];
      const held = heldBills(this.deps.db), naming = namingIndex(every), links = anyThrown(this.deps.db) ? copyLinks(this.deps.db) : undefined;
      const history = all.some(isOwnBill) ? ledgerHistory(this.deps.db) : undefined;
      const named = this.namedOnce();
      return all.map((i) => this.view(i, held, naming, links, history, named));
    });
  }

  /** The short row of every invoice: what it takes to see which belong together (cloud/src/sameBill.ts), and nothing looked up about any of them. An account is its token, as the company's copy holds it. */
  peers(): Peer[] {
    const { db } = this.deps, token = isMarked(db) ? (sha: string) => accountMark(db, sha) : accountTokens(db), known = new Map<string, string>();
    return apInvoices(db).map((i) => {
      // Worked out once for all invoices that ask for the same account in the same words.
      const r = i.unopened ? null : i.reading, k = r && JSON.stringify([r.iban, r.account_number, r.routing_type, r.routing_value, r.bic, r.bank_country, r.currency, r.vendor]); let account = k ? known.get(k) : "";
      if (account === undefined) { account = ""; try { const sha = maskedReading(r!).account_sha256; account = sha && token(sha); } catch { /* not known now: then only the name tells */ } known.set(k!, account); }
      return { id: i.id, status: i.status, vendor: i.vendor, received_at: i.received_at, ...(i.issue_date ? { issue_date: i.issue_date } : {}), ...(account ? { account } : {}), ...(i.doc_kind === "credit_note" ? { credit_note: true } : {}) };
    });
  }

  /** The bills whose number a credit note names (../ap/fraudFacts.ts), read when something first asks for them and then kept: one view, or one list of them, reads them once at most. */
  private namedOnce(): () => readonly CreditNamed[] {
    let named: CreditNamed[] | undefined;
    return () => (named ??= creditNamed(this.deps.db));
  }

  /** The supplier's name as it stands on a held scan, beside the one on file (../ap/scanName.ts). It reads. */
  scanName(invoiceId: string): ScanName | null { return scanName(this.deps.db, invoiceId); }

  /** The Finder (src/finder/): what these invoices say together. It reads, and changes nothing but its own notes. */
  finder(paid: readonly string[], refused: readonly string[] = []): Promise<FinderResult> {
    return finderRun(this.deps.db, this.now(), { paid, refused, own: this.deps.company.name, mayPay: (i) => this.mayPay(i) });
  }

  private monthDesk(): MonthEndDesk { return { db: this.deps.db, now: () => this.now(), company: this.deps.company.name, finder: () => this.finder([]) }; }
  private looking: Promise<unknown> = Promise.resolve();
  private looksAt = new Map<string, Promise<void>>();
  /** The month-end clerk (./monthEnd.ts): what is missing, odd or open in a month that is over. It reads. Null: the month is not over. */
  async monthEnd(month: string): Promise<MonthEndView | null> { return endedMonth(month, this.now()) ? monthEndNow(this.monthDesk(), month) : null; }
  /** A person's press on one line; then the books follow. */
  async monthEndPress(p: { month: string; id: string; about: string; answer: "book" | "leave" | "open"; invoices?: string[]; person: string }): Promise<{ ok: true; view: MonthEndView } | { ok: false; code: string; reason: string }> {
    if (!endedMonth(p.month, this.now())) return { ok: false, code: "not_over", reason: "this month is not over yet" };
    const { person, ...rest } = p;
    try { return { ok: true, view: await monthEndPress(this.monthDesk(), { ...rest, by: person }, (press) => this.act(async () => { press(); await this.settle(null); })) }; }
    catch (e) { if (e instanceof MonthEndRefused) return { ok: false, code: e.code, reason: e.message }; throw e; }
  }
  /** The Controller agent looks at the month, beside everything else and on the company's own budget; code's list stands without it. One look at a time. */
  async monthEndLook(month: string): Promise<MonthEndView | null> {
    if (!endedMonth(month, this.now())) return null;
    // Asked twice for one month: one look. Another month waits for its turn and is looked at then.
    let look = this.looksAt.get(month);
    if (!look) {
      look = this.looking.then(() => this.withClaude(`engine.month_end:${month}`, async (_reader, agents) => monthEndLook(this.monthDesk(), month, agents.client), true)).finally(() => { this.looksAt.delete(month); });
      this.looksAt.set(month, look); this.looking = look.catch(() => undefined);
    }
    await look;
    // What it said stands in the audit log: the read model follows.
    if (this.deps.feed) await this.act(() => this.tell());
    return monthEndNow(this.monthDesk(), month);
  }
  /** The month for the accountant, as one ZIP. */
  async monthEndPackage(month: string, names: Record<string, string> = {}, lang?: "en" | "nl"): Promise<{ name: string; bytes: Uint8Array } | null> {
    return endedMonth(month, this.now()) ? monthEndPackage(this.monthDesk(), month, lang ?? this.deps.company.lang, names) : null;
  }

  /** A supplier's statement of account beside its invoices here (src/statement/): it reads, and writes nothing. Null: no such document. */
  statement(id: string, paid: readonly { id: string; on: string | null }[] = [], refused: readonly string[] = [], unsure: readonly string[] = []): Promise<StatementView | null> {
    return statementView(this.deps.db, id, { own: this.deps.company.name, paid, refused, unsure }, this.now());
  }

  /** The same for a sheet somebody has open, a row of it a line: nothing of it is kept. */
  statementText(text: string, paid: readonly { id: string; on: string | null }[] = [], refused: readonly string[] = [], unsure: readonly string[] = []): SheetView {
    return statementTextView(this.deps.db, text, { own: this.deps.company.name, paid, refused, unsure }, this.now());
  }

  /** Whether nothing stops or questions a payment of this invoice now, so a page may say "pay it by": the stop, a freeze, a hold, a twin, a direct debit, a payment the bank may show already, a supplier not on file or whose account the execution guard would refuse. */
  private mayPay(i: ApInvoiceRow): boolean {
    if (i.unopened) return false;
    const db = this.deps.db, v = this.view(i), payee = { vendor: i.vendor, iban_sha256: ibanSha(i.reading.iban) };
    // The account on file is asked what the execution guard asks: cooling off, called back, and what its bank answered.
    const ben = db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE status = 'ACTIVE' AND lower(name) = lower(?)").all(i.vendor) as { beneficiary_id: string }[];
    if (!ben.length) return false;
    try {
      for (const b of ben) {
        const terms = { ...payee, kind: "invoice_payment", beneficiary_id: b.beneficiary_id, amount: i.total, currency: i.currency };
        if (coolingRefusal(db, terms, secureTimes(db, this.now()).waiting) || callbackRefusal(db, terms) || vopRefusal(db, terms)) return false;
      }
    } catch { return false; }
    if (halt(db, this.now()) || frozenPayee(db, payee) || (i.proposal_id && guardHoldRefusal(db, i.proposal_id, payee))) return false;
    return !v.same_invoice && !v.debit_hold && !v.unmatched_lines && (v.payable || (i.status === "waiting_cfo" && !v.own_bank));
  }

  invoice(id: string): InvoiceView | null {
    const inv = apInvoice(this.deps.db, id);
    return inv ? this.view(inv) : null;
  }

  private findingView(f: ApInvoiceRow["findings"][number]): FindingView {
    const out: FindingView = { level: f.level, code: f.code, message: f.detail };
    if (f.twin_of) out.twin_of = f.twin_of;
    if (f.replaced_by) out.replaced_by = f.replaced_by;
    if (f.cleared) out.cleared = true;
    if (f.signals?.length) out.signals = f.signals.map((x) => ({ ...x }));
    const id = f.of ?? f.twin_of;
    const e = id ? apInvoice(this.deps.db, id) : null;
    if (e) out.earlier = { id: e.id, vendor: e.vendor, invoice_no: e.invoice_no, currency: e.currency, total: e.total, issue_date: e.issue_date, paid_at: e.paid_at, status: e.status, status_words: t(this.deps.company.lang, `status.${e.status}`) };
    return out;
  }

  /** An invoice the negotiation replaced says so, naming its replacement (supersede, below). */
  private supersededBy(inv: ApInvoiceRow): string | null {
    if (inv.status !== "rejected") return null;
    const row = this.deps.db.prepare("SELECT payload_json FROM audit_log WHERE event = 'ap.superseded' AND subject = ? ORDER BY seq DESC LIMIT 1").get(inv.id) as { payload_json: string } | undefined;
    if (!row) return null;
    const p = JSON.parse(row.payload_json) as { by?: string; invoice_no?: string };
    return `Superseded by the negotiated terms (${p.by ?? "?"}, ${p.invoice_no ?? "?"})`;
  }

  /** The supplier's notice that holds this bill: its own, or the one on another copy of it (`held`: the held bills, where they were read for a whole list). */
  private debitOf(inv: ApInvoiceRow, held?: readonly Held[]): InvoiceView["debit_hold"] | null {
    const db = this.deps.db, own = debitAsked(db, inv, held);
    if (own || inv.status === "paid" || inv.status === "rejected" || inv.status === "paid_elsewhere" || !nothingSent(db, inv)) return own;
    const other = heldThrough(inv, held ?? heldBills(db));
    return other ? { notice: `N-${latestNotice(db, other.id)}`, says: `${DIRECT_DEBIT_SAYS} Invoice ${other.id} says so`, of: other.id } : null;
  }

  /** The account an invoice asks to be paid to, as this ledger keeps one (src/db/accountMark.ts); null where it names none or its key is away. */
  private askedAccount(inv: ApInvoiceRow): string | null {
    if (!inv.reading.iban) return null;
    try { return accountMark(this.deps.db, ibanSha(inv.reading.iban)); } catch (e) { if (e instanceof AccountsHeld) return null; throw e; }
  }

  private view(inv: ApInvoiceRow, held?: readonly Held[], naming?: ReadonlyMap<string, string[]>, links?: CopyLinks, history?: ReturnType<typeof ledgerHistory>, named?: () => readonly CreditNamed[]): InvoiceView {
    const same = this.sameInvoice(inv, naming), own = inv.proposal_id ? ownBankState(this.deps.db, inv.proposal_id) : null;
    return {
      id: inv.id, status: inv.status, status_words: this.supersededBy(inv) ?? (own && inv.status === "waiting_cfo" ? ownBankWords(own, this.deps.company.lang) : null) ?? t(this.deps.company.lang, `status.${inv.status}`), payable: !inv.unopened && inv.doc_kind !== "credit_note" && actionsFor(inv).pay.allowed,
      vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date, read_by: inv.read_by,
      issue_date: inv.issue_date, paid_at: inv.paid_at, received_at: inv.received_at,
      findings: [...(inv.unopened ? [UNOPENED] : []), ...findingsTold(inv).map((f) => this.findingView(f))],
      checks_passed: checksPassed(inv),
      doc_sha256: inv.doc_sha256,
      ...((o) => (o ? { text_opinion: o } : {}))(opinionKept(this.deps.db, inv.doc_sha256)),
      proposal: inv.proposal_id ? this.proposal(inv.proposal_id, held, named) : null,
      alone_limit: this.aloneLimitOf(inv),
      ...((s) => (s ? { self_paid: s } : {}))(selfPaidView(this.deps.db, inv)),
      ...((c) => (c ? { case: c } : {}))(caseOf(this.deps.db, inv, this.deps.company.name)),
      ...((l) => (l ? { linked_order: l } : {}))(linkedView(this.deps.db, inv)),
      ...(same ? { same_invoice: same } : {}),
      ...((o) => (o ? { outside: o } : {}))(outsideView(this.deps.db, inv, this.now())),
      ...(HELD.has(inv.status) && !inv.unopened ? { hold: ((r) => ({ ...holdAsked(inv), clear: r === null, refusal: r }))(holdClearRefusal(this.deps.db, inv)) } : {}),
      ...((c) => (c.length ? { credited_by: c } : {}))(HELD.has(inv.status) ? inv.findings.flatMap((f) => (f.code === "credited_by_note" && f.of && !f.cleared ? creditNow(this.deps.db, inv.id, f.of) ?? [] : [])) : []),
      ...((d) => (d ? { debit_hold: d } : {}))(this.debitOf(inv, held)),
      ...(own ? { own_bank: own } : {}),
      ...((l) => (l.length ? { unmatched_lines: l } : {}))(this.strayLines(inv, links)),
      ...(!inv.unopened && inv.findings.some((f) => f.code === "sandbox_real_iban") && inv.status === "blocked" ? { would: { ...this.wouldOf(inv), copy: copyRangeRefusal({ id: inv.id, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date }) }, own_checked: ownCheckStands(this.deps.db, inv, this.now(), history), ...((d) => (d === undefined ? {} : { own_debit: d }))(ownDebit(this.deps.db, inv, held)), ...((a) => (a ? { account_sha256: a, account_token: this.accountTokens([ibanSha(inv.reading.iban)])[0]! } : {}))(history ? this.askedAccount(inv) : null) } : {}),
      ...(this.deps.sandbox ? ((c) => (c ? { practice_copy: c } : {}))(this.copyLinkOf(inv.id)) : {}),
      ...(this.deps.sandbox && this.deps.db.prepare("SELECT 1 FROM audit_log WHERE event = ? AND subject = ? LIMIT 1").get(PRACTICE_MADE, inv.id) ? { practice: true as const } : {}),
      ...(inv.status === "needs_vendor" && !inv.unopened ? { new_supplier: this.newSupplierOf(inv, held) } : {}),
      ...(this.deps.sandbox && !inv.unopened && inv.reading.iban && inv.reading.iban.replace(/\s+/g, "").length >= 8 ? { account_ending: inv.reading.iban.replace(/\s+/g, "").slice(-4) } : {}),
      ...(inv.doc_kind === "credit_note" ? { credit_note: { of: inv.credits_no ?? "", accepted: creditCounts(inv) ? inv.credit_accepted_at : null, can: creditUnverified(inv) && !inv.unopened, ...((h) => (h.length ? { holds: h } : {}))(heldByCredit(this.deps.db, inv.id)) } } : {}),
      ...((d) => (d ? { account_denied: d } : {}))(accountDenied(this.deps.db, inv)),
      ...this.fixOf(inv),
      ...((d) => (d ? { printed_discount: d } : {}))(this.discountOn(inv)),
    };
  }

  /** What decides whether one passkey is enough for a new supplier (src/policy/testSupplier.ts). */
  private testSupplier(): TestSupplier {
    return { ibanAllowed: this.deps.sandbox ? (iban) => this.deps.sandbox!.ibanAllowed(iban) : null, bank: this.deps.bankNow?.() ?? null };
  }

  /** Where a new supplier would be added, as last asked; null while nobody could say, and then no page promises that one passkey is enough. */
  private addsAt: "simulated" | "airwallex" | null = null;

  /** Asked before an invoice that waits for its supplier is shown, so the page promises what the engine will decide (newSupplierOf). */
  async askSupplierBank(): Promise<void> {
    if (!this.deps.sandbox || !this.deps.supplierBank || !this.deps.db.prepare("SELECT 1 FROM ap_invoices WHERE status = 'needs_vendor' LIMIT 1").get()) return;
    try { this.addsAt = await this.deps.supplierBank(); } catch { this.addsAt = null; }
  }

  /**
   * InvoiceView.new_supplier. Read only. Whether one passkey is enough is oneCouldSign's to say, as when the proposal is
   * filed and again when the signature comes (recordOneSigns, stillOne), about the bank the supplier would go to now.
   */
  private newSupplierOf(inv: ApInvoiceRow, held?: readonly Held[]): NonNullable<InvoiceView["new_supplier"]> {
    const { db, sandbox } = this.deps, waits = db.prepare("SELECT p.proposal_id FROM payee_adds a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.source = ? AND a.status = 'PROPOSED' AND p.status = 'PENDING_APPROVAL' ORDER BY a.created_at DESC LIMIT 1").get(inv.id) as { proposal_id: string } | undefined;
    const row = waits ? db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(waits.proposal_id) as { kind: string; terms_json: string } : { kind: "payee_add", terms_json: "{}" };
    const one = oneCouldSign(db, this.deps.supplierBank ? { ...this.testSupplier(), bank: this.addsAt } : this.testSupplier(), { iban: inv.reading.iban, accountNumber: inv.reading.account_number, routingValue: inv.reading.routing_value });
    const two = fourEyes(db, row, undefined, this.now());
    // One that waits was filed as one passkey's or two people's: it stays two, and one that no longer could becomes two when it is signed.
    return { test_account: !!sandbox && sandbox.ibanAllowed(inv.reading.iban), two_people: waits ? two || (!one && oneSigns(db, row)) : two && !one, proposal: waits ? this.proposal(waits.proposal_id, held) : null };
  }

  /** Whether a model could be asked to read a document again: the engine's Claude access, or a reader that reads pages. */
  private modelReads(): boolean {
    return !!this.deps.claude || typeof (this.deps.reader as { askPdf?: unknown }).askPdf === "function";
  }

  /** What a person may do about the reading, and did (InvoiceView.fix); nothing where neither is so. */
  private fixOf(inv: ApInvoiceRow): Pick<InvoiceView, "fix" | "reading"> {
    if (inv.unopened) return {};
    const c = correctionOf(this.deps.db, inv.id), { why, first } = correctionState(this.deps.db, inv, this.now()), can = why === null, unread = unreadYet(this.deps.db, inv);
    if (!c && !can && !first) return {};
    return {
      fix: { can, ...(first ? { first } : {}), unread, again: unread && this.modelReads(), ...(c ? correctionView(c) : { fields: [], times: [] }) },
      reading: { subtotal: inv.subtotal, tax: inv.tax, bic: inv.bic, reference: inv.reading.reference },
    };
  }

  /** The bank's lines without a reference that this bill could be of (src/payouts/unmatchedLines.ts); none for a bill that is paid or refused. */
  private strayLines(inv: ApInvoiceRow, links?: CopyLinks): UnmatchedLine[] { return strayLines(this.deps.db, inv, links); }

  private side(inv: ApInvoiceRow): InvoiceSide {
    const p = this.deps.db.prepare("SELECT beneficiary_id, iban_last4 FROM beneficiaries WHERE status = 'ACTIVE' AND lower(name) = lower(?) ORDER BY beneficiary_id LIMIT 1").get(inv.vendor) as { beneficiary_id: string; iban_last4: string } | undefined;
    return { id: inv.id, vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, issue_date: inv.issue_date, received_at: inv.received_at, status: inv.status,
      status_words: t(this.deps.company.lang, `status.${inv.status}`), iban_last4: inv.iban_last4, payee: p ? { beneficiary_id: p.beneficiary_id, iban_last4: p.iban_last4 } : null };
  }

  /** The other suppliers' invoices this one is held with, whichever of the two the hold or the finding is on: at least every one a rejection of it sets free (freedBy). */
  private sameInvoice(inv: ApInvoiceRow, naming?: ReadonlyMap<string, string[]>): NonNullable<InvoiceView["same_invoice"]> | null {
    if (inv.status === "rejected") return null;
    const db = this.deps.db, holds = openCloneHolds(db, inv.id);
    const ids = new Set([...inv.findings.filter((f) => f.other_supplier && f.of).map((f) => f.of!), ...holds.map((h) => h.other_invoice_id), ...freedBy(db, inv.id, naming)]);
    ids.delete(inv.id);
    const others = [...ids].map((id) => apInvoice(db, id)).filter((x): x is ApInvoiceRow => !!x && x.status !== "rejected");
    // A hold left on an invoice that was paid after all (its payout was at the bank already) stops nothing any more.
    return others.length ? { held: holds.length > 0 && inv.status !== "paid" && inv.status !== "paid_elsewhere", mine: this.side(inv), others: others.map((x) => this.side(x)) } : null;
  }

  /** What Purser would do with a sandbox company's real-IBAN invoice if it were live (InvoiceView.would): words only. */
  private wouldOf(inv: ApInvoiceRow): NonNullable<InvoiceView["would"]> {
    const rest = inv.findings.filter((f) => f.code !== "sandbox_real_iban");
    const status = statusOf(rest);
    const first = (level: string) => rest.find((f) => f.level === level) ?? null;
    if (status === "blocked") { const f = first("block"); return { route: "block", code: f?.code ?? null, reason: f?.detail ?? null }; }
    if (status === "needs_review") { const f = first("review"); return { route: "hold", code: f?.code ?? null, reason: f?.detail ?? null }; }
    if (status === "needs_vendor") { const f = first("wait"); return { route: "wait", code: f?.code ?? null, reason: f?.detail ?? null }; }
    const cfo = rest.find((f) => CFO_FINDINGS.has(f.code));
    if (cfo) return { route: "ask_cfo", code: cfo.code, reason: cfo.detail };
    const lim = this.aloneLimitOf(inv);
    return lim && lim.within ? { route: "pay_alone", code: null, reason: null } : { route: "ask_cfo", code: null, reason: null };
  }

  /**
   * The discount the supplier prints for paying early, as one line to show (src/ap/printedDiscount.ts): only while its
   * last day has not passed, and only on a bill nothing holds. A bill blocked only because its bank account is real (a
   * sandbox) counts as what Purser would do with it live; a new supplier's says "check who they are first". Nothing reads
   * it but the page: no amount, plan or hold changes, and Purser itself pays the full total.
   */
  private discountOn(inv: ApInvoiceRow): InvoiceView["printed_discount"] | null {
    const live = inv.status === "ready" || inv.status === "waiting_cfo", would = inv.status === "blocked" && inv.findings.some((f) => f.code === "sandbox_real_iban") ? this.wouldOf(inv) : null;
    const first = (inv.status === "needs_vendor" || would?.route === "wait") && inv.findings.filter((f) => f.level === "wait").every((f) => f.code === "new_supplier");
    if (!live && !first && would?.route !== "pay_alone" && would?.route !== "ask_cfo") return null;
    const offer = discountOf(this.deps.db, inv.doc_sha256);
    if (!offer || this.sameInvoice(inv) || this.debitOf(inv)) return null;
    // Signed, or filed for the company's own bank: what is paid is settled.
    if (inv.proposal_id && (ownBankState(this.deps.db, inv.proposal_id) || this.proposal(inv.proposal_id)?.status !== "PENDING_APPROVAL")) return null;
    const d = discountNow(offer, inv, this.now().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }));
    return d ? { ...d, check_first: first, purser_pays_all: live } : null;
  }

  /** Those on bills that can be paid, the nearest last day first: the line on Home. A new supplier's stands there as held, so its discount is said on the invoice only: a deadline beside a held bill is the hurry a thief wants. */
  private discountsNow(): { discounts?: { id: string; vendor: string; currency: string; until: string; keep: string }[] } {
    const all = billsWithDiscount(this.deps.db).map((id) => apInvoice(this.deps.db, id)).filter((x): x is ApInvoiceRow => !!x)
      .flatMap((inv) => { const d = this.discountOn(inv); return d && !d.check_first ? [{ id: inv.id, vendor: inv.vendor, currency: inv.currency, until: d.until, keep: d.keep }] : []; });
    return all.length ? { discounts: all.sort((a, b) => (a.until < b.until ? -1 : 1)).slice(0, 20) } : {};
  }

  /** The practice copy made of this invoice, or the invoice this copy was made of (ap.practice_copy); null for any other. */
  private copyLinkOf(id: string): { of: string } | { id: string } | null {
    const r = this.deps.db.prepare("SELECT subject, json_extract(payload_json, '$.of') AS of FROM audit_log WHERE event = 'ap.practice_copy' AND (subject = ? OR json_extract(payload_json, '$.of') = ?) ORDER BY seq DESC LIMIT 1").get(id, id) as { subject: string; of: string } | undefined;
    return r ? (r.subject === id ? { of: r.of } : { id: r.subject }) : null;
  }

  /**
   * A practice copy of the company's own invoice (22 Dec 2026; src/lib/practiceCopy.ts, the free trial's test copy from the
   * same code): a sandbox company only. The original, blocked because its bank account is real, stays exactly as it is and
   * is never payable here. The copy is an invoice of its own: its own number, a supplier on file with a test IBAN, "Practice
   * copy" in its number (so in the terms that are signed), on the page and in its note. It goes through the inbox and every
   * check like any other. An original the checks would hold, were it live, gives no copy. One copy per invoice.
   */
  practiceCopy(id: string, by: string): Promise<{ ok: true; copy: InvoiceView; of: string; again: boolean } | { ok: false; code: string; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      const no = (code: string, reason: string) => ({ ok: false as const, code, reason });
      if (!this.deps.sandbox) return no("not_sandbox", "practice copies are for a sandbox company only: nothing was made");
      const row = apInvoice(db, id);
      if (!row) return no("not_found", "no such invoice in this company");
      const link = this.copyLinkOf(id);
      if (link && "of" in link) return no("copy_of_copy", "this is a practice copy already");
      if (link) return { ok: true as const, copy: this.invoice(link.id)!, of: id, again: true };
      const inv = this.view(row);
      if (!inv.would) return no("copy_not_needed", "only an invoice blocked for its real bank account gets a practice copy: nothing was made");
      if (inv.same_invoice?.held || heldByChecks(inv.would)) return no("copy_held", "the checks hold this invoice, so no practice copy is made of it: decide about the invoice first");
      const of = { id, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, due_date: inv.due_date };
      const range = copyRangeRefusal(of);
      if (range) return no(`copy_${range}`, range === "amount" ? "a practice copy takes 100 to 5,000 in the sandbox: nothing was made" : "a practice copy takes euros or dollars in the sandbox: nothing was made");
      const sup = this.suppliers()[0];
      if (!sup) return no("no_supplier", "this company has no practice supplier on file yet: nothing was made");
      let out: UploadResult | ComposeRefusal | null = null;
      for (const input of copyInputs(of, sup, PRACTICE, now)) {
        out = await this.write(input, true, copyVat(row));
        if (!("refused" in out) || out.refused.field !== "invoice_no") break;
      }
      if (!out || "refused" in out || !out.invoice) return no("copy_refused", out && "refused" in out ? out.refused.message : "the practice copy could not be filed");
      audit(db, "human", "ap.practice_copy", out.invoice.id, { of: id, by }, now);
      return { ok: true as const, copy: this.invoice(out.invoice.id)!, of: id, again: false };
    });
  }

  private aloneLimitOf(inv: ApInvoiceRow): { currency: string; amount: string; within: boolean } | null {
    const limit = aloneLimit(this.deps.db);
    return limit && { ...limit, within: limitRule(limit, inv.currency, inv.total).rule === null };
  }

  /**
   * Files the invoice's payment for the CFO's approval. A reason not to (the engine's own words) comes back, and no
   * proposal is made. Within the company's limit to pay alone, when the agents and code's checks say pay (src/ap/pay.ts
   * payAlone), code approves the exact terms and the agent's payment runs at once, like an approved one: `alone` says
   * so, and `settled` what followed (the proposal comes back EXECUTED, or FAILED with the reason in settled.error).
   * `via`: an outside agent's channel and key id (src/engine/requestedBy.ts), checked first, recorded with the proposal;
   * with it the payment is never paid alone, always filed for the CFO's Face ID.
   * `personFirst`: why a person looks at it whatever the limit; it only ever makes this stricter.
   * `by` "pressed": a person pressed Pay, which the cloud's route says for somebody signed in and nobody else; without it code pays alone only
   * what its own rules read the same (src/ap/pay.ts `pressed`).
   * `by` "self": nobody pressed Pay, it is started by the CFO's signed rule (selfPay below); every condition of that rule is asked
   * once more here, before anything is planned. It too only makes this stricter.
   * `from` "own_bank": as a file for the company's own bank (src/payouts/ownBank.ts); never paid alone, and no agent plans it.
   */
  propose(invoiceId: string, via?: ProposeVia, from?: "own_bank", personFirst?: string, by?: "pressed" | "self"): Promise<{ ok: true; proposal: ProposalView; alone?: PaidAlone; settled?: Settled; alone_declined?: AloneDeclined } | { ok: false; reason: string }> {
    // 2 Dec (should-fix 6): an outside agent's key id is checked before anything is planned or filed.
    const refused = proposeViaRefusal(via);
    if (refused) return Promise.resolve({ ok: false, reason: refused });
    return this.act(async () => {
      const { db, rails } = this.deps;
      const self = by === "self", no = self ? selfPayRefusal(this.selfPayAsk(), invoiceId, true) : null;
      if (no) return { ok: false, reason: `it is not paid by itself any more: ${no}` };
      try {
        // Task A6: the Payer proposes the rail, the day and the currency on the engine's plan when the CFO opens Pay. It may
        // only propose within that plan: held or off the plan, code's plan stands and is filed for Face ID, labelled.
        // The Payer's early answer, finished or on its way, is used if Pay's plan is the same case (src/ap/payerAgent.ts payerGate).
        this.settleAgreed(); // Negotiated terms cut off half way are finished, or taken back, before anything is paid.
        const early = from ? null : await this.takeEarlyPayer(invoiceId);
        // Who asked (via) is written by createProposal in the proposal's own transaction (src/engine/requestedBy.ts).
        const out = await withRequester(via, invoiceId, () => this.withClaude(`engine.propose:${invoiceId}`, (reader, agents, notes) => payApInvoice(db, rails.rail, invoiceId, this.now(), this.deps.reviewNoteOnPay === false ? undefined : reader, { on: agents.on, claude: agents.client, planStands: true, ...(notes ? { notes } : {}), ...(early ? { early } : {}), ...(from ? { from } : {}), ...(via ? { neverAlone: true } : by === "pressed" ? { pressed: true } : {}), ...(personFirst ? { personFirst } : {}), ...(self ? { startedItself: (pid: string) => noteSelfPaid(db, invoiceId, pid, this.now()) } : {}), ...(this.deps.sandbox ? { practiceBank: (terms: string) => this.planBankOf(terms) } : {}), ...this.vopAgent() })));
        if (out.kind !== "proposed") return { ok: false, reason: out.reason };
        // A pilot's practice payment, planned at the made-up bank: written down with its terms (src/policy/practiceNow.ts).
        if (!from && !out.alone && this.deps.sandbox) {
          const bank = this.planBankOf(out.proposal.terms_json);
          recordPracticePlanned(db, out.proposal.proposal_id, bank, this.now());
          // Any other single payment of a sandbox company there goes out at once too, once it is signed: one Face ID and done.
          recordTestPlanned(db, out.proposal.proposal_id, { sandbox: true, bank, account: this.testAccountOf(out.proposal.terms_json, apInvoice(db, invoiceId)?.reading.iban ?? "") }, this.now());
        }
        // The agent pays it alone: approved by code within the limit, run now as any approved payment is.
        const settled = out.alone ? await this.pay(out.proposal.proposal_id) : null;
        const proposal = this.proposal(out.proposal.proposal_id);
        if (!proposal) return { ok: false, reason: `${out.proposal.proposal_id} was filed but is not in the ledger` };
        // 21 Nov: within the limit to pay alone but filed for the CFO, the answer says who did not say pay, and why.
        return { ok: true, proposal, ...(out.alone && settled ? { alone: out.alone, settled } : {}), ...(out.declined ? { alone_declined: out.declined } : {}) };
      } catch (e) {
        return { ok: false, reason: message(e) };
      } finally {
        // Planning a payment locks a quote at the bank: the stand-in must still know it when the approval comes.
        this.deps.afterMoney?.();
      }
    });
  }

  private selfPayAsk(): SelfPayAsk {
    return { db: this.deps.db, now: this.now(), sandbox: !!this.deps.sandbox, mayPay: (inv) => this.mayPay(inv), maybeTwice: (inv) => { const v = this.view(inv); return !!v.same_invoice || !!v.unmatched_lines?.length; } };
  }
  /** Where the CFO's rule for invoices that are paid by themselves stands, and how much of today is used. `of`: with why this invoice would not be paid by it now (null: nothing speaks against it). Reads only. */
  selfPayState(of?: string): Promise<SelfPayState> { return this.act(async () => ({ ...selfPayState(this.deps.db, this.now()), ...(of === undefined ? {} : { refused: selfPayRefusal(this.selfPayAsk(), of) }) })); }

  /**
   * An invoice that came in with the mail, paid without anybody pressing anything (./selfPay.ts): when the CFO's own signed
   * rule allows it and nothing questions it, `pay` files its payment as a person's "Pay" does. One try in the life of an
   * invoice, written down before it begins. `pay` is propose() with `self`, at the bank the cloud chooses, and nothing else.
   */
  async selfPay(invoiceId: string, pay: () => Promise<{ ok: true; proposal: { id: string }; alone_declined?: AloneDeclined } | { ok: false; reason: string }>): Promise<SelfPayAnswer> {
    const { db } = this.deps;
    const no = await this.act(async () => { const why = selfPayRefusal(this.selfPayAsk(), invoiceId); if (!why) startSelfPay(db, invoiceId, this.now()); return why; });
    if (no) return { outcome: "waits", why: no };
    const out = await pay().catch((e: unknown) => ({ ok: false as const, reason: message(e) }));
    return this.act(async (): Promise<SelfPayAnswer> => {
      const now = this.now(), inv = apInvoice(db, invoiceId), id = selfPaidBy(db, invoiceId) ?? (inv?.proposal_id && mayStillPay(db, inv.proposal_id) ? inv.proposal_id : null);
      if (id) {
        // Code approved it, whatever went wrong since. Where it stands is the bank's to say, never this answer's. While it may still
        // be paid it keeps its place in the day. One that the execution guard declined can not: it is a person's, as any that waits.
        if (inv?.status === "paid" && inv.proposal_id === id) return { outcome: "paid", proposal_id: id };
        if (payoutUnderWay(db, id)) return { outcome: "sent", proposal_id: id };
        if (mayStillPay(db, id)) return { outcome: "waits", why: "stopped", proposal_id: id, may_still_pay: true };
        noteSelfWaits(db, invoiceId, "stopped", id, now);
        await this.tell();
        return { outcome: "waits", why: "stopped", proposal_id: id };
      }
      const proposal = out.ok ? out.proposal.id : inv?.proposal_id ?? null, again = selfPayRefusal(this.selfPayAsk(), invoiceId, true);
      const why: SelfPayWhy = out.ok ? whyDeclined(out.alone_declined?.by) : again ?? "not_payable";
      noteSelfWaits(db, invoiceId, why, proposal, now);
      await this.tell();
      return { outcome: "waits", why, ...(proposal ? { proposal_id: proposal } : {}) };
    });
  }

  /** Where a pilot's first signature is best spent: the first practice invoice that can be paid at once and that nothing holds. */
  private practiceStart(now: Date): { practice_first?: string; practice_limit?: { currency: string; amount: string } } {
    if (!this.deps.sandbox) return {};
    const l = practiceLimitInForce(this.deps.db), limit = l ? { practice_limit: { currency: l.currency, amount: l.amount } } : {};
    const id = practiceFirst(this.deps.db, now, (b) => this.deps.planBank?.(b) ?? null).find((x) => { const i = this.invoice(x); return !!i && (i.payable || i.proposal !== null) && !i.same_invoice?.held; });
    return { ...(id ? { practice_first: id } : {}), ...limit };
  }

  /** The approver switches the practice limit on or off (src/policy/practiceAlone.ts): a sandbox company only, for invoices Purser made itself. */
  practiceLimit(by: string, on = true): Promise<{ ok: true; state: "on" | "off" | "own_limit" } | { ok: false; reason: string }> {
    return this.act(async () => (this.deps.sandbox ? { ok: true as const, state: (on ? switchPracticeLimitOn : switchPracticeLimitOff)(this.deps.db, by, this.now()) } : { ok: false as const, reason: "the practice limit is for a sandbox company only: nothing was changed" }));
  }

  /** The bank this payment is planned at, as the rail says it now; null when nobody can say. */
  /** Whether the payee these terms pay has, on file, the published test account the invoice names. */
  private testAccountOf(termsJson: string, iban: string): boolean {
    if (!iban || !this.deps.sandbox?.ibanAllowed(iban)) return false;
    try {
      const id = (JSON.parse(termsJson) as { beneficiary_id?: unknown }).beneficiary_id, on = this.deps.db.prepare("SELECT iban_sha256 FROM beneficiaries WHERE beneficiary_id = ? AND status = 'ACTIVE'").get(String(id)) as { iban_sha256: string } | undefined;
      return !!on && sameAccount(this.deps.db, on.iban_sha256, ibanSha(accountKey({ iban } as BankDetails)));
    } catch { return false; }
  }

  private planBankOf(termsJson: string): string | null {
    try { const id = (JSON.parse(termsJson) as { beneficiary_id?: unknown }).beneficiary_id; return typeof id === "string" ? this.deps.planBank?.(id) ?? null : null; } catch { return null; }
  }

  /** What an approved payment's page needs beside its terms: its batch, and the check that refused it (or its batch). */
  private stoodStill(id: string): Pick<ProposalView, "batch" | "blocked"> {
    const batch = signedBatchOf(this.deps.db, id), b = blockedApprovals(this.deps.db, this.now()).find((x) => x.proposal_id === id || x.proposal_id === batch);
    return { ...(batch ? { batch } : {}), ...(b ? { blocked: { check: b.check, ...((at) => (at ? { in_batch: at } : {}))(batchNamed(b.reason)) } } : {}) };
  }

  proposal(id: string, collected?: readonly Held[], named: () => readonly CreditNamed[] = this.namedOnce()): ProposalView | null {
    const p = this.deps.db.prepare("SELECT proposal_id, kind, status, terms_sha256, terms_json, expires_at FROM proposals WHERE proposal_id = ?").get(id) as
      { proposal_id: string; kind: string; status: string; terms_sha256: string; terms_json: string; expires_at: string } | undefined;
    if (!p) return null;
    const shownTerms = JSON.parse(p.terms_json) as Record<string, unknown>, other = this.deps.company.lang === "nl" ? "en" : "nl";
    const reasons = p.status === "PENDING_APPROVAL" ? secondKeyReasons(this.deps.db, p, this.now()) : [];
    let second_key: ProposalView["second_key"];
    if (reasons.length) {
      ensureSecondKeyTables(this.deps.db);
      // Only factors whose key is still active count, by whose key it is, as decide() counts them (factorsByPerson).
      const given = factorsByPerson(this.deps.db, p.proposal_id, p.terms_sha256).map(({ who, keys }) => ({ who, passkey: keys.find((k) => k.factor === "passkey")?.credential_id ?? null, security_key: keys.some((k) => k.factor === "security_key") }));
      const signed = { passkey: given.some((g) => g.passkey !== null), security_key: given.some((g) => g.security_key) };
      const keys = (this.deps.db.prepare("SELECT credential_id FROM security_keys WHERE status = 'ACTIVE' ORDER BY enrolled_at").all() as { credential_id: string }[]).map((r) => r.credential_id);
      // What is left is one person's: two people's keys are never added up (factorsByPerson). So each person with a
      // key in has their own sentence, and the general one is that person's only while they are the only one.
      const left = (has: { passkey: boolean; securityKey: boolean }) => secondKeyMessage(reasons, has);
      const own = (this.deps.db.prepare("SELECT credential_id, label FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at, credential_id").all() as { credential_id: string; label: string }[]).map((k) => ({ id: k.credential_id, who: signerOf(this.deps.db, k.credential_id, k.label) }));
      const people = given.map(({ who, passkey, security_key }) => ({
        passkey, security_key, passkeys: own.filter((k) => sameHolder(k.who, who)).map((k) => k.id), message: left({ passkey: passkey !== null, securityKey: security_key }),
      }));
      const nobody = left({ passkey: false, securityKey: false });
      second_key = { reasons, message: people.length === 1 ? people[0]!.message : nobody, security_keys: keys, signed, ...(people.length ? { people, message_new: nobody } : {}) };
    }
    const signed = signedNote(this.deps.db, id);
    // A batch: read by a model as soon as one of its lines was.
    const reads = [id, ...(p.kind === BATCH_KIND ? batchLinesOf(this.deps.db, id).map((l) => l.proposal_id) : [])].map((x) => (this.deps.db.prepare("SELECT read_by FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(x) as { read_by: string } | undefined)?.read_by);
    const shown = p.status === "PENDING_APPROVAL" ? spcTermsOf(p.kind, JSON.parse(p.terms_json) as unknown) : null;
    const spc = shown ? { ...spcRequestOf(shown, this.deps.rp.origin), ...(browserConfirmRequired(this.deps.db, p) ? { required: true as const } : {}) } : null;
    // Round 7 (third review F5): a payment of an invoice held as a possible copy of another supplier's says so where the
    // CFO signs; the execution guard refuses it until a person decides (src/policy/cloneHold.ts).
    const held = cloneHoldWarnings(this.deps.db, p.proposal_id);
    // Before it is signed, and while it can still be cancelled: the bank may show this bill paid already, outside Purser.
    const billId = ["PENDING_APPROVAL", "APPROVED"].includes(p.status) ? (this.deps.db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(id) as { id: string } | undefined)?.id : undefined;
    const bill = billId ? apInvoice(this.deps.db, billId) : null, lines = bill ? this.strayLines(bill) : [];
    // All that is said before a signature, in each language whole: a reader of the other one misses no warning.
    const strays = (lang: "en" | "nl") => [...lines.map((l) => unmatchedWarning(l, lang)), ...(bill ? thrownFileWarnings(this.deps.db, { ...bill, iban: bill.unopened ? undefined : bill.reading.iban }, lang) : [])];
    // 22 Dec 2026: the same for a bill the supplier collects itself (src/policy/debitHold.ts).
    const debit = p.status === "PENDING_APPROVAL" || p.status === "APPROVED" ? directDebitWarnings(this.deps.db, p.proposal_id, collected) : [];
    // 24 Dec 2026: the earlier payments to the same payee that make this one need a second person, and the total (src/policy/fourEyes.ts).
    const split = (lang: "en" | "nl") => ((w) => (w ? [w] : []))(p.status === "PENDING_APPROVAL" ? splitWarning(this.deps.db, p, lang, this.now()) : null);
    // 24 Dec 2026: what the Checker said against this bill earlier is read by whoever signs it (src/ap/pay.ts payAlone).
    const noted = (lang: "en" | "nl") => (bill?.findings ?? []).filter((f) => f.code === CHECKER_ENDED).map((f) => findingWords(f, lang));
    // 24 Dec 2026: a new supplier whose name repeats the words of one on file (src/policy/fraudCore.ts nearSuppliers): told, never held.
    const near = p.kind === "payee_add" && p.status === "PENDING_APPROVAL" && typeof shownTerms.vendor === "string"
      ? nearSuppliers(shownTerms.vendor, (this.deps.db.prepare("SELECT name FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY name").all() as { name: string }[]).map((r) => r.name)).slice(0, 3) : [];
    // 24 Dec 2026: and a new supplier, one of whose earlier invoices does not open: its account was not compared.
    const unread = p.kind === "payee_add" && ["PENDING_APPROVAL", "APPROVED"].includes(p.status) ? unreadAccountTold(this.deps.db, p.proposal_id) : null;
    // 30 Dec 2026: a credit note that names this bill and came after it was filed (src/policy/creditHold.ts). A batch says it at the line.
    const credits = ["PENDING_APPROVAL", "APPROVED"].includes(p.status) && p.kind !== BATCH_KIND ? creditWarnings(this.deps.db, p.proposal_id, named()) : [];
    const saidIn = (lang: "en" | "nl") => {
      const f = termsFacts(shownTerms, lang), card = f.batch_card ? this.batchCardOf(shownTerms, p.terms_sha256, f.batch_card, lang, named) : null;
      // Each line's own warnings stand at that line; a reader of text only finds them here too, with the line's invoice number.
      return { facts: f.facts, warnings: [...(card ? (card.problem ? [card.problem] : []) : f.warnings), ...split(lang), ...near.map((n) => NEAR_WARNING[lang](n)), ...held, ...debit, ...(unread ? [findingWords(unread, lang)] : []), ...strays(lang), ...noted(lang), ...credits.map((f) => findingWords(f, lang)), ...(card ? card.lines.flatMap((l) => l.warnings.map((w) => `${l.invoice_no || l.id}: ${w}`)) : [])], ...(card ? { batch_card: card } : {}) };
    };
    const said = saidIn(this.deps.company.lang), saidOther = saidIn(other);
    const cosigned = p.status === "PENDING_APPROVAL" ? (this.deps.db.prepare("SELECT credential_id FROM cosignatures WHERE proposal_id = ? AND terms_sha256 = ? ORDER BY created_at, rowid").all(p.proposal_id, p.terms_sha256) as { credential_id: string }[]).map((r) => this.passkeyBeside(p, r.credential_id)) : [];
    return { id: p.proposal_id, kind: p.kind, status: p.status, terms_sha256: p.terms_sha256, ...(p.status === "PENDING_APPROVAL" ? { expires_at: p.expires_at } : {}), challenge: challengeFor(p.terms_sha256), ...(reads.some((r) => readIsAi(r)) ? { read_by_ai: true as const } : {}), ...said, ...(JSON.stringify(saidOther) === JSON.stringify(said) ? {} : { other_language: { lang: other, ...saidOther } }), ...((b) => (b ? { in_batch: b } : {}))(p.status === "PENDING_APPROVAL" ? openBatchOf(this.deps.db, p.proposal_id) : null), ...(held.length ? { copy_held: true as const } : {}), ...(debit.length ? { supplier_collects: true as const } : {}), ...(cosigned.length ? { cosigned_by: cosigned } : {}), ...(signed ? { signed_note: signed } : {}), ...(second_key ? { second_key } : {}), ...(spc ? { spc } : {}),
      payees: payeeNamesOf(this.deps.db, shownTerms), ...(p.kind !== "policy_change" && frozenNow(this.deps.db, shownTerms) ? { payee_frozen: true as const } : {}),
      ...(p.status === "PENDING_APPROVAL" && fourEyes(this.deps.db, p, undefined, this.now()) ? { needs_two: true as const } : {}),
      ...(p.kind === "payee_add" && p.status === "PENDING_APPROVAL" && said.warnings.length > termsFacts(shownTerms, this.deps.company.lang).warnings.length ? { read_first: true as const } : {}),
      ...(p.status === "PENDING_APPROVAL" && accountDiffers(this.deps.db, p.proposal_id) ? { account_differs: true as const } : {}),
      ...(p.status === "PENDING_APPROVAL" && p.kind === BATCH_KIND ? { removals: batchLinesOf(this.deps.db, id).filter((l) => /^P-\d{4,}$/.test(l.proposal_id)).map((l) => ({ line: l.proposal_id, challenge: challengeFor(batchRemovalSha256(p.terms_sha256, l.proposal_id)) })) } : {}),
      ...((above) => (above ? { pq_large: { above, required: pqAsked(this.deps.db, p, this.now()) !== null } } : {}))(p.status === "PENDING_APPROVAL" ? pqLargeOffer(this.deps.db, p, this.now()) : null),
      ...(p.status === "PENDING_APPROVAL" && practiceNowIfSigned(this.deps.db, p.proposal_id, this.now()) ? { practice_now: true as const } : {}),
      ...(p.status === "APPROVED" ? this.stoodStill(p.proposal_id) : {}), ...(p.kind === "policy_change" ? { loosens: !onlyTightens(p.terms_json) } : {}), ...((again) => again ? { again } : {})(this.againOf(p.proposal_id)) };
  }

  /**
   * The batch's card with, at each line, what this ledger warns about for that payment, as its own page would: a hold as a
   * possible copy, a line on the bank's statement that may be this bill, and what the checks found on its invoice (a scan, say).
   * Terms that are not what their hash covers, the batch's or a line's: a problem, so no button.
   */
  private batchCardOf(terms: Record<string, unknown>, sha: string, card: BatchCard, lang: "en" | "nl", named: () => readonly CreditNamed[]): BatchCard {
    const lines = Array.isArray(terms.lines) ? terms.lines as { terms_sha256?: unknown; terms?: unknown }[] : [];
    const whole = card.problem !== undefined || (hashIs(terms, sha) && lines.every((l) => hashIs(l.terms, l.terms_sha256)));
    return { ...card, ...(whole ? {} : { problem: t(lang, "ph.batch_changed") }), lines: card.lines.map((l) => {
      const row = this.deps.db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ? LIMIT 1").get(l.id) as { id: string } | undefined, inv = row ? apInvoice(this.deps.db, row.id) : null;
      const found = inv ? [...this.strayLines(inv).map((x) => unmatchedWarning(x, lang)), ...thrownFileWarnings(this.deps.db, { ...inv, iban: inv.unopened ? undefined : inv.reading.iban }, lang), ...findingsTold(inv).map((f) => findingWords(f, lang))] : [];
      return { ...l, warnings: [...l.warnings, ...cloneHoldWarnings(this.deps.db, l.id), ...directDebitWarnings(this.deps.db, l.id), ...creditWarnings(this.deps.db, l.id, named()).map((f) => findingWords(f, lang)), ...found] };
    }) };
  }

  /** Where a signed payment that did not go through stands (ProposalView.again), read only. */
  private againOf(proposalId: string): PaymentAgain | null {
    const { db } = this.deps, now = this.now();
    const p = db.prepare("SELECT status, kind FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; kind: string };
    // Another payment of it exists, or a possible tamper: too late, or marked expired, does not undo what a check found, so
    // the invoice is not "payable again". Also a file for the company's own bank, whose other states its own card says.
    if (["APPROVED", "EXPIRED"].includes(p.status) && (PAYS.has(p.kind) || p.kind === BANK_FILE_KIND) && !payoutUnderWay(db, proposalId) && !signedBatchOf(db, proposalId)) {
      const last = lastBlock(db, proposalId);
      if (neverAnew(last)) return { state: "dead", ...this.approvedBy(proposalId), check: last.check, why: last.reason };
    }
    if (!PAYS.has(p.kind)) return null;
    // Rejected, recalled or blocked in Airwallex's own approval workflow: not paid, and only a person there moves it.
    if (["EXECUTED", "EXECUTING", "FAILED", "EXPIRED", "NEEDS_REAPPROVAL"].includes(p.status) && allStandAt(db, proposalId, "refused_there")) return { state: "refused_there" };
    // Edited there since it was signed, or in conflict: never "carried out".
    if (p.status === "EXECUTED" && p.kind !== BATCH_KIND && standsAt(db, proposalId) === "conflict") return { state: "mismatch" };
    // Its answer lies after the point this ledger was restored to (24 Dec, src/payouts/sentBeforeRestore.ts): it may have been
    // paid, whatever its status here says. Unknown until the bank is read, also while it waits for a signature.
    if (sentUnread(db, proposalId)) return { state: "unknown" };
    if (p.status === "APPROVED" && standsAt(db, proposalId) === "sending") {
      const rid = payoutUnderWay(db, proposalId);
      return { state: rid && adoptionRefused(db, rid) ? "mismatch" : "unknown" };
    }
    if (["FAILED", "EXPIRED", "EXECUTING"].includes(p.status)) {
      const at = standsAt(db, proposalId), rid = at === "sending" ? payoutUnderWay(db, proposalId) : null;
      if (at === "sending") return p.status === "EXECUTING" ? null : { state: rid && adoptionRefused(db, rid) ? "mismatch" : "unknown" };
      if (at === "conflict") return { state: "mismatch" };
      // The bank has it (24 Dec): how it ended is read there. Paid and booked, there is nothing more to say.
      const booked = () => !!db.prepare("SELECT 1 FROM ap_invoices WHERE proposal_id = ? AND status = 'paid'").get(proposalId);
      return at === "at_bank" || (at === "paid" && p.kind !== BATCH_KIND && !booked()) ? { state: "at_bank" } : null;
    }
    // Adopted by the reconciliation before its signed payment ran: it is at the bank, not "not started".
    if (p.status === "APPROVED" && ["at_bank", "paid"].includes(standsAt(db, proposalId) ?? "")) return { state: "at_bank" };
    if (p.status !== "APPROVED" || this.heldForPay(proposalId) || signedBatchOf(db, proposalId)) return null;
    if (this.pastItsTime(proposalId, now)) return { state: "expired" };
    const by = this.approvedBy(proposalId);
    const blocked = blockedApprovals(db, now).find((b) => b.proposal_id === proposalId);
    if (blocked) return { state: CANNOT_RUN_AS_SIGNED.has(blocked.check) ? "dead" : "stopped", ...by, check: blocked.check, why: blocked.reason };
    return this.resumeHold(proposalId, now) === null ? { state: "not_started", ...by } : null;
  }

  /** Who approved it: a person's passkey, or Purser's code within the limit; nobody named when the record says neither. */
  private approvedBy(proposalId: string): { by?: "person" | "code" } {
    const method = (this.deps.db.prepare("SELECT method FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { method: string } | undefined)?.method;
    return method === "passkey" ? { by: "person" } : method === "policy" ? { by: "code" } : {};
  }

  /** Whether the time inside the signed terms (or the proposal's own, when earlier) is over, as the execution guard reads it. */
  private pastItsTime(proposalId: string, now: Date): boolean {
    const p = this.deps.db.prepare("SELECT terms_json, expires_at FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; expires_at: string };
    return Date.parse(signedExpiry(p)) <= secureTimes(this.deps.db, now).expiry.getTime();
  }

  /**
   * The CFO's rule for high-risk payments (src/policy/secondKey.ts): a policy_change proposal of its keys only, which the
   * CFO then approves with Face ID like any proposal (POST /v1/engine/proposals/{id}/approve); approved, it is applied.
   * `by`: the signed-in person who asks, as their passkey is labelled, signed in as its proposer (who never approves it;
   * above the CFO's segregation-of-duties threshold a loosening without one is refused); `byId`: that person's id, as
   * passkeyFinish's `person`, so their own key is refused by id too, whatever its label says (approve).
   */
  proposeSecondKey(changes: { key: string; to: string }[], by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }> {
    return this.act(async () => {
      if (!changes.length || changes.some((c) => !(SECOND_KEY_KEYS as readonly string[]).includes(c.key))) return { ok: false as const, reason: `only these settings: ${SECOND_KEY_KEYS.join(", ")}` };
      // Only what changes: a caller may send a trigger as it already stands.
      const real = changes.filter((c) => policyValue(this.deps.db, c.key) !== c.to);
      if (!real.length) return { ok: false as const, reason: "nothing changes: the rule already says this" };
      try {
        const p = proposePolicyChange(this.deps.db, { changes: real, reason: "The CFO's rule for high-risk payments: Face ID and a security key", ...(by !== undefined ? { signedInAs: by } : {}), ...(byId !== undefined ? { signedInId: byId } : {}), ...(await this.waitFor(by, byId)) }, "human", this.now());
        return { ok: true as const, proposal: this.proposal(p.proposal_id)! };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** The waiting time a loosening asked for by this person gets: in a company where someone else could look at it (src/policy/loosenWait.ts). */
  private async waitFor(by: string | undefined, byId: string | undefined): Promise<{ wait?: AskedWait }> {
    if (!this.deps.others || !(await this.deps.others(byId ?? null)).length) return {};
    return { wait: by !== undefined && byId !== undefined && (await this.deps.decidesLong?.(byId)) ? { by, by_id: byId } : "nobody" };
  }

  /**
   * The CFO's emergency stop, pulled (on) or lifted (off): a policy change of the stop alone (src/policy/emergencyStop.ts),
   * which changes nothing until the CFO approves it with the passkey (approve), as the runner's stop does. While it is
   * on, proposals are still filed but nothing is sent: every payment executor asks it when it begins and again
   * immediately before each create, and so does the rail. Both directions are audited as policy.changed. `by` as for
   * proposeSecondKey.
   */
  emergencyStop(on: boolean, by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }> {
    return this.urgent(on, async () => {
      const { db } = this.deps;
      if (stopState(db).on === on) return { ok: false as const, reason: on ? "the emergency stop is already on" : "the emergency stop is not on" };
      try {
        const p = proposePolicyChange(db, { changes: [{ key: STOP_KEY, to: on ? "on" : "off" }], reason: on ? "The CFO pulls the emergency stop: nothing is paid until it is lifted" : "The CFO lifts the emergency stop", ...(by !== undefined ? { signedInAs: by } : {}), ...(byId !== undefined ? { signedInId: byId } : {}) }, "human", this.now());
        return { ok: true as const, proposal: this.proposal(p.proposal_id)! };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** `act` for what stops something (`on`): the action before it gives up its wait for a turn at Claude and goes on with code alone. */
  private urgent<T>(on: boolean, fn: () => Promise<T>): Promise<T> {
    if (!on) return this.act(fn);
    this.stopsAsked++;
    const asked = this.act(fn), done = (): void => { this.stopsAsked--; };
    asked.then(done, done);
    return asked;
  }

  /** Whether the proposal is the CFO's emergency stop, to be put on: its signature then waits for nobody's turn at Claude. */
  private pullsStop(proposalId: string): boolean {
    const p = this.deps.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ? AND kind = 'policy_change' AND status = 'PENDING_APPROVAL'").get(proposalId) as { terms_json: string } | undefined;
    return p !== undefined && ((JSON.parse(p.terms_json) as { changes?: { key: string; to: string }[] }).changes ?? []).some((c) => c.key === STOP_KEY && c.to === "on");
  }

  /**
   * "Stop all payments" by a signed-in person (src/policy/personStop.ts), at once and with no signature: it does not wait
   * for the action under way, whose next ask at the rail then refuses. Stopping while a stop stands is that same stop.
   */
  async paymentStop(a: { by: string; by_id: string }): Promise<{ stop: PersonStop; already: boolean; sent: number; files: number; waiting: number }> {
    const { db } = this.deps;
    const out = setPersonStop(db, { id: `ps-${randomBytes(16).toString("hex")}`, by: a.by, by_id: a.by_id }, this.now());
    return { ...out, ...stopReach(db) };
  }

  /**
   * Payments started again after a person's stop: a policy change naming exactly that stop, which changes nothing until
   * it is approved with an approval passkey (approve). `by` as for proposeSecondKey.
   */
  paymentStart(by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      if (!standingPersonStop(db)) return { ok: false as const, reason: "no person stopped the payments" };
      try {
        const p = proposePolicyChange(db, { changes: [{ key: PERSON_STOP_KEY, to: "off" }], reason: "Payments are started again after a person stopped them", ...(by !== undefined ? { signedInAs: by } : {}), ...(byId !== undefined ? { signedInId: byId } : {}) }, "human", this.now());
        return { ok: true as const, proposal: this.proposal(p.proposal_id)! };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** The company's Security settings area (src/policy/securitySettings.ts): existing policy keys, as they stand. */
  securitySettings(): Promise<SecurityArea & { self_pay?: SelfPayState }> {
    return this.act(async () => ({ ...securityArea(this.deps.db, this.now()), self_pay: selfPayState(this.deps.db, this.now()) }));
  }

  /**
   * The company's money SLIs over the window (X-PLAN-103; src/ops/moneySli.ts, docs/ops/slo.md 4 to 6): approval
   * correctness, reconciliation and pay once, measured from this engine's own ledger. Reads only.
   */
  moneySlo(days?: number): Promise<MoneySli> {
    return this.act(async () => {
      const { moneySli, SLI_WINDOW_DAYS } = await import("../ops/moneySli.js");
      const d = typeof days === "number" && Number.isInteger(days) && days >= 1 && days <= 366 ? days : SLI_WINDOW_DAYS;
      return moneySli(this.deps.db, this.now(), d);
    });
  }

  /**
   * A change in the Security settings area (src/policy/securitySettings.ts): what tightens is written at once and
   * audited; what loosens is refused without `freshPasskey`, and with it goes as a policy change the CFO signs with the
   * passkey (a second person above approval.policy_sod_eur). `by`, `byId` as for proposeSecondKey.
   */
  changeSecurity(changes: { key: string; to: string }[], a: { by: string; byId?: string; freshPasskey: boolean }): Promise<{ ok: true; applied: SecurityChange[]; proposed: SecurityChange[]; proposal: ProposalView | null; /** The rule for paying by itself changed here too and was not noted outside the engine: said of that rule alone. */ not_kept?: string } | { ok: false; code: string; reason: string }> {
    return this.act(async () => {
      const out = changeSecuritySettings(this.deps.db, changes, { ...a, ...(await this.waitFor(a.by, a.byId)) }, this.now());
      // Taken back or made stricter, and not written down outside this ledger: it holds here, and "done" would promise that it also
      // holds after a restore. So that is said, also where it was asked for again and nothing is left to change.
      const unkept = changes.some((c) => c.key === SELF_PAY_KEY) && !(await this.keepRule());
      if (unkept && changes.every((c) => c.key === SELF_PAY_KEY)) return { ok: false as const, code: "not_kept", reason: NOT_KEPT };
      if (!out.ok) return out;
      // With other settings in the same request it speaks for that rule alone: those are answered as they went.
      return { ...(unkept ? { not_kept: NOT_KEPT } : {}), ok: true as const, applied: out.applied, proposed: out.proposed, proposal: out.proposal ? this.proposal(out.proposal.proposal_id) : null };
    });
  }

  /**
   * The CFO's cancel window (src/policy/cooldown.ts, 30 Nov) as a policy change of approval.cooldown_minutes alone,
   * which changes nothing until the CFO approves it with the passkey. `by` as for proposeSecondKey.
   */
  proposeCooldown(minutes: number, by?: string, byId?: string): Promise<{ ok: true; proposal: ProposalView } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      const to = String(minutes);
      if (!(COOLDOWN_CHOICES as readonly string[]).includes(to)) return { ok: false as const, reason: `the cancel window is one of ${COOLDOWN_CHOICES.join(", ")} minutes` };
      if (policyValue(db, COOLDOWN_KEY) === to) return { ok: false as const, reason: "nothing changes: the rule already says this" };
      try {
        const p = proposePolicyChange(db, { changes: [{ key: COOLDOWN_KEY, to }], reason: to === "0" ? "The CFO switches the cancel window off: an approved payment is paid at once" : `The CFO's cancel window: an approved payment waits ${to} minutes, so it can be cancelled after the confirmation`, ...(by !== undefined ? { signedInAs: by } : {}), ...(byId !== undefined ? { signedInId: byId } : {}), ...(await this.waitFor(by, byId)) }, "human", this.now());
        return { ok: true as const, proposal: this.proposal(p.proposal_id)! };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * The CFO cancels an approved payment before it is paid (30 Nov, layer 4): in its cancel window, after the
   * confirmation on another channel showed terms they did not mean. The cloud's route lets only a signed-in person with
   * the approve scope ask (their passkey session); `by` names them. Closed for good and audited (proposal.cancelled).
   */
  /** The payments in a cancel window whose confirmation is awaited or reached no one (security review item 2, 30 Nov). */
  private holds(): ConfirmationHold[] {
    const { db } = this.deps;
    db.exec(CONFIRMATIONS_TABLE);
    return (db.prepare("SELECT c.proposal_id, c.state, c.at, c.reason FROM engine_confirmations c JOIN proposals p ON p.proposal_id = c.proposal_id WHERE c.state IN ('awaiting', 'held') AND p.status = 'APPROVED' ORDER BY c.at, c.proposal_id").all() as ConfirmationHold[])
      .map((h) => (h.state === "awaiting" && this.silent(h) ? { ...h, state: "held", reason: CONFIRMATION_SILENT } : h));
  }

  /** Why an approved payment is held for its confirmation, or null. */
  private holdOf(proposalId: string): ConfirmationHold | null {
    this.deps.db.exec(CONFIRMATIONS_TABLE);
    return (this.deps.db.prepare("SELECT proposal_id, state, at, reason FROM engine_confirmations WHERE proposal_id = ? AND state IN ('awaiting', 'held')").get(proposalId) as ConfirmationHold | undefined) ?? null;
  }

  /** Whether a confirmation has been under way so long that nobody answers for it any more. */
  private silent(h: { at: string }): boolean { return this.now().getTime() - Date.parse(h.at) >= CONFIRMATION_SILENT_MS; }

  /** One whose confirmation has been under way that long is held, as one that reached no one, and audited. */
  private async holdSilent(proposalId: string): Promise<void> {
    const h = this.holdOf(proposalId), { db } = this.deps, now = this.now();
    if (h?.state !== "awaiting" || !this.silent(h)) return;
    if (!db.prepare("UPDATE engine_confirmations SET state = 'held', at = ?, reason = ? WHERE proposal_id = ? AND state = 'awaiting'").run(now.toISOString(), CONFIRMATION_SILENT, proposalId).changes) return;
    audit(db, "system", "payment.held_unconfirmed", proposalId, { reason: CONFIRMATION_SILENT }, now);
    await this.tell();
  }

  private awaitConfirmation(proposalId: string, now: Date): void {
    const { db } = this.deps;
    db.exec(CONFIRMATIONS_TABLE);
    db.prepare("INSERT INTO engine_confirmations (proposal_id, state, at, reason, by) VALUES (?, 'awaiting', ?, NULL, NULL) ON CONFLICT(proposal_id) DO UPDATE SET state = 'awaiting', at = excluded.at, reason = NULL, by = NULL").run(proposalId, now.toISOString());
  }

  /**
   * What became of the confirmation of an approval in the CFO's cancel window, as the cloud saw its deliveries: delivered
   * to at least one alert target, it is paid when its window ends; delivered to none, it is held (audited as
   * payment.held_unconfirmed) until a person cancels or releases it. Only a payment still awaiting its confirmation moves.
   */
  confirmation(a: { proposal_id: string; delivered: boolean; reason?: string }): Promise<{ state: "delivered" | "held" | "none" }> {
    return this.act(async () => {
      const { db } = this.deps;
      db.exec(CONFIRMATIONS_TABLE);
      const now = this.now();
      const state = a.delivered ? "delivered" : "held";
      const moved = db.prepare("UPDATE engine_confirmations SET state = ?, at = ?, reason = ? WHERE proposal_id = ? AND state = 'awaiting'").run(state, now.toISOString(), a.delivered ? null : (a.reason ?? "not delivered").slice(0, 200), a.proposal_id).changes;
      if (!moved) return { state: "none" as const };
      if (!a.delivered) audit(db, "system", "payment.held_unconfirmed", a.proposal_id, { reason: (a.reason ?? "not delivered").slice(0, 200) }, now);
      if (!a.delivered) await this.tell();
      return { state };
    });
  }

  /**
   * A person signed in to Purser Cloud with the approve scope releases a payment held for its confirmation: it is then
   * paid when its window ends (at once when it has), every check asked again. Audited as payment.hold_released with who.
   * While Purser is still telling the alert channels it is not held, and not released: that would skip the second channel.
   */
  releaseHold(a: { proposal_id: string; by: string }): Promise<{ ok: true; cooldown_until: string | null } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      db.exec(CONFIRMATIONS_TABLE);
      const now = this.now();
      const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(a.proposal_id) as { status: string } | undefined;
      if (!p || p.status !== "APPROVED") return { ok: false as const, reason: "This payment does not wait any more, so nothing was let go. It may be cancelled or paid already" };
      await this.holdSilent(a.proposal_id);
      if (this.holdOf(a.proposal_id)?.state === "awaiting") return { ok: false as const, reason: "Purser is still telling your alert channels what was signed, so there is nothing to let go yet" };
      const moved = db.prepare("UPDATE engine_confirmations SET state = 'released', at = ?, by = ? WHERE proposal_id = ? AND state = 'held'").run(now.toISOString(), a.by.slice(0, 100), a.proposal_id).changes;
      if (!moved) return { ok: false as const, reason: "This payment is not held, so there is nothing to let go" };
      audit(db, "human", "payment.hold_released", a.proposal_id, { by: a.by.slice(0, 100) }, now);
      await this.tell();
      return { ok: true as const, cooldown_until: cancelWindowOf(db, a.proposal_id)?.not_before ?? null };
    });
  }

  /**
   * Sentinel Guard's hold on one payment, inside this company's engine (src/policy/guardHold.ts guard.hold.<id>): on, the
   * payment never begins, whether it waits out its cancel window, its confirmation or a retry (beginExecution refuses it).
   * The Worker's guard switches it on (a tightening); only an owner's undo with a fresh passkey assertion (POST
   * /v1/security/guard/{id}/undo, cloud/src/guard.ts) switches it off, and then it is paid when its window ends, every
   * check asked again (cooldown_until, for the object's alarm). Audited both ways.
   */
  guardHold(a: { proposal_id: string; on: boolean; by: string }): Promise<{ ok: true; cooldown_until: string | null } | { ok: false; reason: string }> {
    return this.urgent(a.on, async () => {
      const { db } = this.deps;
      const key = guardKeys.hold(a.proposal_id);
      if (!isGuardKey(key)) return { ok: false as const, reason: "not a proposal id" };
      const now = this.now();
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").run(key, a.on ? "on" : "off", now.toISOString());
      audit(db, a.on ? "purser-guard" : "human", a.on ? "guard.hold_set" : "guard.hold_lifted", a.proposal_id, { by: a.by.slice(0, 100) }, now);
      await this.tell();
      const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(a.proposal_id) as { status: string } | undefined;
      // Lifted: an approved payment is due when its window ends, or now when it has (the alarm asks every check again).
      const until = !a.on && p?.status === "APPROVED" ? (cancelWindowOf(db, a.proposal_id)?.not_before ?? now.toISOString()) : null;
      return { ok: true as const, cooldown_until: until };
    });
  }

  /**
   * Sentinel Guard's freeze of one payee (`payee`: its key), inside this company's engine as its hold is: on, no payment
   * to it begins, whatever route or agent asks (beginExecution, src/policy/guardHold.ts frozenPayee). Off only by an
   * owner's undo. A payment it refused stays approved: a person tries it again, with every check asked again.
   */
  guardFreeze(a: { payee: string; on: boolean; by: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.urgent(a.on, async () => {
      if (payeeKey(a.payee) !== a.payee) return { ok: false as const, reason: "not a payee's key" };
      if (setPayeeFreeze(this.deps.db, a, this.now())) await this.tell();
      return { ok: true as const };
    });
  }

  /**
   * Sentinel Guard's pause of the Payer or the Checker, inside this company's engine as its freeze is: on, the agent asks
   * no model and nothing is paid alone, a payment code approved before it included
   * (src/policy/signedApproval.ts pausedSinceApproval). Off only by an owner's undo.
   */
  guardPause(a: { agent: string; on: boolean; by: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.urgent(a.on, async () => {
      if (!isAloneAgent(a.agent)) return { ok: false as const, reason: "only the Payer and the Checker are paused in the engine" };
      if (setAgentPause(this.deps.db, a, this.now())) await this.tell();
      return { ok: true as const };
    });
  }

  /** The agents the guard paused in this ledger, compared with the Worker's rows as the frozen payees are. */
  guardPaused(): string[] {
    return pausedAgents(this.deps.db);
  }

  /** The payees frozen in this ledger (their keys): the Worker's guard compares them with its rows, so each has one an owner can undo. */
  guardFrozen(): string[] {
    return frozenPayees(this.deps.db);
  }

  /**
   * The alarm pause inside this company's engine (src/policy/alarmPause.ts, X-PLAN-053). "arm": the Worker's guard, on a
   * critical finding of a kind that proposes the emergency stop: every payment paused for at most an hour, never
   * extended, at most ALARM_PAUSES_PER_DAY times a day ("limited": `until` is when the limit's window ends, the alert's
   * key). "lift": only with an owner's fresh passkey proof from the guard's undo (POST /v1/security/guard/{id}/undo,
   * cloud/src/guard.ts), checked again here (this company's, an owner's, fresh, naming the pause that stands); it lifts
   * that pause only, never the CFO's emergency stop. Audited both ways.
   */
  alarmPause(a: { op: "arm"; trigger: string; alarm_at: string; finding: string | null; reason: string } | { op: "lift"; pause_id: string; proof: PasskeyProof | null }):
    Promise<{ ok: true; outcome: "armed" | "already_on" | "limited" | "seen" | "lifted" | "not_standing"; pause_id: string | null; until: string | null } | { ok: false; reason: string; not_standing?: true }> {
    return this.urgent(a.op === "arm", async () => {
      const { db } = this.deps;
      const now = this.now();
      if (a.op === "lift") {
        const r = liftAlarmPauseByOwner(db, { pause_id: a.pause_id, proof: a.proof, tenant: this.deps.tenantId }, now);
        return r.ok ? { ok: true as const, outcome: "lifted" as const, pause_id: a.pause_id, until: null } : r;
      }
      if (!Object.hasOwn(ALARM_PAUSE_TRIGGERS, a.trigger)) return { ok: false as const, reason: "not an alarm that pauses payments" };
      try {
        const r = armAlarmPause(db, { trigger: a.trigger as AlarmTrigger, alarm_at: a.alarm_at, finding: a.finding, reason: a.reason, by: "purser-guard" }, now);
        const p = r.outcome === "armed" || r.outcome === "already_on" ? r.pause : null;
        return { ok: true as const, outcome: r.outcome, pause_id: p?.id ?? null, until: r.outcome === "limited" ? r.window_ends : p?.until ?? null };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  cancel(proposalId: string, by: string): Promise<{ ok: true; cancelled: string[] } | { ok: false; reason: string }> {
    return this.urgent(true, async () => {
      const { db } = this.deps, p = db.prepare("SELECT kind, status FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; status: string } | undefined, batch = openBatchOf(db, proposalId);
      // A payment in a batch that waits: signed or cancelled as one. The batch itself, not signed yet: closed with its payments.
      if (batch) return { ok: false as const, reason: `${proposalId} is in batch ${batch}, which is signed or cancelled as one: cancel the batch; nothing changed` };
      const out = p?.kind === BATCH_KIND && p.status === "PENDING_APPROVAL" ? withdrawBatch(db, proposalId, by, this.now()) : cancelApproved(db, proposalId, { by, how: "signed in to Purser Cloud with a passkey (session with the approve scope)" }, this.now());
      // Its invoice is ready again at once (syncPayments), not at the next payment or the hourly sync; and the read model is told.
      if (out.ok) await this.settle(null);
      return out;
    });
  }

  /**
   * The read model, told of a decision that moved no money (22 Dec 2026): a payment signed and waiting, held, let go or
   * cancelled, or the pages would still ask for a signature that was given. The decision stands in the ledger either
   * way: a read model that cannot be reached is fed by the next sync, and changes no answer. Inside the queue only.
   */
  private async tell(): Promise<void> {
    try { await this.deps.feed?.(this.deps.db, this.now()); } catch { /* the next sync feeds it */ }
  }

  // --- The call-back (X-PLAN-062; src/policy/callbackVerify.ts, ./callbacks.ts) --------------------------------------
  // Purser Cloud's routes (cloud/src/engine/routes.ts) name the signed-in person by their id; the library's own
  // functions decide (the contact's source and time, the statement, the passkey's signature). Each only holds or
  // records: a CONFIRMED outcome lets the rules that were there before decide, and approves nothing.

  /** What waits for a call-back, the open tasks with the contact to call, the latest closed ones, the contacts on file. */
  callbacks(): CallbackQueue {
    return callbackQueue(this.deps.db);
  }

  /** The contact id of the phone number on file a call about this bill can have been made to, or null (reads only). */
  phoneOnFile(invoiceId: string): string | null {
    return phoneOnFileFor(this.deps.db, invoiceId);
  }

  /** A contact added to a supplier's master data by a signed-in person (`by`: their id); never from an invoice or an e-mail. */
  // `bill`: added for a call about that held bill: a number that may not be used for it is refused, and nothing is stored.
  callbackContactAdd(a: { by: string; vendor: string; kind: string; value: string; source: string; source_ref?: string | null; bill?: string }): Promise<{ ok: true; contact: ContactView } | { ok: false; code?: "not_usable" | "not_found"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      try {
        if (a.bill !== undefined) {
          const inv = apInvoice(db, a.bill);
          if (!inv) return { ok: false as const, code: "not_found" as const, reason: "no invoice with this id" };
          const why = billNumberRefusal(db, inv, { vendor: a.vendor, kind: a.kind, value: a.value, source_ref: a.source_ref ?? null }, now);
          if (why) {
            audit(db, "system", "bill_call.refused", inv.id, { why: why.slice(0, 300), by: a.by.slice(0, 120) }, now);
            return { ok: false as const, code: "not_usable" as const, reason: `${why}; nothing was put on file` };
          }
        }
        const c = addSupplierContact(db, { vendor: a.vendor, kind: a.kind, value: a.value, source: a.source, sourceRef: a.source_ref ?? null }, "human", now, a.by);
        return { ok: true as const, contact: contactView(c) };
      } catch (e) { return { ok: false as const, reason: callbackWords(e) }; }
    });
  }

  /** A phone number a signed-in person found themselves for an account whose supplier has none from before the change (addFoundPhone). */
  callbackPhoneFound(a: { by: string; account: string; value: string; where: string; printed?: boolean }): Promise<{ ok: true; contact: ContactView; unreachable: string[] } | { ok: false; code: "not_found" | "conflict"; reason: string } | { ok: false; code: "printed_on_bill"; reason: string; printed_on: string; how: "yes" | "unknown" | "unread" }> {
    return this.act(async () => {
      const { db } = this.deps;
      const row = accountById(db, a.account);
      if (!row) return { ok: false as const, code: "not_found" as const, reason: "no new or changed account with this id" };
      try {
        const change = changeOfAccount(db, row);
        const c = addFoundPhone(db, change, { value: a.value, where: a.where, ...(a.printed ? { printed: true } : {}) }, "human", this.now(), a.by);
        return { ok: true as const, contact: contactView(c, change, db), unreachable: [...unreachableFor(db, row.vendor, row.account_sha256)].sort() };
      } catch (e) {
        if (e instanceof PrintedOnBill) return { ok: false as const, code: e.code, reason: e.message, printed_on: e.printed_on, how: e.how };
        return { ok: false as const, code: "conflict" as const, reason: callbackWords(e) };
      }
    });
  }

  /** A supplier's contact person's own data: their rows on file and the call-backs naming them (reads only). */
  callbackContactExport(contactId: string): (ContactPerson & { bill_calls: ReturnType<typeof billCallsNaming> }) | null {
    const p = contactPerson(this.deps.db, contactId);
    const bill_calls = p ? billCallsNaming(this.deps.db, p.contacts.map((c) => c.contact_id)) : [];
    return p ? { ...p, bill_calls, stays: [...p.stays, ...(bill_calls.length ? [BILL_CALL_STAYS] : [])] } : null;
  }

  /** The tokens of these accounts' hashes, as this ledger sends them to the cloud (src/ap/accountToken.ts): to compare a supplier list with. */
  accountTokens(accountSha256: string[]): string[] {
    const token = accountTokens(this.deps.db);
    return accountSha256.map(token);
  }

  /** The invoices that name a person, by a name, an e-mail address or an IBAN, one part at a time (reads only); null when the question is too short. */
  personSearch(q: string, after?: string): Promise<PersonFound | null> {
    return invoicesNaming(this.deps.db, q, after ? { after } : {});
  }

  /** Which of these mails a document here came from: the cloud files each as "<its id>.eml", kept with the document (src/ap/inbox.ts ingestEmail). Reads only. */
  mailsWithDocument(mailIds: string[]): string[] {
    const from = new Set((this.deps.db.prepare("SELECT DISTINCT CASE WHEN json_valid(meta_json) THEN json_extract(meta_json, '$.file') END AS file FROM ap_documents").all() as { file: string | null }[]).map((r) => r.file));
    return mailIds.filter((id) => from.has(`${id}.eml`));
  }

  /** Erases a supplier's contact person (`by`: the owner's id); refused while a signed call-back names them. */
  callbackContactErase(a: { by: string; contact_id: string }): Promise<ContactErasure & { bill_calls?: ReturnType<typeof billCallsNaming> }> {
    return this.act(async () => {
      const out = eraseContactPerson(this.deps.db, a.contact_id, a.by, this.now());
      // The notes of calls that name them stay, and are named (src/policy/billCall.ts).
      const bill_calls = out.ok ? billCallsNaming(this.deps.db, out.erased) : [];
      return out.ok ? { ...out, bill_calls, stays: [...out.stays, ...(bill_calls.length ? [BILL_CALL_STAYS] : [])] } : out;
    });
  }

  /** A task opened for a new or changed account (`account`: its id in the queue), on the contact named or the oldest that qualifies. */
  callbackOpen(a: { by: string; account: string; contact_id?: string }): Promise<{ ok: true; task: CallbackTaskView } | { ok: false; code: "not_found" | "conflict"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      const row = accountById(db, a.account);
      if (!row) return { ok: false as const, code: "not_found" as const, reason: "no new or changed account with this id" };
      ensureCallbackTables(db);
      // One open call per account (a question by e-mail stands in no call's way: only a call confirms); and none while a CONFIRMED one still stands. One that no longer verifies (its key
      // revoked, its person erased) does not: the account needs a new call-back, so one may be opened.
      const open = db.prepare("SELECT task_id FROM callback_tasks WHERE vendor = ? AND account_sha256 = ? AND status = 'OPEN' AND contact_id NOT IN (SELECT contact_id FROM supplier_contacts WHERE kind = 'email') ORDER BY opened_at LIMIT 1").get(row.vendor, row.account_sha256) as { task_id: string } | undefined;
      if (open) return { ok: false as const, code: "conflict" as const, reason: `${open.task_id} is already open for this account` };
      const confirmed = standingConfirmation(db, row.vendor, row.account_sha256);
      if ("task" in confirmed) return { ok: false as const, code: "conflict" as const, reason: `${confirmed.task.task_id} is already confirmed for this account` };
      try {
        const t = openCallbackTask(db, changeOfAccount(db, row), "human", this.now(), a.contact_id, a.by);
        return { ok: true as const, task: callbackTaskView(db, t.task_id)! };
      } catch (e) { return { ok: false as const, code: "conflict" as const, reason: callbackWords(e) }; }
    });
  }

  /**
   * The statement a person's passkey signs for this task's outcome now, its challenge (SHA-256("purser/callback/v1" ||
   * outcome_sha256)), and the person's own approval keys to sign with (past their cooling-off).
   */
  callbackStatement(a: { person: string; task_id: string; outcome: string }): Promise<{ ok: true; task: CallbackTaskView; outcome: string; recorded_at: string; statement: Record<string, string>; outcome_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "conflict" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      const task = callbackTaskView(db, a.task_id);
      if (!task) return { ok: false as const, code: "not_found" as const, reason: "no call-back task with this id" };
      if (task.status !== "OPEN") return { ok: false as const, code: "conflict" as const, reason: `${task.task_id} is ${task.status.toLowerCase()}; a recorded outcome is not changed` };
      if (!(CALLBACK_OUTCOMES as readonly string[]).includes(a.outcome)) return { ok: false as const, code: "refused" as const, reason: `the outcome is one of ${CALLBACK_OUTCOMES.join(", ")}` };
      const now = this.now();
      const allow = this.notStopped(this.keysOf(a.person).map((k) => k.credential_id).filter((id) => !this.coolingOf(id, now)));
      if (!allow.length) return { ok: false as const, code: "refused" as const, reason: "you hold no approval passkey past its cooling-off in this company: a call-back is recorded with your own passkey" };
      let s: ReturnType<typeof statementToSign>;
      const finder = a.outcome === "CONFIRMED_ON_KNOWN_CONTACT" ? finderRefusal(db, callbackTask(db, a.task_id), allow[0]!, now.toISOString()) : null;
      if (finder) return { ok: false as const, code: "refused" as const, reason: finder };
      try { s = statementToSign(db, a.task_id, a.outcome as CallbackOutcome, now); } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
      return { ok: true as const, task, outcome: a.outcome, recorded_at: s.statement.recorded_at!, statement: s.statement, outcome_sha256: s.outcome_sha256, challenge: s.challenge, rp_id: this.deps.rp.rpId, allow };
    });
  }

  /**
   * A person records the outcome with their own passkey: the key must be theirs (by the id passkeyFinish was given), past
   * its cooling-off, and this ceremony never taken before; then the library verifies the assertion over the statement it
   * recomputes, refuses and audits anything else. `lifted`: a CONFIRMED outcome now stands for the account.
   */
  callbackRecord(a: { person: string; task_id: string; outcome: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; task: CallbackTaskView; lifted: boolean } | { ok: false; code: "not_found" | "conflict" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      const task = callbackTaskView(db, a.task_id);
      if (!task) return { ok: false as const, code: "not_found" as const, reason: "no call-back task with this id" };
      if (task.status !== "OPEN") return { ok: false as const, code: "conflict" as const, reason: `${task.task_id} is ${task.status.toLowerCase()}; a recorded outcome is not changed (open a new task)` };
      const refuse = (reason: string) => {
        audit(db, "system", "callback.refused", a.task_id, { why: reason.slice(0, 300), by: a.person.slice(0, 120) }, now);
        return { ok: false as const, code: "refused" as const, reason };
      };
      const keyId = credentialIdOf(a.credential);
      const mine = keyId ? this.keysOf(a.person).some((k) => k.credential_id === keyId) : false;
      if (!keyId || !mine) return refuse("the outcome was not signed with an approval passkey of yours in this company");
      const cooling = this.coolingOf(keyId, now);
      if (cooling) return refuse(`this approval key is in its cooling-off until ${cooling.until}: it records no call-back before then`);
      const signed = signedSha256(a.credential);
      if (!signed) return refuse("the assertion is incomplete");
      if (assertionTaken(db, signed)) return refuse("this assertion was already used: a call-back is never replayed");
      let out: CallbackTask;
      try {
        out = recordCallbackOutcome(db, { taskId: a.task_id, outcome: a.outcome, recordedAt: a.recorded_at, response: a.credential }, "human", now);
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
      takeAssertion(db, signed, a.task_id, a.outcome, now);
      return { ok: true as const, task: callbackTaskView(db, out.task_id)!, lifted: out.status === "CONFIRMED" };
    });
  }

  // --- A note of a call about a held bill (src/policy/billCall.ts): it pays nothing, ends no hold and is no call-back ----

  /** The bills held for their account, with the numbers a person may call and what was noted. */
  billCalls(): BillCalls { return billCalls(this.deps.db); }
  /** One bill's: its `bill` is null when it is not held for its account; null when this company has no such bill. */
  billCall(id: string): { bill: BillCallView | null } | null { const inv = apInvoice(this.deps.db, id); return inv ? { bill: billCallOf(this.deps.db, inv) } : null; }

  /** The statement a person's passkey signs for a note on this bill now, its challenge (SHA-256("purser/bill-call/v1" || statement_sha256)) and their own keys. */
  billCallStatement(a: { person: string; invoice_id: string; contact_id: string; outcome: string }): Promise<{ ok: true; outcome: string; recorded_at: string; statement: Record<string, string>; statement_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      if (!apInvoice(db, a.invoice_id)) return { ok: false as const, code: "not_found" as const, reason: "no invoice with this id" };
      const allow = this.notStopped(this.keysOf(a.person).map((k) => k.credential_id).filter((id) => !this.coolingOf(id, now)));
      if (!allow.length) return { ok: false as const, code: "refused" as const, reason: "you hold no approval passkey past its cooling-off in this company: a call is noted with your own passkey" };
      try {
        const s = billCallToSign(db, { tenant: this.billCallTenant(), invoiceId: a.invoice_id, contactId: a.contact_id, outcome: a.outcome }, now);
        return { ok: true as const, outcome: a.outcome, recorded_at: s.statement.recorded_at!, statement: s.statement, statement_sha256: s.statement_sha256, challenge: s.challenge, rp_id: this.deps.rp.rpId, allow };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
    });
  }

  /** A person notes what the supplier said, with their own passkey, past its cooling-off. Nothing else changes: the bill is held as it was. */
  billCallRecord(a: { person: string; invoice_id: string; contact_id: string; outcome: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; note_id: string; bill: BillCallView } | { ok: false; code: "not_found" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      if (!apInvoice(db, a.invoice_id)) return { ok: false as const, code: "not_found" as const, reason: "no invoice with this id" };
      const signed = this.ownSignature(a, now);
      if ("reason" in signed) return signed;
      try {
        const id = recordBillCall(db, { tenant: this.billCallTenant(), invoiceId: a.invoice_id, contactId: a.contact_id, outcome: a.outcome, recordedAt: a.recorded_at, response: a.credential }, signed.sha, "human", now);
        return { ok: true as const, note_id: id, bill: billCallView(db, apInvoice(db, a.invoice_id)!) };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
    });
  }

  /** The company the statements name: a note signed in one company says so. */
  private billCallTenant(): string { return this.deps.tenantId ?? "runner"; }
  /** What this person's own approval passkey signed, past its cooling-off; else the refusal, recorded. */
  private ownSignature(a: { person: string; invoice_id: string; credential: unknown }, now: Date): { sha: string } | { ok: false; code: "refused"; reason: string } {
    const refuse = (reason: string) => {
      audit(this.deps.db, "system", "bill_call.refused", a.invoice_id, { why: reason.slice(0, 300), by: a.person.slice(0, 120) }, now);
      return { ok: false as const, code: "refused" as const, reason };
    };
    const keyId = credentialIdOf(a.credential);
    if (!keyId || !this.keysOf(a.person).some((k) => k.credential_id === keyId)) return refuse("the note was not signed with an approval passkey of yours in this company");
    const cooling = this.coolingOf(keyId, now);
    if (cooling) return refuse(`this approval key is in its cooling-off until ${cooling.until}: it notes no call before then`);
    const sha = signedSha256(a.credential);
    return sha ? { sha } : refuse("the assertion is incomplete");
  }

  /** What another owner signs to withdraw a "this is not our account" that was noted by mistake (src/policy/billCall.ts). */
  billCallWithdrawStatement(a: { person: string; invoice_id: string; note_id: string }): Promise<{ ok: true; note_id: string; recorded_at: string; statement: Record<string, string>; statement_sha256: string; challenge: string; rp_id: string; allow: string[] } | { ok: false; code: "not_found" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      if (!apInvoice(db, a.invoice_id)) return { ok: false as const, code: "not_found" as const, reason: "no invoice with this id" };
      const allow = this.notStopped(this.keysOf(a.person).map((k) => k.credential_id).filter((id) => !this.coolingOf(id, now)));
      if (!allow.length) return { ok: false as const, code: "refused" as const, reason: "you hold no approval passkey past its cooling-off in this company: a note is withdrawn with your own passkey" };
      try {
        const s = withdrawToSign(db, { invoiceId: a.invoice_id, noteId: a.note_id, credentialId: allow[0]! }, now);
        return { ok: true as const, note_id: a.note_id, recorded_at: s.statement.recorded_at!, statement: s.statement, statement_sha256: s.statement_sha256, challenge: s.challenge, rp_id: this.deps.rp.rpId, allow };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
    });
  }

  /** Another owner withdraws the note (`person`: an owner's id, checked by the route). The note stays, and so does the hold on the bill. */
  billCallWithdraw(a: { person: string; invoice_id: string; note_id: string; recorded_at: string; credential: unknown }): Promise<{ ok: true; denied: AccountDenied | null } | { ok: false; code: "not_found" | "refused"; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now(), inv = apInvoice(db, a.invoice_id);
      if (!inv) return { ok: false as const, code: "not_found" as const, reason: "no invoice with this id" };
      const signed = this.ownSignature(a, now);
      if ("reason" in signed) return signed;
      try {
        recordWithdrawal(db, { tenant: this.billCallTenant(), invoiceId: a.invoice_id, noteId: a.note_id, recordedAt: a.recorded_at, response: a.credential }, signed.sha, "human", now);
        return { ok: true as const, denied: accountDenied(db, inv) };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: callbackWords(e) }; }
    });
  }

  /**
   * Opens the registration of a security key (a second key for high-risk payments, src/passkey/securityKey.ts) for
   * `person`, the cloud's id for them (`label`: their name, shown), who holds an approval passkey; `rp` as for passkeyStart.
   */
  securityKeyStart(a: { label: string; person?: string; rp?: { rpId: string; origin: string } }): Promise<{ ok: true; challenge: string; user_id: string; exclude: string[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      const rp = a.rp ?? this.deps.rp;
      if (this.isBarred(a.person)) return { ok: false as const, reason: BARRED };
      try { return { ok: true as const, ...startSecurityKey(this.deps.db, { label: a.label, ...(a.person !== undefined ? { person: a.person } : {}), rpId: rp.rpId, origin: rp.origin }, this.now()) }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** The new security key, verified against the open registration; reported as cross-platform, never a passkey already. */
  securityKeyFinish(a: { label: string; person?: string; credential: unknown }): Promise<{ ok: true; credential_id: string } | { ok: false; reason: string }> {
    return this.act(async () => (this.isBarred(a.person) ? { ok: false as const, reason: BARRED } : finishSecurityKey(this.deps.db, a, this.now())));
  }

  /**
   * Opens the window in which one passkey can be created (a new one replaces the same person's earlier one). `relying`:
   * the relying party of the page that asks (a host that serves the engine on more than one address checks it first);
   * without it, the host's own. `by`: the signed-in person, the only one who may finish it (Purser Cloud always says).
   * `user_id`: this registration's own user handle. A device drops the passkey it holds under the same handle when it
   * makes a new one, and the old one must still be there to vouch for the new.
   */
  passkeyStart(relying?: { rpId: string; origin: string }, add?: { person: string }, by?: { person: string }): Promise<{ challenge: string; code: string; exclude: string[]; user_id: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      const rp = relying ?? this.deps.rp;
      const active = (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at, credential_id").all() as { credential_id: string }[]).map((p) => p.credential_id);
      // `add` (2 Dec): one more key of this person beside theirs (a security key for the safe, a second device), never
      // past the cap. The ledger keeps one active passkey per label, so it gets a label of its own on the person's name,
      // "Carla CFO (key 2)": the name before " (" is the person's, so four eyes and segregation of duties still read one
      // person (src/lib/personName.ts), and so does the host by the cloud's id for them (ownProposal).
      const mine = add ? this.keysOf(add.person) : [];
      if (mine.length >= MAX_APPROVAL_KEYS_PER_PERSON) throw new Error(`this person already holds ${MAX_APPROVAL_KEYS_PER_PERSON} approval keys: remove one before adding another`);
      const person = by?.person ?? add?.person;
      if (this.isBarred(person)) throw new Error(BARRED);
      db.exec(ENROLMENT_PEOPLE);
      const { window, code } = db.transaction(() => {
        const opened = openEnrolment(db, { rpId: rp.rpId, origin: rp.origin, ...(mine.length ? { extraKey: this.freeLabel(mine[0]!.label) } : { replace: active.length > 0 }) }, this.now());
        if (person !== undefined) db.prepare("INSERT INTO engine_enrolment_people (window_id, person) VALUES (?, ?)").run(opened.window.window_id, person);
        return opened;
      })();
      // One with nobody on record signs for nobody (notTheirKey): left out, so its person can make a new one on that device.
      return { challenge: window.challenge, code, exclude: active.filter((k) => accountOf(db, k) !== null), user_id: window.user_id };
    });
  }

  /**
   * The new passkey, verified against the window by the engine, then confirmed by the host itself: on a runner a
   * person confirms the fingerprint the phone shows; here the caller is the signed-in person, and for the company's
   * first key that is the confirmation. While another key is active, the new one also needs one of: `endorsement`, an
   * active key's signature over endorsementChallenge(new id, its SPKI hash), verified here; `cosigned`, the host's word
   * (it verified) that a second owner confirmed it with their passkey (`cosignRefused`: it refused one, which is audited
   * and refused here too); `recovered`, the host's word that the person's
   * account was recovered by two platform admins. Without one it stays pending (the window's ten minutes) and the
   * answer names the challenge. Such a key may not approve for `coolingOffMs` (default 72 hours; 0: none), nor may the
   * first key where the CFO may be somebody else (`notAlone`, the host's word).
   * Whose key it is, is written once, with the key itself, and never by sending a key in again (22 Dec 2026): one that
   * is active already is answered only to its own person, and a registration is finished only by who started it.
   */
  passkeyFinish(a: { code: string; credential: unknown; label: string; person?: string; endorsement?: unknown; cosigned?: { by: string }; cosignRefused?: string; recovered?: { by: string }; coolingOffMs?: number; /** The company has another CFO: its first key cools off as well. */ notAlone?: true }): Promise<PasskeyFinished> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      const item: InboxItem = { ticket: "engine", kind: "registration", proposal_id: null, body: JSON.stringify({ code: a.code, credential: a.credential }), received_at: now.toISOString() };
      const refused = (reason: string): PasskeyFinished => {
        audit(db, "system", "passkey.enrol_refused", null, { reason }, now);
        return { ok: false, reason };
      };
      if (this.isBarred(a.person)) return refused(BARRED);
      if (a.person !== undefined && this.startedByAnother(credentialIdOf(a.credential), a.person, now)) return refused("this registration was started by someone else: start your own");
      const out = await processRegistration(db, item, { label: a.label }, now);
      if (out.status === "refused" || !out.credentialId) return { ok: false, reason: out.message };
      if (out.status === "enrolled" && a.person !== undefined && accountOf(db, out.credentialId) !== a.person) return refused("this is already an approval key of this company, and it is not yours: add a new one");
      db.exec(PASSKEY_TRUST);
      db.exec(PASSKEY_PEOPLE);
      let trust: { how: KeyHow; by: string | null; cooling_until: string | null } | null = this.trustOf(out.credentialId);
      // The same person's earlier key, which this one replaces (recordPasskey revokes it): every owner is told (cloud/src/engine/routes.ts).
      let replaced: string | null = null;
      let voided: string[] = [];
      if (out.status === "pending") {
        const id = out.credentialId;
        const waiting = pendingPasskeys(db, now).find((p) => p.credential_id === id);
        if (!waiting) return { ok: false, reason: "the enrolment window closed before the passkey was confirmed; start again" };
        const others = (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE' AND credential_id != ? ORDER BY enrolled_at, credential_id").all(id) as { credential_id: string }[]).map((r) => r.credential_id);
        // A window that adds a key beside the person's own (passkeyStart's add): it replaces nothing, within the cap.
        const adding = (db.prepare("SELECT adds FROM passkey_enrolments WHERE window_id = ?").get(waiting.window_id) as { adds: number } | undefined)?.adds === 2;
        // 22 Dec 2026: a name is free text, so a new key replaces only this person's own key under it (or one with nobody on
        // record). When another person's active key has the name, that key stays and the new one gets the next free label on it.
        const named = adding ? [] : (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE' AND label = ? AND credential_id != ? ORDER BY enrolled_at, credential_id").all(waiting.label, id) as { credential_id: string }[]).map((r) => r.credential_id);
        const taken = named.some((k) => { const whose = accountOf(db, k); return a.person !== undefined && whose !== null && whose !== a.person; });
        const label = taken ? this.freeLabel(waiting.label, a.person) : waiting.label;
        // The cap holds for a replacement too: one under a label none of the person's keys carries (their display name
        // changed) replaces nothing of theirs.
        const stays = a.person === undefined ? [] : this.keysOf(a.person).filter((k) => adding || k.label !== label);
        if (stays.length >= MAX_APPROVAL_KEYS_PER_PERSON) return { ok: false, reason: `this person already holds ${MAX_APPROVAL_KEYS_PER_PERSON} approval keys: remove one before adding another` };
        let how: KeyHow = "first";
        let by: string | null = null;
        // No key is active, but the company had approval keys before (every one revoked): a restart, which cools off.
        if (!others.length && db.prepare("SELECT 1 FROM passkeys WHERE credential_id != ? LIMIT 1").get(id)) how = "restart";
        // 10 Dec (P08-030): a completed owner recovery revokes the owner's earlier approval keys, so the recovered owner's
        // new key may find none active. It is still the recovery's one key (recorded as such, so the grant is spent and a
        // second key needs an endorsement), and it cools off as a restart does.
        if (how === "restart" && a.recovered?.by) { how = "recovery"; by = a.recovered.by.slice(0, 120); }
        if (others.length) {
          const spki = (db.prepare("SELECT spki_sha256 FROM passkey_pending WHERE credential_id = ?").get(id) as { spki_sha256: string }).spki_sha256;
          const granted = await this.keyGrant(a, id, spki, now);
          if (!granted) {
            audit(db, "system", "passkey.endorsement_required", id, { active_keys: others.length }, now);
            return { ok: false, code: "endorsement_required", reason: ENDORSEMENT_REQUIRED, endorse: { credential_id: id, spki_sha256: spki, challenge: endorsementChallenge(id, spki), keys: this.notStopped(others) } };
          }
          if ("refused" in granted) {
            audit(db, "system", "passkey.endorsement_refused", id, { reason: granted.refused }, now);
            return { ok: false, code: "endorsement_refused", reason: `${granted.refused}. The new key was not enrolled.` };
          }
          ({ how, by } = granted);
        }
        // A replacement (not an added key) replaces the key under this label, the person's name, as before (the ledger
        // revokes it); keys the person added under labels of their own ("… (key 2)") stay, so a lost phone is replaced
        // with the help of the security key in the safe, which stays.
        const going = !taken ? named : this.keysOf(a.person!).filter((k) => k.label === label && k.credential_id !== id).map((k) => k.credential_id);
        replaced = going[0] ?? null;
        const ms = how === "first" && !a.notAlone ? 0 : Number.isFinite(a.coolingOffMs) && a.coolingOffMs! >= 0 ? Math.floor(a.coolingOffMs!) : APPROVAL_KEY_COOLING_OFF_MS;
        const cooling = ms > 0 ? new Date(now.getTime() + ms).toISOString() : null;
        // The new key (the ledger revokes the replaced one) and what the replaced key signed that has not run going back
        // for a new signature (voidSignedBy), in one transaction.
        try {
          voided = db.transaction((): string[] => {
            if (taken) db.prepare("UPDATE passkey_pending SET label = ? WHERE credential_id = ?").run(label, id);
            confirmPasskey(db, waiting.fingerprint, now);
            // Key transparency (src/keylog, 4 Dec): the key and its entry in the company's key log commit together, or
            // neither does; an enrolment the log refuses is not made (a no-op while the log is off).
            logEnrolment(db, { credential_id: id, replaces: replaced, how, by, endorsement: a.endorsement, notBefore: cooling }, now);
            // So do how it was authorised and its cooling-off, and whose it is, by the caller's own id for the person: a name
            // is free text and two people may share one.
            db.prepare("INSERT INTO engine_passkey_trust (credential_id, how, by, enrolled_at, cooling_until) VALUES (?, ?, ?, ?, ?) ON CONFLICT(credential_id) DO UPDATE SET how = excluded.how, by = excluded.by, enrolled_at = excluded.enrolled_at, cooling_until = excluded.cooling_until")
              .run(id, how, by, now.toISOString(), cooling);
            if (how === "endorsed") {
              const r = (a.endorsement as AuthenticationResponseJSON).response;
              db.exec(PASSKEY_VOUCHES);
              db.prepare("INSERT INTO engine_passkey_vouches (credential_id, by, assertion_json) VALUES (?, ?, ?) ON CONFLICT(credential_id) DO UPDATE SET by = excluded.by, assertion_json = excluded.assertion_json")
                .run(id, credentialIdOf(a.endorsement), JSON.stringify({ authenticatorData: r.authenticatorData, clientDataJSON: r.clientDataJSON, signature: r.signature }));
            }
            if (a.person !== undefined) db.prepare("INSERT INTO engine_passkey_people (credential_id, person) VALUES (?, ?)").run(id, a.person);
            return going.length ? this.voidSignedBy(going, "the key was replaced by a new one", now) : [];
          })();
        } catch (e) { return { ok: false, reason: message(e) }; }
        audit(db, "system", "passkey.key_authorised", id, { how, by, cooling_until: cooling, others_active: others.length }, now);
        trust = { how, by, cooling_until: cooling };
      }
      return { ok: true, credential_id: out.credentialId, how: trust?.how ?? "first", by: trust?.by ?? null, cooling_until: trust?.cooling_until ?? null, ...(replaced ? { replaced } : {}), ...(voided.length ? { voided } : {}) };
    });
  }

  /** Whether the registration this new key belongs to (the one it waits in, else the open one) was started by someone other than `person`. One with nobody on record (a host without people) is told by its code alone. */
  private startedByAnother(credentialId: string | null, person: string, now: Date): boolean {
    const { db } = this.deps;
    // Active already: no registration of anyone's (passkeyFinish answers it by whose key it is).
    if (credentialId !== null && passkeyById(db, credentialId)?.status === "ACTIVE") return false;
    db.exec(ENROLMENT_PEOPLE);
    const waits = credentialId === null ? undefined : (db.prepare("SELECT window_id FROM passkey_pending WHERE credential_id = ?").get(credentialId) as { window_id: string } | undefined);
    const window = waits?.window_id ?? openWindow(db, now)?.window_id;
    const by = window === undefined ? undefined : (db.prepare("SELECT person FROM engine_enrolment_people WHERE window_id = ?").get(window) as { person: string } | undefined);
    return by !== undefined && by.person !== person;
  }

  /**
   * 4 Dec: binds a post-quantum leg (src/passkey/pqLeg.ts) to the signed-in person's own hardware approval key: the
   * window first, then the new ML-DSA credential with both keys' signatures over the binding (and an active leg's vouch
   * while one is active). From then on this company's approvals need both signatures.
   */
  pqLegStart(a: { person: string; rpId: string; origin: string }): Promise<{ ok: true; challenge: string; user_id: string; partner: string; exclude: string[]; vouch_keys: string[]; recovered?: true; pub_key_cred_params: { type: "public-key"; alg: number }[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      const partner = this.legPartner(a.person);
      if (!partner) return { ok: false, reason: "add your approval passkey first: the post-quantum key is bound to it" };
      try {
        return { ok: true, partner: partner.credential_id, ...startPqLeg(this.deps.db, { partner: partner.credential_id, rpId: a.rpId, origin: a.origin }, this.now()) };
      } catch (e) { return { ok: false, reason: message(e) }; }
    });
  }

  pqLegFinish(a: { person: string; credential: unknown; partner_binding: unknown; pq_binding: unknown; vouch?: unknown; wrap?: unknown }): Promise<PqLegFinished> {
    return this.act(async () => {
      const partner = this.legPartner(a.person);
      if (!partner) return { ok: false, reason: "add your approval passkey first: the post-quantum key is bound to it" };
      return finishPqLeg(this.deps.db, { partner: partner.credential_id, credential: a.credential, partner_binding: a.partner_binding, pq_binding: a.pq_binding, ...(a.vouch !== undefined ? { vouch: a.vouch } : {}), ...(a.wrap !== undefined ? { wrap: a.wrap } : {}) }, this.now());
    });
  }

  /**
   * Which of a person's approval keys their next post-quantum key is bound to: the one whose recovery is over; else the
   * oldest that takes one (26 Dec 2026: beside a key of a kind reported unsafe, the new key that signs); else the oldest,
   * so they are told why not.
   */
  private legPartner(person: string): { credential_id: string } | undefined {
    const { db } = this.deps, now = this.now(), mine = this.keysOf(person);
    return mine.find((k) => usableLegRecovery(db, k.credential_id, now)) ?? mine.find((k) => !this.coolingOf(k.credential_id, now) && !legRefusal(db, k.credential_id, now))
      ?? mine.find((k) => !legRefusal(db, k.credential_id, now)) ?? mine[0];
  }

  /**
   * The hybrid post-quantum approval's default kind of leg (src/passkey/pqWorker.ts): the signed-in person's worker legs
   * with their wrapped seeds, which only their passkey's PRF output opens, and the company's id every wrapping names.
   */
  pqLegWraps(person: string): Promise<ReturnType<typeof legWraps>> {
    return this.act(async () => legWraps(this.deps.db, this.keysOf(person).map((k) => k.credential_id), this.now()));
  }

  /**
   * 4 Dec: recovering a lost post-quantum leg (src/passkey/pqLegRecovery.ts). The cloud's routes take a signed-in owner
   * after a fresh passkey assertion; here: a confirmation counts only with the signed-in person's own approval key (the
   * account behind it decides who is a person), and every step is in the audit log. It never lifts the requirement.
   * `alone`: what the cloud says of one person alone, null when every owner and CFO can be told (src/passkey/pqLegRecovery.ts).
   */
  pqLegRecoveryRequest(a: { by: string; partner: string; reason: string; alone?: AloneWord }): Promise<{ ok: true; recovery_id: string; challenge: string; confirm_by: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      try { return { ok: true as const, ...requestLegRecovery(this.deps.db, { partner: a.partner, by: a.by, reason: a.reason }, "human", this.now(), a.alone ? { alone: a.alone } : {}) }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  pqLegRecoveryConfirm(a: { person: string; recovery_id: string; response: unknown; alone?: AloneWord }): Promise<{ ok: true; recovery_id: string; confirmed_by: string[]; not_before: string | null; alone?: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      const id = (a.response as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || !this.keysOf(a.person).some((k) => k.credential_id === id)) return { ok: false as const, reason: "a recovery is confirmed with your own approval passkey only: this one is not yours, or not active" };
      try { return { ok: true as const, ...confirmLegRecovery(this.deps.db, { recoveryId: a.recovery_id, response: a.response }, "human", this.now(), a.alone ? { alone: a.alone } : {}) }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  pqLegRecoveryCancel(a: { by: string; recovery_id: string }): Promise<{ ok: true; cancelled: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      try { cancelLegRecovery(this.deps.db, a.recovery_id, { by: a.by }, "human", this.now()); return { ok: true as const, cancelled: a.recovery_id }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** Removes a post-quantum leg, only with its own signature; the company keeps requiring one. */
  pqLegRevoke(a: { credential_id: string; assertion: unknown }): Promise<{ ok: true; revoked: string } | { ok: false; reason: string }> {
    return this.act(async () => revokePqLeg(this.deps.db, a, this.now()));
  }

  /** How a key was authorised and until when it may not approve (none recorded: a key from before, or the first). */
  private trustOf(credentialId: string): { how: KeyHow; by: string | null; cooling_until: string | null } | null {
    this.deps.db.exec(PASSKEY_TRUST);
    return (this.deps.db.prepare("SELECT how, by, cooling_until FROM engine_passkey_trust WHERE credential_id = ?").get(credentialId) as { how: KeyHow; by: string | null; cooling_until: string | null } | undefined) ?? null;
  }

  /** The key's cooling-off, while it lasts. */
  private coolingOf(credentialId: string, now: Date): { how: KeyHow; until: string; since: string } | null {
    this.deps.db.exec(PASSKEY_TRUST);
    const r = this.deps.db.prepare("SELECT how, cooling_until, enrolled_at FROM engine_passkey_trust WHERE credential_id = ?").get(credentialId) as { how: KeyHow; cooling_until: string | null; enrolled_at: string } | undefined;
    return r?.cooling_until && Date.parse(r.cooling_until) > now.getTime() ? { how: r.how, until: r.cooling_until, since: r.enrolled_at } : null;
  }

  /** Of these keys, those of a model nobody reports unsafe; all of them when none is left, so the person who signs with one is told why it does not count. */
  private notStopped(ids: string[]): string[] {
    const off = stoppedModels(this.deps.db).length ? new Set(stoppedKeys(this.deps.db).map((k) => k.credential_id)) : null;
    const good = off ? ids.filter((id) => !off.has(id)) : ids;
    return good.length ? good : ids;
  }

  /** What authorises a key added while another is active: an endorsement (checked here), the host's co-signature or recovery; null: none was given. */
  private async keyGrant(a: { endorsement?: unknown; cosigned?: { by: string }; cosignRefused?: string; recovered?: { by: string } }, newId: string, spki: string, now: Date): Promise<{ how: KeyHow; by: string } | { refused: string } | null> {
    const { db } = this.deps;
    // The host checked a second owner's co-signature and refused it: refused here too, so the audit log has it.
    if (a.cosignRefused) return { refused: a.cosignRefused.replace(/\.$/, "").slice(0, 240) };
    if (this.isBarred(a.cosigned?.by)) return { refused: "The person who confirmed the new key may not confirm one any more: their access ended or their role changed" };
    if (a.endorsement !== undefined) {
      const id = credentialIdOf(a.endorsement);
      const pk = id && id !== newId ? passkeyById(db, id) : null;
      // An unsealed key (a row the ceremony never wrote, src/passkey/seal.ts) vouches for nothing.
      if (!pk || pk.status !== "ACTIVE" || sealRefusal(db, pk) || this.isBarred(accountOf(db, pk.credential_id) ?? undefined)) return { refused: "The key that signed for the new one is not an active approval key of this company" };
      const cooling = this.coolingOf(pk.credential_id, now);
      if (cooling) return { refused: `The key that signed for the new one is itself in its cooling-off until ${cooling.until}: it cannot vouch for another key yet` };
      const v = await verifyApprovalSignature(a.endorsement as AuthenticationResponseJSON, endorsementHash(newId, spki), pk);
      if (!v.ok) return { refused: "The signature for the new key does not verify: it must be an active approval key's signature over the new key's id and public-key hash" };
      // A synced key approves nothing where the company requires device-bound keys, so it lets no other key in either (24 Dec
      // 2026). The other ways stay open: a second owner's co-signature, and an account recovery.
      if (deviceBoundRefusal(db, pk, v.backupEligible)) return { refused: SYNCED_VOUCHES_NOT };
      // Nor does a key of a model the FIDO Metadata Service reports unsafe (src/passkey/modelStatus.ts).
      const unsafe = stoppedModelRefusal(db, pk.aaguid);
      if (unsafe) return { refused: unsafe };
      // The write decides (src/passkey/counter.ts): a key revoked, or a counter used, while the signature was checked vouches for nothing.
      if (takeCounter(db, "passkeys", pk.credential_id, v.newCounter)) return { refused: "The key that signed for the new one was revoked or used again meanwhile: sign once more with an active approval key of this company" };
      return { how: "endorsed", by: pk.credential_id.slice(0, 8) };
    }
    if (a.cosigned?.by) return { how: "cosigned", by: a.cosigned.by.slice(0, 120) };
    if (a.recovered?.by) return { how: "recovery", by: a.recovered.by.slice(0, 120) };
    return null;
  }

  /**
   * A lost-laptop report the cloud verified (cloud/src/deviceLost.ts): the notary keys it names and the device itself
   * (every report, whatever keys it names; `lost` carries the device when it names none). From now on the notary guard
   * counts no co-signature of a revoked key or of a key on that device, and the device gets no attestation nonce and no
   * quote of it is taken (src/notary/guard.ts countedQuorum, deviceFeed.ts). Only ever removes trust.
   */
  notaryRevoke(revocations: { key_id: string; kind: string; device: string; revoked_at: string; report_sha256: string }[], lost?: { device: string; revoked_at: string; report_sha256: string }): Promise<{ recorded: number }> {
    return this.act(async () => {
      const recorded = recordNotaryRevocations(this.deps.db, revocations, lost);
      audit(this.deps.db, "system", "notary.keys_revoked", lost?.device ?? revocations[0]?.device ?? "device", { keys: revocations.filter((r) => r.kind === "notary").map((r) => r.key_id), report_sha256: lost?.report_sha256 ?? revocations[0]?.report_sha256 ?? "" }, this.now());
      return { recorded };
    });
  }

  /**
   * The attestation feed (src/notary/deviceFeed.ts): pin a Purser OS laptop's device policy and the N2 notary key on it
   * (only tightens: from then on that key's co-signatures count only while the laptop attests), hand out a one-time
   * nonce for its next TPM quote, and check that quote here against the pinned policy, recording the verdict the payment
   * guard reads (src/notary/guard.ts countedQuorum). Loaded on use (the TPM quote parser is the engine's only user).
   */
  notaryDevice(a: { key_id: string; policy: unknown }): Promise<{ ok: true; device: string; key_id: string; policy_id: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { registerNotaryDevice } = await import("../notary/deviceFeed.js");
      try {
        const out = registerNotaryDevice(this.deps.db, a, this.now());
        audit(this.deps.db, "human", "notary.device_registered", out.device, { key_id: out.key_id, policy_id: out.policy_id }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * The dual-authorised re-enrolment of a lost laptop's TPM (src/notary/deviceFeed.ts, P07-020): an owner asks, the
   * laptop answers a credential only its own TPM opens, a second, different person (the Cloud route checks who may)
   * confirms, or the one who asked after a wait that begins when every owner was told; only then is the policy pinned.
   * Each step is in the audit log.
   */
  notaryReenrolRequest(a: { key_id: string; policy: unknown; ek_public: string; ak_public: string; by: { person: string; name: string } }): Promise<{ ok: true; reenrolment_id: string; device: string; lost_device: string; expires_at: string; credential: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { requestReenrolment } = await import("../notary/deviceFeed.js");
      try {
        const out = requestReenrolment(this.deps.db, { key_id: a.key_id, policy: a.policy, ek_public: a.ek_public, ak_public: a.ak_public }, a.by, this.now());
        audit(this.deps.db, "human", "notary.device_reenrol_requested", out.device, { reenrolment_id: out.reenrolment_id, lost_device: out.lost_device, by: a.by.person }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** The re-enrolments that wait now. */
  notaryReenrolments(): Promise<import("../notary/deviceFeed.js").ReenrolmentView[]> {
    return this.act(async () => (await import("../notary/deviceFeed.js")).waitingReenrolments(this.deps.db, this.now()));
  }

  /** Every owner was told of a request: the wait of one person alone begins. */
  notaryReenrolTold(id: string): Promise<{ ok: true; alone_from: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { reenrolmentTold } = await import("../notary/deviceFeed.js");
      try {
        const out = reenrolmentTold(this.deps.db, id, this.now());
        audit(this.deps.db, "system", "notary.device_reenrol_owners_told", id, { alone_from: out.alone_from }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** The laptop's answer to the credential of a request: right only from the lost laptop's own TPM. */
  notaryReenrolProve(a: { reenrolment_id: string; answer: string; by: { person: string; name: string } }): Promise<{ ok: true; device: string; lost_device: string; proved_at: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { proveReenrolment } = await import("../notary/deviceFeed.js");
      try {
        const out = proveReenrolment(this.deps.db, a.reenrolment_id, a.answer, this.now());
        audit(this.deps.db, "human", "notary.device_reenrol_tpm_proved", out.device, { reenrolment_id: a.reenrolment_id, lost_device: out.lost_device, by: a.by.person }, this.now());
        return { ok: true as const, ...out };
      } catch (e) {
        audit(this.deps.db, "human", "notary.device_reenrol_tpm_refused", a.reenrolment_id.slice(0, 40), { by: a.by.person }, this.now());
        return { ok: false as const, reason: message(e) };
      }
    });
  }

  notaryReenrolConfirm(a: { reenrolment_id: string; by: { person: string; name: string }; owners: string[] }): Promise<{ ok: true; device: string; key_id: string; policy_id: string; lost_device: string; requested_by: string; confirmed_by: string; alone: boolean } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { confirmReenrolment } = await import("../notary/deviceFeed.js");
      try {
        const out = confirmReenrolment(this.deps.db, a.reenrolment_id, a.by, this.now(), { owners: a.owners });
        audit(this.deps.db, "human", "notary.device_reenrolled", out.device, { reenrolment_id: a.reenrolment_id, lost_device: out.lost_device, key_id: out.key_id, policy_id: out.policy_id, requested_by: out.requested_by, confirmed_by: out.confirmed_by, alone: out.alone }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  notaryReenrolCancel(a: { reenrolment_id: string; by: { person: string; name: string } }): Promise<{ ok: true; cancelled: string } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { cancelReenrolment } = await import("../notary/deviceFeed.js");
      try {
        const out = cancelReenrolment(this.deps.db, a.reenrolment_id, a.by, this.now());
        audit(this.deps.db, "human", "notary.device_reenrol_cancelled", out.cancelled, { by: a.by.person }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** X-591-053: every pinned laptop with the engine's own last verdict on its TPM quote and whether its key counts now. */
  notaryDeviceView(): Promise<import("../notary/deviceFeed.js").DeviceAttestationView[]> {
    return this.act(async () => {
      const { deviceAttestationView } = await import("../notary/deviceFeed.js");
      return deviceAttestationView(this.deps.db, this.now());
    });
  }

  /** What an owner took back, for the notaries' list (src/notary/trustList.ts), and how many laptops this ledger knows. Reads only. */
  notaryTakenBack(): Promise<{ enrolled: number; revocations: { key_id: string; kind: "notary" | "device"; device: string; revoked_at: string; report_sha256: string }[]; withdrawn: string[] }> {
    return this.act(async () => {
      const { laptopsEnrolled, takenBack } = await import("../notary/takenBack.js"), t = takenBack(this.deps.db, "");
      return { enrolled: laptopsEnrolled(this.deps.db), revocations: t.revocations.map((r) => ({ key_id: r.key_id, kind: r.kind, device: r.device, revoked_at: r.revoked_at, report_sha256: r.report_sha256 })), withdrawn: t.withdrawn };
    });
  }

  /** What the engine judged last for a laptop, whole, for a check by someone else (scripts/verify-laptop-evidence.py); null when it kept none. */
  notaryEvidence(device: string): Promise<import("../notary/deviceFeed.js").KeptEvidence | null> {
    return this.act(async () => (await import("../notary/deviceFeed.js")).keptEvidence(this.deps.db, device));
  }

  /** An owner takes a release, a firmware value or a boot application back (src/notary/deviceFeed.ts withdrawMeasurement). Only takes trust away. */
  notaryWithdraw(a: { value: string; reason: string; by: string }): Promise<{ ok: true; value: string; stopped: string[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { withdrawMeasurement } = await import("../notary/deviceFeed.js");
      try {
        const out = withdrawMeasurement(this.deps.db, { value: a.value, reason: a.reason }, a.by, this.now());
        audit(this.deps.db, "human", "notary.measurement_withdrawn", out.value, { by: a.by, reason: a.reason, stopped: out.stopped }, this.now());
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  notaryAttestNonce(device: string): Promise<({ ok: true } & import("../notary/deviceFeed.js").NonceAnswer) | { ok: false; reason: string }> {
    return this.act(async () => {
      const { attestationNonce } = await import("../notary/deviceFeed.js");
      try { return { ok: true as const, ...attestationNonce(this.deps.db, device, this.now()) }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  notaryAttest(a: { device: string; nonce: string; evidence: unknown }): Promise<{ ok: true; device: string; at: string; max_age_seconds: number; recoveries: import("../notary/deviceFeed.js").DeviceRecovery[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { BOOT_CHANGE_CODES, feedAttestation } = await import("../notary/deviceFeed.js");
      try {
        const v = feedAttestation(this.deps.db, a.device, { nonce: a.nonce, evidence: a.evidence }, this.now());
        audit(this.deps.db, "system", v.ok ? "notary.device_attested" : "notary.device_attestation_failed", v.device, v.ok ? { at: v.at, max_age_seconds: v.max_age_seconds } : { reason: v.reason, code: v.code }, this.now());
        // P07-009: a factory reset, a rollback or a re-enrolment by the rescue USB, told by the laptop's own TPM: each once, for good.
        if (v.ok) for (const r of v.recoveries) audit(this.deps.db, "system", "notary.device_recovered", v.device, { ...r }, this.now());
        // P20-013: a boot that is not the one the policy allows (changed or rolled back) is raised on its own.
        if (!v.ok && BOOT_CHANGE_CODES.has(v.code)) audit(this.deps.db, "system", "notary.device_boot_changed", v.device, { code: v.code }, this.now());
        return v.ok ? v : { ok: false as const, reason: v.reason };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * A person the cloud erased (POST /v1/users/{id}/erase): every passkey enrolled for that person (passkeyFinish's
   * person, never the name: another person may have the same one) is revoked and labelled "[erased]". Asking again
   * changes nothing. The approvals they signed keep their name: those are bookkeeping records, kept seven years.
   * `why: "recovery"` (10 Dec, P08-030): an owner's account was recovered; only the keys enrolled at or before
   * `enrolledBefore` (the recovery) are revoked, each keeping its name with "(revoked: owner recovery)" and recorded as a
   * recovery's revocation, so a key the recovered owner enrolled since stays.
   * `why: "deactivation"` (12 Dec 2026, cloud/src/people.ts): the person was deactivated, or given a role that does not
   * approve. Every active key of theirs is revoked, keeping its name with "(revoked: access removed)", and what they
   * signed that has not run goes back, as for an erasure; a reactivated person enrols a new approval key.
   * An erasure or a deactivation also closes the registrations the person had open and keeps "no approval key for this
   * person" (24 Dec 2026): a key added a moment later would sign for someone who left. admitPasskey takes them back.
   */
  forgetPasskey(person: string, o: { why?: "erasure" | "recovery" | "deactivation"; enrolledBefore?: string } = {}): Promise<{ revoked: number; security_keys?: number; voided?: string[] }> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      const recovery = o.why === "recovery";
      const deactivation = o.why === "deactivation";
      if (recovery && (typeof o.enrolledBefore !== "string" || !Number.isFinite(Date.parse(o.enrolledBefore)))) throw new Error("a recovery's revocation names the recovery's time (enrolledBefore)");
      db.exec(PASSKEY_PEOPLE);
      const rows = (db.prepare(`SELECT k.credential_id, k.status, k.enrolled_at FROM passkeys k JOIN engine_passkey_people p ON p.credential_id = k.credential_id WHERE p.person = ?`).all(person) as { credential_id: string; status: string; enrolled_at: string }[])
        .filter((r) => !recovery || (r.status === "ACTIVE" && Date.parse(r.enrolled_at) <= Date.parse(o.enrolledBefore!)));
      // 22 Dec 2026: the person's security keys stop with them, in the same way (a second key half given counts no more).
      // An erasure also takes one with nobody on record under the person's name: it completes nobody's two keys.
      ensureSecondKeyTables(db);
      const second = (db.prepare(`SELECT credential_id, status, enrolled_at FROM security_keys WHERE person = @person ${recovery || deactivation ? "" : `OR (person IS NULL AND label IN (
        SELECT k.label FROM passkeys k JOIN engine_passkey_people p ON p.credential_id = k.credential_id WHERE p.person = @person))`}`).all({ person }) as typeof rows)
        .filter((r) => !recovery || (r.status === "ACTIVE" && Date.parse(r.enrolled_at) <= Date.parse(o.enrolledBefore!)));
      const reason = recovery ? "the owner's account was recovered: approval keys from before the recovery are revoked"
        : deactivation ? "the person was deactivated, or given a role that does not approve" : "the person was erased";
      const how = recovery ? "recovery" : deactivation ? "deactivation" : "erasure";
      const voided = db.transaction((): string[] => {
        for (const r of rows) {
          if (recovery) db.prepare("UPDATE passkeys SET status = 'REVOKED', label = label || ' (revoked: owner recovery)' WHERE credential_id = ? AND status = 'ACTIVE'").run(r.credential_id);
          else if (deactivation) db.prepare("UPDATE passkeys SET status = 'REVOKED', label = label || ' (revoked: access removed)' WHERE credential_id = ? AND status = 'ACTIVE'").run(r.credential_id);
          else db.prepare("UPDATE passkeys SET status = 'REVOKED', label = '[erased]' WHERE credential_id = ?").run(r.credential_id);
          if (r.status === "ACTIVE") audit(db, "human", "passkey.revoked", r.credential_id, { reason }, now);
          if (r.status === "ACTIVE") logRevocation(db, { credential_id: r.credential_id, how }, now);
          // 4 Dec review (M1): its post-quantum legs stop with it, each logged.
          revokeLegsOfPasskey(db, r.credential_id, how, now);
        }
        if (!recovery) this.barPerson(person, now);
        if (how === "erasure") db.prepare("UPDATE security_key_windows SET label = '[erased]' WHERE person = ?").run(person);
        const note = recovery ? " (revoked: owner recovery)" : " (revoked: access removed)";
        for (const r of second) {
          if (how === "erasure") db.prepare("UPDATE security_keys SET label = '[erased]' WHERE credential_id = ?").run(r.credential_id);
          else if (r.status === "ACTIVE") db.prepare("UPDATE security_keys SET label = label || ? WHERE credential_id = ?").run(note, r.credential_id);
          if (r.status === "ACTIVE") this.stopSecurityKey(r.credential_id, "human", { reason }, now);
        }
        // 2 Dec (approver continuity): what they signed that has not run goes back for someone still at the company, in
        // the same transaction as the revocation.
        return this.voidSignedBy([...rows, ...second].map((r) => r.credential_id), reason, now);
      })();
      const stopped = second.filter((r) => r.status === "ACTIVE").length;
      return { revoked: rows.filter((r) => r.status === "ACTIVE").length, ...(stopped ? { security_keys: stopped } : {}), ...(voided.length ? { voided } : {}) };
    });
  }

  /** The person may add an approval key again: reactivated, given a role that approves, or their removal was not written after all. */
  admitPasskey(person: string): Promise<{ admitted: boolean }> {
    return this.act(async () => {
      this.deps.db.exec(BARRED_PEOPLE);
      return { admitted: this.deps.db.prepare("DELETE FROM engine_barred_people WHERE person = ?").run(person).changes > 0 };
    });
  }

  private isBarred(person: string | undefined): boolean {
    if (person === undefined) return false;
    this.deps.db.exec(BARRED_PEOPLE);
    return this.deps.db.prepare("SELECT 1 FROM engine_barred_people WHERE person = ?").get(person) !== undefined;
  }

  /** No approval key for this person from now on, and none of the registrations they have open; inside the caller's transaction. */
  private barPerson(person: string, now: Date): void {
    const { db } = this.deps;
    db.exec(BARRED_PEOPLE);
    db.exec(ENROLMENT_PEOPLE);
    db.prepare("INSERT OR IGNORE INTO engine_barred_people (person, at) VALUES (?, ?)").run(person, now.toISOString());
    db.prepare("DELETE FROM passkey_pending WHERE window_id IN (SELECT window_id FROM engine_enrolment_people WHERE person = ?)").run(person);
    db.prepare("UPDATE passkey_enrolments SET status = 'CLOSED' WHERE status = 'OPEN' AND window_id IN (SELECT window_id FROM engine_enrolment_people WHERE person = ?)").run(person);
    db.prepare("UPDATE security_key_windows SET status = 'CLOSED' WHERE status = 'OPEN' AND person = ?").run(person);
  }

  /**
   * The first label free for another key of the person whose key is labelled `label`: their name, then "… (key 2)", "(key
   * 3)". `or`: a label on this person's own key will do too (their new key takes its place).
   */
  private freeLabel(label: string, or?: string): string {
    const base = label.replace(/ \(key \d+\)$/, "");
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? base : `${base} (key ${n})`;
      const held = this.deps.db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE' AND label = ?").get(candidate) as { credential_id: string } | undefined;
      if (!held || (or !== undefined && accountOf(this.deps.db, held.credential_id) === or)) return candidate;
    }
  }

  /** A security key (the second key of high-risk payments) signs nothing from now on; audited, inside the caller's transaction. */
  private stopSecurityKey(credentialId: string, actor: "human" | "system", payload: Record<string, string>, now: Date): void {
    this.deps.db.prepare("UPDATE security_keys SET status = 'REVOKED' WHERE credential_id = ? AND status = 'ACTIVE'").run(credentialId);
    audit(this.deps.db, actor, "security_key.revoked", credentialId, payload, now);
  }

  /** The person's active approval keys, oldest first (by the cloud's id for them, passkeyFinish's `person`); two enrolled in the same millisecond in the order they were added (rowid), never by their random ids. */
  private keysOf(person: string): { credential_id: string; label: string }[] {
    this.deps.db.exec(PASSKEY_PEOPLE);
    return this.deps.db.prepare("SELECT k.credential_id, k.label FROM passkeys k JOIN engine_passkey_people p ON p.credential_id = k.credential_id WHERE p.person = ? AND k.status = 'ACTIVE' ORDER BY k.enrolled_at, k.rowid").all(person) as { credential_id: string; label: string }[];
  }

  /**
   * 2 Dec (approver continuity): an approval key stops before what it signed has run. A signature counts only while
   * its key is active, until the money moves: every proposal one of these keys approved that has not begun (approved,
   * waiting in the cancel window, held, blocked, or failed before it paid), a signed batch with its lines, and every
   * first signature of two that still waits, and (2 Dec, money-path review) every first key of a high-risk payment
   * that still waits for its second (second_factors, src/policy/secondKey.ts), is closed (NEEDS_REAPPROVAL, terminal,
   * audited as proposal.needs_reapproval with the reason). Nothing is paid and nothing is deleted: the factor and
   * signature rows stay on record, the invoice can be filed again and someone whose key is active signs it. One that is
   * executing is left alone (the money may be moving), and so is one that FAILED with a payout that may have gone out
   * (should-fix 3: a lost answer left its row SUBMITTING; src/policy/signedApproval.ts payoutUnderWay), whose retry or
   * the reconciliation adopts exactly that payout. The same for one whose conversion the bank has
   * not answered for (src/policy/conversions.ts): the sync asks it, without this signature. One transaction, which the caller's revoke joins (a nested one).
   * Answers the proposals closed.
   */
  private voidSignedBy(credentialIds: string[], why: string, now: Date): string[] {
    const { db } = this.deps;
    if (!credentialIds.length) return [];
    ensureSecondKeyTables(db);
    const marks = credentialIds.map(() => "?").join(", ");
    const ids = (sql: string) => (db.prepare(sql).all(...credentialIds) as { proposal_id: string }[]).map((r) => r.proposal_id);
    return db.transaction((): string[] => {
      // Approved (not begun) by its signature; or still waiting with its signature counted: a first factor of a
      // high-risk payment and a first signature of two are both stored as APPROVED assertions while it waits.
      const signed = ids(`SELECT DISTINCT p.proposal_id FROM proposals p JOIN passkey_assertions a ON a.proposal_id = p.proposal_id AND a.terms_sha256 = p.terms_sha256
        WHERE a.outcome = 'APPROVED' AND a.credential_id IN (${marks}) AND p.status IN ('APPROVED', 'FAILED', 'PENDING_APPROVAL') ORDER BY p.proposal_id`);
      const seconds = ids(`SELECT DISTINCT p.proposal_id FROM proposals p JOIN security_key_assertions a ON a.proposal_id = p.proposal_id AND a.terms_sha256 = p.terms_sha256
        WHERE a.credential_id IN (${marks}) AND p.status IN ('APPROVED', 'FAILED', 'PENDING_APPROVAL') ORDER BY p.proposal_id`);
      const firsts = ids(`SELECT DISTINCT p.proposal_id FROM proposals p JOIN cosignatures c ON c.proposal_id = p.proposal_id AND c.terms_sha256 = p.terms_sha256
        WHERE c.credential_id IN (${marks}) AND p.status = 'PENDING_APPROVAL' ORDER BY p.proposal_id`);
      const factors = ids(`SELECT DISTINCT p.proposal_id FROM proposals p JOIN second_factors f ON f.proposal_id = p.proposal_id AND f.terms_sha256 = p.terms_sha256
        WHERE f.credential_id IN (${marks}) AND p.status = 'PENDING_APPROVAL' ORDER BY p.proposal_id`);
      const detail = { error: `signed by an approval key that stopped before it ran (${why}); a person whose key is active signs it again`, key_stopped: why };
      return sendBack(db, [...signed, ...seconds, ...firsts, ...factors], detail, now);
    })();
  }

  /**
   * P07-023, a restore of the company's engine (a Durable Object brought back to an earlier point): approval keys
   * revoked after that point come back ACTIVE in the restored copy. The host keeps every revocation outside the copy
   * (Purser Cloud: D1, cloud/src/keylog/setup.ts) and hands the ids here when the engine opens: each one still active is
   * revoked again as revokeKey does (audited, logged where the log takes it, its post-quantum legs stopped) and what it
   * signed that has not run goes back. Only ever takes power away; an id the copy does not hold, or holds revoked, is
   * left as it is. A company left with no active key approves nothing above its limit until a person enrols again.
   */
  reapplyRevocations(ids: readonly string[], why: string): Promise<{ revoked: string[]; voided: string[] }> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      const unique = [...new Set(ids)];
      // A wait for a lost post-quantum key that was stopped, or used, after that point does not go on either.
      db.transaction(() => endLegRecoveriesAgain(db, unique, `Purser: ${why.slice(0, 200).replace("revoked", "ended")}`, now))();
      const active = unique.filter((id) => passkeyById(db, id)?.status === "ACTIVE");
      // A post-quantum leg revoked on its own (its own signature, a recovery) is kept by its id too.
      const hasLegs = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'pq_legs'").get() !== undefined;
      const legs = hasLegs ? unique.filter((id) => (db.prepare("SELECT status FROM pq_legs WHERE credential_id = ?").get(id) as { status: string } | undefined)?.status === "ACTIVE") : [];
      const second = unique.filter((id) => securityKeyById(db, id)?.status === "ACTIVE");
      if (!active.length && !legs.length && !second.length) return { revoked: [], voided: [] };
      const voided = db.transaction((): string[] => {
        for (const id of active) {
          db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ? AND status = 'ACTIVE'").run(id);
          audit(db, "system", "passkey.revoked", id, { reason: why.slice(0, 200), mode: "restore" }, now);
          logRevocation(db, { credential_id: id, how: "recovery", by: "revoked before a restore" }, now);
          revokeLegsOfPasskey(db, id, "recovery", now);
        }
        for (const id of legs) revokeLegRow(db, id, "recovery", now, { by: "revoked before a restore", audited: { actor: "system", payload: { reason: why.slice(0, 200), mode: "restore" } } });
        for (const id of second) this.stopSecurityKey(id, "system", { reason: why.slice(0, 200), mode: "restore" }, now);
        return this.voidSignedBy([...active, ...second], why.slice(0, 200), now);
      })();
      return { revoked: [...active, ...legs, ...second], voided };
    });
  }

  /**
   * 2 Dec (approver continuity): an approval key stops. `veto`: a key in its cooling-off (new, added or recovered),
   * stopped by another person, never by its own (the cloud checks that `by` is an owner, or an approver whose own key is
   * active and not cooling off, after a fresh passkey check). `own`: its own person drops it (a lost phone; or, 24 Dec
   * 2026, a key still cooling off that someone else put on their account), only while they keep another active key that
   * is not cooling off: a sock puppet, whose only key cools off, decides nothing. Revoked (the label stays),
   * audited as passkey.revoked with who and why, and what it signed that has not run goes back (voidSignedBy).
   * 22 Dec 2026: a security key (the second key of high-risk payments) is removed by its own person only, at any time: it
   * approves nothing alone, and a lost one must stop at once.
   */
  revokeKey(a: { credential_id: string; by: string; mode: "veto" | "own" }): Promise<{ ok: true; credential_id: string; person: string | null; how: KeyHow; kind?: "security_key"; voided: string[] } | { ok: false; reason: string }> {
    return this.urgent(true, async () => {
      const { db } = this.deps;
      const now = this.now();
      db.exec(PASSKEY_PEOPLE);
      const pk = passkeyById(db, a.credential_id);
      if (!pk && securityKeyById(db, a.credential_id)?.status === "ACTIVE") {
        if (a.mode !== "own" || accountOf(db, a.credential_id) !== a.by) return { ok: false as const, reason: "only its own person removes a security key; nothing changed" };
        const voided = db.transaction((): string[] => {
          this.stopSecurityKey(a.credential_id, "human", { reason: "removed by its own person", by: a.by.slice(0, 120) }, now);
          return this.voidSignedBy([a.credential_id], "removed by its own person", now);
        })();
        return { ok: true as const, credential_id: a.credential_id, person: a.by, how: "first" as const, kind: "security_key" as const, voided };
      }
      if (!pk || pk.status !== "ACTIVE") return { ok: false as const, reason: "this is not an active approval key of the company; nothing changed" };
      const person = (db.prepare("SELECT person FROM engine_passkey_people WHERE credential_id = ?").get(a.credential_id) as { person: string } | undefined)?.person ?? null;
      const cooling = this.coolingOf(a.credential_id, now);
      const how = this.trustOf(a.credential_id)?.how ?? "first";
      if (a.mode === "veto") {
        if (!cooling) return { ok: false as const, reason: "this key is not in its cooling-off: only a new or recovered key still cooling off can be stopped by someone else; nothing changed" };
        if (person === a.by) return { ok: false as const, reason: "a key in its cooling-off is stopped by another owner or approver, never by its own person; nothing changed" };
      } else {
        if (person !== a.by) return { ok: false as const, reason: "only its own person removes an approval key this way; nothing changed" };
        // A key of a model reported unsafe approves nothing, so it is not the key they keep (src/passkey/modelStatus.ts).
        const rest = this.keysOf(a.by).filter((k) => k.credential_id !== a.credential_id), off = (id: string) => stoppedModelRefusal(db, passkeyById(db, id)?.aaguid) !== null;
        const trusted = rest.filter((k) => !this.coolingOf(k.credential_id, now) && !off(k.credential_id));
        // One of such a model goes while any other key of theirs stays: it approves nothing, and may stand in the way of a new one (the cap).
        const useless = rest.length > 0 && off(a.credential_id);
        if (cooling && !trusted.length && !useless) return { ok: false as const, reason: `this key is in its cooling-off until ${cooling.until}: another owner or approver stops it, or you do once another key of yours is past its own; nothing changed` };
        if (!trusted.length && !useless) return { ok: false as const, reason: "this is your last approval key that is not cooling off: add another one first (a security key in the company safe, say); nothing changed" };
        // While the company requires device-bound keys, a synced key beside this one signs nothing: the last of the
        // person's keys that may still approve stays, else a sole owner could not even switch the setting off again.
        const may = deviceBoundOn(db) ? keysThatMayApprove(db, now) : [];
        if (may.includes(a.credential_id) && !trusted.some((k) => may.includes(k.credential_id))) return { ok: false as const, reason: LAST_DEVICE_BOUND_KEY.en };
      }
      const reason = a.mode === "veto" ? `stopped in its cooling-off by another person (${HOW_WORDS[how]})` : cooling ? "stopped in its cooling-off by its own person, who keeps another active key" : "removed by its own person, who keeps another active key";
      // The key and what it signed that has not run go together, in one transaction (voidSignedBy).
      const voided = db.transaction((): string[] => {
        db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = ? AND status = 'ACTIVE'").run(a.credential_id);
        audit(db, "human", "passkey.revoked", a.credential_id, { reason, by: a.by.slice(0, 120), mode: a.mode, how, ...(cooling ? { cooling_until: cooling.until } : {}) }, now);
        logRevocation(db, { credential_id: a.credential_id, how: a.mode === "veto" ? "veto" : "own", by: a.by }, now);
        // 4 Dec review (M1): its post-quantum legs stop with it, each logged; none of them vouches for anything again.
        revokeLegsOfPasskey(db, a.credential_id, a.mode === "veto" ? "veto" : "own", now);
        return this.voidSignedBy([a.credential_id], a.mode === "veto" ? "stopped in its cooling-off" : "removed by its own person", now);
      })();
      return { ok: true as const, credential_id: a.credential_id, person, how, voided };
    });
  }

  /**
   * A passkey's signature over a proposal's exact terms. Verified by the engine; only when it approves does the
   * executor run, on the host's rails, and then the payment is followed, booked, archived and fed. An error of the
   * executor or of what follows comes back in settled.error; the approval stays. `person`: the signed-in person, by the
   * cloud's id for them; the key must be theirs.
   */
  approve(a: { proposal_id: string; terms_sha256: string; credential: unknown; person?: string; hold?: boolean; pq?: unknown }): Promise<{ status: string; message: string; settled: Settled | null; held?: true; /** The signature itself was not a right one of a right key: for the security log, never in the answer. */ signature_refused?: true; code?: "cooling_off" | "copy_held" | "supplier_collects" | "account_differs" | "not_your_key" | "pq_key_missing"; cooling_until?: string; cooldown_until?: string; confirmation?: ConfirmationMessage }> {
    return this.urgent(this.pullsStop(a.proposal_id), async () => {
      const { db } = this.deps;
      const now = this.now();
      // The terms the request names must be the proposal's own. The signature binds the stored terms either way, so no
      // money is at risk; but an approval sent with other terms is not the one the person saw, and is refused as such.
      const held = db.prepare("SELECT terms_sha256, kind, terms_json FROM proposals WHERE proposal_id = ?").get(a.proposal_id) as { terms_sha256: string; kind: string; terms_json: string } | undefined;
      if (held && held.terms_sha256 !== a.terms_sha256) return { status: "refused", message: REFUSED_TERMS_NOT_ON_SCREEN, settled: null };
      // A test supplier that one person could sign (src/policy/testSupplier.ts): looked at again, with the bank this goes to.
      if (held?.kind === "payee_add") stillOne(db, db.prepare("SELECT proposal_id, kind, terms_json, status FROM proposals WHERE proposal_id = ?").get(a.proposal_id) as { proposal_id: string; kind: string; terms_json: string; status: string }, this.testSupplier(), now);
      // One payment of a batch that waits is signed with its batch: refused before the signature is looked at or kept.
      const batch = openBatchOf(db, a.proposal_id);
      if (batch) return { status: "refused", message: `${a.proposal_id} is in batch ${batch}: approve or cancel the batch. Nothing was signed.`, settled: null };
      // An invoice it pays is held as a possible copy: the execution guard would refuse it whoever signed (cloneHoldRefusal),
      // so no signature is taken or stored either, whichever page asks. An owner decides on the two invoices first.
      const copy = cloneHoldRefusal(db, a.proposal_id);
      if (copy) return { status: "refused", code: "copy_held", settled: null, message: `${cloneHoldWarnings(db, a.proposal_id)[0] ?? `${copy}.`} Nothing was signed: an owner first rejects the copy, or releases both.` };
      // A bill its supplier collects itself: the guard would refuse the payment (src/policy/debitHold.ts), so no signature either.
      const collected = directDebitRefusal(db, a.proposal_id);
      if (collected) return { status: "refused", code: "supplier_collects", settled: null, message: `${collected}. Nothing was signed.` };
      // The payee's account on file is another than the one in these terms: the executor would refuse it after the signature.
      const waits = db.prepare("SELECT 1 FROM proposals WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'").get(a.proposal_id);
      const other = waits ? accountDiffers(db, a.proposal_id) : null;
      if (other) return { status: "refused", code: "account_differs", settled: null, message: `${other}. Nothing was signed: check the account with the supplier, then file the payment again.` };
      // A key in its cooling-off (added by replacement, endorsement or co-signature, or after a recovery) approves
      // nothing yet. Only a signature that verifies is written to the audit log: anyone may send a key's id.
      const keyId = credentialIdOf(a.credential);
      const notYours = keyId && a.person !== undefined ? await this.notTheirKey(keyId, a.person, a.credential, held?.terms_sha256 ?? null, a.proposal_id, now) : null;
      if (notYours) return { status: "refused", code: "not_your_key", message: notYours, settled: null };
      const own = keyId ? this.ownProposal(a.proposal_id, keyId) : null;
      if (own) return { status: "refused", message: own, settled: null };
      const alone = await this.loosensUnseen(a.proposal_id, keyId);
      if (alone) return { status: "refused", message: alone, settled: null };
      const cooling = keyId ? this.coolingOf(keyId, now) : null;
      if (cooling && keyId) {
        if (await this.signedBy(keyId, a.credential, held?.terms_sha256 ?? null)) audit(db, "system", "passkey.cooling_off_refused", a.proposal_id, { credential: keyId.slice(0, 8), how: cooling.how, until: cooling.until }, now);
        return { status: "refused", code: "cooling_off", cooling_until: cooling.until, settled: null,
          message: `This approval key was added on ${cooling.since.slice(0, 16).replace("T", " ")} UTC (${HOW_WORDS[cooling.how]}) and is in its cooling-off until ${cooling.until.slice(0, 16).replace("T", " ")} UTC: a new or recovered key may not approve before then, so every owner can stop it. Nothing was paid.` };
      }
      // 4 Dec (src/passkey/pqLeg.ts): once the company bound a post-quantum leg, the approval needs both signatures over
      // the same terms: this passkey's and its bound ML-DSA leg's. Either alone is refused before anything is stored. A
      // security key has no leg of its own and approves nothing alone: the passkey it completes brings the leg, and the
      // execution guard asks for that leg (pqLegRefusal).
      const second = keyId && !passkeyById(db, keyId) ? securityKeyById(db, keyId) : null;
      const leg = second ? { ok: true as const, leg: null, counter: 0 } : await checkPqLeg(db, { keyId, termsSha256: held?.terms_sha256 ?? a.terms_sha256, pq: a.pq, now,
        proposal: held ? { kind: held.kind, terms_json: held.terms_json } : null });
      if (!leg.ok) {
        audit(db, "system", "pq_leg.refused", a.proposal_id, { credential: keyId ? keyId.slice(0, 8) : null, reason: leg.reason.slice(0, 240) }, now);
        // Only where none was sent: one that is wrong is not lost, and the reason says what it is.
        return { status: "refused", ...(a.pq === undefined || a.pq === null ? { code: "pq_key_missing" as const } : {}), message: `${leg.reason}. Nothing was paid.`, settled: null };
      }
      // Only these three fields travel: the decision is always an approval (rejecting is not one of the host's actions).
      const item: InboxItem = { ticket: "engine", kind: "assertion", proposal_id: null, body: JSON.stringify({ proposal_id: a.proposal_id, terms_sha256: a.terms_sha256, credential: a.credential }), received_at: now.toISOString() };
      // Open item A: an approval held for its Pay step is marked before it is stored, so a restart's resume never begins it
      // (resumeHold), even when the object dies right after the approval. Only APPROVED counts, so a refused one's mark is
      // idle; a mark is never taken away, so at worst a held one stays unpaid, never paid by the resume.
      if (held && a.hold) {
        db.exec(HELD_FOR_PAY_TABLE);
        db.prepare("INSERT OR IGNORE INTO engine_held_for_pay (proposal_id, at) VALUES (?, ?)").run(a.proposal_id, now.toISOString());
      }
      // The leg's signature is stored with the passkey's, in one transaction, before anything can run: also when it is the
      // first of several signatures (two people, a second key), since the execution guard asks every passkey's for its leg.
      const out = await processAssertion(db, item, now, (id) => { if (leg.leg && held) recordPqAssertion(db, { proposalId: id, termsSha256: held.terms_sha256, leg: leg.leg, pq: a.pq, counter: leg.counter }, now); });
      if (out.status === "refused") return { status: out.status, message: plainRefusal(out.message), settled: null, ...(out.failure && FORGED_FAILURES.has(out.failure) ? { signature_refused: true as const } : {}) };
      if (out.status !== "approved" || !out.proposalId) return { status: out.status, message: out.message, settled: null };
      // Sent before this ledger was restored, and signed only now: its payout row is put back, so the bank is read for it.
      keepSigned(db, now);
      // The hands-on demo: the approval is stored and the payment held, for the one pay route (paySigned) to run.
      if (a.hold) return { status: out.status, message: out.message, settled: null, held: true };
      // 30 Nov (layer 4): what was signed, rendered here from the signed terms, for the cloud to send on a second channel
      // (the company's alert targets); none for a proposal that pays nobody.
      const signed = confirmationOf(db, out.proposalId);
      const confirmation: { confirmation?: ConfirmationMessage } = signed ? { confirmation: { proposal_id: signed.proposal_id, terms_sha256: signed.terms_sha256, approved_at: signed.approved_at,
        ...confirmationText(signed, cloudCancelHow(this.deps.rp.origin, out.proposalId)) } } : {};
      // In the CFO's cancel window it is not paid now: retry pays it once the window is over (the Durable Object's alarm
      // asks then), unless the CFO cancels it first. The execution guard holds the window too.
      const window = cancelWindowOf(db, out.proposalId);
      if (window && cooldownRefusal(db, out.proposalId, now)) {
        // 30 Nov (security review item 2): it waits for the cloud to say its confirmation reached someone. Until then,
        // and if it never does, the window's end pays nothing (retry refuses it): the second channel fails closed.
        this.awaitConfirmation(out.proposalId, now);
        await this.tell();
        // Signed while payments are stopped: the window's end pays nothing, so it is not promised.
        if (haltWords(db, now)) return { status: out.status, message: `${out.message}. Payments are stopped now, so it is not paid until they are started again; you can cancel it at any time before that.`, settled: null, cooldown_until: window.not_before, ...confirmation };
        return { status: out.status, message: `${out.message}. It waits in your cancel window until ${window.not_before.slice(0, 16).replace("T", " ")} UTC, then ${window.kind === BANK_FILE_KIND ? "its file is made" : "it is paid"}; you can cancel it until then.`, settled: null, cooldown_until: window.not_before, ...confirmation };
      }
      // What one person loosened waits its day, or for a second person: retry applies it then (the object's alarm asks).
      if (policyWaitRefusal(db, out.proposalId, secureTimes(db, now).waiting)) {
        const until = policyWaitOf(db, out.proposalId)!.not_before;
        await this.tell();
        return { status: out.status, message: `${out.message}. It makes a rule less strict, so it starts on ${until.slice(0, 16).replace("T", " ")} UTC, or when another owner or CFO confirms it; the old rule holds until then.`, settled: null, cooldown_until: until };
      }
      return { status: out.status, message: out.message, settled: await this.pay(out.proposalId), ...confirmation };
    });
  }

  /**
   * Why a loosening filed without a waiting time is not signed here, or null: the company has another owner or CFO who
   * could look at it, and nothing makes two people of it (an agent's proposal, or one filed before this rule). When the
   * Cloud cannot say who else there is, no loosening is signed.
   */
  private async loosensUnseen(proposalId: string, keyId: string | null): Promise<string | null> {
    const { db } = this.deps;
    if (!this.deps.others) return null;
    const p = db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ? AND kind = 'policy_change' AND status = 'PENDING_APPROVAL'").get(proposalId) as { terms_json: string } | undefined;
    if (!p) return null;
    const t = JSON.parse(p.terms_json) as { changes?: { key: string; from: string; to: string }[]; wait?: unknown; proposed_by_id?: unknown };
    if (t.wait || typeof t.proposed_by_id === "string" || !waitingChanges(t.changes ?? []).length || sodChanges(db, p.terms_json, this.now()).length) return null;
    let others: string[];
    try { others = await this.deps.others(keyId ? accountOf(db, keyId) : null); } catch { return "Purser could not read who else decides in your company, so nothing was made less strict. Try again in a moment."; }
    return others.length ? "This makes a rule less strict and was asked for without a waiting time. Ask for the change again in Settings: then it waits a day, or for a second person. Nothing was changed." : null;
  }

  /** The signed changes that make a rule less strict and still wait (src/policy/loosenWait.ts). */
  policyWaits(): Promise<PolicyWait[]> {
    return this.act(async () => openPolicyWaits(this.deps.db, secureTimes(this.deps.db, this.now()).waiting));
  }

  /** A second person's passkey over exactly these terms, checked by the Cloud (cloud/src/looseningWait.ts): `retry` then starts it. */
  policyWaitConfirm(a: SecondPerson & { proposal_id: string; terms_sha256: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      const out = confirmPolicyWait(this.deps.db, a, this.now());
      if (out.ok) await this.tell();
      return out;
    });
  }

  /** A person stops a loosening that waits (or Purser, by_id "purser", when nobody could be told of it): it is closed for good, the old rule stays. */
  policyWaitStop(a: { proposal_id: string; by: string; by_id: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      const stopped = db.transaction(() => {
        if (!policyWaitRefusal(db, a.proposal_id, secureTimes(db, now).waiting)) return false;
        audit(db, a.by_id === "purser" ? "system" : "human", WAIT_STOPPED, a.proposal_id, { by: a.by.slice(0, 120), by_id: a.by_id }, now);
        return closeAsStale(db, a.proposal_id, { error: `stopped by ${a.by.slice(0, 120)} while it waited: the old rule stays` }, {}, now);
      }).immediate();
      if (stopped) await this.tell();
      return stopped ? { ok: true as const } : { ok: false as const, reason: `${a.proposal_id} no longer waits` };
    });
  }

  /**
   * One line out of a waiting batch, with the approver's own passkey over exactly this batch and this line
   * (src/policy/batch.ts batchRemovalSha256), a signature that approves nothing. The batch is superseded, the line's
   * invoice can be filed again (then a person signs it), and a new batch of the others is filed with a new hash, to be
   * signed anew: nothing is paid here. The signature counts once, as the batch then no longer waits.
   */
  removeLine(a: { batch_id: string; line: string; credential: unknown; person: string }): Promise<{ ok: true; removed: string; proposal: ProposalView | null } | { ok: false; code: RemoveLineRefusal; reason: string; cooling_until?: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now();
      const no = (code: RemoveLineRefusal, reason: string) => ({ ok: false as const, code, reason: `${reason}. Nothing changed.` });
      const p = db.prepare("SELECT kind, status, terms_sha256, expires_at FROM proposals WHERE proposal_id = ?").get(a.batch_id) as { kind: string; status: string; terms_sha256: string; expires_at: string } | undefined;
      if (!p) return no("not_found", `There is no batch ${a.batch_id}`);
      if (p.kind !== BATCH_KIND) return no("not_a_batch", `${a.batch_id} is one payment, not a batch`);
      if (p.status !== "PENDING_APPROVAL") return no("not_waiting", `${a.batch_id} no longer waits for a signature (${p.status}): a payment comes out of a batch only before it is signed`);
      if (pastExpiry(db, p, now)) return no("not_waiting", `The time to sign ${a.batch_id} has passed: pay the invoices again`);
      if (!batchLinesOf(db, a.batch_id).some((l) => l.proposal_id === a.line)) return no("not_in_batch", `${a.line} is not in ${a.batch_id}`);
      if (sentUnread(db, a.line) || payoutUnderWay(db, a.line)) return no("may_be_paid", `${a.line} may already be at the bank, and Purser has not read there how it ended`);
      const signs = batchRemovalSha256(p.terms_sha256, a.line), keyId = credentialIdOf(a.credential);
      if (!keyId || !passkeyById(db, keyId)) return no("bad_signature", "Sign with your approval passkey");
      const notYours = await this.notTheirKey(keyId, a.person, a.credential, signs, a.batch_id, now);
      if (notYours) return { ok: false, code: "not_your_key", reason: notYours };
      const cooling = this.coolingOf(keyId, now);
      if (cooling) {
        if (await this.signedBy(keyId, a.credential, signs)) audit(db, "system", "passkey.cooling_off_refused", a.batch_id, { credential: keyId.slice(0, 8), how: cooling.how, until: cooling.until }, now);
        return { ...no("cooling_off", `This approval key is in its cooling-off until ${cooling.until.slice(0, 16).replace("T", " ")} UTC`), cooling_until: cooling.until };
      }
      const item: InboxItem = { ticket: "engine", kind: "assertion", proposal_id: null, body: JSON.stringify({ proposal_id: a.batch_id, terms_sha256: p.terms_sha256, decision: "REMOVE_LINE", line: a.line, credential: a.credential }), received_at: now.toISOString() };
      const out = await processAssertion(db, item, now);
      if (out.status !== "removed") return no("bad_signature", plainRefusal(out.message).replace(/\.$/, ""));
      // The line's invoice is free again now, not at the next sync.
      await this.settle(null);
      return { ok: true, removed: a.line, proposal: out.nextBatch ? this.proposal(out.nextBatch) : null };
    });
  }

  /** Whether `credential` is a genuine signature of this active key over these terms (only then is a refusal audited: anyone may send a key's id). */
  private async signedBy(keyId: string, credential: unknown, terms: string | null): Promise<boolean> {
    const key = passkeyById(this.deps.db, keyId) ?? securityKeyById(this.deps.db, keyId);
    if (key?.status !== "ACTIVE" || !terms) return false;
    try { return (await verifyApprovalSignature(credential as AuthenticationResponseJSON, terms, key)).ok; } catch { return false; }
  }

  /**
   * 22 Dec 2026: why this key may not sign for the signed-in `person`, or null. A signature counts in the name of the
   * person whose key it is, so it must come from that person's own session: an owner does not approve on their old key
   * through another account. A key with nobody on record signs for nobody. A key that is not enrolled is refused further on.
   */
  private async notTheirKey(keyId: string, person: string, credential: unknown, terms: string | null, proposalId: string, now: Date): Promise<string | null> {
    const { db } = this.deps;
    if (!passkeyById(db, keyId) && !securityKeyById(db, keyId)) return null;
    const whose = accountOf(db, keyId);
    if (whose === person) return null;
    if (await this.signedBy(keyId, credential, terms)) audit(db, "system", "passkey.not_their_key_refused", proposalId, { credential: keyId.slice(0, 8), key_of: whose, signed_in: person }, now);
    return whose ? "This is not your approval key: it belongs to another person. Sign with your own, or sign in as yourself. Nothing was paid."
      : "Purser does not know whose approval key this is, so it signs for nobody. Add your approval key again in Settings. Nothing was paid.";
  }

  /** A cosignature's key as the pages know a person: their approval passkey, also where their security key signed last (a row from before 22 Dec 2026). */
  private passkeyBeside(p: { proposal_id: string; terms_sha256: string }, credentialId: string): string {
    const { db } = this.deps;
    return factorsByPerson(db, p.proposal_id, p.terms_sha256).find((x) => x.keys.some((k) => k.credential_id === credentialId))?.keys.find((k) => k.factor === "passkey")?.credential_id ?? credentialId;
  }

  /**
   * Why this key's person may not approve this proposal, by the Cloud's id for them (passkeyFinish's `person`), or null:
   * they proposed this policy change (its signed proposed_by_id; red team round 2, finding B), or another key of theirs
   * already co-signed it, whatever its kind (fuzz finding 1, v1.5.4: four eyes on a payment counted one person's two keys
   * under two names as two people). A name is free text, compared as src/lib/personName.ts reads it in decide(); an id is not.
   */
  private ownProposal(proposalId: string, keyId: string): string | null {
    const { db } = this.deps;
    const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
    if (!p) return null;
    db.exec(PASSKEY_PEOPLE);
    const me = accountOf(db, keyId);
    if (!me) return null;
    if (p.kind === "policy_change") {
      let t: { proposed_by_id?: unknown; proposed_by?: unknown } = {};
      try { t = JSON.parse(p.terms_json) as typeof t; } catch { /* unreadable terms: the executor refuses them */ }
      if (typeof t.proposed_by_id === "string" && t.proposed_by_id === me) return `You proposed ${proposalId}${typeof t.proposed_by === "string" ? ` (as ${t.proposed_by})` : ""}, so you cannot approve it (segregation of duties); another person approves it with their own passkey. Nothing was changed.`;
    }
    const cosigned = db.prepare("SELECT credential_id FROM cosignatures WHERE proposal_id = ?").all(proposalId) as { credential_id: string }[];
    if (cosigned.some((c) => c.credential_id !== keyId && accountOf(db, c.credential_id) === me)) return `You already approved ${proposalId} with another key; a second person must approve it with their own passkey. Nothing was ${p.kind === "policy_change" ? "changed" : "paid"}.`;
    return null;
  }

  /**
   * Try again: a payment that was approved but whose execution failed (the bank was away, say) is run once more, by
   * the executor's own path for that, the one a runner takes when it runs a FAILED proposal again: it starts again
   * from its last finished step, and a payout written before the failure is looked up at the bank by its request id
   * and adopted, never sent blind a second time (src/executors/invoicePayment.ts, src/policy/saga.ts). What is run: a
   * FAILED invoice payment; an APPROVED invoice payment or supplier payment the executor refused before it began
   * (blocked) or whose cancel window is over (due); a due batch. Never one still in its window, one held for its
   * confirmation, a line of a signed batch or an approval held for its Pay step (as a restart's resume holds them), and
   * of a supplier payment that is FAILED only one whose bank never answered, in its signed time (24 Dec); and a new
   * supplier whose create FAILED, in its signed time. Anything else (paid, never approved, refused, not
   * there) answers nothing_to_retry and nothing runs; again_at: when the object's alarm asks again (a channel still being
   * told, a pilot past its last day). Then, as after an approval, it is followed, booked, archived and fed.
   * 22 Dec 2026: also an APPROVED payment whose run never began at all (the bank could not be read, so not even a refusal
   * was recorded): exactly what a restart's resume runs by itself (resumeHold null), so it no longer waits for a restart.
   * Never one whose time passed, nor a FAILED one that sent nothing and whose invoice is free again: a new signature.
   * A FAILED one is still there to try again only while its payout may be at the bank or its conversion's answer is out:
   * the sync after it failed closes any other, and gives the invoice back to be filed and signed again (src/ap/pay.ts).
   * `not_begun`: it is still approved and nothing refused it, so asking again later is right (the object's alarm does).
   * `neverLeft` (the payment's page asks so): refused while a payout of it may be at the bank. Without it, a FAILED
   * invoice payment is looked up under its own request id first, and sent on that id only when the bank has none.
   */
  retry(proposalId: string, o: { neverLeft?: boolean } = {}): Promise<{ status: "retried" | "nothing_to_retry"; message: string; settled: Settled | null; again_at?: string; not_begun?: true }> {
    return this.act(async () => {
      const p = this.deps.db.prepare("SELECT status, kind FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string; kind: string } | undefined;
      if (!p) return { status: "nothing_to_retry", message: `no proposal ${proposalId}`, settled: null };
      // A pilot past its last day pays nothing more, whatever was signed before it (cloud/src/pilotWindow.ts).
      const over = await this.deps.over?.();
      const stands = () => whereItStands(this.deps.db, proposalId);
      if (over) return { status: "nothing_to_retry", message: PAYS.has(p.kind) && payoutUnderWay(this.deps.db, proposalId) ? `${over}. For ${proposalId}: ${stands()}` : over, settled: null, ...(p.status === "APPROVED" ? { again_at: this.askAgain(proposalId, OVER_RECHECK_MS) } : {}) };
      const open = PAYS.has(p.kind) ? payoutUnderWay(this.deps.db, proposalId) : null;
      if (o.neverLeft && open && p.status !== "EXECUTED") return { status: "nothing_to_retry", message: `${proposalId} is ${p.status}: ${stands()}; only exactly that payout is booked, and nothing was sent now`, settled: null };
      const late = p.status === "APPROVED" && PAYS.has(p.kind) && this.pastItsTime(proposalId, this.now());
      if (late || (p.status === "EXPIRED" && PAYS.has(p.kind) && !open)) {
        // Marked expired and its invoice set free now (settle), so the next step is there: a new proposal to sign.
        if (late) await this.settle(null);
        const never = open !== null || neverAnew(lastBlock(this.deps.db, proposalId));
        return { status: "nothing_to_retry", message: `the time to pay ${proposalId} has passed: ${never ? "do not pay the invoice again before a person looked at why it was refused" : "it needs a new signature (pay the invoice again)"}; ${stands()}`, settled: null };
      }
      if (p.status === "FAILED" && p.kind === "invoice_payment" && !open && !this.deps.db.prepare("SELECT 1 FROM ap_invoices WHERE proposal_id = ?").get(proposalId)) {
        return { status: "nothing_to_retry", message: `${proposalId} failed before anything was sent, and its invoice is free again: pay the invoice again, with a new signature; nothing was paid`, settled: null };
      }
      // Open item A: a windowed approval whose confirmation was never recorded (the engine died in between) is held here
      // too, as the resume holds it, so a retry after a restart never pays what no one was told was signed. The hold
      // below then refuses it until a person releases it.
      if (p.status === "APPROVED" && this.confirmationLost(proposalId)) await this.holdLostConfirmation(proposalId, this.now());
      if (p.status === "APPROVED") await this.holdSilent(proposalId);
      // 26 Nov: also an approval the executor refused before it began (src/policy/blocked.ts), such as one signed while the
      // CFO's emergency stop was on: once the cause is gone (the stop lifted), it runs with every check asked again.
      const blocked = p.status === "APPROVED" && isBlocked(this.deps.db, proposalId, this.now());
      // 30 Nov: and an approved payment whose cancel window is over (the Durable Object's alarm asks for it then). One
      // still in its window is not run: the answer says until when.
      const due = p.status === "APPROVED" && dueAfterWindow(this.deps.db, this.now()).includes(proposalId);
      const waiting = p.status === "APPROVED" ? cooldownRefusal(this.deps.db, proposalId, this.now()) : null;
      if (waiting) return { status: "nothing_to_retry", message: waiting, settled: null };
      const hold = p.status === "APPROVED" ? this.holdOf(proposalId) : null;
      if (hold) return { status: "nothing_to_retry", message: hold.state === "held" ? `${proposalId} is held: the confirmation of what was signed reached no alert target (${hold.reason ?? "not delivered"}), so it is not paid when its window ends; the CFO cancels it, or releases it signed in to Purser Cloud; nothing was paid` : `${proposalId} is held until the confirmation of what was signed is known to have reached an alert target; nothing was paid`, settled: null, ...(hold.state === "awaiting" ? { again_at: this.askAgain(proposalId, TELLING_RECHECK_MS) } : {}) };
      // 10 Dec (review of X-PLAN-062): an APPROVED one that is a line of a signed batch, or held for its Pay step, is never
      // run alone here, as a restart's resume never begins it (resumeHold): the batch runs its lines, the one pay route its own.
      const notBegun = p.status === "APPROVED" && PAYS.has(p.kind) && this.resumeHold(proposalId, this.now()) === null;
      if (p.status === "APPROVED" && (blocked || due)) {
        const batch = signedBatchOf(this.deps.db, proposalId);
        if (batch) return { status: "nothing_to_retry", message: `${proposalId} is a line of batch ${batch}: it runs with its batch; nothing was paid`, settled: null };
        if (this.heldForPay(proposalId)) return { status: "nothing_to_retry", message: `${proposalId} is held for its Pay step: the one pay route runs it; nothing was paid`, settled: null };
      }
      // 10 Dec (X-PLAN-062): a payment to a supplier added on its local route (supplier_payment) that the executor refused
      // before it began (held for its call-back, say) or whose window is over runs again too, once the cause is gone, with
      // every check asked again.
      const waited = p.status === "APPROVED" ? policyWaitOf(this.deps.db, proposalId) : null;
      if (waited && policyWaitRefusal(this.deps.db, proposalId, secureTimes(this.deps.db, this.now()).waiting)) return { status: "nothing_to_retry", message: `${proposalId} waits until ${waited.not_before}, or for a second person; the old rule holds`, settled: null, again_at: waited.not_before };
      const supplierRerun = p.kind === "supplier_payment" && p.status === "APPROVED" && (blocked || due);
      // 24 Dec: and one that FAILED with its bank's answer lost, while its signed time runs: the row is SUBMITTING and has no
      // transfer id. The executor looks it up by its request id first, adopts what is there, and only when nothing is there
      // sends it, under that same id. One the bank gave an id is the follow-up's; one refused as not this payout, a
      // person's; past its time, src/payouts/neverSent.ts closes it. And a new supplier whose create FAILED: the executor
      // looks the beneficiary up first, so there is never a second one.
      const inTime = p.status === "FAILED" && !this.pastItsTime(proposalId, this.now());
      const unanswered = inTime && p.kind === "supplier_payment" && open !== null && !signedBatchOf(this.deps.db, proposalId)
        && !adoptionRefused(this.deps.db, open) && !rowConflict(this.deps.db, open) && adoptableRow(this.deps.db, open)?.proposal_id === proposalId;
      const payeeRerun = inTime && p.kind === "payee_add" && !!this.deps.db.prepare("SELECT 1 FROM payee_adds WHERE proposal_id = ? AND status = 'PROPOSED'").get(proposalId);
      // 22 Dec: and a payment from the company's own bank, which waits out the cancel window like any payout and was then never
      // filed. APPROVED only, so nothing of it has begun; its file and payout row are written in one transaction.
      const fileRerun = p.kind === BANK_FILE_KIND && p.status === "APPROVED" && (blocked || due);
      const retriable = p.kind === "invoice_payment" || fileRerun || (due && p.kind === "payment_batch") || supplierRerun || unanswered || payeeRerun || notBegun || waited !== null;
      if ((p.status !== "FAILED" && !blocked && !due && !notBegun && !waited) || !retriable) return { status: "nothing_to_retry", message: `${proposalId} is ${p.status}: there is nothing to try again; ${stands()}${p.status === "NEEDS_REAPPROVAL" ? ". This request is closed: to pay, file it again and sign again" : ""}`, settled: null };
      const settled = await this.pay(proposalId);
      const now = (this.deps.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string }).status;
      // Still approved, and no check refused it (that is on record, for a person): what it needed first could not be read.
      const stillWaiting = now === "APPROVED" && !isBlocked(this.deps.db, proposalId, this.now());
      return { status: "retried", message: `${proposalId} was run again: ${now}`, settled, ...(stillWaiting ? { not_begun: true as const } : {}) };
    });
  }

  /**
   * Open item A (docs/security/approval-resilience.md): after Purser Cloud's engine died between storing an approval and
   * finishing its payment, the runner's restart path (src/policy/saga.ts resumeInterrupted) on the host's own rails,
   * inside the action queue, so it never runs beside an approve, a retry, a Pay or another resume:
   *   EXECUTING  finished by its executor after its last finished step; a payout written before the crash is looked up
   *              at the bank by its request id and adopted, never sent blind a second time (src/executors/invoicePayment.ts)
   *   APPROVED   begun by its executor with every check the execution guard makes (hash, signature, expiry, window,
   *              holds), unless resumeHold names why not: held for its Pay step (/try), a line of a signed batch, blocked
   *              for a person, held for its confirmation, or still in its cancel window (listed in waiting, with when)
   * A payment in a cancel window whose confirmation was never recorded (the engine died in between) is held, as one that
   * reached no alert target, and audited (payment.held_unconfirmed): a person releases or cancels it. Then, when anything
   * ran, the payments are followed, booked, archived and fed. `within` runs one proposal's executor in the context it
   * needs (Purser Cloud: at the bank it was planned at, as approve and retry run it: src/engine/awxActions.ts).
   */
  resume(within: <T>(proposalId: string, fn: () => Promise<T>) => Promise<T> = (_id, fn) => fn()): Promise<ResumeReport> {
    return this.act(async () => {
      const { db, rails } = this.deps;
      const now = this.now();
      for (const id of this.approvedIds()) if (this.resumeHold(id, now)?.lost) await this.holdLostConfirmation(id, now);
      for (const id of this.approvedIds()) await this.holdSilent(id);
      // Past a pilot's last day nothing approved is begun; one already under way is still looked up and finished.
      const over = await this.deps.over?.();
      const failed: string[] = [];
      const resumed = await resumeInterrupted(db, async (d, id) => {
        try {
          await within(id, () => execute(d, id, undefined, undefined, rails));
        } finally {
          try { this.deps.afterMoney?.(); } catch (e) { failed.push(`after the payment: ${message(e)}`); }
        }
      }, now, (id) => over ?? this.resumeHold(id, now)?.why ?? null,
      // Nothing of it went anywhere and no file is made now: not tried, so the log gets no line each hour. Too late, it is closed.
      (id) => !!over && begunWithoutFile(db, id, now)?.late === null);
      let settled: Settled | null = null;
      if (resumed.length) {
        const s = await this.settle(null);
        settled = { ...s, error: [...failed, ...(s.error ? [s.error] : [])].join("; ") || null };
      }
      return { resumed, ...this.unfinished(this.now()), settled };
    });
  }

  /**
   * Purser Cloud's reconciliation of its open payouts (items D and E in the Cloud; src/payouts/reconcileOpen.ts), inside
   * the action queue, so it never runs beside an approve, a retry, a Pay or a resume. `rail` holds only the two GETs:
   * nothing is sent. When it adopted a payout, has one under way, or asked for a paid one to be read again, the payments are followed (the
   * return is recorded), booked, archived and fed; an adopted proposal is finished by the resume, which sends nothing.
   * `drafts`, first: a batch that is never submitted any more has its draft at Airwallex deleted (src/executors/batchDrafts.ts),
   * the one thing here that is more than a read; `closed_batches` says which. Their lines are then no open payouts any more.
   */
  reconcile(rail: AdoptRail, include: PayoutFilter, drafts?: DraftRails): Promise<OpenReconciliation & { closed_batches: string[]; settled: Settled | null }> {
    return this.act(async () => {
      const closed_batches = drafts ? await finishDrafts(this.deps.db, drafts, this.now()) : [];
      const out = await reconcileOpenPayouts(this.deps.db, rail, this.now(), include);
      const moved = closed_batches.length > 0 || out.asked.length > 0 || out.following > 0 || out.closed.length > 0 || out.found_after_close.length > 0 || !!out.found_read?.length || out.adopted.some((a) => a.outcome === "adopted");
      return { ...out, closed_batches, settled: moved ? await this.settle(null) : null };
    });
  }

  /** The differences nobody closed yet, with the day each must be dealt with (P25-027, src/finance/exceptions.ts). Reads only. */
  reconExceptions(): ReconExceptionView[] {
    const now = this.now().toISOString();
    return openExceptions(this.deps.db).map((x) => ({ id: x.id, area: x.area, ref: x.ref, ledger: x.ledger, outside: x.outside, first_seen: x.first_seen, times_seen: x.times_seen,
      severity: severityOf(x), due_at: dueAt(x), late: dueAt(x) <= now, owner: x.owner, owner_user: x.owner_user ?? null, alone_from: aloneFrom(x), alone_ready: (aloneFrom(x) ?? "9") <= now, difference_sha256: differenceSha256(x) }));
  }

  /**
   * A signed-in person takes one, or another signs it off with a note. It writes who said what, and moves no money.
   * `alone`: the caller checked that nobody else can sign here and that this person's passkey signed this difference's hash.
   */
  reconException(a: { do: "take" | "sign_off"; id: string; user: string; person: string; note?: string; alone?: { sha256: string } }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      try {
        if (a.do === "take") assignException(this.deps.db, a.id, { owner: a.person, by: a.person, user: a.user }, this.now());
        else if (a.alone) resolveAlone(this.deps.db, a.id, { by: a.person, user: a.user, note: a.note ?? "", sha256: a.alone.sha256 }, this.now());
        else resolveException(this.deps.db, a.id, { by: a.person, note: a.note ?? "", user: a.user }, this.now());
        return { ok: true as const };
      } catch (e) {
        if (e instanceof ExceptionRefused) return { ok: false as const, reason: e.message };
        throw e;
      }
    });
  }

  /** Those whose day passed and of which nobody was told: the nightly run raises the alarm and then says which it told. */
  exceptionsOverdue(told: string[] = []): { id: string; severity: Severity }[] {
    return overdueExceptions(this.deps.db, this.now(), told).map((x) => ({ id: x.id, severity: severityOf(x) }));
  }

  /** How many payouts the reconciliation would read now, and batches whose draft it has to delete (read only): the Durable Object arms its hourly alarm only for some. */
  reconcilable(include: PayoutFilter): number {
    return openPayouts(this.deps.db, this.now(), include).length + draftsLeft(this.deps.db).length;
  }
  /** And the transfers found at the bank that no payout here is for: read each hour too, and no payment of this ledger under way. */
  toRead(include: PayoutFilter): number {
    return this.reconcilable(include) + foundOpen(this.deps.db, this.now(), include).length;
  }

  /**
   * What a restart's resume would find now, read only: stuck, the proposals it would run (EXECUTING, or APPROVED with
   * nothing holding it, or a windowed one whose confirmation was lost, which it holds); waiting, the approved payments
   * in their cancel window. The Durable Object asks when it starts, and arms its alarm only when something is stuck.
   */
  resumable(): { stuck: string[]; waiting: { proposal_id: string; not_before: string }[] } {
    return this.unfinished(this.now());
  }

  /** Sandbox: payments the bank has whose settle step did not finish and may run now (read only; src/executors/settleLeft.ts). */
  unsettled(): number {
    return this.deps.rails.sim ? unsettled(this.deps.db, this.now()) : 0;
  }

  /** That step, for each of them, then followed and booked. Creates nothing and begins no approved payment. */
  settleLeft(within: <T>(proposalId: string, fn: () => Promise<T>) => Promise<T> = (_id, fn) => fn()): Promise<Settled | null> {
    return this.act(async () => {
      const { db, rails } = this.deps;
      return rails.sim && await settleLeft(db, rails.rail, rails.sim, within, this.now()) ? this.settle(null) : null;
    });
  }

  private unfinished(now: Date): { stuck: string[]; waiting: { proposal_id: string; not_before: string }[] } {
    const { db } = this.deps;
    const executing = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'EXECUTING' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
    const stuck = [...executing];
    const waiting: { proposal_id: string; not_before: string }[] = [];
    for (const id of this.approvedIds()) {
      const hold = this.resumeHold(id, now);
      if (!hold || hold.lost) stuck.push(id);
      else if (hold.until) waiting.push({ proposal_id: id, not_before: hold.until });
    }
    return { stuck, waiting: waiting.sort((x, y) => x.not_before.localeCompare(y.not_before)) };
  }

  /** When a payment that may not run yet is asked for again: this much later, never before its cancel window ends. */
  private askAgain(proposalId: string, ms: number): string {
    return new Date(Math.max(this.now().getTime() + ms, Date.parse(cancelWindowOf(this.deps.db, proposalId)?.not_before ?? "") || 0)).toISOString();
  }

  private approvedIds(): string[] {
    return (this.deps.db.prepare("SELECT proposal_id FROM proposals WHERE status = 'APPROVED' ORDER BY proposal_id").all() as { proposal_id: string }[]).map((r) => r.proposal_id);
  }

  /**
   * Why a restart's resume does not begin this APPROVED proposal now, or null when it does. until: it waits in its
   * cancel window until then. lost: in a cancel window with no confirmation recorded; the resume holds it.
   */
  private resumeHold(proposalId: string, now: Date): { why: string; until?: string; lost?: true } | null {
    const { db } = this.deps;
    if (this.heldForPay(proposalId)) return { why: "held for its Pay step: the one pay route runs it" };
    if (this.confirmationLost(proposalId)) return { why: CONFIRMATION_LOST, lost: true };
    // 1 Jan 2027: one that was started by the CFO's rule and cut off before it began is not caught up by a restart: a person does.
    if (startedItself(db, proposalId)) return { why: "started by the CFO's rule and cut off before it began: a person pays it" };
    const batch = signedBatchOf(db, proposalId);
    if (batch) return { why: `a line of batch ${batch}: it runs with its batch` };
    if (isBlocked(db, proposalId, now)) return { why: "blocked: a person decides" };
    const hold = this.holdOf(proposalId);
    if (hold) return { why: `held for the confirmation of what was signed (${hold.state})` };
    const window = cancelWindowOf(db, proposalId);
    if (window && cooldownRefusal(db, proposalId, now)) return { why: "in its cancel window", until: window.not_before };
    const waits = policyWaitRefusal(db, proposalId, secureTimes(db, now).waiting);
    if (waits) return { why: waits, until: policyWaitOf(db, proposalId)!.not_before };
    return null;
  }

  /** An approval stored with hold for its Pay step (/try), or any approval of a company whose approvals all are. */
  private heldForPay(proposalId: string): boolean {
    const { db } = this.deps;
    db.exec(HELD_FOR_PAY_TABLE);
    return !!this.deps.approvalsHeldForPay || !!db.prepare("SELECT 1 FROM engine_held_for_pay WHERE proposal_id = ?").get(proposalId);
  }

  /**
   * An approved payment in a cancel window with no confirmation recorded. Every approval in a window gets its
   * confirmation recorded in the same action (approve, awaitConfirmation); none means the engine died in between, so no
   * one was told what was signed: held by the resume and by retry alike, never paid on the window's end (fail closed).
   * Not an approval held for its Pay step (/try's approve holds before the window and its confirmation are reached).
   */
  private confirmationLost(proposalId: string): boolean {
    const { db } = this.deps;
    // A line of a signed batch is told, held and released with its batch.
    if (this.heldForPay(proposalId) || !cancelWindowOf(db, proposalId) || signedBatchOf(db, proposalId)) return false;
    db.exec(CONFIRMATIONS_TABLE);
    return !db.prepare("SELECT 1 FROM engine_confirmations WHERE proposal_id = ?").get(proposalId);
  }

  /** A windowed approval whose confirmation was never recorded: held, as one that reached no alert target (fail closed). */
  private async holdLostConfirmation(proposalId: string, now: Date): Promise<void> {
    const { db } = this.deps;
    db.exec(CONFIRMATIONS_TABLE);
    const moved = db.prepare("INSERT INTO engine_confirmations (proposal_id, state, at, reason, by) VALUES (?, 'held', ?, ?, NULL) ON CONFLICT(proposal_id) DO NOTHING").run(proposalId, now.toISOString(), CONFIRMATION_LOST.slice(0, 200)).changes;
    if (!moved) return;
    audit(db, "system", "payment.held_unconfirmed", proposalId, { reason: CONFIRMATION_LOST.slice(0, 200) }, now);
    await this.tell();
  }

  /** An approved proposal through its executor on the host's rails, then followed, booked, archived and fed; inside the queue only. */
  private async pay(proposalId: string): Promise<Settled> {
    const { db, rails } = this.deps;
    const invoice = (db.prepare("SELECT id FROM ap_invoices WHERE proposal_id = ?").get(proposalId) as { id: string } | undefined)?.id ?? null;
    const failed: string[] = [];
    try { await execute(db, proposalId, undefined, undefined, rails); } catch (e) { failed.push(message(e)); }
    // The money has moved (or not): whatever fails from here on is reported, and the rest still runs.
    try { this.deps.afterMoney?.(); } catch (e) { failed.push(`after the payment: ${message(e)}`); }
    const settled = await this.settle({ proposalId, invoiceId: invoice });
    return { ...settled, error: [...failed, ...(settled.error ? [settled.error] : [])].join("; ") || null };
  }

  /** Follows the payments, books them, archives and feeds the read model. Safe to repeat: a second run adds nothing. */
  sync(): Promise<Settled> {
    return this.act(() => this.settle(null));
  }

  /** Work on the read model itself (cloud/src/engine/booksRepair.ts), in the engine's queue: no feed runs beside it. */
  onReadModel<T>(work: (db: DB, now: Date) => Promise<T>): Promise<T> {
    return this.act(() => work(this.deps.db, this.now()));
  }

  /** Each step runs whether the one before it failed or not (each is safe to repeat); what failed is named in error. */
  private async settle(of: { proposalId: string; invoiceId: string | null } | null): Promise<Settled> {
    const { db, rails, vault, feed, company } = this.deps;
    const errors: string[] = [];
    const step = async (what: string, fn: () => unknown): Promise<void> => {
      try { await fn(); } catch (e) { errors.push(`${what}: ${message(e)}`); }
    };
    const vaultAdded: string[] = [];
    let fed = false;
    await step("finishing what the bank ended", () => closeDone(db, this.now()));
    await step("following the payments", () => syncPayments(db, { now: () => this.now(), rail: rails.rail }));
    await step("finishing what the bank ended", () => closeDone(db, this.now()));
    await step("booking", () => syncLedger(db, this.now()));
    await step("the stopped files past their time", () => purgeQuarantine(db, NO_FOLDER, this.now()));
    if (vault) await step("the archive", async () => { vaultAdded.push(...(await syncVault(db, vault, { company: company.name, lang: company.lang, now: this.now(), bank: "stand-in" })).added.map((x) => x.path)); });
    if (feed) await this.ownAgain();
    if (feed) await step("the read model", async () => { await feed(db, this.now()); fed = true; this.ownUntold = false; });
    const one = (sql: string, ...args: unknown[]) => (db.prepare(sql).get(...args) as { v: string | number | null } | undefined)?.v ?? null;
    return {
      invoice_status: of?.invoiceId ? (one("SELECT status AS v FROM ap_invoices WHERE id = ?", of.invoiceId) as string | null) : null,
      transfer_status: of ? (one("SELECT t.status AS v FROM proposals p JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ?", of.proposalId) as string | null) : null,
      ...(of && one("SELECT 1 AS v FROM proposals p JOIN transfers t ON t.request_id = json_extract(p.terms_json, '$.transfer_request_id') WHERE p.proposal_id = ? AND t.status = 'CANCELLED' AND t.failure_type = 'held_by_purser' AND t.transfer_id IS NULL", of.proposalId) ? { never_asked: true as const } : {}),
      ledger_entries: Number(one("SELECT COUNT(*) AS v FROM ledger_entries") ?? 0),
      vault_added: vaultAdded,
      fed,
      error: errors.length ? errors.join("; ") : null,
    };
  }

  /** The seq of the newest event, 0 when there is none: where a page starts to follow without reading what came before. */
  newestEvent(): number {
    return (this.deps.db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log").get() as { n: number }).n;
  }

  /** The engine's events after a seq, oldest first, at most 200 a page; next is the seq to ask after. */
  events(after: number, limit = 100): { items: EngineEvent[]; next: number } {
    const from = Number.isFinite(after) && after > 0 ? Math.trunc(after) : 0;
    const n = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.trunc(limit))) : 100;
    const rows = this.deps.db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log WHERE seq > ? ORDER BY seq LIMIT ?").all(from, n) as EventRow[];
    const items = rows.map(publicEvent);
    return { items, next: items.length ? items[items.length - 1]!.seq : from };
  }

  /** Every file the archive's indexes list. */
  async vaultFiles(): Promise<VaultFile[]> {
    const { vault, company } = this.deps;
    if (!vault) return [];
    const out: VaultFile[] = [];
    for (const year of this.vaultYears()) {
      const text = await vault.readIndex(yearIndexPath(company.name, year));
      if (!text) continue;
      for (const f of (JSON.parse(text) as YearIndex).files) out.push({ path: f.path, kind: f.kind, bytes: f.bytes, sha256: f.sha256, added_at: f.added_at });
    }
    return out;
  }

  /** The years the archive may hold an index for: those of the invoices, the payments, the closed periods and the days it was filed on. */
  private vaultYears(): number[] {
    const { db } = this.deps;
    const years = new Set<number>();
    const add = (day: string | number) => { const y = Number(String(day).slice(0, 4)); if (Number.isInteger(y) && y > 0) years.add(y); };
    for (const d of invoiceDocs(db)) add(d.date);
    for (const r of receipts(db)) add(r.paid_at);
    const closed = closedPeriods(db);
    for (const p of [...closed.months, ...closed.quarters, ...closed.years]) add(p);
    for (const r of db.prepare("SELECT DISTINCT substr(ts, 1, 4) AS y FROM audit_log WHERE event = 'vault.filed'").all() as { y: string }[]) add(r.y);
    return [...years].sort((a, b) => a - b);
  }

  /** A file's bytes, only for a path the archive's index lists; anything else is null. */
  async vaultFile(path: string): Promise<Uint8Array | null> {
    const { vault } = this.deps;
    if (!vault?.read) return null;
    if (!(await this.vaultFiles()).some((f) => f.path === path)) return null;
    return (await vault.read(path)) ?? null;
  }

  // ---- The hands-on demo (purser-try): samples, suppliers on file, "write your own", the document cap ----

  /** One document cap per company, whatever route brings the document: a file already held passes (the inbox calls it a duplicate). */
  private roomFor(docSha256: string): void {
    const max = this.deps.maxDocuments;
    if (max === undefined) return;
    const { db } = this.deps;
    if (db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(docSha256)) return;
    // The seeded paid original (seedPaid) is the company's history, not the visitor's: it does not count.
    const seeded = this.deps.seedPaid ? (this.deps.samples ?? []).find((x) => x.key === PAID_SAMPLE) : undefined;
    const n = (db.prepare("SELECT COUNT(*) AS n FROM ap_documents WHERE sha256 <> ?").get(seeded ? this.paidOriginal()?.doc_sha256 ?? sha256(Buffer.from(seeded.base64, "base64")) : "") as { n: number }).n;
    if (n >= max) throw new Error(`this test company holds ${n} documents, its limit of ${max}; nothing was filed`);
  }

  /** A capped company takes PDF files only: an e-mail may carry twenty documents, and a photo is filed as another file. */
  private pdfOnly(bytes: Uint8Array, filename: string): void {
    if (this.deps.maxDocuments !== undefined && !(bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46)) {
      throw new Error(`${filename.slice(0, 100)}: a test company takes PDF files only; nothing was filed`);
    }
  }

  /** The sample invoices, in the tray's order: what the visitor does, never what the engine will answer. */
  samples(): { key: string; title: string; filename: string; expect?: Sample["expect"]; row?: Sample["row"] }[] {
    // 14 Nov (inbox table): each sample's row (what its document says) and the engine's measured outcome for it.
    return (this.deps.samples ?? []).map((s) => {
      const days = s.row ? this.sampleDays(s.key) : 0, later = days ? sampleLater(s.key, days) : null;
      return { key: s.key, title: s.title, filename: s.filename, ...(s.expect ? { expect: s.expect } : {}), ...(s.row ? { row: later ? rowOf(later) : s.row } : {}) };
    });
  }

  /**
   * A sample through the inbox, as an upload of its PDF; null for a key that is not a sample. The clean sample a second
   * time in the same company (14 Nov, owner: "running the demo a second time must always work") is a new invoice from
   * the same supplier: a fresh number, today's date and its own amount (freshClean), so the standard run is never held
   * by the visitor's own earlier run. Every other sample stays the very same file, on purpose: they show the holds.
   */
  uploadSample(key: string): Promise<UploadResult | null> {
    return this.act(async () => {
      const s = (this.deps.samples ?? []).find((x) => x.key === key);
      if (!s) return null;
      const bytes = await this.sampleBytes(s);
      if (key === CASH_SAMPLE) { this.roomFor(sha256(bytes)); this.commitForCashSample(); }
      // Dated later, its file is another one each day: then its number says that it was filed.
      if (key === CLEAN_SAMPLE && (this.deps.db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(sha256(bytes))
        || (this.sampleDays(key) > 0 && this.deps.db.prepare("SELECT 1 FROM ap_invoices WHERE invoice_no = ?").get(CLEAN.invoiceNo)))) {
        const fields = this.freshClean();
        const pdf = await invoicePdf({ fields, supplierKey: supplierKey(fields.supplier.name), billTo: BILL_TO_SAMPLE });
        return this.ingest({ bytes: pdf, filename: `bergtex-${fields.invoiceNo}.pdf`, mime: "application/pdf" });
      }
      return this.ingest({ bytes, filename: s.filename, mime: "application/pdf" });
    });
  }

  /**
   * The clean sample's next run: the n-th re-run is BTX-2026-<30+n> (the first number not yet filed), dated today, due in
   * 14 days, EUR 12.50 times n more than the clean sample, so it is neither the same invoice nor the same total as any
   * earlier run (the duplicate checks stay as they are). Test data, the clean sample's supplier and IBAN on file.
   */
  private freshClean(): InvoiceFields {
    const taken = new Set((this.deps.db.prepare("SELECT invoice_no FROM ap_invoices").all() as { invoice_no: string }[]).map((r) => r.invoice_no));
    let n = 1;
    while (taken.has(`BTX-2026-${30 + n}`) && n < 500) n++;
    const day = (plus: number) => new Date(this.now().getTime() + plus * 86_400_000).toISOString().slice(0, 10);
    return { ...CLEAN, invoiceNo: `BTX-2026-${30 + n}`, amountCents: CLEAN.amountCents + 1_250 * n, issueDate: day(0), dueDate: day(14) };
  }

  /**
   * The hands-on demo's sandbox override of a hold (14 Nov, owner): a possible duplicate by the same total (twin_of) is
   * cleared with the inbox's own person's path (clearPossibleDuplicate: kept per pair, in the audit log as
   * ap.duplicate_cleared by a person), then checked again; every other check still applies, and nothing is paid before the
   * passkey signs the exact terms. In production a second person would review it. A match on the invoice number, an exact
   * duplicate, changed bank details or a new supplier are never cleared this way: those can only be rejected. `twins`: the
   * invoices the page showed beside this one; a pair it did not show is never cleared (22 Dec 2026).
   */
  clearHold(id: string, twins: readonly string[]): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }> {
    return this.act(async () => {
      try {
        const next = await this.withClaude(`engine.clear:${id}`, (reader, _agents, notes) => clearPossibleDuplicate(this.deps.db, { now: () => this.now(), reader, ...(notes ? { notes } : {}) }, id,
          { by: "You (visitor)", note: "cleared on the hands-on demo (sandbox): a new invoice, not the same one", actor: "human", twins }));
        if (next.status === "ready") this.startEarlyPayer(next.id);
        return { ok: true as const, invoice: this.view(next) };
      } catch (e) {
        return { ok: false as const, reason: message(e) };
      }
    });
  }

  /**
   * A person corrects what was read, or types what could not be read (22 Dec 2026, src/ap/correct.ts): stored beside what
   * was read, every check run again on the new values, and the invoice held for a person. `person` and `user`: the name and
   * id of the cloud user behind the session, set by the route, never by the body. The sandbox's rule on real accounts is asked again, and an answer
   * the Payer gave on the old values is dropped.
   */
  correctInvoice(a: { person: string; user?: string; invoice_id: string; fields: CorrectionFields; note?: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }> {
    return this.act(async () => {
      try {
        if (!a.person.trim()) throw new Error("say which person corrects it");
        this.early.delete(a.invoice_id);
        const next = await correctReading(this.deps.db, { now: () => this.now(), reader: parserOnly }, a.invoice_id, { by: a.person, actor: "human", fields: a.fields, ...(a.user ? { user: a.user } : {}), ...(a.note ? { note: a.note } : {}) });
        this.blockRealIban(next);
        await this.ownAgain();
        this.early.delete(a.invoice_id);
        await this.askSupplierBank();
        return { ok: true as const, invoice: this.invoice(next.id)! };
      } catch (e) {
        return { ok: false as const, reason: message(e) };
      }
    });
  }

  /** The company's purchase orders with what arrived and what was invoiced against each (P13-011, src/ap/purchaseOrders.ts). */
  purchaseOrders(): OrdersView {
    return purchaseOrders(this.deps.db);
  }

  /**
   * What a signed-in person records about a purchase order: the order, what arrived, that it is closed, or a list from the
   * company's own system. It pays, approves and files nothing. The supplier's bills that are not on their way to payment
   * are checked again right after: one that asks more than was received waits for a person, and one that waited for its
   * goods is free again when nothing else holds it. It is then paid as any other: signed above the company's limit.
   */
  recordOrder(a: OrderRecord): Promise<{ ok: true; checked_again: { id: string; status: string }[]; added?: number; received?: number } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now(), by = a.person.trim().slice(0, 80);
      if (!by) return { ok: false as const, reason: "only a signed-in person records a purchase order" };
      let counts: { added?: number; received?: number } = {}, vendors: string[], of = "";
      try {
        const known = new Set((db.prepare("SELECT po_no FROM purchase_orders").all() as { po_no: string }[]).map((r) => r.po_no));
        if (known.size + (a.do === "add" ? 1 : a.do === "import" ? PO_IMPORT_MAX_ROWS : 0) > PO_MAX && (a.do === "add" || a.do === "import")) throw new PoRefused(`Purser keeps at most ${PO_MAX} purchase orders for a company`);
        if (a.do === "add") addPurchaseOrder(db, { po_no: a.po_no, vendor: a.vendor, currency: a.currency, amount: a.amount, by }, now);
        else if (a.do === "receive") recordReceipt(db, { po_no: a.po_no, amount: a.amount, ...(a.seen === undefined ? {} : { seen: a.seen }), by }, now);
        else if (a.do === "close") closePurchaseOrder(db, { po_no: a.po_no, by }, now);
        else if (a.do === "link") linkByPerson(db, { invoice_id: a.invoice_id, po_no: a.po_no, by }, await checkedWords(db, a.invoice_id), now);
        else if (a.do === "unlink") of = unlinkByPerson(db, { invoice_id: a.invoice_id, by }, now);
        else counts = importPurchaseOrdersCsv(db, a.csv, { by, source: "portal" }, now);
        vendors = a.do === "import" ? (db.prepare("SELECT po_no, vendor FROM purchase_orders").all() as { po_no: string; vendor: string }[]).filter((r) => !known.has(r.po_no)).map((r) => r.vendor)
          : [orderVendor(db, a.do === "unlink" ? of : a.po_no) ?? ""];
      } catch (e) {
        if (e instanceof PoRefused) return { ok: false as const, reason: e.message };
        throw e;
      }
      const theirs = ordersMayBeOf(vendors.filter(Boolean)), before = new Map<string, string>();
      for (const i of apInvoices(db)) if (["needs_vendor", "needs_review", "blocked", "ready"].includes(i.status) && theirs(i.vendor)) before.set(i.id, i.status);
      const after = before.size ? await recheckUnsent(db, { now: () => this.now(), reader: parserOnly, agents: false }, [...before.keys()]) : [];
      return { ok: true as const, checked_again: after.filter((i) => before.get(i.id) !== i.status).map((i) => ({ id: i.id, status: i.status })), ...counts };
    }).then(async (r) => { if (this.deps.casework) await this.workedOutSoon(); return r; });
  }

  /**
   * A person asks for a document Purser could not read to be read again (22 Dec 2026), where a model may read it: through
   * the inbox as a new document, under its own number, with every check. `read`: whether anything was read this time.
   */
  readInvoiceAgain(a: { person: string; user?: string; invoice_id: string; own_closed?: boolean }): Promise<{ ok: true; read: boolean; invoice: InvoiceView } | { ok: false; reason: string; own_closed?: true }> {
    return this.act(async () => {
      try {
        const { db } = this.deps, inv = apInvoice(db, a.invoice_id);
        if (!a.person.trim()) throw new Error("say which person asks for it");
        if (!inv) throw new Error(`no invoice ${a.invoice_id}`);
        if (wasCorrected(db, inv.id)) throw new Error(`${inv.id} was typed by a person: it is not read over that`);
        if (!unreadYet(db, inv)) throw new Error(`${inv.id} was read: what was read is corrected, not read again`);
        if (!this.modelReads()) throw new Error("there is no model here to read it: type it yourself, or upload the PDF your supplier sent");
        const filed = this.filedDoc(inv.doc_sha256);
        if (!filed) throw new Error(`${inv.id}: its document is missing`);
        // The company's own papers are not taken in yet (cloud/src/pilotAgreement.ts): its document goes to no model again.
        if (a.own_closed && !filed.practice) return { ok: false as const, reason: `${inv.id} is not read again: the company's own invoices are not open yet`, own_closed: true as const };
        audit(db, "human", "ap.read_again_asked", inv.id, { by: a.person.trim().slice(0, 100), ...(a.user ? { user: a.user } : {}), doc_sha256: inv.doc_sha256 }, this.now());
        await this.ingest(filed.doc, { readAgain: { tries: 0, timedOut: 0, person: true }, task: filed.task });
        return { ok: true as const, read: apInvoice(db, inv.id)?.doc_kind !== "unread", invoice: this.invoice(inv.id)! };
      } catch (e) {
        return { ok: false as const, reason: message(e) };
      }
    });
  }

  /** The files the malware scan refused (25 Dec 2026, src/ap/fileQuarantine.ts), newest first, those past their time purged first. */
  stoppedFiles(): StoppedFile[] {
    const { db } = this.deps, now = this.now();
    // Not while one is on its way in: its bytes are a document's from the moment it is filed, and not before.
    if (!this.lettingIn) purgeQuarantine(db, NO_FOLDER, now);
    // Every one still held, and of what is over the newest.
    return quarantinedFiles(db).filter((q, i) => i < 200 || (q.status === "HELD" && !q.purged_at)).map((q) => ({
      id: q.id, filename: q.filename, from: q.sender ?? q.source, reason: refusalOf(q.finding), bytes: q.bytes, received_at: q.received_at,
      status: q.status === "HELD" && q.purged_at ? "EXPIRED" as const : q.status, deleted_on: q.purge_after, may_let_in: mayRelease(q),
      decided_by: q.decided_by, decided_at: q.decided_at, note: q.note, invoice_id: q.invoice_id,
    }));
  }

  /** A signed-in person deletes a refused file now. `person`: set by the route from the session. */
  deleteStoppedFile(a: { person: string; id: string; note?: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      try { decideQuarantined(this.deps.db, NO_FOLDER, a.id, { decision: "delete", by: a.person.slice(0, 80), note: a.note ?? "deleted from the page" }, this.now()); return { ok: true as const }; } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }
  private lettingIn = false;

  /**
   * A signed-in person lets a file in that could not be checked in full. It goes through the inbox as any upload (read,
   * checked, capped) and its invoice is always held (finding released_file); nothing here pays, approves or ends a hold.
   */
  letFileIn(a: { person: string; id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView | null; new: boolean } | { ok: false; reason: string }> {
    return this.act(async () => {
      this.lettingIn = true;
      try {
        const { db } = this.deps, r = toRelease(db, NO_FOLDER, a.id, { by: a.person.slice(0, 80), note: a.note, actor: "human" }, this.now());
        const out = await this.ingest({ bytes: r.bytes, filename: r.file.filename, source: r.file.source as IncomingDocument["source"], ...(r.carry.mime ? { mime: r.carry.mime } : {}) }, { letIn: { by: r.by, note: r.note }, carry: r.carry, resumeUnread: true });
        released(db, a.id, { by: r.by, note: r.note, invoiceId: out.invoice?.id ?? null }, this.now());
        return { ok: true as const, invoice: out.invoice, new: out.kind !== "duplicate_document" };
      } catch (e) {
        if (e instanceof DocUnopenable) throw e;
        return { ok: false as const, reason: message(e) };
      } finally { this.lettingIn = false; }
    });
  }

  /**
   * A negotiation's agreed invoice, filed (15 Nov, jury run). It records what was negotiated (ap.negotiated, on the
   * agreed invoice: the original amount, the agreed amount, the discount, the agreement's SHA-256 and the turns), which
   * the proof file carries beside the signed terms. With an original (the negotiation inside /try), the agreed invoice
   * REPLACES it: the original's unsigned payment proposal is SUPERSEDED (it can never be signed), the original leaves the
   * books with its reason ("superseded by the negotiated terms") and the ledger is synced at once, so its accrual is
   * reversed: one payable and one expense remain, the agreed ones. Only a replacement from the same supplier, numbered as
   * the original plus the agreement's reference, for less, ready to pay; never an original that is paid, signed or gone.
   */
  negotiated(replacementId: string, n: NegotiatedFacts): Promise<{ ok: true; invoice: InvoiceView; superseded: InvoiceView | null } | { ok: false; reason: string }> {
    return this.act(async () => this.recordNegotiated(replacementId, n));
  }

  /** Why `o` cannot be replaced by a negotiation's agreed invoice, or null when it can (open, its payment not signed). */
  private notReplaceable(o: ApInvoiceRow, n: NegotiatedFacts): string | null {
    const c = (x: string) => Math.round(Number(x) * 100);
    if (!["ready", "waiting_cfo"].includes(o.status)) return `${o.id} is ${o.status.replace(/_/g, " ")}; only an open invoice can be replaced`;
    if (c(o.total) !== c(n.original_amount)) return `${o.id} is not the invoice of this negotiation`;
    const p = o.proposal_id ? this.deps.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(o.proposal_id) as { status: string } | undefined : undefined;
    if (p && p.status !== "PENDING_APPROVAL" && p.status !== "SUPERSEDED") return `${o.id}'s payment is ${p.status.toLowerCase().replace(/_/g, " ")}; it cannot be replaced`;
    return null;
  }

  private recordNegotiated(replacementId: string, n: NegotiatedFacts): { ok: true; invoice: InvoiceView; superseded: InvoiceView | null } | { ok: false; reason: string } {
    const { db } = this.deps;
    const now = this.now();
    const r = apInvoice(db, replacementId);
    const o = n.original_id ? apInvoice(db, n.original_id) : null;
    const c = (x: string) => Math.round(Number(x) * 100);
    if (!r || (n.original_id && !o)) return { ok: false as const, reason: "no such invoice" };
    if (!/^[0-9a-f]{64}$/.test(n.agreement_sha256) || r.status !== "ready" || !r.invoice_no.endsWith(`-${n.agreement_sha256.slice(0, 8)}`) || !(c(r.total) < c(n.original_amount)))
      return { ok: false as const, reason: `${r.id} is not an agreed invoice of this negotiation` };
    if (n.agreement !== undefined && sha256Hex(n.agreement) !== n.agreement_sha256) return { ok: false as const, reason: "the agreement kept is not the one whose SHA-256 is named" };
    if (o) {
      if (o.id === r.id) return { ok: false as const, reason: "an invoice cannot replace itself" };
      const why = this.notReplaceable(o, n);
      if (why) return { ok: false as const, reason: why };
      if (r.vendor !== o.vendor || r.currency !== o.currency || !r.invoice_no.startsWith(`${o.invoice_no}-`))
        return { ok: false as const, reason: `${r.id} is not the agreed replacement of ${o.id}` };
    }
    // 27 Nov (red team, runner finding 2): one bill is paid once, as issued or as agreed. Another invoice from this supplier
    // that is this bill (its number as issued, or another negotiation's agreed "<original>-<sha8>"), not rejected or
    // blocked, means this agreed invoice is not recorded (agreed() then withdraws it): on the seeded scene, with no
    // original named, a second negotiation of one bill filed a second payable invoice for it.
    const bill = invoiceKey(o?.invoice_no ?? n.original_invoice_no);
    const twin = (db.prepare(`SELECT id, invoice_no, status FROM ap_invoices WHERE id NOT IN (?, ?) AND (status NOT IN ('rejected', 'blocked') OR ${paidElsewhereSql(db)}) AND vendor = ?`).all(r.id, o?.id ?? "", r.vendor) as { id: string; invoice_no: string; status: string }[])
      .find((x) => { const k = invoiceKey(x.invoice_no); return k === bill || (k.startsWith(`${bill}-`) && /^[0-9A-F]{8}$/.test(k.slice(bill.length + 1))); });
    if (twin) return { ok: false as const, reason: `${twin.id} (${twin.invoice_no}, ${twin.status.replace(/_/g, " ")}) is already this bill; one bill is paid once` };
    const off = c(n.original_amount) - c(r.total);
    const facts = {
      original_invoice_id: o?.id ?? null, original_invoice_no: o?.invoice_no ?? n.original_invoice_no, original_amount: n.original_amount,
      agreed_amount: r.total, discount: `${Math.floor(off / 100)}.${String(off % 100).padStart(2, "0")}`, currency: r.currency,
      agreement_sha256: n.agreement_sha256, turns: n.turns, superseded: !!o,
      ...(n.agreement !== undefined ? { agreement: n.agreement } : {}), ...(n.offers ? { offers: n.offers } : {}), ...(n.keys ? { keys: n.keys } : {}),
    };
    db.transaction(() => {
      if (o) {
        if (o.proposal_id) db.prepare("UPDATE proposals SET status = 'SUPERSEDED' WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'").run(o.proposal_id);
        setStatus(db, o.id, "rejected", "human", { reason: `superseded by the negotiated terms: ${r.id} (${r.invoice_no}, ${r.currency} ${r.total}), agreement SHA-256 ${n.agreement_sha256}` }, now);
        audit(db, "human", "ap.superseded", o.id, { by: r.id, invoice_no: r.invoice_no, total: r.total, agreement_sha256: n.agreement_sha256, ...(o.proposal_id ? { proposal_id: o.proposal_id } : {}) }, now);
      }
      audit(db, "human", "ap.negotiated", r.id, facts, now);
    }).immediate();
    if (o) syncLedger(db, now);
    return { ok: true as const, invoice: this.view(apInvoice(db, r.id)!), superseded: o ? this.view(apInvoice(db, o.id)!) : null };
  }

  /**
   * A negotiation's agreed terms filed in one engine action (/v1/try/negotiate/agreed): the original is asked first (open,
   * its payment not signed), then the agreed invoice is composed and filed as ready, then recorded as replacing the
   * original. Nothing else runs in between. When the agreed invoice is not filed as ready, or cannot be recorded, it is
   * withdrawn (rejected, its payment superseded, its booking reversed): one bill never leaves two payable invoices.
   */
  agreed(input: ComposeInput, n: NegotiatedFacts): Promise<
    { ok: true; invoice: InvoiceView; superseded: InvoiceView | null }
    | { ok: false; code: "not_recorded" | "not_ready"; reason: string; invoice?: InvoiceView }
    | ComposeRefusal> {
    return this.act(async () => {
      const { db } = this.deps;
      this.settleAgreed();
      const o = n.original_id ? apInvoice(db, n.original_id) : null;
      if (n.original_id && !o) return { ok: false as const, code: "not_recorded" as const, reason: "no such invoice" };
      const before = o ? this.notReplaceable(o, n) : null;
      if (before) return { ok: false as const, code: "not_recorded" as const, reason: before };
      const fields = checkCompose(input, this.suppliers(), this.now());
      if ("refused" in fields) return fields;
      const bytes = await invoicePdf({ fields, supplierKey: input.supplier_key, billTo: `${this.deps.company.name} · Purser demo` });
      const x: AgreedStart<NegotiatedFacts> = { doc_sha256: sha256(bytes), vendor: fields.supplier.name, invoice_no: fields.invoiceNo, total: (fields.amountCents / 100).toFixed(2), iban_sha256: accountMark(db, ibanSha(fields.iban)), facts: n };
      const there = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(x.doc_sha256) as { id: string } | undefined;
      if (there && recordedAsAgreed(db, there.id)) return { ok: false as const, code: "not_recorded" as const, reason: `${there.id} is already on record for these terms` };
      // On the audit log before anything is filed: whatever stops the filing, what it left is settled here or by the
      // engine's next payment action, and until then neither invoice is paid.
      startAgreed(db, x, this.now());
      let failed: unknown = null;
      try { await this.ingest({ bytes, filename: `${fields.invoiceNo.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`, mime: "application/pdf" }); } catch (e) { failed = e; }
      const done = this.settleAgreed().get(x.doc_sha256)!;
      if (failed && !done.ok) throw failed;
      return done;
    });
  }

  /** An agreed invoice taken back: rejected (its open payment superseded, its booking reversed), with why. */
  private withdraw(id: string, why: string): InvoiceView | undefined {
    const { db } = this.deps;
    const now = this.now();
    const inv = apInvoice(db, id);
    if (!inv) return undefined;
    // One that is paid, or whose payment is signed or under way, is never taken back: the money has gone, or may yet.
    const p = inv.proposal_id ? db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { status: string } | undefined : undefined;
    if (inv.status === "paid" || (p && p.status !== "PENDING_APPROVAL" && p.status !== "SUPERSEDED")) return this.view(inv);
    if (inv.status !== "rejected") {
      db.transaction(() => {
        if (inv.proposal_id) db.prepare("UPDATE proposals SET status = 'SUPERSEDED' WHERE proposal_id = ? AND status = 'PENDING_APPROVAL'").run(inv.proposal_id);
        setStatus(db, id, "rejected", "human", { reason: `the negotiated terms were withdrawn: ${why}` }, now);
        audit(db, "human", "ap.withdrawn", id, { why, ...(inv.proposal_id ? { proposal_id: inv.proposal_id } : {}) }, now);
      }).immediate();
      syncLedger(db, now);
    }
    return this.view(apInvoice(db, id)!);
  }

  /**
   * Every negotiated agreement that is open, settled: its invoice takes the original's place, or is withdrawn and the
   * original stands. Only inside an action (act), so none is under way. One whose invoice is paid or signed already stays
   * open, neither of the two payable: a person looks. What became of each, by its document.
   */
  private settleAgreed() {
    const { db } = this.deps, out = new Map<string, { ok: true; invoice: InvoiceView; superseded: InvoiceView | null } | { ok: false; code: "not_recorded" | "not_ready"; reason: string; invoice?: InvoiceView }>();
    for (const x of openAgreed<NegotiatedFacts>(db)) {
      const row = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(x.doc_sha256) as { id: string } | undefined, a = row ? apInvoice(db, row.id) : null;
      let ready: boolean;
      try { ready = a !== null && a.status === "ready" && a.vendor === x.vendor && a.invoice_no === x.invoice_no && a.total === x.total && sameAccount(db, x.iban_sha256, ibanSha(a.reading.iban)); } catch (e) {
        if (!(e instanceof DocUnopenable)) throw e;
        // What was read of it does not open now: it stays open, neither of the two is paid, and the company's other bills go on.
        out.set(x.doc_sha256, { ok: false, code: "not_ready", reason: `the agreed invoice cannot be checked now: ${e.message}` });
        continue;
      }
      const done = ready ? this.recordNegotiated(a!.id, x.facts) : null;
      if (done?.ok) { out.set(x.doc_sha256, done); continue; }
      const why = done ? `it could not replace the original: ${done.reason}` : "it was not filed as ready to pay", left = a ? this.withdraw(a.id, why) : undefined;
      if (!left || left.status === "rejected") endAgreed(db, x, why, this.now());
      out.set(x.doc_sha256, done ? { ok: false, code: "not_recorded", reason: done.reason } : { ok: false, code: "not_ready", reason: "the agreed invoice was not filed as ready to pay", ...(left ? { invoice: left } : {}) });
    }
    return out;
  }

  /** The hands-on demo's Reject of a held invoice: the inbox's own rejection, with its reason kept; nothing is paid. */
  rejectHold(id: string, credential?: unknown): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string; code?: "passkey_needed"; challenge?: string }> {
    return this.act(async () => {
      const db = this.deps.db;
      const now = this.now();
      const why = "rejected by the visitor on the hands-on demo (sandbox)";
      try {
        // The fifth review's item 4: rejecting an invoice that another supplier's invoice names as a possible copy ends
        // that one's hold. The visitor confirms with the demo company's own passkey (Face ID) over a one-time challenge
        // for this rejection; a visitor has no terminal, so no terminal code is ever asked for here.
        const named = freedBy(db, id);
        if (!named.length) return { ok: true as const, invoice: this.view(await rejectApInvoice(db, id, why, {}, now)) };
        db.exec("CREATE TABLE IF NOT EXISTS demo_reject_challenges (invoice_id TEXT PRIMARY KEY, challenge TEXT NOT NULL, issued_at TEXT NOT NULL, frees TEXT NOT NULL DEFAULT '')");
        const row = db.prepare("SELECT challenge, issued_at, frees FROM demo_reject_challenges WHERE invoice_id = ?").get(id) as { challenge: string; issued_at: string; frees: string } | undefined;
        if (!credential) {
          const challenge = createHash("sha256").update("purser/demo-reject/v1", "utf8").update(id, "utf8").update(randomBytes(32)).digest("base64url");
          db.prepare("INSERT INTO demo_reject_challenges (invoice_id, challenge, issued_at, frees) VALUES (?, ?, ?, ?) ON CONFLICT(invoice_id) DO UPDATE SET challenge = excluded.challenge, issued_at = excluded.issued_at, frees = excluded.frees").run(id, challenge, now.toISOString(), named.join(","));
          return { ok: false as const, code: "passkey_needed" as const, challenge, reason: rejectionWords(id, named).en };
        }
        const refuse = (reason: string) => ({ ok: false as const, reason });
        if (!row || now.getTime() - Date.parse(row.issued_at) > 5 * 60_000) return refuse("the passkey confirmation expired or was not asked for: press Reject again and confirm with your passkey");
        // The invoices it sets free are the ones the visitor confirmed for (sixth review, item 2).
        if (row.frees !== named.join(",")) { db.prepare("DELETE FROM demo_reject_challenges WHERE invoice_id = ?").run(id); return refuse("the invoices this rejection sets free changed since you confirmed it: press Reject again and confirm with your passkey"); }
        const signed = signedSha256(credential);
        if (!signed) return refuse("the passkey answer is incomplete: confirm with your passkey again");
        if (assertionTaken(db, signed)) return refuse("this passkey confirmation was already used: confirm with your passkey again");
        const keyId = (credential as { id?: unknown }).id;
        const pk = typeof keyId === "string" ? passkeyById(db, keyId) : undefined;
        if (!pk || pk.status !== "ACTIVE") return refuse("the confirmation was not signed with this company's passkey");
        const v = verifyStoredSignature(credential as AuthenticationResponseJSON, "0".repeat(64), { credential_id: pk.credential_id, public_key: pk.public_key, rp_id: pk.rp_id, origin: pk.origin }, { exact: row.challenge });
        if (!v.ok) return refuse(`the passkey did not sign this rejection (${v.reason}): confirm with your passkey again`);
        takeAssertion(db, signed, `demo-reject:${id}`, "REJECT", now);
        db.prepare("DELETE FROM demo_reject_challenges WHERE invoice_id = ?").run(id);
        return { ok: true as const, invoice: this.view(await rejectApInvoice(db, id, why, {}, now, { person: "the visitor, with the demo company's passkey", stepUp: () => undefined })) };
      } catch (e) {
        return { ok: false as const, reason: message(e) };
      }
    });
  }

  /**
   * A person rejects an invoice in Purser Cloud (third review F5). When that ends a hold on another supplier's invoice
   * held as a possible copy of it, it loosens the execution guard: the route that calls this is a signed-in owner's
   * only, with their passkey over this one rejection's bound, one-time confirmation (cloud/src/holdActions.ts), bound
   * too to the invoices it sets free (`frees`, checked again here); a key, an agent or a model never reaches it.
   * `person`: the Cloud's id for that person, recorded with the rejection.
   */
  rejectInvoice(a: { person: string; invoice_id: string; reason: string; frees: string[] }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }> {
    return this.act(async () => {
      if (!a.person.trim()) return { ok: false as const, reason: "only a signed-in person rejects an invoice" };
      // Sixth review, item 2: the person confirmed this rejection for the invoices it sets free then; if that list
      // changed since (inside this one action, so nothing changes in between), it is refused: confirm again. The list is
      // required (seventh review, item 2): no caller skips the check.
      if (!Array.isArray(a.frees) || !a.frees.every((x) => typeof x === "string")) return { ok: false as const, reason: "the invoices it sets free are not named: a rejection is confirmed for them" };
      if (freedBy(this.deps.db, a.invoice_id).join(",") !== [...a.frees].sort().join(",")) return { ok: false as const, reason: "the invoices this rejection sets free changed since you confirmed it: confirm it again" };
      try {
        const next = await rejectApInvoice(this.deps.db, a.invoice_id, a.reason, {}, this.now(), { person: a.person, stepUp: () => undefined });
        return { ok: true as const, invoice: this.view(next) };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * "Do not pay this" (22 Dec 2026): a signed-in person who may handle invoices ends a held invoice for good, with a reason
   * and no signature: it can only stop money. Refused when it would set another invoice free (that is rejectInvoice's, an
   * owner's with their passkey): a rejection that loosens something is never this one.
   */
  doNotPay(a: { person: string; invoice_id: string; reason: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "not_found" | "not_held" | "frees_others" | "refused"; reason: string }> {
    return this.act(async () => {
      const db = this.deps.db, inv = apInvoice(db, a.invoice_id);
      if (!a.person.trim()) return { ok: false as const, code: "refused" as const, reason: "only a signed-in person says an invoice is not paid" };
      if (!inv) return { ok: false as const, code: "not_found" as const, reason: "no invoice" };
      if (!HELD.has(inv.status)) return { ok: false as const, code: "not_held" as const, reason: `${inv.id} is ${inv.status.replace(/_/g, " ")}, not held` };
      const frees = freedBy(db, inv.id);
      if (frees.length) return { ok: false as const, code: "frees_others" as const, reason: `${frees.join(", ")} is held as a possible copy of ${inv.id}: saying no to this one sets it free, so an owner decides it with their passkey` };
      try {
        const next = await rejectApInvoice(db, inv.id, a.reason, {}, this.now());
        audit(db, "human", "ap.do_not_pay", inv.id, { by: a.person.trim().slice(0, 100), was: inv.status, reason: a.reason.trim().slice(0, 300) }, this.now());
        // A credit note that stood in the books is out of them with the same press, not at some next sync.
        if (inv.credit_accepted_at) await this.settle(null);
        return { ok: true as const, invoice: this.view(next) };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: message(e) }; }
    });
  }

  /**
   * "I checked it, carry on" (22 Dec 2026; src/ap/inbox.ts clearReasons): the hold on one invoice ends, for exactly the
   * reasons and the content `hold_sha256` names. Same route rules as rejectInvoice: a signed-in owner, their passkey over
   * this one clearance's bound, one-time confirmation. Never while payments are stopped. Its payment then takes the
   * approver's own signature; nothing is filed, approved or paid here.
   */
  clearInvoiceHold(a: { person: string; invoice_id: string; note: string; hold_sha256: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "stopped" | "changed" | "refused"; reason: string }> {
    return this.act(async () => {
      const db = this.deps.db, stopped = haltWords(db, this.now());
      if (!a.person.trim()) return { ok: false as const, code: "refused" as const, reason: "only a signed-in person says they checked an invoice" };
      if (stopped) return { ok: false as const, code: "stopped" as const, reason: `payments are stopped, so no hold ends now: ${stopped}` };
      try {
        const out = await this.withClaude(`engine.clear-hold:${a.invoice_id}`, (reader, _agents, notes) => clearReasons(db, { now: () => this.now(), reader, ...(notes ? { notes } : {}) }, a.invoice_id, { by: a.person, note: a.note, actor: "human", hold_sha256: a.hold_sha256 }));
        return out.cleared ? { ok: true as const, invoice: this.view(out.invoice) } : { ok: false as const, code: "changed" as const, reason: `${a.invoice_id} was checked again and something new holds it: look at it again` };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: message(e) }; }
    });
  }

  /**
   * A bill its supplier says it collects is paid by the company after all (22 Dec 2026; src/ap/inbox.ts
   * releaseDirectDebit). Same route rules as rejectInvoice: a signed-in owner, their passkey over this one release's
   * bound, one-time confirmation. It ends that hold for the notices up to `notice`; every other reason still holds the
   * invoice, a signature given before is asked again, and nothing is approved or paid here. Never while payments are stopped.
   */
  releaseDebit(a: { person: string; invoice_id: string; note: string; notice: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; code: "stopped" | "refused"; reason: string }> {
    return this.act(async () => {
      const db = this.deps.db, stopped = haltWords(db, this.now());
      if (!a.person.trim()) return { ok: false as const, code: "refused" as const, reason: "only a signed-in person releases a bill its supplier collects" };
      if (stopped) return { ok: false as const, code: "stopped" as const, reason: `payments are stopped, so no hold ends now: ${stopped}` };
      const notice = /^N-(\d{1,12})$/.exec(a.notice)?.[1];
      if (!notice) return { ok: false as const, code: "refused" as const, reason: "say which notice was shown, N-…" };
      try {
        const next = await this.withClaude(`engine.release-debit:${a.invoice_id}`, (reader, _agents, notes) => releaseDirectDebit(db, { now: () => this.now(), reader, ...(notes ? { notes } : {}) }, a.invoice_id, { by: a.person, note: a.note, actor: "human", notice: Number(notice) }));
        // A payment closed because it was signed before, of this copy of the bill or of another: its invoice can be filed again at once.
        await this.settle(null);
        return { ok: true as const, invoice: this.view(apInvoice(db, next.id) ?? next) };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: message(e) }; }
    });
  }

  /**
   * A person accepts a credit note they checked with its supplier (src/ap/credits.ts): it goes into the books and is set
   * against what that supplier is owed. It pays nothing and changes no payment. Refusing one is doNotPay, like any document.
   */
  acceptCredit(a: { person: string; invoice_id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView; already: boolean } | { ok: false; code: "not_found" | "refused"; reason: string }> {
    return this.act(async () => {
      const db = this.deps.db, inv = apInvoice(db, a.invoice_id);
      if (!inv) return { ok: false as const, code: "not_found" as const, reason: "no such invoice in this company" };
      try {
        const next = acceptCreditNote(db, inv.id, a.person, a.note, this.now());
        await this.settle(null);
        return { ok: true as const, invoice: this.view(next), already: !!inv.credit_accepted_at };
      } catch (e) { return { ok: false as const, code: "refused" as const, reason: message(e) }; }
    });
  }

  /** A person who does the books changes a bill's account, cost centre and VAT code (src/ap/changeBooking.ts); then the books follow. */
  changeBooking(a: { person: string; invoice_id: string; reason: string; lines: BookingLineInput[]; from_bill?: boolean }): Promise<{ ok: true; posts_in: string; lines: BookedLine[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      try {
        const out = changeBooking(this.deps.db, a.invoice_id, { by: a.person, actor: "human", reason: a.reason, lines: a.lines, from_bill: a.from_bill === true }, this.now());
        await this.settle(null);
        return { ok: true as const, ...out };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /** How a bill is booked now, and every booking before it; null for an id this company does not have. */
  booking(a: { invoice_id: string }): BookingView | null {
    const { db } = this.deps, inv = apInvoice(db, a.invoice_id);
    if (!inv) return null;
    return { invoice_id: inv.id, vendor: inv.vendor, invoice_no: inv.invoice_no, currency: inv.currency, total: inv.total, in_books: bookable(inv), issued: (inv.issue_date || inv.received_at).slice(0, 7), posts_in: postingDay(db, (inv.issue_date || inv.received_at).slice(0, 10)).slice(0, 7), closed_through: closedThrough(db), lines: bookedLines(inv), first: inv.coding?.changed ? firstLines(db, inv) : null, vat_country: vatIdCountry(inv.reading?.vat_id), changes: bookingChanges(db, inv.id) };
  }

  /** A person closes a bill as paid another way, or opens it again (src/ap/paidElsewhere.ts). Neither pays anything. */
  outside(a: OutsideAct): Promise<{ ok: true; invoice: InvoiceView; already: boolean } | Extract<OutsideResult, { ok: false }>> {
    return this.act(async () => {
      this.early.delete(a.invoice_id);
      const out = await this.withClaude(`engine.outside:${a.act}:${a.invoice_id}`, (reader, agents) => actOutside(this.deps.db, { now: () => this.now(), reader, agents: agents.on, claude: agents.client }, a));
      return out.ok ? { ok: true as const, invoice: this.view(out.invoice), already: out.already } : out;
    });
  }

  /** The invoices a rejection of this one would set free (holds and clone findings that name it), sorted. */
  rejectionFrees(invoiceId: string): Promise<string[]> {
    return this.act(async () => freedBy(this.deps.db, invoiceId));
  }

  /**
   * A person releases two suppliers' invoices with the same number and total as both genuine (third review F5), after
   * checking both on contacts already on file. Same route rules as rejectInvoice: a signed-in owner, their passkey over
   * this one release's bound, one-time confirmation.
   * A payment signed before the match was known is closed; the CFO signs it again.
   */
  releaseCopyMatch(a: { person: string; invoice_id: string; other_id: string; note: string }): Promise<{ ok: true; invoice: InvoiceView } | { ok: false; reason: string }> {
    return this.act(async () => {
      if (!a.person.trim()) return { ok: false as const, reason: "only a signed-in person releases two invoices held as possible copies" };
      try {
        const next = await this.withClaude(`engine.release-copy:${a.invoice_id}`, (reader, _agents, notes) => releaseCloneMatch(this.deps.db, { now: () => this.now(), reader, ...(notes ? { notes } : {}) }, a.invoice_id, a.other_id, { by: a.person, note: a.note, actor: "human" }));
        return { ok: true as const, invoice: this.view(next) };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * After a "no match", a person asks the payee's bank again about one account on file (third review F5). Same route
   * rules: a signed-in owner, their passkey over this one question's bound, one-time confirmation. No provider set up:
   * refused, nothing asked.
   */
  askPayeeBank(a: { person: string; beneficiary_id: string; iban: string }): Promise<{ ok: true; check_id: string; result: string; matched_name: string | null } | { ok: false; reason: string }> {
    return this.act(async () => {
      if (!a.person.trim()) return { ok: false as const, reason: "only a signed-in person asks the payee's bank again" };
      // The fifth review's item 3: in Purser Cloud the payee's bank is asked through the engine's own Airwallex wiring
      // (the kit11 gateway, cloud/src/engine/awxWire.ts), the same verifier a new payee is checked with; never the
      // Worker's environment, which holds no Airwallex keys.
      const provider = this.vopProvider();
      if (!provider) return { ok: false as const, reason: "no Verification of Payee provider is set up for this company: the bank cannot be asked" };
      try {
        const row = await askPayeeBankAgain(this.deps.db, provider, { beneficiaryId: a.beneficiary_id, iban: a.iban, person: a.person }, "human", this.now());
        // Not through Airwallex (switched off, missing in this deployment, or its call gave an error): the stand-in never
        // answers for the payee's bank; the row says the bank was not asked, which is no answer, and the no match stands.
        if (row.provider === "stand-in") return { ok: false as const, reason: `the payee's bank was not asked: Airwallex was switched off, missing, or gave an error (${row.check_id}); nothing changed and the no match stands; ask again once Airwallex answers` };
        // Asked, but the payee's bank service did not answer (eighth review, item 4): no answer either; the no match stands.
        if (row.result === "not_possible" && row.reason === "EXTERNAL_SERVICE_UNAVAILABLE") return { ok: false as const, reason: `the payee's bank service did not answer (${row.check_id}): try again later; nothing changed and the no match stands` };
        return { ok: true as const, check_id: row.check_id, result: row.result, matched_name: row.matched_name };
      } catch (e) { return { ok: false as const, reason: message(e) }; }
    });
  }

  /**
   * The payees on file (active ones, by name) and what each payee's bank last said about its account (22 Dec 2026, the
   * payee's page): the account's last four only, never the whole of it, and never who asked. `no_match`: the bank's
   * latest conclusive answer is a no match. `not_asked`: a later question that did not reach the bank. Reads only.
   */
  payees(): Promise<{ on: boolean; items: PayeeView[] }> {
    return this.act(async () => {
      const db = this.deps.db;
      const rows = db.prepare("SELECT beneficiary_id, name, iban_last4, iban_sha256 FROM beneficiaries WHERE status = 'ACTIVE' ORDER BY lower(name), beneficiary_id LIMIT 500").all() as { beneficiary_id: string; name: string; iban_last4: string; iban_sha256: string }[];
      return { on: vopOn(db), items: rows.map((b) => ({ beneficiary_id: b.beneficiary_id, name: b.name, iban_last4: b.iban_last4, ...vopStanding(db, b.name, b.iban_sha256) })) };
    });
  }

  /** The Verification of Payee provider of this engine: its Airwallex verifier through the gateway, else the environment's. */
  private vopProvider(): VopProvider | null {
    const v = this.deps.payeeVerifier?.();
    return v ? vopProviderFromNames(v) : null;
  }

  /** The payables flow's Verification of Payee provider (src/ap/pay.ts agents.vop): this engine's, when it has one. */
  private vopAgent(): { vop?: VopProvider } {
    const p = this.vopProvider();
    return p ? { vop: p } : {};
  }

  /**
   * The suppliers this company has on file: the payees the seed recorded in the ledger (active, with the same IBAN),
   * never one made up here. Their IBANs are published test IBANs.
   */
  suppliers(): SupplierOnFile[] {
    const rows = this.deps.db.prepare("SELECT name, iban_sha256 FROM beneficiaries WHERE status = 'ACTIVE'").all() as { name: string; iban_sha256: string }[];
    return SEEDED_SUPPLIERS.filter((p) => rows.some((r) => r.name.trim() === p.name && sameAccount(this.deps.db, r.iban_sha256, ibanSha(p.iban)))).map((p) => ({ key: p.key, name: p.name, iban: p.iban, bic: p.bic }));
  }

  /**
   * "Write your own": the visitor's fields, checked, written in the clean sample's layout, rendered to a PDF with the
   * product's PDF writer and filed through the inbox like any upload. A refused field comes back naming it. The text
   * stays in this company's ledger: it goes to no model outside the engine's own reader and is never logged.
   */
  compose(input: ComposeInput): Promise<UploadResult | ComposeRefusal> {
    return this.act(() => this.write(input));
  }

  /** Inside the queue: the fields checked, the enterprise layout (src/engine/invoicePdf.ts) billed to this company, filed through the inbox. */
  private async write(input: ComposeInput, practice = false, vat: CopyVat | null = null): Promise<UploadResult | ComposeRefusal> {
    const fields = checkCompose(input, this.suppliers(), this.now());
    if ("refused" in fields) return fields;
    const bytes = await invoicePdf({ fields, supplierKey: input.supplier_key, billTo: practice ? this.deps.company.name : `${this.deps.company.name} · Purser demo`, ...(practice ? { practice, vat } : {}) });
    return this.ingest({ bytes, filename: `${fields.invoiceNo.replace(/[^A-Za-z0-9-]/g, "-")}.pdf`, mime: "application/pdf" }, { task: "engine.compose", practice });
  }

  /**
   * The pilot sandbox (src/sandbox/generator.ts): a generated, typed or AI-submitted invoice rendered to its stamped
   * PDF (src/engine/sandboxDocs.ts) and, when it came by e-mail, wrapped in that e-mail with its sender's verdict; then
   * filed through the inbox exactly as any upload or mail is (read, checked, held or ready). Nothing here trusts what the
   * invoice says: the inbox reads the document it was given, as it reads every other one.
   */
  fileSandbox(inv: SandboxInvoice, inbox?: string, expectSha?: string, practice = false): Promise<UploadResult> {
    // One an A2A task wrote down (expectSha), a typed one and a submitted one: one at a time, as every other action.
    const together = practice && expectSha === undefined && !!this.deps.sandbox;
    let mine: string | null = null, over!: () => void;
    const file = async (group?: Beside): Promise<UploadResult> => {
      const filename = fileNameOf(inv);
      const pdf = await sandboxPdf(inv, this.deps.company.name);
      // The caller wrote down which document this is (an A2A task): other bytes (the company was renamed in between) would
      // be a second document of it.
      if (expectSha !== undefined && sha256(pdf) !== expectSha) throw new Error(`${filename} is not the document it was; nothing was filed`);
      // Asked twice at the same moment (28 Dec 2026): the second waits for the first, so one document is read once and both name its invoice.
      const docSha = sha256(pdf);
      if (together) {
        await this.making.get(docSha);
        if (!this.making.has(docSha)) { mine = docSha; this.making.set(docSha, new Promise<void>((r) => { over = r; })); }
      }
      // An A2A task's own document (its key printed in it: cloud/src/a2aCounterparty.ts) filed by an earlier try that
      // stopped before it was read is read now, never answered as a duplicate with no invoice (money-path review A3).
      const { db } = this.deps, eml = inv.email ? sandboxEml(inv, pdf, inbox ?? "ap@your-company.example", filename) : null;
      // Asked before it is filed: a document somebody brought in first is theirs, also when Purser would make the same bytes.
      const brought = [pdf, ...(eml ? [eml] : [])].some((b) => !!db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(sha256(b)));
      const made = (out: UploadResult): UploadResult => {
        if (practice && !brought && out.filed === 1) this.practiceMade(inv, docSha);
        // The same e-mail again files nothing, and its answer names no invoice: the one its PDF is, as a PDF sent again is answered.
        const again = practice && !out.invoice && out.kind === "email" ? db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(docSha) as { id: string } | undefined : undefined;
        return again ? { kind: "duplicate_document", sha256: docSha, invoice: this.invoice(again.id) } : out;
      };
      if (!eml) return made(await this.ingest({ bytes: pdf, filename, mime: "application/pdf", ...(inv.seenOnDevice?.length ? { seen_on_device: inv.seenOnDevice.join(",") } : {}) }, { practice, practiceKey: inv.key, ...(group ? { group } : {}), ...(A2A_DOC_KEY.test(inv.key) ? { resumeUnread: true } : {}) }));
      const auth = senderAuthOf(inv);
      return made(await this.ingest({ bytes: eml, filename: `${filename.replace(/\.pdf$/, "")}.eml`, mime: "message/rfc822", ...(auth ? { sender_auth: auth } : {}) }, { practice, practiceKey: inv.key, ...(group ? { group } : {}) }));
    };
    return together ? this.beside(async (group) => { try { return await file(group); } finally { if (mine) { this.making.delete(mine); over(); } } }) : this.act(() => file());
  }
  /** The practice documents being read now, by their hash. */
  private readonly making = new Map<string, Promise<void>>();

  /**
   * Purser made this document itself, a practice invoice for a sandbox company: written down with its full SHA-256 when
   * what was read is exactly what was printed, on a published test IBAN (src/policy/practiceNow.ts reads it, and only it).
   */
  private practiceMade(inv: SandboxInvoice, docSha: string): void {
    const { db, sandbox } = this.deps;
    if (!sandbox || inv.fraud || inv.doc !== "invoice" || inv.scenario === "submitted" || !sandbox.ibanAllowed(inv.supplier.iban)) return;
    const row = db.prepare("SELECT id, vendor, invoice_no, total, currency, reading_json FROM ap_invoices WHERE doc_sha256 = ?").get(docSha) as { id: string; vendor: string; invoice_no: string; total: string; currency: string; reading_json: string } | undefined;
    if (!row) return;
    const iban = (JSON.parse(openColumn(db, "ap_invoices.reading_json", row.id, row.reading_json)) as { iban?: unknown }).iban, iban_sha256 = ibanSha(inv.supplier.iban), amount = fromCents(totalOf(inv));
    if (typeof iban !== "string" || ibanSha(iban) !== iban_sha256 || row.vendor !== inv.supplier.name || row.invoice_no !== inv.invoiceNo || row.total !== amount || row.currency !== inv.currency) return;
    recordPracticeMade(db, row.id, { doc_sha256: docSha, vendor: row.vendor, invoice_no: row.invoice_no, amount, currency: row.currency, iban_sha256 }, this.now());
  }

  /**
   * One sandbox invoice's PDF, the bytes fileSandbox files for this company (29 Dec 2026: a page shows the paper before it is
   * filed). Drawn and handed back: nothing is filed, read, checked or written.
   */
  sandboxPaper(inv: SandboxInvoice): Promise<Uint8Array> {
    return sandboxPdf(inv, this.deps.company.name).then((b) => new Uint8Array(b));
  }

  /**
   * What the engine holds of one sandbox invoice's document (21 Dec 2026, A2A; money-path review A1, A4): the SHA-256 of
   * the PDF it would file (deterministic: the same invoice, key and company make the same bytes), whether that document is
   * filed, and its invoice when it was read. `earlierSha`: the document as an earlier try had it (the company's name on
   * it was another one then): whether that one is filed. Files nothing, reads nothing new.
   */
  sandboxDocument(inv: SandboxInvoice, earlierSha?: string): Promise<{ sha256: string; filed: boolean; earlier_filed: boolean; invoice: InvoiceView | null }> {
    return this.act(async () => {
      const { db } = this.deps;
      const sha = sha256(await sandboxPdf(inv, this.deps.company.name));
      const has = (x: string) => !!db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(x);
      const row = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(sha) as { id: string } | undefined;
      return { sha256: sha, filed: has(sha), earlier_filed: earlierSha !== undefined && has(earlierSha), invoice: row ? this.invoice(row.id) : null };
    });
  }

  /**
   * A document filed already, by its SHA-256: its invoice; when it was filed and never read (a stop in between), it is
   * read now, from the bytes kept, whatever the company is called today. Files nothing new: other bytes than that
   * document's are refused.
   */
  readFiled(sha: string): Promise<{ filed: boolean; kind: string; invoice: InvoiceView | null }> {
    return this.act(async () => {
      const { db } = this.deps;
      const filed = this.filedDoc(sha);
      if (!filed) return { filed: false, kind: "not_filed", invoice: null };
      const read = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(sha) as { id: string } | undefined;
      if (read) return { filed: true, kind: "invoice", invoice: this.invoice(read.id) };
      const out = await this.ingest(filed.doc, { resumeUnread: true, task: filed.task, practice: filed.practice, readKey: filed.readKey });
      return { filed: true, kind: out.kind, invoice: out.invoice };
    });
  }

  /**
   * What this company knows of an e-mail address (24 Dec 2026, cloud/src/edge/newSenders.ts). "paid": an e-mail from this
   * very address, its sender checks passed, brought an invoice the company has paid; a name on an invoice is anyone's to
   * print, a payment was the company's own. "on_file": such an e-mail, or an invoice the company took in itself that prints
   * the address, is from a supplier on file at its account on file. That is less: whoever knows a supplier's account can
   * print it, so it only decides which of the day's places a mail takes. It lowers no check of an invoice.
   */
  knownMailSender(address: string): "paid" | "on_file" | null {
    const a = address.toLowerCase(), { db } = this.deps;
    if (!a.includes("@")) return null;
    const rows = db.prepare(`SELECT i.id, i.status, d.source, json_extract(d.meta_json, '$.from_address') AS address, json_extract(d.meta_json, '$.from') AS line, json_extract(d.meta_json, '$.sender_auth') AS auth, json_extract(d.meta_json, '$.printed_addresses') AS printed
      FROM ap_documents d JOIN ap_invoices i ON i.doc_sha256 = d.sha256
      WHERE i.status <> 'rejected' AND (json_extract(d.meta_json, '$.from_address') = ? OR (json_extract(d.meta_json, '$.from_address') IS NULL AND instr(lower(json_extract(d.meta_json, '$.from')), ?) > 0) OR (d.source <> 'email' AND instr(json_extract(d.meta_json, '$.printed_addresses'), ?) > 0))`).all(a, a, a) as { id: string; status: string; source: string; address: string | null; line: string | null; auth: string | null; printed: string | null }[];
    const wrote = rows.filter((r) => r.source === "email" && r.auth?.startsWith("pass") && keptSender(r) === a);
    if (wrote.some((r) => r.status === "paid")) return "paid";
    const onFile = db.prepare("SELECT 1 FROM beneficiaries WHERE status = 'ACTIVE' AND iban_sha256 = ?");
    return [...wrote, ...rows.filter((r) => r.source !== "email" && r.printed?.split(" ").includes(a))].some((r) => {
      const inv = apInvoice(db, r.id), account = inv && !inv.unopened ? payableAccount(inv.reading) : null;
      return account !== null && checksPassed(inv!).includes("bank_on_file") && !!onFile.get(accountMark(db, ibanSha(account)));
    }) ? "on_file" : null;
  }

  /** A filed document as it came in: its bytes, checked against its SHA-256, where from, and its e-mail's sender verdict, with the task it was read under; null when none is filed. */
  private filedDoc(sha: string): { doc: { bytes: Buffer; filename: string; mime: string; source: IncomingDocument["source"]; sender_auth?: string }; task: string; practice: boolean; readKey?: string } | null {
    const { db } = this.deps;
    const d = db.prepare("SELECT filename, mime, path, source, meta_json FROM ap_documents WHERE sha256 = ?").get(sha) as { filename: string; mime: string; path: string; source: IncomingDocument["source"]; meta_json: string } | undefined;
    if (!d) return null;
    const bytes = readDoc(db, d.path);
    if (sha256(bytes) !== sha) throw new Error(`the bytes kept for ${d.filename} are not the document filed as ${sha}; nothing was read`);
    const { sender_auth: auth, read_task, read_key, practice } = JSON.parse(d.meta_json) as { sender_auth?: unknown; read_task?: unknown; read_key?: unknown; practice?: unknown };
    // Read again as what it was (ingest): a written or practice invoice never spends a read kept for the company's own.
    const task = read_task === "engine.compose" || read_task === "engine.practice" ? read_task : "engine.upload";
    return { doc: { bytes, filename: d.filename, mime: d.mime, source: d.source, ...(typeof auth === "string" ? { sender_auth: auth } : {}) }, task, practice: practice === "yes", ...(typeof read_key === "string" && /^[0-9a-f]{16}$/.test(read_key) ? { readKey: read_key } : {}) };
  }

  /** The invoices whose PDF a busy isolate did not get to (src/ap/notRead.ts) with a try left, and when it is due. */
  private toReadAgain(): { inv: ApInvoiceRow; tries: number; timedOut: number; at: number }[] {
    const { db } = this.deps;
    const ids = db.prepare("SELECT id FROM ap_invoices WHERE status = 'needs_review' AND doc_kind = 'unread' ORDER BY received_at, id").all() as { id: string }[];
    return ids.map(({ id }) => apInvoice(db, id)!).flatMap((inv) => {
      const waits = notReadYet(inv);
      if (!waits?.again_at) return [];
      const { n } = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.read_again' AND subject = ?").get(inv.id) as { n: number };
      return [{ inv, tries: n, timedOut: waits.timed_out, at: Date.parse(waits.again_at) }];
    });
  }

  /** The held invoices whose PDF could not be read when they were to be checked again (src/ap/notRead.ts checkWaits), and when they are due. */
  private toCheckAgain(): { id: string; at: number }[] {
    const { db } = this.deps;
    const ids = db.prepare(`SELECT id FROM ap_invoices WHERE status IN ('needs_review', 'blocked', 'needs_vendor') AND NOT ${paidElsewhereSql(db)} AND instr(findings_json, '"check_again"') > 0 ORDER BY received_at, id`).all() as { id: string }[];
    return ids.flatMap(({ id }) => { const at = checkWaits(apInvoice(db, id))?.at; return at ? [{ id, at: Date.parse(at) }] : []; });
  }

  /** When the next such invoice is due (ms since the epoch), for the object's alarm; null when none is. */
  readAgainAt(): number | null {
    const due = [...this.toReadAgain(), ...this.toCheckAgain()].map((x) => x.at);
    return due.length ? Math.min(...due) : null;
  }

  /**
   * Reads the invoices that are due again, at most `max` in one alarm, each as an action of its own, so a payment
   * waiting its turn goes between two. Through the inbox as a new document (every check, the sandbox's IBAN rule), under
   * its own number. Each try is on the record, and kept on disk (`keep`), before the PDF is opened, as one whose time ran
   * out until it turns out otherwise: one that takes the process with it still counts. After them, in the same way, the
   * held invoices whose check waits for their PDF. Returns how many were tried.
   */
  async readAgain(o: { max?: number; keep?: () => Promise<void> } = {}): Promise<number> {
    let n = 0;
    while (n < (o.max ?? 3) && (await this.act(async () => {
      const now = this.now();
      const x = this.toReadAgain().find((y) => y.at <= now.getTime());
      if (!x) {
        const held = this.toCheckAgain().find((y) => y.at <= now.getTime());
        if (held) await checkHeldAgain(this.deps.db, { now: () => this.now() }, held.id, o.keep);
        return !!held;
      }
      const { db } = this.deps, { inv, timedOut } = x, tries = x.tries + 1;
      audit(db, "system", "ap.read_again", inv.id, { doc_sha256: inv.doc_sha256, try: tries, of: timedOut ? tries : READ_AGAIN_MS.length }, now);
      keepNotRead(db, inv, { timed_out: timedOut + 1, again_at: nextRead(tries, timedOut + 1, now) }, now);
      await o.keep?.();
      const filed = this.filedDoc(inv.doc_sha256)!;
      await this.ingest(filed.doc, { readAgain: { tries, timedOut }, task: filed.task, practice: filed.practice, readKey: filed.readKey });
      return true;
    }))) n++;
    return n;
  }

  /**
   * The pilot sandbox's reset (money-path review, 10 Dec 2026): never a wipe. Refused, in words, while any payment is
   * not settled: a payout SUBMITTING or in any other state than paid, cancelled or failed; a proposal waiting for the
   * CFO, approved or executing, or to be signed again while an invoice still waits on it (one closed after it failed, its
   * invoice given back, moves no money: src/ap/pay.ts); anything a restart's resume would run or that waits in its cancel
   * window. `unreconciled` (the payouts open at Airwallex, the caller's count): more than 0 refuses too. Otherwise the
   * invoices not yet paid are archived (rejected, each audited) and one sandbox.reset row is written. Nothing is
   * deleted: company_key, every payout and its request id, every document's hash, the approval keys with their
   * endorsements, cooling-off and revocations, and the audit chain all stay, so a bill paid before is the same bill after.
   */
  sandboxReset(by: string, unreconciled = 0): Promise<{ ok: true; archived: string[] } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db } = this.deps;
      if (!this.deps.sandbox) return { ok: false, reason: "this is not a sandbox company's engine: nothing is reset" };
      const busy: string[] = [];
      const payouts = db.prepare("SELECT request_id, status FROM transfers WHERE status NOT IN ('PAID', 'CANCELLED', 'FAILED')").all() as { request_id: string; status: string }[];
      if (payouts.length) busy.push(`${payouts.length} payout(s) not settled (${[...new Set(payouts.map((p) => p.status))].join(", ")}): wait until the bank answers`);
      const open = db.prepare("SELECT proposal_id, status FROM proposals p WHERE status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING') OR (status = 'NEEDS_REAPPROVAL' AND EXISTS (SELECT 1 FROM ap_invoices i WHERE i.proposal_id = p.proposal_id AND i.status = 'waiting_cfo'))").all() as { proposal_id: string; status: string }[];
      if (open.length) busy.push(`${open.length} payment proposal(s) waiting or approved and not paid (${open.map((p) => p.proposal_id).slice(0, 5).join(", ")}): the CFO pays, rejects or lets them expire first`);
      const r = this.resumable();
      if (r.stuck.length || r.waiting.length) busy.push(`payments to finish or inside their cancel window (${[...r.stuck, ...r.waiting.map((x) => x.proposal_id)].slice(0, 5).join(", ")})`);
      if (unreconciled > 0) busy.push(`${unreconciled} payout(s) at the Airwallex sandbox not yet reconciled`);
      if (busy.length) return { ok: false, reason: `the sandbox is not reset while money is moving: ${busy.join("; ")}` };
      const now = this.now();
      const archived: string[] = [];
      for (const inv of apInvoices(db)) {
        if (inv.status === "paid" || inv.status === "rejected" || inv.status === "waiting_cfo" || inv.status === "paid_elsewhere") continue;
        setStatus(db, inv.id, "rejected", "system", { reason: `sandbox reset by ${by}: archived, not paid` }, now);
        archived.push(inv.id);
      }
      audit(db, "system", "sandbox.reset", null, { by, archived: archived.length, note: "invoices not yet paid archived; payouts, request ids, documents, approval keys and the audit chain kept" }, now);
      return { ok: true, archived };
    });
  }

  // ---- The hands-on demo (purser-try): the signed terms, the one pay route, the export ----

  /** A proposal's stored terms as the passkey signed them: the object, its canonical text and hash, and whether an approval is stored. */
  terms(proposalId: string): TermsView | null {
    const { db } = this.deps;
    const p = db.prepare("SELECT proposal_id, status, terms_json, terms_sha256, expires_at FROM proposals WHERE proposal_id = ?").get(proposalId) as
      { proposal_id: string; status: string; terms_json: string; terms_sha256: string; expires_at: string | null } | undefined;
    if (!p) return null;
    const terms = JSON.parse(p.terms_json) as Terms;
    const approved = !!db.prepare("SELECT 1 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId);
    // The hash as stored with the proposal (what the passkey signs), never one recomputed from the instruction's text.
    const converts = !!(terms as { conversion?: unknown }).conversion;
    return { proposal_id: p.proposal_id, status: p.status, terms, canonical: canonicalTerms(terms), terms_sha256: p.terms_sha256, approved, expires_at: p.expires_at, ...(converts ? { fx_limit_bps: fxMarkupLimitBps(db) } : {}) };
  }

  /** The whole account number on file for each payment of a proposal's terms (./payeeOnFile.ts): beside them, never in them. */
  payeeOnFile(proposalId: string): PayeeOnFile[] {
    const t = this.terms(proposalId);
    return t ? payeeOnFile(this.deps.db, t.terms as Record<string, unknown>) : [];
  }

  /**
   * The one pay route of the hands-on demo: the visitor's terms with the visitor's own signature, through the product's
   * own verifier and executor. Two layers answer, always both:
   *   the signature  the product's verifier (verifyApprovalSignature, counter 0 as reverifyPasskeyApprovals) on the
   *                  credential the browser sent, over the hash of the terms sent;
   *   the executor   the gate every executor runs (beginExecution), asked with the sent terms written into the
   *                  payment instruction, inside one synchronous transaction that is always rolled back.
   * Only when both say yes, and the approved payment is held, does the real executor pay (the private pay(), as approve
   * and retry do), from the stored terms, which are then the signed ones. Nothing of a refused attempt is kept but its
   * audit row (try.pay, with no values).
   */
  paySigned(proposalId: string, sent: Record<string, unknown>, credential: unknown, pq?: unknown): Promise<PaySignedResult | { bad: string } | null> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      const stored = this.terms(proposalId);
      if (!stored) return null;
      const bad = checkSent(stored.terms as Record<string, unknown>, sent);
      if (bad) return { bad };
      // Transfers made: those the bank created (a payout row whose request failed before the bank answered moved nothing).
      const transfers = () => (db.prepare("SELECT COUNT(*) AS n FROM transfers WHERE transfer_id IS NOT NULL").get() as { n: number }).n;
      const sentSha = termsHash(sent as Terms);
      const changed = Object.keys(stored.terms).filter((k) => JSON.stringify((stored.terms as Record<string, unknown>)[k]) !== JSON.stringify(sent[k]));
      // What was signed: the approval's own hash once there is one, else the proposal's stored hash.
      const approvedSha = (db.prepare("SELECT approved_sha256 FROM approvals WHERE proposal_id = ? AND decision = 'APPROVED'").get(proposalId) as { approved_sha256: string } | undefined)?.approved_sha256;
      const base = { signed_sha256: approvedSha ?? stored.terms_sha256, sent_sha256: sentSha, changed, transfers_before: transfers() };
      const finish = (outcome: PaySignedResult["outcome"], layers: PaySignedResult["layers"], settled: Settled | null): PaySignedResult => {
        audit(db, "human", "try.pay", proposalId, { outcome, changed, signature_verified: layers.signature.verified, executor_accepted: layers.executor.accepted }, now);
        const out = { outcome, layers, ...base, transfers_after: transfers(), settled };
        if (outcome !== "paid" && outcome !== "refused") return out;
        const decision = { outcome, signature: layers.signature, executor: layers.executor, signed_sha256: base.signed_sha256, sent_sha256: base.sent_sha256, changed, transfers_before: base.transfers_before, transfers_after: out.transfers_after };
        return { ...out, proof: proofBundle(db, { proposalId, stored: stored.terms as Record<string, unknown>, sent, credential, passkey: activePasskey(db), decision, now }) };
      };
      if (!stored.approved) {
        return finish("not_signed", { signature: { verified: null, reason: "Not checked: this payment has no approval yet. Approve it first." }, executor: { accepted: null, said: "Not asked: nothing is approved." } }, null);
      }

      // The signature layer: the product's verifier on the browser's own credential, over the terms sent.
      let signature: { verified: boolean; reason: string };
      const pk = activePasskey(db);
      if (!pk) signature = { verified: false, reason: "This company has no approval passkey. Nothing was paid." };
      else {
        try {
          // With the sent terms: a signature the browser confirmed (SPC) is checked against the payee and amount sent.
          const v = await verifyApprovalSignature(credential as AuthenticationResponseJSON, sentSha, pk, 0, approvalRule(String((sent as { kind?: unknown }).kind ?? ""), undefined, sent));
          signature = v.ok ? { verified: true, reason: "Your signature is over exactly these terms." } : { verified: false, reason: plainRefusal(v.reason) };
          // 4 Dec: with a post-quantum leg bound, its ML-DSA signature over the sent terms too (src/passkey/pqLeg.ts).
          if (signature.verified) {
            const q = await checkPqLeg(db, { keyId: pk.credential_id, termsSha256: sentSha, pq, again: true, now, proposal: { kind: String((stored.terms as { kind?: unknown }).kind), terms_json: JSON.stringify(stored.terms) } });
            if (!q.ok) signature = { verified: false, reason: `${q.reason}. Nothing was paid.` };
            else if (q.leg) signature = { verified: true, reason: "Your passkey's and your post-quantum key's signatures are both over exactly these terms." };
          }
        } catch {
          signature = { verified: false, reason: "This signature could not be read. Nothing was paid." };
        }
      }

      // The executor layer: the executor's own gate, asked with the sent terms in the payment instruction, rolled back.
      const ROLLBACK = Symbol("rollback");
      let executor: { accepted: boolean; said: string | null } = { accepted: false, said: null };
      try {
        db.transaction(() => {
          db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify(sent), proposalId);
          try {
            beginExecution(db, proposalId, () => {}, now);
            executor = { accepted: true, said: null };
          } catch (e) {
            executor = { accepted: false, said: message(e) };
          }
          throw ROLLBACK;
        })();
      } catch (e) {
        if (e !== ROLLBACK) throw e;
      }

      const status = (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string }).status;
      const layers = { signature, executor };
      if (signature.verified && executor.accepted && status === "APPROVED") {
        const settled = await this.pay(proposalId);
        const after = (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string }).status;
        return finish(after === "EXECUTED" ? "paid" : "failed", layers, settled);
      }
      if (signature.verified && executor.accepted && status === "FAILED") return finish("failed", layers, null);
      // Paid once: only for the very terms that were signed and paid, with a signature over them.
      if (status === "EXECUTED") return finish(signature.verified && sentSha === base.signed_sha256 ? "paid_once" : "refused", layers, null);
      if (/expired/i.test(executor.said ?? "")) return finish("expired", layers, null);
      return finish("refused", layers, null);
    });
  }

  // ---- Purser Cloud's Airwallex actions (14 Nov): a new supplier, one batch for every ready invoice, money in ----

  /**
   * A new supplier from an invoice waiting for it: the owner's record of how the account was confirmed (a contact the
   * company already had) and the supplier's address, then the payee's bank is asked whether the account carries the
   * supplier's name, then a payee_add proposal for the CFO's passkey. Approved, the executor adds the supplier at the
   * bank (Airwallex's schema, validation and create, through the host's rails) and checks the invoice again.
   */
  addSupplier(invoiceId: string, v: { by: string; how: string; address: { street: string; city: string; postcode: string } }): Promise<{ ok: true; proposal: ProposalView; name_check: NameCheckView | null } | { ok: false; reason: string; name_check: NameCheckView | null }> {
    return this.act(async () => {
      const { db } = this.deps;
      const now = this.now();
      // A sandbox company never puts a real account number on file (cloud/src/pilot.ts).
      const reading = this.deps.sandbox ? apInvoice(db, invoiceId)?.reading : undefined, iban = reading?.iban ?? "";
      if (this.deps.sandbox && !this.deps.sandbox.ibanAllowed(iban)) return { ok: false, reason: SANDBOX_REAL_IBAN.replace("this invoice is blocked and is never paid", "this supplier is not added"), name_check: null };
      const beside = reading ? besideInReading(reading) : null;
      if (beside) return { ok: false, reason: secondAccountWords(beside, "this supplier is not added"), name_check: null };
      try {
        const open = db.prepare("SELECT add_id, status FROM payee_adds WHERE source = ? AND status IN ('REQUESTED', 'VERIFIED') ORDER BY created_at DESC LIMIT 1").get(invoiceId) as { add_id: string; status: string } | undefined;
        const req = open ?? requestPayeeAddForInvoice(db, invoiceId, "human", now);
        // The request itself too: one made earlier holds the account as it was read then.
        if (this.deps.sandbox) {
          const asked = addedAccount(db, req.add_id), second = besideIban(asked);
          if (second || !this.deps.sandbox.ibanAllowed(asked.iban)) throw new Error(second ? secondAccountWords(second, "this supplier is not added") : SANDBOX_REAL_IBAN.replace("this invoice is blocked and is never paid", "this supplier is not added"));
        }
        // Also when an earlier try stopped after it was verified: what the person says now is what the CFO signs.
        recordPayeeAddVerification(db, req.add_id, { by: v.by, how: v.how, actor: "human", address: v.address }, now);
        const verifier = this.deps.payeeVerifier?.() ?? Object.assign(new FakePayeeNames(), { confirmAll: true });
        const p = await checkThenProposePayeeAdd(db, verifier, req.add_id, "human", now);
        recordOneSigns(db, p, this.testSupplier(), now);
        const proposal = this.proposal(p.proposal_id);
        if (!proposal) return { ok: false, reason: `${p.proposal_id} was filed but is not in the ledger`, name_check: null };
        return { ok: true, proposal, name_check: this.lastNameCheck() };
      } catch (e) {
        return { ok: false, reason: message(e), name_check: this.lastNameCheck() };
      } finally {
        this.deps.afterMoney?.();
      }
    });
  }

  /**
   * The new supplier of a sandbox company's own test invoice, put on file by a person's press (src/policy/testSupplier.ts: a
   * published test account, Purser's made-up bank, nobody else who can sign). No signature, for nothing is paid: the invoice
   * is checked again and its payment then waits for the passkey, over terms that name this supplier and this account. Where
   * one of those does not hold, or a request for it waits already, nothing is written and the way is addSupplier's.
   */
  practiceSupplier(invoiceId: string, v: { by: string; person: string; how: string; address: { street: string; city: string; postcode: string } }): Promise<{ ok: true; filed: true; name_check: NameCheckView | null } | { ok: false; reason: string; name_check: NameCheckView | null }> {
    return this.act(async () => {
      const { db } = this.deps, now = this.now(), no = (reason: string) => ({ ok: false as const, reason, name_check: null });
      const inv = apInvoice(db, invoiceId), r = inv?.reading;
      if (!inv || !r) return no("no such invoice");
      if (inv.status !== "needs_vendor") return no(`${invoiceId} does not wait for a new supplier`);
      // It waits for its supplier and for nothing else: an account that has to be asked after, say, is not settled by a press.
      if (!inv.findings.every((f) => f.code === "new_supplier" || f.level === "warn")) return no(`${invoiceId} waits for more than its new supplier`);
      // Only the person who holds the approval key, or anybody while there is none: a CFO's key means the CFO signs for the supplier.
      const mine = (): boolean => !!this.deps.sandbox && !besideInReading(r) && onlyTheirKeys(db, v.person) && oneCouldSign(db, this.testSupplier(), { iban: r.iban, accountNumber: r.account_number, routingValue: r.routing_value });
      if (!mine()) return no("a new supplier is signed for here: only a practice supplier with a published test account, in a company where one person signs, is not");
      if (db.prepare("SELECT 1 FROM payee_adds a JOIN proposals p ON p.proposal_id = a.proposal_id WHERE a.source = ? AND a.status = 'PROPOSED' AND p.status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING', 'FAILED')").get(invoiceId)) return no("this supplier waits for its signature already");
      try {
        const open = db.prepare("SELECT add_id FROM payee_adds WHERE source = ? AND status IN ('REQUESTED', 'VERIFIED') ORDER BY created_at DESC LIMIT 1").get(invoiceId) as { add_id: string } | undefined;
        const req = open ?? requestPayeeAddForInvoice(db, invoiceId, "human", now), asked = addedAccount(db, req.add_id);
        // The request itself too: one made earlier holds the account as it was read then.
        if (besideIban(asked) || !oneCouldSign(db, this.testSupplier(), { iban: asked.iban, accountNumber: asked.accountNumber, routingValue: asked.routingValue })) return no("the account asked for is not one published test account; nothing was added");
        recordPayeeAddVerification(db, req.add_id, { by: v.by, how: v.how, actor: "human", address: v.address }, now);
        const verifier = this.deps.payeeVerifier?.() ?? Object.assign(new FakePayeeNames(), { confirmAll: true });
        await checkPayeeAddName(db, verifier, req.add_id, "human", now);
        // Asked again after the wait for the bank: a second person may have made a key by now.
        if (!mine()) return no("a second person can sign by now, so this supplier is signed for; nothing was added");
        const { payablesSink } = await import("../ap/books.js");
        await filePracticePayee(db, this.deps.rails.rail, req.add_id, { sink: payablesSink() }, now);
        return { ok: true, filed: true, name_check: this.lastNameCheck() };
      } catch (e) {
        return { ok: false, reason: message(e), name_check: this.lastNameCheck() };
      } finally {
        this.deps.afterMoney?.();
      }
    });
  }

  /** The payee's bank's latest answer on a new supplier, and who asked it (Airwallex, or the labelled stand-in). */
  private lastNameCheck(): NameCheckView | null {
    const r = this.deps.db.prepare("SELECT vendor, code, match, label, checked_at FROM payee_name_checks ORDER BY checked_at DESC, rowid DESC LIMIT 1").get() as Omit<NameCheckView, "source"> | undefined;
    return r ? { ...r, source: r.label.startsWith(STAND_IN_LABEL) ? "stand-in" : "airwallex" } : null;
  }

  /**
   * Pay all ready invoices with one passkey signature: each is planned as on its own (its own exact terms, FX for its
   * shortfall), then one batch over them is filed; the CFO signs the batch's total and lines. Invoices that cannot be
   * planned are named with the reason and left out. The payee's bank is asked for each, as a single Pay asks it (payee.vop). A batch that is
   * refused leaves none of its payments waiting.
   */
  proposeBatch(invoiceIds: string[]): Promise<{ ok: true; proposal: ProposalView; planned: { id: string; proposal_id: string }[]; not_planned: { id: string; reason: string }[] } | { ok: false; reason: string; not_planned?: { id: string; reason: string }[] }> {
    return this.act(async () => {
      try { this.settleAgreed(); } catch (e) { return { ok: false, reason: message(e) }; }
      const { db, rails } = this.deps;
      try {
        const out = await payApInvoices(db, rails.rail, invoiceIds, this.now(), undefined, this.vopAgent());
        if (!out.batch) return { ok: false, reason: "none of the invoices could be planned", not_planned: out.notPlanned };
        const proposal = this.proposal(out.batch.proposal_id);
        // Its invoices wait in it from now on: the list and Home say so, and lead back to it (cloud/src/batchStep.ts).
        await this.tell();
        if (!proposal) return { ok: false, reason: `${out.batch.proposal_id} was filed but is not in the ledger` };
        return { ok: true, proposal, planned: out.planned, not_planned: out.notPlanned };
      } catch (e) {
        if (!(e instanceof BatchRefused)) return { ok: false, reason: message(e) };
        // Its payments were closed with it: their invoices are ready again at once, as after a cancel, and the read model is told.
        await this.settle(null);
        return { ok: false, reason: message(e), not_planned: e.notPlanned };
      } finally {
        this.deps.afterMoney?.();
      }
    });
  }

  /**
   * Money in: a deposit on the bank's simulation (test money) into the company's USD account, recorded once and booked
   * as a payment that names no invoice (held in suspense, 2900, until someone says what it is).
   */
  depositIn(a: { amountCents: number; reference: string; payer: string }): Promise<{ ok: true; deposit_id: string; status: string; amount: string; currency: string; settled: Settled } | { ok: false; reason: string }> {
    return this.act(async () => {
      const { db, rails } = this.deps;
      try {
        if (!Number.isSafeInteger(a.amountCents) || a.amountCents <= 0) return { ok: false, reason: "an amount above zero" };
        const d = await rails.sim.simulateDeposit({ globalAccountId: await rails.rail.usdGlobalAccountId(), amountCents: a.amountCents, reference: a.reference, payerName: a.payer });
        const now = this.now();
        matchReceipt(db, { deposit_id: d.id, global_account_id: null, currency: d.currency, amount_cents: d.amountCents, reference: d.reference, payer: a.payer, received_at: now.toISOString() }, now);
        this.deps.afterMoney?.();
        const settled = await this.settle(null);
        return { ok: true, deposit_id: d.id, status: d.status, amount: fromCents(d.amountCents), currency: d.currency, settled };
      } catch (e) {
        return { ok: false, reason: message(e) };
      }
    });
  }

  /** The company as the product's sync format: the batches a runner's push would send to an empty cloud (no archive files). */
  exportBatch(): { format: "purser.cloud-sync/v1"; company: string; made_at: string; batches: Record<string, unknown>[] } {
    const now = this.now();
    const batches = batchesFor(this.deps.db, { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] }, { now });
    return { format: "purser.cloud-sync/v1", company: this.deps.company.name, made_at: now.toISOString(), batches };
  }

  /**
   * The company's records as an A4 PDF a person reads (owner, 14 Nov): built from exportBatch alone, its own records,
   * with the demo's address in its footer (src/engine/recordsPdf.ts).
   */
  async exportPdf(): Promise<Uint8Array> {
    const bytes = await recordsPdf(this.exportBatch(), `${this.deps.rp.origin}/try`);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /**
   * v1.7.0, the bank file rail (src/payouts/bankFile.ts): the SEPA credit transfer file an approved bank_file_payment was
   * executed as; null when none was filed. Reading it makes no file: that is only made by execution. Each time it is
   * handed out an audit row says who took it (`by`) and for which payment; refused while the emergency stop is on, for a
   * payee blocked since and once a statement line shows it (fileReadRefusal), and before the register outside the ledger
   * says it was made (src/payouts/outside.ts). Nor after a pilot's last day (./deps `over`), nor while the payment is held
   * because nobody was told of the signature: a file exists only once it was executed, so a hold with a file is a doubt.
   */
  async bankFile(proposalId: string, by: ImportBy): Promise<BankFileView | { refused: string } | null> {
    const { db } = this.deps, f = bankFileOf(db, proposalId);
    if (!f) return null;
    const no = async (): Promise<string | null> => {
      if (this.holdOf(proposalId)) return "this payment is held until it is confirmed once more: the file is not handed out";
      const over = await this.deps.over?.();
      // Asked last: a stop or a block set while the pilot's window was read holds too.
      return over ? over.replace("no payment was filed or sent", "the file is not handed out") : fileReadRefusal(db, proposalId, this.now());
    };
    const outside = outsideOf(this.deps.rails?.rail), why = await no();
    if (why) return { refused: why };
    // A ledger that came back with another company key: its files may be another company's (src/payouts/outside.ts).
    const other = await outside?.otherLedger?.();
    if (other) return { refused: other };
    try { await outside?.made({ requestId: f.request_id, termsSha256: f.terms_sha256, at: this.now() }); } catch {
      return { refused: NOT_NOTED };
    }
    // A later payment of this bill that this ledger does not know of: it was restored, and this file may be paid already.
    const later = await laterPaymentRefusal(outside, f.request_id);
    if (later) return { refused: later };
    // Read again after the wait: a stop or a block set meanwhile holds.
    const late = await no();
    if (late) return { refused: late };
    // The last ask and the note that it was handed out are one step: a file thrown away meanwhile stays in, and one that
    // goes out is counted before an owner can throw it away (src/payouts/thrownAway.ts).
    return db.transaction((): BankFileView | { refused: string } => {
      const gone = fileReadRefusal(db, proposalId, this.now());
      if (gone) return { refused: gone };
      const again = ownBankState(db, proposalId)?.reopened === true, warning = fileWarning(db, proposalId);
      audit(db, by.kind === "session" ? "human" : "system", FILE_READ_EVENT, f.request_id, { proposal_id: proposalId, msg_id: f.msg_id, ...(again ? { after: "not_paid" } : {}), by: by.id === null ? by.kind : `${by.kind}:${by.id}` }, this.now());
      return { proposal_id: f.proposal_id, request_id: f.request_id, terms_sha256: f.terms_sha256, msg_id: f.msg_id, format: BANK_FILE_FORMAT, xml: f.xml, xml_sha256: f.xml_sha256, filed_at: f.filed_at, ...(warning ? { warning } : {}) };
    }).immediate();
  }

  /** The company's own account that bank files are paid from (src/payouts/ownBank.ts): its last four digits only. */
  ownAccount(): OwnAccountView {
    return ownAccountView(this.deps.db);
  }

  /** Sets it. Who may ask is the route's: a signed-in owner after a fresh passkey assertion. Audited with the last four digits. */
  setOwnAccount(a: { name: string; iban: string; bic: string; by: string }): Promise<{ ok: true; account: OwnAccountView } | { ok: false; reason: string }> {
    return this.act(async () => setOwnAccount(this.deps.db, a, this.now()));
  }

  /** A payment's authorisation dossier (src/dossier/dossier.ts), signed whole with this company's audit checkpoint key when it has one: read only; null when this company holds no such payment. */
  dossier(id: string): PaymentDossier | null {
    return paymentDossier(this.deps.db, id, this.now());
  }

  /** What "Proof of a period" is made from (src/audit/proofPeriod.ts): the period's outline, then its log page by page. Reads only. */
  proofOutline(period: ProofPeriod, maxRows?: number): OutlineAnswer { return proofOutline(this.deps.db, period, maxRows); }
  proofRows(a: { from: { seq: number; head: string }; to: number; limit: number }): RowsAnswer { return proofRows(this.deps.db, a.from, a.to, a.limit); }

  /**
   * A payment's or an agent card purchase's dispute evidence pack (src/evidence/disputePack.ts), signed with this
   * company's audit checkpoint key; null when it holds no such payment; refused, with the words, when no key signs, when
   * the approval on record does not stand, when the ledger does not match its latest signed checkpoint, or when the
   * signed terms hold an unsalted hash of the payee's account.
   */
  evidence(id: string): EvidenceAnswer | null {
    try {
      const pack = buildDisputePack(this.deps.db, id, this.now());
      return pack ? { evidence: pack } : null;
    } catch (e) {
      if (e instanceof EvidenceRefusal || e instanceof CheckpointConfigError) return { refused: e.message };
      throw e;
    }
  }

  /** The same pack with each committed intent opened. Who may ask is the route's (a signed-in owner, a fresh passkey assertion). */
  evidenceReveal(id: string): EvidenceAnswer | null {
    const made = this.evidence(id);
    if (!made || "refused" in made) return made;
    try {
      return { evidence: revealIntent(this.deps.db, made.evidence) };
    } catch (e) {
      if (e instanceof EvidenceRefusal) return { refused: e.message };
      throw e;
    }
  }

  async dossierPdf(id: string): Promise<Uint8Array | null> {
    const d = this.dossier(id);
    if (!d) return null;
    const bytes = await dossierPdf(d);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  /**
   * Shadow mode (src/shadow/replay.ts): past paid invoices from a CSV replayed through the checks under this company's
   * CFO policy in force (aloneLimit overrides the limit for this replay only). Code only: no model, no rail, no row of
   * this ledger written. A file that cannot be read as one comes back as the reason.
   */
  async shadow(csv: string, o: { aloneLimit?: string | null } = {}): Promise<{ ok: true; report: ShadowReport } | { ok: false; reason: string }> {
    try {
      const parsed = parseShadowCsv(csv);
      const policy = shadowPolicyOf(this.deps.db, o.aloneLimit !== undefined ? { aloneLimit: o.aloneLimit } : {});
      const report = await replayShadow(parsed, policy, { companyName: this.deps.company.name, source: { name: "the uploaded CSV", sha256: sha256Hex(csv) } });
      return { ok: true, report };
    } catch (e) {
      return { ok: false, reason: (e as Error).message.slice(0, 500) };
    }
  }

  /** The flagged statement lines that keep a payment on "check", for the confirmation that clears exactly those (src/payouts/ownBank.ts). */
  ownBankFlags(proposalId: string, answer: BankAnswer): { lines: FlaggedLine[]; reopens: boolean; gives_back?: true; maybe?: true } {
    const lines = openFlags(this.deps.db, proposalId, answer);
    return { lines, reopens: reopens(this.deps.db, proposalId), ...(!lines.length && answer === "not_paid" && givesBack(this.deps.db, proposalId) ? { gives_back: true as const, ...(fileMaybeBooked(this.deps.db, proposalId) ? { maybe: true as const } : {}) } : {}) };
  }

  /** The file for the own bank an owner may say was never uploaded, for the confirmation over exactly it (src/payouts/thrownAway.ts). */
  fileToThrow(proposalId: string): { ok: true; xml_sha256: string; downloads: number } | { ok: false; reason: string } {
    return fileToThrow(this.deps.db, proposalId);
  }

  /** An owner says that file was never uploaded and is thrown away: closed for good, and its bill can be paid under a new signature. Who may ask is the route's. */
  throwAwayFile(a: { proposal_id: string; xml_sha256: string; downloads: number; reason: string; by: string }): Promise<{ ok: true } | { ok: false; reason: string }> {
    return this.act(async () => {
      const r = throwAwayFile(this.deps.db, a, this.now());
      if (r.ok) await syncPayments(this.deps.db, { now: () => this.now() });
      return r;
    });
  }

  /** An owner records what the bank said of those lines: it paid, or it did not. Who may ask is the route's: a signed-in owner's passkey over exactly that answer and them. It frees no second payment, but for a file that may never go out again (givesBack). */
  clearOwnBankCheck(a: { proposal_id: string; flags: string[]; answer: BankAnswer; reason: string; by: string }): Promise<{ ok: true; state: OwnBankState } | { ok: false; reason: string }> {
    return this.act(async () => clearOwnBankCheck(this.deps.db, a, this.now()));
  }

  /**
   * camt.053 reconciliation (src/payouts/statementRecon.ts): what the company's bank booked for the bank files this
   * ledger wrote, recorded and flagged. It writes only its own rows and audit rows: no money moves, nothing is resent,
   * no payout row, proposal or terms change. The same statement again changes nothing. `by`: who imports it (a person or
   * a key of this company), on every audit row it writes. `onlyWithFile`: nothing is read unless this ledger wrote a bank
   * file, whatever became of it (the company's own papers are not taken in yet: cloud/src/pilotAgreement.ts).
   */
  importBankStatement(xml: string, by: ImportBy, onlyWithFile = false): ImportResult {
    if (onlyWithFile && !this.deps.db.prepare("SELECT 1 FROM bank_files LIMIT 1").get()) return { ok: false, code: "no_bank_file", reason: "no bank file was made for this company; no statement is read" };
    return importBankStatement(this.deps.db, xml, by, this.now());
  }
}

/** A filed bank file as the cloud's read route answers it. */
export interface BankFileView { proposal_id: string; request_id: string; terms_sha256: string; msg_id: string; format: string; xml: string; xml_sha256: string; filed_at: string; /** The file is open again after "the bank did not pay it": what to read first. */ warning?: string }

/** The last row of the audit log (0 for none). */
function lastSeq(db: DB): number {
  return (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log").get() as { n: number }).n;
}

/**
 * What the Claude calls written after `afterSeq` cost, in micro-USD: the readings' and the agents' runs' own figures.
 * `ownOnly`: without the notes, which may be those of an action before this one; this one's own are in its budget.
 */
function claudeCost(db: DB, afterSeq: number, ownOnly = false): number {
  const rows = db.prepare(`SELECT payload_json FROM audit_log WHERE seq > ? AND event IN ('claude.read', 'agent.run')${ownOnly ? " AND subject NOT LIKE 'ap.review:%'" : ""}`).all(afterSeq) as { payload_json: string }[];
  let n = 0;
  for (const r of rows) {
    try { const c = (JSON.parse(r.payload_json) as { cost_usd_micros?: unknown }).cost_usd_micros; if (typeof c === "number" && c > 0) n += c; } catch { /* a row without a cost adds nothing */ }
  }
  return n;
}

/** Cents as a two-decimal amount, "-" first when negative (a position below zero is shown as it is). */
const signedCents = (c: number): string => (c < 0 ? `-${fromCents(-c)}` : fromCents(c));
