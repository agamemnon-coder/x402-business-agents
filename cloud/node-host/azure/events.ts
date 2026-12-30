// A new mail in Outlook, heard of within a minute or so instead of at the next round (infra/azure/services/events.md).
//
//   Microsoft 365 ─► the function (infra/azure/functions/events/) ─► the queue mailbox-looks ─► here ─► a look at that mailbox
//
// A message only asks. It names a subscription; whose that is stands in this server's own table, and the look is the one the
// Microsoft 365 part does anyway, with the company's own token (Mailboxes, from ./m365.ts). Nothing of a mail comes this way.
//
// The subscriptions are kept here too: made for each connected folder, renewed two days before they run out, made anew when
// they are gone, taken away when the company stops. And whatever happens to all of this, every mailbox is looked at every
// quarter of an hour: a notice that never came costs time and no invoice.
//
// Off without its settings. With some of them, or one it does not know, the server does not start.
import { createHash } from "node:crypto";
import type { QueuedMessage } from "../../src/edge/inbox.js";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { subscriptionsApi, SubscriptionRefused, type SubscriptionsApi } from "./eventsGraph.js";
import { BUS_HOST, GUID, Look, LOOKS_QUEUE } from "./eventsMessage.js";
import { seldom } from "./eventsSeldom.js";
import { BUS_RESOURCE, serviceBusQueue, type Call } from "./mailBus.js";
import { consumer } from "./mailConsumer.js";

export interface EventsSettings { url: string; bus: string; identity: string; state: string }

const SETTINGS = {
  AZURE_EVENTS_URL: ["url", "the function's address: https://<name>.azurewebsites.net, without a path", (v: string) => /^https:\/\/[a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9-]{1,63}){0,2}\.azurewebsites\.net$/.test(v)],
  AZURE_EVENTS_BUS: ["bus", "the queues' host: <name>.servicebus.windows.net", (v: string) => BUS_HOST.test(v)],
  AZURE_EVENTS_IDENTITY: ["identity", "the client id of the server's managed identity", (v: string) => GUID.test(v.toLowerCase())],
  AZURE_EVENTS_STATE: ["state", "32 bytes of base64 (openssl rand -base64 32), the word Microsoft puts in each notice", (v: string) => /^[A-Za-z0-9+/]{43}=$/.test(v) && Buffer.from(v, "base64").byteLength === 32],
} as const satisfies Record<string, readonly [keyof EventsSettings, string, (v: string) => boolean]>;

