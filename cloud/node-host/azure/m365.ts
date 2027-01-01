// Microsoft 365 for a company in this cloud (docs: infra/azure/services/m365.md): an owner connects a work account, chooses one
// Outlook folder whose mails with an invoice come into Purser, and one folder in OneDrive or SharePoint in which each paid invoice
// is filed with its proof, beside the month's workbook. Everything is off until an owner switches it on, part by part.
//
// Nothing here approves, proposes or pays, and nothing that comes from Microsoft is an instruction: a mail is an invoice to read
// and check like any other, and a payment still takes the passkey in Purser. The notice in Teams that a payment waits is not
// here either: Purser Cloud's own alerts send it (../../src/alerts.ts, channel "teams"), to a webhook the company makes in Teams.
//
// The part adds its routes to the Worker's own list, so the Worker's router decides who is asked in, as for every other route:
// sign-in, role, the company, the freeze, the rate limits and the log. The Worker on Cloudflare never loads this file.
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { ROUTES } from "../../src/app.js";
import { AuthError, PasskeyRequired, withinRate } from "../../src/auth.js";
import { ConnectRefused } from "../../src/connect.js";
import { MORE_IN_CONSOLE } from "../../src/console.js";
import type { EventWords } from "../../src/consoleEvents.js";
import { engineStubs, type EngineNamespace } from "../../src/engine/client.js";
import { placementLookup } from "../../src/engine/placement.js";
import { isDemoTenant } from "../../src/guest/guest.js";
import { logEvent } from "../../src/log.js";
import { NOTICE_WORDS, tellEveryOwner, type OwnerNoticeEnv } from "../../src/ownerNotice.js";
import { requireOwnInvoicesOpen } from "../../src/pilotAgreement.js";
import { freezeState } from "../../src/platformFreeze.js";
import { cloudBlobs } from "../../src/sealedFiles.js";
import { useSealingKeys } from "../../src/sealingEnv.js";
import { freshPasskey, StepUpRequired } from "../../src/stepUp.js";
import { SECURITY_ROUTES } from "../../src/securityAudit.js";
import { d1Sql, type Blobs, type Sql } from "../../src/store.js";
import type { EngineApi } from "../../src/engine/api.js";
import { alertsOf, type Bindings } from "../../src/worker.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Mailboxes } from "./events.js";
import { M365_CARD_JS } from "./m365Card.js";
import { CONNECTION_TABLES, Connections, isPart, PARTS, type Part } from "./m365Connection.js";
import { FILE_TABLES, FilesOut } from "./m365Files.js";
import { Graph, GRAPH_ID, GraphRefused, type Fetch } from "./m365Graph.js";
import { Labels } from "./m365Labels.js";
import { MAIL_TABLES, mailFolders, MailIn } from "./m365Mail.js";
import { MailMore, MORE_TABLES } from "./m365More.js";
import type { M365Settings } from "./m365Settings.js";
import { toTellColumn } from "./m365Told.js";
import { say } from "./m365Words.js";
import { monthWorkbook } from "./m365Workbook.js";

type Route = (typeof ROUTES)[number];
type Ctx = Parameters<Route["run"]>[0];

export interface M365Deps {
  settings: M365Settings; origin: string; sql: Sql; blobs: Blobs; engine: (tenantId: string) => EngineApi; proof: TokenSource | null; tell: OwnerNoticeEnv;
  fetch?: Fetch; now?: () => Date;
}
export interface M365 { routes: Route[]; /** One round: every connected company, one after the other. */ round(): Promise<void>; /** Every ten seconds: the mailboxes that are awake. */ tick(): Promise<void>; /** The same for one company, now. */ run(tenantId: string): Promise<void>; /** For the notices from Microsoft (./events.ts). */ mailboxes: Mailboxes; /** Nothing new is begun from here on: no company's turn, no mail, no file. What is under way is finished. */ halt(): void }

