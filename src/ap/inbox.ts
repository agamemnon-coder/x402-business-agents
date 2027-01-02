// Payables, part 1: the one way in. An upload, a watched folder, an e-mail and (later) the agent API all call
// ingestDocument; an e-mail goes through ingestEmail, which takes raw RFC 822 bytes, so a mailbox poller can feed it.
// The document is written once to <dir>/docs/<sha256>.<ext> and never changed; the ledger keeps its hash. Then it is
// read (src/ap/read.ts), checked (src/ap/checks.ts) and filed with a status and the reasons.

import { sealColumn } from "../db/sealedColumns.js";
import { closedNote, closedWhileHeld, linkInvoiceToOrder, ORDER_CLOSED, waitedBefore } from "./purchaseOrders.js";
import { avScan } from "./avScanner.js";
import { scanRefusal as fileRefusal } from "../lib/fileRefusal.js";
import { isEml } from "../lib/mailFile.js";
import { scanUntrusted } from "../lib/fileScan.js";
import { quarantineFile, RELEASABLE } from "./fileQuarantine.js";
import { refusalOf } from "../lib/fileRefusal.js";
import { CLOSED_FORMATS, closedFormat, closedWords } from "../lib/closedFormats.js";
import type Anthropic from "@anthropic-ai/sdk";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { collectsMeta, collectsOf, debitHeld, holdsAnother, keepCollects, latestNotice, noteCollects, paymentsHeldBy, type Held } from "../policy/debitHold.js";
import { notePrinted, printedIn, printedMeta, type PrintedIn } from "../policy/printedContacts.js";
import { addMailWarning, mailFindings, mailWarning, mailWarningMeta, mailWarningOf, type MailWarning } from "./mailWords.js";
import { ibanSha } from "../lib/ibanSha.js";
import { accountMark } from "../db/accountMark.js";
import { discountMeta, noteDiscount } from "./printedDiscount.js";
import { attachedDebit, debitDetail, DIRECT_DEBIT, directDebitClaim, type Collects } from "../policy/directDebit.js";
import { openCloneHolds, placeCloneHold, releaseCloneHolds, type CloneHold } from "../policy/cloneHold.js";
import { relinkLost } from "./lostLink.js";
import { closeAsStale } from "../policy/approvals.js";
import { outsideRecord } from "../policy/outsideRecord.js";
import { mayHaveReachedBank } from "../policy/conversions.js";
import { audit } from "../audit/log.js";
import { senderDomain } from "../lib/personalData.js";
import { ownModelOf } from "../claude/models.js";
import { apAgentsOn } from "../config/agents.js";
import { COMPANY } from "../config/brand.js";
import { VENDOR_GL } from "../config/gl.js";
import { itemLines, servicePeriods } from "./period.js";
import { DocUnopenable, readTranscription, sealLedgerText, transcriptionAad } from "../db/ledgerSeal.js";
import type { DB } from "../db/open.js";
import { sameName, skeleton } from "../policy/fraudCore.js";
import { findInjections } from "../policy/injection.js";
import { CANARY_FINDING, canaryIn, canaryInText, canaryTrippedFor, tripCanary } from "../policy/canary.js";
import { checkpoint } from "../policy/saga.js";
import { copyLinks, familyConflict } from "./billFamily.js";
import { anyConflict } from "../payouts/rowConflict.js";
import { accrualEntries, bookable, pushOnce, type BookkeepingSink } from "./books.js";
import { CHECKER_HOLD, CHECKER_REJECT, decidedBefore, endedNote, enforceAgain, recordChecked, recordEnded, runChecker, standingWords, statusAfter, withWords, wordsOn, type AskedBy, type CheckerOutcome } from "./checkerAgent.js";
import { codeFindings, WAITS_FOR_READER, WORDS_FINDINGS, type InvoiceCase } from "./checkerCore.js";
import { FROM_LEDGER } from "./fraudChecks.js";
import { moneyForPeople } from "./lineFacts.js";
import { creditedBills, keptCredits } from "./fraudFacts.js";
import { comparedSha, invoiceCase, markedMail, orderFinding, sameSupplierCopies, statusOf, type CheckContext } from "./checks.js";
import { docStoreOf, readDoc } from "./docStore.js";
import { isStatement } from "../statement/read.js";
import { BY_STATEMENT, BY_STATEMENT_OR_BILL, namedByRules } from "../lib/statementMark.js";
import { statementFiled } from "../statement/ledger.js";
import { billWordsFinding, BY_BILL_WORDS, plainlyABill } from "./billWords.js";
import { classifyDocument, ruleSignals, type DocKind, type RuleSignals } from "./classify.js";
import { ensureCoded, startCoder, type CoderAnswer, type CoderDeps } from "./coderAgent.js";
import { CLEARED_FINDING, WORDS_MENTIONED } from "../lib/holdClear.js";
import { FREED_AFTER_UNREADABLE, PAYEE_AT_BANK, PAYEES_UNREADABLE, payeeAtBankFinding, payeesUnreadable } from "../policy/payeeAtBank.js";
import { payoutUnderWay } from "../policy/signedApproval.js";
import { FILE_GIVEN_BACK } from "../lib/ownBankWords.js";
import { asHeld, clearedBy, contentSha256, dropClearance, forgetChangedPairs, holdAsked, realIbanOf, recordClearance, settleClearance, standingClearance, withClearance } from "./holdClearance.js";
import { needsNote, reviewNoteBehind, writeReviewNote, type NoteBehind } from "./review.js";
import { cleanText, parseApFallback } from "./reading.js";
import { SECOND_ACCOUNT_FINDING } from "../lib/oneIban.js";
import { besideInReading } from "./oneAccount.js";
import { sameInvoiceNo } from "../lib/invoiceKey.js";
import { fromCents, toCents } from "../lib/money.js";
import { parseEml } from "../lib/eml.js";
import { replacesMeta, saysItReplaces } from "../lib/replacesWords.js";
import { KEPT_LINE, mailAuthOptions, mailAuthRecord, senderAddressOf, type MailAuthOptions } from "../lib/mailAuth.js";
import { checkWaits, keepCheckAgain, keepNotRead, nextRead, notReadYet, READ_AGAIN_MS } from "./notRead.js";
import { correctionOf, storeCorrection, firstRead, typedWithThisAccount, wasCorrected, withCorrection } from "./correct.js";
import type { CorrectionFields } from "../lib/correctionFields.js";
import { creditedInvoiceNo } from "./creditNo.js";
import { isPdf, type PdfRead, PdfNotRead } from "./pdfText.js";
import { cutOffSays, weighHidden } from "./cutOff.js";
import { passedChecks } from "./passedChecks.js";
import { SEEN_WHYS, type HiddenText } from "./pdfHidden.js";
import { documentText, einvoiceText, paperText } from "./docText.js";
import { looksLikeXml, PeppolRefused } from "./peppol.js";
import { pdfInside } from "./pdfInside.js";
import { receiveStructured, type StructuredResult } from "./structured.js";
import { AI_HOLD_CODE, aiHoldFinding, EXPENSE_ACCOUNTS, readDocument, type Asker } from "./read.js";
import { imageInfo, imageToPdf, readScan, scanFinding, scanFindingAgain, scanRefusal, type ScanResult } from "./scan.js";
import { boxesJson } from "./scanName.js";
import { noteOwnReading } from "./ownReading.js";
import type { ApReading } from "./reading.js";
import type { ApStatus, Finding } from "./store.js";
import { apInvoice, apInvoices, nextApId, setStatus, type ApInvoiceRow } from "./store.js";
import { fewMarks, writtenOut } from "../lib/marks.js";
import { aiName, readByModel, readerName, readFromScan } from "../lib/readBy.js";
import { LONG_LINE } from "./eInvoiceText.js";
import { NOT_IN_FULL, NOT_READ_IN_FULL, notReadInFull, pastBounds, TextNotInFull } from "./textBounds.js";
import { askTextOpinion, opinionFindings, wantsOpinion } from "./textOpinion.js";

/** The months an invoice prints that it bills for, as stored with it (ap_invoices.period); null when none. */
const periodOf = (text: string | null | undefined): string | null => {
  const months = text ? servicePeriods(text) : [];
  return months.length ? JSON.stringify(months) : null;
};

export type Source = "upload" | "folder" | "email" | "api";

export interface InboxDeps {
  /** The payables folder: documents are kept in <dir>/docs. */
  dir: string;
  /** Where PURSER_AV_URL is read (src/ap/avScanner.ts); absent: the process's environment, if it has one. */
  avEnv?: Record<string, string | undefined>;
  /** The company the invoices are read under, when it is not the runner's own (a /try test company). */
  companyName?: string;
  reader: Asker;
  now?: () => Date;
  /** Where booked entries go as they happen (src/ap/books.ts); none: the export reads the ledger. */
  sink?: BookkeepingSink;
  /**
   * The Claude client of the Checker agent (KIT11_AP_AGENTS=on, src/ap/checkerAgent.ts); null: no key, so code's checks
   * decide, labelled as the fallback. Default: the runner's own client. Never asked while the flag is off.
   */
  claude?: Anthropic | null;
  /** The Claude client the Coder agent uses with KIT11_AP_AGENTS=on (src/ap/coderAgent.ts); absent: claudeClient(). */
  coder?: CoderDeps["client"];
  /** Start the full reading together with the label (two model calls at once; the cloud engine, for speed). Absent: one after the other. */
  readInParallel?: boolean;
  /**
   * Whether the payables agents run, said by the caller (the cloud engine, task A6: a Worker has no KIT11_AP_AGENTS);
   * absent: KIT11_AP_AGENTS decides, as on the runner.
   */
  agents?: boolean;
  /** Whether the bytes of a file the malware scan refused are kept for a person (./fileQuarantine.ts); false where nobody can look at one (a visitor's test company). Absent: kept. */
  keepsRefused?: false;
  /** An invoice whose PDF was not got to is read again by the caller (the cloud engine's alarm), so it says when. */
  readsAgain?: boolean;
  /** Puts what the ledger holds now on disk, where that is a step of its own (the cloud engine); absent: a write is kept as it is made. */
  keep?: () => Promise<void>;
  /** The note on an irregular invoice is written behind the answer (the cloud engine, src/engine/host.ts). Absent: it is waited for. */
  notes?: NoteBehind;
  /** The invoice's number, held for it while it is read (src/engine/host.ts, documents read beside each other). Absent: the next free one. */
  newId?: () => string;
}

/** Whether the payables agents run for this call: the caller's word, else KIT11_AP_AGENTS. */
const agentsFor = (deps: Pick<InboxDeps, "agents">): boolean => deps.agents ?? apAgentsOn();

/** The Checker agent's run for a document, by its hash (the invoice has no number yet when it is first checked). */
const checkTask = (docSha: string) => `ap.check.${docSha.slice(0, 16)}`;

/** Code's own checks on a case (null: not an invoice, so there is no case to decide on). */
interface CodeChecks { c: InvoiceCase | null; findings: Finding[] }

/** The Checker agent on the case code's checks ran on (only called with KIT11_AP_AGENTS=on); null when there is no case. */
async function askChecker(db: DB, deps: Pick<InboxDeps, "claude">, docSha: string, first: CodeChecks, invoiceId?: string, askedBy?: AskedBy): Promise<CheckerOutcome | null> {
  if (!first.c) return null;
  // Checked again and nothing changed: what Claude decided on this very case stands, and nothing is asked.
  const before = invoiceId ? decidedBefore(db, invoiceId, first.c, first.findings, checkTask(docSha), ownModelOf(deps.claude)?.id) : null;
  if (before) return before;
  return runChecker(db, first.c, first.findings, { task: checkTask(docSha), ...(askedBy ? { askedBy } : {}), ...(deps.claude !== undefined ? { claude: deps.claude } : {}) });
}

/**
 * What the agent decided, enforced on code's checks as they stand now. The ledger may have changed while the agent
 * worked (a second copy filed, a supplier blocked), so the caller runs code's checks again after the agent and hands
 * them in here, with nothing awaited between this and the status it writes.
 */
function enforced(ran: CheckerOutcome, fresh: CodeChecks): { out: CheckerOutcome; status: ApStatus; findings: Finding[] } {
  const out = enforceAgain(ran, fresh.c!, fresh.findings);
  return { out, ...statusAfter(out.enforced, fresh.findings, out.source) };
}

/** The most read of a mail's From line and of its Subject: anyone can write megabytes in either. */
const MAX_MAIL_LINE = 2_000;
/** What a mail says: its words, the line in them that says the supplier collects its bill, the numbers and addresses it prints, and what in it a person must look at (./mailWords.ts). */
export interface MailSays { words: string; claim: string | null; printed: PrintedIn; warning: MailWarning | null; /** It says that another bill is replaced, corrected or over (../lib/replacesWords.ts). */ replaces: boolean }
/** Reads a mail's own words, once for all the documents it brings (24 Dec 2026: read again for each of 20 attachments, one e-mail held the engine up for minutes). */
export function mailSays(from: string, subject: string, text: string): MailSays {
  // As long as it is written out, for every reader of it: past twice what the checks read the mail holds its bill all the same (mailWarning `long`).
  const words = writtenOut(`${from.slice(0, MAX_MAIL_LINE)}\n\n${subject.slice(0, MAX_MAIL_LINE)}\n\n${text}`, 400_000).text;
  return { words, claim: directDebitClaim(words), printed: printedIn(words), warning: mailWarning(words), replaces: saysItReplaces([subject, text]) };
}

export interface IncomingDocument {
  bytes: Buffer;
  filename: string;
  mime?: string;
  source: Source;
  /** Where it came from, as the way in knows it (an e-mail's sender and subject, an API caller): kept with the document. */
  meta?: Record<string, string>;
  /** What the mail it came in says (mailSays). Only the line that says the supplier collects the bill and the numbers it prints are kept. */
  mail?: MailSays;
  /** The code of an e-invoice around this PDF that says the supplier collects it (src/policy/directDebit.ts). */
  collects?: Collects;
  /** The id of the mail it came in, as its way in knows it: the same mail read twice is one notice. */
  message?: string;
}

export type IngestResult =
  | { kind: "invoice"; invoice: ApInvoiceRow }
  | { kind: "duplicate_document"; sha256: string; invoice_id: string | null }
  | { kind: "email"; results: IngestResult[]; /** The files of it that were not filed, by their place in the mail. */ left?: LeftOut[]; /** How many other files were attached that are no invoice here: a Word file, a zip, an XML that is none. */ beside?: number };

/** Why a file of an e-mail was not filed, as a code: never the file's name or its words. */
export type LeftWhy = "too_large" | "not_pdf" | "not_invoice" | "photo" | "email" | "unsafe" | "too_many" | "other";
export interface LeftOut { n: number; why: LeftWhy }
/** The code of a refusal of ingestDocument. The file's own name is taken out first: a name is no reason. */
export function whyLeft(message: string, filename: string): LeftWhy {
  const m = filename ? message.split(filename).join("") : message;
  return / is larger than /.test(m) ? "too_large" : / inside an e-mail/.test(m) ? "email" : / malware scan/.test(m) ? "unsafe" : / is XML but /.test(m) ? "not_invoice"
    : / is not a PDF/.test(m) ? "not_pdf" : /^the (?:image|JPEG) |HEIC/.test(m) ? "photo" : "other";
}

/** The largest document taken in. */
export const MAX_DOCUMENT_BYTES = 15 * 1024 * 1024;

/** The cost centre supplier invoices are booked to: finance (the Treasury agent's). */
export const AP_COST_CENTRE = "CC300";


