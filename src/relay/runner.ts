// The runner's side of the relay (tier 2 item 5): one sync call pushes the state when the ledger changed, delivers
// the verdicts on earlier submissions, and collects new ones. Each submission is verified and decided here
// (src/passkey/process.ts); an approval then runs its executor while the syncs go on, and its outcome is reported
// on the same ticket.

import { mfaOn } from "./config.js";
import { signApprovals, type DisplayKey } from "./sign.js";
import { redactSecrets } from "../lib/redact.js";
import type { DB } from "../db/open.js";
import { processAssertion, processPolicyRequest, processRegistration, type InboxItem } from "../passkey/process.js";
import { expireDue } from "../policy/approvals.js";
import { hashFirst } from "../policy/hashFirst.js";
import { cancelWindowOf, cooldownRefusal, dueAfterWindow } from "../policy/cooldown.js";
import type { RelayConfig } from "./config.js";
import { buildRelayState, stateHash } from "./state.js";
import type { RelayedHook } from "../policy/cardHooks.js";
import { RELAY_SIG_HEADER, RUNNER_SIG_HEADER, signRelayRequest, signRunnerRequest, unsignedStamp } from "../../worker/src/relaySig.js";
import type { RunnerKeyFile } from "./runnerKey.js";

export interface Ack {
  ticket: string;
  status: string;
  message: string;
}

export interface RunnerDeps {
  db: DB;
  cfg: RelayConfig;
  fetch: typeof fetch;
  /** Runs an approved proposal (src/executors). The executor re-checks the approved hash itself. */
  execute: (db: DB, proposalId: string) => Promise<void>;
  log: (line: string) => void;
  now?: () => Date;
  /** The approver's name on passkeys enrolled here. */
  label?: string;
  /** Signs the approvals the phone decides on (M3). Without it the phone refuses to sign anything. */
  signer?: DisplayKey;
  /** Handles one Airwallex webhook the relay kept (src/policy/cardHooks.ts) and says what happened. Without it the
   *  runner leaves them on the relay. */
  onHook?: (hook: RelayedHook) => string;
  /** Drafts rules from the CFO's words (P2, src/policy/fromText.ts) and says what became of them. Without it the
   *  runner refuses such texts. */
  draftPolicy?: (text: string) => Promise<{ proposalId: string | null; message: string }>;
  /** Ask Purser: answers a chat message from the phone, proposing a task card when it fits the policy. */
  ask?: (text: string, ticket: string) => Promise<{ proposalId: string | null; reply: string }>;
  /**
   * Tells Slack or Teams about each proposal that waits for the CFO, once, with a link to its passkey page
   * (src/integrations/approvalNotify.ts). Called after a sync, so the relay already holds what the link opens; never
   * awaited by the sync, so a slow or failing webhook holds up nothing.
   */
  notify?: {
    announce(db: DB, proposalIds: string[], now: Date): Promise<void>;
    /** 30 Nov (layer 4): after an approval, what was signed, from the signed terms, with how to cancel. */
    confirm?(db: DB, proposalId: string, now: Date): Promise<void>;
  };
  /**
   * 4 Dec (secure time, src/time/secureClock.ts): measures the time with Roughtime before an approved proposal is handed
   * to the executor, when the CFO's policy requires it. Its failure is no failure here: the guard refuses without a
   * fresh quorum.
   */
  secureTime?: (db: DB) => Promise<unknown>;
  /** The runner's own key for its syncs (./runnerKey.ts), when the owner gave it a place. Without it: the token alone. */
  syncKey?: RunnerKeyFile | null;
}

export class RelayRunner {
  private lastPushed: string | null = null;
  private acks: Ack[] = [];
  private hookAcks: string[] = [];
  /** Tickets this process already handled, so a slow answer is never handled twice. */
  private readonly handled = new Set<string>();
  private readonly running = new Set<Promise<void>>();
  /** Proposals this process already handed to the executor, so the cancel window's tick starts each once. */
  private readonly windowRuns = new Set<string>();
  private readonly now: () => Date;

  constructor(private readonly deps: RunnerDeps) {
    this.now = deps.now ?? (() => new Date());
  }

