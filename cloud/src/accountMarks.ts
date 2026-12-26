// The accounts' fingerprints in the cloud's own database (24 Dec 2026): the supplier list's and the readings' (D1). The
// same mark as in the company's ledger (src/db/accountMark.ts), under the same key (./accountKey.ts), so
// the two compare. Only where the deployment switched it on (PURSER_SEAL_ACCOUNTS) and only for a company whose engine has
// a file key. The others' readings and lists hold tokens under the ledger's own key (src/ap/accountToken.ts): a plain
// SHA-256 is stored of neither since 25 December 2026.
//
//   - Once a company has marks here it goes on with them, also with the switch off again, and only under the key they were
//     made with (account_mark_state.kid). With another key, or none, nothing is marked and nothing plain is stored in its
//     place: a reading then says no fingerprint, and a list is not imported.
//   - Two fingerprints that cannot be compared are "not compared", never "the same account". So is a mark beside a token: a
//     list from before the switch is compared again after its next import (./valueRoutes.ts importSuppliers).
//   - The daily job (markOldAccounts) moves what was stored before, a share a day, each row only if it still stands as read.
//     A stored value that is no fingerprint at all is passed over and counted (accounts_malformed), never marked.
//   - The file key replaced after a loss is another key: the company's list stays closed until a person takes the steps in
//     docs/security/key-management.md ("When the file key was replaced"); nothing here ever takes them by itself.
import { createHmac } from "node:crypto";
import { edgeSql } from "./edge/schema.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { ACCOUNT_TOKEN } from "../../src/lib/accountToken.js";
import { markedWith } from "../../src/lib/accountForm.js";
import { fromB64, sha256Hex } from "./crypto.js";
import { accountKeyOf } from "./accountKey.js";
import { logEvent } from "./log.js";
import { SealError } from "./sealed.js";
import { engineFileKeyAad, fileSealTables, unwrapFileKey } from "./sealedFiles.js";
import type { Sql } from "./store.js";

let on = false;
/** PURSER_SEAL_ACCOUNTS, for this isolate (./sealingEnv.ts). */
export const useAccountMarks = (v: boolean): void => { on = v; };

/** The key this company's accounts are marked with is away, or is another one than its marks here were made with. */
export class AccountKeyAway extends SealError {
  constructor(message: string) { super(message); this.name = "AccountKeyAway"; }
}

export type Marker = (plain: string) => string;
const PLAIN = /^[0-9a-f]{64}$/;
/** Whether a stored value is a fingerprint in either form; anything else equals no account. */
export const isFingerprint = (v: string): boolean => PLAIN.test(v) || markedWith(v) !== null;

