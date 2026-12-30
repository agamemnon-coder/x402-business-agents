// A second copy of each company's audit log, outside this server: in Azure Database for PostgreSQL, where rows are only added.
// It holds positions and hashes, never what a row says. infra/azure/services/auditCopy.md says what it does and does not protect.
//
// What for: everything the engine compares a restored ledger with (../../src/engine/payoutsKept.ts, stopsKept.ts and the
// others) lies in the cloud's own database, on the same disk as the ledgers. Put that disk back to an earlier day and they all
// agree with each other, and know nothing of what was paid since. This copy does not go back with them.
//
//   an engine opens     the newest row of the copy must be in the ledger, with the same hash; then the rows it lacks are added
//   an action is done   its rows are added before it answers
//   before a payment    (when it is planned, when it begins, and right before the bank is asked) the copy is asked again, and
//                       every row of the ledger so far is added. Only then does the payment go on. So whatever the bank was
//                       asked, the copy knew the ledger up to that moment
//
// The answers, each in words that are recorded with the payment:
//   the copy is ahead of the ledger      refused: the ledger is an older one
//   another hash at the same position    refused: the ledger is another one, or was rewritten
//   the ledger's new rows do not verify  refused, and they are not copied
//   it could be rewritten from here      refused: a copy that this server could change proves nothing
//   it does not answer, or not clearly   refused, for as long as that lasts. Paying on without it would leave payments that no
//                                        copy knows of, and an older ledger put back afterwards would look like the newest.
//                                        Everything else goes on: reading, signing, rejecting, stopping. When a payment begins
//                                        that leaves it approved; right before the bank it ends the payment and its signature,
//                                        so there the copy is asked up to three times first, all of it within RAIL_MS
//   the copy is behind                   filled up. That is a copy made later than the ledger, or one put back itself
//
// A company goes on after a restore only when a person has compared it with the bank and accepted that very ledger
// (./auditCopySetup.ts accept): nothing here can.
import { z } from "zod";
import { GENESIS, verifyAuditRowsFrom, type AuditRowStored } from "../../../src/audit/log.js";
import { ledgerTag } from "../../../src/audit/ledgerTenant.js";
import type { DB } from "../../../src/db/open.js";
import type { CreateKind } from "../../../src/policy/emergencyStop.js";
import type { AuditCopy, CopiedLedger } from "../../src/engine/auditCopied.js";
import { askedAgain } from "../../src/engine/closedCompany.js";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { pgSession, type PgOptions, type PgSession } from "./auditCopyPg.js";
import { ADD, DATABASE, GUARDS, NEWEST, RIGHTS, SERVER_ROLE } from "./auditCopySql.js";

type Env = Record<string, string | undefined>;

/** What a token for Azure's PostgreSQL is asked for (security-entra-configure, read 29 Dec 2026). */
export const PG_RESOURCE = "https://ossrdbms-aad.database.windows.net";
/** One server of Azure's, by its own name. Nothing else is called: not an address, not another port. */
export const PG_HOST = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])\.postgres\.database\.azure\.com$/;
const CLIENT_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export interface AuditCopySettings { host: string; identity: string }

const PREFIX = "AZURE_AUDIT_COPY_";
const SETTINGS = {
  AZURE_AUDIT_COPY_HOST: ["host", "the server's name: <name>.postgres.database.azure.com", PG_HOST],
  AZURE_AUDIT_COPY_IDENTITY: ["identity", "the client id of the server's managed identity", CLIENT_ID],
} as const satisfies Record<string, readonly [keyof AuditCopySettings, string, RegExp]>;

/** Null: there is no copy. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export function readAuditCopySettings(env: Env): AuditCopySettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<AuditCopySettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith(PREFIX) && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(SETTINGS, name)) problems.push(`${name} is no setting of this server`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of the audit logs' copy is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as AuditCopySettings;
}

/** Made before the environment is emptied (../managedIdentity.ts). */
export const auditCopyToken = (s: AuditCopySettings, env?: Env): TokenSource =>
  managedIdentity({ resource: PG_RESOURCE, clientId: s.identity, ...(env ? { env } : {}) });

