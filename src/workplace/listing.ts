// What stands in a folder, a mailbox folder or a label, without fetching it: each file's id, name, size and the version
// of its content, so a caller that remembers what it took (Purser Cloud's cloud/src/sources/) fetches only what is new.
// Beside it, the folders to choose from, one folder by its id or its pasted link, and one file's bytes. Read only: every
// call here is a GET. The pollers (./gdrive.ts, ./graph.ts, ./gmail.ts) fetch all they list; these do not. No import of
// the engine: the Worker loads this at its start.
//
// Endpoints (each page read on 24 Dec 2026):
// - Drive: files.list and files.get (developers.google.com/workspace/drive/api/reference/rest/v3/files), about.get.
// - Gmail: users.labels.list, users.labels.get, users.messages.list, users.messages.get?format=raw, users.getProfile
//   (developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages/get: raw is "the entire email message in
//   an RFC 2822 formatted and base64url encoded string").
// - Graph: drive-get, driveitem-list-children, driveitem-get, driveitem-get-content, site-getbypath, drive-list,
//   user-list-mailfolders, mailfolder-list-childfolders, mailfolder-list-messages
//   (learn.microsoft.com/en-us/graph/api/...), and outlook-get-mime-message for a message's MIME ($value).
//
// Built and tested against fakes (test/fakes/billSources.ts); not run against the real services.

import { z } from "zod";
import { GRAPH_API, GRAPH_DOWNLOAD_HOSTS, GRAPH_ID, graphId, nextOf } from "./graphCalls.js";
import { callBytes, callJson, clean, decodeBase64, safeId, WorkplaceError, type CallOptions } from "./http.js";

export type ReadCall = Pick<CallOptions, "token" | "fetch">;
/**
 * One file (or message) as listed. `version` changes when its content does; a message never changes. It is always the
 * same one property, never the next best: OneDrive works out a file's quickXorHash some time after it came in, and a
 * version that turned from cTag into that hash would make a file Purser left alone look new. cTag is there from the
 * start ("an eTag for the content of the item", graph/api/resources/driveitem, read 24 Dec 2026).
 */
export interface ListedFile { id: string; name: string; mime: string; size: number | null; version: string }
/** A folder to choose: `ref` is what is kept; `inside`: it may hold folders of its own. */
export interface FolderChoice { ref: string; name: string; inside: boolean }

/** The most files one folder may hold for Purser to watch it: beyond it nothing is read and a person chooses another. */
export const MAX_LISTED = 2000;
/** The most folders shown to choose from. */
export const MAX_CHOICES = 200;
export const tooMany = (what: string) => new WorkplaceError("too_large", `${what} holds more than ${MAX_LISTED} files; nothing was taken in`);
/** What a person pasted or picked is not something Purser can read: said to them in these words. */
export class NotAFolder extends WorkplaceError { constructor(message: string) { super("invalid", message); } }
/** A folder's id as a person's browser sent it, before it goes into an address. */
const picked = (ref: string, re: RegExp): string => { if (!re.test(ref) || /^\.+$/.test(ref)) throw new NotAFolder("this is not a folder Purser knows"); return ref; };
const noSuch = (what: string) => new WorkplaceError("not_found", `${what} is not there, or is not a folder`);

// ---- Google Drive ------------------------------------------------------------------------------------------------------

const DRIVE = "https://www.googleapis.com/drive/v3";
const DRIVE_FOLDER = "application/vnd.google-apps.folder";
export const DRIVE_ID = /^[A-Za-z0-9_-]{5,200}$/;
const DriveFile = z.object({ id: z.string().max(256), name: z.string().max(4096), mimeType: z.string().max(255), size: z.string().regex(/^\d{1,15}$/).optional(), md5Checksum: z.string().max(64).optional(), modifiedTime: z.string().max(40).optional(), trashed: z.boolean().optional() });
const DriveList = z.object({ nextPageToken: z.string().max(4096).optional(), files: z.array(DriveFile).max(1000).optional() });
/** A list's page asks for shared drives' folders too. */
const SHARED = { supportsAllDrives: "true", includeItemsFromAllDrives: "true" };

/** A Drive folder's id, from the id itself or the address of the folder in the browser. */
export function driveFolderRef(pasted: string): string {
  const s = pasted.trim();
  if (DRIVE_ID.test(s)) return s;
  let u: URL | null = null;
  try { u = new URL(s); } catch { /* not a link */ }
  const id = u && u.protocol === "https:" && u.host === "drive.google.com" ? /^\/drive\/(?:u\/\d{1,2}\/)?folders\/([A-Za-z0-9_-]{5,200})$/.exec(u.pathname)?.[1] : undefined;
  if (!id) throw new NotAFolder("this is not a link to a Google Drive folder");
  return id;
}