/** How this company's fingerprints are written here, or null: plain. `write`: its first mark is about to be stored. */
export async function accountMarker(sql: Sql, tenantId: string, write = false): Promise<Marker | null> {
  if (write) await fileSealTables(sql);
  const state = async () => (await sql.first<{ kid: string }>("SELECT kid FROM account_mark_state WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.kid ?? null;
  let stands = await state();
  if (!on && !stands) return null;
  const row = await sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  if (!row && !stands) return null;
  if (!row) throw new AccountKeyAway("the key this company's accounts are marked with is missing");
  let raw: Buffer;
  try { raw = Buffer.from(fromB64(await unwrapFileKey(sql, tenantId, row.wrapped, engineFileKeyAad(tenantId)))); } catch (e) {
    if (e instanceof SealError) throw new AccountKeyAway(`the key this company's accounts are marked with does not open: ${e.message.slice(0, 200)}`);
    throw e;
  }
  const { kid, key } = accountKeyOf(raw, tenantId);
  raw.fill(0);
  if (write && !stands) {
    await sql.run("INSERT INTO account_mark_state (tenant_id, id, kid) VALUES (?, 'main', ?) ON CONFLICT(tenant_id, id) DO NOTHING", [tenantId, kid]);
    stands = await state();
  }
  if (stands && stands !== kid) throw new AccountKeyAway("the key at hand is not the one this company's accounts were marked with (docs/security/key-management.md, when the file key was replaced)");
  return (v) => {
    const by = markedWith(v);
    if (by === kid) return v;
    if (by !== null || !PLAIN.test(v)) throw new AccountKeyAway("this is no fingerprint of this company's own");
    return `k1.${kid}.${createHmac("sha256", key).update(`account|${v}`).digest("hex")}`;
  };
}

/** A pushed or stored reading's fingerprint changed by `to`; the body itself where it has none. */
export function withAccount(body: Record<string, unknown>, to: (v: string) => string): Record<string, unknown> {
  const reading = body.reading as Record<string, unknown> | null | undefined;
  if (!reading || typeof reading !== "object" || typeof reading.account_sha256 !== "string" || !reading.account_sha256) return body;
  return { ...body, reading: { ...reading, account_sha256: to(reading.account_sha256) } };
}

/** What a push stores of a reading: its mark; no fingerprint at all where the key is away, never the plain hash in its place. Null: as it came. */
export async function markerForSync(sql: Sql, tenantId: string): Promise<((v: string) => string) | null> {
  const none = (e: unknown): string => {
    if (!(e instanceof AccountKeyAway)) throw e;
    logEvent("error", "account_marks_key_away", { tenant: tenantId, error: e.message.slice(0, 200) });
    return "";
  };
  try {
    const mark = await accountMarker(sql, tenantId, true);
    return mark && ((v) => { try { return mark(v); } catch (e) { return none(e); } });
  } catch (e) { none(e); return () => ""; }
}

/** Whether two stored fingerprints are one account; null where that cannot be told. */
export async function sameStoredAccount(a: string, b: string, marker: () => Promise<Marker | null>): Promise<boolean | null> {
  const x = markedWith(a), y = markedWith(b);
  if (x === y) return a === b;
  if (x !== null && y !== null) return null;
  // Nothing is written here, and whatever fails means the same: it cannot be told now.
  try { const m = await marker(); return m ? m(a) === m(b) : null; } catch { return null; }
}

/** `malformed`: stored values that are no fingerprint, left as they are for a person to look at. */
export interface MarkedOld { companies: number; moved: number; left: number; failed: number; malformed: number }

/** The daily job: what was stored plain before, at most `rows` a run over all companies, one row at a time and only as it was read. */
export async function markOldAccounts(sql: Sql, now: Date, rows = 500): Promise<MarkedOld> {
  const out: MarkedOld = { companies: 0, moved: 0, left: 0, failed: 0, malformed: 0 };
  if (!on) return out;
  await fileSealTables(sql);
  const all = await sql.all<{ t: string }>("SELECT k.tenant_id AS t FROM engine_file_keys k LEFT JOIN account_mark_state s ON s.tenant_id = k.tenant_id AND s.id = 'main' ORDER BY s.checked_at IS NOT NULL, s.checked_at, k.tenant_id");
  for (const [i, { t }] of all.entries()) {
    out.companies++;
    try {
      const share = Math.max(0, Math.ceil((rows - out.moved) / (all.length - i)));
      const mark = (await accountMarker(sql, t, true))!;
      let moved = 0;
      for (const r of await sql.all<{ id: string; v: string }>(`SELECT id, iban_sha256 AS v FROM supplier_list WHERE tenant_id = ? AND ${isPlain("iban_sha256")} LIMIT ?`, [t, share])) {
        moved += (await sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ? AND id = ? AND iban_sha256 = ?", [mark(r.v), t, r.id, r.v])).changes;
      }
      for (const [table, keys] of BODIES) {
        const cols = keys.join(", "), where = keys.map((k) => `${k} = ?`).join(" AND ");
        for (const r of await sql.all<Record<string, string | number> & { body_json: string }>(`SELECT ${cols}, body_json FROM ${table} WHERE tenant_id = ? AND ${PLAIN_READING} LIMIT ?`, [t, Math.max(0, share - moved)])) {
          const body = jcs(withAccount(JSON.parse(r.body_json) as Record<string, unknown>, mark) as Json);
          moved += (await sql.run(`UPDATE ${table} SET body_json = ?, body_sha256 = ? WHERE tenant_id = ? AND ${where} AND body_json = ?`, [body, await sha256Hex(body), t, ...keys.map((k) => r[k]!), r.body_json])).changes;
        }
      }
      const count = async (table: string, where: string) => (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ? AND ${where}`, [t]))!.n;
      let left = await count("supplier_list", isPlain("iban_sha256")), malformed = await count("supplier_list", isNeither("iban_sha256"));
      for (const [table] of BODIES) { left += await count(table, PLAIN_READING); malformed += await count(table, isNeither(READING)); }
      if (malformed) logEvent("warn", "accounts_malformed", { tenant: t, rows: malformed });
      await sql.run("UPDATE account_mark_state SET plain_left = ?, checked_at = ? WHERE tenant_id = ? AND id = 'main'", [left, now.toISOString(), t]);
      out.moved += moved; out.left += left; out.malformed += malformed;
    } catch (e) {
      // One company whose key is away keeps no other waiting.
      out.failed++;
      logEvent(e instanceof SealError ? "warn" : "error", "accounts_mark_waits", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  return out;
}

export interface TokensMade { companies: number; moved: number; left: number; failed: number }

/**
 * The daily job for the companies without marks (P15-007): a plain hash stored before the tokens becomes the token the
 * company's own engine makes of it (src/ap/accountToken.ts), in the form the engine sends today. At most `rows` a run, each
 * only as it was read, so a run cut off goes on the next day; `left` says how many wait. A company with marks, or without
 * an engine, is passed over, and one whose engine does not answer keeps no other waiting. Signed terms are in no table here.
 */
export async function tokenOldAccounts(sql: Sql, engine: (tenantId: string) => { accountTokens(hashes: string[]): Promise<string[]> }, rows = 500): Promise<TokensMade> {
  const out: TokensMade = { companies: 0, moved: 0, left: 0, failed: 0 };
  sql = edgeSql(sql); // engine_companies is made on first use
  await fileSealTables(sql);
  const plain = [["supplier_list", isPlain("iban_sha256")], ...BODIES.map(([t]) => [t, PLAIN_READING] as const)] as const;
  const open = await sql.all<{ t: string }>(`SELECT e.tenant_id AS t FROM engine_companies e JOIN tenants c ON c.id = e.tenant_id WHERE c.closed_at IS NULL
    AND NOT EXISTS (SELECT 1 FROM account_mark_state s WHERE s.tenant_id = e.tenant_id) AND (${plain.map(([t, w]) => `EXISTS (SELECT 1 FROM ${t} WHERE tenant_id = e.tenant_id AND ${w})`).join(" OR ")}) ORDER BY e.tenant_id`);
  for (const { t } of open) {
    if (out.moved >= rows) break;
    out.companies++;
    try {
      const share = () => rows - out.moved;
      const list = await sql.all<{ id: string; v: string }>(`SELECT id, iban_sha256 AS v FROM supplier_list WHERE tenant_id = ? AND ${isPlain("iban_sha256")} LIMIT ?`, [t, share()]);
      const tokens = new Map<string, string>();
      const learn = async (hashes: string[]) => { const ask = [...new Set(hashes)].filter((h) => !tokens.has(h)); if (ask.length) (await engine(t).accountTokens(ask)).forEach((v, i) => { if (!ACCOUNT_TOKEN.test(v)) throw new Error("the engine answered no token"); tokens.set(ask[i]!, v); }); };
      await learn(list.map((r) => r.v));
      for (const r of list) out.moved += (await sql.run("UPDATE supplier_list SET iban_sha256 = ? WHERE tenant_id = ? AND id = ? AND iban_sha256 = ?", [tokens.get(r.v)!, t, r.id, r.v])).changes;
      for (const [table, keys] of BODIES) {
        const read = (await sql.all<Record<string, string | number> & { body_json: string }>(`SELECT ${keys.join(", ")}, body_json FROM ${table} WHERE tenant_id = ? AND ${PLAIN_READING} LIMIT ?`, [t, share()]))
          .map((r) => ({ r, body: JSON.parse(r.body_json) as { reading: { account_sha256: string } } }));
        await learn(read.map((x) => x.body.reading.account_sha256));
        for (const { r, body } of read) {
          // The token in the place of the hash, as the engine sends a reading (src/ap/accountToken.ts withAccountToken).
          const { account_sha256, ...reading } = body.reading, next = jcs({ ...body, reading: { ...reading, account_token: tokens.get(account_sha256)! } } as Json);
          out.moved += (await sql.run(`UPDATE ${table} SET body_json = ?, body_sha256 = ? WHERE tenant_id = ? AND ${keys.map((k) => `${k} = ?`).join(" AND ")} AND body_json = ?`, [next, await sha256Hex(next), t, ...keys.map((k) => r[k]!), r.body_json])).changes;
        }
      }
    } catch (e) {
      out.failed++;
      logEvent("warn", "accounts_token_waits", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  for (const { t } of open) for (const [table, w] of plain) out.left += (await sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE tenant_id = ? AND ${w}`, [t]))!.n;
  return out;
}

const BODIES = [["invoices", ["id"]], ["object_history", ["kind", "id", "version"]]] as const;
// A token is of a form of its own, and "full" a list's note that only the last four are kept (./valueRoutes.ts FULL_GIVEN).
// The same two questions as PLAIN and markedWith, asked by the database, so that a value of neither form takes up no share of a run.
const isPlain = (v: string) => `(length(${v}) = 64 AND ${v} NOT GLOB '*[^0-9a-f]*')`;
const isNeither = (v: string) => `(length(${v}) > 0 AND NOT ${isPlain(v)} AND ${v} NOT GLOB 'k1.*' AND ${v} NOT GLOB 't1.*' AND ${v} <> 'full')`;
const READING = "(CASE WHEN json_valid(body_json) THEN json_extract(body_json, '$.reading.account_sha256') END)";
const PLAIN_READING = isPlain(READING);
/** What a reading holds of its account in any form: its fingerprint, or its token. */
const KEPT = "(CASE WHEN json_valid(body_json) THEN COALESCE(json_extract(body_json, '$.reading.account_token'), json_extract(body_json, '$.reading.account_sha256')) END)";

/** How this company's fingerprints stand here now: under a key of the company (a mark or a token), or a plain SHA-256 (./encryptedView.ts). Values of neither form are no account. */
export async function accountsCounted(sql: Sql, tenantId: string): Promise<{ keyed: number; plain: number }> {
  const out = { keyed: 0, plain: 0 };
  for (const [table, v] of [["supplier_list", "iban_sha256"], ...BODIES.map(([t]) => [t, KEPT] as const)] as const) {
    const r = await sql.first<{ k: number | null; p: number | null }>(`SELECT SUM(${v} GLOB 'k1.*' OR ${v} GLOB 't1.*') AS k, SUM(${isPlain(v)}) AS p FROM ${table} WHERE tenant_id = ?`, [tenantId]);
    out.keyed += r?.k ?? 0; out.plain += r?.p ?? 0;
  }
  return out;
}
