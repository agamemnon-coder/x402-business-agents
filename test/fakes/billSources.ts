// Google (sign-in, Drive, Gmail), Microsoft (sign-in, Graph) and Dropbox in memory, for "Bills from a folder or mailbox"
// (cloud/src/sources/). The answers' shapes are the vendors' documented ones, each page read on 24 Dec 2026:
// - developers.google.com/identity/protocols/oauth2/web-server (token answer, revoke),
//   .../workspace/drive/api/reference/rest/v3/files (list, get), .../about,
//   .../workspace/gmail/api/reference/rest/v1/users.messages (list, get format=raw), users.labels, users.getProfile;
// - learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow (token answer, invalid_grant),
//   learn.microsoft.com/en-us/graph/api/driveitem-list-children, driveitem-get-content (302 to a pre-authenticated
//   address), site-getbypath, drive-list, user-list-mailfolders, mailfolder-list-messages,
//   learn.microsoft.com/en-us/graph/outlook-get-mime-message ($value);
// - docs.dropboxapi.com/dropbox-api/docs/oauth and .../api-reference/user-endpoints/files/list-folder, download,
//   get-metadata, auth/token-revoke (401 expired_access_token, 409 path/not_found).
// No network: a call to any other host fails the test.

export type P = "gdrive" | "onedrive" | "sharepoint" | "dropbox" | "outlook" | "gmail";
export interface FakeFile { id: string; name: string; bytes: Uint8Array; mime?: string; version?: string; /** The size the list says, when it lies. */ says?: number; /** OneDrive has not worked out its hash yet. */ hashed?: boolean }

const j = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const DOWNLOAD = "https://contoso-my.sharepoint.com/personal/_layouts/15/download.aspx";

export class FakeProviders {
  /** What stands in the one folder, label or mail folder each provider shows. */
  files: Record<P, FakeFile[]> = { gdrive: [], onedrive: [], sharepoint: [], dropbox: [], outlook: [], gmail: [] };
  calls: { method: string; url: string; auth: string | null; body: string }[] = [];
  /** A call answered another way: the first that returns a Response. */
  before: ((url: URL, init: RequestInit) => Response | null | Promise<Response | null>)[] = [];
  /** The rights the person ticked, when fewer than asked. */
  scope: string | null = null;
  account = "one";
  /** Drive leaves the address out. */
  noEmail = false;
  /** Refresh tokens the provider no longer takes. */
  dead = false;
  /** Access tokens the provider takes; empty it and every call answers 401 until a refresh. */
  live = new Set<string>();
  revoked: string[] = [];
  redirect: string | null = null;
  private codes = new Map<string, { challenge: string; scope: string }>();
  private n = 0;

  /** The person says yes at the provider's sign-in address: the code and state it sends back. */
  consent(url: string): { code: string; state: string } {
    const u = new URL(url), code = `code/${++this.n}-NOT-A-SECRET`;
    this.codes.set(code, { challenge: u.searchParams.get("code_challenge")!, scope: u.searchParams.get("scope")! });
    return { code, state: u.searchParams.get("state")! };
  }
  contentCalls = () => this.calls.filter((c) => /alt=media|format=raw|\/content$|\/\$value$|files\/download/.test(c.url));

