// A company's read model as its engine keeps it, set up the same way in the Durable Object (./hostWorker.ts) and in the
// Node twin (./node.ts): the feed with its alarm (./feedAlarm.ts), and the platform's way back (./booksRepair.ts).
import { feedCloud } from "../../../src/engine/feed.js";
import type { EngineHost } from "../../../src/engine/host.js";
import type { DB } from "../../../src/db/open.js";
import type { OwnerNoticeEnv } from "../ownerNotice.js";
import type { Blobs, Sql } from "../store.js";
import type { TenantDb } from "../tenant.js";
import type { EngineApi } from "./api.js";
import type { EngineTold } from "./events.js";
import { planBooksRepair, repairBooks } from "./booksRepair.js";
import { clearFeedAlarm, watchedFeed } from "./feedAlarm.js";
import { cloudTarget } from "./target.js";

export interface ReadModel {
  feed: (db: DB, now: Date) => Promise<unknown>;
  actions: (host: EngineHost) => Pick<EngineApi, "booksPlan" | "booksRepair">;
}

export function readModel(o: { tenant: TenantDb; blobs: Blobs; now: () => Date; sql: Sql; notice?: Omit<OwnerNoticeEnv, "sql"> | undefined; /** How the feed's changes reach the company's own systems (./events.ts). */ told?: EngineTold | undefined; /** Throws while the engine's company key is not accepted: it sends nothing then (./companyKeyKept.ts). */ accepted: () => Promise<void> }): ReadModel {
  const target = cloudTarget(o.tenant, o.blobs, o.now, o.sql, o.told);
  const feed = watchedFeed({ feed: async (db, now) => { await o.accepted(); return feedCloud(db, target, now); }, tenant: o.tenant, sql: o.sql, clock: o.now, notice: o.notice });
  return {
    feed,
    actions: (host) => ({
      booksPlan: () => host.onReadModel((db, now) => planBooksRepair(db, o.tenant, o.sql, now)),
      booksRepair: (a) => host.onReadModel(async (db, now) => {
        const done = await repairBooks(db, o.tenant, o.sql, a, now);
        if (!done.ok) return done;
        // What comes after is told whatever it finds: a feed refused again is a new alarm, the same day.
        await clearFeedAlarm(o.sql, o.tenant.tenantId, done.left === 0);
        try { await feedCloud(db, target, now, { all: true }); await feed(db, now); return { ...done, fed: true, error: null }; } catch (e) {
          return { ...done, fed: false, error: e instanceof Error ? e.message.slice(0, 300) : "unknown" };
        }
      }),
    }),
  };
}