const WAITS = "Nothing is planned or paid";
const PERSON = `${WAITS} until a person has compared this company's records with the bank`;
export const olderWords = (copy: number, ledger: number): string =>
  `this company's records are older than the copy of their log that is kept outside this server (the copy has row ${copy}, the records end at row ${ledger}): they were put back from an earlier moment. ${PERSON}`;
export const otherWords = (row: number): string =>
  `this company's records are not the ones whose log was copied outside this server: row ${row} differs. They were put back from an earlier moment and went on from there, or were changed. ${PERSON}`;
export const BROKEN_WORDS = `the newest rows of this company's log do not follow from the ones copied outside this server. ${PERSON}`;
export const OPEN_WORDS = `the copy of this company's log outside this server could be changed from here, or was not set up whole, so it proves nothing. ${WAITS} until Purser has put that right`;
export const UNREAD_WORDS = `Purser could not ask the copy of this company's log that is kept outside this server, so it cannot tell whether these records are the newest. ${WAITS} until it can; try again in a few minutes`;
/** The same right before the bank, where trying again is not what helps: the payment is closed there. */
export const UNREAD_AT_RAIL_WORDS = "Purser could not ask the copy of this company's log that is kept outside this server right before the payment was to be sent, so it could not tell whether these records are the newest. Nothing was sent";

/** The copy answered, and then the signed payment itself could not be looked at once more. */
export const LAST_UNREAD_WORDS = "Purser could not check the signed payment once more right before it was to be sent. Nothing was sent";

/** An answer of the database, as it must be; anything else is no answer. */
const Newest = z.tuple([z.string(), z.string().regex(/^\d{1,9}$/), z.string().regex(/^\d{1,15}$/), z.string().regex(/^[0-9a-f]{64}$/)])
  .transform(([company, restart, seq, hash]) => ({ company, restart: Number(restart), seq: Number(seq), hash }))
  .refine((r) => (r.seq === 0) === (r.hash === GENESIS));
type Newest = z.infer<typeof Newest>;

/** The newest row the copy has of a company. */
export async function newestOf(s: PgSession, company: string): Promise<Newest> {
  const [done] = await s.run([{ sql: NEWEST, values: [company] }]);
  if (done?.rows.length !== 1) throw new Error("the copy did not say which row is its newest");
  const read = Newest.safeParse(done.rows[0]);
  // Whose row it is comes with it: an answer about another company is no answer.
  if (!read.success || read.data.company !== company) throw new Error("the copy's newest row could not be read");
  return read.data;
}

type AskedLast = (db: DB, what: CreateKind, ref: string, at: Date) => string | null;

export interface AuditCopyOptions extends Pick<PgOptions, "ca" | "address" | "port" | "timeoutMs"> {
  host: string;
  token: TokenSource;
  now?: () => number;
  /**
   * What the executors ask last before a create, asked again after the wait for the copy (./auditCopyLast.ts askedLast). Fetched
   * when the first engine opens: it brings the executors along, which may not be loaded before ../outbound.ts has its hold on fetch.
   */
  last: () => Promise<AskedLast>;
  /** For the tests: RAIL_MS, shorter. */
  railMs?: number;
}

/** The most a payment waits right before the bank, its turn behind other companies and every asking again included. */
export const RAIL_MS = 20_000;
/** Rows in one go, and goes in one turn: a company with many rows to copy then lets the others have theirs. */
const ROWS = 200, GOES = 20;
/** After no answer, what is not a payment leaves the copy alone for this long, so a person does not wait for it each time. */
const LEAVE_MS = 15_000;
/** A connection nobody used for so long is closed. */
const IDLE_MS = 60_000;

/** The copy is not one that only grows. */
class NotKept extends Error {}
/** This company's own ledger could not be read: that says nothing about the copy, nor about another company. */
class LedgerUnread extends Error {}
/** There are rows left to copy: another turn. */
const MORE = Symbol("more");

