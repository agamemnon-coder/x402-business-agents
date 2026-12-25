// The cloud's read model as the target of the engine's feed (src/engine/feed.ts): where it stands is what a runner is
// told by GET /v1/sync/state, and a batch goes through the same applySync a runner's push goes through, with the same
// checks (the schema, both hash chains, the documents' hashes). No caller is named, so there is no key guard: the
// engine is not a sync key; it runs for the company whose TenantDb it is handed. What the batch changed is told to the
// company's own systems as a runner's push is (./events.ts), after the feed and never in its way.
import { FeedRefused, type FeedTarget, type LedgerHead } from "../../../src/engine/feed.js";
import { eventsOf, statusesBefore } from "../connections.js";
import { logEvent } from "../log.js";
import type { Blobs, Sql } from "../store.js";
import { applySync, SyncBatch, syncState } from "../sync.js";
import { engineWritesBooks, FED_TABLE, feedHead } from "./feedMark.js";
import type { TenantDb } from "../tenant.js";
import { flushEvents, keepEvents, raisesEvents, type EngineTold } from "./events.js";

/** The rows a runner may push before any chain row: an empty chain alone does not say that nobody writes these books. */
const BOOKS = ["documents", "vendors", "invoices", "payments", "transactions"] as const;

export function cloudTarget(db: TenantDb, blobs: Blobs, now: () => Date, sql: Sql, told?: EngineTold): FeedTarget {
  const tells = told && raisesEvents(db.tenantId) ? { ...told, sql } : null;
  let marked = false, stood = "";
  const words = (h: LedgerHead) => [h.audit_seq, h.audit_hash, h.entry_id, h.entry_hash].join(" ");
  return {
    state: () => syncState(db),
    apply: async (batch) => {
      const b = SyncBatch.parse(batch);
      const was = tells ? { statuses: await statusesBefore(db, b), head: (await syncState(db)).ledger.entry_id } : null;
      const out = await applySync(db, blobs, b, now());
      if (!tells || !was) return out;
      try { await keepEvents(db, await eventsOf(db, b, was.statuses, was.head, tells.origin), now()); } catch (e) {
        logEvent("warn", "engine_event.not_kept", { tenant: db.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      }
      // Not waited for: flushEvents never throws, and a payment never waits for a receiver.
      void flushEvents({ sql: tells.sql, tenantId: db.tenantId, now: now(), out: tells.out, providers: tells.providers, retryDelayMs: tells.retryDelayMs, origin: tells.origin });
      return out;
    },
    claim: async (at) => {
      if (marked) return;
      const id = db.tenantId, head = (table: string, col: string, hash: string) => `COALESCE((SELECT ${hash} FROM ${table} WHERE tenant_id = ? ORDER BY ${col} DESC LIMIT 1), '') = ?`;
      // In the one statement that writes the mark: both chains still end where the engine read them, and where they are
      // empty there is nothing of anybody else's either.
      const empty = at.audit.seq === 0 && at.ledger.entry_id === 0 ? BOOKS : [];
      await db.apply([{ sql: FED_TABLE, params: [] }]);
      await db.apply([{
        sql: `INSERT INTO engine_feeds (tenant_id, first_at) SELECT ?, ? WHERE ${head("audit_rows", "seq", "row_hash")} AND ${head("ledger_entries", "entry_id", "entry_hash")}${empty.map((x) => ` AND NOT EXISTS (SELECT 1 FROM ${x} WHERE tenant_id = ?)`).join("")} ON CONFLICT (tenant_id) DO NOTHING`,
        params: [id, now().toISOString(), id, at.audit.hash ?? "", id, at.ledger.hash ?? "", ...empty.map(() => id)],
      }]);
      if (!(await engineWritesBooks(sql, id))) throw new FeedRefused("the company's read model holds rows this engine did not write, or changed while the engine read it: nothing was sent");
      marked = true;
    },
    stands: async (h, holds) => {
      if (stood === words(h)) return;
      const was = await feedHead(sql, db.tenantId);
      // A ledger that no longer holds what it once stood at is an older copy: the mark stays, and says so.
      if (was && !holds(was)) return;
      if (!was || words(was) !== words(h)) await sql.run(`INSERT INTO engine_feed_heads (tenant_id, audit_seq, audit_hash, entry_id, entry_hash, at) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT (tenant_id) DO UPDATE SET audit_seq = excluded.audit_seq, audit_hash = excluded.audit_hash, entry_id = excluded.entry_id, entry_hash = excluded.entry_hash, at = excluded.at`,
      [db.tenantId, h.audit_seq, h.audit_hash, h.entry_id, h.entry_hash, now().toISOString()]);
      stood = words(h);
    },
    apply: async (batch) => applySync(db, blobs, SyncBatch.parse(batch), now()),
  };
}
