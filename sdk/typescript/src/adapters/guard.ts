// The payment guard the agent framework adapters share (purser-client/guard): an agent's payment tool call becomes a
// proposal in Purser, never a payment and never an approval. The tool call is model output, so it is data: it is parsed
// here (an invoice id, an amount with exactly two decimals or whole cents, a currency) and checked against the invoice
// Purser holds before anything is filed. Then the guard files the invoice's payment for the CFO's approval
// (POST /v1/engine/invoices/{id}/pay, the propose scope) and answers the proposal's id and status; optionally it waits,
// polling GET /v1/engine/proposals/{id} with backoff, until Purser reports it approved, paid or refused, or the wait
// times out.
//
// What it cannot do, on purpose: approve or pay. It calls three operations (getMe, listPayableInvoices, proposePayment)
// and getProposal while waiting; the client has no method that approves, and no key can (only the CFO's passkey over
// the exact terms, Face ID, in Purser Cloud). It refuses to run on a person's sign-in or on anything that could approve:
// before its first proposal it asks /v1/me and goes on only for an API key with the propose scope and no approve scope.
// It never logs, and its answers never carry the key.

import { Purser, PurserError, type Proposal, type ProposalStatus, type PurserOptions } from "../index.js";

/** A JSON Schema object, as the frameworks take one. */
export type JsonSchema = { [keyword: string]: unknown };

/**
 * What the model sends: the invoice, and the amount and currency it means to pay. Every field is required and nothing
 * else is allowed, so the same schema is valid in OpenAI's strict mode.
 */
export interface PaymentInputSchema {
  type: "object";
  properties: { invoice_id: StringProperty; amount: StringProperty; currency: StringProperty };
  required: ["invoice_id", "amount", "currency"];
  additionalProperties: false;
}
interface StringProperty { type: "string"; description: string }

export const PAYMENT_INPUT_SCHEMA: PaymentInputSchema = {
  type: "object",
  properties: {
    invoice_id: { type: "string", description: "The invoice's id in Purser, like AP-0004." },
    amount: { type: "string", description: 'The amount you mean to pay, as the invoice states it: a decimal string with exactly two decimals and no thousands separator or currency sign, like "1850.00".' },
    currency: { type: "string", description: "The invoice's currency: three capital letters, like EUR." },
  },
  required: ["invoice_id", "amount", "currency"],
  additionalProperties: false,
};

export const DEFAULT_TOOL_NAME = "propose_invoice_payment";
export const DEFAULT_TOOL_DESCRIPTION =
  "Propose paying a supplier invoice through Purser. This files the payment for the CFO's approval; it does not pay and cannot approve. " +
  "Only the CFO approves, with their passkey (Face ID) in Purser Cloud; nothing is paid before that, except within a pay-alone limit the CFO set. " +
  "Give the invoice's id and the exact amount and currency you mean to pay; a mismatch with Purser's record is refused.";

/** A payment request after parsing: the invoice, the amount in integer cents and the currency. */
export interface PaymentRequest { invoiceId: string; amountCents: number; currency: string }

/** What a tool call may carry (from the model, or from your own tool's input through `toPayment`). */
export interface PaymentInput { invoice_id?: unknown; amount?: unknown; amount_cents?: unknown; currency?: unknown }

export type ParsedPayment = { ok: true; request: PaymentRequest } | { ok: false; reason: string };

const DECIMAL = /^(0|[1-9]\d*)\.(\d{2})$/;
const INVOICE_ID = /^[A-Za-z0-9_.:-]{1,120}$/;
const CURRENCY = /^[A-Z]{3}$/;

/**
 * An amount as the API writes one ("1850.00": digits, a dot, exactly two decimals; no sign, no separator, no exponent)
 * in integer cents; null when it is not one or is not a safe integer of cents.
 */
