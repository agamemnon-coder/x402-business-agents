// A Dropbox folder for supplier invoices (docs/integrations/bills-from-folders.md). Purser's Dropbox app is registered for
// its app folder only (Apps/<name> in the person's Dropbox), so nothing else in that Dropbox can be read. Read only:
// files.metadata.read and files.content.read; nothing is moved, changed or deleted.
//
// Endpoints (docs.dropboxapi.com/dropbox-api/api-reference/user-endpoints/..., read on 24 Dec 2026):
// - files/list-folder and files/list-folder-continue: POST https://api.dropboxapi.com/2/files/list_folder { path, limit }
//   answers { entries, cursor, has_more }; a file has id, name, rev, size, content_hash.
// - files/get-metadata: POST .../2/files/get_metadata { path }.
// - files/download: POST https://content.dropboxapi.com/2/files/download, the argument as JSON in Dropbox-API-Arg.
// - auth/token-revoke: POST .../2/auth/token/revoke ends the access token and its refresh token.
//
// The root folder is written "/" here and sent as "" (Dropbox's own way); a folder below it is kept by its id, which
// stays when the folder is renamed. No import of the engine (only types): the Worker loads this at its start.
// Built and tested against a fake (test/workplace-dropbox.test.ts); not run against Dropbox.

import { z } from "zod";
import { invoiceLike } from "./fileTypes.js";
import { call, callBytes, callJson, clean, WorkplaceError, type Fetch, type TokenSource } from "./http.js";
import type { FetchedFile, PollResult, SkippedFile } from "./inbox.js";
import { MAX_CHOICES, MAX_LISTED, NotAFolder, tooMany, type FolderChoice, type ListedFile, type ReadCall } from "./listing.js";

export const DROPBOX_API = "https://api.dropboxapi.com/2";
export const DROPBOX_CONTENT = "https://content.dropboxapi.com/2";
/** What Purser keeps of a chosen folder: the app folder itself, or a folder's own id. */
export const DROPBOX_REF = /^(?:\/|id:[A-Za-z0-9_-]{1,200})$/;
const FILE_ID = /^id:[A-Za-z0-9_-]{1,200}$/;

const Entry = z.object({
  ".tag": z.string().max(40), name: z.string().max(4096), id: z.string().max(300).optional(), rev: z.string().max(200).optional(),
  size: z.number().int().nonnegative().optional(), content_hash: z.string().max(200).nullable().optional(), is_downloadable: z.boolean().optional(),
});
const Page = z.object({ entries: z.array(Entry).max(5000), cursor: z.string().max(8192), has_more: z.boolean() });

