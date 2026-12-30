// A payment's proof in Azure Confidential Ledger, a ledger that only grows: Purser cannot change or take away a line of it
// afterwards. infra/azure/services/evidence.md says what it is for, what it costs, and whom its checks catch and whom they do not.
//
//   what is written   when a payment is paid, one entry; and each day, for each company whose logs went on, one entry with the
//                     hash of its whole audit log and the newest signed checkpoints. Hashes only (./evidenceEntry.ts).
//   once              the entry follows from the books, so it is the same one after a crash. What the ledger holds is read
//                     first, from where the last look ended to its end, and only what is not in it is written. A write whose
//                     answer was lost is looked for two minutes later, when it is in the ledger or never will be.
//   two alike         an entry that is there already under the same id with another hash is never answered with a second one:
//                     somebody's books changed. It stands as "differs", in the log as an error, and the check says not verified. Nor is one
//                     called proved before the ledger's list was read as far as it: one that came just before it is seen.
//   paid anew         a payment that came back and is paid again is another payment with an approval of its own, so it has an
//                     entry of its own. The invoice is looked at again each time the books have a new version of it.
//   the list          is read whole once by each process, and then as it goes on. It is kept in memory and nowhere else: whoever
//                     can write in the database must not be able to make this server forget which entry came first.
//   the receipt       is fetched when the entry is there for good, checked by our own code (./evidenceReceipt.ts), and kept.
//   an outage         what is to be written waits in the cloud's database, oldest first, as long as it takes.
//
// NO PAYMENT WAITS FOR THE LEDGER. This runs on a clock of its own, and whatever goes wrong here is said in the log and tried again.
// It does read the books, and those are the engine's that pays: a dossier for each payment that is noted or checked, and the whole log
// for a day's entry. While one is made this server does nothing else, for longer the longer the log is, and a payment due in that
// moment comes after it. Making a dossier can also write the company's signed checkpoint when one is due (src/dossier/dossier.ts).
//
// WHICH LEDGER. Azure lets the owner of the subscription delete a ledger and make another of the same name. So the certificate is
// kept, and when Microsoft names another one, an entry written earlier has to be in there, signed by the new one, or nothing more is
// written and the log says so.
//
// WHOSE FACTS. What is kept under a payment's name is held to that name and that company each time it is read. The facts, the receipt and
// the ledger agree among themselves also when they are another payment's.
//
// WHAT ITS CHECK CATCHES: whoever changes what was written, in the database and nowhere else, when it is asked with the company's id as
// it was noted. It is this server's own answer, so it is no check of whoever controls this server; the one for that is ../../scripts/evidenceCheck.ts.
// The table in infra/azure/services/evidence.md says so for each of them, and each of its cells has a test.
import { z } from "zod";
import { ROUTES } from "../../src/app.js";
import { withinRate } from "../../src/auth.js";
import { ConnectRefused } from "../../src/connect.js";
import type { EngineApi } from "../../src/engine/api.js";
import { engineStubs, type EngineNamespace } from "../../src/engine/client.js";
import { placementLookup } from "../../src/engine/placement.js";
import { logEvent } from "../../src/log.js";
import { verifySecurityCheckpoints } from "../../src/securityCheckpoints.js";
import { d1Sql, type Sql } from "../../src/store.js";
import type { Bindings } from "../../src/worker.js";
import type { TokenSource } from "../managedIdentity.js";
import { COLLECTION, entryOf, entryText, Facts, kindOf, nameOf, NotYet, paymentFacts, readEntry, refOf, type Entry, type LogFacts } from "./evidenceEntry.js";
import { certificateOf, Ledger, LedgerAway, LedgerRefused, oneCertificateFetch, placeOf, Unsure, type LedgerFetch, type Listed } from "./evidenceLedger.js";
import { booksStep, factsStep, firstStep, namedStep, receiptStep, signedStep, verdictOf, verifiedSays, type Proof, type Step, type Verdict } from "./evidenceProof.js";
import { fingerprint, Receipt, receiptProblem, signedByLedger } from "./evidenceReceipt.js";
import type { EvidenceSettings } from "./evidenceSettings.js";

type Route = (typeof ROUTES)[number];

export interface EvidenceDeps {
  settings: EvidenceSettings; sql: Sql; token: TokenSource;
  engine: (tenantId: string) => Pick<EngineApi, "dossier" | "proofOutline" | "proofRows">;
  fetch?: LedgerFetch; now?: () => Date; pause?: (ms: number) => Promise<void>;
}
/** `says`: with "verified", what was compared, in one sentence; null with any other verdict. */
export interface Checked { verdict: Verdict; says: string | null; steps: Step[]; ref: string; kind: string; transaction: string | null; ledger: string }
export interface Evidence {
  routes: Route[];
  /** One round: what the books have new is noted down, and what waits is written and proved. */
  round(): Promise<void>;
  /** The check of one proof, asked now of the books, of Microsoft and of the ledger. `company`: the company's id as the reader noted it. Null: this company has none under that ref. */
  check(tenantId: string, ref: string, company: string | null): Promise<Checked | null>;
}