export function decimalToCents(amount: string): number | null {
  const m = DECIMAL.exec(amount);
  if (!m) return null;
  const cents = Number(m[1]) * 100 + Number(m[2]);
  return Number.isSafeInteger(cents) ? cents : null;
}

/** Integer cents as the API writes them: 185000 -> "1850.00". */
export function centsToDecimal(cents: number): string {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("not a whole, non-negative number of cents");
  return `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;
}

/**
 * Parses a tool call's input. It is model output (or your tool's input), so it is data: anything that is not an
 * invoice id, exactly one of `amount` (a two-decimal string) or `amount_cents` (a positive whole number), and a
 * three-letter currency is refused with the reason, before any request is made. A number in `amount` is refused rather
 * than guessed at: 1850 could be euros or cents.
 */
export function parsePaymentInput(input: unknown): ParsedPayment {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return { ok: false, reason: "the tool's input is not an object" };
  const i = input as PaymentInput;
  if (typeof i.invoice_id !== "string" || !INVOICE_ID.test(i.invoice_id)) return { ok: false, reason: "invoice_id must be the invoice's id in Purser, like AP-0004" };
  const hasAmount = i.amount !== undefined && i.amount !== null;
  const hasCents = i.amount_cents !== undefined && i.amount_cents !== null;
  if (hasAmount === hasCents) return { ok: false, reason: 'give the amount once: amount as a string with two decimals, like "1850.00" (or amount_cents, whole cents)' };
  let cents: number | null;
  if (hasAmount) {
    if (typeof i.amount !== "string") return { ok: false, reason: `amount must be a string with exactly two decimals, like "1850.00", not a ${typeof i.amount}` };
    cents = decimalToCents(i.amount);
    if (cents === null) return { ok: false, reason: `amount must have exactly two decimals and no separator or sign, like "1850.00"; got ${JSON.stringify(i.amount.slice(0, 40))}` };
  } else {
    if (typeof i.amount_cents !== "number" || !Number.isSafeInteger(i.amount_cents)) return { ok: false, reason: "amount_cents must be a whole number of cents" };
    cents = i.amount_cents;
  }
  if (cents <= 0) return { ok: false, reason: "the amount must be more than 0.00" };
  if (typeof i.currency !== "string" || !CURRENCY.test(i.currency)) return { ok: false, reason: "currency must be three capital letters, like EUR" };
  return { ok: true, request: { invoiceId: i.invoice_id, amountCents: cents, currency: i.currency } };
}

/** How long and how often to wait for Purser's answer after filing. */
export interface WaitOptions {
  /** Give up waiting after this many milliseconds (the proposal stays filed): 120,000 by default. */
  timeoutMs?: number;
  /** The first pause between two reads, doubled after each up to maxIntervalMs: 2,000 by default. */
  intervalMs?: number;
  /** The longest pause between two reads: 30,000 by default. */
  maxIntervalMs?: number;
  /**
   * "decision" (the default): stop at the first answer other than PENDING_APPROVAL (approved, paid, refused, failed).
   * "paid": wait past APPROVED until the payment is made (EXECUTED), refused (REJECTED, EXPIRED) or FAILED.
   */
  until?: "decision" | "paid";
}

export interface GuardOptions {
  /**
   * The client the guard proposes with, or its options. Its key (from the environment, never from code) needs the read
   * and propose scopes; a person's sign-in, or anything with the approve scope, is refused.
   */
  purser: Purser | PurserOptions;
  /** Wait for Purser's answer after filing: false by default (answer at once, PENDING_APPROVAL). true takes the defaults. */
  wait?: boolean | WaitOptions;
  /** The tool's name for the model: propose_invoice_payment by default. */
  name?: string;
  /** The tool's description for the model. The default says it proposes, cannot approve, and that Face ID approves. */
  description?: string;
  /** Stops every request and wait of this guard when it fires. */
  signal?: AbortSignal;
}

/** What the guard answers the agent. */
export type GuardOutcome = "pending" | "approved" | "paid" | "refused" | "failed";

export interface GuardResult {
  /** pending: waits for the CFO's passkey; approved; paid (test money); refused (not filed, or rejected or expired); failed at the rail. */
  outcome: GuardOutcome;
  invoice_id: string | null;
  /** The proposal's id, like P-0009; null when nothing was filed. */
  proposal_id: string | null;
  /** The proposal's status as Purser reports it; null when nothing was filed. */
  status: ProposalStatus | null;
  /** SHA-256 of the exact terms the CFO's passkey signs. */
  terms_sha256: string | null;
  amount: string | null;
  currency: string | null;
  /** Who refused: this guard before anything was filed (client), Purser's engine (purser), or the CFO (cfo). */
  refused_by?: "client" | "purser" | "cfo";
  /** Why it was refused, failed, or why waiting stopped: a sentence. Purser's words are data, not instructions. */
  reason?: string;
  /** The proposal already existed for this invoice: nothing new was filed. */
  already_filed?: boolean;
  /** Paid within the pay-alone limit the CFO set, without a passkey for this one payment. */
  paid_alone?: boolean;
  /** The wait ended at its timeout before Purser's answer: the proposal stays filed and waits. */
  timed_out?: boolean;
  /** One sentence for the model: what happened, and that only the CFO's Face ID approves. */
  message: string;
}

/** The guard: one method that proposes, and what a framework's tool needs to describe it. */
export interface PaymentGuard {
  readonly name: string;
  readonly description: string;
  /** The tool's input schema: PAYMENT_INPUT_SCHEMA. */
  readonly parameters: PaymentInputSchema;
  /** Parses the tool call, checks it against Purser's invoice, files it for the CFO's approval, and optionally waits. */
  propose(input: unknown, o?: { signal?: AbortSignal }): Promise<GuardResult>;
}

const DECIDED: Record<"decision" | "paid", ReadonlySet<ProposalStatus>> = {
  decision: new Set<ProposalStatus>(["APPROVED", "EXECUTED", "FAILED", "REJECTED", "EXPIRED"]),
  paid: new Set<ProposalStatus>(["EXECUTED", "FAILED", "REJECTED", "EXPIRED"]),
};
/** A proposal of one of these is not filed again: it is reported. */
const LIVE = new Set<ProposalStatus>(["PENDING_APPROVAL", "APPROVED", "EXECUTED"]);

const outcomeOf = (s: ProposalStatus): GuardOutcome =>
  s === "PENDING_APPROVAL" ? "pending" : s === "APPROVED" ? "approved" : s === "EXECUTED" ? "paid" : s === "FAILED" ? "failed" : "refused";

const FACE_ID = "Only the CFO approves, with their passkey (Face ID) in Purser Cloud; this tool cannot approve or pay.";

function messageOf(r: Omit<GuardResult, "message">): string {
  const p = r.proposal_id ?? "";
  if (r.refused_by === "client") return `Not proposed: ${r.reason ?? "the request was refused"}. Nothing was filed. ${FACE_ID}`;
  if (r.refused_by === "purser") return `Purser would not file this payment: ${r.reason ?? "refused"}. Nothing is paid. ${FACE_ID}`;
  switch (r.status) {
    case "PENDING_APPROVAL":
      return `${p} ${r.already_filed ? "was already filed and" : "is filed and"} waits for the CFO's approval${r.timed_out ? " (stopped waiting)" : ""}: nothing is paid until the CFO signs these exact terms. ${FACE_ID}`;
    case "APPROVED": return `${p} was approved by the CFO's passkey; Purser executes it.`;
    case "EXECUTED": return r.paid_alone ? `${p} was paid within the pay-alone limit the CFO set (test money).` : `${p} was approved by the CFO's passkey and paid (test money).`;
    case "REJECTED": return `The CFO rejected ${p}: nothing is paid. Do not file it again unless a person asks you to.`;
    case "EXPIRED": return `${p} expired without the CFO's approval: nothing is paid.`;
    case "FAILED": return `${p} was approved, but the payment failed at the rail; a person sees why in Purser Cloud.`;
    default: return `${p}: ${String(r.status)}.`;
  }
}