export async function listDriveFolder(o: ReadCall, ref: string): Promise<ListedFile[]> {
  const q = `'${safeId("the Drive folder id", ref, DRIVE_ID)}' in parents and trashed = false and mimeType != '${DRIVE_FOLDER}'`;
  const out: ListedFile[] = [];
  let page: string | undefined;
  do {
    const p = new URLSearchParams({ q, fields: "nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime)", pageSize: "1000", ...SHARED, ...(page ? { pageToken: page } : {}) });
    const list = await callJson(`${DRIVE}/files?${p}`, DriveList, o);
    for (const f of list.files ?? []) out.push({ id: safeId("a Drive file id", f.id), name: clean(f.name), mime: clean(f.mimeType, 100), size: f.size ? Number(f.size) : null, version: f.md5Checksum ?? "" });
    if (out.length > MAX_LISTED || (list.nextPageToken && !list.files?.length)) throw tooMany("the folder");
    page = list.nextPageToken;
  } while (page);
  return out;
}

export async function driveFolders(o: ReadCall, inside: string | null): Promise<FolderChoice[]> {
  const parent = inside === null ? "root" : picked(inside, DRIVE_ID);
  const p = new URLSearchParams({ q: `'${parent}' in parents and trashed = false and mimeType = '${DRIVE_FOLDER}'`, fields: "files(id,name,mimeType)", pageSize: String(MAX_CHOICES), orderBy: "name", ...SHARED });
  return ((await callJson(`${DRIVE}/files?${p}`, DriveList, o)).files ?? []).slice(0, MAX_CHOICES).map((f) => ({ ref: safeId("a Drive folder id", f.id, DRIVE_ID), name: clean(f.name), inside: true }));
}

export async function driveFolder(o: ReadCall, ref: string): Promise<FolderChoice> {
  const f = await callJson(`${DRIVE}/files/${picked(ref, DRIVE_ID)}?${new URLSearchParams({ fields: "id,name,mimeType,trashed", supportsAllDrives: "true" })}`, DriveFile, o);
  if (f.mimeType !== DRIVE_FOLDER || f.trashed) throw noSuch("the folder");
  return { ref: safeId("the Drive folder id", f.id, DRIVE_ID), name: clean(f.name), inside: true };
}

export const fetchDriveFile = (o: ReadCall, id: string, max: number): Promise<Uint8Array> => callBytes(`${DRIVE}/files/${safeId("a Drive file id", id)}?alt=media&supportsAllDrives=true`, max, o);
/** Whose Drive it is: its id, and the address when Google gives it (the only thing Drive and Gmail both say of one account). */
export const driveAccount = async (o: ReadCall): Promise<{ id: string; email: string | null }> => {
  const { user } = await callJson(`${DRIVE}/about?fields=user(permissionId,emailAddress)`, z.object({ user: z.object({ permissionId: z.string().min(1).max(200), emailAddress: z.string().max(320).optional() }) }), o);
  return { id: user.permissionId, email: user.emailAddress?.toLowerCase() || null };
};

// ---- Gmail: one label --------------------------------------------------------------------------------------------------

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const Label = z.object({ id: z.string().max(256), name: z.string().max(1024), type: z.string().max(40).optional() });

export async function gmailLabels(o: ReadCall): Promise<FolderChoice[]> {
  const l = await callJson(`${GMAIL}/labels`, z.object({ labels: z.array(Label).max(10_000).optional() }), o);
  // Only labels the person made: a label Gmail made itself (INBOX, SENT) would be the whole mailbox.
  return (l.labels ?? []).filter((x) => x.type === "user").map((x) => ({ ref: safeId("a Gmail label id", x.id), name: clean(x.name), inside: false })).sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_CHOICES);
}

export async function gmailLabel(o: ReadCall, ref: string): Promise<FolderChoice> {
  const l = await callJson(`${GMAIL}/labels/${picked(ref, /^[A-Za-z0-9_-]{1,256}$/)}`, Label, o);
  if (l.type !== "user") throw new NotAFolder("Purser reads one label you made yourself, not the whole mailbox");
  return { ref: safeId("the Gmail label id", l.id), name: clean(l.name), inside: false };
}

export async function listGmailLabel(o: ReadCall, ref: string): Promise<ListedFile[]> {
  const Page = z.object({ messages: z.array(z.object({ id: z.string().max(256) })).max(500).optional(), nextPageToken: z.string().max(4096).optional() });
  const out: ListedFile[] = [];
  let page: string | undefined;
  do {
    const list = await callJson(`${GMAIL}/messages?${new URLSearchParams({ labelIds: safeId("the Gmail label id", ref), maxResults: "500", ...(page ? { pageToken: page } : {}) })}`, Page, o);
    for (const m of list.messages ?? []) out.push({ id: safeId("a Gmail message id", m.id), name: "", mime: "message/rfc822", size: null, version: "" });
    if (out.length > MAX_LISTED || (list.nextPageToken && !list.messages?.length)) throw tooMany("the label");
    page = list.nextPageToken;
  } while (page);
  return out;
}