const TABLES = [
  // What was looked at: "invoice AP-1001" or "day 2026-12-30". `as_of`: the invoice's version and time then. With
  // another one it may be another payment's now, and is looked at again.
  "CREATE TABLE IF NOT EXISTS evidence_looked (tenant_id TEXT NOT NULL, what TEXT NOT NULL, as_of TEXT, done INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, why TEXT, PRIMARY KEY (tenant_id, what)) WITHOUT ROWID",
  // `writing`: begun, and perhaps taken in. `written`: the ledger has it. `proved`: its receipt was checked and is here.
  `CREATE TABLE IF NOT EXISTS evidence_entries (tenant_id TEXT NOT NULL, ref TEXT NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL UNIQUE, sha256 TEXT NOT NULL, facts_json TEXT NOT NULL, noted_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('waiting', 'writing', 'written', 'proved', 'differs')),
    ledger TEXT, tx TEXT, began_at INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, why TEXT, receipt_json TEXT, certificate TEXT, proved_at TEXT, PRIMARY KEY (tenant_id, ref)) WITHOUT ROWID`,
  "CREATE INDEX IF NOT EXISTS evidence_entries_open ON evidence_entries (state, noted_at)",
  // `first_*`: the first entry of ours in it. The ledger with this name has to hold that one for as long as it is the same ledger.
  "CREATE TABLE IF NOT EXISTS evidence_ledgers (name TEXT PRIMARY KEY, certificate TEXT NOT NULL, first_tx TEXT, first_id TEXT, first_sha256 TEXT) WITHOUT ROWID",
];
export async function evidenceTables(sql: Sql): Promise<void> { for (const t of TABLES) await sql.run(t); }

interface Row { tenant_id: string; ref: string; kind: string; id: string; sha256: string; facts_json: string; noted_at: string; state: "waiting" | "writing" | "written" | "proved" | "differs"; ledger: string | null; tx: string | null; began_at: number; tries: number; next_at: number; why: string | null; receipt_json: string | null; certificate: string | null; proved_at: string | null }

const MINUTE = 60_000;
/** After this a write whose answer was lost is in the ledger or never will be: the request had fifteen seconds, and a commit takes less than one. */
const SETTLED_MS = 2 * MINUTE;
/** The day's entry is made after the daily run of 03:17 UTC, which signs the checkpoints. */
const DAY_FROM_HOUR = 4;
const NOTED_A_ROUND = 50, SENT_A_ROUND = 100;
/** Microsoft is asked again for the certificate this often, and after anything went wrong. */
const CERTIFICATE_MS = 30 * MINUTE;
const NEVER = "1970-01-01";
const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 200);

/** The ledger under this name is not the one that was written in before. */
class AnotherLedger extends Error {}
const OTHER = "the ledger with this name has another certificate than before and does not hold what was written in it first: another ledger was put in its place, or it lost that in a disaster";
/** What is kept under this payment's name is another one's. */
class OfAnother extends Error {}