  async syncOnce(): Promise<{ pushed: boolean; inbox: number }> {
    const { db, cfg } = this.deps;
    expireDue(db, this.now());
    const state = buildRelayState(db, { rpId: cfg.rpId, label: this.deps.label, relayToken: cfg.token, mfa: mfaOn() }, this.now());
    const hash = stateHash(state);
    const push = hash !== this.lastPushed;
    const acks = this.acks.splice(0);
    const hookAcks = this.hookAcks.splice(0);
    let body: { need_state: boolean; inbox: InboxItem[]; hooks?: RelayedHook[]; runner_key?: { key_id: string } | null };
    try {
      const own = this.deps.syncKey ? await this.deps.syncKey.forSync(this.now()) : null;
      // The signature is randomised, so the state hash above leaves it out: an idle runner still pushes nothing.
      const sent = push && this.deps.signer ? { ...state, approvals: signApprovals(state.approvals, this.deps.signer) } : state;
      // P11-034: signed, so the relay token itself never travels (worker/src/relaySig.ts).
      const content = { state_hash: hash, ...(push ? { state: sent } : {}), acks, hook_acks: hookAcks };
      let res = await this.send({ ...content, ...(own?.offer ? { runner_key: own.offer } : {}) }, own?.signer);
      // The relay may have taken the next key while its answer got lost: then only that one is good.
      if (res.status === 401 && own?.other) res = await this.send(content, own.other);
      if (!res.ok) throw new Error(`the relay answered ${res.status}${res.status === 401 ? ` (wrong relay token: redeploy with npm run relay:deploy${own ? "; or another runner key than the relay holds: docs/security/key-management.md, Rotation" : ""})` : ""}`);
      body = (await res.json()) as typeof body;
    } catch (e) {
      // Nothing was delivered: keep the verdicts for the next sync.
      this.acks.unshift(...acks);
      this.hookAcks.unshift(...hookAcks);
      throw e;
    }
    // The sync itself went through: a key file that cannot be written now never costs the verdicts or the inbox.
    if (this.deps.syncKey) try { await this.deps.syncKey.heard(body.runner_key); } catch (e) { this.deps.log(`relay key not written: ${redactSecrets((e as Error).message).slice(0, 200)}`); }
    // A relay that lost its copy (or never had it) gets the whole state on the next sync.
    this.lastPushed = body.need_state ? null : hash;
    if (this.deps.notify) {
      // The waiting proposals the phone now shows: announced once each, beside the syncs (src/integrations/approvalNotify.ts).
      const run = this.deps.notify.announce(db, state.approvals.proposals.map((p) => p.proposal_id), this.now()).catch(() => undefined);
      this.running.add(run);
      void run.finally(() => this.running.delete(run));
    }
    for (const item of body.inbox) await this.handle(item);
    if (this.deps.onHook) {
      for (const h of body.hooks ?? []) {
        if (this.hookAcks.includes(h.id)) continue;
        this.deps.log(`hook     ${redactSecrets(this.deps.onHook(h))}`);
        // Handled (recorded, or refused for a reason a resend cannot change): the relay may drop it.
        this.hookAcks.push(h.id);
      }
    }
    return { pushed: push, inbox: body.inbox.length };
  }

  /** One request to the relay, signed under the token and, with a key of the runner's own, by that key too. */
  private async send(content: object, key?: { pub: string; sign: (text: string) => Uint8Array }): Promise<Response> {
    const { cfg } = this.deps;
    const payload = JSON.stringify(content), path = "/api/runner/sync";
    const sig = cfg.token ? await signRelayRequest(cfg.token, "POST", path, payload, this.now().getTime()) : unsignedStamp(this.now().getTime());
    return this.deps.fetch(`${cfg.url}${path}`, {
      method: "POST",
      headers: { [RELAY_SIG_HEADER]: sig, ...(key ? { [RUNNER_SIG_HEADER]: await signRunnerRequest(key, sig, "POST", path, payload) } : {}), "content-type": "application/json" },
      body: payload,
      signal: AbortSignal.timeout(20_000),
    });
  }

  /** Waits for every executor that is still running (tests, and a clean shutdown). */
  async idle(): Promise<void> {
    while (this.running.size > 0) await Promise.allSettled([...this.running]);
  }

  private ack(ticket: string, status: string, raw: string): void {
    // A verdict goes to the relay and the phone, and to the log: never with a credential in it.
    const message = redactSecrets(raw);
    this.acks.push({ ticket, status, message });
    this.deps.log(`${status.padEnd(8)} ${message}`);
  }

  private async handle(item: InboxItem): Promise<void> {
    if (this.handled.has(item.ticket)) return;
    this.handled.add(item.ticket);
    try {
      await this.process(item);
    } catch (e) {
      // Never leave the phone waiting: an unexpected error is a verdict too (a resend is checked from scratch).
      this.ack(item.ticket, "refused", `the runner could not process this submission (${(e instanceof Error ? e.message : String(e)).slice(0, 200)}); nothing was approved`);
    }
  }

