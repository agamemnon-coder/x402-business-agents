// An in-memory STAND-IN for a PSD2 payment initiation aggregator: not a bank, not an aggregator, no network, test money.
// It exists so the adapter's shape (src/openBanking/pis.ts) can be tested; a real aggregator needs a contract and is not
// connected. Like an aggregator it keeps one payment per request id (the same request again returns the same payment;
// the same id with other terms is a duplicate), hands back an SCA redirect, and moves a payment from RCVD to ACSC or
// RJCT when the account holder's SCA succeeds or fails (completeSca). Faults: an answer lost before or after the payment
// is made, a definite refusal, a look-up that fails.

import { randomUUID } from "node:crypto";
import { PisDuplicate, PisRefused, type PisPayment, type PisPaymentRequest, type PisProvider } from "./pis.js";

export class InMemoryPis implements PisProvider {
  /** Every payment made, by payment id. */
  readonly payments = new Map<string, PisPayment>();
  /** Every initiation received, as received. */
  readonly initiated: PisPaymentRequest[] = [];
  private readonly bodies = new Map<string, string>();
  /** Every call of any kind. */
  calls = 0;
  failNextInitiate: "lost-before-create" | "lost-after-create" | "refuse" | null = null;
  failNextLookup = false;
  /** Tests: runs at the start of each initiation, before anything is made. */
  beforeInitiate: ((req: PisPaymentRequest) => void) | null = null;

  /** Tests: a payment the aggregator already holds under a request id (another plan's, say). */
  seed(req: PisPaymentRequest): PisPayment {
    return this.make(req);
  }

  private make(req: PisPaymentRequest): PisPayment {
    const paymentId = `pis_standin_${randomUUID()}`;
    const p: PisPayment = { paymentId, requestId: req.requestId, status: "RCVD", amount: req.amount, currency: req.currency, creditorIban: req.creditor.iban, scaRedirect: `https://stand-in.invalid/sca/${paymentId}` };
    this.payments.set(paymentId, p);
    this.bodies.set(req.requestId, JSON.stringify({ ...req, requestId: undefined }));
    return { ...p };
  }

  private byRequest(requestId: string): PisPayment | null {
    for (const p of this.payments.values()) if (p.requestId === requestId) return p;
    return null;
  }

  async initiatePayment(req: PisPaymentRequest): Promise<PisPayment> {
    this.calls++;
    this.beforeInitiate?.(req);
    this.initiated.push(structuredClone(req));
    const fail = this.failNextInitiate;
    this.failNextInitiate = null;
    if (fail === "refuse") throw new PisRefused("the creditor account is not reachable by payment initiation (stand-in)");
    if (fail === "lost-before-create") throw new Error("timeout (stand-in): no answer");
    const existing = this.byRequest(req.requestId);
    if (existing && this.bodies.get(req.requestId) !== JSON.stringify({ ...req, requestId: undefined })) throw new PisDuplicate(`request id ${req.requestId} was used with other terms (stand-in)`);
    const p = existing ? { ...existing } : this.make(req);
    if (fail === "lost-after-create") throw new Error("timeout (stand-in): the payment was made, the answer lost");
    return p;
  }

  async getPayment(paymentId: string): Promise<PisPayment> {
    this.calls++;
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`no payment ${paymentId} (stand-in)`);
    return { ...p };
  }

  async findByRequestId(requestId: string): Promise<PisPayment | null> {
    this.calls++;
    if (this.failNextLookup) { this.failNextLookup = false; throw new Error("look-up timed out (stand-in)"); }
    const p = this.byRequest(requestId);
    return p ? { ...p } : null;
  }

  /** The account holder's SCA at their bank: success settles the payment (ACSC), failure rejects it (RJCT). */
  completeSca(paymentId: string, ok: boolean): void {
    const p = this.payments.get(paymentId);
    if (!p) throw new Error(`no payment ${paymentId} (stand-in)`);
    p.status = ok ? "ACSC" : "RJCT";
    p.scaRedirect = null;
  }
}
