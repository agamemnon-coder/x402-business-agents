// Seals and opens the papers and texts of ./sealedContentColumns.ts (24 Dec 2026): AES-256-GCM with ./sealedFields.ts's
// scheme and keys, each value bound by its additional data to its table, column, company and row, so one copied to
// another company's row, or altered, does not open.
//
// What happens without a key is the difference from a secret (./sealedFields.ts refuses to store one at all): a cloud
// that never had a sealing key (a demo, a local run) keeps these readable, as it did before and as its files are; the
// page under Settings says so (./encryptedView.ts), and the daily job seals them once a key is set. But a cloud that had one
// and lost it, or has one that is no key, stores nothing readable: FieldKeyMissing, and nothing is written.
//
// A key that is only away is told apart from a value that is broken (./sealedFields.ts keyIsAway): the first says nothing about the value,
// which opens once the key is back, so an export waits for it.
//
// A value that does not open is never shown as something else: it is reported (a security event of its company and an
// error in the log), the reader gets null, and who acts on it is refused.

import { isFixedStop } from "./headless/stopAsk.js";
import { SealError, sealedKeyId, type SealKeyring } from "./sealed.js";
import { OWN_CONTENT, OWN_KEYS_ID, SEALED_CONTENT, type ContentColumn, type ContentTable, type OwnTable } from "./sealedContentColumns.js";
import { contentAad, FieldKeyMissing, fieldKeyring, isSealed, keyIsAway, openContentField, paperTold, reportUnopenable, sealContentField } from "./sealedFields.js";
import type { Sql, SqlValue } from "./store.js";
import { openPlatform, sealUnderDek, SealingKeyAway } from "./tenantDek.js";
import { CustomerKeyUnavailable, hasCustomerKey } from "./tenantKeys.js";

const missingTable = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));

/** The keyring; null when this cloud never had a sealing key. FieldKeyMissing when it has none now but its data knows one, or it is no key. */
async function ringOrNever(sql: Sql): Promise<SealKeyring | null> {
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch {
    throw new FieldKeyMissing("this cloud's sealing key (the Worker secret OAUTH_TOKEN_KEY) is not 32 bytes of base64; nothing was stored");
  }
  if (ring) return ring;
  let known: unknown = null;
  try { known = await sql.first("SELECT 1 AS n FROM tenant_deks LIMIT 1"); } catch (e) { if (!missingTable(e)) throw e; }
  if (known) throw new FieldKeyMissing("this cloud keeps a company's papers sealed, and its sealing key (the Worker secret OAUTH_TOKEN_KEY) is away; nothing was stored");
  return null;
}

/** A paper or text of the company sealed for its row; plain only in a cloud that never had a sealing key. */
export async function sealContent<T extends ContentTable>(sql: Sql, table: T, column: ContentColumn<T>, tenantId: string, rowId: string, plain: string): Promise<string> {
  if (!(await hasCustomerKey(tenantId)) && (await ringOrNever(sql)) === null) return plain;
  return sealContentField(table, column, tenantId, rowId, plain);
}

/** Purser's own record about a company sealed under Purser's own data key; plain only in a cloud that never had a sealing key. */
export async function sealOwn(sql: Sql, table: OwnTable, column: string, tenantId: string, plain: string): Promise<string> {
  const ring = await ringOrNever(sql);
  return ring ? sealUnderDek(sql, ring, OWN_KEYS_ID, "fields", plain, contentAad(table, column, tenantId, tenantId)) : plain;
}