/** The expense account: the supplier's in the chart, its earlier invoices', a model's suggestion from the chart (never one from a scan), or the default. */
function glFor(db: DB, r: ApReading, readBy: string): { account: string; rule: string } {
  const known = Object.entries(VENDOR_GL).find(([v]) => skeleton(v) === skeleton(r.vendor));
  if (known) return { account: known[1], rule: "the supplier's account in the chart" };
  const earlier = (db.prepare("SELECT vendor, gl_account FROM ap_invoices WHERE status NOT IN ('blocked', 'rejected') ORDER BY received_at DESC").all() as { vendor: string; gl_account: string }[])
    .find((x) => r.vendor && skeleton(x.vendor) === skeleton(r.vendor));
  if (earlier) return { account: earlier.gl_account, rule: "as this supplier's earlier invoices" };
  if (readByModel(readBy) && !readFromScan(readBy) && EXPENSE_ACCOUNTS[r.gl_account]) return { account: r.gl_account, rule: `suggested by ${aiName(readBy)}, from the chart` };
  return { account: "6900", rule: "default for supplier invoices" };
}

/** A receipt or anything else that is not an invoice: kept, not read in full, handed to a person. */
function notAnInvoice(kind: DocKind | "unread"): { findings: Finding[] } {
  return kind === "receipt"
    ? { findings: [{ code: "receipt", level: "review", detail: "a receipt for a payment already made: nothing to pay; a person files it" }] }
    : { findings: [{ code: "not_an_invoice", level: "review", detail: "this document does not look like an invoice, credit note or reminder; a person looks at it" }] };
}

/** Each way text is hidden, in words. */
const HOW_HIDDEN: Record<HiddenText["why"], string> = { no_contrast: "in the colour of the page behind it", transparent: "drawn without opacity", invisible: "in invisible mode", tiny: "too small to read", covered: "under a shape drawn over it", clipped: "outside the part of the page it is drawn in", switched_off: "on a layer that is switched off", piled: "its letters on top of each other", drawn: "drawn as other digits or letters, or in another place, than the file says", note: "in a note the file does not show, a bookmark or the file's own details" };

/**
 * An invoice from an e-mail the cloud received whose sender Cloudflare Email Routing could not show (SPF, DKIM and DMARC,
 * cloud/src/mailAuth.ts): `sender_auth` is that verdict in words, kept with the document. Anything but a pass holds the
 * invoice for a person (security review item 6). No `sender_auth` (an upload, a folder, the runner's mailbox): no finding.
 */
/**
 * Text in the PDF that a person does not see on the page (src/ap/pdfHidden.ts; words cut off by a cell's edge that say
 * nothing of the payment are no finding, ./cutOff.ts, only on the record as ap.hidden_text): in the colour behind it, without
 * opacity, in invisible mode, too small to read, under a shape, outside its clip path and so on. It is left out of what is read, and the invoice is
 * held for a person, who sees here what the page hid. The words are the document's: shown as data, cleaned and capped.
 * `says`: what the checks find with the words that were cut off back in their lines (./cutOff.ts cutOffSays).
 */
export function hiddenFinding(hidden: readonly HiddenText[] | undefined, says: readonly Finding[] = []): Finding | null {
  hidden = weighHidden(hidden, says).held;
  if (!hidden.length) return null;
  const shown = hidden.slice(0, 3).map((h) => `"${cleanText(h.text, 80)}" (page ${h.page}, ${HOW_HIDDEN[h.why]})`).join("; ");
  const more = hidden.length - Math.min(3, hidden.length);
  const held = says.filter((f) => f.level !== "warn"), found = held.length ? `. With the words that were cut off: ${held.map((f) => cleanText(f.detail, 260)).join("; ")}` : "";
  return { code: "hidden_text", level: "review", detail: `the PDF holds text a person does not see on the page: ${shown}${more ? `, and ${more} more` : ""}${found}. It was not read as part of the invoice; a person checks why it is there before anything is paid` };
}

export { DEVICE_WHYS } from "./pdfHidden.js";

/**
 * A practice invoice made from the values of a person's own PDF, whose own device found text in that PDF that a person does
 * not see (28 Dec 2026; cloud/src/sandboxRoutes.ts, meta seen_on_device). The PDF never came here and neither did the words:
 * only how they were hidden, or that words in plain sight try something. It can only hold: a word that is not on the list still holds, and nothing sent takes one away.
 */
export function deviceFindings(meta: Record<string, string> | undefined): Finding[] {
  if (!meta?.seen_on_device) return [];
  const all = [...new Set(meta.seen_on_device.split(","))], plain = (SEEN_WHYS as readonly string[]).filter((w) => all.includes(w)), unseen = all.filter((w) => !plain.includes(w));
  const said = [...new Set(unseen.map((w) => (Object.hasOwn(HOW_HIDDEN, w) ? HOW_HIDDEN[w as HiddenText["why"]] : "in another way")))], stayed = "The PDF stayed on that device, so nothing of it was read here; a person looks at it there before anything is paid";
  return [
    ...(said.length ? [{ code: "hidden_text", level: "review" as const, detail: `the person's own device found text a person does not see in the PDF these values are from: ${said.join("; ")}. ${stayed}` }] : []),
    // In plain sight (29 Dec 2026): held as the engine holds the same on a paper it reads itself.
    ...(plain.includes("to_ai") ? [{ code: "instructions_in_document", level: "review" as const, detail: `the person's own device found words in the PDF these values are from that try to steer who reads it, or look like it, as an ordinary line can. ${stayed}` }] : []),
    ...(plain.includes("letters") ? [{ code: "mixed_scripts", level: "review" as const, detail: `the person's own device found a name or an account in the PDF these values are from with letters of another alphabet that look like its own. ${stayed}` }] : []),
  ];
}

/**
 * An e-invoice that was set aside beside the PDF of the same bill (ingestEmail) names an account and the PDF shows none (30
 * Dec 2026). Only that it does is kept with the PDF (meta einvoice_account), never the account: nothing is paid from there,
 * and a person who looks for the account knows where one stands. Over once the bill has an account.
 */
export function einvoiceAccountFinding(meta: Record<string, string> | undefined, r: ApReading): Finding | null {
  return meta?.einvoice_account === "yes" && !r.iban && !r.account_number ? { code: "einvoice_account", level: "warn", detail: "the e-invoice in the same mail names a bank account, and this document shows none. Purser does not use that account. Check it with the supplier on a number you already had" } : null;
}

/**
 * A page that is a picture with its text in an invisible layer under it (a searchable scan, src/ap/pdfHidden.ts). The
 * layer is what was read; the picture is what a person sees, and nothing here shows they say the same. The agent
 * never pays it alone (src/ap/checkerCore.ts codeRequires): the CFO is told to compare the terms with the page.
 */
export function layeredFinding(layered: boolean | undefined): Finding | null {
  return layered ? { code: "text_under_picture", level: "warn", detail: "the page is a picture with its text in an invisible layer under it (as a scanner writes it): what was read is the layer, what a person sees is the picture. The agent never pays it alone; the CFO compares the payee, the account and the amount with the page" } : null;
}

/**
 * 17 Dec 2026: a PDF whose drawing the walk for hidden text could not follow (src/ap/pdfHidden.ts, `scanned: false`).
 * Its text was read as before, but nothing checked that a person sees it. Before, that was silent; now the agent never
 * pays it alone (src/ap/checkerCore.ts codeRequires) and the CFO compares the terms with the page.
 */
export function uncheckedFinding(unchecked: boolean | undefined): Finding | null {
  return unchecked ? { code: "text_not_checked", level: "warn", detail: "the PDF's text could not be checked for words a person does not see on the page (how it is drawn does not say whether a person sees it all, or a line of it is too long to read as one). The agent never pays it alone; the CFO compares the payee, the account and the amount with the page" } : null;
}

/**
 * A file the malware scan could not check in full, let in by a person (./fileQuarantine.ts, 25 Dec 2026). `finding`: what
 * the scan said, kept with the document (meta quarantine_finding); its invoice is held, on every check, until an owner's
 * passkey ends exactly that (./holdClearance.ts), and is never paid alone.
 */
export function releasedFinding(meta: Record<string, string> | undefined): Finding | null {
  if (!meta?.quarantine_finding) return null;
  return { code: "released_file", level: "review", detail: `the file check stopped this file (${cleanText(meta.quarantine_finding, 200)}) and ${cleanText(meta.quarantine_by ?? "a person", 80)} let it in (${cleanText(meta.quarantine_note ?? "", 300)}): compare the payee, the account and the amount with the supplier's own words before anything is paid` };
}

/** How a file came in, where nobody saw who sent it: kept with the document as meta `came_by`. */
const CAME_BY: Record<string, Finding> = {
  flow: { code: "came_by_flow", level: "review", detail: "It came in through a flow, so Purser did not see who sent it: a person looks at it before anything is paid" },
  // 31 Dec 2026 (cloud/node-host/azure/teamsOutlook.ts): one press for a pile of files or mails is no look at each sender.
  unseen: { code: "came_unseen", level: "review", detail: "It was handed in without a look at who sent it: a person looks at it before anything is paid" },
};
/**
 * A file that a flow in another program handed in (31 Dec 2026; cloud/src/flow.ts, meta came_by). No server said who sent it, as one
 * does of a mail, and no person looked at it, as one does who uploads it: it could be a mail's attachment whose sender would not have
 * passed. So a person looks at each before anything is paid. Who hands it in cannot say otherwise: the company's key says it is a flow.
 */
export function flowFinding(meta: Record<string, string> | undefined): Finding | null {
  const how = meta?.came_by;
  return how !== undefined && Object.hasOwn(CAME_BY, how) ? { ...CAME_BY[how]! } : null;
}

export function senderFinding(senderAuth: string | undefined): Finding | null {
  if (senderAuth === undefined || senderAuth.startsWith("pass")) return null;
  return { code: "sender_unverified", level: "review", detail: `the e-mail it came in could not be shown to come from its sender (${senderAuth.slice(0, 120)}): a person checks with the supplier, on a number already on file, before anything is paid` };
}

/** Every way in calls this. A PDF or an e-invoice is filed and read; an e-mail's are each filed; anything else is refused. */
/** The most documents filed from one e-mail; the rest are refused with the reason (a mail of thousands costs thousands of reads). */
export const MAX_EMAIL_ATTACHMENTS = 20;

/**
 * `resumeUnread`: a document filed but never read (its process stopped between filing it and storing its invoice) is
 * read now instead of being called a duplicate (the autopilot, src/ap/autopilot.ts). One document never gets two
 * invoices: ap_invoices.doc_sha256 is unique.
 * `readAgain`: a document whose invoice is notReadYet is read once more (the cloud engine's alarm, src/engine/host.ts
 * readAgain), after so many tries, so many of them out of time. It goes through everything here as a new one does and keeps its number. It counts as received now: a copy
 * that was read while it waited is the earlier one, and this the duplicate. Not got to again: only its finding changes
 * (why, and when the next try is). No longer waiting when it was read: nothing changes. `person`: a person asked for it
 * (the page's "Read again"): any document nobody could read or typed yet, also one that was opened and held no text; when
 * it still cannot be read, the invoice stays as it is.
 * `letIn`: a file the malware scan could not check in full, that a signed-in person let in from the quarantine
 * (./fileQuarantine.ts toRelease): who, and why. Only such a refusal is passed, never another one, and its invoice is held
 * for a person (releasedFinding), whatever the other checks say.
 */
export interface IngestOptions { resumeUnread?: boolean; readAgain?: { tries: number; timedOut: number; person?: true }; letIn?: { by: string; note: string } }

/** Whether an invoice is a document nobody could read and nobody typed: what a person may have read again, or type. */
export const unreadYet = (db: DB, inv: ApInvoiceRow | null): boolean => inv?.status === "needs_review" && inv.doc_kind === "unread" && !inv.proposal_id && !wasCorrected(db, inv.id);

/** A finding's words for a document whose text is past what the checks read (./textBounds.ts), and of which nothing else was read. */
const notInFull = (why: string): string => `needs a person: ${NOT_IN_FULL} (${why})`;

/**
 * The checks stopped on an e-invoice, whose fields were read from its XML all the same: they are checked without its words
 * on every later check too, and a person reads those (24 Dec 2026).
 */
const stoppedOn = (why: string): Finding => ({ code: NOT_READ_IN_FULL, level: "review", detail: `${why}. The amounts were read; a person reads the whole document before anything is paid` });
/**
 * What the words of a document were held for when they were still read, where they are past the bounds now: found by no
 * check any more, so each stays as it was, beside not_read_in_full.
 */
const FROM_WORDS: ReadonlySet<string> = new Set(["ambiguous_total", "totals_mismatch", "vat_unclear", "bank_change_language", "bic_unclear", "possible_fraud", "paid_claim", "instructions_in_document", "pressure_language", "possible_split", "text_not_read", "hidden_text", "text_under_picture", "text_not_checked", DIRECT_DEBIT]);

const envOf = (): Record<string, string | undefined> => (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};

/**
 * What an invoice says with the words its page cut off back in it, and not without them (./cutOff.ts). Asked of the checks as if
 * no person had released any words: whoever did read what the page shows.
 */
const saidWhole = (db: DB, r: ApReading, text: string, whole: string, ctx: CheckContext, byRules: boolean): Finding[] => {
  const c = invoiceCase(db, r, whole, ctx), names = [r.vendor, c.company.name, ...c.suppliers.map((s) => s.name)].filter(Boolean);
  return cutOffSays(text, whole, (t) => codeFindings({ ...invoiceCase(db, r, t, ctx), released: null, releasedDebit: null }), { about: FROM_WORDS, byRules, names });
};

/** What was kept with a filed document (ap_documents.meta_json); empty when there is none. */
function keptMeta(db: DB, bytes: Uint8Array | null, sha = createHash("sha256").update(bytes!).digest("hex")): Record<string, string> {
  const d = db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(sha) as { meta_json: string } | undefined;
  return d ? JSON.parse(d.meta_json) as Record<string, string> : {};
}

/** What ingestDocument stores of an invoice, in the order it gives them. */
const INVOICE_COLUMNS = ["id", "doc_sha256", "doc_kind", "classified_by", "vendor", "invoice_no", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "iban_last4", "bic", "reading_json", "read_by",
  "gl_account", "gl_rule", "cost_centre", "status", "findings_json", "received_at", "updated_at", "period", "lines", "own_issue_date", "credits_no"] as const;

/** How often a document filed without an invoice is read again before it is held as it is: what stopped it would stop it again. */
const RESUMES_MAX = 2;

/**
 * Files a document and checks it. 24 Dec 2026: a check that throws after the document was filed no longer loses it (it was
 * filed without an invoice, and the same file sent again was only a copy): it is filed held for a person, with no check run on it again.
 */
export async function ingestDocument(db: DB, deps: InboxDeps, doc: IncomingDocument, depth = 0, opts: IngestOptions = {}): Promise<IngestResult> {
  const at: { filed?: string } = {};
  try {
    return await ingestOnce(db, deps, doc, depth, opts, at);
  } catch (e) {
    // Not stopped by its text: kept encrypted and it does not open now (it is read later), or its invoice is on file already.
    if (!at.filed || e instanceof DocUnopenable || db.prepare("SELECT 1 FROM ap_invoices WHERE doc_sha256 = ?").get(at.filed)) throw e;
    return ingestOnce(db, deps, doc, depth, { ...opts, resumeUnread: true }, {}, `the checks stopped on it: ${(e as Error).message.slice(0, 120)}`);
  }
}

