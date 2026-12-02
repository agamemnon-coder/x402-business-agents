// Reading, erasing and verifying the free text kept beside the audit chain (src/audit/seal.ts; the design and its
// limits: docs/privacy/crypto-shredding.md). Erasure is crypto-shredding: the key and the sealed blob are deleted, and
// the erasure is itself an audit row naming only the blobs' hashes. The chain is not touched, so it verifies as before
// and the money path's check (src/audit/intact.ts) is unaffected. The verifier reports each blob a row points to:
// intact, erased (an erasure on the chain names it), tampered or missing (gone with no erasure on record).

import type { Json } from "@metalntwx/metal-pay/mandates";
import type { DB } from "../db/open.js";
import { audit } from "./log.js";
import { checkKeyId, isErasableRef, openText } from "./seal.js";

export { isErasableRef } from "./seal.js";

export const ERASED_TEXT = "[erased]";
export const UNREADABLE_TEXT = "[unreadable]";
export const ERASURE_EVENT = "audit.text_erased";

/** The hashes of the blobs the chain records as erased. */
function erasedRefs(db: DB): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(ERASURE_EVENT) as { seq: number; payload_json: string }[]) {
    const refs = (JSON.parse(r.payload_json) as { refs?: unknown }).refs;
    if (Array.isArray(refs)) for (const ref of refs) if (typeof ref === "string") out.set(ref, r.seq);
  }
  return out;
}

/**
 * A field's value as a reader shows it: a plain value (a row written before, or a field never sealed) as it stands; a
 * sealed one as its text, "[erased]" once erased, "[unreadable]" when it is changed or lost.
 */
export function readAuditText(db: DB, v: unknown): unknown {
  if (!isErasableRef(v)) return v;
  const o = openText(db, v.erasable);
  if (o.status === "intact") return o.text;
  if (o.status === "gone" && erasedRefs(db).has(v.erasable)) return ERASED_TEXT;
  return UNREADABLE_TEXT;
}

/** A stored payload_json with every sealed field opened (for pages and reports; never for hashing). */
export function readablePayload(db: DB, payloadJson: string): string {
  if (!payloadJson.includes("\"erasable\":")) return payloadJson;
  const walk = (v: unknown): unknown => {
    if (isErasableRef(v)) return readAuditText(db, v);
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return JSON.stringify(walk(JSON.parse(payloadJson)));
}

/** Rows with their payloads opened for reading; their hashes are left as stored and are not recomputable from these. */
export function readableRows<R extends { payload_json: string }>(db: DB, rows: R[]): R[] {
  return rows.map((r) => (r.payload_json.includes("\"erasable\":") ? { ...r, payload_json: readablePayload(db, r.payload_json) } : r));
}

export interface ErasureResult { refs: string[]; seq: number }

/**
 * Erases sealed text: one blob ({ blob: its SHA-256 }) or every blob under a subject's key ({ key: "person:<id>" }).
 * Deletes the blobs and the key (a record's own key once no blob uses it), then appends an audit row naming the hashes,
 * who asked and why. Refuses when nothing matches. Old pages are overwritten where SQLite allows (secure_delete).
 */
export function eraseAuditText(db: DB, target: { blob: string } | { key: string }, why: { by: string; reason: string }, now = new Date()): ErasureResult {
  if (!why.by.trim() || !why.reason.trim()) throw new Error("an erasure names who asked and why");
  const byKey = "key" in target;
  if (byKey) checkKeyId(target.key);
  else if (!/^[0-9a-f]{64}$/.test(target.blob)) throw new Error("a blob is named by its SHA-256 (64 hex)");
  let secure: unknown = null;
  try { secure = db.pragma("secure_delete", { simple: true }); db.pragma("secure_delete = ON"); } catch { /* a Durable Object may refuse the pragma */ }
  try {
    const result = db.transaction((): ErasureResult => {
      const rows = (byKey
        ? db.prepare("SELECT sha256, key_id FROM audit_blobs WHERE key_id = ? ORDER BY sha256").all(target.key)
        : db.prepare("SELECT sha256, key_id FROM audit_blobs WHERE sha256 = ?").all(target.blob)) as { sha256: string; key_id: string }[];
      if (rows.length === 0) throw new Error(`nothing to erase: no sealed text ${byKey ? `under ${target.key}` : `with hash ${target.blob.slice(0, 12)}…`}`);
      for (const r of rows) db.prepare("DELETE FROM audit_blobs WHERE sha256 = ?").run(r.sha256);
      for (const keyId of new Set(rows.map((r) => r.key_id))) {
        const used = db.prepare("SELECT 1 FROM audit_blobs WHERE key_id = ? LIMIT 1").get(keyId);
        if (byKey || !used) db.prepare("DELETE FROM audit_blob_keys WHERE key_id = ?").run(keyId);
      }
      const refs = rows.map((r) => r.sha256);
      const row = audit(db, "human", ERASURE_EVENT, byKey ? target.key : null, { refs, ...(byKey ? { key: target.key } : {}), by: why.by, reason: why.reason } as Json, now);
      return { refs, seq: row.seq };
    }).immediate();
    // The write-ahead log may still hold the deleted pages: fold it into the file and truncate it.
    try { db.pragma("wal_checkpoint(TRUNCATE)"); } catch { /* not WAL, or refused */ }
    return result;
  } finally {
    try { if (secure !== null) db.pragma(`secure_delete = ${Number(secure) ? "ON" : "OFF"}`); } catch { /* as above */ }
  }
}

export type BlobStatus = "intact" | "erased" | "tampered" | "missing";
export interface BlobCheck { ref: string; seq: number; field: string; status: BlobStatus; erased_at_seq?: number; why?: string }
export interface ErasableCheck { ok: boolean; intact: number; erased: number; problems: BlobCheck[]; blobs: BlobCheck[] }

/** Every sealed field the chain points to, checked against its blob. ok is false for a tampered or a missing one. */
export function verifyErasables(db: DB): ErasableCheck {
  const erased = erasedRefs(db);
  const blobs: BlobCheck[] = [];
  const rows = db.prepare("SELECT seq, payload_json FROM audit_log WHERE payload_json LIKE '%\"erasable\":%' ORDER BY seq").all() as { seq: number; payload_json: string }[];
  for (const r of rows) {
    const walk = (v: unknown, path: string): void => {
      if (isErasableRef(v)) {
        const o = openText(db, v.erasable);
        const at = erased.get(v.erasable);
        blobs.push(o.status === "intact" ? { ref: v.erasable, seq: r.seq, field: path, status: "intact" }
          : o.status === "tampered" ? { ref: v.erasable, seq: r.seq, field: path, status: "tampered", why: o.why }
          : at !== undefined ? { ref: v.erasable, seq: r.seq, field: path, status: "erased", erased_at_seq: at }
          : { ref: v.erasable, seq: r.seq, field: path, status: "missing", why: "the blob or its key is gone and no erasure on the chain names it" });
        return;
      }
      if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
      else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, path ? `${path}.${k}` : k);
    };
    walk(JSON.parse(r.payload_json), "");
  }
  const problems = blobs.filter((b) => b.status === "tampered" || b.status === "missing");
  return { ok: problems.length === 0, intact: blobs.filter((b) => b.status === "intact").length, erased: blobs.filter((b) => b.status === "erased").length, problems, blobs };
}
