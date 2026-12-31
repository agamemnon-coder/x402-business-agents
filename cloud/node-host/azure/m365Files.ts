// A paid invoice, its proof and the month's workbook, filed in one folder an owner chose in OneDrive or SharePoint (./m365.ts):
//   <the folder>/2026/12/2026-12-29 Bergtex Textil GmbH 2026-0114 AP-1001.pdf
//                                                                    ... AP-1001 proof.pdf
//                        Purser 2026-12.xlsx
// The proof is the payment's dossier (src/dossier/pdf.ts): the terms, who signed them, the checks and what the bank answered.
//
// Nothing of somebody else's is overwritten. An invoice and its proof are written once, only under a name that is free, and never
// again. The workbook is replaced while Purser was the last to write it; once a person changed it, it is theirs, and Purser goes
// on in a file beside it. Nothing is deleted, moved or read back.
//   https://learn.microsoft.com/en-us/graph/api/driveitem-put-content and .../resources/driveitem (conflictBehavior), read 29 Dec 2026
import { z } from "zod";
import { clean } from "../../../src/workplace/http.js";
import { ConnectRefused } from "../../src/connect.js";
import { sha256Hex } from "../../src/crypto.js";
import type { EngineApi } from "../../src/engine/api.js";
import { dayStart, localDay, localMonth } from "../../src/localDay.js";
import type { OwnerNoticeEnv } from "../../src/ownerNotice.js";
import type { Blobs, Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { GraphRefused, idIn, type Call, type Graph } from "./m365Graph.js";
import { HOURLY_TRIES, tellMissed, TO_TELL, type ToTell } from "./m365Told.js";
import { say } from "./m365Words.js";
import { monthWorkbook } from "./m365Workbook.js";

export const FILE_TABLES = [
  "CREATE TABLE IF NOT EXISTS m365_places (tenant_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('onedrive', 'sharepoint')), drive_id TEXT NOT NULL, item_id TEXT NOT NULL, name TEXT NOT NULL, web_url TEXT, since TEXT NOT NULL, chosen_by TEXT NOT NULL) WITHOUT ROWID",
  // `what`: AP-1001|invoice, AP-1001|proof or month|2026-12. `writing`: begun, and perhaps done.
  // `place`: the drive and the folder in it, so another folder begins with nothing in it.
  `CREATE TABLE IF NOT EXISTS m365_files (tenant_id TEXT NOT NULL, place TEXT NOT NULL, what TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('writing', 'there', 'none', 'stuck')), name TEXT NOT NULL, item_id TEXT, ctag TEXT, sha256 TEXT,
    tries INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, why TEXT, ${TO_TELL}, at TEXT NOT NULL, PRIMARY KEY (tenant_id, place, what)) WITHOUT ROWID`,
];

const MINUTE = 60_000, FILES_A_RUN = 20, PAGE = 500, MOST_TRIES = 12, MOST_NAMES = 9;
const By = z.object({ application: z.object({ id: z.string().max(100).nullish() }).nullish() }).nullish();
const Item = z.object({ id: z.string().max(1024), name: z.string().max(1024).nullish(), webUrl: z.string().max(4096).nullish(), eTag: z.string().max(512).nullish(), cTag: z.string().max(512).nullish(), folder: z.object({}).nullish(),
  parentReference: z.object({ driveId: z.string().max(1024).nullish() }).nullish(), createdBy: By, lastModifiedBy: By });
type Item = z.infer<typeof Item>;
const Site = z.object({ id: z.string().max(1024) });
const Drives = z.object({ value: z.array(z.object({ id: z.string().max(1024), webUrl: z.string().max(4096).nullish() })).max(1000) });
const WANTED = "$select=id,name,webUrl,eTag,cTag,folder,parentReference,createdBy,lastModifiedBy";

interface Place { tenant_id: string; kind: "onedrive" | "sharepoint"; drive_id: string; item_id: string; name: string; web_url: string | null; since: string }
const placeOf = (p: Pick<Place, "drive_id" | "item_id">): string => `${p.drive_id} ${p.item_id}`;
interface FileRow { state: "writing" | "there" | "none" | "stuck"; name: string; item_id: string | null; ctag: string | null; sha256: string | null; tries: number; next_at: number }
export interface FilesView { kind: "onedrive" | "sharepoint" | null; folder: string | null; web_url: string | null; filed: number; stuck: number; why: string[]; /** When the last file was written there, and the last workbook of a month. */ last_at: string | null; book_at: string | null }

/**
 * A name OneDrive and SharePoint take, out of words that are the supplier's: letters, digits and . , & ( ) _ - and single blanks,
 * nothing that points elsewhere or turns the reading direction. Never empty, never only dots, never a name of Windows' own.
 */
export function fileWords(s: string, most: number): string {
  const t = [...s.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}.,&()_-]+/gu, " ").replace(/\.{2,}/g, ".").trim()].slice(0, most).join("").replace(/^[\s.,_-]+|[\s.,_-]+$/g, "");
  return /^(?:con|prn|aux|nul|com\d|lpt\d|desktop\.ini|\.lock)$/i.test(t) || /_vti_/i.test(t) ? "" : t;
}

