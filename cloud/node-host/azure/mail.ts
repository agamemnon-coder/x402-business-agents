// Invoices by mail on Azure: the drop (./mailDrop.ts) and the queue (./mailBus.ts, ./mailConsumer.ts) as the bindings and the
// callers the Worker has at Cloudflare. infra/azure/services/mail.bicep makes what is asked here; mail.md beside it says what
// it does and does not do.
//
//   a file in the drop ─► Defender scans it ─► mail-scans ─► worker.email() ─► mail-inbox ─► worker.queue() ─► the engine
//
// Off without its settings. With some of them, or one it does not know, the server does not start.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { EngineApi } from "../../src/engine/api.js";
import type { MailQueue, QueuedMessage } from "../../src/edge/inbox.js";
import type { InboundEmail } from "../../src/mail.js";
import type { Bindings } from "../../src/worker.js";
import { engineStubs, type EngineNamespace } from "../../src/engine/client.js";
import { placementLookup } from "../../src/engine/placement.js";
import { logEvent } from "../../src/log.js";
import { oncePerDb } from "../../src/oncePerDb.js";
import { freezeState } from "../../src/platformFreeze.js";
import { d1Sql, type Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { isLiveHost, SettingsRefusedHere } from "../settings.js";
import { BUS_RESOURCE, serviceBusQueue, type Call } from "./mailBus.js";
import { consumer } from "./mailConsumer.js";
import { CONTAINER, mailDrop, readScanResult, STORAGE_RESOURCE, type CleanNotes } from "./mailDrop.js";

/** As infra/azure/services/mail.bicep names them. */
export const QUEUES = { inbox: "mail-inbox", scans: "mail-scans", dead: "mail-dead" } as const;
const SWEEP_MS = 3_600_000;

export interface MailSettings { container: string; bus: string; domain: string; identity: string }

const SETTINGS = {
  AZURE_MAIL_CONTAINER: ["container", "the drop: https://<account>.blob.core.windows.net/<container>", (v: string) => CONTAINER.test(v)],
  AZURE_MAIL_BUS: ["bus", "the queues' host: <name>.servicebus.windows.net", (v: string) => /^[a-z][a-z0-9-]{4,48}[a-z0-9]\.servicebus\.windows\.net$/.test(v)],
  AZURE_MAIL_DOMAIN: ["domain", "the domain of the companies' addresses, none of Purser's live ones", (v: string) => /^(?=.{4,190}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(v) && !isLiveHost(v)],
  AZURE_MAIL_IDENTITY: ["identity", "the client id of the server's managed identity", (v: string) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v)],
} as const satisfies Record<string, readonly [keyof MailSettings, string, (v: string) => boolean]>;

/** Null: this part is off. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export function readMailSettings(env: Record<string, string | undefined>): MailSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<MailSettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_MAIL_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!(name in SETTINGS)) problems.push(`${name} is no setting of this server`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another of the mail's settings is (${what})`);
    else if (!right(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as MailSettings;
}

export interface MailTokens { storage: TokenSource; bus: TokenSource }
/** Made before the environment is emptied (../managedIdentity.ts). */
export const mailTokens = (s: MailSettings, env?: Record<string, string | undefined>): MailTokens => {
  const of = (resource: string): TokenSource => managedIdentity({ resource, clientId: s.identity, ...(env ? { env } : {}) });
  return { storage: of(STORAGE_RESOURCE), bus: of(BUS_RESOURCE) };
};

/** A message of mail-inbox (cloud/src/edge/inbox.ts MailJob): two ids and nothing else. Whose mail it is, and whether it still waits, is looked up there. */
const Job = z.strictObject({ tenant_id: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/), mail_id: z.string().regex(/^[A-Za-z0-9_-]{1,120}$/) });

/** The Worker's two handlers that Cloudflare calls. */
export interface MailHandlers { email(m: InboundEmail, b: Bindings): Promise<void>; queue(batch: { messages: readonly QueuedMessage[] }, b: Bindings): Promise<void> }
export interface AzureMailOptions { settings: MailSettings; tokens: MailTokens; fetch?: Call; now?: () => number }
export interface AzureMail {
  /** What the Worker is given: where it puts a message for each mail it kept, and the domain it takes mail for. */
  bindings: { INBOX_QUEUE: MailQueue; MAIL_DOMAIN: string };
  /** Starts taking mail. stop(): takes nothing new, and is over when what is under way is done. */
  start(worker: MailHandlers, b: Bindings): { stop(): Promise<void>; /** When the hourly look into the drop last got an answer; null: not since this start. */ looked(): number | null };
}

/** What became of a mail the company has, by its bytes ('queued', 'done', 'refused'), or null. The Worker's email() does not say it. */
async function mailKnown(b: Bindings, company: string, sha256: string): Promise<string | null> {
  const sql = d1Sql(b.DB), tenant = await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ?", [company]);
  return tenant ? (await new TenantDb(sql, tenant.id).one<{ status: string }>("inbound_mail", { sha256 }))?.status ?? null : null;
}