const RUN_TABLE = "CREATE TABLE IF NOT EXISTS m365_runs (tenant_id TEXT PRIMARY KEY, at TEXT NOT NULL, trouble TEXT, not_before INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID";
/** Every table that holds something of a company's; a company that is gone from `tenants`, or closed, leaves none of it. */
export const M365_TABLES = ["m365_connections", "m365_states", "m365_folders", "m365_mail", "m365_mail_more", "m365_labels", "m365_places", "m365_files", "m365_runs"] as const;

/** How long a mailbox stays awake: while its card is on a screen (the card asks again in time), and after a mail came or Microsoft said that one did. */
export const AWAKE_MS = { card: 45_000, mail: 10 * 60_000 } as const;
/** How often an awake one is asked. Microsoft allows 10,000 calls in ten minutes for a mailbox; this is 60. */
export const AWAKE_EVERY_MS = 10_000;
export const MOST_AWAKE = 50;

/** What the page says of the last run, by a word of ours (./m365Card.ts has the sentence). */
type Trouble = "signed_out" | "forbidden" | "not_found" | "busy" | "agreement" | "purser";
const JSON_HEADERS = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
const CODE = /^[\x21-\x7e]{1,4096}$/, STATE = /^[A-Za-z0-9_-]{16,200}$/;

/** A signed-in owner with their passkey, never a key, an agent or another sign-in: this account's mail and files are the company's. */
function owner(c: Ctx): string {
  const who = c.caller!;
  if (who.via && who.role === "owner") throw new PasskeyRequired("connect Microsoft 365");
  if (who.kind !== "session" || who.role !== "owner" || who.via || !who.user || isDemoTenant(who.tenantId)) throw new AuthError(403, "only a signed-in owner connects the company's Microsoft 365");
  return who.user;
}
/** And who gave the passkey in the last minutes: for what opens something. */
async function ownerNow(c: Ctx): Promise<string> {
  const user = owner(c);
  if (!(await freshPasskey(c.env.sessionSecret, c.req, c.caller!, c.now, { signIn: false }))) throw new StepUpRequired();
  return user;
}
async function body<T>(c: Ctx, schema: z.ZodType<T>): Promise<T> {
  if (!/^application\/json\s*(?:;|$)/i.test(c.req.headers.get("content-type") ?? "")) throw new ConnectRefused(400, "send the body as JSON");
  const text = await cappedText(c.req, 16_384);
  let raw: unknown = null;
  try { raw = text === null ? null : JSON.parse(text); } catch { /* does not fit, below */ }
  const p = schema.safeParse(raw);
  if (!p.success) throw new ConnectRefused(400, "the body does not fit");
  return p.data;
}
/** What Microsoft refused, to the person at the page: in words of ours. */
function said(e: unknown): never {
  if (!(e instanceof GraphRefused)) throw e;
  if (e.kind === "forbidden") throw new ConnectRefused(403, say("forbidden"));
  if (e.kind === "not_found") throw new ConnectRefused(404, say("not_found"));
  throw new ConnectRefused(502, say(e.kind === "signed_out" ? "ended" : "busy"));
}

/** The tables this part keeps for itself in the cloud's database; the Worker's own migrations know nothing of them. */
export async function m365Tables(sql: Sql): Promise<void> { for (const t of [...CONNECTION_TABLES, ...MAIL_TABLES, ...MORE_TABLES, ...FILE_TABLES, RUN_TABLE]) await sql.run(t); for (const t of ["m365_mail", "m365_files"] as const) await toTellColumn(sql, t); }

