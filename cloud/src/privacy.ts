// Privacy and retention. A company may take out everything the cloud holds for it (export). A person's personal data
// is erased on request: name and e-mail replaced, passkeys removed, keys they created revoked. Bookkeeping records
// (invoices, documents, ledger, payments, the audit log) are not personal data of that person and the company must keep
// them seven years (Dutch law, Article 52 AWR): while it uses Purser Cloud they stay. When it leaves (30 Nov, compliance
// review item 4) it takes its export and the scheduled job deletes its records after a 30-day grace period, unless it
// instructs Purser to archive them for those seven years (recorded with who and when): no longer on Purser's own authority.
// Offboarding (offboardTenant) closes a company after its export and minimises the personal data around the books at
// once. The inventory of what is held and the rules per category: docs/privacy/data-inventory.md, docs/privacy/retention.md.

import { closingEnds } from "./connect.js";
import { exportCardRows } from "./cardOwnership.js";
import { cfoGoneStmt, endLeaveStmt } from "./cfoGone.js";
import { closingKeysMarker } from "./closing.js";
import { type CopyAnswer, copiesOf, copyList, listBeforePurge, startAfterPurge } from "./copiesElsewhere.js";
import type { EngineApi } from "./engine/api.js";
import { dlpCount, dlpExportRow, dlpFindings, type DlpFinding } from "../../src/lib/dlp.js";
import { withoutNames } from "../../src/lib/personalData.js";
import { BASELINE_DAYS } from "../../src/guard/behaviour.js";
import { baselineTable } from "./guardBaselines.js";
import { logEvent } from "./log.js";
import { noticeEvent } from "./ownerNotice.js";
import { ensureRecoveryTable } from "./recovery.js";
import { openIncidentRows } from "./incidents.js";
import { exportOpened, nothingUnopened } from "./sealedContent.js";
import { openFieldOrNull, SEALED_FIELDS } from "./sealedFields.js";
import { DROPPED_COUNTERS } from "./securityLog.js";
import { ensureSessionsTable } from "./sessions.js";
import { FILE_KEY_TABLES, shredFileKeys } from "./sealedFiles.js";
import type { Blobs, Sql, SqlValue } from "./store.js";
import { signedByEnded, TENANT_TABLES, TenantDb, WriteConflict, type Stmt } from "./tenant.js";
import type { Deployment } from "./whoGets.js";

/**
 * The privacy notice a person accepts when they enrol their passkey (ASVS V8.3.3: clear language, and opt-in consent
 * before their data is used): its address and its date, which names the version. POST /v1/auth/enrol refuses an
 * enrolment that does not carry this version, and records the acceptance as the person's security event
 * (privacy.accepted). A new version of the notice is a new date here.
 */
export const PRIVACY_NOTICE = { version: "2026-12-28", path: "/privacy-statement", pathNl: "/nl/privacy" } as const;

export class PrivacyRefused extends Error {}

/**
 * A name no company may take: the purge keeps a purged company's row under "[purged]" and passes that name by, and /try's
 * sweep uses "[swept]". A company called so would never be deleted.
 */
export const isTombstoneName = (name: string): boolean => /^\s*\[\s*(purged|swept)\s*\]\s*$/i.test(name);

/** A legal hold on the company's records (P15-017, migration 0026), or null. */
export async function legalHold(sql: Sql, tenantId: string): Promise<{ reason: string; set_by: string; set_at: string } | null> {
  return sql.first<{ reason: string; set_by: string; set_at: string }>("SELECT reason, set_by, set_at FROM legal_holds WHERE tenant_id = ?", [tenantId]);
}

/**
 * Columns that hold a secret's hash (api_keys, enrolments) or a secret sealed with the cloud's key (the webhook's
 * signing secret, alert targets, chat hooks' URLs: ./sealedFields.ts SEALED_FIELDS): they never leave, not even in an
 * export. test/cloud-sealed-fields.test.ts holds this list to exactly those.
 */
export const SECRET_COLUMNS: Record<string, string> = { api_keys: "secret_sha256", enrolments: "token_sha256", ...SEALED_FIELDS };

/**
 * Everything the cloud holds for the company, as rows. The documents themselves are not inlined (a large company's would
 * not fit one response in a Worker's memory): `documents_to_fetch` lists each one's path, /v1/documents/{sha256}.
 * `incidentWords` false: for a caller who may not read the record of data breaches (./incidents.ts readsRecord), a key.
 * `does_not_open` counts the papers that do not open and names their columns
 * (null in their rows). While only a key is away it throws that key's error (409), unless the caller asks for what opens
 * now (`incomplete`): a company whose own key is gone for good still gets the rest.
 */
export async function exportTenant(sql: Sql, tenantId: string, o: { incidentWords?: boolean; incomplete?: boolean } = {}): Promise<Record<string, unknown>> {
  const db = new TenantDb(sql, tenantId);
  const tenant = await sql.first("SELECT id, slug, name, created_at, closed_at, purge_after FROM tenants WHERE id = ?", [tenantId]);
  const not = nothingUnopened();
  // What leaves as recorded and holds a card or a credential, by column and count, never the value: as the staged export says it.
  const found = new Map<string, DlpFinding>(), looked = (t: string, row: Record<string, unknown>): Record<string, unknown> => { dlpCount(found, t, row); return row; };
  const out: Record<string, unknown> = { format: "purser-cloud-export/v2", tenant, does_not_open: not };
  for (const t of TENANT_TABLES) {
    const rows = await db.select<Record<string, unknown>>(t);
    const secret = SECRET_COLUMNS[t];
    // P15-011: no credential of a known form or card number in the free-text columns no hash covers (../../src/lib/dlp.ts
    // EXPORT_DLP_COLUMNS); every chained or book column leaves byte for byte, so the export restores (./restore.ts).
    out[t] = (await exportOpened(sql, tenantId, t, rows, not, o.incomplete)).map((r) => { const copy = { ...r }; if (secret) delete copy[secret]; return looked(t, dlpExportRow(t, copy)); });
  }
  // Made on first use (./deviceLost.ts): the company's revoked device keys, when it ever reported a laptop lost.
  try { out.device_revocations = await sql.all("SELECT key_id, kind, device, revoked_at, report_sha256, by_user FROM device_revocations WHERE tenant_id = ? ORDER BY revoked_at, key_id", [tenantId]); } catch (e) {
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    out.device_revocations = [];
  }
  // The company's records outside TenantDb (21 Dec 2026, privacy round): Guard, autopilot, cards, revoked keys, its KYB.
  for (const t of EXPORT_EXTRA_TABLES) out[t] = (await exportOpened(sql, tenantId, t, await exportExtraRows(sql, tenantId, t, o.incidentWords), not, o.incomplete)).map((r) => looked(t, dlpExportRow(t, { ...r })));
  const docs = await db.select<{ sha256: string; filename: string; mime: string; size: number }>("documents", {}, { order: ["sha256"] });
  out.documents_to_fetch = docs.map((d) => ({ sha256: d.sha256, filename: d.filename, mime: d.mime, size: d.size, path: `/v1/documents/${d.sha256}` }));
  out.data_loss_check = dlpFindings(found);
  return out;
}

/**
 * The company's e-mail alert targets that are this address (compared without case, after unsealing), and how many
 * e-mail targets could not be opened here to compare (another key's): those are left, and the erasure says so.
 */
async function ownAlertTargets(db: TenantDb, tenantId: string, email: string | null): Promise<{ ids: string[]; unchecked: number }> {
  if (!email) return { ids: [], unchecked: 0 };
  const want = email.trim().toLowerCase();
  const ids: string[] = [];
  let unchecked = 0;
  for (const r of await db.select<{ id: string; target: string }>("alert_targets", { channel: "email" })) {
    const v = await openFieldOrNull("alert_targets", tenantId, r.id, r.target);
    if (v === null) unchecked++;
    else if (v.trim().toLowerCase() === want) ids.push(r.id);
  }
  return { ids, unchecked };
}

