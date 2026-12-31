// Every statement that is ever sent to the copy of the audit logs (./auditCopy.ts), as it is sent: none is put together from
// parts, and what differs from call to call goes beside it as a value. Written for PostgreSQL 16.
//
// The database holds, of each row of a company's audit log, its position, its hash and the hash before it. No payload, no
// subject, no actor, no time of the row's own: nothing that an erasure has to reach.
//
//   chain      the rows. A row is only taken as the next one of its company, linked to the one before it
//   accepted   where a person let a company go on from another ledger than the one copied (after a restore they looked at).
//              The rows before it stay; the new ones count under the next number ("restart")
//
// Two things keep both tables as they are, and either is enough for the server: its role has no right to change or empty
// them, and the tables refuse it themselves, whoever asks. What is left is the role that owns them, which could take the
// refusal away. It belongs to one job that is started by hand, never to the server.

export const DATABASE = "purser_audit";
/** The server's own role in it, tied to its managed identity by the setup (./auditCopySetup.ts). */
export const SERVER_ROLE = "purser_server";

/** Whose, and the newest row kept of it, or where a person let it go on; row 0 and the hash of nothing where there is neither. Always one row. */
export const NEWEST = `SELECT q.company, coalesce(a.restart, 0)::text, coalesce(c.seq, a.seq, 0)::text, coalesce(c.row_hash, a.row_hash, repeat('0', 64))
FROM (SELECT $1::text AS company) AS q
LEFT JOIN LATERAL (SELECT x.restart, x.seq, x.row_hash FROM purser_audit.accepted AS x WHERE x.company = q.company ORDER BY x.restart DESC LIMIT 1) AS a ON true
LEFT JOIN LATERAL (SELECT y.seq, y.row_hash FROM purser_audit.chain AS y WHERE y.company = q.company AND y.restart = coalesce(a.restart, 0) ORDER BY y.seq DESC LIMIT 1) AS c ON true`;

/** One row more. */
export const ADD = "INSERT INTO purser_audit.chain (company, restart, seq, prev_hash, row_hash) VALUES ($1::text, $2::integer, $3::bigint, $4::text, $5::text)";

/** What the tables' own refusals are told by: not the next row, and a table that only grows. */
export const NOT_NEXT = "PU001", ONLY_GROWS = "PU002";

/** So many refusals of the tables' own must be in force (SETUP below makes them). */
export const GUARDS = 6;

/**
 * Whether whoever is signed in could change what is kept, and how many of the tables' refusals are in force: asked by the
 * server of its own role, so a copy that could be rewritten with the server's sign-in is not taken for one that only grows.
 */
export const RIGHTS = `SELECT bool_or(has_any_column_privilege(t.oid, 'UPDATE') OR has_table_privilege(t.oid, 'DELETE') OR has_table_privilege(t.oid, 'TRUNCATE') OR has_table_privilege(t.oid, 'TRIGGER')
    OR (t.relname = 'accepted' AND has_any_column_privilege(t.oid, 'INSERT')) OR pg_has_role(t.relowner, 'MEMBER')
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles AS r WHERE r.rolname = 'azure_pg_admin' AND pg_has_role(r.oid, 'MEMBER')))::text,
  sum((SELECT count(*) FROM pg_catalog.pg_trigger AS g WHERE g.tgrelid = t.oid AND g.tgenabled = 'A'
    AND g.tgname IN ('chain_follows', 'chain_only_grows', 'chain_is_not_emptied', 'accepted_follows', 'accepted_only_grows', 'accepted_is_not_emptied')))::text
FROM pg_catalog.pg_class AS t WHERE t.relnamespace = 'purser_audit'::regnamespace AND t.relname IN ('chain', 'accepted')`;

// ---- The setup, by the role that owns the tables. Each can be sent again, and then changes nothing.

/** In the database "postgres", which every server has. */
export const ROLE_THERE = "SELECT count(*)::text FROM pg_catalog.pg_roles WHERE rolname = 'purser_server'";
/** learn.microsoft.com/azure/postgresql/security/security-manage-entra-users (read 29 Dec 2026): name, object id, kind, admin, MFA. */
export const MAKE_ROLE = "SELECT pg_catalog.pgaadauth_create_principal_with_oid('purser_server'::text, $1::text, 'service'::text, false, false)";
/** Whose the role is, and whether it is an administrator (1). */
export const ROLE_IS = "SELECT lower(p.objectid)::text, p.isadmin::text FROM pg_catalog.pgaadauth_list_principals(false) AS p WHERE p.rolename = 'purser_server'";
export const DATABASE_THERE = "SELECT count(*)::text FROM pg_catalog.pg_database WHERE datname = 'purser_audit'";
export const MAKE_DATABASE = "CREATE DATABASE purser_audit";
export const WHO_CONNECTS = ["REVOKE ALL ON DATABASE purser_audit FROM PUBLIC", "GRANT CONNECT ON DATABASE purser_audit TO purser_server"] as const;

