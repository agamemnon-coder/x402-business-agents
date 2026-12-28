// A database put back in time brings back who could get in then (P07-023, 25 Dec 2026): a passkey that was removed, a
// person who left, a revoked key, an auditor's link that was closed. The rule here: a restore may take access away, it
// never gives any back. Who and what can get in is read right before the restore (ids and roles only, never a secret),
// and after it everything that gets in and was not on that list is ended again.
//
// The company's CFO is the hard case. A CFO whose passkey was removed and whose new one is younger than the restore
// point comes back with the old one. Removing it would leave no CFO on record, and from then on an owner approves alone
// (./auth.ts companyHasCfo). So a CFO's old passkey is not deleted: its public key is taken out and its id changed, so
// it can sign nothing, and the company still has a CFO on record. The CFO gets a new passkey as after losing one. A
// person who is a CFO in the older copy and no longer is one stands deactivated until an owner decides, for the same
// reason. Every session ends: each person signs in again.
//
// And what leaves the company by itself (an alert to somebody's e-mail, a chat, a webhook) follows the same rule.
//
// Used by npm run cloud:time-travel (the whole database) and by a company's import (./restore.ts).

/** What gets somebody in, each as one read of the live rows: the company, the id, and for a person the role. */
export const ACCESS_READS = {
  person: { table: "users", sql: "SELECT u.tenant_id AS t, u.id AS ref, u.role AS v FROM users u WHERE u.erased_at IS NULL AND NOT EXISTS (SELECT 1 FROM people_access a WHERE a.tenant_id = u.tenant_id AND a.user_id = u.id AND a.deactivated_at IS NOT NULL) AND EXISTS (SELECT 1 FROM tenants x WHERE x.id = u.tenant_id AND x.closed_at IS NULL)" },
  // Every CFO on record, one an owner deactivated too: while there is one no owner approves (./auth.ts companyHasCfo).
  cfo: { table: "users", sql: "SELECT DISTINCT u.tenant_id AS t, u.id AS ref, 'cfo' AS v FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.role = 'cfo' AND u.erased_at IS NULL" },
  // A CFO whose passkey an owner took away before: on record as that also where they have none left (./cfoStop.ts).
  cfo_before: { table: "cfo_old_passkeys", sql: "SELECT DISTINCT u.tenant_id AS t, u.id AS ref, 'cfo' AS v FROM users u JOIN cfo_old_passkeys k ON k.tenant_id = u.tenant_id AND k.user_id = u.id WHERE u.role = 'cfo' AND u.erased_at IS NULL" },
  session_gen: { table: "users", sql: "SELECT tenant_id AS t, id AS ref, CAST(session_gen AS TEXT) AS v FROM users" },
  passkey: { table: "credentials", sql: "SELECT tenant_id AS t, credential_id AS ref, user_id AS v FROM credentials" },
  api_key: { table: "api_keys", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM api_keys WHERE revoked_at IS NULL" },
  invite: { table: "enrolments", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM enrolments WHERE used_at IS NULL AND cancelled_at IS NULL" },
  sign_in_link: { table: "identity_links", sql: "SELECT tenant_id AS t, provider || ' ' || issuer || ' ' || subject AS ref, user_id AS v FROM identity_links" },
  passport: { table: "agent_passports", sql: "SELECT tenant_id AS t, passport_id AS ref, '' AS v FROM agent_passports WHERE revoked_at IS NULL" },
  sub_agent: { table: "agent_delegations", sql: "SELECT tenant_id AS t, sha256 AS ref, '' AS v FROM agent_delegations WHERE revoked_at IS NULL" },
  deputy: { table: "headless_delegations", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM headless_delegations WHERE revoked_at IS NULL" },
  auditor_link: { table: "headless_auditor_links", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM headless_auditor_links WHERE revoked_at IS NULL" },
  channel_link: { table: "headless_channel_links", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM headless_channel_links WHERE removed_at IS NULL" },
  mail_sender: { table: "headless_email_senders", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM headless_email_senders WHERE removed_at IS NULL" },
  push: { table: "headless_push_subs", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM headless_push_subs WHERE removed_at IS NULL" },
  alert_target: { table: "alert_targets", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM alert_targets" },
  chat_hook: { table: "chat_hooks", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM chat_hooks" },
  webhook: { table: "webhooks", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM webhooks" },
  evidence_sink: { table: "evidence_sinks", sql: "SELECT tenant_id AS t, id AS ref, '' AS v FROM evidence_sinks" },
  connection: { table: "oauth_connections", sql: "SELECT tenant_id AS t, provider AS ref, '' AS v FROM oauth_connections WHERE status = 'connected'" },
  books: { table: "books_connections", sql: "SELECT tenant_id AS t, provider AS ref, '' AS v FROM books_connections WHERE status = 'connected'" },
  // Purser's own operators: no company.
  operator_passkey: { table: "platform_admin_passkeys", sql: "SELECT '' AS t, credential_id AS ref, admin_id AS v FROM platform_admin_passkeys" },
} as const;
export type AccessKind = keyof typeof ACCESS_READS;
export interface AccessRow { kind: AccessKind; t: string; ref: string; v: string }
export const ACCESS_KINDS = Object.keys(ACCESS_READS) as AccessKind[];

const lit = (s: string): string => {
  // Ids and roles only; a control character is none of them and could end a line of the file these statements go in.
  if (s.length > 2000 || [...s].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127)) throw new Error("an id in the access list is not one: nothing is written from it");
  return `'${s.replaceAll("'", "''")}'`;
};

const NOW = "restore_access_now";
/** A passkey that signs nothing any more, kept so its CFO stays on record. */
const ENDED_PASSKEY = "ENDED_";

/**
 * The statements that end what gets in and is not in `now`, to run on the restored database in this order. `tables`: the
 * tables it has (an older database has fewer). `only`: one company; without it, every company.
 */
export function endAgainSql(now: readonly AccessRow[], o: { at: string; tables: ReadonlySet<string>; only?: string }): string[] {
  const at = lit(o.at), has = (k: AccessKind) => o.tables.has(ACCESS_READS[k].table);
  const mine = (alias: string) => (o.only === undefined ? "" : ` AND ${alias}.tenant_id = ${lit(o.only)}`);
  const listed = (kind: AccessKind, tenant: string, ref: string) => `EXISTS (SELECT 1 FROM ${NOW} n WHERE n.kind = '${kind}' AND n.t = ${tenant} AND n.ref = ${ref})`;
  const out = [`DROP TABLE IF EXISTS ${NOW}`, `CREATE TABLE ${NOW} (kind TEXT NOT NULL, t TEXT NOT NULL, ref TEXT NOT NULL, v TEXT NOT NULL, PRIMARY KEY (kind, t, ref))`];
  for (let i = 0; i < now.length; i += 50) out.push(`INSERT INTO ${NOW} (kind, t, ref, v) VALUES ${now.slice(i, i + 50).map((r) => `(${[r.kind, r.t, r.ref, r.v].map(lit).join(", ")})`).join(", ")}`);
  const role = `(SELECT n.v FROM ${NOW} n WHERE n.kind = 'person' AND n.t = users.tenant_id AND n.ref = users.id)`;
  if (o.tables.has("people_access")) {
    // Gone since, or a CFO then and not one now: they stand deactivated. A CFO on record still counts, so no owner approves alone.
    out.push(`INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) SELECT users.tenant_id, users.id, ${at}, 'restore', NULL, ${at} FROM users
      WHERE users.erased_at IS NULL${mine("users")} AND (${role} IS NULL OR (users.role = 'cfo' AND ${role} <> 'cfo'))
      ON CONFLICT (tenant_id, user_id) DO UPDATE SET deactivated_at = COALESCE(people_access.deactivated_at, excluded.deactivated_at), deactivated_by = COALESCE(people_access.deactivated_by, excluded.deactivated_by), updated_at = excluded.updated_at`.replace(/\s*\n\s*/g, " "));
  }
  out.push(`UPDATE users SET role = ${role} WHERE users.erased_at IS NULL${mine("users")} AND users.role <> 'cfo' AND ${role} IS NOT NULL AND ${role} <> users.role`);
  out.push(`UPDATE users SET session_gen = MAX(session_gen, COALESCE((SELECT CAST(n.v AS INTEGER) FROM ${NOW} n WHERE n.kind = 'session_gen' AND n.t = users.tenant_id AND n.ref = users.id), 0)) + 1${mine("users") ? ` WHERE 1 = 1${mine("users")}` : ""}`);
  if (o.tables.has("sessions")) out.push(`UPDATE sessions SET ended_at = ${at} WHERE ended_at IS NULL${mine("sessions")}`);
  const goneKey = `substr(credentials.credential_id, 1, ${ENDED_PASSKEY.length}) <> '${ENDED_PASSKEY}'${mine("credentials")} AND NOT ${listed("passkey", "credentials.tenant_id", "credentials.credential_id")}`;
  // Whoever is a CFO now, one an owner deactivated too, and had an owner remove that passkey since keeps their no with it, as before the restore (./cfoStop.ts).
  if (o.tables.has("cfo_old_passkeys")) out.push(`INSERT OR IGNORE INTO cfo_old_passkeys (tenant_id, credential_id, user_id, x, y, created_at, removed_at) SELECT tenant_id, credential_id, user_id, x, y, created_at, ${at} FROM credentials WHERE ${goneKey} AND EXISTS (SELECT 1 FROM ${NOW} n WHERE n.kind IN ('person', 'cfo', 'cfo_before') AND n.t = credentials.tenant_id AND n.ref = credentials.user_id AND n.v = 'cfo')`);
  out.push(`UPDATE credentials SET credential_id = '${ENDED_PASSKEY}' || credential_id, x = '', y = '' WHERE ${goneKey} AND EXISTS (SELECT 1 FROM users u WHERE u.tenant_id = credentials.tenant_id AND u.id = credentials.user_id AND u.role = 'cfo' AND u.erased_at IS NULL)`);
  out.push(`DELETE FROM credentials WHERE ${goneKey}`);
  // A CFO's removal that waited then: the CFO may have stopped it since, so it is closed, and an owner asks again (./cfoGone.ts).
  if (o.tables.has("security_events")) out.push(`INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT tenant_id, id || '_end', ${at}, 'cfo.leaves_stopped', 'purser', '{"why":"restore"}' FROM security_events WHERE kind = 'cfo.leaves'${mine("security_events")}`);
  const end = (kind: AccessKind, ref: string, live: string, set: string) => { if (has(kind)) { const t = ACCESS_READS[kind].table; out.push(`UPDATE ${t} SET ${set} WHERE ${live}${mine(t)} AND NOT ${listed(kind, `${t}.tenant_id`, `${t}.${ref}`)}`); } };
  end("api_key", "id", "revoked_at IS NULL", `revoked_at = ${at}`);
  end("invite", "id", "used_at IS NULL AND cancelled_at IS NULL", `cancelled_at = ${at}`);
  if (has("sign_in_link")) out.push(`DELETE FROM identity_links WHERE 1 = 1${mine("identity_links")} AND NOT ${listed("sign_in_link", "identity_links.tenant_id", "(identity_links.provider || ' ' || identity_links.issuer || ' ' || identity_links.subject)")}`);
  end("passport", "passport_id", "revoked_at IS NULL", `revoked_at = ${at}, revoked_by = 'restore'`);
  end("sub_agent", "sha256", "revoked_at IS NULL", `revoked_at = ${at}, revoked_by = 'restore'`);
  end("deputy", "id", "revoked_at IS NULL", `revoked_at = ${at}, revoked_by = 'restore'`);
  end("auditor_link", "id", "revoked_at IS NULL", `revoked_at = ${at}`);
  end("channel_link", "id", "removed_at IS NULL", `removed_at = ${at}`);
  end("mail_sender", "id", "removed_at IS NULL", `removed_at = ${at}`);
  end("push", "id", "removed_at IS NULL", `removed_at = ${at}`);
  end("connection", "provider", "status = 'connected'", "status = 'disconnected'");
  end("books", "provider", "status = 'connected'", "status = 'disconnected'");
  for (const kind of ["alert_target", "chat_hook", "webhook", "evidence_sink"] as const) if (has(kind)) { const t = ACCESS_READS[kind].table; out.push(`DELETE FROM ${t} WHERE 1 = 1${mine(t)} AND NOT ${listed(kind, `${t}.tenant_id`, `${t}.id`)}`); }
  if (has("operator_passkey") && o.only === undefined) out.push(`DELETE FROM platform_admin_passkeys WHERE NOT ${listed("operator_passkey", "''", "platform_admin_passkeys.credential_id")}`);
  // A company that has a CFO now and none in the older copy: its owners approve 72 hours later, as after a CFO's erasure.
  if (o.tables.has("security_events")) out.push(`INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) SELECT DISTINCT n.t, 'se_cfo_gone_restore_' || ${at}, ${at}, 'cfo.none_left', 'purser', '{"why":"restore"}' FROM ${NOW} n
    WHERE n.kind IN ('person', 'cfo') AND n.v = 'cfo'${o.only === undefined ? "" : ` AND n.t = ${lit(o.only)}`} AND EXISTS (SELECT 1 FROM tenants x WHERE x.id = n.t) AND NOT EXISTS (SELECT 1 FROM users u JOIN credentials c ON c.tenant_id = u.tenant_id AND c.user_id = u.id WHERE u.tenant_id = n.t AND u.role = 'cfo' AND u.erased_at IS NULL)`.replace(/\s*\n\s*/g, " "));
  out.push(`DROP TABLE ${NOW}`);
  return out;
}
