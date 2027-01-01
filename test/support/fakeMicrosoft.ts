// A stand-in for Microsoft in the tests of the Node host's Microsoft 365 part (cloud/node-host/azure/m365.ts): Entra's token
// endpoint and keys, and as much of Graph v1.0 as that part asks, shaped like Microsoft's reference. Whoever holds a token sees
// only their own mailbox and drive, as there. No network, no real address, no secret.
import { challengeOf } from "../../src/lib/oauth.js";
import { m365, m365Tables, type M365, type M365Deps } from "../../cloud/node-host/azure/m365.js";
import type { M365Settings } from "../../cloud/node-host/azure/m365Settings.js";
import { ROUTES } from "../../cloud/src/app.js";
import { forgetJwks } from "../../cloud/src/oidc.js";
import { b64u } from "./fakeIdp.js";
import { ORIGIN, stepUpHeaders, type TestCloud, type TestTenant } from "./cloud.js";

export const APP = "0a0a0a0a-1111-4222-8333-444444444444", DIRECTORY = "11111111-2222-4333-8444-555555555555", OTHER_APP = "ffffffff-1111-4222-8333-444444444444";
export const SETTINGS: M365Settings = { tenant: DIRECTORY, clientId: APP, proof: { secret: "a-made-up-client-secret" } };
const LOGIN = `https://login.microsoftonline.com/${DIRECTORY}`, V1 = "https://graph.microsoft.com/v1.0";

export interface Mail { id: string; folder: string; receivedDateTime: string; hasAttachments: boolean; raw: Uint8Array | null; /** What stands in it, by name. */ inside?: string[]; /** Its categories, as people and Purser put them there, and its version. */ categories?: string[]; etag?: number }
export interface FileThere { id: string; parent: string; name: string; folder: boolean; bytes: Uint8Array; cTag: string; eTag: string; by: string; made_by: string }
/** One person at Microsoft: a mailbox, and a drive. */
export class Account {
  folders: { id: string; displayName: string; parent: string | null }[] = [
    { id: "f-inbox", displayName: "Inbox", parent: null }, { id: "f-invoices", displayName: "Invoices", parent: "f-inbox" }, { id: "f-sent", displayName: "Sent", parent: null }, { id: "f-drafts", displayName: "Drafts", parent: null }, { id: "f-deleted", displayName: "Deleted", parent: null }, { id: "f-junk", displayName: "Junk", parent: null }, { id: "f-outbox", displayName: "Outbox", parent: null },
  ];
  mails: Mail[] = [];
  /** What changed in a folder, in order: the list a delta token is a place in. */
  changes: { folder: string; id: string }[] = [];
  files: FileThere[] = [{ id: "root-item", parent: "", name: "Purser", folder: true, bytes: new Uint8Array(), cTag: "c0", eTag: "e0", by: APP, made_by: APP }];
  constructor(readonly oid: string, readonly name: string) {}
  put(m: Omit<Mail, "folder"> & { folder?: string }): void { const mail = { folder: "f-invoices", ...m }; this.mails.push(mail); this.changes.push({ folder: mail.folder, id: m.id }); }
  move(id: string, to: string): void { const m = this.mails.find((x) => x.id === id)!; this.changes.push({ folder: m.folder, id: `-${id}` }); m.folder = to; this.changes.push({ folder: to, id }); }
  /** Read, flagged: the same mail comes by again in the list. */
  touch(id: string): void { this.changes.push({ folder: this.mails.find((x) => x.id === id)!.folder, id }); }
  names(): string[] { const at = (f: FileThere): string => (f.parent && f.parent !== "root-item" ? `${at(this.files.find((x) => x.id === f.parent)!)}/${f.name}` : f.name); return this.files.filter((f) => !f.folder).map(at).sort(); }
}