/** What a change a key proposed keeps once a person in it is erased: what was asked, never of whom. Its body's keyed hash (body_mac) stays on the row. */
const CHANGE_KEEPS = ["role", "scopes", "expires_in_days"] as const;
/** Who refused a waiting change because the person in it was erased. */
const BY_ERASURE = "purser:person_erased";
/** The changes one erasure refused, among those it found (a JSON list: no limit on how many). */
const REFUSED_HERE = "tenant_id = ? AND decided_by = ? AND decided_at = ? AND id IN (SELECT value FROM json_each(?))";

/**
 * What else still spells the person (24 Dec 2026: found by following one made-up person through every table,
 * test/privacy-trace.test.ts): the names of API keys, and the changes a key proposed. A person is matched by their id, by
 * their e-mail address or by a whole field (display_name, email, name), never by a word somewhere in it: "Jan" is not
 * "Jan Jansen", and a person called "read" is in no list of scopes (test/privacy-erasure-match.test.ts).
 *   - a key they made (their id; it is revoked now) loses their name anywhere in its label. Any other key that holds their
 *     name is named for an owner (`look`), never renamed: whoever may read may choose their own name, "Runner" too.
 *   - a key with a purpose is never renamed either: its label is compared letter by letter (./a2aCounterparty.ts binding_taken).
 *   - a proposed person with their name but not their e-mail address may be somebody else of that name: named for an
 *     owner (`lookChanges`), not touched.
 */
async function namedElsewhere(db: TenantDb, userId: string, user: { display_name: string; email: string | null }): Promise<{ keys: { id: string; name: string }[]; look: string[]; changes: { id: string; body: string }[]; lookChanges: string[] }> {
  const names = [user.display_name, user.email ?? ""].map((n) => n.trim()).filter((n) => n.length > 1);
  const plain = (v: string): string => v.normalize("NFC").trim().toLowerCase();
  const same = (v: unknown, mine: string | null): boolean => typeof v === "string" && !!mine && mine.trim().length > 1 && plain(v) === plain(mine);
  const spells = (v: unknown): boolean => typeof v === "string" && withoutNames(v, names) !== v.normalize("NFC");
  const keys: { id: string; name: string }[] = [], look: string[] = [];
  for (const k of await db.select<{ id: string; name: string; purpose: string | null; created_by: string; created_by_user: string | null }>("api_keys")) {
    if (!spells(k.name)) continue;
    if (!k.purpose && (k.created_by === userId || k.created_by_user === userId)) keys.push({ id: k.id, name: withoutNames(k.name, names) });
    else look.push(k.id);
  }
  const changes: { id: string; body: string }[] = [], lookChanges: string[] = [];
  for (const r of await db.select<{ id: string; status: string; body: string; params_json: string; proposed_by_user: string | null }>("pending_changes")) {
    if (!r.body && r.status !== "pending") continue;
    let params: unknown = [], body: Record<string, unknown> = {};
    try { params = JSON.parse(r.params_json); body = (JSON.parse(r.body || "{}") as Record<string, unknown> | null) ?? {}; } catch { /* not JSON: only its id can say whose it is */ }
    const theirs = (Array.isArray(params) && params.includes(userId)) || same(body.email, user.email) || (r.proposed_by_user === userId && spells(body.name));
    if (theirs) changes.push({ id: r.id, body: r.body ? JSON.stringify({ erased: true, ...Object.fromEntries(CHANGE_KEEPS.filter((f) => f in body).map((f) => [f, body[f]])) }) : "" });
    else if (same(body.display_name, user.display_name) || spells(body.name)) lookChanges.push(r.id);
  }
  return { keys, look, changes, lookChanges };
}

/** The feedback that is a person's: sent signed in, or with a key they made (never a supplier's or another key with a purpose). */
const sentBy = (column: "by_actor" | "by_user"): string => `tenant_id = ? AND (${column} = ? OR ${column} IN (SELECT id FROM api_keys WHERE tenant_id = ? AND created_by_user = ? AND purpose IS NULL))`;
export const OWN_FEEDBACK = sentBy("by_actor");
/** Their requests at the end of a pilot, and a note's copy that waits there (./pilotNext.ts), by the same rule. */
export const OWN_PILOT_ASKS = sentBy("by_user");
export const ownFeedback = (tenantId: string, userId: string): SqlValue[] => [tenantId, userId, tenantId, userId];

