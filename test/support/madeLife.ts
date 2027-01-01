// A payment's record as the engine writes it, made step by step by a small model: which rows stand in the log, the payouts, the batch and the
// invoice after each step, and, apart from those, what the bank really holds. The steps are those the engine's code takes (src/ap/pay.ts,
// src/executors/, src/payouts/, cloud/src/engine/payoutsKept.ts), each only where that code would take it, with the rows that code writes; which
// one comes next, and what the bank does, is random. What the bank holds is never read back into the record except by a step that asks the bank.
// `ledgerOf` puts the record into a real ledger, so that it goes to the cloud by the push itself. For test/payment-never-said-unpaid.test.ts.
import Database from "better-sqlite3";
import { audit } from "../../src/audit/log.js";
import { ingestDocument } from "../../src/ap/inbox.js";
import type { Asker } from "../../src/ap/read.js";
import { useDocStore } from "../../src/ap/docStore.js";
import { openDb, type DB } from "../../src/db/open.js";
import { sha256Hex } from "../../src/lib/terms.js";
import { EN } from "../fakes/apInvoices.js";
import { pdfOf } from "../fakes/pdf.js";

export interface LogRow { event: string; subject: string; payload: Record<string, unknown>; actor: string }
type Status = "PENDING_APPROVAL" | "APPROVED" | "EXECUTING" | "EXECUTED" | "FAILED" | "EXPIRED" | "REJECTED" | "SUPERSEDED" | "NEEDS_REAPPROVAL";
type Kind = "invoice_payment" | "bank_file_payment";
interface Request { rid: string; status: Status; kind: Kind; signed: boolean; batch: string | null; blocked: string[] }
/** `closed`: how it was closed where it has no transfer (failure_type, or the reason in words). */
export interface Payout { rid: string; pid: string; status: string; transfer_id: string | null; closed: string | null; replaces: string | null }
interface AwxBatch { id: string; pid: string; status: string; awxId: string | null }
interface Line { key: string; pid: string; rid: string; outcome: string; status: string; credit: boolean; answer: string | null }
interface Record_ { log: LogRow[]; payouts: Payout[]; requests: Record<string, Request>; batches: AwxBatch[]; lines: Line[]; status: string; pid: string | null; paidAt: boolean; /** The bank's newest word on a request id, as the record has it. */ word: Record<string, "live" | "over"> }
/** What the bank has under a request id. asked: it was sent there once, so the host's own record outside the ledger knows it. */
interface AtBank { money: boolean; asked: boolean }

const ANOTHER = ["already_paid", "payout_underway", "filed_at_own_bank", "paid_before_restore"], CHECKS = ["eur_floor", "policy_hold", "payee_changed", "payment_unchecked", "other"];
const sha = (pid: string) => sha256Hex(`terms ${pid}`), NEXT = (rid: string) => `${rid}+`, OVER = ["FAILED", "CANCELLED"], ENDED: Status[] = ["EXPIRED", "SUPERSEDED", "NEEDS_REAPPROVAL"];

export class MadeLife {
  r: Record_ = { log: [], payouts: [], requests: {}, batches: [], lines: [], status: "ready", pid: null, paidAt: false, word: {} };
  readonly bank = new Map<string, AtBank>();
  /** Held by a batch there that is in no list any more. */
  private readonly gone = new Set<string>();
  readonly did: string[] = [];
  private readonly copies: string[] = [];
  private seq = 0;

  private log(event: string, subject: string, payload: Record<string, unknown> = {}, actor = "system"): void { this.r.log.push({ event, subject, payload, actor }); }
  private at(rid: string): AtBank { let b = this.bank.get(rid); if (!b) this.bank.set(rid, b = { money: false, asked: false }); return b; }
  private get q(): Request | null { return this.r.pid ? this.r.requests[this.r.pid]! : null; }
  private row(rid: string): Payout | undefined { return this.r.payouts.find((p) => p.rid === rid); }
  private get mine(): Payout | undefined { return this.q ? this.row(this.q.rid) : undefined; }
  private said(rid: string, live: boolean): void { this.r.word[rid] = live ? "live" : "over"; }
  private to(status: string, payload: Record<string, unknown> = {}, actor = "system"): void { this.log("ap.status", "", { from: this.r.status, to: status, ...payload }, actor); this.r.status = status; }
  private end(event: "executed" | "failed" | "needs_reapproval", more: Record<string, unknown> = {}, batchToo = true): void { const q = this.q!; this.log(`proposal.${event}`, this.r.pid!, more); q.status = event.toUpperCase() as Status; if (q.batch && batchToo) this.log(`proposal.${event}`, q.batch, {}); }
  /** An alarm that the bank held something else than the row (src/payouts/rowConflict.ts): the engine never offers that bill again. */
  private alarmed(): boolean { return this.r.log.some((l) => ["transfer.row_conflict", "transfer.found_after_close", "bank_statement.after_thrown_away"].includes(l.event)); }
  /** Whether the engine offers the bill again: every payout of it is closed (a FAILED one waits for the bank to close it: one live payout per bill, src/db/schema.sql), and there is no such alarm (src/ap/pay.ts). */
  private free(): boolean { return this.r.payouts.every((p) => p.status === "CANCELLED") && !this.alarmed(); }
  private close(p: Payout, how: string | null, batch?: AwxBatch): void { p.status = "CANCELLED"; p.closed = how; if (batch) this.log("transfer.closed_with_batch", p.rid, { request_id: p.rid, proposal_id: p.pid, batch_id: batch.id, how: how ?? batch.status }, "awx-executor"); }
  private marked(pid: string, event: string): boolean { return this.r.log.some((l) => l.event === event && l.subject === pid); }

