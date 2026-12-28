// Staged exports (go-live): a company's export built into the document store (R2) in parts, not returned in one
// response a Worker could not hold for a large company. Each part is one table's rows, at most `partRows` of them, as
// JSON with its SHA-256; a manifest lists the parts. The owner fetches the manifest and the parts with signed links that
// hold for 15 minutes, are good once and need no key. One export at a time per company, a size limit, kept a day, and
// every export and download recorded in the security events.
//
// Where a link's signature travels (ASVS V8.3.1, V13.1.3): a program sends it in the x-purser-export-link header to a
// URL that carries nothing secret (manifest_link, and each part's link). A browser cannot add a header to a download, so
// the same signature may also come in the query (manifest_url, each part's url): that form is the trade-off for a
// download a person clicks, and it is bounded: good once (its nonce is spent at the first download), for 15 minutes,
// for one part of one export of one company; the cloud logs the route, never the query; pages send no Referer.
//
// The manifest is signed (12 Dec 2026; docs/security/post-quantum.md): Ed25519 AND ML-DSA-65 by the company's export
// key (./pqSigning.ts), both over its canonical JSON (src/crypto/cloudExportManifest.ts), the parts' SHA-256 inside it;
// npm run verify-cloud-export checks it and refuses one with either signature stripped. A cloud without the signing
// secret still makes the export (the company's right to its data does not wait on a key), labelled unsigned: the
// manifest names no signer, and the security event says sig_scheme "none".

