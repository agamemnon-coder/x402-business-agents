// The copy of the audit logs in Azure Database for PostgreSQL: a table where rows are only added (./auditCopySql.ts), asked over
// PostgreSQL's own protocol (./auditCopyPg.ts). One of the two places ./auditCopy.ts can keep it.
import { z } from "zod";
import { GENESIS } from "../../../src/audit/log.js";
import { pgSession, type PgOptions, type PgSession } from "./auditCopyPg.js";
import { ADD, DATABASE, GUARDS, NEWEST, RIGHTS, SERVER_ROLE } from "./auditCopySql.js";
import { NotKept, type CopyStore, type KeptRow } from "./auditCopyStore.js";

/** What a token for Azure's PostgreSQL is asked for (security-entra-configure, read 29 Dec 2026). */
export const PG_RESOURCE = "https://ossrdbms-aad.database.windows.net";
/** One server of Azure's, by its own name. Nothing else is called: not an address, not another port. */
export const PG_HOST = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])\.postgres\.database\.azure\.com$/;

/** An answer of the database, as it must be; anything else is no answer. */
const Newest = z.tuple([z.string(), z.string().regex(/^\d{1,9}$/), z.string().regex(/^\d{1,15}$/), z.string().regex(/^[0-9a-f]{64}$/)])
  .transform(([company, restart, seq, hash]): KeptRow => ({ company, restart: Number(restart), seq: Number(seq), hash }))
  .refine((r) => (r.seq === 0) === (r.hash === GENESIS));

/** The newest row the copy has of a company. */
export async function newestOf(s: PgSession, company: string): Promise<KeptRow> {
  const [done] = await s.run([{ sql: NEWEST, values: [company] }]);
  if (done?.rows.length !== 1) throw new Error("the copy did not say which row is its newest");
  const read = Newest.safeParse(done.rows[0]);
  // Whose row it is comes with it: an answer about another company is no answer.
  if (!read.success || read.data.company !== company) throw new Error("the copy's newest row could not be read");
  return read.data;
}

export type DatabaseOptions = Pick<PgOptions, "ca" | "address" | "port" | "timeoutMs" | "host" | "token">;

/** Whether its role could change what is kept is asked with each new connection. */
export async function openDatabase(o: DatabaseOptions): Promise<CopyStore> {
  const s = await pgSession({ ...o, user: SERVER_ROLE, database: DATABASE });
  try {
    const row = (await s.run([{ sql: RIGHTS }]))[0]?.rows[0];
    if (row?.[0] !== "false" || row[1] !== String(GUARDS)) throw new NotKept(row?.[0] === "true" ? "the server's own role could change it" : "its tables' own refusals are not all in force");
  } catch (e) { s.close(); throw e; }
  return {
    newest: (company) => newestOf(s, company),
    add: async (after, rows) => {
      const done = await s.run(rows.map((r) => ({ sql: ADD, values: [after.company, String(after.restart), String(r.seq), r.prev_hash, r.row_hash] })));
      if (done.length !== rows.length || done.some((d) => d.did !== "INSERT 0 1")) throw new Error("the copy did not say that it took the rows");
      const last = rows[rows.length - 1];
      return last ? { ...after, seq: last.seq, hash: last.row_hash } : after;
    },
    stale: false,
    idle: (is) => { s.idle(is); },
    close: () => { s.close(); },
  };
}
