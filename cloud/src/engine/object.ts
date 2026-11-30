// One Durable Object per company: the company's engine on the object's own SQLite. TEST MONEY ONLY (the engine in
// here pays on a stand-in bank; see ./hostWorker.ts). The cloud's routes reach it through a stub (./client.ts), one
// method: call(tenantId, method, args).
//
// The object itself is thin. Nothing of the engine is imported here but types: the engine (./hostWorker.ts, and
// through it the whole payables chain) is loaded with import() on the company's first engine call, so the Worker's
// start and every request that is not the engine's never pay for it.
//
// Whose engine this is comes with every call and is pinned on the first one, in a row of the object's own table;
// a call for another company is refused. (The object's name is the company's id too, but nothing here relies on it.)
//
// An answer is data, also when it is a refusal: { ok: false, error } carries the engine's own words across the stub
// unchanged, and the stub's caller throws them again.
import { DurableObject } from "cloudflare:workers";
import { ENGINE_METHODS, EVENTS_PER_SECOND, type EngineApi } from "./api.js";
import type { HostEnv } from "./hostWorker.js";

/** retry_ms: the object asks to be read less often (its limit on the events); come back after that many milliseconds. */
export type EngineAnswer = { ok: true; value: unknown } | { ok: false; error: string; retry_ms?: number };

const STATE_TABLE = "CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID";

export class CompanyEngine extends DurableObject<HostEnv> {
  private host: Promise<{ api: EngineApi }> | null = null;
  private pinned: string | null = null;
  /** The calls that have not answered yet: a wipe waits for them. */
  private readonly running = new Set<Promise<unknown>>();
  /** When the reads of the events admitted in the last second came, oldest first (in memory: a restart forgets them). */
  private readonly eventReads: number[] = [];

  /** One action of the company's engine. The answer is always data: the action's value, or what was refused or failed, in words. */
  async call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer> {
    try {
      this.pin(tenantId);
      if (typeof method !== "string" || !(ENGINE_METHODS as readonly string[]).includes(method) || !Array.isArray(args)) throw new Error("not an action of the engine");
      if (method === "events") {
        const now = Date.now();
        while (this.eventReads.length && this.eventReads[0]! <= now - 1000) this.eventReads.shift();
        if (this.eventReads.length >= EVENTS_PER_SECOND) {
          return { ok: false, error: `slow down: at most ${EVENTS_PER_SECOND} reads of the events a second`, retry_ms: this.eventReads[0]! + 1000 - now };
        }
        this.eventReads.push(now);
      }
      if (method === "wipe") {
        await this.wipe();
        return { ok: true, value: undefined };
      }
      const run = this.open(tenantId).then(({ api }) => (api[method] as (...a: unknown[]) => Promise<unknown>)(...args));
      this.running.add(run);
      let value: unknown;
      try { value = await run; } finally { this.running.delete(run); }
      // 30 Nov (layer 4): an approval in the CFO's cancel window is paid when the window ends, by the object's alarm; so is
      // a payment held for its confirmation once a person released it (security review item 2).
      const windowed = method === "approve" || method === "releaseHold";
      const until = windowed ? (value as { cooldown_until?: unknown } | null)?.cooldown_until : undefined;
      const id = windowed ? (args[0] as { proposal_id?: unknown } | null)?.proposal_id : undefined;
      if (typeof until === "string" && typeof id === "string" && Number.isFinite(Date.parse(until))) await this.keepWindow(id, until);
      return { ok: true, value };
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * The object's alarm (30 Nov, layer 4): every approved payment whose cancel window has ended is handed to the engine's
   * retry, once, which checks the window and everything else again (one the CFO cancelled answers nothing_to_retry).
   * What is not due yet waits for the next alarm.
   */
  async alarm(): Promise<void> {
    const { sql } = this.ctx.storage;
    sql.exec(STATE_TABLE);
    const tenant = sql.exec("SELECT value FROM do_state WHERE key = 'tenant'").toArray()[0]?.value;
    if (typeof tenant !== "string") return;
    const now = Date.now();
    const rows = sql.exec("SELECT key, value FROM do_state WHERE key LIKE 'window:%'").toArray() as { key: string; value: string }[];
    for (const r of rows.filter((x) => Date.parse(x.value) <= now)) {
      sql.exec("DELETE FROM do_state WHERE key = ?", r.key);
      await this.call(tenant, "retry", [r.key.slice("window:".length)]);
    }
    await this.nextAlarm();
  }

  /** An approved payment waiting in its cancel window, kept until its alarm. */
  private async keepWindow(proposalId: string, until: string): Promise<void> {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO do_state (key, value) VALUES (?, ?)", `window:${proposalId}`, until);
    await this.nextAlarm();
  }

  private async nextAlarm(): Promise<void> {
    const rows = this.ctx.storage.sql.exec("SELECT value FROM do_state WHERE key LIKE 'window:%'").toArray() as { value: string }[];
    const next = Math.min(...rows.map((r) => Date.parse(r.value)).filter((t) => Number.isFinite(t)));
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
  }

  /** Forgets everything this company's engine holds: its ledger, its documents, its stand-in bank and whose it was. */
  async wipe(): Promise<void> {
    await Promise.allSettled([...this.running]);
    // 30 Nov: the company's latest audit checkpoint as the cloud's D1 keeps it (./checkpoints.ts) goes first, with the
    // ledger it vouches for; a wipe that fails here leaves the object as it was, so the sweep tries it again.
    if (this.pinned) await this.forgetCheckpointAnchor(this.pinned);
    this.host = null;
    this.pinned = null;
    await this.ctx.storage.deleteAll();
  }

  /** Nothing to forget where checkpoints were never switched on (no table). Plain SQL: the engine is not loaded for it. */
  private async forgetCheckpointAnchor(tenantId: string): Promise<void> {
    if (!this.env?.DB) return;
    try {
      await this.env.DB.prepare("DELETE FROM engine_checkpoint_anchors WHERE tenant_id = ?").bind(tenantId).run();
    } catch (e) {
      if (!/no such table/.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }

  /** The company this object is for: the first one that calls it; anyone else is refused. */
  private pin(tenantId: string): void {
    if (typeof tenantId !== "string" || !tenantId) throw new Error("the engine is one company's: its id is needed");
    if (this.pinned === null) {
      const { sql } = this.ctx.storage;
      sql.exec(STATE_TABLE);
      sql.exec("INSERT OR IGNORE INTO do_state (key, value) VALUES ('tenant', ?)", tenantId);
      this.pinned = String(sql.exec("SELECT value FROM do_state WHERE key = 'tenant'").toArray()[0]!.value);
    }
    if (this.pinned !== tenantId) throw new Error("this engine is another company's");
  }

  /** The engine, loaded and opened on first use; a start that failed is not kept, so the next call tries again. */
  private open(tenantId: string): Promise<{ api: EngineApi }> {
    if (!this.host) {
      const host = import("./hostWorker.js").then((m) => m.openHost(this.ctx, this.env, tenantId));
      this.host = host;
      host.catch(() => { if (this.host === host) this.host = null; });
    }
    return this.host;
  }
}