/** `byUser`: the person behind `by` (a key's maker). `leave`: the removal of a CFO that waited its 72 hours (./cfoGone.ts): ended in the same write, so one the CFO stops at this moment is not carried out. */
export async function eraseUser(sql: Sql, tenantId: string, userId: string, by: string, now: Date, byUser: string | null = null, deployment: Deployment = {}, leave?: { id: string; asked_at: string }, /** The CFOs who sign beside this one, for a CFO erased at once (./cfoGone.ts cfoSay). */ signers?: readonly string[] | null): Promise<{ erased: string; credentials_removed: number; keys_revoked: number; sessions_removed: number; alert_targets_removed: number; changes_refused: string[]; key_names_to_check: string[]; changes_to_check: string[] }> {
  const db = new TenantDb(sql, tenantId);
  const user = await db.one<{ role: string; erased_at: string | null; email: string | null; display_name: string }>("users", { id: userId });
  if (!user) throw new PrivacyRefused(`no person ${userId}`);
  // A legal hold keeps every record as it is, a person's data included, until it is released.
  if (await legalHold(sql, tenantId)) throw new PrivacyRefused("the company's records are under a legal hold: no one's data is erased until the platform releases it");
  if (user.erased_at) throw new PrivacyRefused(`${userId} was already erased`);
  if (user.role === "owner" && (await db.count("users", { role: "owner", erased_at: null })) <= 1) {
    throw new PrivacyRefused("the last owner cannot be erased: add another owner first, or close the company's account");
  }
  const creds = await db.count("credentials", { user_id: userId });
  // Every key behind this person: the ones they made, and the ones those keys made (created_by_user is inherited).
  const keys = (await db.count("api_keys", { created_by_user: userId, revoked_at: null })) + (await db.count("api_keys", { created_by: userId, created_by_user: { op: "<>", v: userId }, revoked_at: null }));
  const iso = now.toISOString();
  const gen = (await db.one<{ session_gen: number }>("users", { id: userId }))?.session_gen ?? 0;
  const openExports = await db.count("exports", { status: { in: ["ready", "building"] } });
  // 30 Nov (GDPR layer): the person's session rows (network cut short, user agent) and the e-mail alert targets that are
  // their own address go in the same write; before, the rows waited for the prune and the targets stayed.
  await ensureSessionsTable(sql);
  await baselineTable(sql);
  const sessions = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]))?.n ?? 0;
  const targets = await ownAlertTargets(db, tenantId, user.email);
  const devices = await db.count("headless_push_subs", { user_id: userId });
  const named = await namedElsewhere(db, userId, user);
  // Which other services may hold a copy: read now, before their switches and devices go (./copiesElsewhere.ts).
  const elsewhere = await copyList(sql, tenantId, { person: userId }, now, deployment);
  const refusedHere: SqlValue[] = [tenantId, BY_ERASURE, iso, JSON.stringify(named.changes.map((x) => x.id))];
  const notes = (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM pilot_feedback WHERE ${OWN_FEEDBACK}`, ownFeedback(tenantId, userId)))?.n ?? 0;
  const detail = [`name and e-mail erased; ${creds} passkey(s) removed; ${keys} key(s) revoked; ${sessions} session(s) deleted; ${targets.ids.length} e-mail alert target(s) deleted; ${devices} push device(s) deleted; their name taken out of ${named.keys.length} key name(s) and ${named.changes.length} proposed change(s); ${notes} feedback note(s) deleted`,
    ...(named.look.length ? [`${named.look.length} other key name(s) hold their name and were kept: ${named.look.slice(0, 20).join(" ")}`] : []),
    ...(named.lookChanges.length ? [`${named.lookChanges.length} other proposed change(s) hold the same name and were kept: ${named.lookChanges.slice(0, 20).join(" ")}`] : []),
    ...(targets.unchecked ? [`${targets.unchecked} e-mail alert target(s) could not be opened to compare and were kept`] : []), "the books stay while the company uses Purser, then 30 days after it leaves, or seven years only if it asks for an archive"].join("; ");
  // The erasures row goes first and is the guard: written only if, at commit time, the person is not erased yet and is
  // not the last owner. Two owners erasing each other at once: the second to commit fails as a whole.
  try {
    await db.apply([
      db.erasureGuard({ id: `e_${iso}_${userId}`, subject: userId, done_at: iso, done_by: by, detail }),
      ...elsewhere.stmts,
      ...(signers ? [db.oneOfCfosGuard(iso, signers)] : []),
      ...(leave ? [endLeaveStmt(db, leave.id, "cfo.leaves_done", { by, at: iso, detail: { person: userId } })] : []),
      // The last CFO gone: when, while their passkeys still count (./cfoGone.ts).
      cfoGoneStmt(tenantId, { person: userId, by, byUser, at: iso, ...(leave ? { askedAt: leave.asked_at } : {}) }),
      { sql: "DELETE FROM cfo_old_passkeys WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      db.update("users", { id: userId }, { display_name: "[erased]", email: null, erased_at: iso, session_gen: gen + 1 }),
      db.delete("credentials", { user_id: userId }),
      { sql: "DELETE FROM sessions WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      // Where they sign in, and which payments they signed on which browser (./newPlace.ts, ./sameBrowser.ts).
      { sql: "DELETE FROM sign_in_places WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      { sql: "DELETE FROM session_places WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      { sql: "DELETE FROM approval_browsers WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      // How they normally act (./guardBaselines.ts).
      { sql: "DELETE FROM guard_baselines WHERE tenant_id = ? AND who = ?", params: [tenantId, userId] },
      ...targets.ids.map((id) => db.delete("alert_targets", { id })),
      // The devices they get "a payment waits" on (22 Dec 2026): before, they stayed after the erasure.
      db.delete("headless_push_subs", { user_id: userId }),
      // The notes they sent Purser about the pilot, in their own words, under their id or a key they made (24 Dec 2026: before, they stayed).
      // And what Purser answered under them (./noteAnswers.ts), first: it is found by those notes.
      { sql: `DELETE FROM note_answers WHERE tenant_id = ? AND note_id IN (SELECT id FROM pilot_feedback WHERE tenant_id = ? AND ${OWN_FEEDBACK})`, params: [tenantId, tenantId, ...ownFeedback(tenantId, userId)] },
      { sql: `DELETE FROM pilot_feedback WHERE ${OWN_FEEDBACK}`, params: ownFeedback(tenantId, userId) },
      // How they asked to be reached at the end of a pilot, and their words (24 Dec 2026). The bare row stays: the request
      // is the company's, and without it the closing day would jump back to one already past (./pilotEnd.ts closeDays).
      { sql: `UPDATE pilot_next SET contact = '', suits = '', question = '', by_user = '[erased]' WHERE ${OWN_PILOT_ASKS}`, params: ownFeedback(tenantId, userId) },
      // Their linked sign-in identities (Google, Microsoft, Apple) go with their passkeys, and a linking they had begun.
      db.delete("identity_links", { user_id: userId }),
      { sql: "DELETE FROM oidc_states WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      { sql: "DELETE FROM oauth_states WHERE tenant_id = ? AND user_id = ?", params: [tenantId, userId] },
      db.update("api_keys", { created_by_user: userId, revoked_at: null }, { revoked_at: iso }),
      db.update("api_keys", { created_by: userId, revoked_at: null }, { revoked_at: iso }),
      ...named.keys.map((k) => db.update("api_keys", { id: k.id }, { name: k.name })),
      // Only a change still waiting when this commits is refused; one an owner decided since it was
      // read keeps its decision, who took it and when, and loses only the words.
      // Two statements for all of them, however many. One past its day is expired, not waiting: only its words go.
      { sql: "UPDATE pending_changes SET status = 'rejected', decided_by = ?, decided_at = ? WHERE tenant_id = ? AND status = 'pending' AND expires_at > ? AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?))", params: [BY_ERASURE, iso, tenantId, iso, JSON.stringify(named.changes)] },
      { sql: "UPDATE pending_changes SET body = (SELECT json_extract(value, '$.body') FROM json_each(?) WHERE json_extract(value, '$.id') = pending_changes.id) WHERE tenant_id = ? AND id IN (SELECT json_extract(value, '$.id') FROM json_each(?))", params: [JSON.stringify(named.changes), tenantId, JSON.stringify(named.changes)] },
      // Counted at commit, not from what was read: the record says how many were really refused.
      { sql: `UPDATE erasures SET detail = detail || '; ' || (SELECT COUNT(*) FROM pending_changes WHERE ${REFUSED_HERE}) || ' waiting change(s) refused' WHERE tenant_id = ? AND id = ?`, params: [...refusedHere, tenantId, `e_${iso}_${userId}`] },
      // Their unused invites, and the ones they started for others, go too (red team round 5).
      db.update("enrolments", { user_id: userId, used_at: null, cancelled_at: null }, { cancelled_at: iso }),
      ...db.cancelInvitesOf(userId, iso),
      // Their auditor's links and what they signed for an agent end with them (./tenant.ts).
      ...signedByEnded(db, userId, iso),
      // Their name as it was when they asked for something that waits (./looseningWait.ts); it is no owner's any more, so it never starts.
      // Once decided and forgotten (./pendingChanges.ts) the body is empty: no JSON, and nothing left to take out.
      { sql: "UPDATE pending_changes SET body = json_remove(body, '$.asked_by_name') WHERE tenant_id = ? AND proposed_by = ? AND route LIKE 'wait:%' AND json_valid(body)", params: [tenantId, userId] },
      // A staged export made before this holds the person's data as it was (red team 6): it ends now, and one still
      // being built is never kept (its parts leave the store right after, purgeEndedExportParts).
      db.update("exports", { status: "ready" }, { status: "expired", expires_at: iso }),
      db.update("exports", { status: "building" }, { status: "failed" }),
      ...(openExports ? [db.insert("security_events", { id: `se_${iso}_erase_${userId}`.replace(/[^A-Za-z0-9_]/g, "x").slice(0, 80), at: iso, kind: "export.ended_by_erasure", actor: by, detail_json: JSON.stringify({ subject: userId, exports: openExports }) })] : []),
    ]);
  } catch (e) {
    if (!(e instanceof WriteConflict)) throw e;
    const now = await db.one<{ erased_at: string | null }>("users", { id: userId });
    if (now?.erased_at) throw new PrivacyRefused(`${userId} was already erased`);
    if (leave && (await db.count("security_events", { id: `${leave.id}_end` }))) throw new PrivacyRefused("the removal of this CFO was stopped");
    if (signers) throw new PrivacyRefused("nothing was erased: the company's owners or CFOs changed at this moment. Look again, and ask again");
    throw new PrivacyRefused("the last owner cannot be erased: add another owner first, or close the company's account (another owner was erased at the same time)");
  }
  const refused = await sql.all<{ id: string }>(`SELECT id FROM pending_changes WHERE ${REFUSED_HERE} ORDER BY id`, refusedHere);
  return { erased: userId, credentials_removed: creds, keys_revoked: keys, sessions_removed: sessions, alert_targets_removed: targets.ids.length, changes_refused: refused.map((r) => r.id), key_names_to_check: named.look, changes_to_check: named.lookChanges };
}

/** How many of a person's own security events their copy carries (the newest first): the log keeps a year. */
export const OWN_EVENTS_MAX = 500;

/**
 * One person's own data, for that person (21 Dec 2026, GDPR Arts. 15 and 20: GET /v1/me/data): their account, their
 * linked sign-in accounts, their passkeys (ids and dates, never a key), their sessions (when, the network cut short, the
 * browser), the alerts that go to their own address, their push devices, the API keys they made, the feedback they sent and the security events their own actions wrote. Read from this company only (TenantDb carries the tenant id
 * on every query): another company's rows, and another person's in this company, are never read. The company's books,
 * which the company controls, are answered by an owner's export (GET /v1/export), not here.
 */
export async function personalDataOf(sql: Sql, tenantId: string, userId: string, now: Date): Promise<Record<string, unknown>> {
  const db = new TenantDb(sql, tenantId);
  const user = await db.one<{ id: string; display_name: string; email: string | null; role: string; created_at: string | null; erased_at: string | null; language: string | null }>("users", { id: userId });
  if (!user) throw new PrivacyRefused(`no person ${userId}`);
  const identities = await db.select<{ provider: string; issuer: string; subject: string; email: string | null; linked_at: string }>("identity_links", { user_id: userId }, { order: ["linked_at"] });
  const passkeys = await db.select<{ credential_id: string; created_at: string }>("credentials", { user_id: userId }, { order: ["created_at"] });
  await ensureSessionsTable(sql);
  const sessions = await sql.all<{ created_at: string; expires_at: string; ended_at: string | null; user_agent: string; ip: string }>("SELECT created_at, expires_at, ended_at, user_agent, ip FROM sessions WHERE tenant_id = ? AND user_id = ? ORDER BY created_at", [tenantId, userId]);
  const places = await sql.all<{ browser: string; country: string; first_at: string; last_at: string }>("SELECT browser, country, first_at, last_at FROM sign_in_places WHERE tenant_id = ? AND user_id = ? ORDER BY last_at DESC", [tenantId, userId]);
  let access: { deactivated_at: string | null; last_sign_in_at: string | null } | null = null;
  try { access = await sql.first("SELECT deactivated_at, last_sign_in_at FROM people_access WHERE tenant_id = ? AND user_id = ?", [tenantId, userId]); } catch (e) {
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
  }
  // 24 Dec 2026 (test/privacy-trace.test.ts): what else is theirs and was missing here: where alerts reach them (their own
  // address), the devices that get "a payment waits", the API keys they made. Never a key, an endpoint or a secret.
  const targets = await ownAlertTargets(db, tenantId, user.email), mine = new Set(targets.ids);
  const alerts = (await db.select<{ id: string; channel: string; created_at: string }>("alert_targets", { channel: "email" })).filter((r) => mine.has(r.id));
  const devices = await db.select<{ id: string; created_at: string; removed_at: string | null }>("headless_push_subs", { user_id: userId }, { order: ["created_at"] });
  const keys = await db.select<{ id: string; name: string; scopes: string; created_at: string; revoked_at: string | null; last_used_at: string | null }>("api_keys", { created_by_user: userId }, { order: ["created_at"] });
  const notes = await sql.all<{ id: string; text: string; at: string }>(`SELECT id, text, at FROM pilot_feedback WHERE ${OWN_FEEDBACK} ORDER BY at`, ownFeedback(tenantId, userId));
  const answers = notes.length ? await sql.all<{ note_id: string; text: string; at: string }>("SELECT note_id, text, at FROM note_answers WHERE tenant_id = ? AND note_id IN (SELECT value FROM json_each(?)) ORDER BY at", [tenantId, JSON.stringify(notes.map((n) => n.id))]) : [];
  await baselineTable(sql);
  const usual = await sql.first<{ made_at: string; baseline_json: string }>("SELECT made_at, baseline_json FROM guard_baselines WHERE tenant_id = ? AND who = ?", [tenantId, userId]);
  const events = await db.select<{ at: string; kind: string; detail_json: string }>("security_events", { actor: userId }, { order: ["at"], desc: true, limit: OWN_EVENTS_MAX });
  return {
    format: "purser-cloud-person/v1", generated_at: now.toISOString(), controller: "the company you work for (Purser Cloud processes this for it)",
    person: { id: user.id, display_name: user.display_name, email: user.email, role: user.role, language: user.language, created_at: user.created_at, erased_at: user.erased_at },
    access: { deactivated_at: access?.deactivated_at ?? null, last_sign_in_at: access?.last_sign_in_at ?? null },
    identities: identities.map((i) => ({ provider: i.provider, issuer: i.issuer, subject: i.subject, email: i.email, linked_at: i.linked_at })),
    passkeys: passkeys.map((k) => ({ credential_id: k.credential_id, created_at: k.created_at })),
    sessions,
    // From which browser and country they signed in, 90 days (./newPlace.ts).
    sign_in_places: places,
    alert_addresses: alerts.map((r) => ({ channel: r.channel, address: user.email, created_at: r.created_at })),
    // E-mail alerts of the company whose address could not be opened here to compare: one of them may be theirs.
    alert_addresses_not_opened: targets.unchecked,
    push_devices: devices.map((r) => ({ id: r.id, created_at: r.created_at, removed_at: r.removed_at })),
    api_keys_made: keys.map((k) => ({ id: k.id, name: k.name, scopes: k.scopes, created_at: k.created_at, revoked_at: k.revoked_at, last_used_at: k.last_used_at })),
    feedback_sent: notes.map((n) => ({ id: n.id, text: n.text, at: n.at, answers: answers.filter((a) => a.note_id === n.id).map((a) => ({ text: a.text, at: a.at })) })),
    // Their usual hours, countries, kinds of act and class of amount, as Sentinel Guard counts them (./guardBaselines.ts).
    usual_way: usual ? { made_at: usual.made_at, days_counted: BASELINE_DAYS, counts: usual.baseline_json } : null,
    security_events: events.map((e) => ({ at: e.at, kind: e.kind, detail: e.detail_json })),
    security_events_capped_at: OWN_EVENTS_MAX,
    not_here: "The company's books (invoices, payments, approvals that name you) are the company's records: an owner exports them (GET /v1/export). Ask an owner of your company, or write to the company.",
  };
}

/**
 * Rectification (21 Dec 2026, GDPR Art. 16): a person's display name and e-mail address, corrected. A person corrects
 * their own name (POST /v1/me/name); an owner corrects a person's name or e-mail (POST /v1/users/{id}/profile, a control
 * route: a fresh passkey assertion for this change, always, as for a role change). Never an erased person (their row is a pseudonym now) and never while a legal hold keeps every record
 * as it is. A supplier's bank details are never corrected here: only by the payee-change procedure.
 * What changed is written down (person.contact_corrected: who, and which fields) with the change or not at all: whoever
 * just got another name is no second person for a day (./deciders.ts). `event`: that event, for telling the owners.
 */
export async function rectifyPerson(sql: Sql, tenantId: string, userId: string, change: { display_name?: string; email?: string | null }, by: string, now: Date): Promise<{ id: string; display_name: string; email: string | null; changed: string[]; event: string | null }> {
  const db = new TenantDb(sql, tenantId);
  const user = await db.one<{ display_name: string; email: string | null; erased_at: string | null }>("users", { id: userId });
  if (!user) throw new PrivacyRefused(`no person ${userId}`);
  if (user.erased_at) throw new PrivacyRefused(`${userId} was erased: there is nothing of theirs left to correct`);
  if (await legalHold(sql, tenantId)) throw new PrivacyRefused("the company's records are under a legal hold: nothing is changed until the platform releases it");
  const set: Record<string, SqlValue> = {};
  if (change.display_name !== undefined && change.display_name !== user.display_name) set.display_name = change.display_name;
  if (change.email !== undefined && change.email !== user.email) set.email = change.email;
  const changed = Object.keys(set);
  // The label of an API key is never changed with it (review, 24 Dec 2026): a person needs only `read` to change their own
  // name, and one who was first called "Runner" could rename the company's keys.
  const event = changed.length ? await noticeEvent(sql, tenantId, { kind: "person.contact_corrected", actor: by, detail: { person: userId, fields: changed.join(","), ...("email" in set && user.email ? { had_email: "yes" } : {}) } }, now) : null;
  if (event) await db.apply([db.update("users", { id: userId, erased_at: null }, set), db.insert("security_events", { ...event })]);
  return { event: event?.id ?? null, id: userId, display_name: (set.display_name as string | undefined) ?? user.display_name, email: change.email !== undefined ? change.email : user.email, changed };
}

/** A real calendar day YYYY-MM-DD at the start of the text (2027-02-31 is not one). */
export function realDay(s: string | null | undefined): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? "");
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === m[0] ? m[0] : null;
}

/**
 * After a company leaves (30 Nov, compliance review item 4): the days its books stay, so a mistake can be caught and
 * the export checked, before the daily job deletes them. Purser no longer keeps a departed company's books seven years
 * on its own authority: that is the company's duty under Dutch bookkeeping law, and Purser archives for it only when
 * the company instructs it (ArchiveInstruction), which is recorded.
 */
export const OFFBOARD_GRACE_DAYS = 30;
/** The years an archive instruction may ask for: the seven of Article 2:10 BW and Article 52 AWR. */
export const ARCHIVE_YEARS = 7;
/** A company's instruction to Purser to keep its books archived after it leaves, and who gave it when. */
export interface ArchiveInstruction { years: typeof ARCHIVE_YEARS; instructed_by: string; instructed_at: string }

/** The last day of the grace period: OFFBOARD_GRACE_DAYS after `now` (the purge comes the day after). */
export function graceDay(now: Date): string {
  return new Date(now.getTime() + OFFBOARD_GRACE_DAYS * 86_400_000).toISOString().slice(0, 10);
}

/** The archive's day, used only on the company's instruction: seven full years after the end of the year of its last record. */
export function purgeDay(lastRecordDay: string): string {
  const day = realDay(lastRecordDay);
  if (!day) throw new PrivacyRefused(`not a day: ${JSON.stringify(lastRecordDay)}`);
  return `${Number(day.slice(0, 4)) + 7}-12-31`;
}

/** The company's retention day: seven full years after the year of its latest record (or of today, when later). */
export async function retentionDay(sql: Sql, tenantId: string, now: Date): Promise<string> {
  // The latest real day among the records (a malformed date, which the push refuses anyway, is skipped, never the max).
  const dates = await sql.all<{ d: string | null }>(`SELECT DISTINCT substr(posting_date, 1, 10) AS d FROM ledger_entries WHERE tenant_id = ?
    UNION SELECT DISTINCT substr(received_at, 1, 10) FROM invoices WHERE tenant_id = ?`, [tenantId, tenantId]);
  const today = now.toISOString().slice(0, 10);
  const lastDay = [...dates.map((r) => realDay(r.d)).filter((d): d is string => !!d), today].sort().pop()!;
  return purgeDay(lastDay);
}

/** What closing a company does to access: every key revoked, every session ended, every provider token gone. */
function closeStatements(tenantId: string, iso: string, purgeAfter: string): { sql: string; params: SqlValue[] }[] {
  return [
    { sql: "UPDATE tenants SET closed_at = ?, purge_after = ? WHERE id = ?", params: [iso, purgeAfter, tenantId] },
    { sql: "UPDATE api_keys SET revoked_at = ? WHERE tenant_id = ? AND revoked_at IS NULL", params: [iso, tenantId] },
    // Every session ends at once (fromSession also refuses a closed company).
    { sql: "UPDATE users SET session_gen = session_gen + 1 WHERE tenant_id = ?", params: [tenantId] },
    // The company's OAuth tokens go at once (docs/real-customers.md): a closed company calls no provider again. What only asks
    // a provider to end its connection stays until it did, some days at most (./connectEnd.ts), and goes with the purge.
    { sql: "DELETE FROM oauth_connections WHERE tenant_id = ?", params: [tenantId] },
    { sql: "DELETE FROM oauth_states WHERE tenant_id = ?", params: [tenantId] },
    { sql: "DELETE FROM books_connections WHERE tenant_id = ?", params: [tenantId] },
    { sql: "DELETE FROM oidc_states WHERE tenant_id = ?", params: [tenantId] },
    // The approvers' push devices and the company's Slack and Teams links (22 Dec 2026): no push goes to a company that is
    // gone, and its chat workspace can be linked by the company that uses it next.
    { sql: "DELETE FROM headless_push_subs WHERE tenant_id = ?", params: [tenantId] },
    { sql: "DELETE FROM headless_channel_links WHERE tenant_id = ?", params: [tenantId] },
  ];
}

/** When a closed company is purged: the end of the grace period, or, on its archive instruction, the archive's day. */
const purgeAfter = async (sql: Sql, tenantId: string, now: Date, archive: boolean): Promise<string> => archive ? retentionDay(sql, tenantId, now) : graceDay(now);

/**
 * Closing without the minimisation of offboarding: access ends; the books go after the grace period (30 Nov, item 4).
 * `engine`: the company has one, so the marker of its approval keys is stored in the same write (./closing.ts): they go
 * right after it, not only with the purge.
 */
export async function closeTenant(sql: Sql, tenantId: string, now: Date, engine = false, deployment: Deployment = {}): Promise<{ closed_at: string; purge_after: string; connections_left?: string[] }> {
  const t = await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
  if (!t) throw new PrivacyRefused("no such company");
  if (t.closed_at) throw new PrivacyRefused("this company's account is already closed");
  const purge_after = await purgeAfter(sql, tenantId, now, false);
  const iso = now.toISOString(), elsewhere = await copyList(sql, tenantId, "company", now, deployment);
  const ends = await closingEnds(sql, deployment.connect, tenantId, now);
  await sql.batch([...elsewhere.stmts, ...ends.stmts, ...closeStatements(tenantId, iso, purge_after), ...(engine ? [closingKeysMarker(tenantId, iso)] : [])]);
  const left = await ends.ask();
  return { closed_at: iso, purge_after, ...(left.length ? { connections_left: left } : {}) };
}

/**
 * The bookkeeping an offboarding keeps, untouched, until the retention day (docs/privacy/retention.md): every row of
 * these tables, and the documents and e-mails in R2 (t/<id>/docs/, t/<id>/mail/, t/<id>/vault/). The audit rows and the
 * ledger entries are hash-chained: one changed byte breaks the chain, so they are never rewritten, only purged whole.
 */
export const STATUTORY_TABLES = ["vendors", "invoices", "payments", "transactions", "object_history", "documents", "ledger_entries", "ledger_lines", "audit_rows", "inbound_mail", "books_pushes", "awx_accounts"] as const;

export interface OffboardResult {
  closed_at: string;
  purge_after: string;
  /** The company's instruction to archive its books (30 Nov, item 4), or null: then they go after the grace period. */
  archive: ArchiveInstruction | null;
  /** The export the owner took first; null when Purser closed an ended pilot. */
  export_id: string | null;
  people_pseudonymised: number;
  passkeys_removed: number;
  sign_in_links_removed: number;
  sessions_removed: number;
  keys_revoked: number;
  hooks_removed: number;
  /** The connected accounts whose provider has not confirmed the end, or has no way for an app to ask: the owner removes Purser there. */
  connections_left?: string[];
  kept_until_purge: readonly string[];
  /** The other places that may hold a copy, who asks there and by when (./copiesElsewhere.ts); kept as the answer. */
  copies_elsewhere: CopyAnswer | null;
}

/**
 * Offboarding a company (outside audit, finding 3.4; docs/privacy/retention.md). The owner has made and downloaded the
 * company's export; then, in one transaction, the account closes (as closeTenant) and the personal data that is not
 * bookkeeping is minimised at once: each person's name becomes a pseudonym ("Former member <id>") and their e-mail goes,
 * their passkeys, linked sign-in identities, sessions, open invites and recovery requests go, every key is revoked, and
 * the webhook, alert targets and chat hooks (addresses, phone numbers, URLs) go. The bookkeeping (STATUTORY_TABLES and
 * the documents) stays as it is until the retention day, when the daily job purges the company (purgeExpired): the end
 * of the 30-day grace period, or, when the owner gives the company's archive instruction (`archiveYears`: 7), the
 * archive's day, the instruction recorded in the result, the company's security events and the platform's log.
 * Refused unless `confirm` is the company's address and `exportId` is a staged export of this company, still open and
 * already downloaded. Who may ask (a signed-in owner, passkey fresh) is the route's and the router's (cloud/src/stepUp.ts).
 */
export async function offboardTenant(sql: Sql, a: { tenantId: string; by: string; confirm: string; exportId: string; now: Date; archiveYears?: typeof ARCHIVE_YEARS; engine?: boolean; deployment?: Deployment }): Promise<OffboardResult> {
  const db = new TenantDb(sql, a.tenantId);
  const t = await sql.first<{ slug: string; closed_at: string | null }>("SELECT slug, closed_at FROM tenants WHERE id = ?", [a.tenantId]);
  if (!t) throw new PrivacyRefused("no such company");
  if (t.closed_at) throw new PrivacyRefused("this company's account is already closed");
  // Offboarding pseudonymises every person: under a legal hold nothing is erased (P15-017).
  if (await legalHold(sql, a.tenantId)) throw new PrivacyRefused("the company's records are under a legal hold: it cannot be offboarded until the platform releases it");
  if (a.confirm !== t.slug) throw new PrivacyRefused(`to offboard, confirm with the company's address (${t.slug})`);
  const iso = a.now.toISOString();
  const x = await db.one<{ status: string; expires_at: string; downloaded_at: string | null }>("exports", { id: a.exportId });
  if (!x || x.status !== "ready" || x.expires_at <= iso) throw new PrivacyRefused("offboarding needs the company's export first: make one (POST /v1/export/staged), download it, then offboard within its day");
  if (!x.downloaded_at) throw new PrivacyRefused("download the export first (its manifest and parts), then offboard");
  if (a.archiveYears !== undefined && a.archiveYears !== ARCHIVE_YEARS) throw new PrivacyRefused(`an archive instruction keeps the books ${ARCHIVE_YEARS} years, no other period`);
  const archive: ArchiveInstruction | null = a.archiveYears ? { years: ARCHIVE_YEARS, instructed_by: a.by, instructed_at: iso } : null;
  const purge_after = await purgeAfter(sql, a.tenantId, a.now, archive !== null);
  // The guard goes first and is checked at commit: the company is still open, its export still open and downloaded.
  const guard = { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'offboard' WHERE (SELECT closed_at FROM tenants WHERE id = ?) IS NULL
          AND NOT EXISTS (SELECT 1 FROM legal_holds WHERE tenant_id = ?)
          AND EXISTS (SELECT 1 FROM exports WHERE tenant_id = ? AND id = ? AND status = 'ready' AND expires_at > ? AND downloaded_at IS NOT NULL)), ?)`,
  params: [a.tenantId, `ob_${iso}_${crypto.randomUUID()}`, a.tenantId, a.tenantId, a.tenantId, a.exportId, iso, iso] };
  try {
    return await leave(sql, { tenantId: a.tenantId, by: a.by, now: a.now, purge_after, archive, exportId: a.exportId, guard, engine: a.engine, deployment: a.deployment });
  } catch (e) {
    if (e instanceof WriteConflict) throw new PrivacyRefused("the company was closed or put under a legal hold, or its export ended, while this was asked; nothing was changed");
    throw e;
  }
}

/**
 * A pilot that ended and was not extended (./pilotEnd.ts, 21 Dec 2026): closed as offboarding closes a company, by
 * Purser and without an export of the owner's, which they were told to take twice before. The bookkeeping stays through
 * the same grace period and is then purged. Checked at commit: the company is still open, under no legal hold, is still
 * a pilot, its window still ended before `endedBefore`, and no request of theirs to go on or to talk waits for an answer
 * (a hold, an extension or a request at the same moment wins). `unanswered`: the upper limit is reached, so it closes all
 * the same; the request then stays for a person to answer, until the purge.
 */
export async function offboardEndedPilot(sql: Sql, a: { tenantId: string; endedBefore: string; now: Date; unanswered?: boolean; engine?: boolean; deployment?: Deployment }): Promise<OffboardResult | null> {
  if (await legalHold(sql, a.tenantId)) return null;
  const iso = a.now.toISOString(), id = a.tenantId;
  const guard = { sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'pilot-end' WHERE (SELECT closed_at FROM tenants WHERE id = ?) IS NULL
      AND NOT EXISTS (SELECT 1 FROM legal_holds WHERE tenant_id = ?)
      AND EXISTS (SELECT 1 FROM company_modes WHERE tenant_id = ? AND id = 'main' AND pilot = 1) AND EXISTS (SELECT 1 FROM pilot_window WHERE tenant_id = ? AND ends_at <= ?)
      AND (? = 1 OR NOT EXISTS (SELECT 1 FROM pilot_next WHERE tenant_id = ? AND handled_at IS NULL))), ?)`,
  params: [id, `pe_${iso}_${crypto.randomUUID()}`, id, id, id, id, a.endedBefore, a.unanswered ? 1 : 0, id, iso] };
  try {
    return await leave(sql, { tenantId: id, by: "purser", now: a.now, purge_after: graceDay(a.now), archive: null, exportId: null, guard, engine: a.engine, deployment: a.deployment, keepOpenAsks: true });
  } catch (e) {
    if (e instanceof WriteConflict) return null;
    throw e;
  }
}