import { dropAdoptions } from "./cardOwnership.js";
import { oncePerDb } from "./oncePerDb.js";
import { signManifest } from "../../src/crypto/cloudExportManifest.js";
import { hmacB64u, hmacValid, randomToken, sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { companySigner } from "./pqSigning.js";
import { EXPORT_EXTRA_TABLES, SECRET_COLUMNS, exportExtraRows } from "./privacy.js";
import { exportOpened, nothingUnopened, type Unopened } from "./sealedContent.js";
import { keyIsAway } from "./sealedFields.js";
import { FileKeyAway } from "./sealedFiles.js";
import { dlpCount, dlpExportRow, dlpFindings, type DlpFinding } from "../../src/lib/dlp.js";
import type { Blobs, Sql } from "./store.js";
import { TENANT_TABLES, TenantDb, WriteConflict } from "./tenant.js";

export const EXPORT_FORMAT = "purser-cloud-export/v3-staged";
export const EXPORT_KEEP_HOURS = 24;
export const LINK_MINUTES = 15;
/**
 * A build that has not finished after this long is taken as dead (its Worker stopped): it no longer blocks the next. A
 * proof of a period is made part by part, so its time counts from its last part (`last` in its state), and its day ends it.
 */
const BUILD_MINUTES = 15;
export const DEFAULT_PART_ROWS = 2000;
export const DEFAULT_MAX_BYTES = 512 * 1024 * 1024;

export class ExportRefused extends Error {
  constructor(readonly status: 403 | 404 | 409 | 413, message: string) { super(message); }
}

export interface Part { table: string; n: number; rows: number; bytes: number; sha256: string }
interface ExportRow { id: string; status: string; created_at: string; expires_at: string; created_by: string; parts_json: string; bytes: number; downloaded_at: string | null }

const prefix = (tenantId: string, id: string) => `exports/${tenantId}/${id}/`;
/** "Proof of a period" (./proofPeriod.ts) keeps its rows here too: no export of the company's data, so never answered as one. */
const isProof = (id: string): boolean => id.startsWith("xp_");
const partKey = (tenantId: string, id: string, name: string) => `${prefix(tenantId, id)}${name}.json`;
const enc = new TextEncoder();

async function removeParts(blobs: Blobs, tenantId: string, id: string): Promise<void> {
  for (const k of await blobs.list(prefix(tenantId, id))) await blobs.delete(k);
}

/** Exports past their day (and builds that died) lose their parts; their status says so. Every company or one. */
export async function sweepExports(sql: Sql, blobs: Blobs, now: Date, tenantId?: string): Promise<number> {
  const iso = now.toISOString();
  // Spent links past their 15 minutes need no record: their signature has expired anyway.
  await linksTable(sql);
  await sql.run("DELETE FROM export_links_used WHERE expires_at <= ?", [new Date(now.getTime() - 60_000).toISOString()]);
  // An export built while another company's card stood in this one's records ends here (24 Dec 2026).
  await dropAdoptions(sql);
  const stale = new Date(now.getTime() - BUILD_MINUTES * 60_000).toISOString();
  const rows = await sql.all<{ tenant_id: string; id: string; status: string; expires_at: string; state: string | null }>(
    `SELECT tenant_id, id, status, expires_at, CASE WHEN status = 'building' THEN parts_json END AS state FROM exports WHERE ((status = 'ready' AND expires_at <= ?) OR (status = 'building' AND created_at <= ?))${tenantId ? " AND tenant_id = ?" : ""}`,
    tenantId ? [iso, stale, tenantId] : [iso, stale]);
  let swept = 0;
  for (const r of rows) {
    if (r.status === "building" && isProof(r.id) && r.expires_at > iso && String((JSON.parse(r.state ?? "{}") as { last?: unknown }).last ?? "") > stale) continue;
    await removeParts(blobs, r.tenant_id, r.id);
    await sql.run("UPDATE exports SET status = ? WHERE tenant_id = ? AND id = ? AND status = ?", [r.status === "ready" ? "expired" : "failed", r.tenant_id, r.id, r.status]);
    swept++;
  }
  return swept;
}

function event(t: TenantDb, at: string, kind: string, actor: string, detail: Record<string, unknown>) {
  return t.insert("security_events", { id: `se_${at}_${randomToken(6).replace(/[^A-Za-z0-9]/g, "x")}`, at, kind, actor, detail_json: JSON.stringify(detail) });
}

/**
 * Build a company's export into the store. Refused while another is open, over the size limit, and while the key to the
 * company's papers is away (nothing is left, and it is marked failed): an export is never ready with papers missing that
 * the key's return would open. Whatever else ends it (the database, the store) leaves nothing either: it is marked
 * failed at once, so that a new one can be made, and the reason is passed on. A paper that is itself broken leaves as
 * null, counted and named in `does_not_open`: in the signed manifest, the answer and the security event.
 */
export async function stageExport(sql: Sql, blobs: Blobs, tenantId: string, by: string, now: Date, opts: { partRows?: number; maxBytes?: number; incidentWords?: boolean } = {}): Promise<{ id: string; expires_at: string; parts: Part[]; bytes: number; sig_scheme: string; does_not_open: Unopened }> {
  const t = new TenantDb(sql, tenantId);
  await sweepExports(sql, blobs, now, tenantId);
  const iso = now.toISOString();
  const id = `x_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`;
  const expires_at = new Date(now.getTime() + EXPORT_KEEP_HOURS * 3_600_000).toISOString();
  // The guard goes first and is checked at commit: no other export is open (ready and unexpired, or still building).
  const guard = {
    sql: `INSERT INTO push_log (tenant_id, id, by_key, at) VALUES (?, ?, (SELECT 'no-open-export' WHERE (SELECT COUNT(*) FROM exports
        WHERE tenant_id = ? AND id NOT LIKE 'xp%' AND ((status = 'ready' AND expires_at > ?) OR (status = 'building' AND created_at > ?))) = 0), ?)`,
    params: [tenantId, `xg_${iso}_${crypto.randomUUID()}`, tenantId, iso, new Date(now.getTime() - BUILD_MINUTES * 60_000).toISOString(), iso],
  };
  try {
    await t.apply([guard, t.insert("exports", { id, status: "building", created_at: iso, expires_at, created_by: by, parts_json: "[]", bytes: 0, downloaded_at: null })]);
  } catch (e) {
    if (e instanceof WriteConflict) {
      const open = await t.select<{ id: string }>("exports", { status: { in: ["ready", "building"] } }, { order: ["created_at"], desc: true }).then((l) => l.filter((x) => !isProof(x.id)));
      throw new ExportRefused(409, `an export of this company is already open${open[0] ? ` (${open[0].id}: GET /v1/export/staged/${open[0].id} gives fresh links)` : ""}; wait until it expires, a day after it was made`);
    }
    throw e;
  }
  const partRows = Math.max(1, Math.floor(opts.partRows ?? DEFAULT_PART_ROWS));
  const maxBytes = opts.maxBytes ?? DEFAULT_MAX_BYTES;
  const parts: Part[] = [];
  // What leaves as recorded and holds a card number or a credential: named for the owner in the manifest and the event, never the value.
  const found = new Map<string, DlpFinding>();
  let total = 0;
  const not = nothingUnopened();
  const signer = companySigner(tenantId, "exportManifest");
  const tooLarge = () => new ExportRefused(413, `the export is larger than ${maxBytes} bytes; nothing was kept`);
  /** Its parts first: while one could not be removed the status stands, and the sweep tries again. Never over the status an erasure gave it. */
  const drop = async () => {
    await removeParts(blobs, tenantId, id);
    await t.change(t.update("exports", { id, status: { in: ["building", "ready"] } }, { status: "failed" }));
  };
  // Every read of a paper and every write of a part may need a key; one that is away ends the export here.
  try {
    // One table in memory at a time, written in parts; secrets stay out, as in GET /v1/export. Then the company's records
    // outside TenantDb (./privacy.ts EXPORT_EXTRA_TABLES, 21 Dec 2026), each only when it was ever made.
    for (const table of [...TENANT_TABLES, ...EXPORT_EXTRA_TABLES]) {
      const secret = SECRET_COLUMNS[table];
      // P15-011: no credential of a known form or card number in the free-text columns no hash covers (../../src/lib/dlp.ts
      // EXPORT_DLP_COLUMNS); every chained or book column leaves byte for byte, so the export restores (./restore.ts).
      const raw = (TENANT_TABLES as readonly string[]).includes(table) ? await t.select<Record<string, unknown>>(table as (typeof TENANT_TABLES)[number]) : await exportExtraRows(sql, tenantId, table as (typeof EXPORT_EXTRA_TABLES)[number], opts.incidentWords);
      const rows = (await exportOpened(sql, tenantId, table, raw, not)).map((r) => { const copy = { ...r }; if (secret) delete copy[secret]; const row = dlpExportRow(table, copy); dlpCount(found, table, row); return row; });
      for (let n = 0, i = 0; i < rows.length || n === 0; n++, i += partRows) {
        const slice = rows.slice(i, i + partRows);
        const bytes = enc.encode(JSON.stringify(slice));
        total += bytes.byteLength;
        if (total > maxBytes) throw tooLarge();
        await blobs.put(partKey(tenantId, id, `${table}-${n}`), bytes, { kind: "export" });
        parts.push({ table, n, rows: slice.length, bytes: bytes.byteLength, sha256: await sha256Hex(bytes) });
      }
    }
    const tenant = await sql.first("SELECT id, slug, name, created_at, closed_at, purge_after FROM tenants WHERE id = ?", [tenantId]);
    const docs = await t.select<{ sha256: string; filename: string; mime: string; size: number }>("documents", {}, { order: ["sha256"] });
    const unsigned = { format: EXPORT_FORMAT, tenant, export_id: id, created_at: iso, parts, does_not_open: not, data_loss_check: dlpFindings(found),
      documents_to_fetch: docs.map((d) => ({ sha256: d.sha256, filename: d.filename, mime: d.mime, size: d.size, path: `/v1/documents/${d.sha256}` })) };
    const manifest = signer ? signManifest(unsigned as Record<string, unknown>, signer) : unsigned;
    const mbytes = enc.encode(JSON.stringify(manifest));
    if (total + mbytes.byteLength > maxBytes) throw tooLarge();
    await blobs.put(partKey(tenantId, id, "manifest"), mbytes, { kind: "export" });
    total += mbytes.byteLength;
    const made = await t.change(t.update("exports", { id, status: "building" }, { status: "ready", parts_json: JSON.stringify(parts), bytes: total }));
    // A person was erased while this was built (red team 6): its rows may hold what was erased; nothing is kept.
    if (made !== 1) throw new ExportRefused(409, "a person's data was erased while the export was being built; nothing was kept, ask for a new export");
    await t.apply([event(t, iso, "export.staged", by, { export_id: id, parts: parts.length, bytes: total, expires_at, sig_scheme: signer ? signer.scheme : "none", ...(not.values ? { does_not_open: not } : {}), ...(signer ? { key_id: signer.key_id } : {}), ...(found.size ? { still_holds: dlpFindings(found).map((f) => `${f.table}.${f.column}: ${f.kind} (${f.rows})`).join(", ").slice(0, 500) } : {}) })]);
  } catch (e) {
    // Where even this fails (the database is away), the sweep does it once the build's time is over.
    try { await drop(); } catch (d) { logEvent("error", "export_not_dropped", { tenant: tenantId, export: id, error: d instanceof Error ? d.message.slice(0, 200) : "unknown" }); }
    if (!keyIsAway(e) && !(e instanceof FileKeyAway)) throw e;
    throw new ExportRefused(409, "the key to this company's papers is not available now, so the export would miss them; nothing was kept: ask again once the key is back (GET /v1/export?incomplete=accept gives what opens now)");
  }
  return { id, expires_at, parts, bytes: total, sig_scheme: signer ? signer.scheme : "none", does_not_open: not };
}

const signed = (tenantId: string, id: string, part: string, exp: number, nonce: string) => `export|${tenantId}|${id}|${part}|${exp}|${nonce}`;
/** The header a program sends a link's signature in, to the link's bare URL. */
export const EXPORT_LINK_HEADER = "x-purser-export-link";

/** Spent links (their nonce), until they would have expired anyway: one row per download (cloud/migrations/0007_export_links.sql). */
export const EXPORT_LINKS_SCHEMA = "CREATE TABLE IF NOT EXISTS export_links_used (nonce TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, used_at TEXT NOT NULL, expires_at TEXT NOT NULL)";
const linksTable = oncePerDb([EXPORT_LINKS_SCHEMA]);

export interface SignedLink {
  /** For a browser: the bare URL with the signature in its query (good once, 15 minutes). */
  url: string;
  /** For a program: the bare URL (nothing secret in it) and the header to send the signature in. */
  link: { url: string; header: string; value: string };
  expires_at: string;
}

/** A link to one part (or "manifest") that holds for 15 minutes, is good once, and fits only that part of that export of that company. */
export async function signedLink(origin: string, secret: string, tenantId: string, id: string, part: string, now: Date): Promise<SignedLink> {
  const exp = Math.floor(now.getTime() / 1000) + LINK_MINUTES * 60;
  const n = randomToken(12).replace(/[^A-Za-z0-9]/g, "x");
  const sig = await hmacB64u(secret, signed(tenantId, id, part, exp, n));
  const bare = `${origin}/v1/export/download/${id}/${part}`;
  const q = new URLSearchParams({ t: tenantId, exp: String(exp), n, sig }).toString();
  return { url: `${bare}?${q}`, link: { url: bare, header: EXPORT_LINK_HEADER, value: q }, expires_at: new Date(exp * 1000).toISOString() };
}

/** The export's state for its company, with fresh links while it is ready; an expired one is swept first. */
export async function exportStatus(sql: Sql, blobs: Blobs, origin: string, secret: string, tenantId: string, id: string, now: Date, byKey = false): Promise<Record<string, unknown>> {
  await sweepExports(sql, blobs, now, tenantId);
  const row = isProof(id) ? null : await new TenantDb(sql, tenantId).one<ExportRow>("exports", { id });
  if (!row) throw new ExportRefused(404, "no export");
  // A person's export holds the words of the record of data breaches, which no key reads (./incidents.ts): no link to it either.
  if (byKey && !(await new TenantDb(sql, tenantId).one("api_keys", { id: row.created_by }))) throw new ExportRefused(403, "a signed-in person made this export: a key gets no link to it. Make one with the key once this one has expired");
  const out: Record<string, unknown> = { id, status: row.status, created_at: row.created_at, expires_at: row.expires_at, bytes: row.bytes, parts: (JSON.parse(row.parts_json) as Part[]).length, downloaded_at: row.downloaded_at };
  if (row.status === "ready") {
    const l = await signedLink(origin, secret, tenantId, id, "manifest", now);
    out.manifest_url = l.url;
    out.manifest_link = l.link;
    out.link_expires_at = l.expires_at;
  }
  return out;
}

/** The zip of a ready file, part after part, for its one-use link (download, below). Null: a part is gone. */
async function proofBytes(blobs: Blobs, tenantId: string, row: { id: string; parts_json: string }): Promise<{ body: ReadableStream<Uint8Array>; name: string } | null> {
  const s = JSON.parse(row.parts_json) as { parts: string[]; period: string };
  const keys = s.parts.map((p) => partKey(tenantId, row.id, p));
  const first = await blobs.get(keys[0]!);
  if (!first) return null;
  let n = 0;
  return { name: `purser-proof-${s.period}.zip`, body: new ReadableStream<Uint8Array>({ async pull(ctl) {
    const b = n === 0 ? first : await blobs.get(keys[n]!);
    // A part that is gone breaks the download off: a zip cut short never looks whole.
    if (!b) return ctl.error(new Error("a part of the file is gone"));
    ctl.enqueue(new Uint8Array(b));
    if (++n === keys.length) ctl.close();
  } }) };
}

/**
 * A signed download: the link (from the x-purser-export-link header, else the query) must be unchanged, unexpired and
 * unused, and the export ready. The manifest comes with a fresh link per part (same 15 minutes); fetching it is
 * recorded as a download.
 */
export async function download(sql: Sql, blobs: Blobs, origin: string, secret: string, id: string, part: string, query: URLSearchParams, now: Date, header: string | null = null): Promise<{ status: number; body: Uint8Array | string | ReadableStream<Uint8Array>; json: boolean; zip?: string }> {
  const q = header !== null ? new URLSearchParams(header.slice(0, 600)) : query;
  const tenantId = q.get("t") ?? "";
  const exp = Number(q.get("exp") ?? "");
  const nonce = q.get("n") ?? "";
  const sig = q.get("sig") ?? "";
  const refused = { status: 403, body: JSON.stringify({ error: "this link is not valid or has expired; ask for a fresh one (GET /v1/export/staged/{id})", code: "forbidden" }), json: true };
  if (!/^t_[A-Za-z0-9_-]{6,64}$/.test(tenantId) || !Number.isSafeInteger(exp) || !/^[A-Za-z0-9]{16}$/.test(nonce) || !sig) return refused;
  if (exp * 1000 <= now.getTime() || exp * 1000 > now.getTime() + (LINK_MINUTES + 1) * 60_000) return refused;
  if (!(await hmacValid(secret, signed(tenantId, id, part, exp, nonce), sig))) return refused;
  // A closed company's access has ended, its links with it.
  const company = await sql.first<{ closed_at: string | null }>("SELECT closed_at FROM tenants WHERE id = ?", [tenantId]);
  if (!company || company.closed_at) return refused;
  await dropAdoptions(sql);
  const t = new TenantDb(sql, tenantId);
  const row = await t.one<ExportRow>("exports", { id });
  // Whoever made it has no access any more (28 Dec 2026): their links end with it. A name of neither kind is Purser's own.
  if (row) {
    const iso = now.toISOString(), person = await t.one<{ erased_at: string | null; role: string }>("users", { id: row.created_by });
    const key = person ? null : await t.one<{ revoked_at: string | null; expires_at: string | null }>("api_keys", { id: row.created_by });
    if (person ? person.erased_at || (await t.one<{ deactivated_at: string | null }>("people_access", { user_id: row.created_by }))?.deactivated_at || person.role !== "owner" : key && (key.revoked_at || (key.expires_at && key.expires_at <= iso))) return refused;
  }
  if (!row || row.status !== "ready" || row.expires_at <= now.toISOString()) return { status: 404, body: JSON.stringify({ error: "no such export (it may have expired)", code: "not_found" }), json: true };
  // "Proof of a period" is one zip; its parts and the state beside them are never given one by one.
  const zip = isProof(id) && part === "zip" ? await proofBytes(blobs, tenantId, row) : null;
  const bytes = zip ? new Uint8Array() : isProof(id) ? null : await blobs.get(partKey(tenantId, id, part));
  if (!bytes) return { status: 404, body: JSON.stringify({ error: "no such part", code: "not_found" }), json: true };
  // Good once: the first download spends the link's nonce; a copy of the link (from a history, a log) is refused.
  await linksTable(sql);
  const spent = await sql.run("INSERT INTO export_links_used (nonce, tenant_id, used_at, expires_at) VALUES (?, ?, ?, ?) ON CONFLICT(nonce) DO NOTHING", [nonce, tenantId, now.toISOString(), new Date(exp * 1000).toISOString()]);
  if (spent.changes !== 1) return { status: 403, body: JSON.stringify({ error: "this link was used already; each link is good once: ask for a fresh one (GET /v1/export/staged/{id})", code: "forbidden" }), json: true };
  // Every part fetched is on record for the owners (red team 6: only the manifest was), with the part it was.
  if (part !== "manifest") {
    await t.apply([event(t, now.toISOString(), "export.part_downloaded", "signed link", { export_id: id, part })]);
    if (zip) return { status: 200, body: zip.body, json: false, zip: zip.name };
    return { status: 200, body: bytes, json: true };
  }
  const manifest = JSON.parse(new TextDecoder().decode(bytes)) as { parts: (Part & { url?: string; link?: SignedLink["link"] })[] };
  for (const p of manifest.parts) { const l = await signedLink(origin, secret, tenantId, id, `${p.table}-${p.n}`, now); p.url = l.url; p.link = l.link; }
  const iso = now.toISOString();
  await t.apply([t.update("exports", { id }, { downloaded_at: iso }), event(t, iso, "export.downloaded", "signed link", { export_id: id })]);
  return { status: 200, body: JSON.stringify(manifest), json: true };
}

/**
 * After an erasure (red team 6): the company's open exports hold the erased person's data as it was, so they end now.
 * Their status is set in the erasure's own write (src/privacy.ts); here their parts leave the store.
 */
export async function purgeEndedExportParts(sql: Sql, blobs: Blobs, tenantId: string): Promise<number> {
  const rows = await new TenantDb(sql, tenantId).select<{ id: string }>("exports", { status: { in: ["expired", "failed"] } });
  for (const r of rows) await removeParts(blobs, tenantId, r.id);
  return rows.length;
}
