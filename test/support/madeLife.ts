// A payment's record as the engine writes it, made step by step by a small model: which rows stand in the log, the payouts and the invoice after
// each step, and, apart from those, what the bank really holds. The steps are those the engine's code takes (src/ap/pay.ts, src/executors/,
// src/payouts/), each only where that code would take it; which one comes next, and what the bank does, is random. What the bank holds is never
// read back into the record except by a step that asks the bank. For test/payment-never-said-unpaid.test.ts. Made-up company, no network.
export interface LogRow { event: string; subject: string; payload: Record<string, unknown>; actor: string }
type Kind = "transfer" | "own_file";
interface Request { rid: string; state: "PENDING" | "APPROVED" | "EXECUTING" | "EXECUTED" | "FAILED" | "OVER" | "REJECTED"; kind: Kind; signed: boolean; batch: string | null; blocked: boolean }
export interface Payout { rid: string; pid: string; status: string; transfer_id: string | null; odd: boolean }
interface Record_ { log: LogRow[]; payouts: Payout[]; requests: Record<string, Request>; status: string; pid: string | null; own: { state: string; on: string | null } | null; paidAt: boolean; attempt: number }
/** What the bank has under a request id. asked: it was sent there once, so the host's own record outside the ledger knows it. */
interface AtBank { money: boolean; asked: boolean }

const ANOTHER = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"], CHECKS = ["eur_floor", "policy_hold", "payee_changed", "payment_unchecked", "other"];
export const BILL = "AP-0001";

export class MadeLife {
  r: Record_ = { log: [], payouts: [], requests: {}, status: "ready", pid: null, own: null, paidAt: false, attempt: 0 };
  readonly bank = new Map<string, AtBank>();
  readonly did: string[] = [];
  private readonly copies: string[] = [];
  private seq = 0;
  constructor() { this.log("ap.received", BILL, { status: "ready" }); }

  private log(event: string, subject: string, payload: Record<string, unknown> = {}, actor = "system"): void { this.r.log.push({ event, subject, payload, actor }); }
  private at(rid: string): AtBank { let b = this.bank.get(rid); if (!b) this.bank.set(rid, b = { money: false, asked: false }); return b; }
  private get q(): Request | null { return this.r.pid ? this.r.requests[this.r.pid]! : null; }
  private row(rid: string): Payout | undefined { return this.r.payouts.find((p) => p.rid === rid); }
  private get mine(): Payout | undefined { return this.q ? this.row(this.q.rid) : undefined; }
  private to(status: string, payload: Record<string, unknown> = {}, actor = "system"): void { this.log("ap.status", BILL, { from: this.r.status, to: status, ...payload }, actor); this.r.status = status; }
  private end(event: "executed" | "failed", more: Record<string, unknown> = {}): void { const q = this.q!; this.log(`proposal.${event}`, this.r.pid!, more); q.state = event === "executed" ? "EXECUTED" : "FAILED"; if (q.batch) this.log(`proposal.${event}`, q.batch, {}); }
  /** Whether nothing the ledger has of this bill may be out, by its own rows: only then does the engine offer it again (src/ap/pay.ts). */
  private free(): boolean { return this.r.payouts.every((p) => ["CANCELLED", "FAILED"].includes(p.status) && !p.odd); }

  /**
   * The request ids under which the bank holds money for this bill and that the record can know of: a payout of its own, the host's mark, or a
   * request that stands. Not one that a ledger put back holds as closed, after the bank said it had none and before that is looked up again:
   * the alarm of it is in no copy that is left (the next look-up, "found after it was closed", brings it back).
   */
  held(): string[] {
    const shut = (rid: string) => { const p = this.row(rid); return !!p && !p.odd && ["CANCELLED", "FAILED"].includes(p.status); };
    return [...this.bank].filter(([rid, b]) => b.money && !shut(rid) && (this.row(rid) || this.r.log.some((l) => l.payload.request_id === rid || l.payload.later === rid) || this.q?.rid === rid && this.q.state !== "OVER")).map(([rid]) => rid);
  }