/** What leaving does, whoever asked (offboardTenant's and offboardEndedPilot's): one transaction, `guard` first. */
async function leave(sql: Sql, a: { tenantId: string; by: string; now: Date; purge_after: string; archive: ArchiveInstruction | null; exportId: string | null; guard: Stmt; engine?: boolean | undefined; deployment?: Deployment | undefined; keepOpenAsks?: boolean }): Promise<OffboardResult> {
  const db = new TenantDb(sql, a.tenantId), iso = a.now.toISOString(), { purge_after, archive } = a;
  await ensureSessionsTable(sql);
  await ensureRecoveryTable(sql);
  // Which other services may hold a copy, read before their switches go below (./copiesElsewhere.ts).
  const elsewhere = await copyList(sql, a.tenantId, "company", a.now, a.deployment);
  const people = await db.count("users");
  const passkeys = await db.count("credentials");
  const links = await db.count("identity_links");
  const keys = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM api_keys WHERE tenant_id = ? AND revoked_at IS NULL", [a.tenantId]))?.n ?? 0;
  const hooks = (await db.count("webhooks")) + (await db.count("alert_targets")) + (await db.count("chat_hooks")) + (await db.count("headless_push_subs")) + (await db.count("headless_channel_links")) + (await db.count("evidence_sinks"));
  const sessions = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM sessions WHERE tenant_id = ?", [a.tenantId]))?.n ?? 0;
  const detail = { export_id: a.exportId, purge_after, archive, people_pseudonymised: people, passkeys_removed: passkeys, sign_in_links_removed: links, sessions_removed: sessions, keys_revoked: keys, hooks_removed: hooks };
  const ends = await closingEnds(sql, a.deployment?.connect, a.tenantId, a.now);
  await db.apply([
      a.guard,
      ...elsewhere.stmts,
      ...ends.stmts,
      ...closeStatements(a.tenantId, iso, purge_after),
      // The approval keys in the company's engine go right after this write (./closing.ts), and until then this says so.
      ...(a.engine ? [closingKeysMarker(a.tenantId, iso)] : []),
      // People: a pseudonym for the name, no e-mail. The id stays, so the records that name it still read.
      { sql: "UPDATE users SET display_name = 'Former member ' || id, email = NULL, erased_at = COALESCE(erased_at, ?) WHERE tenant_id = ?", params: [iso, a.tenantId] },
      db.delete("credentials", {}),
      { sql: "DELETE FROM cfo_old_passkeys WHERE tenant_id = ?", params: [a.tenantId] },
      db.delete("identity_links", {}),
      db.update("enrolments", { used_at: null, cancelled_at: null }, { cancelled_at: iso }),
      { sql: "DELETE FROM sessions WHERE tenant_id = ?", params: [a.tenantId] },
      { sql: "DELETE FROM challenges WHERE tenant_id = ?", params: [a.tenantId] },
      { sql: "DELETE FROM recovery_requests WHERE tenant_id = ?", params: [a.tenantId] },
      // Changes that waited for an owner: nobody can confirm one now, and what was asked can hold a new person's name and address.
      { sql: "UPDATE pending_changes SET body = '', decided_by = CASE status WHEN 'pending' THEN ? ELSE decided_by END, decided_at = CASE status WHEN 'pending' THEN ? ELSE decided_at END, status = CASE status WHEN 'pending' THEN 'rejected' ELSE status END WHERE tenant_id = ? AND substr(id, 1, 3) <> 'pa_'", params: [a.by, iso, a.tenantId] },
      // Where the company's messages went: addresses, phone numbers, URLs and their secrets.
      db.delete("webhooks", {}),
      db.delete("alert_targets", {}),
      db.delete("chat_hooks", {}),
      // How somebody asked to be reached at the end of the pilot, and their question (./pilotNext.ts). Closed by Purser at
      // the upper limit, one nobody answered yet stays for a person, until the purge.
      a.keepOpenAsks ? { sql: "DELETE FROM pilot_next WHERE tenant_id = ? AND handled_at IS NOT NULL", params: [a.tenantId] } : db.delete("pilot_next", {}),
      db.delete("evidence_sinks", {}),
      // Who could mail it a payment ask (a masked address each).
      db.delete("headless_email_senders", {}),
      { sql: "UPDATE alert_deliveries SET target_mask = '[removed]' WHERE tenant_id = ?", params: [a.tenantId] },
      db.insert("security_events", { id: `se_${iso}_offboard`.replace(/[^A-Za-z0-9_]/g, "x"), at: iso, kind: "company.offboarded", actor: a.by, detail_json: JSON.stringify({ ...detail, kept_until_purge: STATUTORY_TABLES }) }),
  ]);
  const left = await ends.ask();
  return { closed_at: iso, ...detail, ...(left.length ? { connections_left: left } : {}), kept_until_purge: STATUTORY_TABLES, copies_elsewhere: await copiesOf(sql, a.tenantId, "company") };
}

