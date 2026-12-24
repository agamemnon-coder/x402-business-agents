// The routes of "Bills from a folder or mailbox" (docs/integrations/bills-from-folders.md). A signed-in owner connects,
// chooses the folder and disconnects, each with a fresh passkey (../stepUp.ts); every owner is told; no answer ever
// holds a token. None of these routes files, approves or pays anything: ./look.ts files what it finds.

import { z } from "zod";
import { BILL_SOURCES, type BillSource } from "../../../src/lib/billOrigin.js";
import type { AlertProviders } from "../alerts.js";
import { AuthError, PasskeyRequired, withinRate, type Caller } from "../auth.js";
import type { EngineApi } from "../engine/api.js";
import type { Outbound } from "../monitor.js";
import { tellEveryOwner } from "../ownerNotice.js";
import { requireOwnInvoicesOpen } from "../pilotAgreement.js";
import type { Sql } from "../store.js";
import { SOURCES, type SourcesEnv } from "./providers.js";
import { chooseFolder, disconnectSource, finishSource, folderChoices, retryFile, sourcesView, SourcesRefused, startSource } from "./store.js";

export interface SourcesCtx {
  req: Request; url: URL; params: string[]; now: Date; caller: Caller | null;
  env: { sql: Sql; origin: string; sources?: SourcesEnv; engine?: (tenantId: string) => EngineApi; outbound?: Outbound; alerts?: AlertProviders; retryDelayMs?: number };
}
export interface SourcesKit<C extends SourcesCtx> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }
export interface SourcesRoute<C extends SourcesCtx> { method: "GET" | "POST" | "DELETE"; path: string; summary: string; need: "public" | "admin"; run: (c: C) => Promise<Response> }

const REF = z.string().regex(/^[\x21-\x7e]{1,1100}$/, "not a folder from the list");
const Finish = z.strictObject({ code: z.string().regex(/^[\x21-\x7e]{1,2048}$/), state: z.string().regex(/^[A-Za-z0-9._~-]{16,512}$/) });
const Folder = z.strictObject({ ref: REF, also_existing: z.boolean().optional() });
const Again = z.strictObject({ file: z.string().regex(/^[0-9a-f]{64}$/) });
/** The routes' bodies, for the API reference (../app.ts BODIES). */
export const SOURCES_BODIES: Record<string, z.ZodType> = { "POST /v1/sources/{provider}/finish": Finish, "POST /v1/sources/{provider}/folder": Folder, "POST /v1/sources/{provider}/again": Again };
/** A company's sign-ins and its lists of folders (each a call to the provider), an hour. */
export const SOURCES_PER_HOUR = { sign_ins: 20, folders: 120 };

const providerOf = (c: SourcesCtx): BillSource => {
  const p = c.params[0] as BillSource;
  if (!BILL_SOURCES.includes(p)) throw new SourcesRefused(404, "not_available", "no such source");
  return p;
};
const envOf = (c: SourcesCtx): SourcesEnv => {
  if (!c.env.sources || !c.env.engine) throw new SourcesRefused(404, "not_available", "connecting a folder or mailbox is not available yet");
  return c.env.sources;
};
/** A signed-in owner: a key cannot consent for the company. */
function owner(c: SourcesCtx): string {
  if (c.caller!.via && c.caller!.role === "owner") throw new PasskeyRequired("connect a folder or mailbox");
  if (c.caller!.kind !== "session" || c.caller!.role !== "owner" || c.caller!.via) throw new AuthError(403, "only a signed-in owner connects or disconnects the company's folders and mailboxes");
  return c.caller!.principal;
}
async function within(c: SourcesCtx, what: keyof typeof SOURCES_PER_HOUR): Promise<void> {
  if (!(await withinRate(c.env.sql, `sources:${what}:${c.caller!.tenantId}`, c.now, { windowSec: 3600, max: SOURCES_PER_HOUR[what] }))) throw new SourcesRefused(429, "too_often", "too many tries this hour; try again later");
}
const tell = (c: SourcesCtx, kind: "source.connected" | "source.folder" | "source.file_again" | "source.disconnected", detail: Record<string, string | null>) =>
  tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, detail, hook: "security.bill_source_changed" }, c.now);