  /** Whether the record can know of a payment under this id: a payout of its own that is not closed on the bank's or Purser's last word, a word of the bank or the host about it, or a request that stands. */
  private known(rid: string): boolean {
    const p = this.row(rid), word = this.r.word[rid];
    return word === "live" || !!p && !OVER.includes(p.status) && p.status !== "APPROVAL_REJECTED" || !p && !word && Object.entries(this.r.requests).some(([pid, q]) => q.rid === rid && (this.r.pid === pid && ![...ENDED, "REJECTED"].includes(q.status) || this.marked(pid, "transfer.sent_before_restore") || this.marked(pid, "payment.sent_before_restore")));
  }
  /**
   * The request ids under which the bank holds money for this bill and that the record can know of. Not known, and so in no record that is left:
   *   - a payout that a ledger put back holds as rejected in Airwallex's own workflow, and that was sent on there since: the next look at it says so;
   *   - a payout that a ledger put back holds as closed, on the bank's own word that it had none, while the alarm that it had one after all came
   *     later: the next look-up brings it back;
   *   - a request that the ledger put back does not have at all, or that was rejected or closed there, before it was made again and sent (or signed all the same in a life that was forgotten since). The host's register
   *     does have its id, and tells it as soon as the bill is filed again under that id (the step after each step, below);
   *   - a replacement of a failed payout that it does not have: it was sent under the next id without a request of its own. The bill reads as one
   *     whose payout failed. The engine finds it when it looks for later attempts before it sends anything (transfer.ledger_behind).
   */
  held(): string[] { return [...this.bank].filter(([rid, b]) => b.money && this.known(rid) && !this.answered(rid)).map(([rid]) => rid); }
  /** Purser said that another payment of the bill was found, and a person closed it as paid another way: that is the answer, and it reads as paid. */
  private answered(rid: string): boolean { return this.r.status === "paid_elsewhere" && !this.row(rid) && this.r.log.some((l) => l.event === "transfer.in_unknown_batch" && l.payload.request_id === rid); }
  /** The bank holds nothing for this bill, and the record was told so of all that it knows of: nothing is left to be uncertain about. */
  settled(): boolean {
    if (![...this.bank.values()].some((b) => b.asked) || [...this.bank.values()].some((b) => b.money) || this.r.status === "paid" || this.r.status === "bank_file" || this.r.lines.length) return false;
    if (this.r.payouts.some((p) => !OVER.includes(p.status) || this.r.word[p.rid] === "live") || Object.values(this.r.word).includes("live")) return false;
    // A batch there that was found to have it, and that nobody read as ended since.
    if (this.r.log.some((l, k) => l.event === "transfer.in_unknown_batch" && !this.r.log.slice(k).some((o) => o.event === "transfer.unknown_batch_over" && o.payload.request_id === l.payload.request_id))) return false;
    // A payout that nobody at the bank said a word of is over by how it was closed.
    for (const [pid, q] of Object.entries(this.r.requests)) {
      const rows = this.r.payouts.filter((p) => p.pid === pid), stands = this.r.pid === pid;
      if (q.blocked.some((c) => ANOTHER.includes(c)) || q.status === "EXECUTING") return false;
      // Sent to Airwallex before: the payout of a later request under the same id says how that ended. Of a file for the own bank nothing does.
      if (this.marked(pid, "transfer.sent_before_restore") && !this.row(q.rid) || this.marked(pid, "payment.sent_before_restore") && !rows.length) return false;
      if (stands && !rows.length && this.r.log.some((l) => l.event === "proposal.executing" && (l.subject === pid || l.subject === q.batch))) return false; // it began, and is not given back yet: nothing says how far it came
    }
    return true;
  }