/**
 * Tables beside TenantDb's that hold a company's rows, made by their own module or migration: purged with the company
 * (each may not exist yet). Since 21 Dec 2026 (privacy round): before, the purge left them, so a purged company's
 * Sentinel Guard findings, card actions, autopilot digests, approval-key revocations and key-log heads stayed. Every
 * table with a company's id is in one list here or in KEPT_PAST_PURGE (test/privacy-coverage.test.ts reads the schema).
 */
export const EDGE_TENANT_TABLES = ["company_quotas", "api_key_bindings", "sign_in_places", "session_places", "approval_browsers", "cfo_old_passkeys", "key_uses", "announced_told", "mail_ends", "agent_models_seen", "monthly_digests", "digest_settings", "filed_payouts", "engine_key_prints", "security_findings", "closing_keys", "autopilot_runs", "engine_companies", "company_modes", "intake_counts", "guard_actions", "guard_incidents", "guard_canaries", "guard_proposals", "guard_log", "guard_runs", "guard_baselines", "agent_cards", "card_actions", "card_reads", "approval_key_revocations", "pilot_leak_contacts", "keylog_heads", "keylog_anchors", "approval_log_anchors", "approval_log_leaves", "engine_checkpoint_anchors", "engine_checkpoint_anchor_sigs", "payment_stops", "approvals_ended", "runner_ended", "key_renewals", "incident_entries", "self_pay_runs", "self_pay_kept"] as const;

