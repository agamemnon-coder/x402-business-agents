// Opening Purser Files at a folder, from another app: purser-app files <folder> [<item>] (the inode/directory
// handler, mimeapps.list) and purser-filemanager1 (org.freedesktop.FileManager1, what GTK, the portal and the shell
// call for "Show in Files"). Plain ES module with no imports, so both GJS programs and the tests
// (test/purser-os-ws-terminal.test.ts) share it.
//   - A folder is a file:// URI or an absolute path, normalised: a "." or ".." segment, a NUL or a control character,
//     another scheme or another host is refused, never resolved.
//   - FileManager1 opens only paths inside the owner's home, and only Purser Files (purser-app files); purser-desk's
//     explorer.list confines again (a link that leads out, ~/.ssh and the vault's folders are refused there).

export const PURSER_APP = "/usr/libexec/purser/purser-app";
/** At most this many windows from one FileManager1 call; the rest are refused. */
export const MAX_WINDOWS = 8;
/** At most this many windows for one D-Bus sender in RATE_WINDOW_MS (a sliding window); the rest are refused. */
export const RATE_MAX = 8;
export const RATE_WINDOW_MS = 10000;
/** At most this many windows for every sender together in RATE_WINDOW_MS. */
export const RATE_TOTAL = 24;
/** Whether `s` has a control or bidirectional character (hasControl below), for the tests and purser-terminal's rules. */
export const unsafeText = (s) => typeof s !== "string" || hasControl(s);
const MAX_PATH = 4096;
/** Whether `s` has a control character (C0, DEL or C1) or a bidirectional mark or override (U+200E, U+200F,
 *  U+202A-U+202E, U+2066-U+2069): a path or a title that could show as something else is refused. */
const hasControl = (s) => Array.from(s).some((c) => { const n = c.codePointAt(0); return n < 0x20 || (n >= 0x7f && n <= 0x9f) || n === 0x200e || n === 0x200f || (n >= 0x202a && n <= 0x202e) || (n >= 0x2066 && n <= 0x2069); });

/** The D-Bus interface purser-filemanager1 serves: ShowFolders and ShowItems, nothing else. */
export const FILEMANAGER1_XML = `<node>
  <interface name="org.freedesktop.FileManager1">
    <method name="ShowFolders"><arg type="as" name="URIs" direction="in"/><arg type="s" name="StartupId" direction="in"/></method>
    <method name="ShowItems"><arg type="as" name="URIs" direction="in"/><arg type="s" name="StartupId" direction="in"/></method>
  </interface>
</node>`;

/** An absolute path, normalised (repeated and trailing slashes dropped), or null: "." and ".." are refused. */
export function normalPath(p) {
  if (typeof p !== "string" || !p.startsWith("/") || p.length > MAX_PATH || hasControl(p)) return null;
  const parts = p.split("/").filter((s) => s !== "");
  if (parts.some((s) => s === "." || s === "..")) return null;
  return `/${parts.join("/")}`;
}

/** A file:// URI (no host, or localhost) to its absolute path, or null for anything else. */
export function uriToPath(uri) {
  const m = typeof uri === "string" ? /^file:\/\/(?:localhost)?(\/[^?#]*)$/i.exec(uri) : null;
  if (!m) return null;
  let p;
  try { p = decodeURIComponent(m[1]); } catch { return null; }
  return normalPath(p);
}

/** A folder argument as purser-app takes it: a file:// URI or an absolute path. */
export function toPath(x) {
  return typeof x === "string" && /^file:/i.test(x) ? uriToPath(x) : normalPath(x);
}

/** Whether `path` is the home or under it. The home itself must be an absolute folder that is not "/". */
export function insideHome(path, home) {
  const h = normalPath(home), p = normalPath(path);
  if (!h || h === "/" || !p) return false;
  return p === h || p.startsWith(`${h}/`);
}

const parent = (p) => p.slice(0, p.lastIndexOf("/")) || "/";

/**
 * What a FileManager1 call opens: `open` is a list of argv (each purser-app files <folder> [<item>]), `refused` the
 * URIs that are not file:// paths inside `home`, or over MAX_WINDOWS. ShowFolders opens each folder; ShowItems opens
 * each item's folder with the item selected.
 */
export function plan(method, uris, home) {
  const open = [], refused = [], seen = new Set();
  if (method !== "ShowFolders" && method !== "ShowItems") return { open, refused: Array.from(uris ?? [], String) };
  for (const u of Array.from(uris ?? [], String)) {
    const p = uriToPath(u);
    if (!p || !insideHome(p, home)) { refused.push(u); continue; }
    const argv = method === "ShowFolders" ? [PURSER_APP, "files", p] : p === normalPath(home) ? [PURSER_APP, "files", p] : [PURSER_APP, "files", parent(p), p];
    const key = argv.join("\0");
    if (seen.has(key)) continue;
    if (open.length >= MAX_WINDOWS) { refused.push(u); continue; }
    seen.add(key);
    open.push(argv);
  }
  return { open, refused };
}

/**
 * The query purser-app adds to Purser Files' page for purser-app files <folder> [<item>]: "&at=…" and, when the item
 * is directly in that folder, "&select=…". Empty when the folder is not a path.
 */
export function filesQuery(folder, item) {
  const at = toPath(folder);
  if (!at) return "";
  const sel = toPath(item);
  return `&at=${encodeURIComponent(at)}${sel && sel !== at && parent(sel) === at ? `&select=${encodeURIComponent(sel)}` : ""}`;
}

/**
 * The rate limit for purser-filemanager1: take(sender, n, now) answers how many of n windows that sender may open now
 * (RATE_MAX in RATE_WINDOW_MS, sliding) and counts them. Every sender together gets RATE_TOTAL in the same window, so
 * new connections (each a new unique name) do not multiply it; at most `senders` names are remembered, oldest first out.
 */
export function rateLimiter({ max = RATE_MAX, total = RATE_TOTAL, windowMs = RATE_WINDOW_MS, senders = 256 } = {}) {
  const seen = new Map();
  let all = [];
  return {
    take(sender, n, now) {
      const key = String(sender ?? "");
      const recent = (seen.get(key) ?? []).filter((t) => now - t < windowMs);
      all = all.filter((t) => now - t < windowMs);
      const allowed = Math.max(0, Math.min(Math.trunc(Number(n)) || 0, max - recent.length, total - all.length));
      for (let i = 0; i < allowed; i++) { recent.push(now); all.push(now); }
      seen.delete(key);
      seen.set(key, recent);
      for (const k of seen.keys()) { if (seen.size <= senders) break; seen.delete(k); }
      return allowed;
    },
  };
}
