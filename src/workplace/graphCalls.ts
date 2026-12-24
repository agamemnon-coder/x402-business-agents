// What every call to Microsoft Graph shares: its address, the shape of its ids, and next pages only on that address. No
// import of the engine, so Purser Cloud's Worker can load it at its start (test/cloud-engine-bundle.test.ts).

import { safeId, WorkplaceError } from "./http.js";

export const GRAPH_API = "https://graph.microsoft.com/v1.0";
/** Graph ids are base64-like (letters, digits, -, _, =, +, /, .; a SharePoint drive id starts with b!); a well-known folder name (inbox) is letters. */
export const GRAPH_ID = /^[A-Za-z0-9=_+/.!-]{1,512}$/;
/** An id as it goes into a path: checked, never dots alone (they would climb the path), then encoded. */
export function graphId(what: string, id: string): string {
  if (/^\.+$/.test(id)) throw new WorkplaceError("invalid", `${what} is not well-formed`);
  return encodeURIComponent(safeId(what, id, GRAPH_ID));
}

/** A next page only on Graph's own address: a nextLink elsewhere is refused, so a page can never send the token away. */
export function nextOf(link: string | undefined, base: string): string | undefined {
  if (!link) return undefined;
  let u: URL, b: URL;
  try { u = new URL(link); b = new URL(base); } catch { throw new WorkplaceError("invalid", "Graph answered a next page that is not a URL"); }
  if (u.origin !== b.origin || !u.pathname.startsWith(b.pathname)) throw new WorkplaceError("invalid", "Graph answered a next page on another address; it is not followed");
  return u.toString();
}

/**
 * Where Graph sends a file's download (driveitem-get-content answers 302 to a pre-authenticated address that takes no
 * token): SharePoint and OneDrive for work on sharepoint.com, a personal OneDrive on 1drv.com. Read 24 Dec 2026.
 */
export const GRAPH_DOWNLOAD_HOSTS = ["sharepoint.com", "1drv.com", "microsoftpersonalcontent.com"] as const;