  /** Every step that can be taken now, by name. `x`: a random number for what the step itself leaves open. */
  steps(): [string, (x: number) => void][] {
    const { r, q } = this, mine = this.mine, pid = r.pid!, out: [string, (x: number) => void][] = [], can = (name: string, ok: unknown, f: (x: number) => void, often = 1) => { if (ok) for (let i = 0; i < often; i++) out.push([name, f]); };
    // Nor under an id of which the bank was found to have this or a later attempt (planRequestId).
    can("file", r.status === "ready" && this.free() && !r.log.some((l) => l.event === "transfer.ledger_behind" && l.subject === (r.payouts.length ? NEXT(r.payouts.at(-1)!.rid) : "rid")), (x) => {
      // The request id comes from the bill and its closed payouts (src/payouts/requestId.ts): the same one again while none was made under it.
      const p = `P-${++this.seq}`, kind: Kind = x % 5 === 0 ? "bank_file_payment" : "invoice_payment", batch = kind === "invoice_payment" && x % 2 === 0 ? `B-${this.seq}` : null, rid = r.payouts.length ? NEXT(r.payouts.at(-1)!.rid) : "rid";
      r.requests[p] = { rid, status: "PENDING_APPROVAL", kind, signed: false, batch, blocked: [] }; r.pid = p;
      this.log("proposal.created", p, { kind });
      if (batch) { this.log("proposal.created", batch, { kind: "payment_batch" }); this.log("batch.filed", batch, { lines: [{ proposal_id: "P-OTHER" }, { proposal_id: p }] }); }
      this.to("waiting_cfo", { proposal_id: p });
    }, 4);
    can("cosign", q?.status === "PENDING_APPROVAL", () => { this.log("proposal.cosigned", pid, { method: "passkey" }); });
    // Without a signature only an invoice's payment within the limit: a file for the own bank always has one (src/policy/signedApproval.ts ALONE_KINDS).
    can("approve", q?.status === "PENDING_APPROVAL" && r.status === "waiting_cfo", (x) => { if (x % 4 === 0 && q!.kind === "invoice_payment" && !q!.batch) this.log("proposal.within_limit", pid, { limit: "250.00" }); else { this.log("proposal.approved", pid, { method: "passkey", ...(q!.batch ? { batch: { id: q!.batch } } : {}) }, "human"); if (q!.batch) this.log("proposal.approved", q!.batch, { method: "passkey" }, "human"); } q!.status = "APPROVED"; q!.signed = true; }, 6);
    can("refuse", q?.status === "PENDING_APPROVAL", () => { this.log("proposal.rejected", pid, {}, "human"); q!.status = "REJECTED"; });
    can("guard holds", q && !ENDED.includes(q.status) && !this.marked(pid, "guard.hold_set"), () => { this.log("guard.hold_set", pid); }); can("guard lets go", this.marked(pid, "guard.hold_set") && !this.marked(pid, "guard.hold_lifted"), () => { this.log("guard.hold_lifted", pid); });
    can("nobody told", q?.status === "APPROVED", () => { this.log("payment.held_unconfirmed", pid); }); can("told after all", q?.status === "APPROVED", () => { this.log("payment.hold_released", pid); });
    // Only of one that is approved (src/policy/blocked.ts recordBlocked), and so is its end.
    can("a check stops it", q?.status === "APPROVED", (x) => { const all = [...CHECKS, ...ANOTHER], check = all[x % all.length]!; this.log("execution.blocked", q!.batch && x % 2 ? q!.batch : pid, { check, reason: "r" }); q!.blocked.push(check); });
    can("a look-up clears it", q?.status === "APPROVED" && q.blocked.length && ![...this.bank.values()].some((b) => b.money), () => { const ends = ["filed_at_own_bank", "paid_before_restore"]; this.log("execution.lookup_clear", pid, { ends }); q!.blocked = q!.blocked.filter((c) => !ends.includes(c) || !!q!.batch && this.r.log.some((l) => l.event === "execution.blocked" && l.subject === q!.batch)); });
    // Its payout is an item of a batch at Airwallex that this ledger does not know (src/payouts/openBatches.ts): blocked, until that batch is over.
    can("it is in a batch nobody here knows", q?.status === "APPROVED" && !mine && q.kind === "invoice_payment" && !q.blocked.includes("paid_before_restore") && !r.batches.some((b) => b.pid === pid), (x) => {
      const id = x % 2 ? NEXT(q!.rid) : q!.rid; if (this.row(id)) return; Object.assign(this.at(id), { money: true, asked: true }); this.said(id, true);
      this.log("transfer.in_unknown_batch", q!.rid, { proposal_id: pid, request_id: id, awx_batch_id: "awx-other", status: "IN_APPROVAL" }, "awx-executor"); this.log("execution.blocked", pid, { check: "paid_before_restore", reason: "in a batch" }); q!.blocked.push("paid_before_restore");
    });
    // The same of a line of a batch whose own draft stands at Airwallex too, left there by the life that was forgotten: nothing of it is begun. A person submits that draft.
    can("its batch's draft stands there, and another batch has it", q?.status === "APPROVED" && q.batch && !mine && !q.blocked.includes("paid_before_restore") && !this.at(q.rid).asked && !r.batches.some((b) => b.pid === pid), (x) => {
      const id = x % 2 ? NEXT(q!.rid) : q!.rid; if (this.row(id)) return; Object.assign(this.at(id), { money: true, asked: true }); this.said(id, true);
      this.log("awx_batch.left_at_airwallex", `awx-${q!.batch}`, { batch_id: q!.batch, status: "DRAFTING" }, "awx-executor"); this.log("transfer.in_unknown_batch", q!.rid, { proposal_id: pid, request_id: id, awx_batch_id: "awx-other", status: "IN_APPROVAL" }, "awx-executor"); this.log("execution.blocked", q!.batch!, { check: "paid_before_restore", reason: "in a batch" }); q!.blocked.push("paid_before_restore");
    }, 2);
    can("that draft was submitted there, and is adopted", q?.status === "APPROVED" && q.batch && !mine && r.log.some((l) => l.event === "awx_batch.left_at_airwallex" && l.payload.batch_id === q.batch) && !r.batches.some((b) => b.pid === pid), () => {
      this.at(q!.rid).asked = true; // the draft was Purser's own, so the host's register has its lines
      r.batches.push({ id: q!.batch!, pid, status: "IN_APPROVAL", awxId: `awx-${q!.batch}` }); this.log("proposal.executing", q!.batch!); this.log("proposal.executing", pid); q!.status = "EXECUTING"; q!.blocked = [];
      r.payouts.push({ rid: q!.rid, pid, status: "IN_APPROVAL", transfer_id: null, closed: null, replaces: null }); this.log("awx_batch.adopted", `awx-${q!.batch}`, { batch_id: q!.batch }, "awx-executor"); this.end("executed", { status: "IN_APPROVAL" });
    }, 6);
    // Asked again before anything of the bill is sent, whichever request it is for.
    const elsewhere = r.log.filter((l) => l.event === "transfer.in_unknown_batch").map((l) => l.payload.request_id as string).find((id) => this.at(id).money && r.word[id] === "live" && (!this.row(id) || !this.row(id)!.transfer_id && this.row(id)!.status === "CANCELLED"));
    // Booked there, and listed no more: asked for by its own id it does not say that it ended unpaid, so the bill stays as it is (heldInUnknownBatches).
    can("that batch is booked, and then no longer listed", elsewhere && !this.gone.has(elsewhere), () => { this.gone.add(elsewhere!); if (q?.status === "APPROVED" && !mine && q.kind === "invoice_payment") { this.log("execution.blocked", pid, { check: "paid_before_restore", reason: "in a batch that is not seen to have ended" }); q.blocked.push("paid_before_restore"); } });
    can("that batch ends, and is looked up", elsewhere && !this.gone.has(elsewhere) && q?.status === "APPROVED" && !mine && q.kind === "invoice_payment" && elsewhere, () => { Object.assign(this.at(elsewhere!), { money: false, asked: false }); this.said(elsewhere!, false); this.log("transfer.unknown_batch_over", elsewhere!, { request_id: elsewhere, awx_batch_id: "awx-other" }, "awx-executor"); if (q!.blocked.includes("paid_before_restore")) this.log("execution.lookup_clear", pid, { ends: ["paid_before_restore"] }); q!.blocked = q!.blocked.filter((c) => c !== "paid_before_restore" || r.log.some((l) => l.event === "execution.blocked" && l.subject === q!.batch)); }, 2);
    const begin = () => { if (q!.batch) this.log("proposal.executing", q!.batch); this.log("proposal.executing", pid); q!.status = "EXECUTING"; q!.blocked = q!.batch ? q!.blocked : []; };
    const made = (how: string | null = null): Payout => { const p: Payout = { rid: q!.rid, pid, status: "SUBMITTING", transfer_id: null, closed: how, replaces: null }; r.payouts.push(p); return p; };
    can("a stop before it began", q?.batch && q.status === "APPROVED" && !mine, () => { this.log("proposal.executing", q!.batch!); this.log("proposal.failed", q!.batch!); this.log("batch.partly_paid", q!.batch!, { paid: 0, of: 2 }); });

    // On its own, or line by line.
    const awx = r.batches.find((b) => b.pid === pid && b.status !== "REFUSED"), runs = q && ["APPROVED", "EXECUTING", "FAILED"].includes(q.status) && r.status === "waiting_cfo" && q.kind === "invoice_payment" && !(elsewhere && !mine);
    can("run", runs && !awx && (!mine || mine.status === "SUBMITTING"), (x) => {
      const b = this.at(q!.rid);
      // The bank has a later attempt of the bill: asked before the first send (src/payouts/requestId.ts refuseIfLedgerBehind), and nothing is written of this one.
      const later = !mine && [NEXT(q!.rid), NEXT(NEXT(q!.rid))].find((id) => this.at(id).asked && !this.row(id));
      begin();
      if (later) { this.log("transfer.ledger_behind", q!.rid, { request_id: q!.rid, later, status: this.at(later).money ? "PAID" : "FAILED", approval_sha256: sha(pid) }, "awx-executor"); this.said(later, this.at(later).money); this.end("failed"); return; }
      if (x % 9 === 8) return; // the process died before its payout was written
      if (!mine && x % 9 === 7) { this.end("failed"); return; }
      const row = mine ?? made();
      if (b.asked && (b.money || !mine)) {
        if (!b.money) { this.log("transfer.left_open", q!.rid, { request_id: q!.rid, transfer_id: "tr-dead", status: "FAILED" }); this.said(q!.rid, false); this.end("failed"); return; }
        row.transfer_id = `tr-${q!.rid}`; row.status = "PROCESSING"; this.log("transfer.adopted", row.transfer_id, { request_id: q!.rid, status: "PROCESSING" }, "awx-executor"); this.said(q!.rid, true); this.end("executed"); return;
      }
      const how = ["sent", "sent", "refused", "lost and held", "lost and held", "lost, never there", "died, held", "held back"][x % 8]!;
      if (how === "held back" && !mine) { this.close(row, "held_by_purser"); this.log("transfer.held_before_create", q!.rid, { request_id: q!.rid, proposal_id: pid }, "awx-executor"); this.end("failed"); return; }
      b.asked = true;
      if (how === "refused" && !mine) { this.close(row, "refused by Airwallex at create: 400"); b.asked = false; this.log("transfer.refused", q!.rid, { request_id: q!.rid }, "awx-executor"); this.said(q!.rid, false); this.end("failed"); return; }
      if (how !== "lost, never there") b.money = true;
      if (how === "died, held") return;
      if (how === "sent") { row.transfer_id = `tr-${q!.rid}`; row.status = "PROCESSING"; this.log("transfer.created", row.transfer_id, { request_id: q!.rid, status: "PROCESSING" }, "awx-executor"); this.said(q!.rid, true); this.end("executed"); return; }
      this.log("transfer.ambiguous", q!.rid, { request_id: q!.rid }); this.log("transfer.left_open", q!.rid, { request_id: q!.rid, transfer_id: null, status: null }); this.end("failed");
    }, 5);

    // As one Airwallex batch (src/executors/airwallexBatch.ts): the payouts are written with the batch, a draft is read back, and then it is submitted or refused.
    const refuse = (b: AwxBatch, row: Payout) => { b.status = "REFUSED"; this.close(row, "READ_BACK_DIFFERS", b); this.log("awx_batch.refused_and_deleted", b.awxId ?? b.id, { batch_id: b.id }, "awx-executor"); if (q!.status === "EXECUTING") this.end("needs_reapproval", { batch_id: b.id }); else { this.log("proposal.needs_reapproval", pid, { from: "FAILED" }); q!.status = "NEEDS_REAPPROVAL"; } };
    const readBack = (b: AwxBatch, row: Payout, x: number) => {
      const own = this.at(q!.rid), next = NEXT(q!.rid), later = [next, NEXT(next)].find((id) => this.at(id).asked && !this.row(id));
      this.log("awx_batch.read_back", b.awxId!, { batch_id: b.id, agrees: true }, "awx-executor");
      // Another payment of it at the bank, under its own id or a later one, found while the draft is read back: said of the bill's next id, and the draft is deleted.
      if (own.asked || later) { const id = later ?? q!.rid, money = this.at(id).money; this.log("transfer.ledger_behind", next, { request_id: next, later: id, status: money ? "PAID" : "FAILED", approval_sha256: sha(pid) }, "awx-executor"); this.said(id, money); refuse(b, row); return; }
      if (x % 6 === 0) { refuse(b, row); return; }
      if (x % 6 === 1) { b.status = "DELETING"; this.end("failed"); return; } // the deletion's answer was lost
      own.asked = true; b.status = "IN_APPROVAL";
      if (x % 6 === 2) { b.status = "DRAFTING"; this.end("failed"); return; } // submitted there, and the answer lost
      row.status = "IN_APPROVAL"; this.log("awx_batch.submitted", b.awxId!, { batch_id: b.id, status: "IN_APPROVAL" }, "awx-executor"); this.end("executed", { status: "IN_APPROVAL" });
    };
    can("run as one Airwallex batch", runs && q!.batch && !awx && !mine && !r.batches.some((b) => b.pid === pid), (x) => {
      const b: AwxBatch = { id: q!.batch!, pid, status: "CREATING", awxId: null }; r.batches.push(b); begin(); const row = made();
      if (x % 7 === 6) { this.log("awx_batch.error", b.id, {}); this.end("failed"); return; } // no answer to its creation
      b.awxId = `awx-${b.id}`; b.status = "DRAFTING"; this.log("awx_batch.created", b.awxId, { batch_id: b.id, status: "DRAFTING" }, "awx-executor");
      // A payment of the bill that Purser does not know of, made while the draft stands.
      if (x % 5 === 0) Object.assign(this.at(x % 2 ? NEXT(q!.rid) : q!.rid), { money: x % 3 !== 0, asked: true });
      readBack(b, row, x);
    }, 9);
    can("a batch begun is run again", runs && q!.status === "FAILED" && awx && ["DRAFTING", "DELETING"].includes(awx.status) && mine?.status === "SUBMITTING", (x) => {
      begin(); if (awx!.status === "DELETING") { refuse(awx!, mine!); return; }
      // Submitted at Airwallex, and not as it was signed: no payment of ours, and its items may be paid all the same.
      if (this.at(q!.rid).asked && x % 4 === 0) { awx!.status = "IN_APPROVAL"; mine!.status = "IN_APPROVAL"; this.log("awx_batch.submitted_differs", awx!.awxId!, { batch_id: awx!.id, status: "IN_APPROVAL" }, "awx-executor"); this.end("needs_reapproval"); return; }
      if (this.at(q!.rid).asked) { awx!.status = "IN_APPROVAL"; mine!.status = "IN_APPROVAL"; this.log("awx_batch.adopted", awx!.awxId!, { batch_id: awx!.id }, "awx-executor"); this.end("executed", { status: "IN_APPROVAL" }); } else readBack(awx!, mine!, x);
    }, 2);
    const waits = r.batches.find((b) => b.status === "IN_APPROVAL" && this.row(r.requests[b.pid]!.rid)?.status === "IN_APPROVAL"), line = waits && this.row(r.requests[waits.pid]!.rid)!;
    can("its batch is followed", waits, (x) => {
      const how = ["BOOKED", "BOOKED", "BOOKED", "BOOKING_FAILED", "CANCELLED", "FAILED", "APPROVAL_REJECTED"][x % 7]!, was = waits!.status; waits!.status = how === "BOOKING_FAILED" ? "PARTIALLY_BOOKED" : how;
      if (how === "BOOKED") { this.at(line!.rid).money = true; line!.transfer_id = `tr-${line!.rid}`; line!.status = "SCHEDULED"; this.said(line!.rid, true); }
      else if (how === "BOOKING_FAILED") this.close(line!, how, waits!);
      else if (how === "APPROVAL_REJECTED") { line!.status = how; this.log("transfer.refused_at_airwallex", line!.pid, { request_id: line!.rid, status: how }, "awx-executor"); }
      else this.close(line!, null, waits!);
      this.log("awx_batch.status", waits!.awxId!, { batch_id: waits!.id, status: waits!.status, was }, "awx-executor");
    }, 5);
    // The hourly look at drafts that were left (src/executors/batchDrafts.ts): over, and past their window.
    const left = r.batches.find((b) => ["CREATING", "DRAFTING", "DELETING"].includes(b.status) && ["FAILED", ...ENDED].includes(r.requests[b.pid]!.status) && !r.log.some((l) => l.event === "awx_batch.draft_left" && l.subject === (b.awxId ?? b.id)));
    can("its draft is finished", left, () => {
      const p = r.requests[left!.pid]!, row = this.row(p.rid)!, key = left!.awxId ?? left!.id;
      if (this.at(p.rid).asked && left!.status !== "DELETING" || this.at(p.rid).money) { this.log("awx_batch.draft_left", key, { batch_id: left!.id }, "awx-executor"); return; }
      if (!left!.awxId) { this.log("awx_batch.not_at_bank", key, { batch_id: left!.id }, "awx-executor"); left!.status = "REFUSED"; this.close(row, "closed_unsent", left!); this.log("awx_batch.never_made", key, { batch_id: left!.id }, "awx-executor"); }
      else { left!.status = "REFUSED"; this.close(row, "READ_BACK_DIFFERS", left!); this.log("awx_batch.refused_and_deleted", key, { batch_id: left!.id }, "awx-executor"); }
      this.log("proposal.needs_reapproval", left!.pid, { from: p.status }); p.status = "NEEDS_REAPPROVAL";
    }, 2);

    const lost = r.payouts.find((p) => p.status === "SUBMITTING" && r.requests[p.pid]!.kind === "invoice_payment" && !p.replaces && !r.batches.some((b) => b.pid === p.pid && b.status !== "REFUSED"));
    can("the bank is asked", lost, () => {
      const b = this.at(lost!.rid), p = r.requests[lost!.pid]!;
      if (b.money) { lost!.transfer_id = `tr-${lost!.rid}`; lost!.status = "PROCESSING"; this.log("transfer.adopted", lost!.transfer_id, { request_id: lost!.rid, status: "PROCESSING" }, "awx-executor"); this.said(lost!.rid, true); if (p.status === "FAILED") { this.log("proposal.executed", lost!.pid); p.status = "EXECUTED"; } }
      // Not one that its host says went in a batch: nothing found there proves nothing (src/payouts/neverSent.ts).
      else if (["FAILED", ...ENDED].includes(p.status) && !(this.marked(lost!.pid, "transfer.sent_before_restore") && p.batch)) { this.log("transfer.not_at_bank", lost!.rid, { request_id: lost!.rid }, "awx-executor"); this.log("transfer.never_sent", lost!.rid, { request_id: lost!.rid, proposal_id: lost!.pid }, "awx-executor"); this.said(lost!.rid, false); this.close(lost!, "closed_unsent"); }
    }, 2);
    can("a webhook names another transfer than was signed", lost && this.at(lost.rid).money && !r.log.some((l) => l.event === "transfer.adopt_refused" && l.subject === lost.rid), () => { this.said(lost!.rid, true); this.log("transfer.adopt_refused", lost!.rid, { request_id: lost!.rid, proposal_id: lost!.pid, airwallex_transfer: { id: "tr-odd", status: "PROCESSING" } }, "awx-executor"); });
    const there = r.payouts.find((p) => p.transfer_id && ["SCHEDULED", "PROCESSING", "SENT", "PAID"].includes(p.status));
    can("the bank fails it or sends it back", there && this.at(there.rid).money, () => { this.at(there!.rid).money = false; });
    can("its state is read", there, (x) => {
      const was = there!.status; there!.status = this.at(there!.rid).money ? was === "PAID" || x % 2 ? "PAID" : "SENT" : "FAILED"; this.said(there!.rid, this.at(there!.rid).money);
      this.log("transfer.status", there!.transfer_id!, { status: there!.status }, "awx-executor"); if (there!.status === "FAILED" && x % 2) this.log("payment.rationale", there!.pid, { outcome: "failed" });
      if (was === "PAID" && there!.status !== "PAID") { this.log("transfer.returned_after_paid", there!.transfer_id!, { status: there!.status }, "awx-executor"); if (r.status === "paid") this.to("needs_review", {}, "awx-executor"); }
    }, 2);
    const dead = r.payouts.find((p) => p.status === "FAILED" && p.transfer_id);
    can("the bank closes a failed one", dead, () => { dead!.status = "CANCELLED"; this.said(dead!.rid, false); this.log("transfer.status", dead!.transfer_id!, { status: "CANCELLED" }, "awx-executor"); }, 3);
    can("rejected in Airwallex", there?.status === "PROCESSING", () => { this.at(there!.rid).money = false; there!.status = "APPROVAL_REJECTED"; this.said(there!.rid, false); this.log("transfer.awaiting_airwallex_approval", there!.transfer_id!, { status: "IN_APPROVAL" }, "awx-executor"); this.log("transfer.refused_at_airwallex", there!.pid, { request_id: there!.rid, status: "APPROVAL_REJECTED" }, "awx-executor"); });
    const no = r.payouts.find((p) => p.status === "APPROVAL_REJECTED" && p.transfer_id);
    can("sent on there all the same", no, () => { this.at(no!.rid).money = true; no!.status = "PROCESSING"; this.said(no!.rid, true); this.log("transfer.status", no!.transfer_id!, { status: "PROCESSING" }, "awx-executor"); this.log("transfer.refusal_ended_at_airwallex", no!.pid, { request_id: no!.rid, status: "PROCESSING" }, "awx-executor"); }, 2);
    can("the bank's transfer is not what was signed", there?.status === "PROCESSING" && r.status === "waiting_cfo" && r.pid === there.pid, () => { this.log("transfer.terms_changed_at_airwallex", there!.transfer_id!, { request_id: there!.rid, status: "PROCESSING" }, "awx-executor"); this.log("transfer.follow_refused", there!.transfer_id!, { request_id: there!.rid, reason: "changed" }, "awx-executor"); this.to("needs_review", {}, "awx-executor"); });
    // A failed payout is sent once more under the next id, by the same signature: the request does not begin a second time (src/executors/replaceFailed.ts).
    can("a failed one is replaced", mine?.status === "CANCELLED" && mine.transfer_id && !r.log.some((l) => l.event === "transfer.returned_after_paid" && l.subject === mine.transfer_id) && !r.payouts.some((p) => p.replaces === mine.rid) && this.free() && !this.at(NEXT(mine.rid)).asked, (x) => {
      const rid = NEXT(mine!.rid), money = x % 3 !== 2, noAnswer = x % 2 === 1; this.bank.set(rid, { money, asked: money || noAnswer });
      const row: Payout = { rid, pid: mine!.pid, status: noAnswer ? "SUBMITTING" : money ? "PROCESSING" : "CANCELLED", transfer_id: !noAnswer && money ? `tr-${rid}` : null, closed: null, replaces: mine!.rid }; r.payouts.push(row);
      if (row.transfer_id) { this.log("transfer.created", row.transfer_id, { request_id: rid, replaces: mine!.rid, status: "PROCESSING" }, "awx-executor"); this.log("transfer.replaced", mine!.rid, { proposal_id: mine!.pid, replacement_request_id: rid }, "awx-executor"); this.said(rid, true); }
      else if (!noAnswer) row.closed = "replacement refused by Airwallex at create: 400";
    }, 2);
    can("booked as paid", mine?.status === "PAID" && ["waiting_cfo", "needs_review"].includes(r.status) && !this.alarmed(), () => { r.paidAt = true; this.to("paid", {}, "awx-executor"); });
    can("its time is over", q && ["PENDING_APPROVAL", "APPROVED", "FAILED"].includes(q.status), (x) => { const e = ["proposal.expired", "proposal.cancelled", "proposal.superseded"][q!.status === "FAILED" || q!.batch ? 0 : x % 3]!; this.log(e, pid); q!.status = e === "proposal.expired" ? "EXPIRED" : e === "proposal.cancelled" ? "NEEDS_REAPPROVAL" : "SUPERSEDED"; });
    can("given back", q && r.status === "waiting_cfo" && ["FAILED", "REJECTED", ...ENDED].includes(q.status) && r.payouts.every((p) => OVER.includes(p.status)) && !this.marked(pid, "transfer.sent_before_restore"), () => {
      if (q!.status === "REJECTED") { this.to("rejected", {}, "human"); return; }
      // Its payout had a transfer, or an alarm: that is no payment that was never made (src/ap/pay.ts).
      if (mine?.transfer_id || this.alarmed()) { this.to("needs_review", {}, "awx-executor"); return; }
      if (q!.status === "FAILED") { this.log("proposal.needs_reapproval", pid, { from: "FAILED" }); q!.status = "NEEDS_REAPPROVAL"; } r.pid = null; this.to("ready", {});
    }, 3);
    // The bank turns out to hold it after all, or to have held one that failed there: the alarm is written in the moment that it is found.
    const shut = r.payouts.find((p) => p.status === "CANCELLED" && !p.transfer_id && (this.r.word[p.rid] !== "live" || this.at(p.rid).money) && !r.log.some((l) => l.payload.request_id === p.rid && ["transfer.found_after_close", "bank_statement.after_thrown_away"].includes(l.event)));
    can("found after it was closed", shut, (x) => {
      const b = this.at(shut!.rid), file = r.requests[shut!.pid]!.kind === "bank_file_payment", money = b.money || file || x % 4 !== 0; Object.assign(b, { money, asked: true });
      if (file) this.log("bank_statement.after_thrown_away", "line-9", { request_id: shut!.rid, proposal_id: shut!.pid }); else this.log("transfer.found_after_close", `tr-late-${shut!.rid}`, { request_id: shut!.rid, status: money ? "PROCESSING" : "FAILED" }, "awx-executor");
      this.said(shut!.rid, money); if (r.status === "ready") this.to("needs_review", {}, "awx-executor");
    });
    const other = r.payouts.find((p) => p.status === "CANCELLED" && !p.transfer_id && r.requests[p.pid]!.kind === "invoice_payment" && !this.at(p.rid).money && !r.log.some((l) => l.event === "transfer.row_conflict"));
    can("a late answer about a closed one", other, () => { Object.assign(this.at(other!.rid), { money: true, asked: true }); this.said(other!.rid, true); this.log("transfer.row_conflict", `tr-other-${other!.rid}`, { request_id: other!.rid, row_status: "CANCELLED", status: "PROCESSING" }, "awx-executor"); if (r.status === "ready") this.to("needs_review", {}, "awx-executor"); });
    const late = r.log.findLast((l) => ["transfer.found_after_close", "transfer.row_conflict"].includes(l.event) && r.word[l.payload.request_id as string] === "live" && this.at(l.payload.request_id as string).money && this.row(l.payload.request_id as string)?.status === "CANCELLED");
    can("what was found there fails, and is read again", late, (x) => { const rid = late!.payload.request_id as string; this.at(rid).money = false; this.said(rid, false); this.log("transfer.status", late!.subject, { status: x % 2 ? "FAILED" : "CANCELLED", request_id: rid, read: "read again" }, "awx-executor"); }, 3);
    const strange = [...this.bank].find(([rid, b]) => b.money && !this.row(rid) && this.r.word[rid] === "live" && r.log.some((l) => l.event === "transfer.ledger_behind" && l.payload.later === rid));
    can("the bank fails one this ledger does not know, and says so", strange, () => { const [rid, b] = strange!; b.money = false; this.said(rid, false); const was = r.log.findLast((l) => l.event === "transfer.ledger_behind" && l.payload.later === rid)!; this.log("transfer.ledger_behind", was.subject, { ...was.payload, status: "FAILED" }, "awx-executor"); }, 6);

    // A file for the company's own bank.
    // Never once the bank was found to have another payment of this bill (src/agents/euroBill.ts otherPayoutForBill, asked by the guard).
    can("its file is made", q?.kind === "bank_file_payment" && q.status === "APPROVED" && !mine && !this.alarmed() && !this.at(q.rid).asked, () => { begin(); this.log("bank_file.submitting", q!.rid, { proposal_id: pid }); const row = made(); row.status = "FILED"; this.log("bank_file.filed", q!.rid, { proposal_id: pid }); this.end("executed", { status: "FILED" }); this.at(q!.rid).asked = true; }, 4);
    const file = mine?.status === "FILED" ? mine : null, lineOf = (outcome: string, status = "BOOK", credit = false) => { r.lines.push({ key: `line-${r.lines.length + 1}`, pid, rid: file!.rid, outcome, status, credit, answer: null }); this.log(`bank_statement.${outcome}`, `line-${r.lines.length}`, { request_id: file!.rid, proposal_id: pid }); };
    const lastLine = () => r.lines.filter((l) => l.pid === pid).at(-1);
    can("somebody took the file, and the bank carried it out", file && !this.at(file.rid).money && !lastLine(), () => { this.log("bank_file.downloaded", file!.rid, { proposal_id: pid }, "human"); this.at(file!.rid).money = true; }, 2);
    can("the statement says so", file && this.at(file.rid).money && !lastLine(), (x) => { if (x % 2) lineOf("pending", "PDNG"); else lineOf("booked"); });
    can("its statement says something odd", file && this.at(file.rid).money && !lastLine(), (x) => { lineOf(["amount_mismatch", "currency_mismatch", "iban_mismatch", "duplicate_booking", "booked_before_file", "conflicting_restatement"][x % 6]!); });
    can("an owner says so", file && this.at(file.rid).money && lastLine() && !["booked", "pending"].includes(lastLine()!.outcome) && !lastLine()!.answer, () => { lastLine()!.answer = "paid"; this.log("bank_statement.check_cleared", lastLine()!.key, { proposal_id: pid, answer: "paid" }, "human"); });
    can("its bank sends it back", file && this.at(file.rid).money && lastLine()?.outcome === "booked", () => { this.at(file!.rid).money = false; lineOf("returned", "BOOK", true); });
    can("the return is taken back", file && !this.at(file.rid).money && lastLine()?.outcome === "returned", () => { this.at(file!.rid).money = true; lineOf("return_reversed"); }, 3);
    can("the file is thrown away", file && !this.at(file.rid).money && !lastLine(), (x) => { this.close(file!, x % 2 ? "file_thrown_away" : "bank_file_given_back"); this.log(x % 2 ? "bank_file.thrown_away" : "bank_file.given_back", file!.rid, { proposal_id: pid }, "human"); r.pid = null; this.to(x % 2 ? "ready" : "needs_review", {}); q!.status = "EXECUTED"; }, 2);

    // The checks and a person, about the invoice itself.
    can("the checks hold it", ["ready", "waiting_cfo", "needs_review"].includes(r.status) && !file, (x) => { this.to(["blocked", "needs_review", "needs_vendor"].filter((s) => s !== r.status)[x % 2]!); });
    can("let go", ["blocked", "needs_review", "needs_vendor"].includes(r.status) && this.free() && (!q || ENDED.includes(q.status)), () => { r.pid = null; this.to("ready", {}, "human"); });
    can("a person rejects it", ["ready", "blocked", "needs_review", "needs_vendor"].includes(r.status) && this.did.length % 2, () => { this.to("rejected", {}, "human"); });
    // Its payout never got an answer and its time is over: a person may close the bill all the same, and that payout stays as it is (src/ap/paidElsewhere.ts stoppedForGood).
    can("stopped for good, and closed as paid another way", r.status === "waiting_cfo" && q && ENDED.includes(q.status) && mine?.status === "SUBMITTING" && !mine.transfer_id && r.payouts.every((p) => p === mine || p.status === "CANCELLED"), () => { this.log("ap.status", "", { from: "waiting_cfo", to: "blocked" }, "human"); this.log("ap.paid_elsewhere", "", { how: "own_bank", was: "waiting_cfo" }, "human"); r.status = "paid_elsewhere"; }, 2);
    can("paid another way", ["ready", "blocked", "needs_review"].includes(r.status) && this.free() && (!q || ENDED.includes(q.status)) && this.did.length % 2, () => { this.log("ap.paid_elsewhere", "", { how: "bank" }, "human"); this.to("paid_elsewhere", {}, "human"); });
    can("a copy is kept", this.did.length % 3 === 1, () => { this.copies.push(JSON.stringify(r)); });
    can("the ledger is put back", this.copies.length && this.did.length % 3 === 0, (x) => { this.r = JSON.parse(this.copies[x % this.copies.length]!) as Record_; });
    return out;
  }