/** The whole message as it was sent (RFC 822), refused above `max` bytes. */
export async function fetchGmailMessage(o: ReadCall, id: string, max: number): Promise<Uint8Array> {
  const m = await callJson(`${GMAIL}/messages/${safeId("a Gmail message id", id)}?format=raw`, z.object({ raw: z.string().min(1) }), o, Math.ceil(max * 1.4) + 65_536);
  return decodeBase64(m.raw, max, true);
}
/** Whose mailbox it is; the caller keeps only a hash of it. */
export const gmailAccount = async (o: ReadCall): Promise<string> => (await callJson(`${GMAIL}/profile`, z.object({ emailAddress: z.string().min(3).max(320) }), o)).emailAddress.toLowerCase();

// ---- OneDrive and SharePoint -------------------------------------------------------------------------------------------

const Item = z.object({
  id: z.string().max(512), name: z.string().max(4096), size: z.number().int().nonnegative().optional(), cTag: z.string().max(1024).optional(),
  file: z.object({ mimeType: z.string().max(255).nullable().optional() }).passthrough().optional(),
  folder: z.object({ childCount: z.number().optional() }).passthrough().optional(), parentReference: z.object({ driveId: z.string().max(512).optional() }).passthrough().optional(),
});
const Items = z.object({ value: z.array(Item).max(1000), "@odata.nextLink": z.string().max(8192).optional() });
const ITEM_FIELDS = "id,name,size,cTag,file,folder,parentReference";

/** A folder in a drive as Purser keeps it: the drive's id and the folder's, both Graph's own. */
export function driveItemRef(ref: string): { drive: string; item: string } {
  const [drive, item, ...rest] = ref.split("|");
  if (!drive || !item || rest.length || [drive, item].some((x) => !GRAPH_ID.test(x) || /^\.+$/.test(x))) throw new NotAFolder("this is not a folder Purser knows");
  return { drive: graphId("the drive id", drive), item: graphId("the folder id", item) };
}

export async function listDriveItems(o: ReadCall, ref: string): Promise<ListedFile[]> {
  const { drive, item } = driveItemRef(ref);
  const out: ListedFile[] = [];
  let url: string | undefined = `${GRAPH_API}/drives/${drive}/items/${item}/children?${new URLSearchParams({ $select: ITEM_FIELDS, $top: "1000" })}`;
  for (let n = 0; url; n++) {
    const page: z.infer<typeof Items> = await callJson(url, Items, o);
    for (const f of page.value) {
      if (!f.file) continue;
      graphId("a drive item id", f.id);
      out.push({ id: f.id, name: clean(f.name), mime: clean(f.file.mimeType, 100), size: f.size ?? null, version: f.cTag ?? "" });
    }
    url = nextOf(page["@odata.nextLink"], GRAPH_API);
    if (out.length > MAX_LISTED || (url && n >= 20)) throw tooMany("the folder");
  }
  return out;
}

export async function driveItemFolders(o: ReadCall, inside: string | null): Promise<FolderChoice[]> {
  const at = inside === null ? "me/drive/root" : (({ drive, item }) => `drives/${drive}/items/${item}`)(driveItemRef(inside));
  const own = inside?.split("|")[0];
  const page = await callJson(`${GRAPH_API}/${at}/children?${new URLSearchParams({ $select: "id,name,folder,parentReference", $top: "1000" })}`, Items, o);
  return page.value.filter((f) => f.folder && (own ?? f.parentReference?.driveId)).map((f) => {
    const ref = `${own ?? f.parentReference!.driveId!}|${f.id}`;
    driveItemRef(ref);
    return { ref, name: clean(f.name), inside: true };
  }).sort((a, b) => a.name.localeCompare(b.name)).slice(0, MAX_CHOICES);
}

export async function driveItemFolder(o: ReadCall, ref: string): Promise<FolderChoice> {
  const { drive, item } = driveItemRef(ref);
  const f = await callJson(`${GRAPH_API}/drives/${drive}/items/${item}?${new URLSearchParams({ $select: "id,name,folder" })}`, Item, o);
  if (!f.folder) throw noSuch("the folder");
  return { ref, name: clean(f.name), inside: true };
}

export const fetchDriveItem = (o: ReadCall, ref: string, id: string, max: number): Promise<Uint8Array> =>
  callBytes(`${GRAPH_API}/drives/${driveItemRef(ref).drive}/items/${graphId("a drive item id", id)}/content`, max, { ...o, redirectHosts: GRAPH_DOWNLOAD_HOSTS });