/** In the database of the copy, all of it or nothing. */
export const SETUP = [
  "CREATE SCHEMA IF NOT EXISTS purser_audit",
  "REVOKE ALL ON SCHEMA purser_audit FROM PUBLIC",
  `CREATE TABLE IF NOT EXISTS purser_audit.accepted (
    company text NOT NULL CHECK (company ~ '^t_[A-Za-z0-9_-]{6,64}$'),
    restart integer NOT NULL CHECK (restart > 0),
    seq bigint NOT NULL CHECK (seq >= 0),
    row_hash text NOT NULL CHECK (row_hash ~ '^[0-9a-f]{64}$'),
    at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (company, restart),
    CHECK ((seq = 0) = (row_hash = repeat('0', 64)))
  )`,
  `CREATE TABLE IF NOT EXISTS purser_audit.chain (
    company text NOT NULL CHECK (company ~ '^t_[A-Za-z0-9_-]{6,64}$'),
    restart integer NOT NULL CHECK (restart >= 0),
    seq bigint NOT NULL CHECK (seq > 0),
    prev_hash text NOT NULL CHECK (prev_hash ~ '^[0-9a-f]{64}$'),
    row_hash text NOT NULL CHECK (row_hash ~ '^[0-9a-f]{64}$'),
    copied_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (company, restart, seq)
  )`,
  `CREATE OR REPLACE FUNCTION purser_audit.next_row() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $body$
  DECLARE
    now_restart integer; now_seq bigint; now_hash text; kept_seq bigint; kept_hash text;
  BEGIN
    SELECT x.restart, x.seq, x.row_hash INTO now_restart, now_seq, now_hash FROM purser_audit.accepted AS x WHERE x.company = NEW.company ORDER BY x.restart DESC LIMIT 1;
    IF NOT FOUND THEN now_restart := 0; now_seq := 0; now_hash := repeat('0', 64); END IF;
    SELECT y.seq, y.row_hash INTO kept_seq, kept_hash FROM purser_audit.chain AS y WHERE y.company = NEW.company AND y.restart = now_restart ORDER BY y.seq DESC LIMIT 1;
    IF FOUND THEN now_seq := kept_seq; now_hash := kept_hash; END IF;
    IF NEW.restart <> now_restart OR NEW.seq <> now_seq + 1 OR NEW.prev_hash <> now_hash THEN
      RAISE EXCEPTION 'not the next row of this company' USING ERRCODE = 'PU001';
    END IF;
    NEW.copied_at := clock_timestamp();
    RETURN NEW;
  END $body$`,
  `CREATE OR REPLACE FUNCTION purser_audit.next_restart() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $body$
  BEGIN
    IF NEW.restart <> (SELECT coalesce(max(x.restart), 0) + 1 FROM purser_audit.accepted AS x WHERE x.company = NEW.company) THEN
      RAISE EXCEPTION 'not the next restart of this company' USING ERRCODE = 'PU001';
    END IF;
    NEW.at := clock_timestamp();
    RETURN NEW;
  END $body$`,
  `CREATE OR REPLACE FUNCTION purser_audit.only_grows() RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $body$
  BEGIN
    RAISE EXCEPTION 'this table only grows' USING ERRCODE = 'PU002';
  END $body$`,
  "CREATE OR REPLACE TRIGGER chain_follows BEFORE INSERT ON purser_audit.chain FOR EACH ROW EXECUTE FUNCTION purser_audit.next_row()",
  "CREATE OR REPLACE TRIGGER chain_only_grows BEFORE UPDATE OR DELETE ON purser_audit.chain FOR EACH ROW EXECUTE FUNCTION purser_audit.only_grows()",
  "CREATE OR REPLACE TRIGGER chain_is_not_emptied BEFORE TRUNCATE ON purser_audit.chain FOR EACH STATEMENT EXECUTE FUNCTION purser_audit.only_grows()",
  "CREATE OR REPLACE TRIGGER accepted_follows BEFORE INSERT ON purser_audit.accepted FOR EACH ROW EXECUTE FUNCTION purser_audit.next_restart()",
  "CREATE OR REPLACE TRIGGER accepted_only_grows BEFORE UPDATE OR DELETE ON purser_audit.accepted FOR EACH ROW EXECUTE FUNCTION purser_audit.only_grows()",
  "CREATE OR REPLACE TRIGGER accepted_is_not_emptied BEFORE TRUNCATE ON purser_audit.accepted FOR EACH STATEMENT EXECUTE FUNCTION purser_audit.only_grows()",
  // Always: also in a session that says it only replays another server's changes.
  "ALTER TABLE purser_audit.chain ENABLE ALWAYS TRIGGER chain_follows",
  "ALTER TABLE purser_audit.chain ENABLE ALWAYS TRIGGER chain_only_grows",
  "ALTER TABLE purser_audit.chain ENABLE ALWAYS TRIGGER chain_is_not_emptied",
  "ALTER TABLE purser_audit.accepted ENABLE ALWAYS TRIGGER accepted_follows",
  "ALTER TABLE purser_audit.accepted ENABLE ALWAYS TRIGGER accepted_only_grows",
  "ALTER TABLE purser_audit.accepted ENABLE ALWAYS TRIGGER accepted_is_not_emptied",
  // Whatever it was given before goes first: a table's REVOKE takes the rights on its columns with it.
  "REVOKE ALL ON purser_audit.chain, purser_audit.accepted FROM PUBLIC, purser_server",
  "REVOKE ALL ON SCHEMA purser_audit FROM purser_server",
  "GRANT USAGE ON SCHEMA purser_audit TO purser_server",
  "GRANT SELECT ON purser_audit.chain, purser_audit.accepted TO purser_server",
  // Not copied_at: when it was copied is the database's own word.
  "GRANT INSERT (company, restart, seq, prev_hash, row_hash) ON purser_audit.chain TO purser_server",
] as const;

/** Whether a person accepted this very row of a company before, the last time or any time. */
export const ACCEPTED_ONCE = "SELECT count(*)::text FROM purser_audit.accepted AS x WHERE x.company = $1::text AND x.seq = $2::bigint AND x.row_hash = $3::text";

/** A person lets a company go on from the row they name, under the next number. By the role that owns the tables, and no other. */
export const ACCEPT = `INSERT INTO purser_audit.accepted (company, restart, seq, row_hash)
SELECT $1::text, coalesce(max(x.restart), 0) + 1, $2::bigint, $3::text FROM purser_audit.accepted AS x WHERE x.company = $1::text`;
