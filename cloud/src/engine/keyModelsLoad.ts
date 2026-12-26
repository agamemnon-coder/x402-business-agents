// The kinds of approval key the FIDO Alliance reports unsafe, in a company's engine in Purser Cloud (26 Dec 2026). The
// Cloud reads and checks the list once a day for all (../keyModels.ts); this puts it in the company's own ledger, where the
// engine's refusals read it as a runner's do (src/passkey/modelStatus.ts): a key of such a model approves nothing new and
// vouches for no other key, and what it signed before stands. Its "no" still counts, since that only ever stops a payment: a
// rejection, or one payment taken out of a batch.
//
//   when       before every engine action, as the sanctions list (./sanctionsLoad.ts withSanctionsList); D1 is asked at most
//              every KEY_MODELS_RECHECK_MS per engine (one small row). The daily job opens every company's engine after it
//              read the list (../checkpointSchedule.ts), so a quiet company hears of it too.
//   told       every owner, and whoever's key it is (../ownerNotice.ts), once per key: which key, and what to do. Who is
//              not told yet stands in the ledger, written with the stop itself, so a crash or a D1 that does not answer
//              only makes the notice later.
//   unread     a D1 that does not answer, or a row that is no list: what the ledger has stays. An older list than the
//              ledger's own changes nothing. Never a lock-out: a list nobody has stops no key.
import type { DB } from "../../../src/db/open.js";
import { stoppedKeys, untold } from "../../../src/passkey/modelStatus.js";
import { applyModelList } from "../../../src/passkey/pqSecurityKeyLeg.js";
import { accountOf } from "../../../src/policy/samePeople.js";
import { keyModelList } from "../keyModels.js";
import { logEvent } from "../log.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import type { Sql } from "../store.js";

/** How long an engine goes without asking D1 for the list. */
export const KEY_MODELS_RECHECK_MS = 5 * 60_000;

export interface KeyModelsDeps { db: DB; sql: Sql; tenantId: string; notice?: Omit<OwnerNoticeEnv, "sql">; now?: () => Date;
  /** Why this ledger may be another company's after a restore (./companyKeyKept.ts), or null: then nobody is told from it. */
  otherLedger?: () => Promise<string | null> }

/** The company's active approval keys a stopped model does not touch. */
const working = (db: DB): number => {
  const off = new Set(stoppedKeys(db).map((k) => k.credential_id));
  return (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE'").all() as { credential_id: string }[]).filter((k) => !off.has(k.credential_id)).length;
};

async function tell(d: KeyModelsDeps, now: Date): Promise<void> {
  const { db } = d, left = untold(db);
  if (!left || await d.otherLedger?.()) return;
  const keys = new Map(stoppedKeys(db).map((k) => [k.credential_id, k] as const));
  const rest = String(working(db));
  // A key removed since, or whose model counts again, is nobody's news any more.
  const ids = (left.ids ?? []).filter((id) => keys.has(id));
  for (const [i, k] of ids.map((id) => keys.get(id)!).entries()) {
    const said = await tellEveryOwner({ sql: d.sql, ...d.notice }, d.tenantId, { kind: "approval_key.model_stopped", actor: "purser", hook: "security.approval_key_model_stopped", detail: {
      person: accountOf(db, k.credential_id), key: k.label, credential: k.credential_id.slice(0, 12), model: k.description ?? k.aaguid, status: k.status, list: `FIDO Alliance, no ${left.no}`, approval_keys_that_still_work: rest } }, now);
    if (!said.recorded) throw new Error("the notice was not written");
    // Told: the next look goes on from here, so one key that could not be told of does not repeat the others.
    db.prepare("UPDATE mds_feed SET untold = ? WHERE id = 1").run(JSON.stringify({ ...left, ids: ids.slice(i + 1) }));
  }
  db.prepare("UPDATE mds_feed SET untold = NULL, told_try = NULL WHERE id = 1").run();
}

/** One engine's check of the list. Never throws: a list that cannot be read stops no action. */
export function cloudKeyModels(d: KeyModelsDeps): { ensure(): Promise<void> } {
  const clock = d.now ?? (() => new Date());
  let checkedAt = -Infinity;
  let running: Promise<void> | null = null;
  const check = async (): Promise<void> => {
    try {
      const list = await keyModelList(d.sql);
      if (list) {
        const done = applyModelList(d.db, list, clock());
        if (!done) logEvent("warn", "key_models_older", { tenant: d.tenantId, list_no: list.no });
        else if (done.keys.length) logEvent("warn", "approval_keys_model_stopped", { tenant: d.tenantId, list_no: list.no, keys: done.keys.map((k) => k.credential_id.slice(0, 12)) });
      }
      await tell(d, clock());
    } catch (e) {
      logEvent("error", "key_models_not_applied", { tenant: d.tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  };
  return {
    async ensure() {
      // A clock that was set back (a negative time) asks again.
      const since = clock().getTime() - checkedAt;
      if (since >= 0 && since < KEY_MODELS_RECHECK_MS) return;
      running ??= check().finally(() => { checkedAt = clock().getTime(); running = null; });
      await running;
    },
  };
}