export const oneDriveAccount = async (o: ReadCall): Promise<string> => (await callJson(`${GRAPH_API}/me/drive?$select=id`, z.object({ id: z.string().min(1).max(512) }), o)).id;

/** A SharePoint site from its address in the browser: the host and the site's own path, nothing after it. */
export function sharePointSite(pasted: string): { host: string; path: string } {
  let u: URL | null = null;
  try { u = new URL(pasted.trim()); } catch { /* not a link */ }
  const m = u && u.protocol === "https:" && !u.port && !u.username && !u.password && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.sharepoint\.com$/.test(u.hostname) ? /^\/(sites|teams)\/([A-Za-z0-9._~-]{1,128})(?:\/|$)/.exec(u.pathname) : null;
  if (!m || /^\.+$/.test(m[2]!)) throw new NotAFolder("this is not a link to a SharePoint site (yourcompany.sharepoint.com/sites/...)");
  return { host: u!.hostname, path: `/${m[1]}/${m[2]}` };
}

/** The document libraries of a site the company's administrator granted Purser; each one's top folder can be chosen. */
export async function siteLibraries(o: ReadCall, pasted: string): Promise<FolderChoice[]> {
  const { host, path } = sharePointSite(pasted);
  const site = await callJson(`${GRAPH_API}/sites/${host}:${path}?$select=id`, z.object({ id: z.string().regex(/^[A-Za-z0-9.,-]{1,300}$/) }), o);
  const drives = await callJson(`${GRAPH_API}/sites/${encodeURIComponent(site.id)}/drives?$select=id,name`, z.object({ value: z.array(z.object({ id: z.string().max(512), name: z.string().max(1024) })).max(1000) }), o);
  return drives.value.slice(0, MAX_CHOICES).map((d) => { const ref = `${d.id}|root`; driveItemRef(ref); return { ref, name: clean(d.name), inside: true }; });
}

// ---- Outlook: one mail folder ------------------------------------------------------------------------------------------

const MailFolder = z.object({ id: z.string().max(512), displayName: z.string().max(1024), childFolderCount: z.number().int().optional() });
/** Ids that stay the same when a person moves the message (graph/outlook-immutable-id): a moved message is not new. */
const IMMUTABLE = { prefer: 'IdType="ImmutableId"' };

export async function mailFolders(o: ReadCall, inside: string | null): Promise<FolderChoice[]> {
  const at = inside === null ? "mailFolders" : `mailFolders/${graphId("the mail folder id", picked(inside, GRAPH_ID))}/childFolders`;
  const page = await callJson(`${GRAPH_API}/me/${at}?${new URLSearchParams({ $select: "id,displayName,childFolderCount", $top: String(MAX_CHOICES) })}`, z.object({ value: z.array(MailFolder).max(1000) }), o);
  return page.value.slice(0, MAX_CHOICES).map((f) => { graphId("a mail folder id", f.id); return { ref: f.id, name: clean(f.displayName), inside: (f.childFolderCount ?? 0) > 0 }; });
}

export async function mailFolder(o: ReadCall, ref: string): Promise<FolderChoice> {
  const f = await callJson(`${GRAPH_API}/me/mailFolders/${graphId("the mail folder id", picked(ref, GRAPH_ID))}?$select=id,displayName`, MailFolder, o);
  return { ref: f.id, name: clean(f.displayName), inside: false };
}

export async function listMailFolder(o: ReadCall, ref: string): Promise<ListedFile[]> {
  const Page = z.object({ value: z.array(z.object({ id: z.string().max(512), subject: z.string().max(4096).nullable().optional() })).max(1000), "@odata.nextLink": z.string().max(8192).optional() });
  const out: ListedFile[] = [];
  let url: string | undefined = `${GRAPH_API}/me/mailFolders/${graphId("the mail folder id", ref)}/messages?${new URLSearchParams({ $select: "id,subject", $top: "1000" })}`;
  for (let n = 0; url; n++) {
    const page: z.infer<typeof Page> = await callJson(url, Page, { ...o, headers: IMMUTABLE });
    for (const m of page.value) { graphId("a message id", m.id); out.push({ id: m.id, name: clean(m.subject), mime: "message/rfc822", size: null, version: "" }); }
    url = nextOf(page["@odata.nextLink"], GRAPH_API);
    if (out.length > MAX_LISTED || (url && n >= 20)) throw tooMany("the mail folder");
  }
  return out;
}

/** The whole message as MIME, refused above `max` bytes. */
export const fetchMailMessage = (o: ReadCall, id: string, max: number): Promise<Uint8Array> => callBytes(`${GRAPH_API}/me/messages/${graphId("a message id", id)}/$value`, max, { ...o, headers: IMMUTABLE });
export const outlookAccount = async (o: ReadCall): Promise<string> => (await mailFolder(o, "inbox")).ref;