export function evidence(d: EvidenceDeps): Evidence {
  const now = d.now ?? (() => new Date()), { sql } = d, name = d.settings.ledger, call = d.fetch ?? oneCertificateFetch();
  const change = (r: Row, to: Partial<Row>): Promise<unknown> => {
    const cols = Object.keys(to) as (keyof Row)[];
    Object.assign(r, to);
    return sql.run(`UPDATE evidence_entries SET ${cols.map((c) => `${c} = ?`).join(", ")} WHERE tenant_id = ? AND ref = ?`, [...cols.map((c) => to[c] ?? null), r.tenant_id, r.ref]);
  };
  /** Within minutes at first, then every hour, and once a day for what did not work a whole day long. */
  const later = (tries: number): number => now().getTime() + (tries > 30 ? 24 * 60 : Math.min(2 ** tries, 60)) * MINUTE;

  // ---- the books ----------------------------------------------------------------------------------------------------------------

  /** One row of a table that a database made before it may not have. */
  const newest = async <T>(q: string, tenantId: string): Promise<T | null> => { try { return await sql.first<T>(q, [tenantId]); } catch (e) { if (/no such table/i.test(words(e))) return null; throw e; } };
  /** Asking the engine of a company that has none would make one. */
  const hasEngine = async (tenantId: string): Promise<boolean> => !!(await newest("SELECT 1 AS x FROM engine_companies WHERE tenant_id = ?", tenantId));

  async function factsOfPayment(tenantId: string, id: string, since = false): Promise<Facts | null> {
    if (!(await hasEngine(tenantId))) throw new Error("this company has no engine on record, so its books cannot be asked");
    const e = d.engine(tenantId), dossier = await e.dossier(id);
    if (!dossier) return null;
    const at = dossier.signature.signed_in;
    return paymentFacts(tenantId, dossier, at === null ? null : await e.dossier(at), since);
  }
  /** How far the company's logs are now; null when it has none. */
  async function factsOfLogs(tenantId: string): Promise<LogFacts | null> {
    // The answer holds the hash of the whole log, which the engine verified row by row for it; the period itself is empty.
    const o = (await hasEngine(tenantId)) ? await d.engine(tenantId).proofOutline({ from: NEVER, to: NEVER }) : null;
    if (o && !o.ok) throw new NotYet(`the audit log does not verify: ${o.reason.slice(0, 150)}`);
    const checkpoint = await newest<{ n: number; id: string }>("SELECT n, checkpoint_id AS id FROM engine_checkpoint_anchors WHERE tenant_id = ? AND n > 0", tenantId), security = await newest<{ n: number; id: string }>("SELECT n, id FROM security_checkpoints WHERE tenant_id = ? ORDER BY n DESC LIMIT 1", tenantId);
    const audit = o?.outline.log_rows ? { rows: o.outline.log_rows, head: o.outline.log_head } : null;
    return audit ?? checkpoint ?? security ? { schema: "purser.evidence-logs/v1", company: tenantId, audit, checkpoint: checkpoint && { n: checkpoint.n, id: checkpoint.id }, security: security && { n: security.n, id: security.id } } : null;
  }

  async function look(tenantId: string, what: string, asOf: string | null, tries: number, facts: () => Promise<Facts | null>): Promise<void> {
    const keep = (done: boolean, why: string | null) => sql.run("INSERT INTO evidence_looked (tenant_id, what, as_of, done, tries, next_at, why) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, what) DO UPDATE SET as_of = excluded.as_of, done = excluded.done, tries = excluded.tries, next_at = excluded.next_at, why = excluded.why",
      [tenantId, what, asOf, done ? 1 : 0, done ? tries : tries + 1, done ? 0 : later(tries + 1), why]);
    try {
      const f = await facts();
      if (!f) { await keep(true, null); return; }
      // Read back through the same rules as when it is checked: what does not fit them is never written.
      const kept = Facts.parse(f), e = entryOf(kept);
      await sql.run("INSERT INTO evidence_entries (tenant_id, ref, kind, id, sha256, facts_json, noted_at, state) VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting') ON CONFLICT DO NOTHING", [tenantId, refOf(kept), kindOf(kept), e.id, e.sha256, JSON.stringify(kept), now().toISOString()]);
      await keep(true, null);
    } catch (e) {
      const why = e instanceof NotYet ? e.message : e instanceof z.ZodError ? "the books say something that is no payment as it should be" : words(e);
      await keep(false, why);
      logEvent(e instanceof NotYet && tries < 5 ? "warn" : "error", "evidence_not_noted", { tenant: tenantId, what, tries: tries + 1, why }, now());
    }
  }

  async function note(): Promise<void> {
    // A company whose data is gone leaves nothing here either. What stands in the ledger is a hash nobody can say anything of then.
    for (const t of ["evidence_looked", "evidence_entries"]) await sql.run(`DELETE FROM ${t} WHERE tenant_id NOT IN (SELECT id FROM tenants WHERE name NOT IN ('[purged]', '[swept]'))`);
    const at = now(), day = at.toISOString().slice(0, 10);
    // The list of all companies' paid invoices is the server's; each is then looked at as its own company's.
    const paid = await sql.all<{ tenant_id: string; id: string; as_of: string; tries: number | null }>(`SELECT i.tenant_id, i.id, i.version || ' ' || i.updated_at AS as_of, l.tries FROM invoices i JOIN tenants t ON t.id = i.tenant_id AND t.name NOT IN ('[purged]', '[swept]')
      LEFT JOIN evidence_looked l ON l.tenant_id = i.tenant_id AND l.what = 'invoice ' || i.id AND l.as_of = i.version || ' ' || i.updated_at WHERE i.status = 'paid' AND (l.what IS NULL OR (l.done = 0 AND l.next_at <= ?)) ORDER BY l.tries IS NOT NULL, i.updated_at, i.id LIMIT ?`, [at.getTime(), NOTED_A_ROUND]);
    for (const i of paid) await look(i.tenant_id, `invoice ${i.id}`, i.as_of, i.tries ?? 0, () => factsOfPayment(i.tenant_id, i.id));
    if (at.getUTCHours() < DAY_FROM_HOUR) return;
    const what = `day ${day}`, due = await sql.all<{ id: string; tries: number | null }>("SELECT t.id, l.tries FROM tenants t LEFT JOIN evidence_looked l ON l.tenant_id = t.id AND l.what = ? WHERE t.closed_at IS NULL AND t.name NOT IN ('[purged]', '[swept]') AND (l.what IS NULL OR (l.done = 0 AND l.next_at <= ?)) ORDER BY l.tries IS NOT NULL, t.id LIMIT ?", [what, at.getTime(), NOTED_A_ROUND]);
    // A day the logs did not go on makes the same entry again, which is there already. A day this server was down has none of its own: the next one covers it.
    for (const t of due) await look(t.id, what, null, t.tries ?? 0, () => factsOfLogs(t.id));
    await sql.run("DELETE FROM evidence_looked WHERE what >= 'day ' AND what < ?", [what]);
  }

  // ---- the ledger ---------------------------------------------------------------------------------------------------------------

  let open: { ledger: Ledger; until: number } | null = null;
  /**
   * The ledger's own list as this process read it: the first entry under each id, which is the one that counts, and how far it was
   * read. Never from the database: with a line taken out of it there, a payment that was rewritten would be written anew and called
   * the first. About 260 bytes an entry.
   */
  interface Held { upto: string | null; first: Map<string, { sha256: string; tx: string }> }
  const unread = (): Held => ({ upto: null, first: new Map() });
  let held = unread();
  const seen = (id: string) => held.first.get(id) ?? null;
  /** Taken from that list alone, which is in its order: what Purser wrote itself is no reason to call it the first. */
  const take = (into: Held, list: readonly Listed[]): void => {
    for (const x of list) {
      const e = readEntry(x.contents);
      if (e && !into.first.has(e.id)) into.first.set(e.id, { sha256: e.sha256, tx: x.transaction });
    }
    const end = list.at(-1)?.transaction;
    if (end !== undefined && (into.upto === null || placeOf(end) > placeOf(into.upto))) into.upto = end;
  };

  /** The ledger, with the certificate Microsoft names for it. */
  async function theLedger(): Promise<Ledger> {
    if (open && open.until > now().getTime()) return open.ledger;
    const certificate = await certificateOf(name, call), kept = await sql.first<{ certificate: string }>("SELECT certificate FROM evidence_ledgers WHERE name = ?", [name]);
    const ledger = new Ledger({ name, token: d.token, fetch: call, ...(d.pause ? { pause: d.pause } : {}) }, certificate);
    if (!kept) {
      await sql.run("INSERT INTO evidence_ledgers (name, certificate) VALUES (?, ?)", [name, certificate]);
      logEvent("info", "evidence_ledger_first_seen", { ledger: name, certificate_sha256: fingerprint(certificate) }, now());
    } else if (kept.certificate.trim() !== certificate.trim()) {
      const first = await theFirst();
      // Nothing was ever written: there is nothing it could have lost.
      if (first) {
        let r: Receipt;
        try { r = await ledger.receipt(first.tx); } catch (e) { if (e instanceof LedgerRefused) throw new AnotherLedger(OTHER); throw e; }
        if (receiptProblem(r, { collection: COLLECTION, contents: entryText({ v: "purser.evidence/v1", id: first.id, sha256: first.sha256 }), transaction: first.tx }) !== null || !signedByLedger(r, certificate)) throw new AnotherLedger(OTHER);
      }
      // It was built up again from its copy, which may be some minutes old: what it holds is read anew from its beginning, and what
      // was proved and is not in there waits to be written again.
      const anew = unread();
      take(anew, (await ledger.list(null)) ?? []);
      const lost = (await sql.all<{ id: string }>("SELECT id FROM evidence_entries WHERE state = 'proved' AND ledger = ?", [name])).filter((r) => !anew.first.has(r.id));
      await sql.batch([
        ...lost.map((r) => ({ sql: "UPDATE evidence_entries SET state = 'waiting', why = 'the ledger lost it in a disaster' WHERE id = ?", params: [r.id] })),
        { sql: "UPDATE evidence_ledgers SET certificate = ? WHERE name = ?", params: [certificate, name] },
      ]);
      held = anew;
      logEvent("warn", "evidence_ledger_certificate_changed", { ledger: name, certificate_sha256: fingerprint(certificate) }, now());
    }
    open = { ledger, until: now().getTime() + CERTIFICATE_MS };
    return ledger;
  }

  const theFirst = async (): Promise<{ id: string; sha256: string; tx: string } | null> => sql.first("SELECT first_id AS id, first_sha256 AS sha256, first_tx AS tx FROM evidence_ledgers WHERE name = ? AND first_tx IS NOT NULL", [name]);
  /** Reads what the ledger has taken in since the last look, to its end; in a new process from its beginning. Only after it returned is "it is not in there" known. */
  async function readOn(ledger: Ledger): Promise<void> {
    // The one it began with: when the ledger is read anew meanwhile (above), this look adds nothing to that.
    const into = held, list = await ledger.list(into.upto);
    // No collection of ours in it: right while nothing was ever written, and no answer to build on afterwards.
    if (!list) { if (into.upto !== null || (await theFirst())) throw new LedgerAway("the ledger says it does not have the collection that was written in", 404); return; }
    take(into, list);
    const [first] = into.first;
    if (first) await sql.run("UPDATE evidence_ledgers SET first_id = ?, first_sha256 = ?, first_tx = ? WHERE name = ? AND first_tx IS NULL", [first[0], first[1].sha256, first[1].tx, name]);
  }

  /** The row's facts, when they are of what the row is called and of its company. Another payment's are whole too, and prove that one. */
  const factsIn = (r: Row): Facts => {
    const f = Facts.parse(JSON.parse(r.facts_json));
    if (refOf(f) !== r.ref || kindOf(f) !== r.kind || f.company !== r.tenant_id) throw new OfAnother(`the kept facts are of ${nameOf(f)}`);
    return f;
  };
  const receiptIn = (r: Row): Receipt | null => { try { return Receipt.parse(JSON.parse(r.receipt_json ?? "null")); } catch { return null; } };
  /** What the ledger has under this entry's id; true when that settles the row. */
  async function there(r: Row, e: Entry): Promise<boolean> {
    const s = seen(e.id);
    if (!s) return false;
    if (s.sha256 === e.sha256) { await change(r, { state: "written", ledger: name, tx: s.tx, why: null, next_at: 0 }); return true; }
    await change(r, { state: "differs", ledger: name, tx: s.tx, why: "the ledger holds another entry for this one, written earlier" });
    logEvent("error", "evidence_differs", { tenant: r.tenant_id, ref: r.ref, transaction: s.tx }, now());
    return true;
  }

  /** `read`: the ledger's list to its end, once in a round. */
  async function write(ledger: Ledger, r: Row, read: () => Promise<void>): Promise<void> {
    const e = entryOf(factsIn(r));
    if (e.id !== r.id || e.sha256 !== r.sha256) throw new Error("the kept facts are not those that were noted");
    // Begun, and no answer yet: looked for only when it is in there or never will be.
    if (r.state === "writing" && r.began_at + SETTLED_MS > now().getTime()) return;
    await read();
    if (await there(r, e)) return;
    // On the disk before it is sent: whatever happens now, the next round looks first.
    await change(r, { state: "writing", began_at: now().getTime(), tries: r.tries + 1 });
    try {
      await change(r, { state: "written", tx: await ledger.write(entryText(e)), ledger: name, why: null, next_at: 0 });
    } catch (x) {
      if (x instanceof LedgerRefused) { await change(r, { state: "waiting", why: words(x), next_at: later(r.tries) }); logEvent("error", "evidence_refused", { tenant: r.tenant_id, ref: r.ref, status: x.status, code: x.code }, now()); return; }
      // Nothing was taken in, or nobody knows. Both are the ledger's trouble, not this entry's: the round ends.
      if (x instanceof LedgerAway && !(x instanceof Unsure)) await change(r, { state: "waiting" });
      throw x;
    }
  }

  async function prove(ledger: Ledger, r: Row): Promise<void> {
    if (r.next_at > now().getTime()) return;
    const e = entryOf(factsIn(r)), tx = r.tx!;
    const at = await ledger.standing(tx);
    if (at !== "committed") {
      // Another node took the lead before it was kept, and that transaction never was: it is looked for, and written again if it is
      // not in there. While the ledger still has it under way it may yet be kept, so that takes an hour.
      if (r.began_at + (at === "gone" ? SETTLED_MS : 60 * MINUTE) <= now().getTime()) await change(r, { state: "writing", tx: null });
      return;
    }
    // Nobody else's entry may stand before this one, so the list is read until this one is in it. It is asked for again after the
    // write: somebody may have written between this round's look and that.
    let s = seen(e.id);
    if (!s) { await readOn(ledger); s = seen(e.id); }
    if (!s) {
      const { upto } = held;
      // The list goes on past it without it: after a disaster its number was given to another. It is looked for, and written again.
      if (upto !== null && placeOf(upto) >= placeOf(tx)) { await change(r, { state: "writing", tx: null }); return; }
      await change(r, { tries: r.tries + 1, next_at: later(r.tries), why: "it is written, and the ledger's own list does not go as far as it yet" });
      return;
    }
    if (s.tx !== tx) { await there(r, e); return; }
    const got = await ledger.receipt(tx), problem = receiptProblem(got, { collection: COLLECTION, contents: entryText(e), transaction: tx }) ?? (signedByLedger(got, ledger.certificate) ? null : "it is not signed by the ledger that Microsoft names");
    if (problem) {
      await change(r, { tries: r.tries + 1, next_at: later(r.tries + 1), why: `the receipt does not hold: ${problem}` });
      logEvent("error", "evidence_receipt_refused", { tenant: r.tenant_id, ref: r.ref, transaction: tx, why: problem }, now());
      return;
    }
    await change(r, { state: "proved", receipt_json: JSON.stringify(got), certificate: ledger.certificate, proved_at: now().toISOString(), why: null });
  }

  let trouble: { since: number; saidAt: number } | null = null;
  async function send(): Promise<void> {
    const rows = await sql.all<Row>("SELECT * FROM evidence_entries WHERE state IN ('waiting', 'writing', 'written') AND next_at <= ? ORDER BY noted_at, ref LIMIT ?", [now().getTime(), SENT_A_ROUND]);
    if (!rows.length) return;
    try {
      const ledger = await theLedger();
      let list: Promise<void> | null = null;
      const read = (): Promise<void> => (list ??= readOn(ledger));
      for (const r of rows) {
        // One that cannot be read or does not fit is said, and the others go on.
        try {
          // Its transaction is one of another ledger, which was the setting then: in this one it is looked for, and written.
          if (r.state === "written" && r.ledger !== name) await change(r, { state: "writing", tx: null });
          if (r.state !== "written") await write(ledger, r, read);
          if ((r.state as Row["state"]) === "written") await prove(ledger, r);
        } catch (e) {
          if (e instanceof LedgerAway || e instanceof AnotherLedger) throw e;
          await change(r, { tries: r.tries + 1, next_at: later(r.tries + 1), why: words(e) });
          logEvent("error", "evidence_entry_failed", { tenant: r.tenant_id, ref: r.ref, error: words(e) }, now());
        }
      }
      if (trouble) logEvent("info", "evidence_ledger_back", { away_minutes: Math.round((now().getTime() - trouble.since) / MINUTE) }, now());
      trouble = null;
    } catch (e) {
      open = null;
      if (!(e instanceof LedgerAway || e instanceof AnotherLedger)) throw e;
      const at = now().getTime();
      trouble ??= { since: at, saidAt: 0 };
      // Once an hour while it lasts, with how much waits.
      if (at - trouble.saidAt < 60 * MINUTE) return;
      trouble.saidAt = at;
      const waiting = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM evidence_entries WHERE state IN ('waiting', 'writing', 'written')"))?.n ?? 0;
      if (e instanceof AnotherLedger) logEvent("error", "evidence_ledger_replaced", { ledger: name, waiting, error: words(e) }, now());
      else logEvent("warn", "evidence_ledger_away", { ledger: name, waiting, error: words(e) }, now());
    }
  }

  async function round(): Promise<void> {
    // What the books hold is noted also while the ledger is away, and the other way round.
    try { await note(); } catch (e) { logEvent("error", "evidence_note_failed", { error: words(e) }, now()); }
    try { await send(); } catch (e) { logEvent("error", "evidence_send_failed", { error: words(e) }, now()); }
  }

  // ---- the check ----------------------------------------------------------------------------------------------------------------

  /** By the payment's own id or a day's ref, and by nothing that leads to one: such a line would be one more to change. */
  const rowOf = (tenantId: string, ref: string): Promise<Row | null> => sql.first<Row>("SELECT * FROM evidence_entries WHERE tenant_id = ? AND ref = ?", [tenantId, ref]);

  /** What the books say today of what was written. */
  async function books(r: Row, f: Facts): Promise<Step> {
    try {
      if (f.schema === "purser.evidence-payment/v1") {
        const today = await factsOfPayment(r.tenant_id, f.proposal_id, true);
        return today ? booksStep(f, today, "Purser's books say today") : { what: "books", ok: false, says: "Purser's books do not hold this payment any more" };
      }
      return await logsStep(r.tenant_id, f);
    } catch (e) {
      // The books answered, and do not hold together: that is an answer too.
      if (e instanceof NotYet) return { what: "books", ok: false, says: `Purser's books do not bear it out today: ${e.message}` };
      if (e instanceof z.ZodError) return { what: "books", ok: false, says: "Purser's books say something today that is no payment as it should be" };
      return { what: "books", ok: null, says: "Purser's books could not be asked" };
    }
  }
  /** Says what was compared, and nothing of what was not. */
  async function logsStep(tenantId: string, f: LogFacts): Promise<Step> {
    const no = (says: string): Step => ({ what: "books", ok: false, says }), same: string[] = [];
    let open = "";
    if (f.audit) {
      const e = d.engine(tenantId), o = await e.proofOutline({ from: NEVER, to: NEVER });
      if (!o.ok) return no("the company's audit log does not verify today");
      if (o.outline.log_rows < f.audit.rows) return no(`the audit log is shorter today (${o.outline.log_rows} rows) than what was written (${f.audit.rows})`);
      // The row after the last one that was written links to it, so to every row before it.
      const held = o.outline.log_rows === f.audit.rows ? o.outline.log_head === f.audit.head : (await e.proofRows({ from: { seq: f.audit.rows, head: f.audit.head }, to: f.audit.rows + 1, limit: 1 })).ok;
      if (!held) return no("the audit log up to there is not the one that was written: a row was changed since");
      same.push(`the audit log still begins with the very ${f.audit.rows} rows that were written`);
    }
    if (f.checkpoint) {
      const { n, id } = f.checkpoint, at = await newest<{ n: number; id: string }>("SELECT n, checkpoint_id AS id FROM engine_checkpoint_anchors WHERE tenant_id = ?", tenantId);
      if (!at || at.n < n) return no(`the audit log's signed checkpoints do not go as far today as number ${n}, which was written`);
      if (at.n === n && at.id !== id) return no(`the audit log's signed checkpoint ${n} is not the one that was written`);
      // Only the newest one is kept where this server can ask for it.
      if (at.n === n) same.push(`its signed checkpoint ${n} is the one that was written`); else open = `the audit log's signed checkpoint ${n} was not compared, since a newer one (${at.n}) took its place`;
    }
    if (f.security) {
      const { n, id } = f.security, c = await sql.first<{ id: string }>("SELECT id FROM security_checkpoints WHERE tenant_id = ? AND n = ?", [tenantId, n]);
      if (c?.id !== id) return no("the signed checkpoint of the security events is not the one that was written");
      // The id alone is only a column: the statement has to have that hash, and the events the head the statement names. The walk
      // goes from the first checkpoint on and ends at the first that is wrong, so one after this one takes nothing from it.
      const v = await verifySecurityCheckpoints(sql, tenantId);
      if (v.problem && v.problem.n <= n) return no(`the security events do not bear out what was written: ${v.problem.why}`);
      same.push(`the security events up to checkpoint ${n} are the very ones that were written`);
    }
    // The checkpoint signs rows of the log, which were compared above. Where they were not, nothing of it is known.
    const known = same.length > 0 && !(open && !f.audit);
    return { what: "books", ok: known ? true : null, says: [...same, ...(open ? [open] : [])].join("; ") };
  }

  async function check(tenantId: string, ref: string, company: string | null): Promise<Checked | null> {
    if (!(await rowOf(tenantId, ref))) return null;
    // Microsoft is asked now, whatever was heard before. First of all: after a disaster this finds out what the ledger lost, and says so in the row.
    let ledger: Ledger | null = null, why = "", replaced: string | null = null;
    open = null;
    try { ledger = await theLedger(); } catch (e) { why = asked(e); if (e instanceof AnotherLedger) replaced = words(e); }
    const r = await rowOf(tenantId, ref);
    if (!r) return null;
    const named = namedStep("company", company, tenantId, "?company=");
    let f: Facts;
    const answer = (steps: Step[], says: string | null = null): Checked => ({ verdict: verdictOf(steps), says, steps, ref: r.ref, kind: r.kind, transaction: r.tx, ledger: r.ledger ?? name });
    try { f = factsIn(r); } catch (e) { return answer([named, { what: "facts", ok: false, says: e instanceof OfAnother ? `${e.message}, and not of ${r.ref}: they were put in its place` : "the kept facts cannot be read: they were changed since" }]); }
    const entry = entryOf(f), inBooks = await books(r, f), steps = [named, factsStep({ facts: f, entry: { ...entry, id: r.id, sha256: r.sha256 } }), inBooks];
    // Proved in another ledger, which was the setting then. This server asks only the one it has now.
    if (r.state === "proved" && r.ledger !== name) return answer([...steps, { what: "ledger_now", ok: null, says: `it was written in the ledger ${r.ledger ?? ""}, which this server does not ask any more: check the proof's file instead` }]);
    if (r.state === "differs") return answer([...steps, { what: "ledger_now", ok: false, says: "the ledger holds another entry for this one, written earlier" }]);
    if (replaced !== null) return answer([...steps, { what: "ledger_now", ok: false, says: replaced }]);
    if (r.state !== "proved") return answer([...steps, { what: "receipt", ok: null, says: r.why ?? (r.state === "written" ? "it is written, and its receipt is not here yet" : "it waits to be written") }]);
    const kept = receiptIn(r);
    if (!kept) return answer([...steps, { what: "receipt", ok: false, says: "the kept receipt cannot be read: it was changed since" }]);
    steps.push(receiptStep({ entry, receipt: kept }));
    if (kept.transactionId !== r.tx) steps.push({ what: "receipt", ok: false, says: "the kept receipt is of another transaction than the one that was noted" });
    if (!ledger) return answer([...steps, { what: "ledger_now", ok: null, says: why }]);
    try {
      let receipt = kept;
      // Built up again after a disaster, the ledger has a new certificate, and gives a receipt that leads to it. The kept one stays as it is: it holds against the certificate that was noted then.
      if (!signedByLedger(receipt, ledger.certificate)) try { receipt = await ledger.receipt(receipt.transactionId); } catch (e) { if (!(e instanceof LedgerRefused)) throw e; }
      const whole = receiptStep({ entry, receipt });
      steps.push(whole.ok ? signedStep(receipt, ledger.certificate, "that Microsoft names today") : whole);
      await readOn(ledger);
      steps.push(firstStep({ entry, facts: f }, receipt.transactionId, seen(entry.id)));
    } catch (e) {
      open = null;
      steps.push({ what: "ledger_now", ok: null, says: asked(e) });
    }
    return answer(steps, verdictOf(steps) !== "verified" ? null : verifiedSays(f, { ledger: name, certificate: ledger.certificate, books: f.schema === "purser.evidence-payment/v1" ? "Purser's books have today" : inBooks.says, noted: "Microsoft names today" }));
  }
  /** Why the ledger or Microsoft was not heard, in the words of what went wrong. */
  const asked = (e: unknown): string => (e instanceof LedgerAway || e instanceof AnotherLedger ? words(e) : "the ledger could not be asked");

  // ---- for the company ------------------------------------------------------------------------------------------------------------

  const json = (body: unknown, more: Record<string, string> = {}): Response => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...more } });
  const none = () => new ConnectRefused(404, "there is no such proof: ask by the payment's own id (P-...) or by a day's ref; a payment has one from a few minutes after it is paid");
  const SHOWS = "says is all that verified says. This answer is Purser's own server's: asked with your company's id as you noted it (?company=), it finds when any of that was changed in the database alone, and it is no check of whoever controls this server. For that, note certificate_sha256 and your company's id outside Purser now, and each payment's id when you approve it, keep the files of your proofs, and check them on a computer of your own (cloud/scripts/evidenceCheck.ts). Whom that finds, and whom it does not: infra/azure/services/evidence.md.";
  const routes: Route[] = [
    { method: "GET", path: "/v1/evidence-ledger", summary: "The company's proofs in an Azure ledger that only grows: for each invoice Purser paid, and for each day its logs went on, whether it waits, is written or is proved. Hashes, ids and times; the newest 500. ledger, certificate_sha256 and company are what to note outside Purser: a proof is held to them later.", need: "read", run: async (c) => {
      const t = c.caller!.tenantId, of = await sql.first<{ certificate: string }>("SELECT certificate FROM evidence_ledgers WHERE name = ?", [name]);
      const count = await sql.all<{ state: string; n: number }>("SELECT state, COUNT(*) AS n FROM evidence_entries WHERE tenant_id = ? GROUP BY state", [t]), held = await sql.all<{ what: string; why: string | null }>("SELECT what, why FROM evidence_looked WHERE tenant_id = ? AND done = 0 ORDER BY what LIMIT 50", [t]);
      const items = await sql.all("SELECT ref, kind, state, tx AS transaction_id, noted_at, proved_at, why FROM evidence_entries WHERE tenant_id = ? ORDER BY noted_at DESC, ref DESC LIMIT 500", [t]);
      return json({ company: t, ledger: name, certificate_sha256: of ? fingerprint(of.certificate) : null, counts: Object.fromEntries(count.map((x) => [x.state, x.n])), items, not_noted: held, shows: SHOWS });
    } },
    { method: "GET", path: "/v1/evidence-ledger/{id}", summary: "Checks one proof now, by a payment's own id or the ref of a day (?company=<your company's id>): against the company's books, the receipt, the certificate Microsoft names for the ledger, and the ledger itself. verdict: verified, not_verified or not_known, with each step in words; says is what verified means, in one sentence. company is your company's id as you noted it outside Purser: without it the answer is not_known. It changes nothing in the ledger.", need: "read", run: async (c) => {
      const t = c.caller!.tenantId;
      if (!(await withinRate(sql, `evidence:${t}`, c.now, { windowSec: 60, max: 20 }))) throw new ConnectRefused(409, "a proof was checked very often just now: wait a minute");
      const r = await check(t, c.params[0]!, c.url.searchParams.get("company"));
      if (!r) throw none();
      return json({ ...r, shows: SHOWS });
    } },
    { method: "GET", path: "/v1/evidence-ledger/{id}/proof", summary: "One proof as a file to keep outside Purser: the facts in hashes, the entry and the ledger's receipt. Anyone can check it without Purser (cloud/scripts/evidenceCheck.ts), against the ledger's certificate as it was noted earlier. No name, amount or account number is in it.", need: "read", run: async (c) => {
      const r = await rowOf(c.caller!.tenantId, c.params[0]!);
      if (!r) throw none();
      if (r.state !== "proved") throw new ConnectRefused(409, "this proof is not there yet: its receipt has not come");
      const receipt = receiptIn(r);
      let facts: Facts;
      try { facts = factsIn(r); if (!receipt) throw new OfAnother(); } catch { throw new ConnectRefused(409, `what is kept under ${r.ref} is not its own proof: it was changed since`); }
      const proof: Proof = { format: "purser.evidence-proof/v1", ledger: r.ledger!, certificate: r.certificate!, collection: COLLECTION, facts, entry: entryOf(facts), receipt };
      return json(proof, { "content-disposition": `attachment; filename="purser-proof-${r.ref.replace(/[^\w.-]+/g, "_").slice(0, 80)}.json"` });
    } },
  ];
  return { routes, round, check };
}

const EVERY_MS = MINUTE;

/** Switches it on in this process, once, before the first request: its tables, its routes among the Worker's, and its clock. `stop`: no new round, and the one under way is waited for. */
export async function startEvidence(o: { settings: EvidenceSettings; bindings: Bindings; token: TokenSource; everyMs?: number }): Promise<{ stop(): Promise<void> }> {
  const sql = d1Sql(o.bindings.DB), engine = engineStubs(o.bindings.ENGINE as EngineNamespace, placementLookup(sql));
  await evidenceTables(sql);
  const it = evidence({ settings: o.settings, sql, token: o.token, engine });
  ROUTES.push(...it.routes);
  let under: Promise<void> | null = null;
  const timer = setInterval(() => { under ??= it.round().finally(() => { under = null; }); }, o.everyMs ?? EVERY_MS);
  logEvent("info", "evidence_on", { ledger: o.settings.ledger });
  return { stop: async () => { clearInterval(timer); await under; } };
}