const cleanTable = oncePerDb(["CREATE TABLE IF NOT EXISTS azure_mail_clean (file TEXT NOT NULL, etag TEXT NOT NULL, sha256 TEXT, at INTEGER NOT NULL, PRIMARY KEY (file, etag)) WITHOUT ROWID"]);
/** Azure deletes what lies in the drop after 14 days (infra/azure/services/mail.bicep): a word on it is of no use after that. */
const CLEAN_KEPT_MS = 15 * 86_400_000;
/** What Defender said of a file that waits, in the cloud's database, so a restart forgets none (./mailDrop.ts). No name and no company in it. */
function cleanNotes(sql: Sql, now: () => number): CleanNotes {
  return {
    add: async (v) => {
      await cleanTable(sql);
      await sql.run("DELETE FROM azure_mail_clean WHERE at < ?", [now() - CLEAN_KEPT_MS]);
      await sql.run("INSERT INTO azure_mail_clean (file, etag, sha256, at) VALUES (?, ?, ?, ?) ON CONFLICT (file, etag) DO UPDATE SET sha256 = excluded.sha256", [v.file, v.etag, v.sha256, now()]);
    },
    of: async (file, etag) => { await cleanTable(sql); return await sql.first<{ file: string; etag: string; sha256: string | null }>("SELECT file, etag, sha256 FROM azure_mail_clean WHERE file = ? AND etag = ?", [file, etag]); },
    remove: async (file, etag) => { await sql.run("DELETE FROM azure_mail_clean WHERE file = ? AND etag = ?", [file, etag]); },
  };
}

/**
 * The cloud's own copy of the company's record follows a mail that was filed. The Worker leaves that to the next one who acts in
 * the console; here Teams, Copilot and the filing in SharePoint read that copy, and an invoice that came by itself would wait for it.
 * It also books what the bank did meanwhile, so not while the platform is frozen: then the next act in the company brings it along.
 */
export async function followed(o: { sql: Sql; engine: (company: string) => EngineApi }, company: string): Promise<void> {
  try {
    if ((await freezeState(o.sql)).on) throw new Error("the platform is frozen");
    await o.engine(company).sync();
  } catch (e) { logEvent("warn", "azure_mail_not_followed", { tenant: company, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
}

export function azureMail(o: AzureMailOptions): AzureMail {
  const more = { ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.now ? { now: o.now } : {}) };
  const queue = (name: string) => serviceBusQueue({ host: o.settings.bus, queue: name, dead: QUEUES.dead, token: o.tokens.bus, ...more });
  const inbox = queue(QUEUES.inbox), scans = queue(QUEUES.scans);
  return {
    bindings: {
      MAIL_DOMAIN: o.settings.domain,
      INBOX_QUEUE: {
        // The id is the job's own: the same mail asked for twice within ten minutes is one message. The daily job asks again after an hour at the earliest.
        send: async (job) => { const body = JSON.stringify(Job.parse(job)); await inbox.send(body, { id: `mail-${createHash("sha256").update(body).digest("hex")}` }); },
      },
    },
    start: (worker, b) => {
      const stop = new AbortController(), sql = d1Sql(b.DB);
      const drop = mailDrop({ container: o.settings.container, domain: o.settings.domain, token: o.tokens.storage, email: (m) => worker.email(m, b), known: (company, sha256) => mailKnown(b, company, sha256), clean: cleanNotes(sql, o.now ?? Date.now), ...more });
      let under: Promise<unknown> | null = null, looked: number | null = null;
      const sweep = (): void => { under ??= drop.sweep(stop.signal).then(() => { looked = (o.now ?? Date.now)(); }).catch((e: unknown) => { logEvent("error", "mail_drop_not_listed", { error: e instanceof Error ? e.message.slice(0, 300) : "unknown" }); }).finally(() => { under = null; }); };
      sweep();
      const hourly = setInterval(sweep, SWEEP_MS);
      const engine = (company: string): EngineApi => engineStubs(b.ENGINE as EngineNamespace, placementLookup(sql))(company);
      const both = Promise.all([
        consumer({ bus: scans, read: readScanResult, handle: (m) => drop.take(m) }).run(stop.signal),
        consumer({ bus: inbox, read: (x) => Job.safeParse(x).data ?? null, handle: async (m) => {
          // One that is to come again filed nothing (the platform is frozen, the engine is away), so there is nothing to follow.
          let done = false;
          await worker.queue({ messages: [{ body: m.body, attempts: m.attempts, ack: () => { done = true; m.ack(); }, retry: (r) => { m.retry(r); } }] }, b);
          const of = Job.safeParse(m.body).data?.tenant_id;
          if (done && of) await followed({ sql, engine }, of);
        } }).run(stop.signal),
      ]);
      return { looked: () => looked, stop: async () => { stop.abort(); clearInterval(hourly); await Promise.all([both, under]); } };
    },
  };
}
