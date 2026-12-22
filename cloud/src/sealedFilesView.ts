// What the portal's Security page says about the company's files at rest (22 Dec 2026): read from what the store, the
// daily job and the engine last recorded (./sealedFiles.ts, ./engine/fileKey.ts), never a fixed claim. "encrypted" only
// when nothing plain is left anywhere and a plain file is refused from now on.
import { canSealFor, fileSealTables } from "./sealedFiles.js";
import type { Sql } from "./store.js";

export interface FilesAtRest {
  /**
   * encrypted   every file is, and a plain one is refused;
   * partly      new files are; older ones are being encrypted (`waiting`, null while not counted yet);
   * none        no file yet: the first one will be;
   * unopenable  some did not open lately: they are not used, shown or paid on;
   * off         this deployment has no sealing key: files are stored as they are.
   */
  state: "encrypted" | "partly" | "none" | "unopenable" | "off";
  waiting: number | null;
  unopenable: number;
}

/** How long a file that did not open is shown after its security event. */
const LATELY_MS = 7 * 86_400_000;

export async function filesAtRest(sql: Sql, tenantId: string, o: { engine: boolean; now: Date }): Promise<FilesAtRest> {
  await fileSealTables(sql);
  const s = await sql.first<{ plain_refused_at: string | null; plain_left: number | null; unopenable: number | null; engine_encrypted: number | null; engine_plain_left: number | null; engine_unopenable: number | null }>(
    "SELECT plain_refused_at, plain_left, unopenable, engine_encrypted, engine_plain_left, engine_unopenable FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]);
  const sealed = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM sealed_files WHERE tenant_id = ?", [tenantId]))?.n ?? 0;
  const lately = (await sql.first<{ n: number }>("SELECT COUNT(DISTINCT detail_json) AS n FROM security_events WHERE tenant_id = ? AND at >= ? AND kind IN ('sealed.unopenable', 'sealed.downgrade_refused') AND detail_json LIKE '%\"table\":\"files\"%'",
    [tenantId, new Date(o.now.getTime() - LATELY_MS).toISOString()]))?.n ?? 0;
  const unopenable = Math.max((s?.unopenable ?? 0) + (s?.engine_unopenable ?? 0), lately);
  const waiting = s === null || s.plain_left === null || (o.engine && s.engine_plain_left === null) ? null : s.plain_left + (s.engine_plain_left ?? 0);
  if (unopenable > 0) return { state: "unopenable", waiting, unopenable };
  if (!(await canSealFor(tenantId))) return { state: sealed || s?.engine_encrypted ? "unopenable" : "off", waiting, unopenable };
  if (!s && !sealed) return { state: "none", waiting: null, unopenable };
  return { state: waiting === 0 && s?.plain_refused_at ? "encrypted" : "partly", waiting, unopenable };
}