const post = <T>(o: ReadCall, path: string, body: unknown, schema: z.ZodType<T>) => callJson(`${DROPBOX_API}/${path}`, schema, { ...o, method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** Dropbox answers a missing folder as 409 with its reason in words: told apart from a refusal. */
const missing = (e: unknown): never => { throw e instanceof WorkplaceError && e.status === 409 && /not_found|not_folder/.test(e.message) ? new WorkplaceError("not_found", "the folder is not in Dropbox any more", 409) : e; };
const pathOf = (ref: string): string => {
  if (!DROPBOX_REF.test(ref)) throw new NotAFolder("this is not a Dropbox folder Purser knows");
  return ref === "/" ? "" : ref;
};

async function entries(o: ReadCall, ref: string, max: number): Promise<z.infer<typeof Entry>[]> {
  const out: z.infer<typeof Entry>[] = [];
  let page = await post(o, "files/list_folder", { path: pathOf(ref), limit: 1000 }, Page).catch(missing);
  for (let n = 0; ; n++) {
    out.push(...page.entries);
    if (!page.has_more) return out;
    if (out.length > max || n >= 20) throw tooMany("the folder");
    page = await post(o, "files/list_folder/continue", { cursor: page.cursor }, Page).catch(missing);
  }
}

/** Every file in the folder (subfolders are not entered), without fetching one. */
export async function listDropboxFolder(o: ReadCall, ref: string): Promise<ListedFile[]> {
  const files = (await entries(o, ref, MAX_LISTED)).filter((e) => e[".tag"] === "file");
  if (files.length > MAX_LISTED) throw tooMany("the folder");
  return files.map((e) => {
    if (!e.id || !FILE_ID.test(e.id)) throw new WorkplaceError("invalid", "a Dropbox file id is not well-formed");
    return { id: e.id, name: clean(e.name), mime: e.is_downloadable === false ? "a Dropbox document" : "", size: e.size ?? null, version: e.content_hash ?? e.rev ?? "" };
  });
}

/** The app folder and what is directly below it, or the folders inside one of those. */
export async function dropboxFolders(o: ReadCall, inside: string | null): Promise<FolderChoice[]> {
  const below = (await entries(o, inside ?? "/", MAX_LISTED)).filter((e) => e[".tag"] === "folder" && e.id && FILE_ID.test(e.id)).slice(0, MAX_CHOICES).map((e) => ({ ref: e.id!, name: clean(e.name), inside: true }));
  return inside === null ? [{ ref: "/", name: "Purser", inside: false }, ...below] : below;
}

export async function dropboxFolder(o: ReadCall, ref: string): Promise<FolderChoice> {
  if (pathOf(ref) === "") return { ref: "/", name: "Purser", inside: true };
  const e = await post(o, "files/get_metadata", { path: ref }, Entry).catch(missing);
  if (e[".tag"] !== "folder") throw new WorkplaceError("not_found", "the folder is not in Dropbox any more");
  return { ref, name: clean(e.name), inside: true };
}

export async function fetchDropboxFile(o: ReadCall, id: string, max: number): Promise<Uint8Array> {
  if (!FILE_ID.test(id)) throw new WorkplaceError("invalid", "a Dropbox file id is not well-formed");
  return callBytes(`${DROPBOX_CONTENT}/files/download`, max, { ...o, method: "POST", headers: { "dropbox-api-arg": JSON.stringify({ path: id }) } });
}

/** Ends the token and its refresh token at Dropbox. */
export async function revokeDropbox(o: ReadCall): Promise<void> {
  await (await call(`${DROPBOX_API}/auth/token/revoke`, { ...o, method: "POST" })).body?.cancel();
}

export interface DropboxFolderConfig { token: TokenSource; /** "/" (the app folder) or a folder's id. */ folder: string; maxFiles?: number; maxBytes?: number; fetch?: Fetch }

/** One poll for Purser's runner: the folder's invoice files within the caps, for the inbox (./inbox.ts deliverToInbox). */
export async function pollDropboxFolder(cfg: DropboxFolderConfig): Promise<PollResult> {
  const max = Math.min(Math.max(1, cfg.maxFiles ?? 50), 500), cap = cfg.maxBytes ?? 15 * 1024 * 1024;
  const o = { token: cfg.token, ...(cfg.fetch ? { fetch: cfg.fetch } : {}) };
  const files: FetchedFile[] = [], skipped: SkippedFile[] = [];
  for (const f of (await listDropboxFolder(o, cfg.folder)).slice(0, max)) {
    const skip = (reason: string) => skipped.push({ provider: "dropbox", ref: f.id, filename: f.name, reason });
    if (!invoiceLike(f.name, f.mime)) { skip("not an invoice type"); continue; }
    if (f.size !== null && f.size > cap) { skip(`${f.size} bytes is above the cap of ${cap}; not fetched`); continue; }
    try {
      files.push({ provider: "dropbox", ref: f.id, filename: f.name, mime: "application/octet-stream", bytes: await fetchDropboxFile(o, f.id, cap), meta: { folder: cfg.folder, file_id: f.id, content_hash: f.version } });
    } catch (e) { skip((e as Error).message); }
  }
  return { files, skipped };
}