export class FakeMicrosoft {
  key!: CryptoKeyPair;
  accounts = new Map<string, Account>();
  codes = new Map<string, { account: Account; nonce: string; challenge: string; scope: string }>();
  refresh = new Map<string, { account: Account; scope: string }>();
  access = new Map<string, { account: Account; scope: string }>();
  calls: { method: string; url: string; auth: string; form: Record<string, string>; redirect: string | undefined }[] = [];
  /** Answers instead of the stand-in, when it gives one. */
  wrong: ((method: string, url: URL, form: Record<string, string>) => Response | null) | null = null;
  tamper: ((claims: Record<string, unknown>) => Record<string, unknown>) | null = null;
  page = 50;
  n = 0;
  /** With new keys: those kept from another stand-in are forgotten. */
  async init(): Promise<this> { forgetJwks(); this.key = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]); return this; }
  account(oid: string, name: string): Account { const a = new Account(oid, name); this.accounts.set(oid, a); return a; }
  graphCalls(): string[] { return this.calls.filter((c) => c.url.startsWith(V1)).map((c) => `${c.method} ${c.url.slice(V1.length)}`); }

  /** The person signs in and allows it: the code Microsoft sends back with the browser. */
  allow(url: string, account: Account, o: { less?: boolean } = {}): { code: string; state: string } {
    const q = new URL(url).searchParams, code = `0.AX-${++this.n}`, scope = q.get("scope")!;
    this.codes.set(code, { account, nonce: q.get("nonce")!, challenge: q.get("code_challenge")!, scope: o.less ? "openid profile" : scope });
    return { code, state: q.get("state")! };
  }
  private async idToken(claims: Record<string, unknown>): Promise<string> {
    const h = b64u(JSON.stringify({ alg: "RS256", kid: "ms-1", typ: "JWT" })), b = b64u(JSON.stringify(claims));
    return `${h}.${b}.${b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", this.key.privateKey, new TextEncoder().encode(`${h}.${b}`))))}`;
  }
  now: () => Date = () => new Date();

  fetch = async (at: string, init: RequestInit): Promise<Response> => {
    const url = new URL(at), method = init.method ?? "GET", headers = new Headers(init.headers), auth = headers.get("authorization") ?? "";
    const form = url.hostname === "login.microsoftonline.com" && typeof init.body === "string" ? Object.fromEntries(new URLSearchParams(init.body)) : {};
    this.calls.push({ method, url: at, auth, form, redirect: init.redirect });
    const json = (status: number, b: unknown, h: Record<string, string> = {}) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json", ...h } });
    const no = (status: number, code: string) => json(status, { error: { code, message: "words of theirs that may hold anything" } });
    const instead = this.wrong?.(method, url, form);
    if (instead) return instead;
    if (at === `${LOGIN}/discovery/v2.0/keys`) return json(200, { keys: [{ ...(await crypto.subtle.exportKey("jwk", this.key.publicKey)), kid: "ms-1", use: "sig" }] });
    if (at === `${LOGIN}/oauth2/v2.0/token`) {
      if (form.client_id !== APP || (form.client_secret !== "a-made-up-client-secret" && form.client_assertion !== "identity-token")) return json(401, { error: "invalid_client" });
      const pair = (account: Account, scope: string) => { const n = ++this.n; this.access.set(`access-${n}`, { account, scope }); this.refresh.set(`refresh-${n}`, { account, scope }); return { token_type: "Bearer", access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 3600, scope: scope.replace("offline_access", "").trim() }; };
      if (form.grant_type === "refresh_token") { const r = this.refresh.get(form.refresh_token!); return r ? json(200, pair(r.account, form.scope ? form.scope.split(" ").filter((x) => r.scope.split(" ").includes(x)).join(" ") : r.scope)) : json(400, { error: "invalid_grant" }); }
      const c = this.codes.get(form.code!);
      this.codes.delete(form.code!);
      if (!c || (await challengeOf(form.code_verifier ?? "")) !== c.challenge || form.redirect_uri !== `${ORIGIN}/v1/m365/callback`) return json(400, { error: "invalid_grant" });
      const s = Math.floor(this.now().getTime() / 1000), claims = { iss: `${LOGIN}/v2.0`, aud: APP, tid: DIRECTORY, oid: c.account.oid, sub: `sub-${c.account.oid}`, preferred_username: c.account.name, nonce: c.nonce, iat: s, exp: s + 3600 };
      return json(200, { ...pair(c.account, c.scope), id_token: await this.idToken(this.tamper ? this.tamper(claims) : claims) });
    }
    if (url.origin !== "https://graph.microsoft.com") return new Response("nobody here", { status: 404 });
    const who = this.access.get(auth.replace("Bearer ", ""));
    if (!who) return no(401, "InvalidAuthenticationToken");
    const may = (s: string) => who.scope.includes(`https://graph.microsoft.com/${s}`), p = decodeURIComponent(url.pathname.slice("/v1.0".length)), a = who.account;

    // --- mail
    if (p.startsWith("/me/mailFolders") || p.startsWith("/me/messages")) {
      if (!may("Mail.Read")) return no(403, "ErrorAccessDenied");
      const known: Record<string, string> = { drafts: "f-drafts", sentitems: "f-sent", deleteditems: "f-deleted", junkemail: "f-junk", outbox: "f-outbox" };
      const view = (f: Account["folders"][number]) => ({ id: f.id, displayName: f.displayName, childFolderCount: a.folders.filter((x) => x.parent === f.id).length });
      if (p === "/me/mailFolders") return json(200, { value: a.folders.filter((f) => !f.parent).map(view) });
      const kids = /^\/me\/mailFolders\/([^/]+)\/childFolders$/.exec(p);
      if (kids) return json(200, { value: a.folders.filter((f) => f.parent === kids[1]).map(view) });
      const list = /^\/me\/mailFolders\/([^/]+)\/messages\/delta$/.exec(p);
      if (list) {
        if (!/IdType="ImmutableId"/.test(headers.get("prefer") ?? "")) return no(400, "TheTestWantsIdsThatStay");
        const of = a.changes.map((c, i) => ({ ...c, i })).filter((c) => c.folder === list[1]), from = Number(url.searchParams.get("$skiptoken") ?? url.searchParams.get("$deltatoken") ?? 0);
        const page = of.filter((c) => c.i >= from).slice(0, this.page), rest = of.some((c) => c.i > (page.at(-1)?.i ?? Infinity));
        const link = (k: string, v: number) => `${V1}/me/mailFolders/${list[1]!}/messages/delta?${k}=${v}`;
        return json(200, { value: page.map((c) => { const m = a.mails.find((x) => x.id === c.id); return m ? { "@odata.type": "#microsoft.graph.message", id: m.id, receivedDateTime: m.receivedDateTime, hasAttachments: m.hasAttachments, isDraft: false } : { id: c.id.replace(/^-/, ""), "@removed": { reason: "deleted" } }; }),
          ...(rest ? { "@odata.nextLink": link("$skiptoken", page.at(-1)!.i + 1) } : { "@odata.deltaLink": link("$deltatoken", a.changes.length) }) });
      }
      const inside = /^\/me\/messages\/([^/]+)\/attachments$/.exec(p);
      if (inside) return json(200, { value: (a.mails.find((x) => x.id === inside[1])?.inside ?? []).map((name) => ({ "@odata.type": "#microsoft.graph.fileAttachment", name, contentType: "application/octet-stream" })) });
      const raw = /^\/me\/messages\/([^/]+)\/\$value$/.exec(p);
      if (raw) { const m = a.mails.find((x) => x.id === raw[1]); return m?.raw ? new Response(m.raw as BodyInit, { status: 200, headers: { "content-type": "text/plain" } }) : no(404, "ErrorItemNotFound"); }
      const msg = /^\/me\/messages\/([^/]+)$/.exec(p);
      if (msg) {
        const m = a.mails.find((x) => x.id === msg[1]), view = () => ({ "@odata.etag": `W/"${m!.etag ?? 0}"`, id: m!.id, categories: m!.categories ?? [] });
        if (!/IdType="ImmutableId"/.test(headers.get("prefer") ?? "")) return no(400, "TheTestWantsIdsThatStay");
        if (!m) return no(404, "ErrorItemNotFound");
        if (method === "GET") return json(200, view());
        if (method !== "PATCH" || !may("Mail.ReadWrite")) return no(403, "ErrorAccessDenied");
        const b = JSON.parse(init.body as string) as Record<string, unknown>;
        if (Object.keys(b).join() !== "categories") return no(400, "the test wants nothing else of a mail to change");
        if (headers.get("if-match") !== `W/"${m.etag ?? 0}"`) return no(412, "ErrorIrresolvableConflict");
        m.categories = b.categories as string[]; m.etag = (m.etag ?? 0) + 1;
        // As in Outlook: the mail comes by again in the list of changes.
        a.touch(m.id);
        return json(200, view());
      }
      const one = /^\/me\/mailFolders\/([^/]+)$/.exec(p);
      if (one) { const f = a.folders.find((x) => x.id === (known[one[1]!] ?? one[1])); return f ? json(200, view(f)) : no(404, "ErrorItemNotFound"); }
    }

    // --- files: one drive, "drive-1", in OneDrive and as the document library of the site "sites/Finance"
    const item = (f: FileThere) => ({ id: f.id, name: f.name, webUrl: `https://made-up.sharepoint.com/x/${f.id}`, eTag: f.eTag, cTag: f.cTag, ...(f.folder ? { folder: { childCount: 0 } } : { file: {} }), parentReference: { driveId: "drive-1" }, createdBy: { application: { id: f.made_by } }, lastModifiedBy: { application: { id: f.by } } });
    if (p === "/me/drive/special/approot") return may("Files.ReadWrite.AppFolder") ? json(200, item(a.files[0]!)) : no(403, "accessDenied");
    if (p.startsWith("/sites/")) {
      if (!may("Sites.Selected")) return no(403, "accessDenied");
      if (p === "/sites/made-up.sharepoint.com:/sites/Finance") return json(200, { id: "made-up.sharepoint.com,1,2" });
      if (p === "/sites/made-up.sharepoint.com,1,2/drives") return json(200, { value: [{ id: "drive-0", webUrl: "https://made-up.sharepoint.com/sites/Finance/Shared" }, { id: "drive-1", webUrl: "https://made-up.sharepoint.com/sites/Finance/Shared%20Documents" }] });
      return no(404, "itemNotFound");
    }
    if (p.startsWith("/drives/drive-1/")) {
      if (!may("Files.ReadWrite.AppFolder") && !may("Sites.Selected")) return no(403, "accessDenied");
      if (p === "/drives/drive-1/root:/Paid" || p === "/drives/drive-1/root") return json(200, item(a.files[0]!));
      const bytes = async () => new Uint8Array(await new Response(init.body).arrayBuffer());
      const write = async (f: FileThere) => { const n = ++this.n; f.bytes = await bytes(); f.cTag = `c${n}`; f.eTag = `e${n}`; f.by = APP; return item(f); };
      const m = /^\/drives\/drive-1\/items\/([^/:]+)(?::\/([^:]+?))?(?::?\/(content|children))?$/.exec(p);
      if (!m) return no(400, "invalidRequest");
      const parent = a.files.find((f) => f.id === m[1]);
      if (!parent) return no(404, "itemNotFound");
      const make = (name: string, folder: boolean): FileThere => { const f = { id: `i${++this.n}`, parent: parent.id, name, folder, bytes: new Uint8Array(), cTag: "", eTag: "", by: APP, made_by: APP }; a.files.push(f); return f; };
      if (m[3] === "children" && method === "POST") {
        const b = JSON.parse(init.body as string) as { name: string; "@microsoft.graph.conflictBehavior": string };
        if (a.files.some((f) => f.parent === parent.id && f.name === b.name)) return b["@microsoft.graph.conflictBehavior"] === "fail" ? no(409, "nameAlreadyExists") : no(500, "the test wants fail");
        return json(201, item(make(b.name, true)));
      }
      const f = m[2] ? a.files.find((x) => x.parent === parent.id && x.name === m[2]) : parent;
      if (m[3] === "content" && method === "PUT") {
        if (!m[2]) { if (headers.get("if-match") && headers.get("if-match") !== parent.eTag) return no(412, "preconditionFailed"); return json(200, await write(parent)); }
        if (f && url.searchParams.get("@microsoft.graph.conflictBehavior") === "fail") return no(409, "nameAlreadyExists");
        return json(f ? 200 : 201, await write(f ?? make(m[2], false)));
      }
      return f ? json(200, item(f)) : no(404, "itemNotFound");
    }
    return no(400, "the test does not know this call");
  };
}

