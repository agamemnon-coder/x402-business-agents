// The sanctions list in a company's engine in Purser Cloud (21 Dec 2026; docs/security/sanctions-screening.md "In
// Purser Cloud"). The engine runs the same gates as a runner (src/compliance/sanctions/gate.ts, at filing, within the
// limit to pay alone, in the execution guard and before an agent's own payment); this puts the list they screen against
// in force, from the cloud's D1 (../sanctionsList.ts), before every engine action.
//
//   loaded     the list the platform owner uploaded, its parts checked against its SHA-256, parsed and indexed in this
//              isolate's memory (src/compliance/sanctions/screen.ts): a screening is then a lookup in memory, about 20 to
//              50 ms of CPU, never a call to D1 in the middle of a payment's lock (the gates are synchronous, inside the
//              ledger's write lock, and must stay so). The index is built once per isolate and list (about 0.4 s of CPU
//              and some 40 MB for the EU list), shared by every company's engine in the isolate: the list is global.
//   checked    D1 is asked which list is in force at most every SANCTIONS_RECHECK_MS per engine (one small row); a new
//              upload is read then, an unchanged one is not read again.
//   seeded     nothing stored, or an older list than this deployment's: the deployment's own file is stored first, through
//              the upload's checks (../sanctionsList.ts seedSanctionsList); a file that fails them changes nothing.
//   missing    nothing uploaded and no file to take it from: the list counts as missing, which holds every payment above the limit to pay alone
//              (CFO policy sanctions.stale_hold: "above_limit" by default, "all", or "off" to only warn), as a stale list
//              does: fail closed, never screened against nothing. /v1/health says so.
//   unreadable a stored list whose parts do not check out, or a D1 that does not answer: the list already in force here
//              stays (its own age makes it stale in time); with none in force, the list counts as missing.
//
// A restart's resume after an ambiguous answer is not screened again (src/policy/approvals.ts beginExecution): it
// settles by looking up the request id and adopting exactly that payout; a fresh send is screened at the create.
import { listState, sanctionsListMissing, useSanctionsList } from "../../../src/compliance/sanctions/screen.js";
import { logEvent } from "../log.js";
import { readStoredSanctionsList, seedSanctionsList, storedListMeta, type AssetReader } from "../sanctionsList.js";
import type { Sql } from "../store.js";

/** How long an engine goes without asking D1 which list is in force. */
export const SANCTIONS_RECHECK_MS = 5 * 60_000;

export const NOT_UPLOADED = "no sanctions list was uploaded to Purser Cloud (POST /v1/admin/sanctions)";

/** One engine's check of the list in force (an engine asks at most every SANCTIONS_RECHECK_MS). */
export function cloudSanctionsList(sql: Sql, clock: () => number = Date.now, asset?: AssetReader): { ensure(): Promise<void> } {
  let checkedAt = -Infinity;
  let running: Promise<void> | null = null;
  const check = async (): Promise<void> => {
    let meta;
    try {
      meta = await storedListMeta(sql);
    } catch (e) {
      // D1 does not answer: keep what is in force; with nothing in force the gates hold (missing).
      if (!listState(7).sha256) sanctionsListMissing(`the cloud's database did not answer (${(e as Error).message.slice(0, 120)})`);
      logEvent("warn", "sanctions_list_unread", { error: (e as Error).message.slice(0, 200) });
      return;
    }
    try {
      meta = await seedSanctionsList(sql, asset, new Date(clock()));
    } catch (e) {
      // The file is not the committed list, or could not be stored: what was in force stays, and none means held.
      logEvent("error", "sanctions_list_seed_refused", { error: (e as Error).message.slice(0, 200) });
    }
    if (!meta) { sanctionsListMissing(NOT_UPLOADED); return; }
    if (listState(7).sha256 === meta.sha256) return;
    try {
      const stored = await readStoredSanctionsList(sql, meta);
      if (!stored) { sanctionsListMissing(NOT_UPLOADED); return; }
      useSanctionsList(stored.dataset, stored.meta.sha256);
      logEvent("info", "sanctions_list_loaded", { version: stored.meta.version, sha256: stored.meta.sha256.slice(0, 16), entries: stored.dataset.entries.length });
    } catch (e) {
      if (!listState(7).sha256) sanctionsListMissing((e as Error).message);
      logEvent("error", "sanctions_list_refused", { error: (e as Error).message.slice(0, 200) });
    }
  };
  return {
    async ensure() {
      if (clock() - checkedAt < SANCTIONS_RECHECK_MS) return;
      running ??= check().finally(() => { checkedAt = clock(); running = null; });
      await running;
    },
  };
}

/** Every action of `api` runs after the list in force was checked (the gates inside it then screen against it). */
export function withSanctionsList<T extends object>(api: T, list: { ensure(): Promise<void> }): T {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f === "function" ? async (...args: unknown[]) => { await list.ensure(); return (f as (...x: unknown[]) => unknown)(...args); } : f;
  }
  return out as T;
}