  fetch = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(String(input)), h = new Headers(init.headers), body = typeof init.body === "string" ? init.body : "";
    this.calls.push({ method: init.method ?? "GET", url: url.toString(), auth: h.get("authorization"), body });
    if (init.redirect !== "manual") throw new Error(`a call that follows redirects by itself: ${url.toString()}`);
    for (const b of this.before) { const r = await b(url, init); if (r) return r; }
    if (/\/(oauth2\/v2\.0\/token|oauth2\/token|token)$/.test(url.pathname) && ["oauth2.googleapis.com", "login.microsoftonline.com", "api.dropboxapi.com"].includes(url.host)) return this.token(url, new URLSearchParams(body));
    if (url.toString() === "https://oauth2.googleapis.com/revoke") { this.revoked.push(new URLSearchParams(body).get("token")!); return j(200, {}); }
    if (url.toString().startsWith(DOWNLOAD)) {
      if (h.has("authorization")) throw new Error("the bearer went to the download address");
      return this.bytes(this.files.onedrive.concat(this.files.sharepoint).find((f) => f.id === url.searchParams.get("id")));
    }
    const token = /^Bearer (.+)$/.exec(h.get("authorization") ?? "")?.[1];
    if (!["www.googleapis.com", "gmail.googleapis.com", "graph.microsoft.com", "api.dropboxapi.com", "content.dropboxapi.com"].includes(url.host)) throw new Error(`no such host in this test: ${url.host}`);
    if (!token || !this.live.has(token)) return url.host.includes("dropbox") ? j(401, { error_summary: "expired_access_token/..", error: { ".tag": "expired_access_token" } }) : j(401, { error: { code: 401, message: "Invalid Credentials" } });
    return url.host === "www.googleapis.com" ? this.drive(url) : url.host === "gmail.googleapis.com" ? this.gmail(url) : url.host === "graph.microsoft.com" ? this.graph(url, h) : this.dropbox(url, h, body, token);
  };

  private bytes(f: FakeFile | undefined): Response { return f ? new Response(f.bytes as BodyInit, { status: 200 }) : j(404, { error: { code: "itemNotFound", message: "not found" } }); }

  private async token(url: URL, f: URLSearchParams): Promise<Response> {
    let scope = "";
    if (f.get("grant_type") === "authorization_code") {
      const c = this.codes.get(f.get("code") ?? "");
      this.codes.delete(f.get("code") ?? "");
      const sum = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(f.get("code_verifier") ?? ""))).toString("base64url");
      if (!c || c.challenge !== sum) return j(400, { error: "invalid_grant" });
      scope = this.scope ?? c.scope;
    } else if (this.dead) return j(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
    const access = `at-${++this.n}-NOT-A-SECRET`;
    this.live.add(access);
    return j(200, { access_token: access, token_type: "Bearer", expires_in: 3600, scope: scope.replace(/https:\/\/graph\.microsoft\.com\//g, "").replace("offline_access ", "").replace("openid ", ""), ...(url.host === "oauth2.googleapis.com" && f.get("grant_type") !== "authorization_code" ? {} : { refresh_token: `rt-${this.n}-NOT-A-SECRET` }), ...(/openid/.test(scope) ? { id_token: `e30.${Buffer.from(JSON.stringify({ sub: `sub-${this.account}` })).toString("base64url")}.sig` } : {}), ...(url.host === "api.dropboxapi.com" && scope ? { account_id: `dbid:${this.account}` } : {}) });
  }

  private drive(u: URL): Response {
    if (u.pathname === "/drive/v3/about") return j(200, { user: { permissionId: this.account, ...(this.noEmail ? {} : { emailAddress: `${this.account === "one" ? "One" : this.account}@example.test` }) } });
    const id = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname)?.[1];
    if (id && u.searchParams.get("alt") === "media") return this.bytes(this.files.gdrive.find((f) => f.id === id));
    if (id) return id === "folder-bills" || id === "folder-other" ? j(200, { id, name: id === "folder-bills" ? "Bills 2026" : "Other", mimeType: "application/vnd.google-apps.folder", trashed: false }) : j(404, { error: { code: 404, message: "File not found" } });
    if (u.searchParams.get("q")!.includes("mimeType = ")) return j(200, { files: [{ id: "folder-bills", name: "Bills 2026", mimeType: "application/vnd.google-apps.folder" }] });
    const at = Number(u.searchParams.get("pageToken") ?? 0), page = this.files.gdrive.slice(at, at + 1000);
    return j(200, { files: page.map((f) => ({ id: f.id, name: f.name, mimeType: f.mime ?? "application/pdf", size: String(f.says ?? f.bytes.length), md5Checksum: f.version ?? "v1", modifiedTime: "2026-11-01T00:00:00Z" })), ...(at + 1000 < this.files.gdrive.length ? { nextPageToken: String(at + 1000) } : {}) });
  }

  private gmail(u: URL): Response {
    const p = u.pathname.replace("/gmail/v1/users/me", "");
    if (p === "/profile") return j(200, { emailAddress: `${this.account}@example.test`, messagesTotal: 1 });
    if (p === "/labels") return j(200, { labels: [{ id: "INBOX", name: "INBOX", type: "system" }, { id: "Label_7", name: "Bills", type: "user" }] });
    if (p.startsWith("/labels/")) return p === "/labels/Label_7" ? j(200, { id: "Label_7", name: "Bills", type: "user" }) : p === "/labels/INBOX" ? j(200, { id: "INBOX", name: "INBOX", type: "system" }) : j(404, { error: { message: "Not Found" } });
    if (p === "/messages") return j(200, { messages: u.searchParams.get("labelIds") === "Label_7" ? this.files.gmail.map((f) => ({ id: f.id, threadId: f.id })) : [], resultSizeEstimate: this.files.gmail.length });
    const f = this.files.gmail.find((x) => p === `/messages/${x.id}`);
    return f ? j(200, { id: f.id, labelIds: ["Label_7"], raw: Buffer.from(f.bytes).toString("base64url") }) : j(404, { error: { message: "Not Found" } });
  }

  private graph(u: URL, h: Headers): Response {
    const p = decodeURIComponent(u.pathname.replace("/v1.0", ""));
    const item = (f: FakeFile) => ({ id: f.id, name: f.name, size: f.says ?? f.bytes.length, cTag: `c:${f.version ?? "v1"}`, file: { mimeType: f.mime ?? "application/pdf", ...(f.hashed === false ? {} : { hashes: { quickXorHash: f.version ?? "v1" } }) } });
    if (p === "/me/drive") return j(200, { id: `b!${this.account}` });
    if (p === "/me/drive/root/children") return j(200, { value: [{ id: "F1", name: "Bills", folder: { childCount: 1 }, parentReference: { driveId: "b!one" } }] });
    if (p === "/sites/contoso.sharepoint.com:/sites/Finance") return j(200, { id: "contoso.sharepoint.com,1,2" });
    if (p === "/sites/contoso.sharepoint.com,1,2/drives") return j(200, { value: [{ id: "b!site", name: "Documents" }] });
    const m = /^\/drives\/(b!one|b!site)\/items\/([^/]+)(\/children|\/content)?$/.exec(p), files = m?.[1] === "b!site" ? this.files.sharepoint : this.files.onedrive;
    if (m && m[3] === "/content") return new Response(null, { status: 302, headers: { location: this.redirect ?? `${DOWNLOAD}?id=${encodeURIComponent(m[2]!)}&tempauth=NOT-A-SECRET` } });
    if (m && m[3] === "/children") return m[2] === "F1" || m[2] === "root" ? j(200, { value: files.map(item) }) : j(404, { error: { code: "itemNotFound", message: "gone" } });
    if (m) return m[2] === "F1" || m[2] === "root" ? j(200, { id: m[2], name: "Bills", folder: { childCount: 1 } }) : j(404, { error: { code: "itemNotFound", message: "gone" } });
    const box = { inbox: `INBOX-${this.account}`, MF1: "MF1" } as Record<string, string>;
    const mf = /^\/me\/mailFolders\/([^/]+)(\/messages)?$/.exec(p);
    if (p === "/me/mailFolders") return j(200, { value: [{ id: box.inbox, displayName: "Inbox", childFolderCount: 1 }, { id: "MF1", displayName: "Bills", childFolderCount: 0 }] });
    if (mf && mf[2]) return h.get("prefer") === 'IdType="ImmutableId"' ? j(200, { value: this.files.outlook.map((f) => ({ id: f.id, subject: f.name })) }) : j(400, { error: { code: "test", message: "ids that move" } });
    if (mf) { const id = mf[1] === "inbox" || mf[1] === box.inbox ? box.inbox : box[mf[1]!]; return id ? j(200, { id, displayName: id === "MF1" ? "Bills" : "Inbox" }) : j(404, { error: { code: "ErrorItemNotFound", message: "gone" } }); }
    const msg = /^\/me\/messages\/([^/]+)\/\$value$/.exec(p);
    return this.bytes(msg ? this.files.outlook.find((f) => f.id === msg[1]) : undefined);
  }

  private dropbox(u: URL, h: Headers, body: string, token: string): Response {
    const arg = (body ? JSON.parse(body) : {}) as { path?: string; cursor?: string }, entry = (f: FakeFile) => ({ ".tag": "file", id: f.id, name: f.name, rev: "r1", size: f.says ?? f.bytes.length, content_hash: f.version ?? "v1", is_downloadable: true });
    if (u.pathname === "/2/auth/token/revoke") { this.revoked.push(token); return new Response(null, { status: 200 }); }
    if (u.pathname === "/2/files/list_folder") return arg.path === "" || arg.path === "id:bills" ? j(200, { entries: [...(arg.path === "" ? [{ ".tag": "folder", id: "id:bills", name: "Bills" }] : []), ...this.files.dropbox.slice(0, 1000).map(entry)], cursor: "1000", has_more: this.files.dropbox.length > 1000 }) : j(409, { error_summary: "path/not_found/..", error: { ".tag": "path" } });
    if (u.pathname === "/2/files/list_folder/continue") { const at = Number(arg.cursor); return j(200, { entries: this.files.dropbox.slice(at, at + 1000).map(entry), cursor: String(at + 1000), has_more: this.files.dropbox.length > at + 1000 }); }
    if (u.pathname === "/2/files/get_metadata") return arg.path === "id:bills" ? j(200, { ".tag": "folder", id: "id:bills", name: "Bills" }) : j(409, { error_summary: "path/not_found/..", error: { ".tag": "path" } });
    if (u.pathname === "/2/files/download") { const id = (JSON.parse(h.get("dropbox-api-arg")!) as { path: string }).path; return this.bytes(this.files.dropbox.find((f) => f.id === id)); }
    return j(400, { error_summary: "unknown" });
  }
}
