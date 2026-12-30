// Sets the copy of the audit logs up (./auditCopy.ts), and lets a company go on after a restore. A program for a job of an identity
// of its own inside Azure (infra/azure/services/auditCopy-job.bicep), started by hand or by a deployment: what that identity may do,
// the server's never may. No token and no row is ever in its output.
//
//   node audit-copy.mjs set-up                         with files: nothing to make, since the template made the two containers. It
//                                                      sees that both have their rule, that this identity can change nothing in
//                                                      them, and that a file under the rule can be made and added to. Rights that
//                                                      were just given are waited for.
//                                                      With a database: the server's role, the database, the tables, their
//                                                      refusals and the server's rights. Again: the same, and nothing that is kept
//                                                      changes
//   node audit-copy.mjs look <company>                 the newest row the copy has of it
//   node audit-copy.mjs accept <company> <row> <hash>  after a restore, and after a person compared that ledger with the bank:
//                                                      the company goes on from this row of its ledger. Row and hash are in the
//                                                      server's log (audit_copy_refused: ledger_row, ledger_hash). A ledger
//                                                      that has another row there stays refused, and the first that goes on
//                                                      from this one is the company's from then on. Nothing that was kept goes away
//
//   AZURE_AUDIT_COPY_BLOBS            the container of the files, as the server has it; or, with a database:
//   AZURE_AUDIT_COPY_HOST             the server's name, as the host has it
//   AZURE_AUDIT_COPY_OWNER            the name of the job's identity, which is its role in the database
//   AZURE_AUDIT_COPY_SERVER           the object id of the server's identity, for set-up
//   and with both
//   AZURE_AUDIT_COPY_OWNER_IDENTITY   the client id of the job's identity
import { setTimeout as pause } from "node:timers/promises";
import { GENESIS } from "../../../src/audit/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { BLOBS_RESOURCE, blobsCopy, COPY_BLOBS, type BlobsOptions } from "./auditCopyBlobs.js";
import { newestOf, PG_HOST, PG_RESOURCE } from "./auditCopyDatabase.js";
import { pgSession, type PgOptions, type PgSession } from "./auditCopyPg.js";
import { LAST_ACCEPTED, ACCEPT, DATABASE, DATABASE_THERE, MAKE_DATABASE, MAKE_ROLE, ROLE_IS, ROLE_THERE, SETUP, WHO_CONNECTS } from "./auditCopySql.js";

type Env = Record<string, string | undefined>;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const NEEDED = {
  AZURE_AUDIT_COPY_HOST: ["the server's name: <name>.postgres.database.azure.com", PG_HOST],
  AZURE_AUDIT_COPY_OWNER: ["the name of the job's managed identity", /^[A-Za-z0-9][A-Za-z0-9_-]{2,62}$/],
  AZURE_AUDIT_COPY_OWNER_IDENTITY: ["the client id of the job's managed identity", ID],
  AZURE_AUDIT_COPY_SERVER: ["the object id of the server's managed identity", ID],
} as const satisfies Record<string, readonly [string, RegExp]>;
const NEEDED_WITH_FILES = {
  AZURE_AUDIT_COPY_BLOBS: ["the container of the copy's files: https://<account>.blob.core.windows.net/audit-copy", COPY_BLOBS],
  AZURE_AUDIT_COPY_OWNER_IDENTITY: NEEDED.AZURE_AUDIT_COPY_OWNER_IDENTITY,
} as const satisfies Record<string, readonly [string, RegExp]>;

/** A right that was just given can take ten minutes to work (learn.microsoft.com/azure/role-based-access-control/troubleshooting, read 30 Dec 2026). The job itself has ten and a little (auditCopy-job.bicep). */
const SETTLES_MS = 11 * 60_000;

export interface SetupParts extends Pick<PgOptions, "ca" | "address" | "port" | "timeoutMs">, Pick<BlobsOptions, "fetch" | "full"> {
  token?: TokenSource;
  /** For the tests: how long set-up goes on trying, and how long between. */
  settlesMs?: number;
  againMs?: number;
}

const USAGE = "node audit-copy.mjs set-up | look <company> | accept <company> <row> <hash> [again]";
/** The same row accepted twice would let these records go on from there a second time, whatever was paid since: only said as such. */
const ACCEPTED_BEFORE = "this row was accepted before, and the company went on from it: nothing was changed. Were its records put back to that very row once more, and has a person compared them with the bank once more? Then put the word again behind it";
const COMPANY = /^t_[A-Za-z0-9_-]{6,64}$/;

