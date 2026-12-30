// A copy of a company's audit log kept outside its engine and outside this cloud's database, where the host has one. The
// Worker on Cloudflare has none, and everything runs as it does without this file. The Node host on Azure can have one
// (../../node-host/azure/auditCopy.ts, which says what it is for and when it refuses).
import type { ActGuard } from "../../../src/airwallex/routedRail.js";
import type { DB } from "../../../src/db/open.js";
import { FROZEN_PREFIX } from "../../../src/lib/platformFreeze.js";
import type { CreateKind } from "../../../src/policy/emergencyStop.js";
import { freezeState } from "../platformFreeze.js";
import type { Sql } from "../store.js";
import { heldAtRail, type AtRail } from "./awxWire.js";
import { askedAgain } from "./closedCompany.js";

export interface CopiedLedger {
  /** Asked before a payment: why this ledger is not known to be the newest, in words, or null. By then every row of it is in the copy. Never throws. */
  refusal(): Promise<string | null>;
  /** The same, asked last before a create at either bank. No there ends a signed payment, so no answer is asked for again first. It can take many seconds: whatever may change meanwhile is asked after it. */
  atRail(): Promise<string | null>;
  /** After that wait, and last of all: what the executors asked before it, once more, of what is about to be sent. Never throws. */
  last(what: CreateKind, ref: string): string | null;
  /** After an action: its rows go to the copy. Never throws, and stops nothing by itself. */
  after(): Promise<void>;
}

export interface AuditCopy {
  /** When a company's engine opens, before it writes. */
  follow(tenantId: string, db: DB): Promise<CopiedLedger>;
}

/**
 * What is asked right before a create at either bank (`stop`), with the copy of the audit log before it. The copy's answer can
 * take seconds, and whatever was asked before that wait says nothing of the moment after it. So it is asked again: whether the
 * bank may be used at all (the platform freeze, and Airwallex's own switches), then `stop` as ever, and last the signed payment.
 */
export function copyAtRail(o: { db: DB; sql: Sql; guard: Pick<ActGuard, "blocked">; copy: CopiedLedger }): (stop: AtRail) => AtRail {
  const frozen = async (): Promise<string | null> => ((await askedAgain(() => freezeState(o.sql), (f) => f.unreadable === true)).on ? `${FROZEN_PREFIX}: nothing is sent to a bank until it is lifted` : null);
  return (stop) => async (what, ref, bank) => {
    const words = await o.copy.atRail() ?? await (bank === "airwallex" ? o.guard.blocked() : frozen());
    if (words) return heldAtRail(o.db, what, ref, words);
    // What `stop` refuses it has written down itself. Nothing is awaited between the last question and the create.
    const stopped = await stop(what, ref, bank);
    if (stopped) return stopped;
    const late = o.copy.last(what, ref);
    return late && heldAtRail(o.db, what, ref, late);
  };
}

/** Each action of `api` followed by its rows going to the copy; the very same object without one. */
export function withAuditCopy<T extends object>(api: T, copy: CopiedLedger | null): T {
  if (!copy) return api;
  return Object.fromEntries(Object.entries(api).map(([name, f]: [string, unknown]) => [name, typeof f === "function" && name !== "wipe"
    ? async (...args: unknown[]) => { try { return await (f as (...a: unknown[]) => unknown)(...args); } finally { await copy.after(); } }
    : f])) as T;
}