async function ingestOnce(db: DB, deps: InboxDeps, doc: IncomingDocument, depth: number, opts: IngestOptions, at: { filed?: string }, stopped?: string): Promise<IngestResult> {
  // 28 Dec 2026: how long the work took, by a clock that runs (`now` below stands still at the start, and so do the rows that carry it).
  const began = performance.now(), since = (from: number) => Math.max(0, Math.round(performance.now() - from));
  if (doc.bytes.length > MAX_DOCUMENT_BYTES) throw new Error(`${doc.filename} is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB; nothing was filed`);
  if (isEml(doc)) {
    // An e-mail is opened once: an e-mail inside it is not opened again (red team G).
    if (depth > 0) throw new Error(`${doc.filename} is an e-mail inside an e-mail; it is not opened (forward its PDF instead); nothing was filed`);
    const left: LeftOut[] = [];
    const seen: { left: LeftOut[]; beside?: number } = { left };
    const results = await ingestEmail(db, deps, doc.bytes, { ...doc.meta, file: doc.filename }, doc.source === "email" ? "email" : doc.source, seen);
    return { kind: "email", results, ...(left.length ? { left } : {}), ...(seen.beside ? { beside: seen.beside } : {}) };
  }
  // P11-026: an Office file, an archive, a program or a web page is named by its content and never opened.
  const never = closedFormat(doc.bytes);
  if (never) throw new Error(`${doc.filename} ${closedWords(never)}; nothing was filed`);
  // A Peppol UBL invoice or credit note (src/ap/peppol.ts): read strictly from its XML, its business rules checked; one
  // that cannot be read as UBL is refused before anything is filed.
  // v1.7.0: or a KSeF FA(2) invoice (src/ap/ksef.ts), read the same way by code (src/ap/structured.ts picks by the root).
  let peppol: StructuredResult | null = null;
  if (looksLikeXml(doc.bytes)) {
    try {
      const before = db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(createHash("sha256").update(doc.bytes).digest("hex"));
      peppol = receiveStructured(doc.bytes, { filed: !!before });
    } catch (e) {
      throw new Error(`${doc.filename} is XML but not a Peppol invoice Purser can read (${(e as Error).message.slice(0, 200)}); nothing was filed`, { cause: e });
    }
  }
  // A photo (JPEG or PNG) is kept as a one-page PDF and read like a scan; its size is checked from its header first.
  const photo = peppol || isPdf(doc.bytes) ? null : imageInfo(doc.bytes);
  if (!peppol && !isPdf(doc.bytes) && !photo) throw new Error(`${doc.filename} is not a PDF: only PDF invoices, photos of invoices (JPEG or PNG), Peppol UBL invoices (XML), or e-mails (.eml) with one attached, are taken in; nothing was filed`);
  // ASVS V12.4.2: scanned for malicious content before anything is stored (src/lib/fileScan.ts), and by a signature
  // scanner too when PURSER_AV_URL names one (src/ap/avScanner.ts); a finding refuses the file, nothing is filed.
  // P11-029: a refused file is kept apart for a person to review (src/ap/fileQuarantine.ts), never filed or read.
  // One a person let in before is a document on file: the same bytes again are its duplicate, not a new finding.
  let past: string | null = null;
  const letIn = opts.letIn ?? (keptMeta(db, doc.bytes).quarantine_finding ? { by: "", note: "" } : null);
  for (const v of [await scanUntrusted(doc.bytes, peppol ? "xml" : photo ? "image" : "pdf"), await avScan(doc.bytes, deps.avEnv ?? envOf())]) {
    if (!v.ok && letIn && RELEASABLE.has(refusalOf(v.finding))) past = v.finding;
    else if (!v.ok) {
      const { mime, meta: about, message: of, collects: by, mail } = doc;
      const q = quarantineFile(db, deps.dir, { bytes: doc.bytes, filename: doc.filename, source: doc.source, sender: doc.meta?.from ?? null, finding: v.finding, rowOnly: deps.keepsRefused === false,
        // What its mail said goes with it, so letting it in forgets no reason to hold it; of the mail's own words only what stands in for a missing id.
        carry: { ...(mime ? { mime } : {}), ...(about ? { meta: about } : {}), ...(of ? { message: of } : {}), ...(by ? { collects: by } : {}), ...(mail ? { mail: { ...mail, warning: markedMail(db, mail.warning), words: of ? "" : mail.words.slice(0, MAX_MAIL_LINE) } } : {}) } }, (deps.now ?? (() => new Date()))());
      throw new Error(`${doc.filename} was refused by the malware scan: ${v.finding} (kept apart for review as ${q}); nothing was filed`);
    }
  }
  const bytes = photo ? await imageToPdf(doc.bytes, photo) : doc.bytes;
  const meta = photo ? { ...doc.meta, original_type: photo.type, original_bytes: String(doc.bytes.length) }
    : past && opts.letIn ? { ...doc.meta, quarantine_finding: past, quarantine_by: opts.letIn.by, quarantine_note: opts.letIn.note } : doc.meta;
  const now = (deps.now ?? (() => new Date()))();
  const sha = createHash("sha256").update(bytes).digest("hex");

  const known = db.prepare("SELECT sha256 FROM ap_documents WHERE sha256 = ?").get(sha);
  /** Whether this one may be read again: its PDF was not got to, or a person asked for one nobody could read. */
  const waits = (inv: ApInvoiceRow | null) => (opts.readAgain?.person ? unreadYet(db, inv) : !!notReadYet(inv));
  // 22 Dec 2026: what outside the page's words says the supplier collects this bill itself: its mail, or the code of the
  // e-invoice around it. The words are data: they can only hold, and only the one line is kept.
  const claim = doc.mail?.claim;
  const told: Collects[] = [...(claim ? [{ from: "mail" as const, says: claim }] : []), ...(doc.collects ? [doc.collects] : [])];
  const message = doc.message || (doc.mail?.words ?? "");
  /** Whether its sender passed. One that was cut off in a mail that did not is held for it, whoever hands the same file in (31 Dec 2026). */
  const keptAuth = known ? keptMeta(db, bytes).sender_auth : undefined, cameWith = senderFinding(keptAuth) ? keptAuth : doc.meta?.sender_auth;
  /** The same for one that came in by a flow, now or when it was cut off. */
  const byFlow = flowFinding(known ? keptMeta(db, bytes) : undefined) ?? flowFinding(doc.meta);
  /** The invoice this reads again; null for every other document. */
  let again: string | null = null;
  if (known) {
    // Its own store keeps it once; where the kept copy no longer opens (22 Dec 2026), the same bytes sent again replace it.
    docStoreOf(db)?.put(sha, bytes);
    const inv = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(sha) as { id: string } | undefined;
    // One that was cut off and that comes in unseen now, by a flow or in a pile: kept with the file, so each later reading and look finds it too.
    if (!inv && flowFinding(doc.meta) && !flowFinding(keptMeta(db, bytes))) db.prepare("UPDATE ap_documents SET meta_json = json_set(meta_json, '$.came_by', ?) WHERE sha256 = ?").run(doc.meta!.came_by!, sha);
    // So is the word of a mail whose sender did not pass: read again later, from the kept file, it is held for it still.
    if (!inv && !senderFinding(keptAuth) && senderFinding(doc.meta?.sender_auth)) db.prepare("UPDATE ap_documents SET meta_json = json_set(meta_json, '$.sender_auth', ?) WHERE sha256 = ?").run(doc.meta!.sender_auth, sha);
    if (inv && opts.readAgain && waits(apInvoice(db, inv.id))) again = inv.id;
    else if (inv || !opts.resumeUnread) {
      audit(db, "system", "ap.duplicate_document", sha, { filename: doc.filename, source: doc.source, invoice_id: inv?.id ?? null }, now);
      // The same PDF again, in a mail that says the supplier collects it: the bill on file is held now.
      notePrinted(db, sha, [doc.mail?.printed ?? ""]);
      for (const c of told) { if (inv) await supplierCollects(db, deps, inv.id, sha, c, message, now); else noteCollects(db, sha, c, message, now); }
      await mailWarns(db, deps, inv?.id, sha, doc.mail?.warning, now);
      await deviceWarns(db, deps, inv?.id, sha, doc.meta?.seen_on_device, now);
      return { kind: "duplicate_document", sha256: sha, invoice_id: inv?.id ?? null };
    } else if (!stopped) {
      // Its first reading ended before an invoice was stored (the process stopped, or ran out of its time).
      const before = (db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'ap.read_resumed' AND subject = ?").get(sha) as { n: number }).n;
      if (before >= RESUMES_MAX) stopped = `the checks did not finish on it, ${before + 1} times`;
      else {
        audit(db, "system", "ap.read_resumed", sha, { filename: doc.filename.slice(0, 200), source: doc.source }, now);
        await deviceWarns(db, deps, undefined, sha, doc.meta?.seen_on_device, now);
        // On disk before the document is opened: a reading that takes the process with it still counts as one.
        await deps.keep?.();
      }
    }
  }

  // A ledger with its own document store (src/ap/docStore.ts: the engine in a Durable Object has no folder) keeps the
  // bytes there; without one they are a file in the payables folder, as before.
  const store = docStoreOf(db);
  const docs = join(deps.dir, "docs");
  const path = store ? store.put(sha, bytes) : join(docs, `${sha}.${peppol ? "xml" : "pdf"}`);
  if (!store) {
    mkdirSync(docs, { recursive: true });
    if (!existsSync(path)) {
      writeFileSync(path, bytes, { flag: "wx" });
      chmodSync(path, 0o444);
    }
  }

  at.filed = sha;
  // Taken in, before anything is asked (28 Dec 2026; docs/engine-events.md): once for a document, never for one that was on file.
  let taken = !!known;
  const takenIn = (pages: number | undefined, words: string): void => {
    if (taken) return;
    taken = true;
    const key = doc.meta?.practice_key;
    audit(db, "system", "ap.filed", sha, { doc_sha256: sha, source: doc.source, ...(key ? { key } : {}), ...(pages === undefined ? {} : { pages }), words: words.split(/\s+/).filter(Boolean).length, bytes: bytes.length, ms: since(began) }, (deps.now ?? (() => new Date()))());
  };
  let pages: number | undefined;
  let text = "";
  let hidden: HiddenText[] = [];
  let whole: string | undefined;
  let layered = false;
  let unchecked = false;
  let noText: string | undefined;
  /** Set where the amounts are read and the rest of the words is not. */
  let partly: Finding | null = null;
  let notRead: Finding["not_read"];
  let scan: ScanResult | null = null;
  if (stopped) noText = `needs a person: ${stopped}`;
  else try {
    // A Peppol invoice's words are its rendering (the XML itself is kept as filed).
    const own = peppol ? einvoiceText(peppol) : null;
    const read: PdfRead = own ? { text: fewMarks(own.text), pages: 1 } : await paperText(bytes, db);
    if (own?.long) partly = notReadInFull(own.long);
    text = read.text;
    pages = read.pages;
    hidden = read.hidden ?? [];
    whole = read.whole;
    layered = read.layered === true;
    unchecked = read.unchecked === true && !!text;
    // Far longer than an invoice's text (./textBounds.ts): not cut and not read, held for a person.
    const past = read.past ?? pastBounds(text);
    if (past) {
      noText = notInFull(past);
      text = "";
    } else if (!text && !peppol) {
      // A scan (or a photo): read by a model as pages, twice, within the limits; otherwise it waits for a person.
      const why = scanRefusal(db, deps.reader, bytes, read.pages, now);
      takenIn(read.pages, "");
      scan = why ? null : await readScan(db, deps.reader, bytes, sha, read.pages, EXPENSE_ACCOUNTS, now);
      if (!scan) noText = `needs a person: there is no text in this PDF (a scan)${why ? `; ${why}` : ", and no model reading of it came back"}`;
      const long = scan && pastBounds(scan.transcription ?? "");
      if (long) { scan = null; noText = notInFull(long); }
    }
  } catch (e) {
    if (e instanceof PdfNotRead) {
      const timed_out = (opts.readAgain?.timedOut ?? 0) + (e.timedOut ? 1 : 0);
      notRead = { timed_out, ...(deps.readsAgain ? { again_at: nextRead(opts.readAgain?.tries ?? 0, timed_out, now) } : {}) };
    }
    noText = `needs a person: the PDF ${notRead ? "was not read" : "could not be opened"} (${(e as Error).message.slice(0, 120)})`;
    if (again && notRead) {
      const still = apInvoice(db, again);
      if (still && notReadYet(still)) keepNotRead(db, still, notRead, now, noText);
      return { kind: "duplicate_document", sha256: sha, invoice_id: again };
    }
  }

  // Still nothing to read, and a person asked: the invoice says already what they can do.
  if (again && noText && !notReadYet(apInvoice(db, again))) return { kind: "duplicate_document", sha256: sha, invoice_id: again };

  // The same from the e-invoice itself: filed with the document, so every check from here on finds it (src/ap/checks.ts invoiceCase).
  const code = peppol?.collects;
  const collects: Collects[] = [...told, ...(code ? [{ from: "einvoice" as const, says: code }] : [])];
  // Read beside another request that brought the same bytes meanwhile (EngineHost beside()): the first one files it, this one is the copy.
  if (!known && db.prepare("SELECT 1 FROM ap_documents WHERE sha256 = ?").get(sha)) {
    const inv = db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(sha) as { id: string } | undefined;
    audit(db, "system", "ap.duplicate_document", sha, { filename: doc.filename, source: doc.source, invoice_id: inv?.id ?? null }, now);
    // Its own mail may say the supplier collects it: kept for the first one's checks, or the bill it stored is held now.
    notePrinted(db, sha, [doc.mail?.printed ?? ""]);
    for (const c of told) { if (inv) await supplierCollects(db, deps, inv.id, sha, c, message, now); else noteCollects(db, sha, c, message, now); }
    await mailWarns(db, deps, inv?.id, sha, doc.mail?.warning, now);
    return { kind: "duplicate_document", sha256: sha, invoice_id: inv?.id ?? null };
  }
  if (!known) {
    db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(sha, doc.filename.slice(0, 200), peppol ? "application/xml" : "application/pdf", bytes.length, path, doc.source, JSON.stringify({ ...meta, ...(peppol ? { format: peppol.format } : {}), ...collectsMeta(collects), ...printedMeta([text, doc.mail?.printed ?? ""]), ...replacesMeta([text, doc.filename.replace(/[_.-]+/g, " ")], doc.mail?.replaces || peppol?.invoice.typeCode === "384"), ...mailWarningMeta(markedMail(db, doc.mail?.warning)), ...discountMeta(text) }), text.length, now.toISOString());
  } else {
    // A later check reads the text only when there is any (recheck).
    db.prepare("UPDATE ap_documents SET text_chars = ? WHERE sha256 = ?").run(text.length, sha);
    if (code) keepCollects(db, sha, { from: "einvoice", says: code });
    notePrinted(db, sha, [text, doc.mail?.printed ?? ""]);
    addMailWarning(db, sha, markedMail(db, doc.mail?.warning), now);
    noteDiscount(db, sha, text);
  }
  takenIn(pages, text);
  // On record as this mail's notice, so the same mail read again is not a new one (src/policy/debitHold.ts).
  for (const c of told) noteCollects(db, sha, c, message, now);
  // Points where a test may stop the process (src/policy/saga.ts checkpoint); in a live run they do nothing.
  await checkpoint("ap.ingest:filed");

  // Haiku labels the document first; only an invoice, a credit note or a reminder is read in full (Sonnet). A scan
  // carries the label its two readings gave.
  // Speed (12 Nov): where the caller says so (the cloud engine), the full reading starts together with the label, so the
  // two model calls overlap; a document the label says is not read in full keeps the parser's reading, as before.
  // A Peppol invoice needs no model: its kind and fields are in the XML.
  const ownName = deps.companyName ?? process.env.KIT11_COMPANY ?? COMPANY;
  const readAhead = deps.readInParallel && !scan && !noText && !peppol ? readDocument(db, deps.reader, text, sha).catch(() => null) : null;
  const named = peppol ? { kind: peppol.invoice.kind as DocKind, by: peppol.format } : scan ? { kind: scan.docKind as DocKind, by: readerName(scan.source, scan.model, true) } : noText ? { kind: "unread" as const, by: "none" } : await classifyDocument(db, deps.reader, text, sha);
  // A paper with a statement's heading and list (../statement/read.ts; 30 Dec 2026). Called an invoice, by a model or the rules: code does not
  // choose, it is held until a person says that it is one. Called nothing: it is the statement, and nothing of it is ever paid or booked. A
  // reminder, a credit note or a receipt stays that, with its own hold.
  const headed = !peppol && !noText && (named.kind === "invoice" || named.kind === "other") && isStatement(scan ? scan.transcription : text);
  // 24 Dec 2026: "other" by the model or the keyword rules, and plainly a bill by its heading: filed, and held for a person.
  const cls = named.kind === "other" && !scan && !peppol && plainlyABill(text, ownName) ? { kind: "invoice" as const, by: headed ? BY_STATEMENT_OR_BILL : BY_BILL_WORDS }
    : headed ? named.kind === "invoice" ? { kind: "invoice" as const, by: BY_STATEMENT_OR_BILL } : { kind: "other" as const, by: BY_STATEMENT } : named;
  const statement = cls.by === BY_STATEMENT;
  const readFully = cls.kind === "invoice" || cls.kind === "credit_note" || cls.kind === "reminder";
  const earlyRead = readAhead ? await readAhead : null;
  const got = peppol ? { reading: peppol.reading, readBy: peppol.format } : scan ? { reading: scan.reading, readBy: readerName(scan.source, scan.model, true) } : readFully ? earlyRead ?? await readDocument(db, deps.reader, text, sha) : { reading: parseApFallback(text), readBy: "parser" };
  // 22 Dec 2026: a scanned credit note a model gave the number of the invoice it credits takes its own, or none.
  const credited = scan ? creditedInvoiceNo(scan.transcription) : "";
  if (credited && sameInvoiceNo(got.reading.invoice_no, credited)) got.reading = { ...got.reading, invoice_no: parseApFallback(scan!.transcription).invoice_no };
  if (statement) got.reading = statementFiled(db, scan ? scan.transcription : text, got.reading, ownName, now);
  const { reading, readBy } = got;
  // 21 Dec 2026 (src/lib/aiChain.ts): Claude was asked and gave no usable reading (unreachable on every configured
  // route, declined, or the wrong shape): the parser's reading is filed, held for a person (src/ap/read.ts AiHold).
  const aiHold = "aiHold" in got ? got.aiHold : undefined;
  // A scan has no text layer: its checks run on the model's transcription of the pages (red team 6: credit-note words,
  // a bracketed total or a bank-change line on a scan were never seen by any check).
  const checkText = scan ? scan.transcription : text;
  // Documents are data (src/policy/injection.ts): a line aimed at a machine (an order to the AI, a claim that approval is
  // not needed, hidden characters) is logged and shown, and changes nothing; code checks every reading and only a
  // person's passkey approves. The excerpt is hostile text: kept in the audit row as text, never followed.
  const planted = checkText ? findInjections(checkText) : [];
  if (planted.length) audit(db, "system", "document.injection_flagged", sha, { document_sha256: sha, filename: doc.filename, findings: planted.slice(0, 5).map((x) => ({ kind: x.kind, excerpt: x.excerpt })) }, now);
  // The canary tripwire (src/policy/canary.ts): a canary account in what the Reader read (or anywhere in the document)
  // stops the run here: recorded (canary.tripped, the alert raised), no agent is asked about it, and code's checks block
  // it (finding canary_account, src/ap/checkerCore.ts codeFindings), so nothing from it is ever proposed.
  const readCanary = canaryIn(reading);
  const canary = readCanary ?? canaryInText(checkText ?? "");
  if (canary) tripCanary(db, { agent: "reader", where: readCanary ? `reader_output (${readBy.slice(0, 40)})` : "document", documentSha256: sha, hit: canary, subject: sha }, now);
  // Text hidden on the page (src/ap/pdfHidden.ts): on record with its own words as data, and a hold below.
  if (hidden.length) audit(db, "system", "ap.hidden_text", sha, { document_sha256: sha, filename: doc.filename.slice(0, 200), runs: hidden.slice(0, 10).map((h) => ({ page: h.page, why: h.why, excerpt: cleanText(h.text, 120) })) }, now);
  const ctx: CheckContext = { docSha: sha, now, ...(peppol ? { itemNotes: peppol.invoice.itemNotes } : {}), ...(noText ? { noText } : {}), ...(scan ? { scan: true as const } : {}), ...(partly ? { notInFull: true as const } : {}), ...(deps.companyName ? { companyName: deps.companyName } : {}), ...(again ? { selfId: again, arrivesNow: true } : {}) };
  // The model's label or the keyword rules: either one saying credit note or reminder is enough (red team round 2: a
  // model that calls a "Gutschrift" or a reminder an invoice does not make it payable).
  const rules: RuleSignals = readFully ? ruleSignals(checkText) : { credit_note: null, reminder: null, receipt: null };
  const says = whole && readFully && !noText ? saidWhole(db, reading, checkText, whole, ctx, namedByRules(cls.by)) : [];
  /** Code's own checks on what was read (src/ap/checks.ts), with what the inbox knows of the document itself. */
  const codeChecks = (): CodeChecks => {
    const c = readFully || noText ? invoiceCase(db, reading, checkText, ctx) : null;
    const findings = c ? codeFindings(c).map((f): Finding => (f.code !== "no_text" ? f : notRead ? { ...f, not_read: notRead } : peppol && stopped ? stoppedOn(f.detail) : f)) : [...notAnInvoice(cls.kind).findings];
    // P13-011: more than was received against its purchase order, or an order that is not clear, waits for a person.
    const order = c && cls.kind === "invoice" ? orderFinding(c) : null;
    if (order) findings.push(order);
    const closed = c && cls.kind === "invoice" && !order ? closedNote(db, { id: again ?? null, ...reading }, checkText) : null;
    if (closed) findings.push(closed);
    if (partly) findings.push(partly);
    // Read again: a credit note that held this bill holds it until an owner's passkey ends that (keptCredits).
    const was = again ? apInvoice(db, again) : null;
    if (was) findings.push(...keptCredits(db, was.id, asHeld(was.findings), findings, moneyForPeople(reading.currency, reading.total)));
    if (aiHold && readFully) findings.push(aiHoldFinding(aiHold, "aiHoldFields" in got ? got.aiHoldFields : undefined, deps.reader.name));
    const maybe = billWordsFinding(cls.by);
    if (maybe) findings.push(maybe);
    if (scan && readFully) findings.push(scanFinding(scan));
    const sent = senderFinding(cameWith);
    if (sent) findings.push(sent);
    if (byFlow) findings.push(byFlow);
    const letThrough = releasedFinding(again || known ? keptMeta(db, bytes) : meta);
    if (letThrough) findings.push(letThrough);
    findings.push(...deviceFindings(again || known ? keptMeta(db, bytes) : meta));
    const elsewhere = einvoiceAccountFinding(again || known ? keptMeta(db, bytes) : undefined, reading);
    if (elsewhere) findings.push(elsewhere);
    const unseen = hiddenFinding(hidden, says);
    if (unseen) findings.push(unseen);
    const under = layeredFinding(layered);
    if (under) findings.push(under);
    const blind = uncheckedFinding(unchecked || weighHidden(hidden, says).doubt);
    if (blind) findings.push(blind);
    // A Peppol invoice's broken business rules and Purser's payment flags (a payee who is not the seller, two accounts, a
    // direct debit) each hold it for a person.
    if (peppol) for (const f of peppol.findings) if (!(partly && f.code === LONG_LINE) && !findings.some((x) => x.code === f.code && x.detail === f.detail)) findings.push(f);
    // The PDF inside it is on file already: a copy of that one, whatever its number and date.
    const inside = peppol?.inside ? pdfInside(db, sha, peppol.inside, again ? asHeld(apInvoice(db, again)?.findings ?? []) : null) : null;
    if (inside && !findings.some((x) => x.code === inside.code && x.of === inside.of)) findings.push(inside);
    if ((cls.kind === "credit_note" || rules.credit_note === "title") && !findings.some((x) => x.code === "credit_note")) {
      findings.push({ code: "credit_note", level: "review", detail: `a credit note${cls.kind === "credit_note" ? "" : " by its own words (whatever the model's label)"}: nothing is paid; a person sets it against this supplier's next invoice` });
    }
    if (cls.kind === "reminder" || rules.reminder === "title") findings.push(reminderFinding(findings));
    if (cls.kind === "invoice" && rules.receipt === "title") findings.push(OWN_RECEIPT);
    if (cls.kind === "invoice") findings.push(...mentions(rules, namedByRules(cls.by), reading.currency).filter((m) => !findings.some((x) => x.code === m.of)).map((m) => m.finding));
    // A canary an agent carried while deciding on this document (src/agents/loop.ts) blocks it too, as one in it does.
    if (!findings.some((x) => x.code === CANARY_FINDING) && canaryTrippedFor(db, sha)) {
      findings.unshift({ code: CANARY_FINDING, level: "block", detail: "an agent carried a canary account (one no real supplier has) while deciding on this document: nothing from it is paid, a person looks" });
    }
    findings.push(...opinionFindings(db, sha, checkText, findings));
    return { c, findings };
  };
  // What code's own checks said, as soon as they ran (28 Dec 2026): the page need not wait for an agent to see it. They run
  // again right before the invoice is stored; that is written only when it says something else.
  let lastSaid = "";
  const checksRun = (): CodeChecks => {
    const from = performance.now(), run = codeChecks(), ms = since(from), codes = (warn: boolean) => [...new Set(run.findings.filter((f) => (f.level === "warn") === warn).map((f) => f.code))];
    const passed = run.c ? passedChecks(reading, run.findings.map((f) => f.code), { pdf: !peppol && !scan && !!text, sender: cameWith ?? meta?.mail_auth }) : [], failed = codes(false), noted = codes(true), all = JSON.stringify([passed, failed, noted]);
    if (all !== lastSaid) audit(db, "system", "ap.checks", sha, { doc_sha256: sha, passed, failed, noted, ms }, (deps.now ?? (() => new Date()))());
    lastSaid = all;
    return run;
  };
  // One more opinion on its words, where the host names one (./textOpinion.ts; the live product names none): it can only hold.
  if (wantsOpinion(db, sha, checkText, () => codeChecks().findings)) await askTextOpinion(db, sha, checkText, now);
  // KIT11_AP_AGENTS=on: the Checker agent decides on the case first. Code's checks then run as always, right before the
  // invoice is filed, and the agent's decision is enforced against them: it can make the outcome stricter, never looser.
  const gl = glFor(db, reading, readBy);
  // Task A6: the Coder agent starts now, in parallel with the Checker, on the invoice as it will be stored. Its answer is
  // used only if the invoice is bookable once checked, and is enforced on the stored case then (src/ap/coderAgent.ts).
  const newId = deps.newId ?? (() => nextApId(db));
  const earlyId = again ?? newId();
  // Only when code's own checks would let it be booked: the Checker can make an outcome stricter, never looser, so an
  // invoice code holds is never coded early (and costs nothing).
  const first = agentsFor(deps) && !canary && !stopped && cls.kind === "invoice" ? checksRun() : null;
  const early = first && bookable({ status: statusOf(first.findings), findings: first.findings, total: reading.total }) ? startCoder(db, {
    id: earlyId, reading, vendor: reading.vendor, gl_account: gl.account, gl_rule: gl.rule, cost_centre: AP_COST_CENTRE, received_at: now.toISOString(),
  } as ApInvoiceRow, checkText, { client: deps.coder, now: deps.now }) : null;
  const ran = agentsFor(deps) && !canary && !stopped ? await askChecker(db, deps, sha, first ?? checksRun(), undefined, again && !noText ? "reading" : undefined) : null;
  const checked = checksRun();
  const agent = ran ? enforced(ran, checked) : null;
  // Read again: what Claude said against it unread stands until Claude itself answers on its text (standingWords).
  const said = again ? standingWords(db, again, agent?.out) : null;
  const findings = said ? [...withWords(checked.findings, said.words), ...said.ended.map((w) => endedNote(w, said.words.length > 0))] : agent ? agent.findings : checked.findings;
  const status = said ? statusOf(findings) : agent ? agent.status : statusOf(findings);
  // Rejected, or decided otherwise, while it was read again: it stays as the person left it.
  if (again && !waits(apInvoice(db, again))) return { kind: "duplicate_document", sha256: sha, invoice_id: again };
  // Read again beside its first reading, which stored it meanwhile: one document never gets two invoices.
  const stored = again ? undefined : (db.prepare("SELECT id FROM ap_invoices WHERE doc_sha256 = ?").get(sha) as { id: string } | undefined);
  if (stored) {
    // That one may have been checked before the notice this one brought was on record: it is, so only the hold is left.
    if (told.length) await holdCollected(db, deps, stored.id, told.at(-1)!, now);
    return { kind: "duplicate_document", sha256: sha, invoice_id: stored.id };
  }
  const id = again ?? (apInvoice(db, earlyId) ? newId() : earlyId);
  // A credit note by any sign (the model's label, its own words, or a total written negative, in brackets or with CR)
  // is stored as one (red team round 4: a negative total kept the "invoice" kind and counted as money owed).
  const kind = findings.some((x) => x.code === "credit_note") && (cls.kind === "invoice" || cls.kind === "credit_note") ? "credit_note" : cls.kind;
  // Read again: every column as the document reads now, and the note about the unread one gone. When it came in stays as
  // it was (finding 49): what came in after it is no earlier invoice, and what it copies is kept with its finding.
  if (again) db.prepare("UPDATE ap_invoices SET review_note = NULL, review_by = NULL WHERE id = ?").run(again);
  db.prepare(`INSERT INTO ap_invoices (${INVOICE_COLUMNS.join(", ")}) VALUES (${INVOICE_COLUMNS.map(() => "?").join(", ")})${again ? ` ON CONFLICT (id) DO UPDATE SET ${INVOICE_COLUMNS.filter((k) => k !== "id" && k !== "received_at").map((k) => `${k} = excluded.${k}`).join(", ")}` : ""}`)
    .run(id, sha, kind, cls.by, reading.vendor, reading.invoice_no, reading.issue_date, reading.due_date, reading.currency, reading.subtotal, reading.tax, reading.total,
      reading.iban.slice(-4), reading.bic, sealColumn(db, "ap_invoices.reading_json", id, JSON.stringify(reading)), readBy, gl.account, gl.rule, AP_COST_CENTRE, status, JSON.stringify(findings), now.toISOString(), now.toISOString(),
      periodOf(checkText), checkText && !partly ? JSON.stringify(itemLines(checkText)) : null, checkText ? parseApFallback(checkText).issue_date : null,
      kind === "credit_note" ? cleanText(peppol?.invoice.credits ?? creditedInvoiceNo(checkText), 80) || null : null);
  // Whether plain code read the same as what is filed: what is paid by itself has to (./ownReading.ts). A scan has no text of its own, so never.
  noteOwnReading(db, sha, { ...reading, doc_kind: kind, read_by: readBy, reading }, scan ? "" : text, !!peppol);
  // P13-011: an invoice naming one open purchase order of its supplier draws on what was received, once. In the same
  // synchronous step as the last checks above (no await between them), so two invoices arriving together cannot both
  // be checked against the same receipt: the second is checked after the first has drawn on it.
  if (kind === "invoice") linkInvoiceToOrder(db, id, reading.vendor, checkText, reading.total, reading.currency, now);
  audit(db, "system", "ap.received", id, {
    doc_sha256: sha, filename: doc.filename.slice(0, 200), source: doc.source, doc_kind: kind, classified_by: cls.by, read_by: readBy, vendor: reading.vendor, invoice_no: reading.invoice_no,
    total: reading.total, currency: reading.currency, status, findings: findings.map((x) => ({ code: x.code, level: x.level })) as unknown as Json,
    // From taking it in until its state was known, by a clock that runs; this row's own time is when it came in.
    ms: since(began),
    // The second row of one invoice, which arrived once: whoever lists or counts what came in leaves it out.
    ...(again ? { read_again: true } : {}),
    // A practice invoice Purser made for a pilot (host.ts ingest): the console opens no "new invoice by e-mail" card for it.
    ...(doc.meta?.practice === "yes" || doc.meta?.read_task === "engine.practice" ? { practice: true } : {}),
  }, now);
  if (scan) {
    db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
      .run(id, sha, scan.agreed ? 1 : 0, JSON.stringify(scan.differ), boxesJson(db, sha, scan.boxes, scan.name), scan.readings, scan.model, now.toISOString(), scan.transcription == null ? null : sealLedgerText(db, scan.transcription, transcriptionAad(sha)));
  }
  if (agent) recordChecked(db, id, agent.out, status, now);
  if (said) recordEnded(db, id, said, now);
  await checkpoint("ap.ingest:stored");
  if (needsNote({ status, findings })) { if (deps.notes) reviewNoteBehind(db, deps.reader, id, deps.notes, now); else await writeReviewNote(db, deps.reader, id, now); }
  const inv = apInvoice(db, id)!;
  // The early answer is the Coder's only when the invoice is still the one it started on (the same id).
  await book(db, { ...deps, ...(early && inv.id === earlyId ? { early } : {}) }, inv, checkText);
  // An early run is waited for either way, so its calls are counted within this action.
  if (early) await early;
  // 24 Dec 2026: the bill a credit note names is checked again now (creditedBills).
  await recheckUnsent(db, deps, creditedBills(db, inv));
  // Round 7: the same number and total as another supplier's invoice (an invoice clone, src/ap/checkerCore.ts). That
  // other one is checked again now, so it is held too while it is not yet paid or filed (recheck takes ready, held and
  // waiting-for-supplier invoices only): the fraudster's copy may be the one that came first.
  const clones = [...new Set(findings.filter((x) => x.other_supplier && x.of).map((x) => x.of!))];
  if (clones.length) {
    audit(db, "system", "ap.clone_matched", id, { invoice_id: id, others: clones }, now);
    // Second review B3: one already filed for payment is past the inbox's checks. A payment waiting for the CFO or
    // approved and not begun is held where the execution guard reads it (src/policy/cloneHold.ts); one under way is
    // left alone and audited, never cancelled blind.
    holdFiledClones(db, id, findings, now);
    await recheckUnsent(db, deps, clones);
    // One that was filed, or marked with its own lost payment (./lostLink.ts), while it was checked was skipped there: held now.
    holdFiledClones(db, id, apInvoice(db, id)?.findings ?? [], now);
  }
  return { kind: "invoice", invoice: apInvoice(db, id) ?? inv };
}

/**
 * A reminder is never paid on its own: one that matches an invoice on file is blocked as its copy; one that matches none
 * goes to a person (red team D). Asked again on every check: the invoice it matched may be gone.
 */
function reminderFinding(findings: readonly Finding[]): Finding {
  // Only beside a finding that blocks: a pair that may be the same is a person's to clear, and the reminder still stands.
  return findings.some((x) => (x.code === "duplicate" || x.code === "possible_duplicate") && x.level === "block")
    ? { code: "reminder", level: "warn", detail: "a payment reminder for an invoice on file: it is never paid twice" }
    : { code: "reminder", level: "review", detail: "a payment reminder: a person finds the invoice it is about; a reminder is never paid on its own" };
}

/** A receipt by its own name, whatever the model's label: what it asks for was paid, and no look makes it payable. */
const OWN_RECEIPT: Finding = { code: "receipt", level: "review", detail: "a receipt by its own words (whatever the model's label), for a payment already made: nothing to pay; a person files it" };

/** What the document says came in of the total. Its amount only where every such line says one; the page reads it out of these words (src/ui/i18n.ts finding). */
const receivedDetail = (cents: number | null, currency: string): string =>
  `the document says that ${cents !== null && currency ? `${currency} ${fromCents(cents)}` : "a payment"} already came in: a person checks that the total is still the whole amount to pay, because Purser pays the total`;

/**
 * 24 Dec 2026: an invoice that only mentions a reminder, a credit note or a receipt ("bij te late betaling sturen wij een
 * herinnering"). It is not one by its own name nor by the model, so a person reads it, and their passkey can end the hold
 * (src/lib/holdClear.ts). `byRules`: no model labelled it, so the mention of a receipt counts too; "payable on receipt" is
 * ordinary. A payment that came in ("Betaling ontvangen € 50,00") counts always, with its amount: Purser would pay the printed
 * total, so a person checks what is still owed. `currency`: the invoice's own. `of`: the finding that already says more.
 */
function mentions(s: RuleSignals, byRules: boolean, currency: string): { of: string; finding: Finding }[] {
  return [
    ...(s.credit_note === "mention" ? [{ of: "credit_note", finding: { code: "credit_words", level: "review" as const, detail: "the document mentions a credit note: a person checks that this is an invoice before anything is paid" } }] : []),
    ...(s.reminder === "mention" ? [{ of: "reminder", finding: { code: "reminder_words", level: "review" as const, detail: "the document mentions a reminder: a person checks that this is the invoice itself before anything is paid" } }] : []),
    ...((byRules || s.received) && s.receipt === "mention" ? [{ of: "receipt", finding: { code: "receipt_words", level: "review" as const, detail: s.received ? receivedDetail(s.received.cents, currency) : "the document mentions a receipt: a person checks that this invoice is still to be paid" } }] : []),
  ];
}

/**
 * Every invoice a clone finding of `id` names that is filed for payment gets a hold (src/policy/cloneHold.ts): all of
 * them, not only the first (third review F6). Asked after a new invoice is filed and after every check again.
 */
function holdFiledClones(db: DB, id: string, findings: readonly Finding[], now: Date): void {
  for (const other of new Set(findings.filter((x) => x.other_supplier && x.of).map((x) => x.of!))) {
    const o = apInvoice(db, other);
    if (o?.status === "waiting_cfo") placeCloneHold(db, { invoiceId: other, otherInvoiceId: id, proposalId: o.proposal_id }, now);
  }
}

/**
 * An invoice's findings, with the one that its supplier collects it where only its notice says so: one that came while a
 * payment was under way was kept with the document and never became a finding, so a person had nothing to release.
 */
export function withDebit(db: DB, inv: ApInvoiceRow, held?: readonly Held[]): Finding[] {
  if (inv.findings.some((f) => f.code === DIRECT_DEBIT && f.level === "review") || !(held ? held.some((h) => h.id === inv.id) : debitHeld(db, inv.id))) return inv.findings;
  const kept = collectsOf(db, inv.doc_sha256);
  return kept ? [...inv.findings.filter((f) => f.code !== DIRECT_DEBIT), { code: DIRECT_DEBIT, level: "review", detail: `${debitDetail(kept)}; a person reads it before anything is paid` }] : inv.findings;
}

/**
 * A mail that says the supplier collects a bill already on file: kept with its document, and the bill is held where it
 * is, also when a person released it before this mail came. Before it is filed for payment it goes back to a person; filed or signed, the execution guard refuses it
 * (src/policy/debitHold.ts) and its finding says why; once its payment went out it is left alone, on record for a person.
 */
async function supplierCollects(db: DB, deps: InboxDeps, id: string, docSha: string, c: Collects, message: string, now: Date): Promise<void> {
  if (noteCollects(db, docSha, c, message, now)) await holdCollected(db, deps, id, c, now);
}

/** Holds the bill of a notice that is on record, where it is now. */
async function holdCollected(db: DB, deps: InboxDeps, id: string, c: Collects, now: Date): Promise<void> {
  const inv = apInvoice(db, id);
  if (!inv || !debitHeld(db, id)) return;
  if (inv.status === "paid" || (inv.status === "waiting_cfo" && !nothingSent(db, inv))) {
    audit(db, "system", "ap.direct_debit_after_payment", id, { invoice_id: id, proposal_id: inv.proposal_id, why: "its payment was under way or over when the notice came: a person asks the supplier not to collect it, or for the money back" }, now);
    return;
  }
  audit(db, "system", "ap.direct_debit_held", id, { invoice_id: id, proposal_id: inv.proposal_id, from: c.from }, now);
  if (inv.status === "waiting_cfo") {
    setStatus(db, id, inv.status, "system", { findings: [...inv.findings.filter((f) => f.code !== DIRECT_DEBIT), { code: DIRECT_DEBIT, level: "review", detail: `${debitDetail(c)}; a person reads it before anything is paid` }] }, now);
  } else await recheck(db, deps, [id]);
}

/**
 * The same bill again, in a mail that names another account or speaks to a machine (./mailWords.ts): on record with the
 * document, and the bill goes back to a person where nothing was filed for it yet. One that waits for the CFO shows it
 * beside what they sign, and is not held; one already paid is only on record.
 */
async function mailWarns(db: DB, deps: InboxDeps, id: string | undefined, docSha: string, w: MailWarning | null | undefined, now: Date): Promise<void> {
  if (!addMailWarning(db, docSha, markedMail(db, w), now) || !id) return;
  const inv = apInvoice(db, id);
  if (!inv || inv.status === "paid" || inv.status === "rejected") return;
  if (inv.status !== "waiting_cfo") { await recheck(db, deps, [id]); return; }
  const says = mailFindings(markedMail(db, mailWarningOf(db, docSha)!), inv.reading.iban ? accountMark(db, ibanSha(inv.reading.iban)) : null).map((m): Finding => ({ ...m, level: "review" }));
  if (says.length) setStatus(db, id, inv.status, "system", { findings: [...inv.findings.filter((f) => !says.some((m) => m.code === f.code && m.detail === f.detail)), ...says] }, now);
}

/** The same document sent again, and now a person's device says that its PDF holds hidden text: kept with it, and the invoice waits for a person. It never takes such a word away. */
async function deviceWarns(db: DB, deps: InboxDeps, id: string | undefined, docSha: string, seen: string | undefined, now: Date): Promise<void> {
  const row = seen ? db.prepare("SELECT meta_json FROM ap_documents WHERE sha256 = ?").get(docSha) as { meta_json: string } | undefined : undefined;
  if (!seen || !row) return;
  const meta = JSON.parse(row.meta_json) as Record<string, string>, had = (meta.seen_on_device ?? "").split(",").filter(Boolean), all = [...new Set([...had, ...seen.split(",")])];
  if (all.length === had.length) return;
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ ...meta, seen_on_device: all.join(",").slice(0, 200) }), docSha);
  const inv = id ? apInvoice(db, id) : null, said = deviceFindings({ seen_on_device: all.join(",") });
  if (!inv || !said.length || inv.status === "paid" || inv.status === "rejected") return;
  if (inv.status !== "waiting_cfo") { await recheck(db, deps, [inv.id]); return; }
  setStatus(db, inv.id, inv.status, "system", { findings: [...inv.findings.filter((f) => !said.some((x) => x.code === f.code && x.detail === f.detail)), ...said] }, now);
}

