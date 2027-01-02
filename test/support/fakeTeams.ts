// A stand-in for Microsoft in the tests of the Node host's Teams app (cloud/node-host/azure/teams.ts): Entra's keys and token
// endpoint, the token Teams gives a tab, and Teams' own conversations, shaped like Microsoft's pages (read 29 December 2026).
// Teams takes a message only for somebody who has the app, and changes only one it knows. No network, no real address, no secret.
import { challengeOf } from "../../src/lib/oauth.js";
import { teams, teamsTables, type Teams, type TeamsDeps } from "../../cloud/node-host/azure/teams.js";
import type { TeamsSettings } from "../../cloud/node-host/azure/teamsSettings.js";
import { ROUTES } from "../../cloud/src/app.js";
import { forgetJwks } from "../../cloud/src/oidc.js";
import { b64u } from "./fakeIdp.js";
import { ORIGIN, stepUpHeaders, type TestCloud, type TestTenant } from "./cloud.js";

export const TEAMS_APP = "0b0b0b0b-1111-4222-8333-444444444444", TEAMS_DIRECTORY = "22222222-2222-4333-8444-555555555555", TEAMS_DESKTOP = "1fec8e78-bce4-4aaf-ab1b-5451cc387264";
export const TEAMS_SETTINGS: TeamsSettings = { tenant: TEAMS_DIRECTORY, clientId: TEAMS_APP, proof: { secret: "a-made-up-client-secret" }, notices: true };
export const ANNA = "aaaaaaaa-0000-4000-8000-000000000001", BORIS = "bbbbbbbb-0000-4000-8000-000000000002";
/** A chat of several that Purser's bot was put in, as Teams names one. */
export const ROOM = "19:made-up-finance@thread.v2";
const LOGIN = `https://login.microsoftonline.com/${TEAMS_DIRECTORY}`, BOT = "https://smba.trafficmanager.net/";

export interface PartThere { type: string; text?: string; size?: string; color?: string; style?: string; inlines?: { type: string; text: string }[]; columns?: { style: string; items: PartThere[] }[] }
export interface CardThere { type: string; content: { version: string; body: PartThere[]; actions: { type: string; title: string; url: string }[] } }
export interface MessageThere { id: string; /** Who sees it: one person, or "all" in a chat of several. */ person: string; /** The chat of several it stands in; else the one between the bot and that person. */ room?: string; about?: string; activity: { type: string; summary: string; attachments: CardThere[] }; changed: number; gone: boolean }
/** Every word a message shows, its lines one below the other. */
export const wordsOf = (m: Pick<MessageThere, "activity">): string => { const of = (b: PartThere): string => b.text ?? (b.columns ? b.columns.map((x) => x.items.map(of).join(" ")).join(" | ") : b.inlines!.map((i) => i.text).join("")); return m.activity.attachments[0]!.content.body.map(of).join("\n"); };

export class FakeTeams {
  key!: CryptoKeyPair;
  stranger!: CryptoKeyPair;
  codes = new Map<string, { oid: string; name: string; nonce: string; challenge: string }>();
  /** Who has Purser's app in Teams. */
  installed = new Set<string>([ANNA, BORIS]);
  messages: MessageThere[] = [];
  /** The chats of several that have the bot, and who is in each. */
  rooms = new Map<string, Set<string>>();
  /** For which channels the bot service's key is good. */
  endorsed = ["msteams", "webchat"];
  calls: { method: string; url: string; auth: string; redirect: string | undefined; form: Record<string, string>; body: string }[] = [];
  /** Answers instead of the stand-in, when it gives one; "lost", or an answer in `after`: the stand-in did it all the same, and only its own answer does not arrive. */
  wrong: ((method: string, url: string) => Response | "lost" | { after: Response } | null) | null = null;
  tamper: ((claims: Record<string, unknown>) => Record<string, unknown>) | null = null;
  service = `${BOT}emea/`;
  n = 0;
  now: () => Date = () => new Date();
  async init(): Promise<this> {
    forgetJwks();
    const make = () => crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
    [this.key, this.stranger] = [await make(), await make()];
    return this;
  }
  there(person = ANNA): MessageThere[] { return this.messages.filter((m) => m.person === person && !m.gone); }
  asked(host = BOT): string[] { return this.calls.filter((c) => c.url.startsWith(host)).map((c) => `${c.method} ${c.url.slice(host.length)}`); }