  /**
   * The CFO's words go to Opus beside the syncs, so a slow model never holds up an approval. The ticket stays queued
   * on the relay until the answer: a runner restarted meanwhile reads it again.
   */
  private draft(item: InboxItem): void {
    const draftPolicy = this.deps.draftPolicy;
    let text: unknown;
    try {
      text = (JSON.parse(item.body) as { text?: unknown }).text;
    } catch {
      text = undefined;
    }
    if (!draftPolicy || typeof text !== "string") {
      this.ack(item.ticket, "refused", draftPolicy ? "malformed submission" : "this runner does not draft rules from text");
      return;
    }
    const run = draftPolicy(text).then(
      (r) => this.ack(item.ticket, r.proposalId ? "drafted" : "refused", r.message),
      (e: unknown) => this.ack(item.ticket, "refused", `the runner could not draft rules from this text (${(e instanceof Error ? e.message : String(e)).slice(0, 200)}); nothing changed`),
    );
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
  }

  /** Ask Purser: the reply goes back on the ticket; a task card proposal then waits for Face ID like any other. */
  private answer(item: InboxItem): void {
    const ask = this.deps.ask;
    let text: unknown;
    try {
      text = (JSON.parse(item.body) as { text?: unknown }).text;
    } catch {
      text = undefined;
    }
    if (!ask || typeof text !== "string") {
      this.ack(item.ticket, "refused", ask ? "malformed submission" : "this runner does not take chat messages");
      return;
    }
    const run = ask(text, item.ticket).then(
      (r) => this.ack(item.ticket, "answered", r.reply),
      (e: unknown) => this.ack(item.ticket, "refused", `Purser could not answer (${(e instanceof Error ? e.message : String(e)).slice(0, 200)}); nothing changed`),
    );
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
  }

  private async process(item: InboxItem): Promise<void> {
    const { db } = this.deps;
    if (item.kind === "registration") {
      const out = await processRegistration(db, item, { label: this.deps.label ?? "max" }, this.now());
      this.ack(item.ticket, out.status, out.message);
      return;
    }
    if (item.kind === "policy_text") {
      this.draft(item);
      return;
    }
    if (item.kind === "ask") {
      this.answer(item);
      return;
    }
    const out = item.kind === "policy" ? await processPolicyRequest(db, item, this.now()) : await processAssertion(db, item, this.now());
    this.ack(item.ticket, out.ack ?? out.status, out.message);
    if (out.status !== "approved" || !out.proposalId) return;
    const id = out.proposalId;
    // 30 Nov (layer 4): what was signed goes out on a second channel the phone's page does not control (Slack or Teams,
    // src/integrations/approvalNotify.ts), from the signed terms; never awaited, never in the way of the payment.
    if (this.deps.notify?.confirm) {
      const told = this.deps.notify.confirm(db, id, this.now()).catch(() => undefined);
      this.running.add(told);
      void told.finally(() => this.running.delete(told));
    }
    // In the CFO's cancel window (src/policy/cooldown.ts) it does not run now: runDueAfterWindow hands it to the
    // executor once the window is over, unless the CFO cancels it first. The executor's guard holds the window too.
    const waiting = cancelWindowOf(db, id);
    if (waiting && cooldownRefusal(db, id, this.now())) {
      const sha = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string }).terms_sha256;
      this.ack(item.ticket, "pending", `${id} is approved and waits in your cancel window until ${waiting.not_before.slice(0, 16).replace("T", " ")} UTC; then it runs. To cancel it before then: on the runner, npm run cancel -- ${id} ${sha.slice(0, 8)}`);
      return;
    }
    this.start(id, item.ticket);
  }

  /**
   * The runner's tick (30 Nov): approved payments whose cancel window has ended are handed to the executor, once each;
   * its guard checks everything again. Returns the ids it started.
   */
  async runDueAfterWindow(): Promise<string[]> {
    const ids = dueAfterWindow(this.deps.db, this.now()).filter((id) => !this.windowRuns.has(id));
    for (const id of ids) {
      this.deps.log(`window   ${id}: its cancel window is over; handed to the executor`);
      this.start(id, null);
    }
    return ids;
  }

  /** Runs one approved proposal in the background; its outcome goes on the ticket when it came with one. */
  private start(id: string, ticket: string | null): void {
    const { db } = this.deps;
    this.windowRuns.add(id);
    const done = (status: string, message: string) => (ticket ? this.ack(ticket, status, message) : this.deps.log(`${status.padEnd(8)} ${redactSecrets(message)}`));
    const timed = this.deps.secureTime;
    // The Roughtime servers are asked only after hashFirst (src/policy/hashFirst.ts): no outside call, not even one that
    // carries nothing of the payment, before the stored terms are checked against what was signed.
    const run = (timed ? Promise.resolve().then(() => hashFirst(db, id)).then(() => timed(db).catch(() => undefined)).then(() => this.deps.execute(db, id)) : this.deps.execute(db, id)).then(
      () => done("executed", `${id} executed`),
      (e: unknown) => done("failed", `${id} was approved, but execution stopped: ${(e instanceof Error ? e.message : String(e)).slice(0, 300)}`),
    );
    this.running.add(run);
    void run.finally(() => this.running.delete(run));
  }
}