/** Whether nothing of this invoice's payment went out: no proposal, or one that never began (never EXECUTING, EXECUTED, FAILED). */
export function nothingSent(db: DB, inv: ApInvoiceRow): boolean {
  if (!inv.proposal_id) return true;
  const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(inv.proposal_id) as { status: string } | undefined;
  return !p || (!["EXECUTING", "EXECUTED", "FAILED"].includes(p.status) && !payoutUnderWay(db, inv.proposal_id));
}

/**
 * Checks these invoices again, leaving out one whose payment went out (third review F6): an invoice waiting for a person
 * after its payout failed once sent never goes back to ready through a clone's release or rejection.
 */
export function recheckUnsent(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "claude" | "coder" | "agents" | "notes"> & { reader?: Asker }, ids: readonly string[], opts: { byAlarm?: true } = {}): Promise<ApInvoiceRow[]> {
  const unsent = [...new Set(ids)].filter((x) => { const i = apInvoice(db, x); return !!i && nothingSent(db, i); });
  return unsent.length ? recheck(db, deps, unsent, opts) : Promise.resolve([]);
}

/**
 * After holds ended (third review F2, F3): a payment the CFO signed before the match was known no longer runs on that
 * signature (NEEDS_REAPPROVAL: the CFO signs again, once the invoice is filed again), and the held invoices are checked
 * again, so one that went back to a person after its payment expired is not left stuck. The same for a payment that
 * failed before anything of it could reach the bank; one that may be there stays open, to be looked up and adopted.
 */