  async sign(claims: Record<string, unknown>, o: { key?: CryptoKeyPair; head?: Record<string, unknown> } = {}): Promise<string> {
    const h = b64u(JSON.stringify({ alg: "RS256", kid: "tm-1", typ: "JWT", ...o.head })), b = b64u(JSON.stringify(claims));
    return `${h}.${b}.${b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", (o.key ?? this.key).privateKey, new TextEncoder().encode(`${h}.${b}`))))}`;
  }
  tabClaims(oid = ANNA): Record<string, unknown> {
    const s = Math.floor(this.now().getTime() / 1000);
    return { ver: "2.0", iss: `${LOGIN}/v2.0`, aud: TEAMS_APP, tid: TEAMS_DIRECTORY, oid, sub: `sub-${oid}`, azp: TEAMS_DESKTOP, scp: "access_as_user", iat: s - 300, nbf: s - 300, exp: s + 3_900, preferred_username: "someone@made-up.example", name: "Someone Made Up" };
  }
  tabToken(oid = ANNA, change: Record<string, unknown> = {}): Promise<string> { return this.sign({ ...this.tabClaims(oid), ...change }); }

  /** What Teams sends the bot, and its token. `a`, `claims`, `o`: what is different in it. */
  activity(text: string, a: Record<string, unknown> = {}, who = ANNA): Record<string, unknown> {
    return { type: "message", id: `17${++this.n}`, timestamp: this.now().toISOString(), serviceUrl: this.service, channelId: "msteams", from: { id: `29:${who}`, name: "Somebody Made Up", aadObjectId: who }, conversation: { conversationType: "personal", id: `a:${who}`, tenantId: TEAMS_DIRECTORY }, recipient: { id: `28:${TEAMS_APP}`, name: "Purser" }, text, textFormat: "plain", locale: "en-GB", channelData: { tenant: { id: TEAMS_DIRECTORY } }, ...a };
  }
  inRoom(room = ROOM): Record<string, unknown> { return { conversation: { conversationType: "groupChat", isGroup: true, id: room, tenantId: TEAMS_DIRECTORY } }; }
  botToken(claims: Record<string, unknown> = {}, o: Parameters<FakeTeams["sign"]>[1] = {}): Promise<string> {
    const s = Math.floor(this.now().getTime() / 1000);
    return this.sign({ iss: "https://api.botframework.com", aud: TEAMS_APP, nbf: s - 60, exp: s + 3_600, serviceurl: this.service, ...claims }, { ...o, head: { kid: "bf-1", ...o.head } });
  }

  /** The person signs in at Microsoft: the code that comes back with the browser. */
  allow(url: string, oid = ANNA, name = "anna@made-up.example"): { code: string; state: string } {
    const q = new URL(url).searchParams, code = `0.TM-${++this.n}`;
    this.codes.set(code, { oid, name, nonce: q.get("nonce")!, challenge: q.get("code_challenge")! });
    return { code, state: q.get("state")! };
  }

  fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method ?? "GET", auth = new Headers(init.headers).get("authorization") ?? "", body = typeof init.body === "string" ? init.body : "", form = url.startsWith(LOGIN) ? Object.fromEntries(new URLSearchParams(body)) : {};
    this.calls.push({ method, url, auth, redirect: init.redirect, form, body });
    const w = this.wrong?.(method, url) ?? null;
    if (w instanceof Response) return w;
    const r = await this.answer(method, url, auth, form, body);
    if (w === "lost") throw new TypeError("fetch failed");
    return w ? w.after : r;
  };
  private async answer(method: string, url: string, auth: string, form: Record<string, string>, body: string): Promise<Response> {
    const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { "content-type": "application/json" } });
    if (url === `${LOGIN}/discovery/v2.0/keys`) return json(200, { keys: [{ ...await crypto.subtle.exportKey("jwk", this.key.publicKey), kid: "tm-1", use: "sig" }] });
    if (url === `${LOGIN}/oauth2/v2.0/token`) {
      if (form.client_id !== TEAMS_APP || form.client_secret !== "a-made-up-client-secret") return json(401, { error: "invalid_client" });
      if (form.grant_type === "client_credentials") return form.scope === "https://api.botframework.com/.default" ? json(200, { access_token: "bot-token", expires_in: 3_599, token_type: "Bearer" }) : json(400, { error: "invalid_scope" });
      const c = this.codes.get(form.code ?? "");
      this.codes.delete(form.code ?? "");
      if (!c || await challengeOf(form.code_verifier ?? "") !== c.challenge) return json(400, { error: "invalid_grant" });
      const s = Math.floor(this.now().getTime() / 1000), claims = { iss: `${LOGIN}/v2.0`, aud: TEAMS_APP, tid: TEAMS_DIRECTORY, oid: c.oid, sub: `sub-${c.oid}`, nonce: c.nonce, iat: s, exp: s + 3_600, preferred_username: c.name };
      return json(200, { access_token: "never-kept", id_token: await this.sign(this.tamper ? this.tamper(claims) : claims), expires_in: 3_599 });
    }
    if (url === "https://login.botframework.com/v1/.well-known/openidconfiguration") return json(200, { issuer: "https://api.botframework.com", jwks_uri: "https://login.botframework.com/v1/.well-known/keys", id_token_signing_alg_values_supported: ["RS256"] });
    if (url === "https://login.botframework.com/v1/.well-known/keys") return json(200, { keys: [{ ...await crypto.subtle.exportKey("jwk", this.key.publicKey), kid: "bf-1", use: "sig", endorsements: this.endorsed }] });
    if (url.startsWith(BOT)) {
      if (auth !== "Bearer bot-token") return json(401, {});
      const m = /\/v3\/conversations(?:\/([^/]+)\/activities(?:\/([^/?]+))?)?(\?isTargetedActivity=true)?$/.exec(url), chat = m?.[1] ? decodeURIComponent(m[1]) : null, id = m?.[2] ? decodeURIComponent(m[2]) : null;
      if (method === "POST" && !chat) {
        const b = JSON.parse(body) as { tenantId: string; members: { id: string }[] };
        return b.tenantId === TEAMS_DIRECTORY && this.installed.has(b.members[0]!.id) ? json(201, { id: `a:${b.members[0]!.id}`, serviceUrl: this.service }) : json(403, { error: { code: "ForbiddenOperationException" } });
      }
      const room = this.rooms.get(chat!);
      if (room || chat!.startsWith("19:")) {
        // A chat of several: 403 where the bot is not in it, and what is for one person needs one who is.
        if (!room) return json(403, { error: { code: "BotNotInConversationRoster" } });
        const a = body ? JSON.parse(body) as MessageThere["activity"] & { recipient?: { id: string }; entities?: { messageId: string }[] } : null, to = a?.recipient?.id.replace(/^29:/, "");
        if (method === "POST") { if (m![3] && !(to && room.has(to))) return json(400, { error: { code: "Bad argument" } }); const made = { id: `1:${++this.n}`, person: m![3] ? to! : "all", room: chat!, ...(a!.entities ? { about: a!.entities[0]!.messageId } : {}), activity: a!, changed: 0, gone: false }; this.messages.push(made); return json(201, { id: made.id }); }
        const at = this.messages.find((x) => x.id === id && x.room === chat && !x.gone);
        if (!at) return json(404, {});
        if (method === "DELETE") { at.gone = true; return new Response(null, { status: 200 }); }
        at.activity = a!; at.changed++;
        return json(200, { id });
      }
      const person = chat!.slice(2);
      if (!this.installed.has(person)) return json(403, { errorCode: 209 });
      if (method === "POST") { const made = { id: `1:${++this.n}`, person, activity: JSON.parse(body) as MessageThere["activity"], changed: 0, gone: false }; this.messages.push(made); return json(201, { id: made.id }); }
      const at = this.messages.find((x) => x.id === id && x.person === person && !x.gone);
      if (!at) return json(404, {});
      if (method === "DELETE") { at.gone = true; return new Response(null, { status: 200 }); }
      at.activity = JSON.parse(body) as MessageThere["activity"]; at.changed++;
      return json(200, { id });
    }
    throw new Error(`the stand-in knows no ${method} ${url}`);
  }
}