  /** Takes the `k`-th step of those that can be taken; then the engine opens, and asks its host what went out (cloud/src/engine/payoutsKept.ts). */
  /** A life told step by step: the step of this name, where it can be taken. */
  take(name: string, x = 1): void { const s = this.steps().find(([n]) => n === name); if (!s) throw new Error(`"${name}" cannot be taken after: ${this.did.join("; ")}`); this.did.push(name); s[1](x); }
  step(k: number, x: number): void {
    const all = this.steps(); if (!all.length) { this.did.push("nothing"); return; }
    const [name, f] = all[k % all.length]!; f(x); this.did.push(name);
    const { r } = this;
    for (const [pid, q] of Object.entries(r.requests)) {
      if (this.row(q.rid) || !this.bank.get(q.rid)?.asked || !(["PENDING_APPROVAL", "APPROVED", "EXECUTING"].includes(q.status) || ["FAILED", "EXPIRED"].includes(q.status) && r.pid === pid)) continue;
      if (q.kind === "bank_file_payment") {
        if (q.status === "PENDING_APPROVAL") { if (!this.marked(pid, "payment.sent_before_restore")) this.log("payment.sent_before_restore", pid, { request_id: q.rid, where: "own_bank_file" }); }
        else if (q.status === "APPROVED" && !q.blocked.includes("filed_at_own_bank")) { this.log("execution.blocked", pid, { check: "filed_at_own_bank", reason: "filed" }); q.blocked.push("filed_at_own_bank"); }
        continue;
      }
      const again = this.marked(pid, "transfer.sent_before_restore"); if (again && !(q.signed && r.payouts.every((p) => p.status === "CANCELLED"))) continue;
      const back = q.signed && r.payouts.every((p) => p.status === "CANCELLED"); // one live payout per bill: the one that stands is followed
      if (back) r.payouts.push({ rid: q.rid, pid, status: "SUBMITTING", transfer_id: null, closed: null, replaces: null });
      this.log("transfer.sent_before_restore", pid, { request_id: q.rid, payout_row: back ? "put back" : "none", in_batch: !!q.batch }); this.said(q.rid, true);
    }
  }
}