/** Null: this part is off. Half set, or wrong: a SettingsRefusedHere with every problem at once, by name and never by value. */
export function readEventsSettings(env: Record<string, string | undefined>): EventsSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [], out: Partial<EventsSettings> = {};
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_EVENTS_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!(name in SETTINGS)) problems.push(`${name} is no setting of this server`);
  for (const [name, [key, what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another of the notices' settings is (${what})`);
    else if (!right(at(name))) problems.push(`${name} is not ${what}`);
    else out[key] = at(name);
  }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return out as EventsSettings;
}

/** Made before the environment is emptied (../managedIdentity.ts). */
export const eventsToken = (s: EventsSettings, env?: Record<string, string | undefined>): TokenSource => managedIdentity({ resource: BUS_RESOURCE, clientId: s.identity, ...(env ? { env } : {}) });

/** The connected mailboxes, as the Microsoft 365 part has them. */
export interface Mailboxes {
  /** Every company that is open, connected and has chosen a folder. */
  list(): Promise<{ tenantId: string; folderId: string }[]>;
  /** The company's own token; null: it is not connected (any more). */
  token(tenantId: string, o?: { anew?: boolean }): Promise<string | null>;
  /** Looks at one company's mailbox now, by the rules of a round: not while Purser stands still, not before Microsoft's own "later" is over. */
  look(tenantId: string): Promise<void>;
  /** Looks at every one, one after the other. */
  round(): Promise<void>;
}

export const EVENTS_TABLE = `CREATE TABLE IF NOT EXISTS azure_mailbox_subscriptions (tenant_id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL UNIQUE, folder_id TEXT NOT NULL,
  made_with TEXT NOT NULL, expires_at INTEGER NOT NULL) WITHOUT ROWID`;
interface Row { tenant_id: string; subscription_id: string; folder_id: string; made_with: string; expires_at: number }

const MINUTE = 60_000, DAY = 86_400_000;
/** Microsoft allows just under seven days. Three: one that could not be taken away ends by itself soon. */
export const LIFE_MS = 3 * DAY;
/** Renewed once a day, which also shows that it is still there; Microsoft can be away for two days before one runs out. */
export const RENEW_BELOW_MS = 2 * DAY;
/** How often it is seen whether a subscription has to be made, renewed or taken away. That asks Microsoft nothing when there is nothing to do. */
const KEEP_EVERY_MS = MINUTE;
/** How often every mailbox is looked at, whatever was heard. */
export const SLOW_LOOK_MS = 15 * MINUTE;
/** After Microsoft said no, or did not answer. */
const HOLD_MS = { refused: 60 * MINUTE, signed_out: 15 * MINUTE, busy: 5 * MINUTE, gone: 5 * MINUTE } as const;

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export interface EventsOptions { settings: EventsSettings; token: TokenSource; sql: Sql; mailboxes: Mailboxes; fetch?: Call; now?: () => number; api?: SubscriptionsApi }
export interface Events {
  /** Once a minute: the subscriptions, and every quarter of an hour the round. */
  tick(): Promise<void>;
  /** A message of the queue. */
  heard(m: QueuedMessage): Promise<void>;
  /** Starts both. stop(): takes nothing new, and is over when what is under way is done. */
  start(): Promise<{ stop(): Promise<void> }>;
}

export function azureEvents(o: EventsOptions): Events {
  const { sql, mailboxes, settings } = o, now = o.now ?? Date.now;
  const more = { ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.now ? { now: o.now } : {}) };
  const api = o.api ?? subscriptionsApi(more), mail = `${settings.url}/m365/mail`, lifecycle = `${settings.url}/m365/lifecycle`;
  /** The address and the word a subscription was made with. Another one of either: it is made anew. */
  const madeWith = createHash("sha256").update(`${settings.url}\n${settings.state}`).digest("hex");
  /** Until when Microsoft is asked nothing about a company's subscription. Only here: after a restart it is tried again. */
  const held = new Map<string, number>();

  /** With the company's token, and once more with a new one when it is not taken. False: the company is not connected. */
  const withToken = async (tenantId: string, run: (token: string) => Promise<void>): Promise<boolean> => {
    for (const anew of [false, true]) {
      const token = await mailboxes.token(tenantId, { anew });
      if (token === null) return false;
      try { await run(token); return true; } catch (e) { if (anew || !(e instanceof SubscriptionRefused && e.kind === "signed_out")) throw e; }
    }
    return false;
  };
  const forget = (r: Row) => sql.run("DELETE FROM azure_mailbox_subscriptions WHERE tenant_id = ? AND subscription_id = ?", [r.tenant_id, r.subscription_id]);
  /** Not wanted any more. When Microsoft cannot be told, it ends by itself, and until then its notices name nothing here. */
  const end = async (r: Row): Promise<void> => {
    if (r.expires_at > now()) await withToken(r.tenant_id, (t) => api.end(t, r.subscription_id)).catch((e: unknown) => { logEvent("warn", "events_subscription_left", { tenant: r.tenant_id, error: words(e) }); });
    await forget(r);
  };

  /** Sees to one company's subscription. True: a new one was made, so what came just before it was heard of by nobody. */
  const keep = async (tenantId: string, folderId: string, asked: boolean): Promise<boolean> => {
    if ((held.get(tenantId) ?? 0) > now()) return false;
    let row = await sql.first<Row>("SELECT * FROM azure_mailbox_subscriptions WHERE tenant_id = ?", [tenantId]);
    if (row && (row.folder_id !== folderId || row.made_with !== madeWith || row.expires_at <= now())) { await end(row); row = null; }
    if (row && !asked && row.expires_at - now() > RENEW_BELOW_MS) return false;
    let made = false;
    try {
      await withToken(tenantId, async (token) => {
        if (row) {
          try {
            const s = await api.renew(token, row.subscription_id, now() + LIFE_MS);
            await sql.run("UPDATE azure_mailbox_subscriptions SET expires_at = ? WHERE tenant_id = ? AND subscription_id = ?", [s.until, tenantId, s.id]);
            return;
          } catch (e) {
            if (!(e instanceof SubscriptionRefused && e.kind === "gone")) throw e;
            await forget(row);
            row = null;
          }
        }
        const s = await api.make(token, { folderId, mail, lifecycle, state: settings.state, until: now() + LIFE_MS });
        await sql.run("INSERT INTO azure_mailbox_subscriptions (tenant_id, subscription_id, folder_id, made_with, expires_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET subscription_id = excluded.subscription_id, folder_id = excluded.folder_id, made_with = excluded.made_with, expires_at = excluded.expires_at",
          [tenantId, s.id, folderId, madeWith, s.until]).catch(async (e: unknown) => {
          // One that is not written down would be made again each time, and nobody would take it away.
          await api.end(token, s.id).catch(() => undefined);
          throw e;
        });
        made = true;
        logEvent("info", "events_subscribed", { tenant: tenantId });
      });
      held.delete(tenantId);
    } catch (e) {
      // The mailbox is still looked at by the round.
      const kind = e instanceof SubscriptionRefused ? e.kind : "busy";
      held.set(tenantId, now() + Math.max(HOLD_MS[kind], e instanceof SubscriptionRefused ? e.waitMs : 0));
      logEvent("error", "events_not_subscribed", { tenant: tenantId, kind, error: words(e) });
    }
    return made;
  };
  /** One at a time: the clock and a message must not both make one. */
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const r = last.then(run); last = r.catch(() => undefined); return r; };

  const keepAll = async (): Promise<void> => {
    const want = new Map((await mailboxes.list()).map((m) => [m.tenantId, m.folderId]));
    // One that stopped and connects again begins anew, also when Microsoft said no before.
    for (const t of held.keys()) if (!want.has(t)) held.delete(t);
    for (const r of await sql.all<Row>("SELECT * FROM azure_mailbox_subscriptions")) if (!halted && !want.has(r.tenant_id)) await inTurn(() => end(r));
    for (const [tenantId, folderId] of want) if (!halted && await inTurn(() => keep(tenantId, folderId, false)) && !halted) await mailboxes.look(tenantId);
  };

  let looked: number | null = null, halted = false;
  const tick = async (): Promise<void> => {
    // Neither keeps the other from being done.
    try { await keepAll(); } catch (e) { logEvent("error", "events_keep_failed", { error: words(e) }); }
    const t = now();
    if (halted) return;
    if (looked !== null && t >= looked && t - looked < SLOW_LOOK_MS) return;
    try { await mailboxes.round(); looked = t; } catch (e) { logEvent("error", "events_round_failed", { error: words(e) }); }
  };

  const rarely = seldom((event, count) => { logEvent("info", event, { count }); }, now);
  const heard = async (m: QueuedMessage): Promise<void> => {
    const l = Look.parse(m.body);
    const row = await sql.first<{ tenant_id: string }>("SELECT tenant_id FROM azure_mailbox_subscriptions WHERE subscription_id = ?", [l.subscription]);
    const box = row && (await mailboxes.list()).find((x) => x.tenantId === row.tenant_id);
    // Not one of ours, or the company stopped since: Microsoft is asked nothing. Whoever has the word can send many of these.
    if (!box) { rarely("events_nobodys", 1); m.ack(); return; }
    // About the subscription: it is to be renewed, or it is gone, or notices of it were lost. Which one is seen here, not believed.
    if (l.what === "keep") await inTurn(() => keep(box.tenantId, box.folderId, true));
    await mailboxes.look(box.tenantId);
    m.ack();
  };

  return {
    tick, heard,
    start: async () => {
      await sql.run(EVENTS_TABLE);
      const stop = new AbortController();
      let under: Promise<void> | null = null;
      const turn = (): void => { under ??= tick().finally(() => { under = null; }); };
      turn();
      const timer = setInterval(turn, KEEP_EVERY_MS);
      const bus = serviceBusQueue({ host: settings.bus, queue: LOOKS_QUEUE, dead: "mail-dead", token: o.token, ...more });
      const messages = consumer({ bus, read: (x) => Look.safeParse(x).data ?? null, handle: heard }).run(stop.signal);
      // The start of the digest the function has to have (AZURE_EVENTS_STATE_SHA256): when the two differ, no notice is taken.
      logEvent("info", "events_on", { state_digest_begins: createHash("sha256").update(settings.state).digest("hex").slice(0, 8) });
      return { stop: async () => { halted = true; stop.abort(); clearInterval(timer); await Promise.all([messages, under]); } };
    },
  };
}
