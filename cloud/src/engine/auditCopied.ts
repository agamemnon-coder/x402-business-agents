// A copy of a company's audit log kept outside its engine and outside this cloud's database, where the host has one. The
// Worker on Cloudflare has none, and everything runs as it does without this file. The Node host on Azure can have one
// (../../node-host/azure/auditCopy.ts, which says what it is for and when it refuses).
import type { ActGuard, RoutedRail } from "../../../src/airwallex/routedRail.js";
import type { DB } from "../../../src/db/open.js";
import { FROZEN_PREFIX } from "../../../src/lib/platformFreeze.js";
import type { OutsidePayouts } from "../../../src/payouts/outside.js";
import { freezeState } from "../platformFreeze.js";
import type { Sql } from "../store.js";
import { askedAgain } from "./closedCompany.js";

export interface CopiedLedger {
  /** Asked before a payment: why this ledger is not known to be the newest, in words, or null. By then every row of it is in the copy. Never throws. */
  refusal(): Promise<string | null>;
  /** The same before each create at either bank. No there ends a signed payment, so no answer is asked for again first. It can take many seconds: the executors make their last checks after it. */
  beforeCreate(): Promise<string | null>;
  /** After an action: its rows go to the copy. Never throws, and stops nothing by itself. */
  after(): Promise<void>;
}

export interface AuditCopy {
  /** When a company's engine opens, before it writes. */
  follow(tenantId: string, db: DB): Promise<CopiedLedger>;
}

/**
 * The copy, asked on every road to a bank of this company's rail:
 *   before a payment or a file is planned and before it begins, with what the host asks there already (`otherLedger`);
 *   before the last checks of each create at either bank (../../../src/airwallex/routedRail.ts `first`). Then also what was asked
 *   when the action began, and nobody asks in words after that wait: whether this company still pays (`over`: closed, or its
 *   pilot's last day passed), and whether the bank may be used at all, by the platform freeze and Airwallex's own switches.
 */
export function askCopy(rail: RoutedRail, o: { sql: Sql; guard: Pick<ActGuard, "blocked">; copy: CopiedLedger; otherLedger: () => Promise<string | null>; over: () => Promise<string | null> }): void {
  const frozen = async (): Promise<string | null> => ((await askedAgain(() => freezeState(o.sql), (f) => f.unreadable === true)).on ? `${FROZEN_PREFIX}: nothing is sent to a bank until it is lifted` : null);
  Object.assign(rail.outside!, { otherLedger: async () => await o.otherLedger() ?? await o.copy.refusal(), now: () => new Date() } satisfies Partial<OutsidePayouts>);
  rail.first = async (bank) => await o.copy.beforeCreate() ?? await o.over() ?? await (bank === "airwallex" ? o.guard.blocked() : frozen());
}

/** Each action of `api` followed by its rows going to the copy; the very same object without one. */
export function withAuditCopy<T extends object>(api: T, copy: CopiedLedger | null): T {
  if (!copy) return api;
  return Object.fromEntries(Object.entries(api).map(([name, f]: [string, unknown]) => [name, typeof f === "function" && name !== "wipe"
    ? async (...args: unknown[]) => { try { return await (f as (...a: unknown[]) => unknown)(...args); } finally { await copy.after(); } }
    : f])) as T;
}