let empty: { image: Buffer; bill: string } | null = null;
const docs = new Map<string, Buffer>(), store = { put: (sha: string, b: Uint8Array) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p: string) => docs.get(p)! };
const T = Date.parse("2026-11-10T09:00:00.000Z"), when = (k: number) => new Date(T + k * 60_000);
/** A ledger with one bill in it, read and ready: what every made life starts from. */
async function start(): Promise<{ image: Buffer; bill: string }> {
  if (empty) return empty;
  const db = openDb(":memory:"); useDocStore(db, store as never);
  const got = await ingestDocument(db, { dir: "", reader: { ask: async (_a: unknown, f: () => unknown) => ({ value: f(), source: "fallback", model: null, note: "" }) } as unknown as Asker, now: () => new Date(T) }, { bytes: await pdfOf(EN), filename: "invoice.pdf", source: "upload" });
  if (got.kind !== "invoice") throw new Error(got.kind);
  // The bill as the payments name it: what a proposal's terms and a payout's row carry.
  db.pragma("foreign_keys = OFF"); db.prepare("UPDATE ap_invoices SET status = 'ready', findings_json = '[]'").run();
  empty = { image: db.serialize(), bill: got.invoice.id }; db.close(); return empty;
}
/** The record as a ledger of the engine's own shape. `bill`: its invoice there. */
export async function ledgerOf(m: MadeLife): Promise<{ db: DB; bill: string }> {
  const { image, bill } = await start(), db = new Database(image) as unknown as DB, { r } = m; useDocStore(db, store as never);
  db.pragma("foreign_keys = OFF"); db.pragma("ignore_check_constraints = ON");
  const i = db.prepare("SELECT invoice_no, vendor, total FROM ap_invoices WHERE id = ?").get(bill) as { invoice_no: string; vendor: string; total: string }, no = `${i.invoice_no} · ${i.vendor}`, at = when(0).toISOString();
  const put = (t: string, o: Record<string, unknown>) => db.prepare(`INSERT INTO ${t} (${Object.keys(o).join(", ")}) VALUES (${Object.keys(o).map(() => "?").join(", ")})`).run(...Object.values(o));
  db.transaction(() => {
    for (const [pid, q] of Object.entries(r.requests)) {
      put("proposals", { proposal_id: pid, kind: q.kind, terms_json: JSON.stringify({ kind: q.kind, proposal_id: pid, transfer_request_id: q.rid, invoice_no: no, amount: i.total, currency: "EUR" }), terms_sha256: sha(pid), created_by: "treasury", status: q.status, expires_at: when(9_999).toISOString(), created_at: at });
      if (q.signed) put("approvals", { proposal_id: pid, decision: "APPROVED", approved_sha256: sha(pid), approver: "cfo", method: "passkey", typed_prefix: "", created_at: at });
      if (q.batch) put("batch_lines", { batch_id: q.batch, proposal_id: pid, position: 0, terms_sha256: sha(pid) });
    }
    for (const b of r.batches) put("awx_batches", { batch_id: b.id, request_id: `req-${b.id}`, awx_batch_id: b.awxId, status: b.status, batch_sha256: sha(b.id), updated_at: at });
    for (const p of r.payouts) {
      const refused = / at create: /.test(p.closed ?? "");
      put("transfers", { request_id: p.rid, transfer_id: p.transfer_id, invoice_no: no, amount: i.total, currency: "EUR", method: r.requests[p.pid]!.kind === "bank_file_payment" ? "BANK_FILE" : "SWIFT", fee_estimate: "0.00", status: p.status, failure_type: refused ? "invalid_argument" : p.closed, failure_reason: refused ? p.closed : null, replaces_request_id: p.replaces, approval_sha256: sha(p.pid), updated_at: at });
      if (r.requests[p.pid]!.kind === "bank_file_payment") put("bank_files", { proposal_id: p.pid, request_id: p.rid, terms_sha256: sha(p.pid), msg_id: `m-${p.rid}`, xml: "<x/>", xml_sha256: sha(p.rid), filed_at: at });
    }
    for (const l of r.lines) {
      put("bank_statement_entries", { entry_key: l.key, statement_sha256: sha("stmt"), stmt_id: "s", request_id: l.rid, proposal_id: l.pid, outcome: l.outcome, entry_status: l.status, credit_debit: l.credit ? "CRDT" : "DBIT", reversal: l.outcome === "return_reversed" ? 1 : 0, amount_cents: 100, currency: "EUR", expected_amount_cents: 100, booking_date: "2026-11-12", remittance: "", detail: "x", content_sha256: sha(l.key), recorded_at: at });
      if (l.answer) put("bank_statement_clears", { entry_key: l.key, proposal_id: l.pid, answer: l.answer, reason: "the bank said so", cleared_by: "owner", cleared_at: when(5_000).toISOString() });
    }
    r.log.forEach((l, k) => { audit(db, l.actor as never, l.event, l.subject || bill, l.payload as never, when(k + 1)); });
    // Closed as paid another way: a record of its own beside the invoice, which keeps the status it had (src/ap/paidElsewhere.ts).
    const away = r.status === "paid_elsewhere"; if (away) put("ap_paid_elsewhere", { invoice_id: bill, how: "own_bank", paid_on: "2026-11-12", invoice_no: i.invoice_no, vendor: i.vendor, was: "ready", closed_by: "owner", closed_at: when(5_000).toISOString() });
    db.prepare("UPDATE ap_invoices SET status = ?, proposal_id = ?, paid_at = ?, findings_json = ? WHERE id = ?").run(away ? "ready" : r.status, r.pid, r.paidAt ? when(5_000).toISOString() : null, ["blocked", "needs_review", "needs_vendor"].includes(r.status) ? JSON.stringify([{ code: "duplicate", level: "block", detail: "x" }]) : "[]", bill);
  })();
  return { db, bill };
}