export async function withTeams(c: TestCloud, ms: FakeTeams, more: Partial<TeamsDeps> = {}): Promise<Teams & { off(): void }> {
  ms.now = () => c.clock.now;
  await teamsTables(c.env.sql);
  const it = teams({ settings: TEAMS_SETTINGS, origin: ORIGIN, sql: c.env.sql, proof: null, tell: { sql: c.env.sql }, fetch: ms.fetch, now: () => c.clock.now, ...more });
  ROUTES.push(...it.routes);
  return { ...it, off: () => { ROUTES.splice(ROUTES.length - it.routes.length, it.routes.length); } };
}
/** A person's own steps in the console, up to a tie. */
export async function tie(c: TestCloud, ms: FakeTeams, p: Pick<TestTenant, "session" | "ownerPasskey">, oid = ANNA): Promise<{ status: number; json: Record<string, unknown> }> {
  const s = await c.req("POST", "/v1/teams/tie", { key: p.session, headers: await stepUpHeaders(c, p.session, p.ownerPasskey), body: {} });
  if (s.status !== 200) return s;
  return c.req("POST", "/v1/teams/finish", { key: p.session, body: ms.allow(s.json.url as string, oid) });
}

/** An invoice in the cloud's copy of the company's record, as a sync writes it. */
export async function invoice(c: TestCloud, tenantId: string, id: string, o: { status?: string; vendor?: string; total?: string; currency?: string; due?: string; findings?: unknown; proposal?: string | null; at?: string; paid?: string; /** What was read of it besides, its document, and any other field of the row. */ reading?: object; doc?: string; more?: object } = {}): Promise<void> {
  const at = o.at ?? c.clock.now.toISOString(), status = o.status ?? "waiting_cfo", vendor = o.vendor ?? "Bergtex Textil GmbH", total = o.total ?? "1309.00", currency = o.currency ?? "EUR", due = o.due ?? "2026-11-16";
  const body = { id, vendor, invoice_no: "BTX-21", due_date: due, currency, total, doc_kind: "invoice", findings: o.findings === undefined ? [] : o.findings, proposal_id: o.proposal !== undefined ? o.proposal : ["waiting_cfo", "paid"].includes(status) ? `P-${id}` : null, iban_last4: "4321", review_note: "a note with NL91ABNA0417164300 in it", ...(o.reading ? { reading: { vendor, invoice_no: "BTX-21", due_date: due, currency, total, ...o.reading } } : {}), ...o.more };
  await c.env.sql.run(`INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, 'x')
    ON CONFLICT DO UPDATE SET vendor = excluded.vendor, due_date = excluded.due_date, total = excluded.total, status = excluded.status, updated_at = excluded.updated_at, body_json = excluded.body_json`, [tenantId, id, vendor, (o.reading as { invoice_no?: string } | undefined)?.invoice_no ?? "BTX-21", due, currency, total, status, o.doc ?? "", at, at, JSON.stringify(body)]);
  if (o.paid) await c.env.sql.run("INSERT OR REPLACE INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 1, '{}', 'x')", [tenantId, `T-${id}`, id, o.paid, at]);
}
/** A row of the company's audit log: what became of an invoice's payment. */
export async function audit(c: TestCloud, tenantId: string, event: string, subject: string, payload: object = {}): Promise<void> {
  const seq = ((await c.env.sql.first<{ n: number | null }>("SELECT MAX(seq) AS n FROM audit_rows WHERE tenant_id = ?", [tenantId]))?.n ?? 0) + 1;
  await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'x', ?, ?, ?, 'x', 'x')", [tenantId, seq, c.clock.now.toISOString(), event, subject, JSON.stringify(payload)]);
}
