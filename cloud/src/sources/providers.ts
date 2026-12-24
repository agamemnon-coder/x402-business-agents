// The places a company's bills may already be, and how Purser reads each (docs/integrations/bills-from-folders.md):
// the smallest right the provider documents, one folder, mail folder or label, and only reading. Purser registers one
// OAuth app at each provider, once; it is off until the operator sets its id and secret and names the provider in
// PURSER_BILL_SOURCES. Everything here is light: no import of the engine.

import { SOURCE_NAMES, type BillSource } from "../../../src/lib/billOrigin.js";
import { dropboxFolder, dropboxFolders, fetchDropboxFile, listDropboxFolder, revokeDropbox } from "../../../src/workplace/dropbox.js";
import { decodeBase64, WorkplaceError, type Fetch } from "../../../src/workplace/http.js";
import {
  driveAccount, driveFolder, driveFolderRef, driveFolders, driveItemFolder, driveItemFolders, fetchDriveFile, fetchDriveItem, fetchGmailMessage, fetchMailMessage,
  gmailAccount, gmailLabel, gmailLabels, listDriveFolder, listDriveItems, listGmailLabel, listMailFolder, mailFolder, mailFolders, oneDriveAccount, outlookAccount,
  NotAFolder, siteLibraries, type FolderChoice, type ListedFile, type ReadCall,
} from "../../../src/workplace/listing.js";
import { DROPBOX, GOOGLE, microsoft, WORKPLACE_SCOPES, type WorkplaceClient, type WorkplaceProvider, type WorkplaceTokens } from "../../../src/workplace/oauth.js";

export type App = "google" | "microsoft" | "dropbox";
export interface SourcesEnv {
  /** AES-256 key (base64) that seals the tokens: OAUTH_TOKEN_KEY, as for the other connections (../connect.ts). */
  tokenKey: string;
  tokenKeyPrevious?: string;
  fetch: Fetch;
  /** The providers switched on, each with Purser's own app there. */
  apps: Partial<Record<BillSource, { client: Omit<WorkplaceClient, "redirectUri">; redirectUri: string }>>;
  /** Microsoft: "organizations" (any company's work accounts), or one company's tenant. */
  microsoftTenant: string;
}

/** `id`: the account to this one source. `wide`: the same account as every source of that provider names it, or null when it cannot be told. */
export interface Account { id: string; wide: string | null }

/**
 * The account an id_token names: its `sub`, which never changes for one person and this app
 * (learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference, read 24 Dec 2026). The token came from
 * Microsoft's own token address over TLS, in answer to Purser's code, so its signature is not checked again (OpenID
 * Connect Core 3.1.3.7, point 6). It only tells one account from another and signs nobody in.
 */
export function subOf(idToken: string | null): string {
  try {
    const sub = (JSON.parse(new TextDecoder().decode(decodeBase64(idToken!.split(".")[1]!, 16_384))) as { sub?: unknown }).sub;
    if (typeof sub === "string" && /^[\x21-\x7e]{1,255}$/.test(sub)) return sub;
  } catch { /* below */ }
  throw new WorkplaceError("invalid", "the sign-in did not say which account it is for");
}
const only = (f: (o: ReadCall) => Promise<string>) => async (o: ReadCall): Promise<Account> => ({ id: await f(o), wide: null });

export interface SourceDef {
  name: string;
  app: App;
  scopes: readonly string[];
  /** The folders to choose from: at the top (null), or inside one. `link`: an address pasted from the browser. */
  choices(o: ReadCall, a: { inside: string | null; link: string | null }): Promise<FolderChoice[]>;
  /** The folder as the provider has it now, by what Purser keeps of it. */
  folder(o: ReadCall, ref: string): Promise<FolderChoice>;
  list(o: ReadCall, ref: string): Promise<ListedFile[]>;
  fetch(o: ReadCall, ref: string, id: string, max: number): Promise<Uint8Array>;
  /** Whose account it is; only hashes are kept (./store.ts), so signing in with another account clears the chosen folder. */
  account(o: ReadCall, t: Pick<WorkplaceTokens, "accountId" | "idToken">): Promise<Account>;
}