async function endedHolds(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, ended: readonly CloneHold[], now: Date): Promise<void> {
  for (const h of ended) {
    const inv = apInvoice(db, h.invoice_id);
    for (const pid of new Set([inv?.proposal_id, h.proposal_id].filter((x): x is string => !!x))) {
      const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(pid) as { status: string } | undefined;
      if (p?.status === "APPROVED" || (p?.status === "FAILED" && !outsideRecord(db, pid))) closeAsStale(db, pid, { error: `the hold ${h.hold_id} (a possible copy of ${h.other_invoice_id}) ended after this was signed: the CFO signs it again with the match known` }, {}, now);
    }
  }
  await recheckUnsent(db, deps, ended.map((h) => h.invoice_id));
}

/** A plain decimal in cents, or null: compared, never booked or paid. */
const centsOf = (s: string): number | null => { try { return s ? toCents(s) : null; } catch { return null; } };
/**
 * Whether an e-invoice is the bill that a PDF of the same mail was read as: the same kind, number, currency and total, no
 * other account, and the same supplier by its account, its VAT number or its name. Anything else is another document: it is
 * filed too, and the checks compare the two as they compare any two bills.
 */
function sameBill(inv: ApInvoiceRow, e: StructuredResult): boolean {
  const a = inv.reading, b = e.reading, both = (x: string, y: string) => !!x && !!y && x === y;
  const total = centsOf(a.total);
  if (inv.doc_kind !== e.invoice.kind || !a.invoice_no || !sameInvoiceNo(a.invoice_no, b.invoice_no) || !both(a.currency, b.currency) || total === null || total !== centsOf(b.total)) return false;
  if (a.iban && b.iban ? a.iban !== b.iban : a.account_number && b.account_number && a.account_number !== b.account_number) return false;
  return both(a.iban, b.iban) || both(a.vat_id, b.vat_id) || sameName(a.vendor, b.vendor);
}

/** The bill says that only the e-invoice beside it names an account: kept once with its document, and checked again where it waits. */
async function tellAccount(db: DB, deps: InboxDeps, bill: ApInvoiceRow, e: StructuredResult): Promise<void> {
  const meta = keptMeta(db, null, bill.doc_sha256);
  if (bill.reading.iban || bill.reading.account_number || !(e.reading.iban || e.reading.account_number) || meta.einvoice_account) return;
  db.prepare("UPDATE ap_documents SET meta_json = ? WHERE sha256 = ?").run(JSON.stringify({ ...meta, einvoice_account: "yes" }), bill.doc_sha256);
  await recheckUnsent(db, { ...deps, agents: false }, [bill.id]);
}

/**
 * Raw e-mail bytes (a saved .eml, or a mailbox poller): each PDF attached is filed, with the sender and subject, and then
 * each e-invoice (30 Dec 2026), read and checked as the upload of the same file. One that is the bill of a PDF in the same
 * mail is not filed again: there is one invoice, read from the page a person sees. What the
 * malware scan refused is thrown once the others are filed: always while the virus check does not answer, so the mail is
 * taken in again later, and otherwise when nothing of the mail was filed, so whoever sent it is told why.
 */
