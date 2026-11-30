// Secrets a company gives Purser Cloud to keep (30 Nov, GDPR layer): its webhook's signing secret, its alert targets
// (WhatsApp numbers, e-mail addresses, Slack and Teams URLs) and its chat hooks' URLs. Each is sealed at rest with the
// OAuth tokens' scheme (./sealed.ts: AES-256-GCM, a fresh IV per value, the key OAUTH_TOKEN_KEY, a Worker secret that is
// never in the database), bound by its additional data to its table, column, company and row: a sealed value copied to
// another company's row, or to another row or column, does not open.
//
// Rows written before 30 Nov hold the plain value. They are read as they are (a sealed value has a shape no phone
// number, address, URL or whsec_ secret has), and the daily job seals them (resealPlaintext): one row at a time, written
// only if the row still holds the value that was read, so no value is lost or overwritten.
//
// Without the key, as with the tokens (connectOf refuses to start the connections without it), nothing new is stored:
// setting a webhook, an alert target or a chat hook is refused with a sentence that names the secret to set. Plain rows
// written before keep working; a sealed one cannot be opened and is not used.

import { SealError, seal, sealKey, unseal } from "./sealed.js";
import type { Sql } from "./store.js";

/** The sealed column of each table. */
export const SEALED_FIELDS = { webhooks: "secret", alert_targets: "target", chat_hooks: "url" } as const;
export type SealedTable = keyof typeof SEALED_FIELDS;

/** Storing a secret was refused: this cloud has no usable sealing key. */
export class FieldKeyMissing extends Error {
  constructor(message: string) { super(message); this.name = "FieldKeyMissing"; }
}

let configured: string | null | undefined;

/**
 * The sealing key for this isolate: the Worker sets it from OAUTH_TOKEN_KEY on each start (null: none). Undefined
 * falls back to the environment variable of that name (Node: tests, local runs).
 */
export function useFieldKey(b64: string | null | undefined): void {
  configured = b64;
}

function keyText(): string | null {
  if (configured !== undefined) return configured || null;
  const env = typeof process !== "undefined" ? process.env?.OAUTH_TOKEN_KEY : undefined;
  return env || null;
}

const imported = new Map<string, Promise<CryptoKey>>();
/** The key, or null when none is set; a set key that is not 32 bytes of base64 throws (./sealed.ts sealKey). */
async function fieldKey(): Promise<CryptoKey | null> {
  const text = keyText();
  if (!text) return null;
  let p = imported.get(text);
  if (!p) {
    p = sealKey(text);
    imported.set(text, p);
    p.catch(() => imported.delete(text));
  }
  return p;
}

/** What a sealed value is bound to: one table and its column, one company, one row. */
export const fieldAad = (table: SealedTable, tenantId: string, rowId: string) => `purser-field|${table}|${SEALED_FIELDS[table]}|${tenantId}|${rowId}`;

/** ./sealed.ts's format: v1.<12-byte IV>.<ciphertext and 16-byte tag>, base64url. */
const SEALED = /^v1\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
export const isSealed = (v: string): boolean => SEALED.test(v);

/** The value sealed for its row; FieldKeyMissing when this cloud cannot seal (nothing is stored then). */
export async function sealField(table: SealedTable, tenantId: string, rowId: string, plain: string): Promise<string> {
  let key: CryptoKey | null;
  try { key = await fieldKey(); } catch {
    throw new FieldKeyMissing("this cloud's sealing key (the Worker secret OAUTH_TOKEN_KEY) is not 32 bytes of base64; nothing was stored");
  }
  if (!key) throw new FieldKeyMissing("this cloud keeps webhook secrets, alert targets and chat hooks sealed, and it has no sealing key: set the Worker secret OAUTH_TOKEN_KEY (32 random bytes, base64); nothing was stored");
  return seal(key, plain, fieldAad(table, tenantId, rowId));
}

/** The stored value as plain text: a plain (older) row as it is; a sealed one opened, or SealError. */
export async function openField(table: SealedTable, tenantId: string, rowId: string, stored: string): Promise<string> {
  if (!isSealed(stored)) return stored;
  let key: CryptoKey | null;
  try { key = await fieldKey(); } catch { key = null; }
  if (!key) throw new SealError("a sealed value cannot be opened: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
  return unseal(key, stored, fieldAad(table, tenantId, rowId));
}

/** The stored value as plain text, or null when it does not open here (another company's, another key's, tampered). */
export async function openFieldOrNull(table: SealedTable, tenantId: string, rowId: string, stored: string): Promise<string | null> {
  try { return await openField(table, tenantId, rowId, stored); } catch (e) {
    if (e instanceof SealError) return null;
    throw e;
  }
}

/**
 * The daily job's step (30 Nov): every row still holding a plain value is sealed, one at a time, and written only if
 * the row still holds the value that was read (a value changed meanwhile is left for the next run). Without a usable key
 * nothing changes. Returns how many rows of each table were sealed.
 */
export async function resealPlaintext(sql: Sql): Promise<Record<SealedTable, number>> {
  const done: Record<SealedTable, number> = { webhooks: 0, alert_targets: 0, chat_hooks: 0 };
  let key: CryptoKey | null;
  try { key = await fieldKey(); } catch { key = null; }
  if (!key) return done;
  for (const table of Object.keys(SEALED_FIELDS) as SealedTable[]) {
    const col = SEALED_FIELDS[table];
    const rows = await sql.all<{ tenant_id: string; id: string; v: string }>(`SELECT tenant_id, id, ${col} AS v FROM ${table}`);
    for (const r of rows) {
      if (typeof r.v !== "string" || isSealed(r.v)) continue;
      const sealed = await seal(key, r.v, fieldAad(table, r.tenant_id, r.id));
      done[table] += (await sql.run(`UPDATE ${table} SET ${col} = ? WHERE tenant_id = ? AND id = ? AND ${col} = ?`, [sealed, r.tenant_id, r.id, r.v])).changes;
    }
  }
  return done;
}