const noLink = (link: string | null) => { if (link) throw new NotAFolder("choose the folder from the list"); };

export const SOURCES: Record<BillSource, SourceDef> = {
  gdrive: {
    name: SOURCE_NAMES.gdrive, app: "google", scopes: WORKPLACE_SCOPES.drive,
    choices: async (o, a) => (a.link ? [await driveFolder(o, driveFolderRef(a.link))] : driveFolders(o, a.inside)),
    folder: driveFolder, list: listDriveFolder, fetch: (o, _ref, id, max) => fetchDriveFile(o, id, max), account: async (o) => { const a = await driveAccount(o); return { id: a.id, wide: a.email }; },
  },
  onedrive: {
    name: SOURCE_NAMES.onedrive, app: "microsoft", scopes: WORKPLACE_SCOPES.onedrive,
    choices: async (o, a) => { noLink(a.link); return driveItemFolders(o, a.inside); },
    folder: driveItemFolder, list: listDriveItems, fetch: fetchDriveItem, account: only(oneDriveAccount),
  },
  sharepoint: {
    name: SOURCE_NAMES.sharepoint, app: "microsoft", scopes: WORKPLACE_SCOPES.sharepoint,
    // Sites.Selected lists no sites: the person pastes the address of the one the administrator granted.
    choices: async (o, a) => (a.inside ? driveItemFolders(o, a.inside) : a.link ? siteLibraries(o, a.link) : []),
    folder: driveItemFolder, list: listDriveItems, fetch: fetchDriveItem, account: async (_o, t) => ({ id: subOf(t.idToken), wide: null }),
  },
  dropbox: {
    name: SOURCE_NAMES.dropbox, app: "dropbox", scopes: WORKPLACE_SCOPES.dropbox,
    choices: async (o, a) => { noLink(a.link); return dropboxFolders(o, a.inside); },
    folder: dropboxFolder, list: listDropboxFolder, fetch: (o, _ref, id, max) => fetchDropboxFile(o, id, max), account: async (_o, t) => { if (!t.accountId) throw new WorkplaceError("invalid", "Dropbox did not say which account was connected"); return { id: t.accountId, wide: t.accountId }; },
  },
  outlook: {
    name: SOURCE_NAMES.outlook, app: "microsoft", scopes: WORKPLACE_SCOPES.outlook,
    choices: async (o, a) => { noLink(a.link); return mailFolders(o, a.inside); },
    folder: async (o, ref) => { const f = await mailFolder(o, ref); if (f.ref === await outlookAccount(o)) throw new NotAFolder("choose a folder for bills, not the whole inbox"); return f; },
    list: listMailFolder, fetch: (o, _ref, id, max) => fetchMailMessage(o, id, max), account: only(outlookAccount),
  },
  gmail: {
    name: SOURCE_NAMES.gmail, app: "google", scopes: WORKPLACE_SCOPES.gmail,
    choices: async (o, a) => { noLink(a.link); return a.inside ? [] : gmailLabels(o); },
    folder: gmailLabel, list: listGmailLabel, fetch: (o, _ref, id, max) => fetchGmailMessage(o, id, max), account: async (o) => { const id = await gmailAccount(o); return { id, wide: id }; },
  },
};

export const oauthOf = (env: SourcesEnv, p: BillSource): WorkplaceProvider => { const app = SOURCES[p].app; return app === "google" ? GOOGLE : app === "dropbox" ? DROPBOX : microsoft(env.microsoftTenant); };