/** The access tables the purge deletes in its first write, with the company's rows (they always exist: migration 0001). */
export const PURGE_ACCESS_TABLES = ["api_keys", "challenges", "oauth_connections", "oauth_states", "oauth_codes", "books_connections", "oauth_revocations", "oidc_states", "tenant_deks"] as const;

/**
 * Tables that name the company in a column called `tenant`, not `tenant_id` (review, 21 Dec): the deployment's daily
 * Airwallex spend caps (./pilot.ts SPEND_TABLE). Purged with the company like the others (each may not exist yet).
 */
export const PURGE_BY_TENANT_COLUMN = ["awx_act_spend"] as const;

/** Tables with a company's id that the purge leaves, and why: each one goes by its own rule. */
export const KEPT_PAST_PURGE: Readonly<Record<string, string>> = {
  copies_elsewhere: "what was asked of the other services that may hold a copy, and what came of it: the proof of the erasure, with ids and days and no name; deleted a year after the last of a list is done (runCopiesElsewhere)",
  legal_holds: "a hold outlives nothing: while it is set the purge passes the company by; the platform releases it, and the row goes then",
  pilot_kyb: "the business identity check has its own retention, to 31 December of the seventh year after the check (keep_until), deleted by the daily job (pruneKyb)",
  pilot_agreement: "the signed agreement's record has its own retention, to 31 December of the seventh year after it was recorded (keep_until), deleted by the daily job once the company is closed (pruneAgreements)",
  breach_events: "Purser's own register of data leaks (GDPR Art. 33(5)): a case names the company by its id, with numbers and times and no personal data, and is never changed; the notice the company was shown (breach_notices) goes with the company",
  pilot_agreement_texts: "the language and the hashes of the texts of that agreement go with its record (pruneAgreements)",
  pilot_agreement_withdrawals: "that a recorded agreement was withdrawn, and when: it goes with the record it belongs to (pruneAgreements)",
  security_log: "the platform's own security log, kept a year by a database trigger and pruned by the daily job (pruneSecurityLog), never per company",
  pilot_end: "the days an ended pilot was told, closed and deleted, and the receipt its owners check the deletion with: no name, address or figure of the company; it is the proof of the purge",
  try_companies: "a test company's record (the demo, the pilot in 5 minutes): its data wiped by their own sweep at its end, 24 hours for the demo and up to 7 days for a pilot in 5 minutes (sweepTry); the record stays, marked wiped; never a real company",
};

