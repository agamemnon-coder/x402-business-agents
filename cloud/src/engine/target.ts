// The cloud's read model as the target of the engine's feed (src/engine/feed.ts): where it stands is what a runner is
// told by GET /v1/sync/state, and a batch goes through the same applySync a runner's push goes through, with the same
// checks (the schema, both hash chains, the documents' hashes). No caller is named, so there is no key guard: the
// engine is not a sync key; it runs for the company whose TenantDb it is handed. What the batch changed is told to the
// company's own systems as a runner's push is (./events.ts), after the feed and never in its way.
import type { FeedTarget } from "../../../src/engine/feed.js";
import { eventsOf, statusesBefore } from "../connections.js";
import { logEvent } from "../log.js";
import type { Blobs, Sql } from "../store.js";
import { applySync, SyncBatch, syncState } from "../sync.js";
import type { TenantDb } from "../tenant.js";
import { flushEvents, keepEvents, raisesEvents, type EngineTold } from "./events.js";

export function cloudTarget(db: TenantDb, blobs: Blobs, now: () => Date, told?: EngineTold & { sql: Sql }): FeedTarget {
  const tells = told && raisesEvents(db.tenantId) ? told : null;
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
  };
}