export async function ingestEmail(db: DB, deps: InboxDeps, raw: Buffer, meta: Record<string, string> = {}, source: Source = "email", opts: { mailAuth?: MailAuthOptions; /** Filled with what was not filed. */ left?: LeftOut[]; /** Filled with how many other files were attached. */ beside?: number } = {}): Promise<IngestResult[]> {
  const mail = parseEml(raw);
  // Files it brought that are no invoice here: what is never opened, and below each e-invoice that is not read as one.
  opts.beside = mail.beside;
  // Who sent it (src/lib/mailAuth.ts): the receiving server's SPF, DKIM and DMARC results, recorded on each document it
  // files; a fail holds the invoice for a person (senderFinding), a pass lowers nothing. A verdict the caller already
  // read (Purser Cloud's Worker, from Cloudflare's results: sender_auth) is kept as it is.
  const auth = meta.sender_auth !== undefined ? { mail_auth: meta.sender_auth } : mailAuthRecord(raw, opts.mailAuth ?? mailAuthOptions());
  const results: IngestResult[] = [];
  const taken = mail.attachments.slice(0, MAX_EMAIL_ATTACHMENTS);
  // The audit rows (which go to Purser Cloud) name the sender by the domain only; the document's own record keeps the
  // whole sender, on the runner (ap_documents.meta_json). Nothing reads the sender back from the audit.
  const sender = senderDomain(mail.from);
  if (mail.attachments.length > taken.length || mail.cut) {
    audit(db, "system", "ap.email_attachments_capped", null, { attached: mail.attachments.length, filed: taken.length, ...(mail.cut ? { more_parts: true } : {}), from: sender, subject: mail.subject.slice(0, 200) });
  }
  let stopped: { error: unknown; away: boolean } | null = null;
  // An e-invoice beside the PDF (UBL or CII) that says the supplier collects speaks for the bill of this mail.
  const code = attachedDebit(mail.xml), says = mailSays(mail.from, mail.subject, mail.text);
  /** What is kept of the mail with each document it files: its sender as the whole line says it, and the line to show. */
  const about = {
    source, mail: says, ...(mail.message_id ? { message: mail.message_id } : {}),
    meta: { ...auth, ...meta, from: mail.from.slice(0, KEPT_LINE), from_address: senderAddressOf(raw), subject: mail.subject.slice(0, 200), date: mail.date.slice(0, 80), ...(mail.message_id ? { message_id: mail.message_id.slice(0, 200) } : {}) },
  };
  mail.attachments.slice(taken.length).forEach((_, i) => opts.left?.push({ n: taken.length + i + 1, why: "too_many" }));
  for (const [i, a] of taken.entries()) {
    // One bad attachment does not stop the others: each refusal is recorded with its reason.
    try {
      results.push(await ingestDocument(db, deps, {
        ...about, bytes: a.bytes, filename: a.filename, mime: a.mime, ...(code ? { collects: { from: "einvoice" as const, says: code } } : {}),
        // The same mail tried again after its first try was stopped: what it had filed gets its invoice now.
      }, 1, { resumeUnread: true }));
    } catch (e) {
      // The place it is kept in has no key now (22 Dec 2026): not a refusal of the attachment, the whole e-mail is taken again later.
      if (e instanceof DocUnopenable) throw e;
      const why = fileRefusal((e as Error).message);
      if (why && !stopped?.away) stopped = { error: e, away: why === "away" };
      opts.left?.push({ n: i + 1, why: whyLeft((e as Error).message, a.filename) });
      audit(db, "system", "ap.attachment_refused", null, { filename: a.filename.slice(0, 200), reason: (e as Error).message.slice(0, 300), from: sender });
    }
  }
  // The e-invoices (UBL, or KSeF's own) after the PDFs, within the same number a mail may file. Other XML is no invoice and
  // stays among the files that are not looked at; an e-invoice that can't be read is on record, and told where nothing was filed.
  const bills = results.map((r) => (r.kind === "invoice" ? r.invoice : r.kind === "duplicate_document" && r.invoice_id ? apInvoice(db, r.invoice_id) : null)).filter((x): x is ApInvoiceRow => !!x);
  for (const [i, a] of mail.xml.entries()) {
    if (!looksLikeXml(a.bytes)) { opts.beside++; continue; }
    const n = mail.attachments.length + i + 1, name = a.filename;
    const refused = (e: Error, why = whyLeft(e.message, name)) => {
      if (!results.length) opts.left?.push({ n, why });
      opts.beside = (opts.beside ?? 0) + 1;
      audit(db, "system", "ap.attachment_refused", null, { filename: name.slice(0, 200), reason: e.message.slice(0, 300), from: sender });
    };
    let read: StructuredResult;
    try {
      if (a.bytes.length > MAX_DOCUMENT_BYTES) throw new Error(`${name} is larger than ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB; nothing was filed`);
      read = receiveStructured(a.bytes, { filed: true });
    } catch (e) {
      if (!(e instanceof PeppolRefused && e.code === "not_structured")) refused(e as Error, e instanceof PeppolRefused ? "not_invoice" : undefined);
      else opts.beside++;
      continue;
    }
    const same = bills.find((x) => sameBill(x, read));
    if (same) { audit(db, "system", "ap.einvoice_beside_pdf", same.id, { invoice_id: same.id, doc_sha256: same.doc_sha256, einvoice_sha256: createHash("sha256").update(a.bytes).digest("hex"), from: sender }); await tellAccount(db, deps, same, read); continue; }
    if (taken.length + i >= MAX_EMAIL_ATTACHMENTS) { opts.left?.push({ n, why: "too_many" }); continue; }
    try {
      const r = await ingestDocument(db, deps, { ...about, bytes: a.bytes, filename: name, mime: a.mime }, 1, { resumeUnread: true });
      results.push(r);
      const of = r.kind === "invoice" ? r.invoice : r.kind === "duplicate_document" && r.invoice_id ? apInvoice(db, r.invoice_id) : null;
      if (of) bills.push(of);
    } catch (e) {
      if (e instanceof DocUnopenable) throw e;
      const why = fileRefusal((e as Error).message);
      if (why && !stopped?.away) stopped = { error: e, away: why === "away" };
      refused(e as Error);
    }
  }
  // An invoice in a Word file or a zip is not opened, and not lost without a word: kept apart, for a person to see.
  for (const a of mail.closed) quarantineFile(db, deps.dir, { bytes: a.bytes, filename: a.filename, source, sender: mail.from, finding: `an attachment Purser never opens: ${CLOSED_FORMATS[a.format].en}`, rowOnly: deps.keepsRefused === false }, (deps.now ?? (() => new Date()))());
  if (results.length === 0) audit(db, "system", "ap.email_without_pdf", null, { from: sender, subject: mail.subject.slice(0, 200) });
  if (stopped && (stopped.away || results.length === 0)) throw stopped.error;
  return results;
}

/**
 * Books an invoice's accrual once it is checked clean (sinks see each invoice once: on its first bookable status).
 * With KIT11_AP_AGENTS=on the Coder agent codes the invoice first, and the accrual is booked from that coding.
 */
async function book(db: DB, deps: Pick<InboxDeps, "sink" | "now" | "coder" | "agents"> & { early?: Promise<CoderAnswer> }, inv: ApInvoiceRow, text?: string): Promise<void> {
  if (!bookable(inv)) return;
  const coded = await ensureCoded(db, inv, { text, client: deps.coder, now: deps.now, ...(deps.agents !== undefined ? { env: { KIT11_AP_AGENTS: deps.agents ? "on" : "off" } } : {}), ...(deps.early ? { early: deps.early } : {}) });
  await checkpoint("ap.book:coded");
  await pushOnce(db, deps.sink, "accrual", accrualEntries(coded), coded, (deps.now ?? (() => new Date()))());
  await checkpoint("ap.book:booked");
}

/** The accrual of a bookable invoice, coded first with the agents on: what ingestDocument does last (the autopilot calls it after a restart). */
export const bookAccrual = book;

/** The states an invoice is checked again in: not filed for payment, paid or rejected. */
const RECHECKED = new Set<string>(["needs_vendor", "needs_review", "blocked", "ready"]);
/**
 * Checks again the invoices waiting for a supplier (after one was added) and any the caller names. An invoice already
 * on its way to payment, paid or rejected is never re-checked.
 * `supplierAdded`: the supplier the CFO's approval has just put on file, when that is why they are checked. Only then may
 * Claude's answer end what it said against that supplier's bill before (./checkerAgent.ts standingWords): every other
 * check may have been started by a document that came in.
 */