/**
 * The company's own records outside TenantDb that its export carries too (GET /v1/export and the staged export), beside
 * TENANT_TABLES: what Sentinel Guard did and found, the nightly autopilot's digests, the owners' monthly digests, the agents' cards and their
 * approved actions, the revoked approval keys, the files made for its own bank (ids and times), the business identity check and the signed agreement (each with its signatory's name). Each may not
 * exist yet. Not restored (./restore.ts restores TENANT_TABLES): they are the company's copy, Art. 15 and 20.
 */
export const EXPORT_EXTRA_TABLES = ["incident_entries", "autopilot_runs", "monthly_digests", "guard_actions", "guard_incidents", "guard_canaries", "guard_proposals", "guard_log", "guard_runs", "guard_baselines", "agent_cards", "card_actions", "approval_key_revocations", "filed_payouts", "pilot_kyb", "payment_stops", "approvals_ended", "runner_ended", "pilot_agreement", "pilot_agreement_texts", "pilot_agreement_withdrawals", "pilot_leak_contacts", "key_uses", "self_pay_runs", "self_pay_kept"] as const;

/**
 * Of an extra table, only these columns leave in the export (review, 21 Dec): of the business identity check, what the
 * company supplied (its name, registration, country, domain, the signatory's name and e-mail domain), never Purser's
 * own compliance notes (the screening, the review of a potential hit, why a domain did not match, who confirmed it).
 * The owner may decide otherwise after legal advice (docs/pilot/kyb.md). A table not named here leaves whole.
 */
export const EXPORT_EXTRA_COLUMNS: Readonly<Partial<Record<(typeof EXPORT_EXTRA_TABLES)[number], readonly string[]>>> = {
  pilot_kyb: ["tenant_id", "company_name", "registration_number", "country", "signatory_name", "signatory_email_domain", "company_domain"],
  // What the company signed and who signed for it; who at Purser recorded it is Purser's own.
  pilot_agreement: ["tenant_id", "version", "signed_on", "signatory_name", "signatory_role", "recorded_at"],
  pilot_agreement_withdrawals: ["tenant_id", "recorded_at", "version", "withdrawn_at"],
  pilot_leak_contacts: ["tenant_id", "name", "email", "phone", "recorded_at"],
};

