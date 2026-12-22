// What the portal's Security page says about the company's files at rest (22 Dec 2026): read from the store itself and from
// what the engine last counted (./sealedFiles.ts look, ./engine/fileKey.ts), never a fixed claim. "encrypted" only when
// nothing plain is left anywhere; what is not counted yet is said to be not counted.
import { logEvent } from "./log.js";
import { SealError, type SealKeyring } from "./sealed.js";
import { fieldKeyring } from "./sealedFields.js";
import { asSealedFiles, engineFileKeyAad, fileKeyAad, fileSealTables, isKeyAway, unwrapFileKey } from "./sealedFiles.js";
import type { Blobs, Sql } from "./store.js";
import { DekLost, foreignSealingKeys } from "./tenantDek.js";
import { customerKeyOf } from "./tenantKeys.js";

export interface FilesAtRest {
  /**
   * encrypted    every file is;
   * partly       new files are; `waiting` older ones are still plain (null: the engine has not counted its own yet);
   * none         no file yet: the first one will be;
   * unopenable   some did not open lately: no new payment is made from them;
   * key_missing  the key to them is not available: they do not open and new files are refused until it is back;
   * off          this deployment has no sealing key: files are stored as they are.
   */
  state: "encrypted" | "partly" | "none" | "unopenable" | "key_missing" | "off";
  waiting: number | null;
  unopenable: number;
}

/** How long a file that did not open is shown after its security event. */
const LATELY_MS = 7 * 86_400_000;

/** Whether the company's files' key can be used now, tried on one of them; "none": there is no key here and files are stored plain. */
async function keyNow(sql: Sql, tenantId: string, takesPlain: boolean): Promise<"here" | "away" | "none"> {
  const own = await customerKeyOf(tenantId);
  let ring: SealKeyring | null = null;
  try { ring = await fieldKeyring(); } catch { /* not a key: as none */ }
  if (own.mode === "platform" && !ring) return takesPlain ? "none" : "away";
  const engine = await sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  const file = engine ? null : await sql.first<{ blob_key: string; fid: string; wrapped: string }>("SELECT blob_key, fid, wrapped FROM sealed_files WHERE tenant_id = ? ORDER BY sealed_at DESC LIMIT 1", [tenantId]);
  try {
    if (engine) await unwrapFileKey(sql, tenantId, engine.wrapped, engineFileKeyAad(tenantId));
    else if (file) await unwrapFileKey(sql, tenantId, file.wrapped, fileKeyAad(tenantId, file.blob_key, file.fid));
  } catch (e) {
    if (!(e instanceof SealError)) throw e;
    // The engine's one key not opening is the key's trouble; one file's own is that file's, counted where it is opened. A
    // key declared lost is replaced (./engine/fileKey.ts): what is left of it are files that do not open.
    if (isKeyAway(e) || (engine && !(e instanceof DekLost))) return "away";
  }
  if (own.mode !== "platform") return own.unavailable_since && !engine && !file ? "away" : "here";
  // A new file needs a data key: none is made while another sealing key is missing (./tenantDek.ts).
  const missing = await foreignSealingKeys(sql, ring!);
  if (!missing.length) return "here";
  const active = await sql.first<{ kek_id: string }>("SELECT kek_id FROM tenant_deks WHERE tenant_id = ? AND purpose = 'documents' AND state = 'active'", [tenantId]);
  return !active || missing.includes(active.kek_id) ? "away" : "here";
}

export async function filesAtRest(sql: Sql, blobs: Blobs, tenantId: string, o: { engine: boolean; now: Date }): Promise<FilesAtRest> {
  const store = asSealedFiles(blobs);
  if (!store) { logEvent("error", "files_not_sealed_here", { tenant: tenantId }); return { state: "off", waiting: null, unopenable: 0 }; }
  await fileSealTables(sql);
  const here = await store.look(tenantId);
  const s = await sql.first<{ unopenable: number | null; engine_encrypted: number | null; engine_plain_left: number | null; engine_unopenable: number | null; engine_key_wrong: number | null }>(
    "SELECT unopenable, engine_encrypted, engine_plain_left, engine_unopenable, engine_key_wrong FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  const lately = (await sql.first<{ n: number }>("SELECT COUNT(DISTINCT detail_json) AS n FROM security_events WHERE tenant_id = ? AND at >= ? AND kind IN ('sealed.unopenable', 'sealed.downgrade_refused') AND detail_json LIKE '%\"table\":\"files\"%'",
    [tenantId, new Date(o.now.getTime() - LATELY_MS).toISOString()]))?.n ?? 0;
  const counted = !o.engine || (s?.engine_plain_left ?? null) !== null;
  const waiting = counted ? here.waiting + (o.engine ? s!.engine_plain_left! : 0) : null;
  const unopenable = Math.max((s?.unopenable ?? 0) + (s?.engine_unopenable ?? 0), lately);
  const is = (state: FilesAtRest["state"]): FilesAtRest => ({ state, waiting, unopenable });
  const key = await keyNow(sql, tenantId, here.takesPlain);
  if (key === "away" || s?.engine_key_wrong) return is("key_missing");
  if (unopenable > 0) return is("unopenable");
  if (key === "none") return is("off");
  if (waiting !== 0) return is("partly");
  return is(here.files || s?.engine_encrypted ? "encrypted" : "none");
}