/** Purser's own record opened: a plain (older) value as it is; one that does not open throws SealError. */
export async function openOwn(sql: Sql, table: OwnTable, column: string, tenantId: string, stored: string): Promise<string> {
  if (!isSealed(stored)) return stored;
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch { ring = null; }
  if (!ring) throw new SealingKeyAway("a sealed record cannot be opened: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
  return openPlatform(sql, ring, OWN_KEYS_ID, "fields", stored, contentAad(table, column, tenantId, tenantId));
}

/** The reads one listing asks again for every row (the company's data key), asked once; every write goes through. */
function oncePerRead(sql: Sql): Sql {
  const had = new Map<string, Promise<unknown>>();
  return {
    all: (q, p) => sql.all(q, p), run: (q, p) => sql.run(q, p), batch: (s) => sql.batch(s), exec: (s) => sql.exec(s),
    first: <T>(q: string, p: SqlValue[] = []) => {
      const k = JSON.stringify([q, p]);
      if (!had.has(k)) had.set(k, sql.first<T>(q, p));
      return had.get(k) as Promise<T | null>;
    },
  };
}

/** How many values a company's own key opens at once: each may be a call to its KMS. */
const AT_ONCE = 20;

/** A value opened; or not, and then the error of a key that is only away, or null for a value that is itself refused. */
export type Opened = { text: string; away?: undefined } | { text: null; away: Error | null };

/**
 * Many values of one column of the company, each opened or not (reported, unless only the company's own key is away). A
 * listing asks for the company's data key once, not once a row.
 */
export async function openEach<T extends ContentTable>(sql: Sql, table: T, column: ContentColumn<T>, tenantId: string, rows: { id: string; v: string }[]): Promise<Opened[]> {
  if (!rows.length) return [];
  const own = await hasCustomerKey(tenantId);
  let ring: SealKeyring | null = null;
  try { ring = await fieldKeyring(); } catch { /* sealed values do not open; each is reported */ }
  const once = oncePerRead(sql);
  const open = async (r: { id: string; v: string }, from: Sql): Promise<Opened> => {
    try {
      if (isFixedStop(table, column, r.v)) return { text: r.v };
      if (own) return { text: await openContentField(table, column, tenantId, r.id, r.v) };
      if (!isSealed(r.v)) return { text: r.v };
      if (!ring) throw new SealingKeyAway("this company's papers do not open now: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
      return { text: await openPlatform(from, ring, tenantId, "fields", r.v, contentAad(table, column, tenantId, r.id)) };
    } catch (e) {
      if (!(e instanceof SealError)) throw e;
      if (!(e instanceof CustomerKeyUnavailable)) await reportUnopenable(sql, { table, column, tenantId, rowId: r.id, keyId: sealedKeyId(r.v), ...paperTold(e) });
      return { text: null, away: keyIsAway(e) ? e : null };
    }
  };
  // The first alone: a data key wrapped again as it is used (./tenantDek.ts upgradeOnRead) is then read once, as it is now.
  const out: Opened[] = [await open(rows[0]!, sql)];
  for (let i = 1; i < rows.length; i += AT_ONCE) out.push(...(await Promise.all(rows.slice(i, i + AT_ONCE).map((r) => open(r, once)))));
  return out;
}

/** The same, each as its plain text or null. */
export const openContents = async <T extends ContentTable>(sql: Sql, table: T, column: ContentColumn<T>, tenantId: string, rows: { id: string; v: string }[]): Promise<(string | null)[]> => (await openEach(sql, table, column, tenantId, rows)).map((o) => o.text);

/** What an export could not hold: how many values did not open, and in which columns (`table.column`). */
export interface Unopened { values: number; columns: string[] }
export const nothingUnopened = (): Unopened => ({ values: 0, columns: [] });

/**
 * Rows of a table as a company's export holds them (./privacy.ts exportTenant, ./exports.ts stageExport): its sealed
 * papers and texts in readable form, because they are the company's own. A value that does not open leaves as null and
 * `does_not_open` names its column: never the sealed text as if it were the content, and never left out unsaid; `not`
 * counts them for the whole export. When only a key is away nothing is missing yet, so no export is made: the key's own
 * error is thrown, unless the caller asked for what opens now (`incomplete`).
 */
export async function exportOpened(sql: Sql, tenantId: string, table: string, rows: Record<string, unknown>[], not: Unopened, incomplete = false): Promise<Record<string, unknown>[]> {
  const own = table in OWN_CONTENT;
  if (!own && !(table in SEALED_CONTENT)) return rows;
  const out = rows.map((r) => ({ ...r }));
  const put = (r: Record<string, unknown>, column: string, v: string | null) => {
    r[column] = v;
    if (v !== null) return;
    not.values++;
    if (!not.columns.includes(`${table}.${column}`)) not.columns.push(`${table}.${column}`);
    r.does_not_open = [...((r.does_not_open as string[] | undefined) ?? []), column];
  };
  if (own) {
    for (const r of out) {
      for (const column of OWN_CONTENT[table as OwnTable]) {
        if (typeof r[column] !== "string") continue;
        try { put(r, column, await openOwn(sql, table as OwnTable, column, tenantId, r[column] as string)); } catch (e) {
          if (!(e instanceof SealError)) throw e;
          await reportUnopenable(sql, { table, column, tenantId, rowId: tenantId, keyId: sealedKeyId(r[column] as string), ...paperTold(e) });
          if (keyIsAway(e) && !incomplete) throw e;
          put(r, column, null);
        }
      }
    }
    return out;
  }
  for (const column of SEALED_CONTENT[table as ContentTable]) {
    const has = out.filter((r) => typeof r[column] === "string");
    const vs = await openEach(sql, table as ContentTable, column as never, tenantId, has.map((r) => ({ id: String(r.id), v: r[column] as string })));
    const away = vs.find((v) => v.away)?.away;
    if (away && !incomplete) throw away;
    has.forEach((r, i) => put(r, column, vs[i]!.text));
  }
  return out;
}