/** Does one of the three, and answers with what there is to say of it. Throws, in words, when it was not done. */
export async function auditCopyJob(args: readonly string[], env: Env, parts: SetupParts = {}): Promise<Record<string, string | number>> {
  const [what, company = "", row = "", hash = "", word] = args, at = (name: string): string => env[name]?.trim() ?? "";
  if (what === "accept" && word !== undefined && word !== "again") throw new Error(USAGE);
  if (what !== undefined && args.length - (what === "accept" && word ? 1 : 0) !== ({ "set-up": 1, look: 2, accept: 4 } as Record<string, number>)[what]) throw new Error(USAGE);
  if (what !== "set-up" && what !== "look" && what !== "accept") throw new Error(USAGE);
  if (what !== "set-up" && !COMPANY.test(company)) throw new Error("that is not a company's id");
  if (what === "accept" && (!/^\d{1,15}$/.test(row) || !/^[0-9a-f]{64}$/.test(hash) || (Number(row) === 0) !== (hash === GENESIS))) throw new Error("a row is its number and its hash of 64 characters, both as the server's log has them");
  const files = at("AZURE_AUDIT_COPY_BLOBS") !== "";
  const problems = Object.entries(files ? NEEDED_WITH_FILES : NEEDED).filter(([name, [, right]]) => !right.test(at(name))).map(([name, [words]]) => `${name} is not ${words}`);
  if (files && at("AZURE_AUDIT_COPY_HOST")) problems.push("AZURE_AUDIT_COPY_BLOBS and AZURE_AUDIT_COPY_HOST are both set: the copy is kept in one place");
  if (problems.length) throw new SettingsRefusedHere(problems);

  const token = parts.token ?? managedIdentity({ resource: files ? BLOBS_RESOURCE : PG_RESOURCE, clientId: at("AZURE_AUDIT_COPY_OWNER_IDENTITY"), env });
  if (files) return withFiles({ what, company, row: Number(row), hash, again: word === "again" }, { timeoutMs: parts.timeoutMs ?? 30_000, blobs: at("AZURE_AUDIT_COPY_BLOBS"), token, ...(parts.fetch ? { fetch: parts.fetch } : {}), ...(parts.full === undefined ? {} : { full: parts.full }) }, parts);
  const { ca, address, port, timeoutMs = 30_000 } = parts;
  const inDatabase = async <T>(database: string, act: (s: PgSession) => Promise<T>): Promise<T> => {
    const s = await pgSession({ timeoutMs, ca, address, port, host: at("AZURE_AUDIT_COPY_HOST"), user: at("AZURE_AUDIT_COPY_OWNER"), database, token });
    try { return await act(s); } finally { s.close(); }
  };
  const one = async (s: PgSession, sql: string, values: string[] = []): Promise<(string | null)[]> => {
    const rows = (await s.run([{ sql, values }]))[0]?.rows ?? [];
    if (rows.length !== 1) throw new Error("the database's answer could not be read");
    return rows[0]!;
  };

  if (what === "set-up") {
    const server = at("AZURE_AUDIT_COPY_SERVER").toLowerCase();
    const made = await inDatabase("postgres", async (s) => {
      const role = (await one(s, ROLE_THERE))[0] === "0", database = (await one(s, DATABASE_THERE))[0] === "0";
      if (role) await one(s, MAKE_ROLE, [server]);
      const [whose, admin] = await one(s, ROLE_IS);
      // An identity that was made anew has another object id: its role is not quietly given to it.
      if (whose !== server) throw new Error("the server's role is there and belongs to another identity: a person removes it first");
      if (admin !== "0") throw new Error("the server's role is an administrator, who could rewrite the copy: a person removes it first");
      if (database) await s.run([{ sql: MAKE_DATABASE }]);
      await s.run(WHO_CONNECTS.map((sql) => ({ sql })));
      return { role: role ? "made" : "there", database: database ? "made" : "there" };
    });
    await inDatabase(DATABASE, (s) => s.run(SETUP.map((sql) => ({ sql }))));
    return { what, ...made };
  }

  return inDatabase(DATABASE, async (s) => {
    // Given twice, for one because its answer was lost, it changes nothing: where the company has not gone on, what follows is the answer.
    const [last] = what === "accept" && word !== "again" ? (await s.run([{ sql: LAST_ACCEPTED, values: [company] }]))[0]!.rows : [];
    const before = last?.[0] === String(Number(row)) && last[1] === hash;
    if (what === "accept" && !before) {
      const [done] = await s.run([{ sql: ACCEPT, values: [company, row, hash] }]);
      if (done?.did !== "INSERT 0 1") throw new Error("the database did not say that it was accepted");
    }
    const newest = await newestOf(s, company);
    if (before && (newest.seq !== Number(row) || newest.hash !== hash)) throw new Error(ACCEPTED_BEFORE);
    return { what, company, restart: newest.restart, row: newest.seq, hash: newest.hash };
  });
}

/** The same three with files. */
async function withFiles(a: { what: "set-up" | "look" | "accept"; company: string; row: number; hash: string; again: boolean }, o: BlobsOptions, { settlesMs = SETTLES_MS, againMs = 15_000 }: SetupParts): Promise<Record<string, string | number>> {
  const copy = blobsCopy(o), { what, company } = a;
  if (what === "set-up") {
    for (const until = performance.now() + settlesMs; ;) {
      try {
        // In this order: nothing is written before it is seen that nothing can be changed.
        await copy.kept("accepted");
        await copy.tryAdding();
        return { what, files: "there", rule: "there" };
      } catch (e) {
        if (performance.now() + againMs >= until) throw e;
        await pause(againMs);
      }
    }
  }
  const fresh = what === "accept" && (await copy.accept(company, a.row, a.hash, a.again));
  const newest = await copy.store().newest(company);
  if (what === "accept" && (newest.seq !== a.row || newest.hash !== a.hash)) throw new Error(fresh ? "the copy has another newest row than the accepted one" : ACCEPTED_BEFORE);
  return { what, company, restart: newest.restart, row: newest.seq, hash: newest.hash };
}

if (process.argv[1]?.endsWith("audit-copy.mjs")) {
  try {
    console.log(JSON.stringify({ event: "audit_copy", ...(await auditCopyJob(process.argv.slice(2), process.env)) }));
  } catch (e) {
    console.log(JSON.stringify({ event: "audit_copy_not_done", why: e instanceof Error ? e.message : "unknown" }));
    process.exit(1);
  }
}