/** One payment's wait right before a bank. */
interface Rail { over: boolean }

const words = (e: unknown): string => (e instanceof Error ? e.message : "unknown");

export function azureAuditCopy(o: AuditCopyOptions): AuditCopy & { close(): void } {
  if (!PG_HOST.test(o.host)) throw new Error("the copy's server is not one of Azure's");
  const now = o.now ?? Date.now;
  let session: PgSession | null = null, idle: ReturnType<typeof setTimeout> | undefined, last: Promise<unknown> = Promise.resolve();
  /** The last time it did not answer, and how often that was. */
  let failed: { at: number; error: unknown } | null = null, failures = 0;

  const drop = (): void => { clearTimeout(idle); session?.close(); session = null; };

  async function opened(): Promise<PgSession> {
    const s = await pgSession({ ...o, user: SERVER_ROLE, database: DATABASE });
    try {
      const row = (await s.run([{ sql: RIGHTS }]))[0]?.rows[0];
      if (row?.[0] !== "false" || row[1] !== String(GUARDS)) throw new NotKept(row?.[0] === "true" ? "the server's own role could change it" : "its tables' own refusals are not all in force");
      return s;
    } catch (e) { s.close(); throw e; }
  }

  /**
   * One at a time, on the one connection. A connection that was open before may have ended meanwhile, or an answer on it was
   * lost: then once more, on a new one, which is safe since every question begins by asking what is there. Who waited while
   * another got no answer gets none either, so nobody waits longer than for the one before and for themselves. Not so right
   * before a bank (`rail`): no answer ends a signed payment there, and another company's lost answer must not end this one's.
   * It waits RAIL_MS at the most; when that is over before its turn came, it is not asked at all and holds nobody up.
   */
  function inTurn<T>(ask: (s: PgSession) => Promise<T>, rail: Rail | null): Promise<T> {
    const seen = failures;
    const run = last.then(async () => {
      if (rail?.over) throw new Error("its turn did not come in time");
      if (!rail && failures !== seen) throw failed!.error;
      clearTimeout(idle);
      for (let kept = session !== null; ; kept = false) {
        try {
          session ??= await opened();
          session.idle(false);
          const answer = await ask(session);
          session.idle(true);
          idle = setTimeout(drop, IDLE_MS);
          idle.unref();
          failed = null;
          return answer;
        } catch (e) {
          if (e instanceof LedgerUnread) throw e;
          drop();
          if (kept && !rail?.over) continue;
          failures++;
          failed = { at: now(), error: e };
          throw e;
        }
      }
    });
    last = run.catch(() => undefined);
    return run;
  }

  async function follow(company: string, db: DB): Promise<CopiedLedger> {
    const askedLast = await o.last();
    const hashAt = (seq: number): string | null => (seq === 0 ? GENESIS : (db.prepare("SELECT row_hash FROM audit_log WHERE seq = ?").get(seq) as { row_hash: string } | undefined)?.row_hash ?? null);
    const end = (): { seq: number; hash: string } => (db.prepare("SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1").get() as { seq: number; hash: string } | undefined) ?? { seq: 0, hash: GENESIS };
    /** The row up to which the copy is known to have this ledger. */
    let upTo: { seq: number; hash: string } | null = null;
    /** The refusal last said in the log: each is said once while it stands. */
    let said = "";
    const tell = (level: "warn" | "error", event: string, why: string, more: Record<string, unknown> = {}): void => {
      if (said === `${event} ${why}`) return;
      said = `${event} ${why}`;
      logEvent(level, event, { tenant: company, why, ...more });
    };

    const own = <T>(read: () => T): T => { try { return read(); } catch (e) { throw new LedgerUnread(`the ledger could not be read: ${words(e)}`); } };
    const follows = (rows: AuditRowStored[], from: Newest): boolean => {
      // A row whose words are no JSON any more cannot even be hashed.
      try { return verifyAuditRowsFrom(rows, { seq: from.seq, head: from.hash, tenant: ledgerTag(db) }).ok; } catch { return false; }
    };

    /** Compares, then adds what the copy lacks: why this ledger is not the one that was copied, or null once every row of it is in the copy. */
    async function bring(s: PgSession): Promise<string | null | typeof MORE> {
      let copy = await newestOf(s, company);
      const refuse = (what: string, why: string): string => {
        const e = own(end);
        upTo = null;
        tell("error", "audit_copy_refused", what, { restart: copy.restart, copy_row: copy.seq, copy_hash: copy.hash, ledger_row: e.seq, ledger_hash: e.hash });
        return why;
      };
      for (let go = 0; go < GOES; go++) {
        const { seq } = copy, here = own(() => hashAt(seq));
        if (here === null) return refuse("older", olderWords(seq, own(end).seq));
        if (here !== copy.hash) return refuse("other", otherWords(seq));
        const rows = own(() => db.prepare("SELECT * FROM audit_log WHERE seq > ? ORDER BY seq LIMIT ?").all(seq, ROWS) as AuditRowStored[]);
        if (!rows.length) { upTo = { seq, hash: copy.hash }; return null; }
        // Only rows that say what their hashes say are copied, each hashed again here.
        if (!follows(rows, copy)) return refuse("broken", BROKEN_WORDS);
        if (seq === 0 && copy.restart === 0) logEvent("info", "audit_copy_begun", { tenant: company, rows: own(end).seq });
        const done = await s.run(rows.map((r) => ({ sql: ADD, values: [company, String(copy.restart), String(r.seq), r.prev_hash, r.row_hash] })));
        if (done.length !== rows.length || done.some((d) => d.did !== "INSERT 0 1")) throw new Error("the copy did not say that it took the rows");
        const newest = rows[rows.length - 1]!;
        copy = { ...copy, seq: newest.seq, hash: newest.row_hash };
      }
      return MORE;
    }

    /** null: all is well. Never throws. */
    const asked = async (rail: Rail | null): Promise<string | null> => {
      try {
        let why = await inTurn(bring, rail);
        while (why === MORE) why = await inTurn(bring, rail);
        if (why === null && said) { said = ""; logEvent("info", "audit_copy_agrees", { tenant: company, row: upTo?.seq }); }
        return why;
      } catch (e) {
        upTo = null;
        if (e instanceof NotKept) { tell("error", "audit_copy_not_kept", words(e)); return OPEN_WORDS; }
        tell("error", "audit_copy_no_answer", words(e));
        return UNREAD_WORDS;
      }
    };

    const refusal = (): Promise<string | null> => asked(null);

    await refusal();
    return {
      refusal,
      atRail: async () => {
        const rail: Rail = { over: false };
        let timer: ReturnType<typeof setTimeout> | undefined;
        const over = new Promise<typeof UNREAD_WORDS>((ok) => { timer = setTimeout(() => { rail.over = true; ok(UNREAD_WORDS); }, o.railMs ?? RAIL_MS); });
        const why = await Promise.race([askedAgain(() => asked(rail), (w) => w === UNREAD_WORDS), over]);
        clearTimeout(timer);
        return why === UNREAD_WORDS ? UNREAD_AT_RAIL_WORDS : why;
      },
      last: (what, ref) => {
        try { return askedLast(db, what, ref, new Date(now())); } catch (e) {
          logEvent("error", "audit_copy_last_unread", { tenant: company, why: words(e) });
          return LAST_UNREAD_WORDS;
        }
      },
      after: async () => {
        try {
          const e = end();
          if (upTo?.seq === e.seq && upTo.hash === e.hash) return;
          // A ledger that was refused is asked about before each payment, not after each action.
          if (said.startsWith("audit_copy_refused") || (failed && now() - failed.at < LEAVE_MS)) return;
        } catch { return; } // the ledger's file is closed or failed: its own words say so
        await refusal();
      },
    };
  }

  return { follow, close: drop };
}