/** The scope's own name, as a provider writes it back: Microsoft leaves its address off and changes the capitals. */
const bare = (s: string) => s.replace(/^https:\/\/graph\.microsoft\.com\//i, "").toLowerCase();
/** Whether the person granted what the reading needs (Google lets one untick a right). */
export function granted(p: BillSource, scope: string): boolean {
  const got = new Set(scope.split(/[\s,]+/).filter(Boolean).map(bare));
  return SOURCES[p].scopes.filter((s) => s !== "offline_access" && s !== "openid").every((s) => got.has(bare(s)));
}

/** Ends Purser's access at the provider. Google and Dropbox document a way; Microsoft documents none for one app. */
export async function revokeAt(env: SourcesEnv, p: BillSource, tokens: { access: string | null; refresh: string | null }): Promise<boolean> {
  try {
    if (SOURCES[p].app === "google") {
      const token = tokens.refresh ?? tokens.access;
      if (!token) return false;
      // developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke (read 24 Dec 2026): POST { token }.
      const r = await env.fetch("https://oauth2.googleapis.com/revoke", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }).toString(), redirect: "manual", signal: AbortSignal.timeout(20_000) });
      return r.ok;
    }
    if (SOURCES[p].app === "dropbox" && tokens.access) { await revokeDropbox({ token: async () => tokens.access!, fetch: env.fetch }); return true; }
  } catch { /* the tokens go here whatever the provider answers */ }
  return false;
}

/** What the Worker's settings say (../worker.ts): undefined, the default, when no provider is switched on. */
export interface SourcesSettings {
  ORIGIN: string; OAUTH_TOKEN_KEY?: string; OAUTH_TOKEN_KEY_PREVIOUS?: string;
  /** The providers switched on, by name: "gdrive,onedrive,sharepoint,dropbox,outlook,gmail" or some of them. */
  PURSER_BILL_SOURCES?: string;
  SOURCES_GOOGLE_CLIENT_ID?: string; SOURCES_GOOGLE_CLIENT_SECRET?: string;
  SOURCES_MICROSOFT_CLIENT_ID?: string; SOURCES_MICROSOFT_CLIENT_SECRET?: string; SOURCES_MICROSOFT_TENANT?: string;
  SOURCES_DROPBOX_CLIENT_ID?: string; SOURCES_DROPBOX_CLIENT_SECRET?: string;
}
export function sourcesOf(b: SourcesSettings): SourcesEnv | undefined {
  const on = new Set((b.PURSER_BILL_SOURCES ?? "").split(/[\s,]+/).filter(Boolean));
  if (!on.size) return undefined;
  if (!b.OAUTH_TOKEN_KEY) throw new Error("PURSER_BILL_SOURCES is set but OAUTH_TOKEN_KEY is not (wrangler secret put OAUTH_TOKEN_KEY)");
  const pair = (id?: string, secret?: string) => (id && secret ? { clientId: id, clientSecret: secret } : null);
  const clients: Record<App, { clientId: string; clientSecret: string } | null> = {
    google: pair(b.SOURCES_GOOGLE_CLIENT_ID, b.SOURCES_GOOGLE_CLIENT_SECRET), microsoft: pair(b.SOURCES_MICROSOFT_CLIENT_ID, b.SOURCES_MICROSOFT_CLIENT_SECRET), dropbox: pair(b.SOURCES_DROPBOX_CLIENT_ID, b.SOURCES_DROPBOX_CLIENT_SECRET),
  };
  const apps: SourcesEnv["apps"] = {};
  for (const p of Object.keys(SOURCES) as BillSource[]) {
    const client = clients[SOURCES[p].app];
    if (on.has(p) && client) apps[p] = { client, redirectUri: `${b.ORIGIN.replace(/\/$/, "")}/v1/sources/${p}/callback` };
  }
  return { tokenKey: b.OAUTH_TOKEN_KEY, ...(b.OAUTH_TOKEN_KEY_PREVIOUS ? { tokenKeyPrevious: b.OAUTH_TOKEN_KEY_PREVIOUS } : {}), fetch: (u, i) => fetch(u, i), apps, microsoftTenant: b.SOURCES_MICROSOFT_TENANT || "organizations" };
}