/** What is meant by an address copied from the browser while a SharePoint folder is open; null when it is none. */
export function sharePointFolder(link: string): { host: string; site: string; path: string } | null {
  let u: URL;
  try { u = new URL(link.trim()); } catch { return null; }
  // A personal OneDrive (…-my.sharepoint.com) is the other choice.
  if (u.protocol !== "https:" || u.port || u.username || !/^[a-z0-9][a-z0-9-]{0,62}\.sharepoint\.com$/.test(u.hostname) || /-my\.sharepoint\.com$/.test(u.hostname)) return null;
  let full: string;
  // While a folder is open the page's own address is a form's, and the folder stands in ?id= (or RootFolder).
  try { full = u.searchParams.get("id") ?? u.searchParams.get("RootFolder") ?? decodeURIComponent(u.pathname).replace(/\/Forms\/[^/]+\.aspx$/i, ""); } catch { return null; }
  // A sharing link (/:f:/s/…) names nothing that can be read from it.
  const m = /^\/(sites|teams)\/([^/:]{1,128})(\/.+)?$/.exec(full);
  if (!m || full.length > 1000 || full.split("/").some((p) => p === "." || p === "..") || /[\p{Cc}\p{Cf}\\:*?"<>|]/u.test(full) || /\.aspx$/i.test(full)) return null;
  return { host: u.hostname, site: `/${m[1]!}/${m[2]!}`, path: (m[3] ?? "").replace(/\/+$/, "") };
}
const path = (p: string): string => p.split("/").filter(Boolean).map(encodeURIComponent).join("/");

/** What the filing asks of Graph. In a run each write asks first whether it still may (`during`). */
type Asks = Pick<Graph, "json">;
/** Whether the company's connection still has the right this kind of folder needs. */
type Stands = (kind: Place["kind"]) => Promise<boolean>;
/** An owner stopped it, chose another folder or disconnected while a run was under way: the run ends there, and no file is to blame. */
class NoMore extends Error {}

export interface FilesDeps { sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi; now: () => Date; /** Purser's application in Entra: a file it wrote last says so. */ clientId: string; /** How the owners hear that a file was not written. */ tell: OwnerNoticeEnv }

export class FilesOut {
  constructor(private readonly d: FilesDeps) {}

  private place(tenantId: string): Promise<Place | null> { return this.d.sql.first<Place>("SELECT * FROM m365_places WHERE tenant_id = ?", [tenantId]); }
  private row(p: Place, what: string): Promise<FileRow | null> { return this.d.sql.first<FileRow>("SELECT state, name, item_id, ctag, sha256, tries, next_at FROM m365_files WHERE tenant_id = ? AND place = ? AND what = ?", [p.tenant_id, placeOf(p), what]); }
  private async keep(p: Place, what: string, r: Partial<FileRow> & { state: FileRow["state"]; name: string; why?: string | null; to_tell?: ToTell | null }): Promise<void> {
    await this.d.sql.run(`INSERT INTO m365_files (tenant_id, place, what, state, name, item_id, ctag, sha256, tries, next_at, why, to_tell, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id, place, what) DO UPDATE SET state = excluded.state, name = excluded.name, item_id = excluded.item_id, ctag = excluded.ctag, sha256 = excluded.sha256, tries = excluded.tries, next_at = excluded.next_at, why = excluded.why, to_tell = COALESCE(excluded.to_tell, m365_files.to_tell), at = excluded.at`,
      [p.tenant_id, placeOf(p), what, r.state, r.name, r.item_id ?? null, r.ctag ?? null, r.sha256 ?? null, r.tries ?? 0, r.next_at ?? 0, r.why?.slice(0, 200) ?? null, r.to_tell ?? null, this.d.now().toISOString()]);
  }

  async view(tenantId: string): Promise<FilesView> {
    const p = await this.place(tenantId);
    if (!p) return { kind: null, folder: null, web_url: null, filed: 0, stuck: 0, why: [], last_at: null, book_at: null };
    const rows = await this.d.sql.all<{ state: string; why: string | null; n: number }>("SELECT state, why, COUNT(*) AS n FROM m365_files WHERE tenant_id = ? AND place = ? GROUP BY state, why ORDER BY n DESC", [tenantId, placeOf(p)]);
    const last = await this.d.sql.first<{ at: string | null; book: string | null }>("SELECT MAX(at) AS at, MAX(CASE WHEN what LIKE 'month|%' THEN at END) AS book FROM m365_files WHERE tenant_id = ? AND place = ? AND state = 'there'", [tenantId, placeOf(p)]);
    const count = (s: string) => rows.filter((r) => r.state === s).reduce((n, r) => n + r.n, 0);
    return { kind: p.kind, folder: p.name, web_url: p.web_url, filed: count("there"), stuck: count("stuck"), why: rows.flatMap((r) => (r.state === "stuck" && r.why ? [r.why] : [])).slice(0, 3), last_at: last?.at ?? null, book_at: last?.book ?? null };
  }

  /** Purser's own folder in the OneDrive of whoever connected: the only place there it can see. Microsoft makes it at the first call. */
  async chooseOneDrive(tenantId: string, g: Graph, by: string): Promise<void> {
    const item = await g.json(`/me/drive/special/approot?${WANTED}`, Item);
    await this.choose(tenantId, g, "onedrive", item.parentReference?.driveId ?? "", item, by);
  }
  /** A folder of a SharePoint site whose administrator let Purser in. */
  async chooseSharePoint(tenantId: string, g: Graph, link: string, by: string): Promise<void> {
    const at = sharePointFolder(link);
    if (!at) throw new ConnectRefused(400, say("not_a_link"));
    const site = await g.json(`/sites/${at.host}:${at.site.split("/").map(encodeURIComponent).join("/")}?$select=id`, Site);
    const as = `https://${at.host}${at.site}${at.path}`, full = as.toLowerCase();
    const under = (webUrl: string | null | undefined): string => { try { return decodeURIComponent(webUrl ?? "").toLowerCase().replace(/\/+$/, ""); } catch { return ""; } };
    const drive = (await g.json(`/sites/${idIn(site.id)}/drives?$select=id,webUrl`, Drives)).value.map((x) => ({ id: x.id, at: under(x.webUrl) })).filter((x) => x.at && (full === x.at || full.startsWith(`${x.at}/`))).sort((a, b) => b.at.length - a.at.length)[0];
    if (!drive) throw new ConnectRefused(404, say("no_library"));
    const rest = path((as.length === full.length ? as : full).slice(drive.at.length));
    await this.choose(tenantId, g, "sharepoint", drive.id, await g.json(`/drives/${idIn(drive.id)}/root${rest ? `:/${rest}` : ""}?${WANTED}`, Item), by);
  }
  private async choose(tenantId: string, g: Graph, kind: Place["kind"], driveId: string, item: Item, by: string): Promise<void> {
    if (!driveId || !item.folder) throw new ConnectRefused(409, say("no_place"));
    const now = this.d.now(), month = localMonth(now.toISOString());
    // A folder it may not write in is said now, to the person who chose it, and not found out at the first payment.
    await this.folder(g, driveId, item.id, month.slice(0, 4));
    const web = item.webUrl && /^https:\/\/[a-z0-9.-]+\.sharepoint\.com\//.test(item.webUrl) ? item.webUrl : null;
    const place = placeOf({ drive_id: driveId, item_id: item.id });
    // From the first of this month: a month that a bookkeeper gets is whole.
    await this.d.sql.batch([{ sql: `INSERT INTO m365_places (tenant_id, kind, drive_id, item_id, name, web_url, since, chosen_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (tenant_id) DO UPDATE SET kind = excluded.kind, drive_id = excluded.drive_id, item_id = excluded.item_id, name = excluded.name, web_url = excluded.web_url, since = excluded.since, chosen_by = excluded.chosen_by`,
      params: [tenantId, kind, driveId, item.id, clean(item.name, 200) || "Purser", web, `${month}-01`, by] },
    // What was given up there gets another chance: begun, so one that was written after all is found; or from the first name, where each was taken.
    { sql: "DELETE FROM m365_files WHERE tenant_id = ? AND place = ? AND state = 'stuck' AND why = ?", params: [tenantId, place, say("file_names")] },
    { sql: "UPDATE m365_files SET state = 'writing', tries = 0, next_at = 0, why = NULL, to_tell = NULL WHERE tenant_id = ? AND place = ? AND state = 'stuck'", params: [tenantId, place] }]);
  }
  /** Nothing more is written, by a run under way either; only a file that is on its way to Microsoft in this moment arrives. What was written where stays known, also after disconnecting and for whoever connects next, so choosing the folder again writes nothing twice. */
  async stop(tenantId: string): Promise<void> { await this.d.sql.run("DELETE FROM m365_places WHERE tenant_id = ?", [tenantId]); }

  /**
   * One run's work in the folder that was chosen when it began. Its copy of that choice grows old, so before each invoice and each
   * workbook, and again in the moment before anything is written, it is asked whether the choice and the connection are still there.
   */
  private async during(tenantId: string, g: Graph, stands: Stands, run: (p: Place, g: Asks, go: () => Promise<void>) => Promise<void>): Promise<void> {
    const p = await this.place(tenantId);
    if (!p) return;
    const go = async (): Promise<void> => {
      const right = await stands(p.kind), is = await this.place(tenantId);
      if (!right || !is || placeOf(is) !== placeOf(p)) throw new NoMore();
    };
    const asks: Asks = { json: async <T>(at: string, schema: z.ZodType<T>, c?: Call): Promise<T> => { if ((c?.method ?? "GET") !== "GET") await go(); return g.json(at, schema, c); } };
    try { await run(p, asks, go); } catch (e) { if (!(e instanceof NoMore)) throw e; }
  }

  private async folder(g: Asks, driveId: string, parent: string, name: string): Promise<string> {
    const at = `/drives/${idIn(driveId)}/items/${idIn(parent)}`, find = () => g.json(`${at}:/${encodeURIComponent(name)}?${WANTED}`, Item);
    let item: Item | null = null;
    try { item = await find(); } catch (e) { if (!(e instanceof GraphRefused && e.kind === "not_found")) throw e; }
    if (!item) {
      try { item = await g.json(`${at}/children`, Item, { method: "POST", json: { name, folder: {}, "@microsoft.graph.conflictBehavior": "fail" } }); } catch (e) {
        if (!(e instanceof GraphRefused && e.kind === "taken")) throw e;
        item = await find();
      }
    }
    if (!item.folder) throw new GraphRefused("refused", 0, "a_file_has_this_name");
    return item.id;
  }
  private async month(g: Asks, p: Place, month: string): Promise<string> { return this.folder(g, p.drive_id, await this.folder(g, p.drive_id, p.item_id, month.slice(0, 4)), month.slice(5, 7)); }

  private ours(i: Item): boolean { return i.lastModifiedBy?.application?.id?.toLowerCase() === this.d.clientId; }

  /** A new file, only under a free name: "x.pdf", else "x (2).pdf". One this program began and could not note is found again, not written twice. */
  private async writeNew(g: Asks, p: Place, folder: string, what: string, stem: string, ext: string, bytes: Uint8Array, mime: string, from: { was: FileRow | null; first?: number }): Promise<void> {
    const at = `/drives/${idIn(p.drive_id)}/items/${idIn(folder)}`, sha256 = await sha256Hex(bytes);
    for (let n = from.first ?? 1; n <= MOST_NAMES; n++) {
      const name = `${stem}${n > 1 ? ` (${n})` : ""}.${ext}`, begun = from.was?.state === "writing" && from.was.name === name;
      if (!begun) await this.keep(p, what, { state: "writing", name, tries: from.was?.tries ?? 0 });
      try {
        const item = await g.json(`${at}:/${encodeURIComponent(name)}:/content?@microsoft.graph.conflictBehavior=fail`, Item, { method: "PUT", bytes, mime });
        return await this.keep(p, what, { state: "there", name, item_id: item.id, ctag: item.cTag ?? null, sha256 });
      } catch (e) {
        if (!(e instanceof GraphRefused && e.kind === "taken")) throw e;
        if (!begun) continue;
        const there = await g.json(`${at}:/${encodeURIComponent(name)}?${WANTED}`, Item);
        if (there.createdBy?.application?.id?.toLowerCase() === this.d.clientId && this.ours(there)) return await this.keep(p, what, { state: "there", name, item_id: there.id, ctag: there.cTag ?? null });
      }
    }
    await this.keep(p, what, { state: "stuck", name: `${stem}.${ext}`, why: say("file_names") });
  }

  /** What failed for one file is that file's; what the account or Microsoft as a whole refuses ends the run. */
  private async oneFile(p: Place, what: string, name: string, run: (was: FileRow | null) => Promise<void>): Promise<void> {
    const was = await this.row(p, what);
    if (was && (was.state === "there" || was.state === "none" || was.next_at > this.d.now().getTime())) return;
    if (was?.state === "stuck") return;
    try { await run(was); } catch (e) {
      if (e instanceof NoMore || e instanceof GraphRefused && (e.kind === "signed_out" || e.kind === "forbidden" || e.status === 429 || e.status === 0)) throw e;
      const now = await this.row(p, what), tries = (was?.tries ?? 0) + 1, why = say(e instanceof GraphRefused ? "file_refused" : "file_made");
      // A server error of Microsoft's passes: such a file is tried every hour, for two weeks more.
      const over = tries >= (e instanceof GraphRefused && e.status >= 500 ? MOST_TRIES + HOURLY_TRIES : MOST_TRIES);
      await this.keep(p, what, { ...(now ?? {}), name: now?.name ?? name, state: over ? "stuck" : now?.state ?? "writing", tries, next_at: this.d.now().getTime() + Math.min(2 ** tries, 60) * MINUTE, why, to_tell: over ? "given_up" : tries === MOST_TRIES ? "waits" : null });
    }
  }

  /** The invoices paid since the folder was chosen, with their proof. */
  paid(tenantId: string, g: Graph, stands: Stands): Promise<void> { return this.during(tenantId, g, stands, async (p, asks, go) => {
    try { await this.invoices(p, asks, go); } finally {
      const of = { table: "m365_files" as const, where: "place = ? AND state IN ('writing', 'stuck')", params: [placeOf(p)] };
      await tellMissed(this.d, tenantId, "m365.files_wait", of, ({ waits, given_up }) => { const n = waits + given_up; return { say: `Purser could not write ${n === 1 ? "a file" : `${n} files`} of paid invoices in the folder you chose at Microsoft, after ${MOST_TRIES} attempts.${waits ? " Microsoft itself has a disturbance: Purser tries again every hour, for two weeks." : ""}${given_up ? " Look whether that folder is full or closed to changes. Then choose it again in Purser (Connections, Microsoft 365), and it tries once more." : ""}\n\nNothing is lost: the invoice and its proof are in Purser.`, detail: { files: String(n) } }; }, this.d.now());
    }
  }); }
  private async invoices(p: Place, g: Asks, go: () => Promise<void>): Promise<void> {
    const tenantId = p.tenant_id, db = new TenantDb(this.d.sql, tenantId);
    type Paid = { id: string; vendor: string; invoice_no: string; doc_sha256: string | null; updated_at: string; body_json: string };
    // Only those with something left to do, a page at a time to the last one: a list with an end left out all that came after it (31 Dec 2026).
    const more = (after: Pick<Paid, "updated_at" | "id">): Promise<Paid[]> => this.d.sql.all<Paid>(`SELECT i.id, i.vendor, i.invoice_no, i.doc_sha256, i.updated_at, i.body_json FROM invoices i WHERE i.tenant_id = ? AND i.status = 'paid' AND i.updated_at >= ? AND (i.updated_at, i.id) > (?, ?)
      AND (SELECT COUNT(*) FROM m365_files f WHERE f.tenant_id = i.tenant_id AND f.place = ? AND f.what IN (i.id || '|invoice', i.id || '|proof') AND (f.state IN ('there', 'none', 'stuck') OR f.next_at > ?)) < 2 ORDER BY i.updated_at, i.id LIMIT ?`, [tenantId, dayStart(p.since), after.updated_at, after.id, placeOf(p), this.d.now().getTime(), PAGE]);
    let left = FILES_A_RUN;
    for (let rows = await more({ updated_at: "", id: "" }); rows.length; rows = rows.length < PAGE ? [] : await more(rows.at(-1)!)) for (const inv of rows) {
      const body = JSON.parse(inv.body_json) as { paid_at?: unknown };
      const day = localDay(typeof body.paid_at === "string" && /^\d{4}-\d{2}-\d{2}/.test(body.paid_at) ? body.paid_at : inv.updated_at).slice(0, 10);
      if (day < p.since) continue;
      if (left-- <= 0) return;
      await go();
      const folder = await this.month(g, p, day.slice(0, 7));
      const stem = [day, fileWords(inv.vendor, 60) || "supplier", fileWords(inv.invoice_no ?? "", 40), fileWords(inv.id, 40)].filter(Boolean).join(" ");
      await this.oneFile(p, `${inv.id}|invoice`, stem, async (was) => {
        const doc = inv.doc_sha256 ? await db.one<{ blob_key: string; mime: string }>("documents", { sha256: inv.doc_sha256 }) : null, bytes = doc && await this.d.blobs.get(doc.blob_key);
        // The very file the invoice was read from, or none: another one under its name would be worse than nothing.
        if (!doc || !bytes || await sha256Hex(bytes) !== inv.doc_sha256) return this.keep(p, `${inv.id}|invoice`, { state: "none", name: stem, why: "Purser does not hold the invoice's own file" });
        const ext = ({ "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "application/xml": "xml", "text/xml": "xml" } as Record<string, string>)[doc.mime];
        if (!ext) return this.keep(p, `${inv.id}|invoice`, { state: "none", name: stem, why: "it is no PDF, photo or e-invoice" });
        await this.writeNew(g, p, folder, `${inv.id}|invoice`, stem, ext, bytes, doc.mime, { was });
      });
      await this.oneFile(p, `${inv.id}|proof`, `${stem} proof`, async (was) => {
        const e = this.d.engine(tenantId), dossier = await e.dossier(inv.id);
        // Paid from the company's own bank: its dossier holds the company's whole account number, which only some people here may see (../../src/auth.ts ownAccountGate).
        if (dossier?.payment.kind === "bank_file_payment") return this.keep(p, `${inv.id}|proof`, { state: "none", name: stem, why: "it holds the company's own account number; open it in Purser" });
        const bytes = dossier && await e.dossierPdf(inv.id);
        if (!bytes) return this.keep(p, `${inv.id}|proof`, { state: "none", name: stem, why: "this invoice was not paid through Purser" });
        await this.writeNew(g, p, folder, `${inv.id}|proof`, `${stem} proof`, "pdf", bytes, "application/pdf", { was });
      });
    }
  }

  /** This month's workbook and the last one's, once an hour, when something in them changed. */
  workbooks(tenantId: string, g: Graph, stands: Stands): Promise<void> { return this.during(tenantId, g, stands, (p, asks, go) => this.months(p, asks, go)); }
  private async months(p: Place, g: Asks, go: () => Promise<void>): Promise<void> {
    const now = this.d.now(), month = localMonth(now.toISOString()), last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
    for (const m of [last, month]) {
      if (m < p.since.slice(0, 7)) continue;
      const what = `month|${m}`, was = await this.row(p, what);
      if (was && (was.next_at > now.getTime() || was.state === "stuck")) continue;
      await go();
      try { await this.workbook(g, p, m, what, was); } catch (e) {
        // Open in somebody's Excel, say: an hour later again. What the account as a whole refuses ends the run.
        if (!(e instanceof GraphRefused) || e.kind === "signed_out" || e.kind === "forbidden" || e.status === 429 || e.status === 0) throw e;
        const at = await this.row(p, what);
        await this.keep(p, what, { ...(at ?? { state: "writing", name: `Purser ${m}.xlsx` }), next_at: now.getTime() + 60 * MINUTE, why: say("file_refused") });
        continue;
      }
      const made = await this.row(p, what);
      if (made?.state === "there") await this.keep(p, what, { ...made, next_at: now.getTime() + 60 * MINUTE });
    }
  }

  private async workbook(g: Asks, p: Place, m: string, what: string, was: FileRow | null): Promise<void> {
    const { bytes } = await monthWorkbook(this.d.sql, p.tenant_id, m), sha256 = await sha256Hex(bytes), stem = `Purser ${m}`, mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    if (was?.state === "there" && was.sha256 === sha256) return;
    let first = 1;
    if (was?.state === "there" && was.item_id) {
      const at = `/drives/${idIn(p.drive_id)}/items/${idIn(was.item_id)}`;
      let there: Item | null = null;
      try { there = await g.json(`${at}?${WANTED}`, Item); } catch (e) { if (!(e instanceof GraphRefused && e.kind === "not_found")) throw e; }
      // SharePoint may touch a workbook itself after it came in, so Purser's own mark counts beside the unchanged contents.
      if (there && (this.ours(there) || (!!was.ctag && there.cTag === was.ctag))) {
        try {
          const item = await g.json(`${at}/content`, Item, { method: "PUT", bytes, mime, headers: there.eTag ? { "if-match": there.eTag } : {} });
          await this.keep(p, what, { state: "there", name: was.name, item_id: item.id, ctag: item.cTag ?? null, sha256 });
          return;
        } catch (e) { if (!(e instanceof GraphRefused && (e.kind === "changed" || e.kind === "taken"))) throw e; }
      }
      // Somebody changed it, or took it away: a new one stands beside it, under the next name.
      first = Number(/ \((\d)\)\.xlsx$/.exec(was.name)?.[1] ?? 1) + 1;
    }
    await this.writeNew(g, p, await this.month(g, p, m), what, stem, "xlsx", bytes, mime, { was, first });
  }
}