export function m365(d: M365Deps): M365 {
  const now = d.now ?? (() => new Date()), fetch_: Fetch = d.fetch ?? ((u, i) => fetch(u, i)), { sql } = d;
  const connections = new Connections({ sql, settings: d.settings, origin: d.origin, fetch: fetch_, now, proof: d.proof, ended: async (tenantId, reason) => {
    // From now on no invoice comes from there: an owner who thinks they do would miss one.
    await tellEveryOwner(d.tell, tenantId, { kind: "m365.ended", actor: "purser", hook: "security.m365_ended", detail: { why: reason === "refused" ? "Microsoft takes the sign-in no more" : "the person who connected it left the company in Purser" } }, now());
  } });
  const more = new MailMore({ sql, engine: d.engine, now }), labels = new Labels({ sql, engine: d.engine, now });
  const mail = new MailIn({ sql, blobs: d.blobs, engine: d.engine, now, tell: d.tell, more, labels }), files = new FilesOut({ sql, blobs: d.blobs, engine: d.engine, now, clientId: d.settings.clientId, tell: d.tell });

  /** Asks Graph with the company's token; once more with a new one when the first is refused, as after a changed password. */
  async function withGraph<T>(tenantId: string, run: (g: Graph) => Promise<T>): Promise<T> {
    for (const anew of [false, true]) {
      const token = await connections.token(tenantId, { anew });
      if (token === null) throw new ConnectRefused(409, say("not_connected"));
      try { return await run(new Graph({ token, fetch: fetch_ })); } catch (e) { if (anew || !(e instanceof GraphRefused && e.kind === "signed_out")) throw e; }
    }
    throw new Error("not reached");
  }
  const parts = async (tenantId: string): Promise<Part[]> => (await connections.view(tenantId)).parts;
  const need = async (tenantId: string, p: Part): Promise<void> => { if (!(await parts(tenantId)).includes(p)) throw new ConnectRefused(409, say("not_allowed")); };
  const noted = (tenantId: string, trouble: Trouble | null, waitMs = 0) => sql.run("INSERT INTO m365_runs (tenant_id, at, trouble, not_before) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET at = excluded.at, trouble = excluded.trouble, not_before = excluded.not_before", [tenantId, now().toISOString(), trouble, waitMs ? now().getTime() + waitMs : 0]);
  const event = (tenantId: string, kind: string, actor: string, detail: Record<string, string>) => tellEveryOwner(d.tell, tenantId, { kind, actor, hook: `security.${kind.replace(".", "_")}`, detail }, now());

  const going = new Map<string, { run: Promise<void>; quick: boolean }>();
  let halted = false;
  /** Whether a run may go on, asked before each mail and each file: this part of the connection is still there, the platform is not frozen and the server does not stop. */
  const stands = async (tenantId: string, kind: Part): Promise<boolean> => !(await freezeState(sql)).on && (await connections.stands(tenantId, kind)) && !halted;
  /** Until when a mailbox is awake, by company. Only here: after a restart it sleeps until something wakes it. */
  const awake = new Map<string, number>();
  const wake = (tenantId: string, ms: number): number => { const to = Math.max(awake.get(tenantId) ?? 0, now().getTime() + ms); awake.set(tenantId, to); return to; };
  /** `quick`: an awake mailbox between two rounds. Its mail only. */
  async function once(tenantId: string, quick = false): Promise<void> {
    // Also in the middle of a round: the freeze is for every company that comes after it.
    if (halted || (await freezeState(sql)).on) return;
    let trouble: Trouble | null = null, wait = 0;
    /** One thing the company switched on. Its trouble is kept for the page, and is no reason to leave the other undone, unless it is the account's. */
    const part = async (run: () => Promise<void>): Promise<boolean> => {
      try { await run(); return true; } catch (e) {
        const g = e instanceof GraphRefused ? e : null;
        trouble ??= g ? (g.kind === "signed_out" || g.kind === "forbidden" || g.kind === "not_found" ? g.kind : "busy") : e instanceof ConnectRefused ? "busy" : "purser";
        wait = Math.max(wait, g?.waitMs ?? 0, g?.kind === "forbidden" || g?.kind === "not_found" ? 3_600_000 : 0);
        logEvent("warn", "m365_run_failed", { tenant: tenantId, trouble, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now());
        return !!g && g.kind !== "signed_out" && g.status !== 429 && g.status !== 0;
      }
    };
    let on: Part[] = [];
    // Asked for also when there is nothing to do: a refresh token nobody uses dies after 90 days, and an owner should hear that it did.
    const goesOn = await part(async () => { if (await connections.token(tenantId) !== null) on = await parts(tenantId); }) && await part(async () => {
      if (!on.includes("mail")) return;
      // Without the company's recorded agreement its own invoices are not taken in, so its mailbox is not read either.
      if (await mail.closed(tenantId)) trouble = "agreement";
      else await withGraph(tenantId, async (g) => {
        const may = () => stands(tenantId, "mail"), mayLabel = async () => (await stands(tenantId, "labels")) && await labels.on(tenantId);
        await mail.look(tenantId, g, may);
        if (await mail.take(tenantId, g, may, mayLabel) > 0) wake(tenantId, AWAKE_MS.mail);
        if (on.includes("labels")) await labels.follow(tenantId, g, mayLabel);
      });
    });
    // A quick look says only what went wrong: that all is well is for a whole run to say.
    if (quick) { if (trouble) await noted(tenantId, trouble, wait); return; }
    const to = (await files.view(tenantId)).kind;
    if (goesOn && to && on.includes(to)) await part(() => withGraph(tenantId, async (g) => { const may = (kind: Part) => stands(tenantId, kind); await files.paid(tenantId, g, may); await files.workbooks(tenantId, g, may); }));
    if ((await connections.view(tenantId)).status === "connected") await noted(tenantId, trouble, wait);
  }
  /** One run of a company at a time: a press on the button while one goes on gets that one. A whole run waits for a quick look, which leaves the files undone, and then runs. */
  const run = async (tenantId: string, quick = false): Promise<void> => {
    for (let g = going.get(tenantId); g; g = going.get(tenantId)) { if (quick || !g.quick) return g.run; await g.run.catch(() => undefined); }
    const r = once(tenantId, quick).finally(() => { going.delete(tenantId); });
    going.set(tenantId, { run: r, quick });
    return r;
  };
  const mayAsk = async (tenantId: string): Promise<boolean> => ((await sql.first<{ not_before: number }>("SELECT not_before FROM m365_runs WHERE tenant_id = ?", [tenantId]))?.not_before ?? 0) <= now().getTime();
  /** Every ten seconds: the mailboxes that are awake, side by side, each once at a time and none while Microsoft said "later". */
  async function tick(): Promise<void> {
    for (const [t, to] of awake) if (to <= now().getTime()) awake.delete(t);
    // More than are asked at once take turns: the ones that were asked go to the end of the row.
    const turn = [...awake].slice(0, MOST_AWAKE);
    for (const [t, to] of turn) { awake.delete(t); awake.set(t, to); }
    await Promise.all(turn.map(async ([t]) => {
      try { if (!halted && !going.has(t) && await mayAsk(t) && await connections.stands(t, "mail")) await run(t, true); } catch (e) { logEvent("error", "m365_awake_broke", { tenant: t, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now()); }
    }));
  }
  async function round(): Promise<void> {
    // A company that closed, or whose data is gone, leaves nothing here. The tokens first.
    for (const t of M365_TABLES) await sql.run(`DELETE FROM ${t} WHERE tenant_id NOT IN (SELECT id FROM tenants WHERE closed_at IS NULL)`);
    await sql.run("DELETE FROM m365_states WHERE expires_at < ?", [now().getTime()]);
    for (const tenantId of await connections.connected()) {
      if (halted) return;
      const held = await sql.first<{ not_before: number }>("SELECT not_before FROM m365_runs WHERE tenant_id = ?", [tenantId]);
      if (held && held.not_before > now().getTime()) continue;
      try { await run(tenantId); } catch (e) { logEvent("error", "m365_run_broke", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now()); }
    }
  }

  const routes: Route[] = [
    { method: "GET", path: "/v1/m365", summary: "Microsoft 365: whether the company's account is connected, what it is used for and how the last run went. No token, no address of a mail.", need: "admin", run: async (c) => {
      owner(c);
      const t = c.caller!.tenantId, last = await sql.first<{ at: string; trouble: Trouble | null }>("SELECT at, trouble FROM m365_runs WHERE tenant_id = ?", [t]);
      return json(200, { connection: await connections.view(t), mail: { ...(await mail.view(t)), recent: await more.recent(t), labels: await labels.on(t) }, files: await files.view(t), last_run: last ? { at: last.at, trouble: last.trouble } : null, rule: "Purser reads one Outlook folder and writes in one folder. Nothing at Microsoft can approve a payment: only the passkey in Purser can." });
    } },
    { method: "POST", path: "/v1/m365/connect", summary: "Start connecting Microsoft 365: { parts: [mail | labels | onedrive | sharepoint] }. A signed-in owner after a fresh passkey assertion. Answers Microsoft's own sign-in and consent address.", need: "admin", run: async (c) => {
      const user = await ownerNow(c), b = await body(c, z.object({ parts: z.array(z.enum(Object.keys(PARTS) as [Part, ...Part[]])).min(1).max(4) }).strict());
      await requireOwnInvoicesOpen(sql, c.caller!.tenantId, c.now);
      return json(200, await connections.start(c.caller!.tenantId, user, b.parts));
    } },
    { method: "GET", path: "/v1/m365/callback", summary: "Where Microsoft sends the owner's browser back: hands the code and the state to the console, in the part of the address no server sees. Stores nothing.", need: "public", run: async (c) => {
      const q = c.url.searchParams, code = q.get("code") ?? "", state = q.get("state") ?? "";
      const out = new URLSearchParams(CODE.test(code) && STATE.test(state) ? { m365: "back", code, state } : { m365: "refused" });
      return new Response(null, { status: 302, headers: { location: `${d.origin}/#/connections?${out.toString()}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    } },
    { method: "POST", path: "/v1/m365/finish", summary: "Finish connecting: { code, state } by the owner who started it. The tokens are kept sealed for this company only and are never answered.", need: "admin", run: async (c) => {
      const user = owner(c), t = c.caller!.tenantId, b = await body(c, z.object({ code: z.string().regex(CODE), state: z.string().regex(STATE) }).strict());
      await requireOwnInvoicesOpen(sql, t, c.now);
      const { other } = await connections.finish(t, user, b.code, b.state);
      // Another mailbox: the folders chosen in the one before name nothing here.
      if (other) { await mail.forget(t); await files.stop(t); }
      await noted(t, null);
      await event(t, "m365.connected", user, { person: user, reads_or_writes: (await parts(t)).join(", ") });
      return json(201, { connection: await connections.view(t) });
    } },
    { method: "DELETE", path: "/v1/m365", summary: "Disconnect Microsoft 365: Purser's tokens go at once, and nothing is read or written there any more. Microsoft offers an app no way to take its own permission away: the answer says where a person does.", need: "admin", run: async (c) => {
      const user = owner(c), t = c.caller!.tenantId, ended = await connections.end(t, "owner");
      // Which mails came in and which files were written stays known (ids and names, no token): after connecting again nothing comes twice.
      await mail.stop(t); await files.stop(t); await labels.stop(t);
      awake.delete(t);
      await sql.run("DELETE FROM m365_runs WHERE tenant_id = ?", [t]);
      if (ended) await event(t, "m365.disconnected", user, { person: user });
      return json(200, { disconnected: ended, note: say("where_to_revoke") });
    } },
    { method: "GET", path: "/v1/m365/folders", summary: "The Outlook folders of the connected account to choose from, by name. Nothing in them is read.", need: "admin", run: async (c) => {
      owner(c); await need(c.caller!.tenantId, "mail");
      return json(200, { items: await withGraph(c.caller!.tenantId, mailFolders).catch(said) });
    } },
    { method: "POST", path: "/v1/m365/mail", summary: "Choose the one Outlook folder whose mails with an attachment come into Purser from now on: { folder_id }, or { folder_id: null } to stop. A signed-in owner after a fresh passkey assertion; stopping asks for none.", need: "admin", run: async (c) => {
      const t = c.caller!.tenantId, user = owner(c), b = await body(c, z.object({ folder_id: z.string().regex(GRAPH_ID).nullable() }).strict());
      if (b.folder_id === null) { await mail.stop(t); await labels.stop(t); await connections.drop(t, "labels"); awake.delete(t); await event(t, "m365.mail_off", user, { person: user }); return json(200, { mail: await mail.view(t) }); }
      const id = b.folder_id;
      await ownerNow(c); await need(t, "mail"); await requireOwnInvoicesOpen(sql, t, c.now);
      const f = await withGraph(t, (g) => mail.choose(t, g, id, user)).catch(said);
      if (!f) throw new ConnectRefused(404, say("no_folder"));
      await noted(t, null);
      wake(t, AWAKE_MS.mail);
      await event(t, "m365.mail_on", user, { person: user, name: f.name });
      return json(200, { mail: await mail.view(t) });
    } },
    { method: "POST", path: "/v1/m365/files", summary: "Choose where each paid invoice, its proof and the month's workbook are filed: { to: onedrive } (Purser's own folder there), { to: sharepoint, link } (a folder's address), or { to: null } to stop. A signed-in owner after a fresh passkey assertion; stopping asks for none.", need: "admin", run: async (c) => {
      const t = c.caller!.tenantId, user = owner(c);
      const b = await body(c, z.discriminatedUnion("to", [z.object({ to: z.literal("onedrive") }).strict(), z.object({ to: z.literal("sharepoint"), link: z.string().min(10).max(3000) }).strict(), z.object({ to: z.null() }).strict()]));
      if (b.to === null) { await files.stop(t); await event(t, "m365.files_off", user, { person: user }); return json(200, { files: await files.view(t) }); }
      const to = b;
      await ownerNow(c); await need(t, to.to);
      await withGraph(t, (g) => (to.to === "onedrive" ? files.chooseOneDrive(t, g, user) : files.chooseSharePoint(t, g, to.link, user))).catch(said);
      await noted(t, null);
      const v = await files.view(t);
      await event(t, "m365.files_on", user, { person: user, name: v.folder ?? "" });
      return json(200, { files: v });
    } },
    { method: "POST", path: "/v1/m365/awake", summary: "The card is on a screen: the chosen folder is looked at every ten seconds for the next 45. Reads what a run reads, and nothing else.", need: "admin", run: async (c) => {
      owner(c);
      const t = c.caller!.tenantId;
      if (!(await withinRate(sql, `m365awake:${t}`, c.now, { windowSec: 60, max: 12 }))) throw new ConnectRefused(409, say("just_looked"));
      if (!(await connections.stands(t, "mail")) || !(await mail.view(t)).folder) throw new ConnectRefused(409, say("not_connected"));
      return json(200, { awake_until: new Date(wake(t, AWAKE_MS.card)).toISOString(), every_seconds: AWAKE_EVERY_MS / 1000 });
    } },
    { method: "POST", path: "/v1/m365/labels", summary: "Say on each mail in Outlook how far Purser is with it: { on: true, only_invoices: true } after Microsoft allowed it and a fresh passkey assertion, for a mailbox that is only for invoices; { on: false } stops at once. Seven fixed words; what others put on a mail stays.", need: "admin", run: async (c) => {
      const t = c.caller!.tenantId, user = owner(c), b = await body(c, z.discriminatedUnion("on", [z.object({ on: z.literal(true), only_invoices: z.literal(true) }).strict(), z.object({ on: z.literal(false) }).strict()]));
      if (!b.on) { const was = await labels.stop(t); await connections.drop(t, "labels"); if (was) await event(t, "m365.labels_off", user, { person: user }); return json(200, { labels: false }); }
      await ownerNow(c); await need(t, "labels");
      if (!(await mail.view(t)).folder) throw new ConnectRefused(409, say("no_folder"));
      await labels.start(t, user);
      await event(t, "m365.labels_on", user, { person: user });
      return json(200, { labels: true });
    } },
    { method: "GET", path: "/v1/m365/times", summary: "When each of the newest 200 mails from Outlook was found, fetched, filed, paid and told, with the numbers of its invoices, for the record of how long it takes (scripts/outlook-record.ts). No sender and no subject.", need: "admin", run: async (c) => {
      owner(c);
      return json(200, { read_at: now().toISOString(), items: await more.times(c.caller!.tenantId) });
    } },
    { method: "POST", path: "/v1/m365/run", summary: "Look now, instead of within a few minutes. Answers how it went.", need: "admin", run: async (c) => {
      owner(c);
      const t = c.caller!.tenantId;
      if (!(await withinRate(sql, `m365run:${t}`, c.now, { windowSec: 60, max: 4 }))) throw new ConnectRefused(409, say("just_looked"));
      if ((await connections.view(t)).status !== "connected") throw new ConnectRefused(409, say("not_connected"));
      await run(t);
      return json(200, { last_run: await sql.first("SELECT at, trouble FROM m365_runs WHERE tenant_id = ?", [t]) });
    } },
    { method: "GET", path: "/v1/m365/workbook/{month}", summary: "The month (2026-12) as the Excel workbook Purser files: the booked lines of its invoices, what was paid in it and what is not in it yet. Needs no connection.", need: "admin", run: async (c) => {
      owner(c);
      const month = c.params[0]!;
      if (!/^20\d{2}-(?:0[1-9]|1[0-2])$/.test(month)) throw new ConnectRefused(400, "a month is like 2026-12");
      const { bytes } = await monthWorkbook(sql, c.caller!.tenantId, month);
      return new Response(bytes as BodyInit, { status: 200, headers: { "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "content-disposition": `attachment; filename="purser-${month}.xlsx"`, "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } },
  ];
  const mailboxes: Mailboxes = {
    list: async () => (await sql.all<{ tenant_id: string; folder_id: string; parts: string }>("SELECT c.tenant_id, f.folder_id, c.parts FROM m365_connections c JOIN tenants t ON t.id = c.tenant_id JOIN m365_folders f ON f.tenant_id = c.tenant_id WHERE c.status = 'connected' AND t.closed_at IS NULL ORDER BY c.tenant_id"))
      .filter((r) => r.parts.split(" ").filter(isPart).includes("mail")).map((r) => ({ tenantId: r.tenant_id, folderId: r.folder_id })),
    token: (t, o) => connections.token(t, o),
    look: async (t) => {
      // One that goes on may have asked for the new mails already: the look that was asked for begins after it.
      await going.get(t)?.run.catch(() => undefined);
      const held = await sql.first<{ not_before: number }>("SELECT not_before FROM m365_runs WHERE tenant_id = ?", [t]);
      // Microsoft says that a mail came: the next ones are often not far behind it.
      wake(t, AWAKE_MS.mail);
      if (held && held.not_before > now().getTime()) return;
      await run(t);
    },
    round,
  };
  return { routes, round, tick, run, mailboxes, halt: () => { halted = true; } };
}

/** What the owners are told, in English and Dutch: the first goes in the notice, both in their list of what happened. */
const NOTICES: EventWords = {
  "m365.connected": ["Microsoft 365 was connected", "Microsoft 365 is gekoppeld"],
  "m365.disconnected": ["Microsoft 365 was disconnected", "Microsoft 365 is ontkoppeld"],
  "m365.ended": ["Microsoft 365 is not connected any more: no invoice comes in from Outlook until an owner connects it again", "Microsoft 365 is niet meer gekoppeld: er komt geen factuur uit Outlook tot een eigenaar het opnieuw koppelt"],
  "m365.mail_on": ["Purser takes invoices from an Outlook folder from now on", "Purser neemt vanaf nu facturen aan uit een map in Outlook"],
  "m365.mail_off": ["Purser takes no invoices from Outlook any more", "Purser neemt geen facturen meer aan uit Outlook"],
  "m365.labels_on": ["Purser says on each mail in Outlook how far it is, from now on", "Purser zet vanaf nu op elke mail in Outlook hoever het is"],
  "m365.labels_off": ["Purser puts nothing on a mail in Outlook any more", "Purser zet niets meer op mails in Outlook"],
  "m365.mail_waits": ["Microsoft does not give Purser some mails of your Outlook folder", "Microsoft geeft Purser enkele mails uit je map in Outlook niet"],
  "m365.mail_given_up": ["Some mails of your Outlook folder never came into Purser", "Enkele mails uit je map in Outlook zijn nooit in Purser gekomen"],
  "m365.files_wait": ["Purser could not file some paid invoices in your Microsoft folder", "Purser kon enkele betaalde facturen niet opbergen in je map bij Microsoft"],
  "m365.files_on": ["Purser files paid invoices in a Microsoft folder from now on", "Purser bergt betaalde facturen vanaf nu op in een map bij Microsoft"],
  "m365.files_off": ["Purser files nothing at Microsoft any more", "Purser bergt niets meer op bij Microsoft"],
};

/** How often every company is looked at. */
const EVERY_MS = 2 * 60_000;

/**
 * Switches it on in this process, once, before the first request: its tables, its routes among the Worker's, its card on the
 * console's page and its clock. `stop`: nothing new is begun, whoever calls the round (./events.ts, or the clock here), and what is under way is waited for.
 */
export async function startM365(o: { settings: M365Settings; bindings: Bindings; proof: TokenSource | null; everyMs?: number; /** False: ./events.ts calls the round. */ clock?: boolean }): Promise<{ mailboxes: Mailboxes; /** Gives it its own clock after all: ./events.ts did not start. */ alone(): void; stop(): Promise<void> }> {
  const b = o.bindings, sql = d1Sql(b.DB);
  await useSealingKeys(b, sql).ready();
  const engine = engineStubs(b.ENGINE as EngineNamespace, placementLookup(sql));
  const it = m365({ settings: o.settings, origin: b.ORIGIN, sql, blobs: cloudBlobs(b, sql), engine, proof: o.proof, tell: { sql, outbound: (u, i) => fetch(u, i), alerts: alertsOf(b) } });
  await m365Tables(sql);
  ROUTES.push(...it.routes);
  for (const [kind, [en]] of Object.entries(NOTICES)) NOTICE_WORDS[kind] = en;
  MORE_IN_CONSOLE.events = { ...MORE_IN_CONSOLE.events, ...NOTICES };
  // In the security log as every other connection of an account.
  for (const r of ["POST /v1/m365/finish", "DELETE /v1/m365", "POST /v1/m365/mail", "POST /v1/m365/files", "POST /v1/m365/labels"]) SECURITY_ROUTES[r] = "access.change";
  SECURITY_ROUTES["GET /v1/m365/workbook/{month}"] = "data.export";
  MORE_IN_CONSOLE.connections = M365_CARD_JS;
  let under: Promise<void> | null = null, timer: ReturnType<typeof setInterval> | undefined;
  const alone = (): void => { timer ??= setInterval(() => {
    under ??= it.round().catch((e: unknown) => { logEvent("error", "m365_round_failed", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }).finally(() => { under = null; });
  }, o.everyMs ?? EVERY_MS); };
  if (o.clock !== false) alone();
  // The awake ones, whoever calls the round: each company keeps its own turn, so a slow one holds up no other.
  const quick = new Set<Promise<void>>(), often = setInterval(() => { const q = it.tick().catch(() => undefined).finally(() => { quick.delete(q); }); quick.add(q); }, AWAKE_EVERY_MS);
  logEvent("info", "m365_on", { proof: "secret" in o.settings.proof ? "secret" : "identity" });
  return { mailboxes: it.mailboxes, alone, stop: async () => { clearInterval(timer); clearInterval(often); it.halt(); await Promise.all([under, ...quick]); } };
}