  /** Every step that can be taken now, by name. `x`: a random number for what the step itself leaves open. */
  steps(): [string, (x: number) => void][] {
    const { r, q } = this, mine = this.mine, pid = r.pid!, out: [string, (x: number) => void][] = [], can = (name: string, ok: unknown, f: (x: number) => void, often = 1) => { if (ok) for (let i = 0; i < often; i++) out.push([name, f]); };
    can("file", r.status === "ready" && this.free(), (x) => {
      const p = `P-${++this.seq}`, kind: Kind = x % 5 === 0 ? "own_file" : "transfer", batch = kind === "transfer" && x % 3 === 0 ? `B-${this.seq}` : null;
      // The same request id again while no payout was made under it: it comes from the bill and its closed payouts (src/payouts/requestId.ts).
      const rid = `rid-${r.payouts.length + 1}`;
      r.requests[p] = { rid, state: "PENDING", kind, signed: false, batch, blocked: false }; r.pid = p;
      this.log("proposal.created", p, { kind: kind === "own_file" ? "bank_file_payment" : "invoice_payment", terms_sha256: "ab".repeat(32) });
      if (batch) { this.log("proposal.created", batch, { kind: "payment_batch" }); this.log("batch.filed", batch, { lines: [{ proposal_id: "P-OTHER" }, { proposal_id: p }] }); }
      this.to("waiting_cfo", { proposal_id: p });
    }, 4);
    can("cosign", q?.state === "PENDING", () => { this.log("proposal.cosigned", pid, { method: "passkey" }); });
    can("approve", q?.state === "PENDING", (x) => { if (x % 4 === 0 && !q!.batch) this.log("proposal.within_limit", pid, { limit: "250.00" }); else { this.log("proposal.approved", pid, { method: "passkey", ...(q!.batch ? { batch: { id: q!.batch } } : {}) }, "human"); if (q!.batch) this.log("proposal.approved", q!.batch, { method: "passkey" }, "human"); } q!.state = "APPROVED"; q!.signed = true; }, 4);
    can("refuse", q?.state === "PENDING", () => { this.log("proposal.rejected", pid, {}, "human"); q!.state = "REJECTED"; });
    can("guard holds", q && q.state !== "OVER", () => { this.log("guard.hold_set", pid); }); can("guard lets go", q && q.state !== "OVER", () => { this.log("guard.hold_lifted", pid); });
    can("nobody told", q?.state === "APPROVED", () => { this.log("payment.held_unconfirmed", pid); }); can("told after all", q?.state === "APPROVED", () => { this.log("payment.hold_released", pid); });
    can("a check stops it", q && ["APPROVED", "FAILED"].includes(q.state), (x) => { const all = [...CHECKS, ...ANOTHER]; this.log("execution.blocked", q!.batch && x % 2 ? q!.batch : pid, { check: all[x % all.length], reason: "r" }); q!.blocked = true; });
    can("a look-up clears it", q?.blocked && !this.at(q.rid).money, () => { this.log("execution.lookup_clear", pid, { ends: ANOTHER }); });
    can("a stop before it began", q?.batch && q.state === "APPROVED", () => { this.log("proposal.executing", q!.batch!); this.log("proposal.failed", q!.batch!); this.log("batch.partly_paid", q!.batch!, { paid: 0, of: 2 }); });
    can("run", q && ["APPROVED", "EXECUTING", "FAILED"].includes(q.state) && q.kind === "transfer" && (!mine || mine.status === "SUBMITTING"), (x) => {
      if (q!.batch) this.log("proposal.executing", q!.batch); this.log("proposal.executing", pid); q!.state = "EXECUTING";
      if (x % 9 === 8) return; // the process died before its payout was written
      if (!mine && x % 9 === 7) { this.end("failed"); return; }
      const b = this.at(q!.rid), row = mine ?? { rid: q!.rid, pid, status: "SUBMITTING", transfer_id: null, odd: false }; if (!mine) r.payouts.push(row);
      if (b.money) { row.transfer_id = `tr-${q!.rid}`; row.status = "PROCESSING"; this.log("transfer.adopted", row.transfer_id, { request_id: q!.rid }); this.end("executed"); return; }
      const how = ["sent", "sent", "refused", "lost and held", "lost and held", "lost, never there", "died, held"][x % 7]!; b.asked = true;
      if (how === "refused") { row.status = "CANCELLED"; this.log("transfer.refused", q!.rid, { request_id: q!.rid }); this.end("failed"); return; }
      if (how !== "lost, never there") b.money = true;
      if (how === "died, held") return;
      if (how === "sent") { row.transfer_id = `tr-${q!.rid}`; row.status = "PROCESSING"; this.log("transfer.created", row.transfer_id, { request_id: q!.rid }); this.end("executed"); return; }
      this.log("transfer.ambiguous", q!.rid, { request_id: q!.rid }); this.log("transfer.left_open", q!.rid, { request_id: q!.rid }); this.end("failed");
    }, 6);
    const live = r.payouts.find((p) => p.status === "SUBMITTING" && r.requests[p.pid]?.kind === "transfer");
    can("the bank is asked", live, () => {
      const b = this.at(live!.rid), p = r.requests[live!.pid]!;
      if (b.money) { live!.transfer_id = `tr-${live!.rid}`; live!.status = "PROCESSING"; this.log("transfer.adopted", live!.transfer_id, { request_id: live!.rid }); if (p.state === "FAILED") { this.log("proposal.executed", live!.pid); p.state = "EXECUTED"; } }
      else if (["FAILED", "OVER"].includes(p.state)) { this.log("transfer.not_at_bank", live!.rid, { request_id: live!.rid }); this.log("transfer.never_sent", live!.rid, { request_id: live!.rid, proposal_id: live!.pid }); live!.status = "CANCELLED"; }
    }, 2);
    const there = r.payouts.find((p) => p.transfer_id && ["PROCESSING", "SENT", "PAID"].includes(p.status));
    can("the bank fails it or sends it back", there && this.at(there.rid).money, () => { this.at(there!.rid).money = false; });
    can("its state is read", there, (x) => {
      const was = there!.status; there!.status = this.at(there!.rid).money ? was === "PAID" || x % 2 ? "PAID" : "SENT" : "FAILED";
      this.log("transfer.status", there!.transfer_id!, { status: there!.status }); if (there!.status === "FAILED" && x % 2) this.log("payment.rationale", there!.pid, { outcome: "failed" });
      if (was === "PAID" && there!.status !== "PAID") { this.log("transfer.returned_after_paid", there!.transfer_id!); if (r.status === "paid") this.to("needs_review", {}, "awx-executor"); }
    }, 2);
    // Airwallex's own approval workflow says no: no money left, and a person there can still send it on.
    can("rejected in Airwallex", there?.status === "PROCESSING", () => { this.at(there!.rid).money = false; there!.status = "APPROVAL_REJECTED"; this.log("transfer.awaiting_airwallex_approval", there!.transfer_id!, { status: "IN_APPROVAL" }); this.log("transfer.refused_at_airwallex", there!.pid, { request_id: there!.rid, status: "APPROVAL_REJECTED" }); });
    const no = r.payouts.find((p) => p.status === "APPROVAL_REJECTED");
    can("sent on there all the same", no, () => { this.at(no!.rid).money = true; no!.status = "PROCESSING"; this.log("transfer.refusal_ended_at_airwallex", no!.pid, { request_id: no!.rid, status: "PROCESSING" }); }, 2);
    can("the bank's transfer is not what was signed", there?.status === "PROCESSING" && r.status === "waiting_cfo" && r.pid === there.pid, (x) => { this.log(x % 2 ? "transfer.follow_refused" : "transfer.terms_changed_at_airwallex", there!.transfer_id!, { request_id: there!.rid }); this.to("needs_review", {}, "awx-executor"); });
    // A failed payout is sent once more under a new number, by the same signature: the request does not begin a second time (src/executors/replaceFailed.ts).
    can("a failed one is replaced", mine?.status === "FAILED" && !mine.odd && this.free(), (x) => {
      const rid = `rid-${r.payouts.length + 1}`, held = x % 3 !== 2, lost = x % 2 === 1; this.bank.set(rid, { money: held, asked: true });
      const row: Payout = { rid, pid: mine!.pid, status: lost ? "SUBMITTING" : held ? "PROCESSING" : "CANCELLED", transfer_id: !lost && held ? `tr-${rid}` : null, odd: false }; r.payouts.push(row);
      if (row.transfer_id) this.log("transfer.created", row.transfer_id, { request_id: rid, replaces: mine!.rid }); else if (lost) this.log("transfer.left_open", rid, { request_id: rid }); else this.log("transfer.refused", rid, { request_id: rid });
    }, 2);
    can("booked as paid", mine?.status === "PAID" && ["waiting_cfo", "needs_review"].includes(r.status) && !mine.odd, () => { r.paidAt = true; this.to("paid", {}, "awx-executor"); });
    can("its time is over", q && ["PENDING", "APPROVED", "FAILED"].includes(q.state), (x) => { this.log(["proposal.expired", "proposal.cancelled", "proposal.superseded"][q!.state === "FAILED" ? 0 : x % 3]!, pid); q!.state = "OVER"; });
    can("given back", q && r.status === "waiting_cfo" && ["OVER", "FAILED", "REJECTED"].includes(q.state) && this.free(), () => {
      if (q!.state === "REJECTED") { this.to("rejected", {}, "human"); return; }
      if (mine?.status === "FAILED") { this.to("needs_review", {}, "awx-executor"); return; }
      if (q!.state === "FAILED") this.log("proposal.needs_reapproval", pid, { from: "FAILED" }); q!.state = "OVER"; r.pid = null; r.own = null; this.to("ready", {});
    }, 3);
    // The bank turns out to hold it after all: the alarm is written in the moment that it is found.
    const closed = r.payouts.find((p) => p.status === "CANCELLED" && !p.odd);
    can("found after it was closed", closed, () => { this.at(closed!.rid).money = this.at(closed!.rid).asked = true; closed!.odd = true;
      if (r.requests[closed!.pid]?.kind === "own_file") this.log("bank_statement.after_thrown_away", "line-9", { request_id: closed!.rid, proposal_id: closed!.pid }); else this.log("transfer.found_after_close", `tr-late-${closed!.rid}`, { request_id: closed!.rid });
      if (r.status === "ready") this.to("needs_review", {}, "awx-executor"); });
    const other = r.payouts.find((p) => p.status !== "PAID" && !p.odd && r.requests[p.pid]?.kind === "transfer" && !this.at(p.rid).money);
    can("something else is under it", other, () => { this.at(other!.rid).money = this.at(other!.rid).asked = true; other!.odd = true; this.log("transfer.row_conflict", `tr-other-${other!.rid}`, { request_id: other!.rid }); if (r.status === "ready") this.to("needs_review", {}, "awx-executor"); });
    can("the ledger is behind", q?.state === "APPROVED" && q.kind === "transfer" && !mine, () => { const later = `${q!.rid}-later`; this.bank.set(later, { money: true, asked: true }); this.log("proposal.executing", pid); this.log("transfer.ledger_behind", q!.rid, { request_id: q!.rid, later, status: "PAID" }); this.end("failed"); r.payouts.push({ rid: later, pid, status: "UNKNOWN", transfer_id: null, odd: true }); });
    // A file for the company's own bank.
    can("its file is made", q?.kind === "own_file" && q.state === "APPROVED" && !mine, () => { this.log("proposal.executing", pid); r.payouts.push({ rid: q!.rid, pid, status: "FILED", transfer_id: null, odd: false }); this.log("bank_file.submitting", q!.rid, { proposal_id: pid }); this.log("bank_file.filed", q!.rid, { proposal_id: pid }); this.end("executed", { status: "FILED" }); r.own = { state: "filed", on: null }; r.status = "bank_file"; }, 4);
    const file = mine?.status === "FILED" && r.status === "bank_file" ? mine : null;
    can("somebody took the file, and the bank carried it out", file && !this.at(file.rid).money && r.own?.state === "filed", () => { this.log("bank_file.downloaded", file!.rid, { proposal_id: pid }, "human"); this.at(file!.rid).money = this.at(file!.rid).asked = true; }, 2);
    can("the statement says so", file && this.at(file.rid).money, (x) => { const e = x % 2 ? "pending" : "booked"; this.log(`bank_statement.${e}`, "line-1", { proposal_id: pid }); r.own = { state: e, on: "2026-12-01" }; });
    can("its statement says something odd", file && this.at(file.rid).money, (x) => { const odd = ["amount_mismatch", "currency_mismatch", "iban_mismatch", "duplicate_booking", "booked_before_file", "conflicting_restatement"]; this.log(`bank_statement.${odd[x % odd.length]!}`, "line-3", { proposal_id: pid }); r.own = { state: "check", on: "2026-12-03" }; });
    can("the return is taken back", file && !this.at(file.rid).money && r.own?.state === "returned", () => { this.at(file!.rid).money = true; this.log("bank_statement.return_reversed", "line-4", { proposal_id: pid }); r.own = { state: "check", on: "2026-12-04" }; }, 3);
    can("an owner says so", file && this.at(file.rid).money, () => { this.log("bank_statement.check_cleared", pid, { proposal_id: pid, answer: "paid" }, "human"); r.own = { state: "confirmed", on: null }; });
    can("its bank sends it back", file && this.at(file.rid).money && r.own?.state === "booked", () => { this.at(file!.rid).money = false; this.log("bank_statement.returned", "line-2", { proposal_id: pid }); r.own = { state: "returned", on: "2026-12-02" }; });
    can("the file is thrown away", file && !this.at(file.rid).money && r.own?.state === "filed", (x) => { file!.status = "CANCELLED"; q!.state = "OVER"; r.own = null; r.pid = null; r.status = "waiting_cfo"; this.log(x % 2 ? "bank_file.thrown_away" : "bank_file.given_back", file!.rid, { proposal_id: pid }, "human"); this.to(x % 2 ? "ready" : "needs_review"); }, 2);
    // The checks and a person, about the invoice itself.
    can("the checks hold it", ["ready", "waiting_cfo", "needs_review"].includes(r.status), (x) => { this.to(["blocked", "needs_review", "needs_vendor"].filter((s) => s !== r.status)[x % 2]!); });
    can("let go", ["blocked", "needs_review", "needs_vendor"].includes(r.status) && this.free() && (!q || q.state === "OVER"), () => { r.pid = null; this.to("ready", {}, "human"); });
    can("a person rejects it", ["ready", "blocked", "needs_review", "needs_vendor"].includes(r.status), () => { this.to("rejected", {}, "human"); });
    can("paid another way", ["ready", "blocked", "needs_review"].includes(r.status) && this.free() && (!q || q.state === "OVER"), () => { this.log("ap.paid_elsewhere", BILL, { how: "bank" }, "human"); this.to("paid_elsewhere", {}, "human"); });
    can("a copy is kept", this.did.length % 3 === 1, () => { this.copies.push(JSON.stringify(r)); });
    can("the ledger is put back", this.copies.length && this.did.length % 3 === 0, (x) => { this.r = JSON.parse(this.copies[x % this.copies.length]!) as Record_; });
    return out;
  }