export async function recheck(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "claude" | "coder" | "agents" | "notes"> & { reader?: Asker }, ids?: string[], opts: { byAlarm?: true; supplierAdded?: string; /** A sandbox company's own bill, by code alone (./ownBills.ts): its note stays while nothing changed. */ ownBill?: true } = {}): Promise<ApInvoiceRow[]> {
  const now = (deps.now ?? (() => new Date()))();
  // A bill whose payment was filed and never linked is marked with it first: its own payment is not another bill's.
  const ready = (ids ?? []).filter((id) => { const x = apInvoice(db, id); return x?.status === "ready" && !x.proposal_id; });
  if (ready.length) await relinkLost(db, now, ready);
  const targets = ids ? ids.map((id) => apInvoice(db, id)).filter((x): x is ApInvoiceRow => x !== null) : apInvoices(db, { status: "needs_vendor" });
  const out: ApInvoiceRow[] = [], links = anyConflict(db) ? copyLinks(db) : null;
  for (const target of targets) {
    let inv = target;
    if (!RECHECKED.has(inv.status)) continue;
    if (!["invoice", "credit_note", "reminder"].includes(inv.doc_kind)) continue;
    // What was read of it, or what a person corrected of it, does not open now: it stays as it was, and paying it is refused.
    if (inv.unopened) { out.push(inv); continue; }
    // The bank held a transfer for this bill that is not on record: a second look at the document does not make it payable.
    if (links && familyConflict(db, [inv.id], undefined, links)) { out.push(inv); continue; }
    const doc = db.prepare("SELECT path, text_chars, mime FROM ap_documents WHERE sha256 = ?").get(inv.doc_sha256) as { path: string; text_chars: number; mime: string };
    let text: string;
    let peppol: Pick<StructuredResult, "findings" | "collects" | "invoice" | "inside"> | null = null;
    let hidden: HiddenText[] = [];
    let layered = false, unchecked = false, whole: string | undefined;
    /** The amounts were read and the rest of the words is not: why. `gone`: none of its words are read any more. */
    let partly: Finding | null = null, gone = false;
    try {
      // An e-invoice's fields and what its rules say are in its XML, also where none of its words were kept as read.
      const xml = doc.mime === "application/xml";
      const d: Awaited<ReturnType<typeof documentText>> = doc.text_chars || xml ? await documentText(readDoc(db, doc.path), db) : { text: "", peppol: null };
      text = d.text; peppol = d.peppol; hidden = d.hidden ?? []; layered = d.layered === true; unchecked = d.unchecked === true && !!d.text; whole = d.whole;
      if (d.long) partly = notReadInFull(d.long);
      // The checks stopped on its words when it came in: they are not run on them again.
      else if (xml && !doc.text_chars) { text = ""; partly = asHeld(inv.findings).find((f) => f.code === NOT_READ_IN_FULL) ?? stoppedOn("needs a person: the checks did not finish on it"); }
    } catch (e) {
      // Kept encrypted and it does not open (22 Dec 2026): not checked on an empty text; what it was held for stays, and paying it is refused (src/ap/pay.ts).
      // It may open again later, so what the ledger alone knows against it holds it now (24 Dec 2026, recheckUnread).
      if (e instanceof DocUnopenable) { out.push(await recheckUnread(db, inv, now, { wasRead: false, byAlarm: false })); continue; }
      text = "";
      // Past what the checks read: held, also where an earlier check without the bounds had found it ready. What was read
      // of it then is checked as always, and a person reads the rest.
      if (e instanceof TextNotInFull) { partly = notReadInFull(e.why); gone = true; }
      // Nor is a corrected one whose text was read before and is not now: what only its own words say would be over.
      else if (wasCorrected(db, inv.id)) { out.push(await recheckUnread(db, inv, now, { wasRead: false, byAlarm: false })); continue; }
    }
    // The document was read in another thread. A person or a payment may have moved the invoice meanwhile: it is left as it
    // is. One that is where it was is checked as it stands now: a person may have corrected what was read.
    const current = apInvoice(db, inv.id);
    if (!current || current.unopened || current.status !== inv.status || current.proposal_id !== inv.proposal_id) { out.push(current ?? inv); continue; }
    inv = current;
    // A scan has no text: it is checked again on its stored reading, with its scan finding as read.
    const scanned = text ? undefined : (db.prepare("SELECT agreed, differ_json, readings, doc_sha256, transcription FROM ap_scan_readings WHERE invoice_id = ?").get(inv.id) as { agreed: number; differ_json: string; readings: number; doc_sha256: string; transcription: string | null } | undefined);
    try { if (scanned) scanned.transcription = readTranscription(db, scanned); } catch (e) { if (e instanceof DocUnopenable) { out.push(await recheckUnread(db, inv, now, { wasRead: false, byAlarm: false })); continue; } throw e; }
    // A document nobody could read, typed by a person (src/ap/correct.ts), is checked on what was typed.
    const fixed = correctionOf(db, inv.id);
    if (!text && !scanned && !fixed && !partly) { out.push(await recheckUnread(db, inv, now, { wasRead: !!doc.text_chars, byAlarm: opts.byAlarm === true })); continue; }
    // One filed before the e-invoice's code was kept with its document (22 Dec 2026).
    if (peppol?.collects) keepCollects(db, inv.doc_sha256, { from: "einvoice", says: peppol.collects });
    if (text) noteDiscount(db, inv.doc_sha256, text);
    // What a person cleared (./holdClearance.ts) is a hold again before this check, and a note after it if it still fits.
    let before = asHeld(inv.findings), clearance = standingClearance(db, inv);
    const content = contentSha256(inv);
    forgetChangedPairs(db, inv, content);
    // A scan is checked on its transcription (red team 6); one read before transcriptions has none and needs a person.
    const codeChecks = (): CodeChecks => {
      const on = scanned ? scanned.transcription ?? "" : text, about = { docSha: inv.doc_sha256, now, selfId: inv.id, copyOf: sameSupplierCopies(inv.findings), ...(partly ? { notInFull: true as const } : {}), ...(peppol ? { itemNotes: peppol.invoice.itemNotes } : {}) };
      const c = invoiceCase(db, inv.reading, on, about);
      const says = whole && text ? saidWhole(db, inv.reading, text, whole, about, namedByRules(inv.classified_by)) : [];
      // Corrected by a person: held for one, and what the first reading was held for as a copy or another account stays.
      const findings = fixed ? withCorrection(db, inv, fixed, codeFindings(c), firstRead(fixed).flatMap((r) => codeFindings(invoiceCase(db, r, on, { ...about, asFirstRead: true }))), typedWithThisAccount(fixed).flatMap((r) => codeFindings(invoiceCase(db, r, on, { ...about, asFirstRead: true })))) : [...codeFindings(c)];
      // A credit note that held this bill holds it until an owner's passkey ends that, whatever became of the note.
      findings.push(...keptCredits(db, inv.id, before, findings, moneyForPeople(inv.reading.currency, inv.reading.total)));
      // A document a canary was found in (src/policy/canary.ts) stays blocked on every check.
      if (!findings.some((x) => x.code === CANARY_FINDING) && canaryTrippedFor(db, inv.doc_sha256)) {
        findings.unshift({ code: CANARY_FINDING, level: "block", detail: "a canary account (one no real supplier has) was found in this document or carried by an agent deciding on it: nothing from it is paid, a person looks" });
      }
      // A Peppol invoice keeps its rule findings on every check (src/ap/peppol.ts).
      if (peppol) for (const f of peppol.findings) if (!(partly && f.code === LONG_LINE) && !findings.some((x) => x.code === f.code && x.detail === f.detail)) findings.push(f);
      const inside = peppol?.inside ? pdfInside(db, inv.doc_sha256, peppol.inside, before) : null;
      if (inside && !findings.some((x) => x.code === inside.code && x.of === inside.of)) findings.push(inside);
      const order = inv.doc_kind === "invoice" ? orderFinding(c) : null;
      // 1 Jan 2027: closing an order lets no bill go that waited for it. It is held for that instead, until a person ends it.
      const stopped = order?.level === "review", waits = stopped || before.some((x) => x.level === "review" && (x.code === "amount_not_expected" || x.code === ORDER_CLOSED));
      const shut = inv.doc_kind === "invoice" && (waits || waitedBefore(db, inv.id)) ? closedWhileHeld(db, inv, on, { holds: stopped, waits, was: before.find((x) => x.code === ORDER_CLOSED && x.level === "review")?.po_no }) : null;
      const closed = shut ?? (inv.doc_kind === "invoice" && !order ? closedNote(db, inv, on) : null);
      if (closed) findings.push(closed);
      if (order && !(shut && stopped) && !findings.some((x) => x.code === order.code)) findings.push(order);
      if (partly) findings.push(partly);
      if (gone) for (const f of before) if (FROM_WORDS.has(f.code) && !findings.some((x) => x.code === f.code && (x.detail === f.detail || f.code === DIRECT_DEBIT))) findings.push(f);
      if (scanned) findings.push(scanFindingAgain({ agreed: scanned.agreed === 1 && !!scanned.transcription, differ: JSON.parse(scanned.differ_json) as string[], readings: scanned.readings }, before));
      // Who sent it does not change on a second look: an unverified sender stays a hold.
      const sent = before.find((x) => x.code === "sender_unverified");
      if (sent) findings.push(sent);
      const byFlow = flowFinding(keptMeta(db, null, inv.doc_sha256));
      if (byFlow) findings.push(byFlow);
      // Nor that a person let in a file the scan could not check.
      const letThrough = releasedFinding(keptMeta(db, null, inv.doc_sha256));
      if (letThrough) findings.push(letThrough);
      // Nor what the person's own device found in the PDF its values are from.
      findings.push(...deviceFindings(keptMeta(db, null, inv.doc_sha256)));
      const elsewhere = einvoiceAccountFinding(keptMeta(db, null, inv.doc_sha256), inv.reading);
      if (elsewhere) findings.push(elsewhere);
      // Nor what Airwallex had for the payee when a payment of it was stopped (src/policy/payeeAtBank.ts): a person looks.
      // Nor that an owner gave its own-bank file back (src/ap/pay.ts): a second look by code never makes that payable again.
      // That no supplier's account could be read holds only as long as that lasts: it says nothing of this supplier.
      // After that it is a note that never leaves by itself: the approver signs this bill, whatever the limit to pay alone.
      const none = !!payeesUnreadable(db);
      findings.push(...before.filter((x) => x.code === PAYEE_AT_BANK || x.code === FILE_GIVEN_BACK || x.code === PAYEES_UNREADABLE)
        .map((x) => {
          if (x.code !== PAYEES_UNREADABLE) return x;
          // Its own payee was read since and is another account: that is the hold now, and it never leaves by itself.
          const now2 = x.payment ? payeeAtBankFinding(db, x.payment) : null;
          if (now2?.differs) return { code: now2.code, level: now2.level, detail: now2.detail };
          return !none && x.level === "review" ? { code: PAYEES_UNREADABLE, level: "warn" as const, detail: FREED_AFTER_UNREADABLE, ...(x.payment ? { payment: x.payment } : {}) } : x;
        }));
      // 21 Dec 2026: nor does who read it: a reading the parser made in place of Claude (src/ap/read.ts AiHold) stays a
      // hold on every check, so a second look never makes it payable on the parser's reading alone.
      for (const held of before.filter((x) => x.code === AI_HOLD_CODE.unavailable || x.code === AI_HOLD_CODE.refused)) findings.push(held);
      // Nor does how it was filed: a bill by its heading alone waits for a person on every check (./billWords.ts).
      const maybe = billWordsFinding(inv.classified_by);
      if (maybe) findings.push(maybe);
      // Text hidden on the page is in the document itself: found again on every check.
      const unseen = hiddenFinding(hidden, says);
      if (unseen) findings.push(unseen);
      const under = layeredFinding(layered);
      if (under) findings.push(under);
      const blind = uncheckedFinding(unchecked || weighHidden(hidden, says).doubt);
      if (blind) findings.push(blind);
      // What its words mention does not change either: held again on every check, until a person ends that (withClearance).
      for (const held of before.filter((x) => (WORDS_MENTIONED as readonly string[]).includes(x.code))) findings.push(held);
      // What the document is does not change on a second look (24 Dec 2026: these were put back after the status was decided,
      // so a real payment reminder became ready to pay, and its payment was filed).
      const credit = before.find((x) => x.code === "credit_note");
      if (credit && !findings.some((x) => x.code === "credit_note")) findings.push(credit);
      const receipt = before.find((x) => x.code === "receipt");
      if (receipt && !findings.some((x) => x.code === "receipt")) findings.push(receipt);
      if ((inv.doc_kind === "reminder" || before.some((x) => x.code === "reminder")) && !findings.some((x) => x.code === "reminder")) findings.push(reminderFinding(findings));
      // One filed before a line that says a payment came in was read (24 Dec 2026): held by it from now on.
      const came = text && inv.doc_kind === "invoice" ? ruleSignals(text) : null;
      if (came?.received && !findings.some((x) => x.code === "receipt" || x.code === "receipt_words")) findings.push(...(came.receipt === "title" ? [OWN_RECEIPT] : mentions({ ...came, reminder: null, credit_note: null }, false, inv.reading.currency).map((m) => m.finding)));
      // A scan's words are in its transcription: one filed before a rule existed is held by it from now on.
      if (scanned?.transcription) {
        const signals = ruleSignals(scanned.transcription);
        if (signals.credit_note === "title" && !findings.some((x) => x.code === "credit_note")) findings.push({ code: "credit_note", level: "review", detail: "a credit note by its own words on the page: nothing is paid; a person sets it against this supplier's next invoice" });
        if (signals.reminder === "title" && !findings.some((x) => x.code === "reminder")) findings.push({ code: "reminder", level: "review", detail: "a payment reminder by its own words on the page: a reminder is never paid on its own" });
        if (signals.receipt === "title" && !findings.some((x) => x.code === "receipt")) findings.push(OWN_RECEIPT);
        if (inv.doc_kind === "invoice") for (const m of mentions(signals, false, inv.reading.currency)) if (!findings.some((x) => x.code === m.of || x.code === m.finding.code)) findings.push(m.finding);
      }
      // A sandbox company's invoice with a real account stays blocked on every check (src/engine/host.ts puts the block there
      // as it is filed): a second look never makes it payable.
      // With it goes what it was compared with in this very step: later the engine can tell whether this check still stands
      // (./ownBills.ts).
      const real = realIbanOf(before);
      if (real) findings.push({ ...real, compared: comparedSha(db, inv, now) });
      // So does one with another account beside its test IBAN, for as long as the reading says so.
      const second = before.find((x) => x.code === SECOND_ACCOUNT_FINDING);
      if (second && besideInReading(inv.reading)) findings.push(second);
      const own = withClearance(findings, clearance, content), more = opinionFindings(db, inv.doc_sha256, on, own);
      return { c, findings: more.length ? withClearance([...findings, ...more], clearance, content) : own };
    };
    /** After a wait: whether the invoice went on meanwhile. If not, this check goes on from what is on it now. */
    const movedOn = (): boolean => {
      const fresh = apInvoice(db, inv.id);
      if (!fresh || !RECHECKED.has(fresh.status) || fresh.proposal_id !== inv.proposal_id || contentSha256(fresh) !== content) { out.push(fresh ?? inv); return true; }
      inv = fresh;
      before = asHeld(inv.findings);
      clearance = standingClearance(db, inv);
      return false;
    };
    // The second opinion on its words (./textOpinion.ts), where one is named, none is on record and nothing holds it, the Checker's own word included.
    const opinionOn = scanned ? scanned.transcription ?? "" : text;
    if (wantsOpinion(db, inv.doc_sha256, opinionOn, () => [...codeChecks().findings, ...before.filter((x) => x.code === CHECKER_HOLD || x.code === CHECKER_REJECT).map((x) => clearedBy(x, clearance, content))])) {
      await askTextOpinion(db, inv.doc_sha256, opinionOn, now);
      if (movedOn()) continue;
    }
    // KIT11_AP_AGENTS=on: the Checker agent decides again on the case as it stands now; code enforces it as on arrival.
    const ran = agentsFor(deps) ? await askChecker(db, deps, inv.doc_sha256, codeChecks(), inv.id, opts.supplierAdded && sameName(opts.supplierAdded, inv.vendor) ? "supplier_added" : undefined) : null;
    if (ran) {
      // While the agent worked the invoice may have been filed for payment, paid or rejected: then it is left as it is. A
      // correction by a person in that time was checked by itself, on what the agent did not see. Another check of the same
      // invoice may have finished: this one goes on from what that one left, so no word of either is lost.
      if (movedOn()) continue;
    }
    const wasBookable = bookable(inv);
    const checked = codeChecks();
    const agent = ran ? enforced(ran, checked) : null;
    // What Claude said against it stands, whoever checks now and whatever Claude says now: it may add a reason and takes
    // none away (standingWords says what does). A clearance of exactly that reason applies to it as to any other, but
    // not to one Claude gives again now.
    const said = standingWords(db, inv.id, agent?.out), words = said?.words ?? wordsOn(before), again = agent && !agent.out.reused ? agent.findings : [];
    const findings = withWords(checked.findings, words).map((x) => ((x.code === CHECKER_HOLD || x.code === CHECKER_REJECT) && !again.some((y) => y.code === x.code && y.detail === x.detail) ? clearedBy(x, clearance, content) : x));
    const settled = settleClearance(db, inv, clearance, content, findings, now), kept = [...settled.findings, ...(said?.ended.map((w) => endedNote(w, words.length > 0)) ?? [])];
    // The status is that of everything on the invoice (24 Dec 2026: a reminder kept its finding and was ready to pay all the same).
    const status = statusOf(kept);
    if (inv.doc_kind === "invoice" && kept.some((x) => x.code === "credit_note")) db.prepare("UPDATE ap_invoices SET doc_kind = 'credit_note' WHERE id = ?").run(inv.id);
    // P13-011: an invoice stored before its order existed draws on it once it is checked again. What it may ask and what it draws are about
    // the same order, so both are written in one step: nobody finds it ready on one order while it draws on another.
    const about = inv, next = db.transaction(() => {
      const n = setStatus(db, about.id, status, agent ? "checker" : "system", { findings: kept, reason: "checked again" }, now);
      if (about.doc_kind === "invoice" && !kept.some((x) => x.code === "credit_note")) linkInvoiceToOrder(db, about.id, about.vendor, scanned ? scanned.transcription ?? "" : text, about.total, about.currency, now);
      return n;
    })();
    if (agent) recordChecked(db, inv.id, agent.out, status, now);
    if (said) recordEnded(db, inv.id, said, now);
    if (!wasBookable) await book(db, deps, next, scanned ? scanned.transcription ?? "" : text);
    // Third review F6: a match found on a second look holds every filed invoice it names too.
    holdFiledClones(db, next.id, next.findings, now);
    const told = (f: readonly Finding[]) => JSON.stringify(f.map((x) => [x.code, x.level, x.detail]).sort());
    const same = opts.ownBill === true && !!inv.review_note && told(inv.findings) === told(next.findings);
    out.push(needsNote(next) && !same ? (deps.notes && deps.reader ? reviewNoteBehind(db, deps.reader, next.id, deps.notes, now) : await writeReviewNote(db, deps.reader, next.id, now)) : next);
  }
  return out;
}

/**
 * A person's correction of what was read (src/ap/correct.ts): refused in words with nothing changed, or stored beside what
 * was read, and every check run again on the new values. No agent is asked about it, and nothing of it is paid before a
 * person has looked (finding "corrected"). Throws at once on a refusal; the promise is the invoice as it stands after.
 */
export function correctReading(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; actor: string; note?: string; fields: CorrectionFields }): Promise<ApInvoiceRow> {
  const partners = storeCorrection(db, id, by, (deps.now ?? (() => new Date()))());
  // The invoices it was compared with are asked about again at once; what the Checker said of one stands (recheck).
  return recheck(db, { ...deps, agents: false }, [id, ...partners]).then(async (all) => {
    // A corrected credit note: the bill it names now is held at once, and the one it named before stays held.
    await recheckUnsent(db, { ...deps, agents: false }, creditedBills(db, { id }));
    return all.find((x) => x.id === id) ?? apInvoice(db, id)!;
  });
}

/**
 * An invoice checked again while its document cannot be read now (a busy isolate, a PDF that does not open). A match by
 * number, with another supplier's invoice or the same supplier's, and one already in the ledger, need only what was read
 * before and what is on file, so they are looked for all the same (joined review of 22 Dec, finding 29: the first of two
 * copies stayed ready to pay). So do a credit note that names it and an account another supplier denied (24 Dec 2026: a
 * credited bill stayed ready, and could be paid alone once its PDF opened again). A match by total only (twin_of) needs
 * the months it prints: that waits. It only ever holds: what was found before stays, also a match that is gone, because a
 * check that found it did not look further (a match by total is not looked for beside it). Held, it is checked again in full once its document can be read
 * (checkHeldAgain); `byAlarm`: this is that check, and its next time is set already.
 */
async function recheckUnread(db: DB, asked: ApInvoiceRow, now: Date, o: { wasRead: boolean; byAlarm: boolean }): Promise<ApInvoiceRow> {
  // Its document was tried in another thread first: one a person or a payment moved meanwhile is left as it is.
  const inv = apInvoice(db, asked.id);
  if (!inv || !RECHECKED.has(inv.status) || inv.proposal_id !== asked.proposal_id) return inv ?? asked;
  const found = codeFindings(invoiceCase(db, inv.reading, "", { docSha: inv.doc_sha256, now, selfId: inv.id, copyOf: sameSupplierCopies(inv.findings) }))
    .filter((x) => (x.code === "duplicate" || (x.code === "possible_duplicate" && !!x.of) || FROM_LEDGER.has(x.code)) && !inv.findings.some((y) => y.code === x.code && y.of === x.of));
  let next = inv;
  if (found.length) {
    const findings = [...inv.findings, ...found];
    next = setStatus(db, inv.id, statusOf(findings), "system", { findings, reason: "checked again on what was read before and what is on file; its document could not be read now" }, now);
    holdFiledClones(db, next.id, next.findings, now);
  }
  if (o.wasRead && !o.byAlarm) keepCheckAgain(db, next, 0, now);
  return apInvoice(db, inv.id) ?? next;
}

/**
 * A held invoice whose document could not be read when it was to be checked again, once more by itself (the cloud
 * engine's alarm, src/engine/host.ts readAgain), with every check. Its next time is on the record before the document is
 * opened (`keep`: on disk too), so one that takes the process with it still counts; three times at most.
 */
export async function checkHeldAgain(db: DB, deps: Pick<InboxDeps, "now" | "sink">, id: string, keep?: () => Promise<void>): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const inv = apInvoice(db, id), waits = checkWaits(inv);
  if (!inv || !waits) return;
  audit(db, "system", "ap.check_again", id, { doc_sha256: inv.doc_sha256, try: waits.tries + 1, of: READ_AGAIN_MS.length }, now);
  keepCheckAgain(db, inv, waits.tries + 1, now);
  await keep?.();
  await recheckUnsent(db, deps, [id], { byAlarm: true });
}

/**
 * A person's word that an invoice waiting as a possible duplicate (the same supplier and total as an earlier one, under
 * another number) is a new invoice: monthly rent, a subscription. Kept per pair in ap_duplicate_clearances and in the
 * audit log, then the invoice is checked again; every other check still applies. Only a person ("human") may do this,
 * and never for a match on the invoice number itself (a lookalike or re-punctuated number stays with the person who
 * rejects or pays it by hand). Throws before anything changes.
 *
 * `twins` (22 Dec 2026): the earlier (or later) invoices the person was shown beside this one. One clearing answers for
 * all of them, each pair recorded; a pair this invoice waits on that was not shown is not cleared and holds it still,
 * and a shown one it does not wait on refuses the whole clearing: what was on the screen is no longer what stands.
 */