/** The part on a test cloud: its tables, and its routes among the Worker's until `off`. */
export async function withM365(c: TestCloud, ms: FakeMicrosoft, more: Partial<M365Deps> = {}): Promise<M365 & { off(): void }> {
  ms.now = () => c.clock.now;
  await m365Tables(c.env.sql);
  const it = m365({ settings: SETTINGS, origin: ORIGIN, sql: c.env.sql, blobs: c.env.blobs, engine: c.env.engine ?? (() => { throw new Error("no engine in this test"); }), proof: null, tell: { sql: c.env.sql }, fetch: ms.fetch, now: () => c.clock.now, ...more });
  ROUTES.push(...it.routes);
  return { ...it, off: () => { ROUTES.splice(ROUTES.length - it.routes.length, it.routes.length); } };
}
/** An owner's own steps in the console, up to a connection. */
export async function connect(c: TestCloud, ms: FakeMicrosoft, t: TestTenant, account: Account, parts: string[] = ["mail"]): Promise<void> {
  const up = await stepUpHeaders(c, t.session, t.ownerPasskey), s = await c.req("POST", "/v1/m365/connect", { key: t.session, headers: up, body: { parts } });
  if (s.status !== 200) throw new Error(`connect: ${JSON.stringify(s.json)}`);
  const r = await c.req("POST", "/v1/m365/finish", { key: t.session, body: ms.allow(s.json.url as string, account) });
  if (r.status !== 201) throw new Error(`finish: ${JSON.stringify(r.json)}`);
}
