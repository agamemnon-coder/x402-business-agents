// The cloud's read model as the target of the engine's feed (src/engine/feed.ts): where it stands is what a runner is
// told by GET /v1/sync/state, and a batch goes through the same applySync a runner's push goes through, with the same
// checks (the schema, both hash chains, the documents' hashes). No caller is named, so there is no key guard: the
// engine is not a sync key; it runs for the company whose TenantDb it is handed.
// With `tell`, what a batch changed is told once it is stored, as after a runner's push (../businessEvents.ts): never
// before, never twice, and never in the feed's way. Without it nobody is told (a local check, a test).
import type { FeedTarget } from "../../../src/engine/feed.js";
import { applyAndTell, firstFill, type TellEnv } from "../businessEvents.js";
import type { Blobs } from "../store.js";
import { applySync, SyncBatch, syncState } from "../sync.js";
import type { TenantDb } from "../tenant.js";

export function cloudTarget(db: TenantDb, blobs: Blobs, now: () => Date, tell?: () => TellEnv): FeedTarget {
  // The first fill of an empty read model is history, whatever number of batches or feeds it takes: one that was
  // interrupted is still the first fill when the next feed goes on with it (../businessEvents.ts firstFill).
  let filling = false;
  return {
    state: async () => { const s = await syncState(db); if (tell) filling = await firstFill.begun(db, s.audit.seq === 0 && s.ledger.entry_id === 0, now()); return s; },
    apply: async (raw) => {
      const batch = SyncBatch.parse(raw), at = now(), apply = () => applySync(db, blobs, batch, at);
      return tell ? applyAndTell(tell(), db, batch, at, { firstFill: filling, apply }) : apply();
    },
    done: async () => { if (filling) { await firstFill.over(db, now()); filling = false; } },
  };
}