export function clearPossibleDuplicate(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; note: string; actor: string; twins: readonly string[] }): Promise<ApInvoiceRow> {
  if (by.actor !== "human") throw new Error("only a person can say an invoice is not a duplicate; an agent cannot");
  const who = by.by.trim();
  const note = by.note.trim();
  if (!who || who.length > 100) throw new Error("say who checked it (at most 100 characters)");
  if (note.length < 10 || note.length > 500) throw new Error("say why it is a new invoice (10 to 500 characters), e.g. \"monthly rent for December\"");
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no invoice ${id}`);
  if (inv.status !== "needs_review") throw new Error(`${id} is ${inv.status.replace(/_/g, " ")}, not waiting for a person`);
  const possible = inv.findings.filter((x) => x.code === "possible_duplicate");
  if (possible.length === 0) throw new Error(`${id} is not waiting as a possible duplicate`);
  if (possible.some((x) => !x.twin_of)) throw new Error(`${id} matches an earlier invoice by its number, written differently: a number match is never cleared this way; a person rejects it or pays it by hand`);
  const now = (deps.now ?? (() => new Date()))();
  const stand = [...new Set(possible.map((x) => x.twin_of!))];
  const twins = [...new Set(by.twins)];
  if (!twins.length) throw new Error(`say which invoices ${id} was compared with: it waits on ${stand.join(", ")}`);
  const unknown = twins.filter((x) => !stand.includes(x));
  if (unknown.length) throw new Error(`${id} does not wait on ${unknown.map((x) => x.slice(0, 40)).join(", ")}: it waits on ${stand.join(", ")}; look at it again`);
  db.transaction(() => {
    for (const twin of twins) {
      db.prepare("INSERT OR IGNORE INTO ap_duplicate_clearances (invoice_id, twin_id, cleared_by, note, cleared_at) VALUES (?, ?, ?, ?, ?)").run(id, twin, who, note, now.toISOString());
    }
    audit(db, "human", "ap.duplicate_cleared", id, { by: who, note, twins }, now);
  })();
  return recheck(db, deps, [id]).then(([next]) => next ?? apInvoice(db, id)!);
}

/**
 * A person's word that two invoices of two suppliers with the same number and total are both genuine (second review
 * B2): checked with both suppliers on contacts already on file. Only a person ("human"); the pair is kept in
 * ap_duplicate_clearances both ways and in the audit log (ap.clone_released), any hold on either invoice's payment for
 * this pair ends (src/policy/cloneHold.ts), and both invoices are checked again; every other check still applies.
 */
export async function releaseCloneMatch(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, other: string, by: { by: string; note: string; actor: string }): Promise<ApInvoiceRow> {
  if (by.actor !== "human") {
    audit(db, "system", "ap.clone_release_refused", id, { actor: String(by.actor).slice(0, 40), other, why: "only a person releases a possible invoice clone" }, (deps.now ?? (() => new Date()))());
    throw new Error("only a person can release two invoices held as possible copies of each other; an agent cannot");
  }
  const who = by.by.trim();
  const note = by.note.trim();
  if (!who || who.length > 100) throw new Error("say who checked it (at most 100 characters)");
  if (note.length < 10 || note.length > 500) throw new Error("say how both were checked (10 to 500 characters), e.g. \"called both suppliers on the numbers in our contracts\"");
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no invoice ${id}`);
  const named = inv.findings.some((x) => x.other_supplier && x.of === other) || openCloneHolds(db, id).some((h) => h.other_invoice_id === other);
  if (!named) throw new Error(`${id} is not held as a possible copy of ${other}`);
  const now = (deps.now ?? (() => new Date()))();
  const ended = db.transaction((): CloneHold[] => {
    for (const [a, b] of [[id, other], [other, id]] as const) {
      db.prepare("INSERT OR IGNORE INTO ap_duplicate_clearances (invoice_id, twin_id, cleared_by, note, cleared_at) VALUES (?, ?, ?, ?, ?)").run(a, b, who, note, now.toISOString());
    }
    const out = releaseCloneHolds(db, { invoiceId: id, otherInvoiceId: other, by: who, how: `released by a person: ${note}` }, now);
    audit(db, "human", "ap.clone_released", id, { by: who, note, other }, now);
    return out;
  })();
  await endedHolds(db, deps, ended, now);
  await recheckUnsent(db, deps, [id, other]);
  return apInvoice(db, id)!;
}

/**
 * After an invoice is rejected (second review B2): it no longer copies anything, so the holds that name it end and the
 * invoices whose clone finding names it are checked again; so is one of the same supplier that was blocked or held as
 * its copy (joined review of 22 Dec, finding 49), which then goes to a person as a copy of a rejected invoice
 * (rejected_before), never back to ready by itself. Called by rejectApInvoice and syncPayments (src/ap/pay.ts).
 */
export async function afterCloneRejected(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, rejected: string, by: string): Promise<void> {
  const now = (deps.now ?? (() => new Date()))();
  const ended = releaseCloneHolds(db, { invoiceId: rejected, by, how: `${rejected} was rejected` }, now);
  await endedHolds(db, deps, ended, now);
  const naming = apInvoices(db, {}).filter((x) => x.id !== rejected && (x.findings.some((f) => f.other_supplier && f.of === rejected) || sameSupplierCopies(x.findings).includes(rejected))).map((x) => x.id);
  await recheckUnsent(db, deps, naming);
}

/**
 * A person's word, after reading them, that the words the screen flagged in an invoice (an instruction to its reader,
 * pressure: instructions_in_document, pressure_language) do not stop it (adversarial eval v2, 19 Nov: such an invoice
 * is held for a person, below the agent's limit too). Kept in the audit log; the invoice is checked again, every other
 * check still applies, and the words then send it to the CFO's Face ID: the agent never pays it alone. Only a person
 * ("human") may do this. Never for a bill its supplier says it collects: that is asked by itself, with the supplier's own
 * words (releaseDirectDebit), so nobody ends it while answering for other words. Throws before anything changes.
 */
export const releaseFlaggedWords = (db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; note: string; actor: string }): Promise<ApInvoiceRow> => releaseWords(db, deps, id, by, WORDS_FINDINGS.filter((c) => c !== DIRECT_DEBIT));

/**
 * The same for one thing alone: that the supplier collects this bill itself (22 Dec 2026, Purser Cloud's own way out of
 * that hold). `notice`: the place of the latest notice the person was shown (src/policy/debitHold.ts latestNotice, 0 for
 * the bill's own words); refused when another came since. Whatever else holds the invoice still holds it.
 */
export function releaseDirectDebit(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; note: string; actor: string; notice: number }): Promise<ApInvoiceRow> {
  if (latestNotice(db, id) !== by.notice) throw new Error(`another mail says the supplier collects ${id} since you were asked: look at it again`);
  return releaseWords(db, deps, id, by, [DIRECT_DEBIT]);
}

/**
 * What an owner is asked about a bill its supplier says it collects (22 Dec 2026): the supplier's words as the checks
 * quote them, and the latest notice they came with ("N-0": the bill's own). Null when that does not hold it, when a
 * reason stands that is not a person's to end, and once money of it went out. A copy that is not paid itself (blocked as
 * a duplicate, or marked as not to be paid) is asked about for as long as its notice holds another payment of the bill:
 * the owner's release there is the only way out of that hold. `held`: the held bills, where they were read for a whole list.
 */
export function debitAsked(db: DB, inv: ApInvoiceRow, held?: readonly Held[]): { notice: string; says: string } | null {
  if (!nothingSent(db, inv)) return null;
  const f = withDebit(db, inv, held).find((x) => x.code === DIRECT_DEBIT), notice = `N-${latestNotice(db, inv.id)}`;
  if (inv.status === "needs_review" || inv.status === "waiting_cfo") return f?.level === "review" ? { notice, says: f.detail } : null;
  if (inv.status !== "blocked" && inv.status !== "rejected") return null;
  const kept = collectsOf(db, inv.doc_sha256);
  if ((!f && !kept) || !holdsAnother(db, inv.id, held)) return null;
  // Marked as not to be paid, it is not checked again: a mail that came since stands in its document's record.
  return { notice, says: kept ? debitDetail(kept) : f!.detail };
}

/** Whether a person signed this payment, or gave the first of two signatures or keys for it. Not one that may have reached the bank: that one is looked up first. */
function signedAlready(db: DB, proposalId: string): boolean {
  const p = db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(proposalId) as { status: string } | undefined;
  if (p?.status !== "PENDING_APPROVAL") return (p?.status === "APPROVED" || p?.status === "FAILED") && !mayHaveReachedBank(db, proposalId);
  return [["cosignatures", ""], ["second_factors", ""], ["passkey_assertions", " AND outcome = 'APPROVED'"]].some(([table, more]) =>
    !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) && !!db.prepare(`SELECT 1 FROM ${table} WHERE proposal_id = ?${more} LIMIT 1`).get(proposalId));
}

/** Records the release and, with it, closes every payment of the bill that was signed before it was known. */
function recordRelease(db: DB, id: string, who: string, note: string, codes: readonly string[], now: Date, bic?: string): void {
  db.transaction(() => {
    const signed = codes.includes(DIRECT_DEBIT) ? paymentsHeldBy(db, id).filter((p) => signedAlready(db, p)) : [];
    audit(db, "human", "ap.words_released", id, { by: who, note, findings: [...codes], ...(bic ? { bic } : {}) }, now);
    const detail = { error: "a person released a bill its supplier collects itself after this was signed: the CFO signs it again with that known", invoice_id: id };
    for (const p of signed) {
      closeAsStale(db, p, detail, {}, now);
      // The other lines of a signed batch were approved with it: they go back with it.
      const lines = db.prepare("SELECT proposal_id FROM batch_lines WHERE batch_id = ? ORDER BY position").all(p) as { proposal_id: string }[];
      for (const l of lines) if (!signed.includes(l.proposal_id) && signedAlready(db, l.proposal_id)) closeAsStale(db, l.proposal_id, { ...detail, batch: p }, {}, now);
    }
  })();
}

function releaseWords(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; note: string; actor: string }, codes: readonly string[]): Promise<ApInvoiceRow> {
  if (by.actor !== "human") throw new Error("only a person can release an invoice held for its words; an agent cannot");
  const who = by.by.trim();
  const note = by.note.trim();
  if (!who || who.length > 100) throw new Error("say who read it (at most 100 characters)");
  if (note.length < 10 || note.length > 500) throw new Error("say why the words do not stop it (10 to 500 characters), e.g. \"called the supplier on the number on file\"");
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no invoice ${id}`);
  const now = (deps.now ?? (() => new Date()))();
  const released = (findings: Finding[], says?: string): Finding[] => findings.map((f) => (f.code === DIRECT_DEBIT ? { ...f, level: "warn" as const, detail: `${says ?? f.detail}; released by ${who} after review (${note}): the CFO signs it, the agent never pays it alone` } : f));
  // A copy that is not paid itself: what ends is its notice's hold on the bill's other copy. It stays blocked, or not paid.
  const copy = (inv.status === "blocked" || inv.status === "rejected") && codes.includes(DIRECT_DEBIT) ? debitAsked(db, inv) : null;
  if (copy) {
    recordRelease(db, id, who, note, [DIRECT_DEBIT], now);
    if (inv.status === "blocked") return recheck(db, deps, [id]).then(([next]) => next ?? apInvoice(db, id)!);
    const findings: Finding[] = inv.findings.some((f) => f.code === DIRECT_DEBIT) ? inv.findings : [...inv.findings, { code: DIRECT_DEBIT, level: "review", detail: copy.says }];
    return Promise.resolve(setStatus(db, id, inv.status, "human", { findings: released(findings, copy.says) }, now));
  }
  const words = withDebit(db, inv).filter((x) => codes.includes(x.code) && x.level === "review");
  if (words.length === 0) throw new Error(`${id} is not held for ${codes.length === 1 ? "a collection by its supplier" : "its words"}`);
  // 22 Dec 2026: a bill already filed for payment when its mail said the supplier collects it can be released too. A
  // signature given before that was known no longer counts: the CFO signs it again.
  const filed = inv.status === "waiting_cfo" && words.some((x) => x.code === DIRECT_DEBIT) && nothingSent(db, inv);
  if (inv.status !== "needs_review" && !filed) throw new Error(`${id} is ${inv.status.replace(/_/g, " ")}, not waiting for a person`);
  // What it said about the bank code goes with the release, which covers that and no later doubt (checkerCore.ts wordsFinding).
  const bic = words.find((x) => x.code === "bic_unclear")?.detail.replace(WAITS_FOR_READER, "");
  recordRelease(db, id, who, note, words.map((x) => x.code), now, bic);
  if (filed) return Promise.resolve(setStatus(db, id, inv.status, "human", { findings: released(withDebit(db, inv)) }, now));
  return recheck(db, deps, [id]).then(([next]) => next ?? apInvoice(db, id)!);
}

/**
 * "I checked it, carry on" (22 Dec 2026, ./holdClearance.ts): a person ends the hold on one invoice, for exactly the
 * reasons they were shown and the invoice as it is (`hold_sha256`, src/lib/holdClear.ts). Refused for a reason a person's
 * look does not answer (a changed account, a match on the number, whatever the checks block), for a hash of anything else,
 * and once money of this invoice went out. A possible copy of an earlier invoice is answered for the pair, from both sides,
 * as clearPossibleDuplicate answers it. The invoice is checked again at once: one more reason, and the hold is back.
 * The payment then takes the approver's own signature, as always; it is never paid alone. The caller's route is a signed-in
 * owner's, with their passkey over this one clearance (cloud/src/holdActions.ts). Throws before anything changes.
 */
export async function clearReasons(db: DB, deps: Pick<InboxDeps, "now" | "sink" | "notes"> & { reader?: Asker }, id: string, by: { by: string; note: string; actor: string; hold_sha256: string }): Promise<{ cleared: boolean; invoice: ApInvoiceRow }> {
  if (by.actor !== "human") throw new Error("only a person can say they checked a held invoice; an agent cannot");
  const who = by.by.trim(), note = by.note.trim();
  if (!who || who.length > 100) throw new Error("say who checked it (at most 100 characters)");
  if (note.length < 10 || note.length > 300) throw new Error("say how you checked it (10 to 300 characters), e.g. \"called the supplier on the number on file\"");
  const inv = apInvoice(db, id);
  if (!inv) throw new Error(`no invoice ${id}`);
  const refused = holdClearRefusal(db, inv);
  if (refused) throw new Error(refused);
  if (holdAsked(inv).hold_sha256 !== by.hold_sha256) throw new Error("the invoice or what holds it changed since you were asked: look at it again");
  const now = (deps.now ?? (() => new Date()))();
  const c = recordClearance(db, inv, { by: who, note }, `HC-${randomBytes(9).toString("hex")}`, now);
  // Code's own checks decide here, not an agent's second opinion: what the agent held it for is among the reasons signed.
  const [next] = await recheck(db, { ...deps, agents: false }, [id]);
  const invoice = next ?? apInvoice(db, id)!, cleared = invoice.findings.some((f) => f.code === CLEARED_FINDING);
  if (!cleared) dropClearance(db, c, now);
  return { cleared, invoice };
}

/** Why this invoice's hold is not a person's to end, or null: read by clearReasons, and by the page before it offers it. */
export function holdClearRefusal(db: DB, inv: ApInvoiceRow): string | null {
  const id = inv.id, h = holdAsked(inv);
  if (inv.status !== "needs_review" && inv.status !== "needs_vendor" && inv.status !== "blocked") return `${id} is ${inv.status.replace(/_/g, " ")}, not held`;
  if (inv.doc_kind !== "invoice") return `${id} is a ${inv.doc_kind.replace(/_/g, " ")}, not an invoice to pay`;
  if (!nothingSent(db, inv)) return `a payment of ${id} went out before: a person looks at that payment first`;
  if (!h.reasons.length) return `nothing on ${id} waits for a person's look`;
  if (h.clear) return null;
  if (h.next === "callback") return `${id} asks to be paid to an account that is not confirmed: the supplier is called back on a number already on file; nobody can wave that through`;
  if (h.next === "compare") return `${id} has the same number and total as another supplier's invoice: compare the two and reject one, or release both`;
  if (h.next === "debit") return `the supplier of ${id} says it collects it itself: do not pay it, or an owner releases exactly that with their passkey`;
  return `what holds ${id} cannot be answered by looking at it (${h.because}): it is not paid as it is`;
}