export function sourcesRoutes<C extends SourcesCtx>(kit: SourcesKit<C>): SourcesRoute<C>[] {
  const { json } = kit;
  const run = (work: (c: C) => Promise<Response>) => async (c: C): Promise<Response> => {
    try { return await work(c); } catch (e) {
      if (!(e instanceof SourcesRefused)) throw e;
      return json(e.status, { error: e.message, code: e.code });
    }
  };
  return [
    { method: "GET", path: "/v1/sources", summary: "The folders and mailboxes the company's bills come in from (Google Drive, OneDrive, SharePoint, Dropbox, Outlook, Gmail): for each, whether it can be connected here, the folder it reads, when Purser last looked, what it took in and what it refused and why. Never a token.", need: "admin", run: run(async (c) =>
      json(200, await sourcesView(c.env.sql, c.caller!.tenantId, c.env.engine ? c.env.sources : undefined))) },
    { method: "POST", path: "/v1/sources/{provider}/start", summary: "Start connecting a folder or mailbox (a signed-in owner, a fresh passkey): answers the provider's own sign-in address. Purser asks the right to read only.", need: "admin", run: run(async (c) => {
      const env = envOf(c), p = providerOf(c), user = owner(c);
      await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      await within(c, "sign_ins");
      return json(200, await startSource(c.env.sql, c.caller!.tenantId, user, p, env, c.now));
    }) },
    { method: "GET", path: "/v1/sources/{provider}/callback", summary: "Where the provider sends the owner's browser back: forwards the code and state to the console (in the address's fragment), where the signed-in owner finishes. Stores nothing.", need: "public", run: run(async (c) => {
      envOf(c);
      const q = c.url.searchParams, out = new URLSearchParams({ provider: providerOf(c) });
      const code = q.get("code"), state = q.get("state"), error = q.get("error");
      if (code && state && /^[\x21-\x7e]{1,2048}$/.test(code) && /^[A-Za-z0-9._~-]{16,512}$/.test(state)) { out.set("code", code); out.set("state", state); }
      else out.set("error", error && /^[A-Za-z0-9_.-]{1,100}$/.test(error) ? error : "invalid_request");
      return new Response(null, { status: 302, headers: { location: `${c.env.origin}/#/sources?${out.toString()}`, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
    }) },
    { method: "POST", path: "/v1/sources/{provider}/finish", summary: "Finish connecting: the owner who started it sends the code and state back; Purser exchanges the code and keeps the tokens sealed for this company only. Nothing is read until a folder is chosen. Every owner is told.", need: "admin", run: run(async (c) => {
      const env = envOf(c), p = providerOf(c), user = owner(c);
      await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      const b = await kit.body(c, Finish, 6_000);
      const done = await finishSource(c.env.sql, c.caller!.tenantId, user, p, env, b, c.now);
      await tell(c, "source.connected", { source: SOURCES[p].name });
      return json(201, done);
    }) },
    { method: "GET", path: "/v1/sources/{provider}/folders", summary: "The folders to choose from (a signed-in owner): at the top, inside one (?in=<ref>), or by an address pasted from the browser (?link=, Google Drive and SharePoint). Answers { folders: [{ ref, name, inside }] }.", need: "admin", run: run(async (c) => {
      const env = envOf(c), p = providerOf(c);
      owner(c);
      const inside = c.url.searchParams.get("in"), link = c.url.searchParams.get("link");
      if ((inside !== null && !REF.safeParse(inside).success) || (link !== null && (link.length < 1 || link.length > 2000))) throw new SourcesRefused(400, "folder", "not a folder from the list");
      await within(c, "folders");
      return json(200, { folders: await folderChoices(c.env.sql, c.caller!.tenantId, p, env, { inside, link }, c.now) });
    }) },
    { method: "POST", path: "/v1/sources/{provider}/folder", summary: "Choose the one folder, mail folder or label Purser reads (a signed-in owner, a fresh passkey): { ref, also_existing? }. What stands in it now is left alone unless also_existing is true. Every owner is told.", need: "admin", run: run(async (c) => {
      const env = envOf(c), p = providerOf(c);
      owner(c);
      await requireOwnInvoicesOpen(c.env.sql, c.caller!.tenantId, c.now);
      const b = await kit.body(c, Folder, 6_000);
      await within(c, "folders");
      const done = await chooseFolder(c.env.sql, c.caller!.tenantId, p, env, { ref: b.ref, alsoExisting: b.also_existing === true }, c.now);
      await tell(c, "source.folder", { source: SOURCES[p].name, folder: done.folder, already_there: b.also_existing ? "taken in too" : "left alone" });
      return json(200, done);
    }) },
    { method: "POST", path: "/v1/sources/{provider}/again", summary: "Try a file again that Purser gave up on (a signed-in owner, a fresh passkey): { file }, the `again` of that file in GET /v1/sources. Only such a file; one refused for what it is stays refused. Every owner is told.", need: "admin", run: run(async (c) => {
      envOf(c);
      const p = providerOf(c);
      owner(c);
      const b = await kit.body(c, Again, 200);
      await within(c, "folders");
      await retryFile(c.env.sql, c.caller!.tenantId, p, b.file, c.now);
      await tell(c, "source.file_again", { source: SOURCES[p].name });
      return json(200, { again: true });
    }) },
    { method: "DELETE", path: "/v1/sources/{provider}", summary: "Disconnect (a signed-in owner, a fresh passkey): Purser drops the tokens at once and reads nothing more; Google and Dropbox are told to end the access too, unless the same account still serves another connection; then the note says how to end it there. The bills already taken in stay. Every owner is told.", need: "admin", run: run(async (c) => {
      const p = providerOf(c);
      owner(c);
      const done = await disconnectSource(c.env.sql, c.caller!.tenantId, p, c.env.sources, c.now);
      if (done.disconnected) await tell(c, "source.disconnected", { source: SOURCES[p].name });
      const name = SOURCES[p].app === "microsoft" ? "Microsoft" : SOURCES[p].app === "google" ? "Google" : "Dropbox";
      return json(200, { ...done, note: done.disconnected && !done.revoked_at_provider ? `Purser holds no access any more. Also remove Purser from the apps in your ${name} account.` : null });
    }) },
  ];
}