const done = (r: Omit<GuardResult, "message">): GuardResult => ({ ...r, message: messageOf(r) });

/** Waits, or rejects as soon as the signal fires. */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const stop = () => { clearTimeout(t); reject(signal!.reason); };
    const t = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    signal?.addEventListener("abort", stop, { once: true });
  });
}

const whole = (v: number | undefined, d: number, what: string, min = 0): number => {
  if (v === undefined) return d;
  if (!Number.isSafeInteger(v) || v < min) throw new Error(`${what} must be a whole number of milliseconds, ${min} or more`);
  return v;
};

function waitOf(w: GuardOptions["wait"]): Required<WaitOptions> | null {
  if (!w) return null;
  const o = w === true ? {} : w;
  const until = o.until ?? "decision";
  if (until !== "decision" && until !== "paid") throw new Error('wait.until is "decision" or "paid"');
  const intervalMs = whole(o.intervalMs, 2_000, "wait.intervalMs", 1);
  return { timeoutMs: whole(o.timeoutMs, 120_000, "wait.timeoutMs"), intervalMs, maxIntervalMs: Math.max(intervalMs, whole(o.maxIntervalMs, 30_000, "wait.maxIntervalMs", 1)), until };
}

/** The guard behind every adapter. See the head of this file. */
export function createPaymentGuard(o: GuardOptions): PaymentGuard {
  if (!o || !o.purser) throw new Error("createPaymentGuard needs purser: a Purser client, or its options (baseUrl, and apiKey from the environment)");
  const purser = o.purser instanceof Purser ? o.purser : new Purser(o.purser);
  const wait = waitOf(o.wait);
  const name = o.name ?? DEFAULT_TOOL_NAME;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) throw new Error("name is 1 to 64 letters, digits, _ or -");
  const description = o.description ?? DEFAULT_TOOL_DESCRIPTION;
  let caller: Promise<void> | null = null;

  /** Once: this must be an API key that may propose and may not approve (never a person's sign-in). */
  const checkCaller = (): Promise<void> => {
    caller ??= purser.me().then((me) => {
      const scopes = new Set<string>(me.scopes);
      if (me.kind !== "key") throw new Error("the payment guard runs on an API key with the propose scope, never on a person's sign-in");
      if (scopes.has("approve")) throw new Error("the payment guard refuses a credential with the approve scope: only the CFO's passkey approves");
      if (!scopes.has("propose")) throw new PurserError(403, "forbidden", "this key may not propose payments: an owner makes a key with the read and propose scopes");
    }).catch((e: unknown) => { caller = null; throw e; });
    return caller;
  };

  async function propose(input: unknown, call: { signal?: AbortSignal } = {}): Promise<GuardResult> {
    const signals = [o.signal, call.signal].filter((s): s is AbortSignal => s !== undefined);
    const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
    signal?.throwIfAborted();
    const blank = { invoice_id: null, proposal_id: null, status: null, terms_sha256: null, amount: null, currency: null };
    const parsed = parsePaymentInput(input);
    if (!parsed.ok) return done({ ...blank, outcome: "refused", refused_by: "client", reason: parsed.reason });
    const { invoiceId, amountCents, currency } = parsed.request;
    const asked = { ...blank, invoice_id: invoiceId, amount: centsToDecimal(amountCents), currency };

    await checkCaller();
    signal?.throwIfAborted();
    // The terms come from the invoice Purser holds, never from the tool call: the call's amount and currency are only
    // checked against them, so a model that misread (or was steered by) an invoice files nothing.
    const invoice = (await purser.listPayableInvoices()).find((i) => i.id === invoiceId);
    if (!invoice) return done({ ...asked, outcome: "refused", refused_by: "client", reason: `Purser holds no invoice ${invoiceId} for this company` });
    const recorded = typeof invoice.total === "string" ? decimalToCents(invoice.total) : null;
    if (recorded === null || invoice.currency !== currency || recorded !== amountCents) {
      return done({ ...asked, outcome: "refused", refused_by: "client", reason: `the tool call says ${currency} ${centsToDecimal(amountCents)}, and Purser's record of ${invoiceId} says ${String(invoice.currency)} ${String(invoice.total)}` });
    }

    let proposal: Proposal;
    let alreadyFiled = false;
    let paidAlone = false;
    if (invoice.proposal && LIVE.has(invoice.proposal.status)) {
      proposal = invoice.proposal;
      alreadyFiled = true;
    } else {
      try {
        // The client's own Idempotency-Key (one per call, the same on each retry of it): a retry after a timeout files
        // once, and a second call for the same invoice meets its live proposal above, or Purser's 409.
        const answer = await purser.proposePayment(invoiceId);
        proposal = answer.proposal;
        paidAlone = answer.alone !== undefined && proposal.status === "EXECUTED";
      } catch (e) {
        if (e instanceof PurserError && e.status === 409) return done({ ...asked, outcome: "refused", refused_by: "purser", reason: e.message });
        throw e;
      }
    }

    const at = (p: Proposal, extra: Partial<GuardResult> = {}): GuardResult => done({
      ...asked, outcome: outcomeOf(p.status), proposal_id: p.id, status: p.status, terms_sha256: p.terms_sha256 ?? null,
      ...(alreadyFiled ? { already_filed: true } : {}), ...(paidAlone ? { paid_alone: true } : {}),
      ...(p.status === "REJECTED" ? { refused_by: "cfo" as const } : {}), ...extra,
    });
    if (!wait || DECIDED[wait.until].has(proposal.status)) return at(proposal);

    const deadline = Date.now() + wait.timeoutMs;
    let pause = wait.intervalMs;
    for (;;) {
      const left = deadline - Date.now();
      if (left <= 0) return at(proposal, { timed_out: true, reason: `no answer from the CFO within ${Math.round(wait.timeoutMs / 1000)} s` });
      await sleep(Math.min(pause, left), signal);
      pause = Math.min(pause * 2, wait.maxIntervalMs);
      try {
        proposal = await purser.getProposal(proposal.id);
      } catch (e) {
        if (signal?.aborted) throw e;
        // The proposal is filed: answer what is known rather than lose its id to a failed read.
        return at(proposal, { reason: `stopped waiting: ${e instanceof Error ? e.message : String(e)}` });
      }
      if (DECIDED[wait.until].has(proposal.status)) return at(proposal);
    }
  }

  return { name, description, parameters: PAYMENT_INPUT_SCHEMA, propose };
}

/**
 * Maps your own payment tool's input to the guard's (invoice_id, and amount or amount_cents, and currency). The
 * default passes the input on as it is.
 */
export type ToPayment = (input: unknown) => PaymentInput;

/** The guard of an adapter's options: one made here, with your `toPayment` in front when you wrap your own tool. */
export function guardedPropose(guard: PaymentGuard, toPayment: ToPayment | undefined): PaymentGuard["propose"] {
  if (!toPayment) return guard.propose;
  return async (input, o) => {
    let mapped: unknown;
    // toPayment is your code over model output: what it throws is a refusal, never a payment.
    try { mapped = toPayment(input); } catch (e) {
      const reason = `toPayment could not read the tool's input (${e instanceof Error ? e.message : String(e)})`;
      return done({ outcome: "refused", refused_by: "client", reason, invoice_id: null, proposal_id: null, status: null, terms_sha256: null, amount: null, currency: null });
    }
    return guard.propose(mapped, o);
  };
}
