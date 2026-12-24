// Who filed a payment request (docs/withdraw.md): the id of the signed-in person whose session filed it, so that person
// can take it back before anybody signs (src/policy/withdraw.ts). Set by the engine's propose and proposeBatch from what
// the route read in the session, never from a request's body; written by createProposal in the proposal's own
// transaction, on each proposal filed inside (a batch and its lines). A key, an agent or a model sets none. It gives no
// right to approve, and decides nothing else.

import { AsyncLocalStorage } from "node:async_hooks";
import type { DB } from "../db/open.js";

const USER_ID = /^[A-Za-z0-9_-]{1,80}$/;
const store = new AsyncLocalStorage<string>();

/** Runs fn with this person as the filer; without a well-formed id, with none. */
export function withFiler<T>(userId: string | null | undefined, fn: () => T): T {
  return userId && USER_ID.test(userId) ? store.run(userId, fn) : fn();
}

/** What createProposal adds to proposal.created: the person in force, or nothing. */
export function filedInside(): { filed_by?: string } {
  const id = store.getStore();
  return id ? { filed_by: id } : {};
}

/** The person who filed it, or null: a key, an agent or Purser itself did, or it is from before 24 Dec 2026. */
export function filerOf(db: DB, proposalId: string): string | null {
  const r = db.prepare("SELECT json_extract(payload_json, '$.filed_by') AS id FROM audit_log WHERE event = 'proposal.created' AND subject = ? ORDER BY seq LIMIT 1").get(proposalId) as { id: unknown } | undefined;
  return typeof r?.id === "string" && r.id ? r.id : null;
}