/** One extra table's rows for the company's export, or none when the table was never made. */
export async function exportExtraRows(sql: Sql, tenantId: string, table: (typeof EXPORT_EXTRA_TABLES)[number], incidentWords = true): Promise<Record<string, unknown>[]> {
  const cols = EXPORT_EXTRA_COLUMNS[table]?.join(", ") ?? "*";
  let rows: Record<string, unknown>[];
  try {
    // The cards are at one shared account: only those this company issued leave (./cardOwnership.ts).
    rows = table === "agent_cards" || table === "card_actions" ? await exportCardRows(sql, tenantId, table) : await sql.all<Record<string, unknown>>(`SELECT ${cols} FROM ${table} WHERE tenant_id = ? ORDER BY rowid`, [tenantId]);
  } catch (e) {
    if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
    return [];
  }
  // What the company wrote about its own data breaches is sealed at rest and open in its own copy (./incidents.ts).
  return table === "incident_entries" ? openIncidentRows(sql, tenantId, rows, incidentWords) : rows;
}

/** Tables made on first use that also hold a company's rows: purged with it (each may not exist yet). */
export const LAZY_TENANT_TABLES = ["sessions", "recovery_requests", "export_links_used", "storage_use", "card_designs", "target_activations", "engine_checkpoint_resets", "engine_checkpoint_keys", "engine_placements", "idempotency_keys", "evidence_outbox", "evidence_cursors", "device_revocations", "pilot_program", "pilot_releases", "claude_reads", "time_told", "pilot_next", "pilot_answers", "finder_answers", "sandbox_generated", "tenant_pq_policy", "security_checkpoints", "engine_feeds", "engine_feed_alarms", "engine_feed_heads", "books_set_aside", "books_repairs",
  // 21 Dec 2026: the pilot in 5 minutes (./try/pilotFive.ts): its trial row, test copies, events and shared reports.
  "pilot_five", "pilot_five_standins", "pilot_five_events", "pilot_five_reports",
  // 22 Dec 2026: the keys of the company's files (./sealedFiles.ts), which the purge deletes before the files themselves.
  ...FILE_KEY_TABLES,
  // 28 Dec 2026: the reservations of what Claude cost for it (./engine/spend.ts): an amount and a time under its id.
  "try_resv"] as const;

/** Days the body of a proposed change is kept (cloud/src/pendingChanges.ts; it can be confirmed for one day). */
export const CHANGE_BODY_DAYS = 30;

/**
 * The scheduled job: closed companies past their retention day are removed, rows and documents; a tombstone stays. A
 * company under a legal hold is passed by until the hold is released (P15-017).
 * With an engine wired, the company's engine is wiped first (its ledger, documents and passkey). A company whose wipe
 * fails is logged and left, untouched, for the next run; the others are purged all the same. Returns the purged ones.
 */
export async function purgeExpired(sql: Sql, blobs: Blobs, now: Date, engine?: (tenantId: string) => Pick<EngineApi, "wipe">): Promise<string[]> {
  const today = now.toISOString().slice(0, 10);
  const due = await sql.all<{ id: string }>("SELECT id FROM tenants WHERE closed_at IS NOT NULL AND purge_after IS NOT NULL AND purge_after < ? AND name <> '[purged]' AND id NOT IN (SELECT tenant_id FROM legal_holds)", [today]);
  const purged: string[] = [];
  for (const t of due) {
    // Review, 21 Dec: everything is deleted first and the "[purged]" marker is written last, in the same write as the
    // main tables, so a failure half way leaves the company unmarked and the next run takes it again from the start
    // (each deletion may run twice). One company's failure is logged and stops only that company.
    try {
      // A hold set while this run goes on still counts: checked again for each company, just before it is purged. A hold
      // that cannot be read keeps the company (fail closed) and stops only it (re-review).
      if (await legalHold(sql, t.id)) continue;
      if (engine) {
        try { await engine(t.id).wipe(); } catch (e) {
          logEvent("error", "purge_engine_wipe_failed", { tenant: t.id, error: e instanceof Error ? e.message : String(e) }, now);
          continue;
        }
      }
      // Where else a copy may be, for a company that left before that list was made (./copiesElsewhere.ts).
      await listBeforePurge(sql, t.id, now);
      // The keys of its files first (./sealedFiles.ts): from here on no copy of one opens, also where a delete below fails.
      await shredFileKeys(sql, t.id);
      for (const key of await blobs.list(`t/${t.id}/`)) await blobs.delete(key);
      for (const key of await blobs.list(`exports/${t.id}/`)) await blobs.delete(key);
      const lazy = [...LAZY_TENANT_TABLES, ...EDGE_TENANT_TABLES].map((table) => `DELETE FROM ${table} WHERE tenant_id = ?`).concat(PURGE_BY_TENANT_COLUMN.map((table) => `DELETE FROM ${table} WHERE tenant = ?`));
      // What Claude cost for it (cloud/src/engine/spend.ts): its own sum, under its id in the scope (its reservations go with the tables above). The sum of all stays, without it.
      for (const [q, p] of [...lazy.map((l) => [l, t.id] as const), ["DELETE FROM try_spend WHERE scope = ?", `co:${t.id}`] as const]) {
        try { await sql.run(q, [p]); } catch (e) {
          if (!/no such table/i.test(e instanceof Error ? e.message : String(e))) throw e;
        }
      }
      await sql.batch([
        ...TENANT_TABLES.map((table) => ({ sql: `DELETE FROM ${table} WHERE tenant_id = ?`, params: [t.id] })),
        // Its keys, challenges and connections, and its data keys (./tenantDek.ts): with them goes anything still sealed under them.
        ...PURGE_ACCESS_TABLES.map((table) => ({ sql: `DELETE FROM ${table} WHERE tenant_id = ?`, params: [t.id] })),
        // What could only be asked once its data was gone here starts today.
        ...startAfterPurge(t.id, now),
        // Last: the address stays taken (red team round 5), a purged company's inbox address is never given to someone else.
        { sql: "UPDATE tenants SET name = '[purged]' WHERE id = ?", params: [t.id] },
      ]);
    } catch (e) {
      logEvent("error", "purge_company_failed", { tenant: t.id, error: e }, now);
      continue;
    }
    // Re-review, 22 Dec 2026: a call between the first wipe and the mark could open the engine again (a closed company's
    // still opens, ./engine/openable.ts); after the mark nothing opens it, so one more wipe leaves nothing behind. A
    // failure here is logged: the company stays purged (the mark is written), and its engine cannot be opened again.
    if (engine) {
      try { await engine(t.id).wipe(); } catch (e) {
        logEvent("error", "purge_engine_rewipe_failed", { tenant: t.id, error: e instanceof Error ? e.message : String(e) }, now);
      }
    }
    purged.push(t.id);
  }
  // Housekeeping: spent challenges and old rate windows.
  await sql.run("DELETE FROM challenges WHERE expires_at < ?", [new Date(now.getTime() - 86_400_000).toISOString()]);
  // The body of a change a key proposed (it may hold a person's name and address): a change waits a day, its body goes
  // CHANGE_BODY_DAYS after it was proposed; who proposed what route, and who decided, stays. Not under a legal hold.
  await sql.run("UPDATE pending_changes SET body = '' WHERE body <> '' AND proposed_at < ? AND tenant_id NOT IN (SELECT tenant_id FROM legal_holds)", [new Date(now.getTime() - CHANGE_BODY_DAYS * 86_400_000).toISOString()]);
  // A test company's counters for its whole life, and the agreement it may still file, stand under the second it was made
  // (./try/): they stay until the company is wiped, or its limits would start again each night (24 Dec 2026).
  const old = new Date(now.getTime() - 86_400_000).toISOString();
  // The security log's counts of what it left out stay until its own job has told them (./securityLog.ts).
  await sql.run("DELETE FROM rate_hits WHERE window_start < ? AND NOT (bucket >= ? AND bucket < ?) AND window_start NOT IN (SELECT CAST(strftime('%s', created_at) AS INTEGER) FROM try_companies WHERE wiped_at IS NULL AND created_at < ?)", [Math.floor(now.getTime() / 1000) - 86_400, ...DROPPED_COUNTERS, old]);
  return purged;
}