  /** Takes the `k`-th step of those that can be taken; then the engine opens, and asks its host what went out (cloud/src/engine/payoutsKept.ts). */
  step(k: number, x: number): void {
    const all = this.steps(); if (!all.length) { this.did.push("nothing"); return; } const [name, f] = all[k % all.length]!; f(x); this.did.push(name);
    const { r } = this;
    for (const [pid, q] of Object.entries(r.requests)) {
      if (this.row(q.rid) || !this.bank.get(q.rid)?.asked || !(["PENDING", "APPROVED", "EXECUTING"].includes(q.state) || ["FAILED", "OVER"].includes(q.state) && r.pid === pid)) continue;
      if (q.kind === "own_file") { if (!r.log.some((l, k) => l.event === "execution.blocked" && l.subject === pid && l.payload.check === "paid_before_restore" && !r.log.slice(k).some((y) => y.event === "execution.lookup_clear" && y.subject === pid))) { this.log("execution.blocked", pid, { check: "paid_before_restore", reason: "sent" }); q.blocked = true; } continue; }
      if (r.log.some((l) => l.event === "transfer.sent_before_restore" && l.subject === pid) && !q.signed) continue;
      const back = q.signed && !q.batch; if (back) r.payouts.push({ rid: q.rid, pid, status: "SUBMITTING", transfer_id: null, odd: false });
      if (back || !r.log.some((l) => l.event === "transfer.sent_before_restore" && l.subject === pid)) this.log("transfer.sent_before_restore", pid, { request_id: q.rid, payout_row: back ? "put back" : "none", in_batch: !!q.batch });
    }
  }
}
