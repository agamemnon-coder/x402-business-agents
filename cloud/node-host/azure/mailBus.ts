// One queue of Azure Service Bus over its REST API, with the managed identity's token: no Azure SDK, no shared key.
//   learn.microsoft.com/rest/api/servicebus (read 29 Dec 2026): send, peek-lock, renew, unlock, delete.
//
// REST has no word for two things a queue handler needs, and both are made from a copy and a delete, in that order, so a
// process that stops in between leaves a message twice and never none:
//   later()       the same message again after a while. Unlock would give it back at once
//   deadLetter()  the message on the dead queue, with why. What Service Bus itself gives up on goes to the same queue
//                 (forwardDeadLetteredMessagesTo in infra/azure/services/mail.bicep), so there is one place to look
// Each copy has an id derived from the message it replaces, so the queue's duplicate detection drops the second of two.
//
// An answer that is not one Microsoft names for the call is thrown: not known, and nothing is taken for done.
import { createHash } from "node:crypto";
import { z } from "zod";
import type { TokenSource } from "../managedIdentity.js";

/** What a token for Service Bus is asked for. */
export const BUS_RESOURCE = "https://servicebus.azure.net";

export type Call = (url: string, init: RequestInit) => Promise<Response>;

export interface BusOptions {
  /** <name>.servicebus.windows.net */
  host: string;
  queue: string;
  /** Where deadLetter() puts a message. */
  dead: string;
  token: TokenSource;
  fetch?: Call;
  now?: () => number;
  /** For one request, over the time a receive waits. */
  timeoutMs?: number;
}

/** A message this process has the lock of. */
export interface Taken {
  body: string;
  /** Its address, lock included: used as the service gave it. */
  lock: string;
  sequence: number;
  /** How often it was handed out, this time included: as this message, and as the ones it is a later copy of. */
  attempts: number;
}

export interface Bus {
  readonly queue: string;
  /** Throws unless the queue took it. The same id within ten minutes is taken and dropped, so asking again is safe. `at`: nobody is given it before then. */
  send(body: string, o: { id: string; at?: number }): Promise<void>;
  /** Waits up to `seconds` for a message and locks it; null: none came. */
  receive(seconds: number, stop?: AbortSignal): Promise<Taken | null>;
  /** These three: false when the lock is not this process's any more. */
  renew(m: Taken): Promise<boolean>;
  complete(m: Taken): Promise<boolean>;
  abandon(m: Taken): Promise<boolean>;
  later(m: Taken, delaySeconds: number): Promise<boolean>;
  deadLetter(m: Taken, why: string): Promise<boolean>;
}

const HOST = /^[a-z][a-z0-9-]{4,48}[a-z0-9]\.servicebus\.windows\.net$/;
const QUEUE = /^[a-z][a-z0-9-]{1,48}[a-z0-9]$/;
const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** The header a later copy carries its count in. Service Bus hands custom headers on as they are. */
const ATTEMPTS = "purser-attempts";
/** A message of these queues is a few hundred bytes, a scan's result a few thousand; the Standard tier takes 256 KB. */
const MAX_BODY = 256 * 1024;
/** A send without an answer is tried again: the id makes that safe. */
const SENDS = 3;

const Broker = z.object({ LockToken: z.string().regex(GUID), SequenceNumber: z.int().nonnegative(), DeliveryCount: z.int().nonnegative() });

export const sha256 = (s: string | Uint8Array): string => createHash("sha256").update(s).digest("hex");

export function serviceBusQueue(o: BusOptions): Bus {
  if (!HOST.test(o.host)) throw new Error("the queue's address is not one of Azure Service Bus");
  if (!QUEUE.test(o.queue) || !QUEUE.test(o.dead) || o.queue === o.dead) throw new Error("the queue's name is none, or the dead queue is the queue itself");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)), now = o.now ?? Date.now, timeoutMs = o.timeoutMs ?? 10_000;
  const at = (queue: string): string => `https://${o.host}/${queue}/messages`;

  const ask = async (what: string, method: string, url: string, more: { headers?: Record<string, string>; body?: string; waitMs?: number; stop?: AbortSignal } = {}): Promise<Response> => {
    const authorization = `Bearer ${await o.token.get()}`;
    const over = AbortSignal.timeout(timeoutMs + (more.waitMs ?? 0));
    let r: Response;
    try {
      r = await call(url, { method, redirect: "error", signal: more.stop ? AbortSignal.any([over, more.stop]) : over, headers: { authorization, ...more.headers }, ...(more.body === undefined ? {} : { body: more.body }) });
    } catch (e) { throw new Error(`a message could not be ${what}: no answer from the queue ${o.queue} (${e instanceof Error ? e.name : "unknown"})`, { cause: e }); }
    if (r.status === 401) o.token.forget();
    return r;
  };
  const done = async (r: Response): Promise<number> => { await r.body?.cancel().catch(() => undefined); return r.status; };
  const unknown = (what: string, status: number): Error => new Error(`a message could not be ${what}: the queue ${o.queue} answered ${status}`);

  const send = async (queue: string, body: string, broker: Record<string, unknown>, headers: Record<string, string> = {}): Promise<void> => {
    for (let n = 1; ; n++) {
      let status: number | null = null, failed: unknown = null;
      try { status = await done(await ask("sent", "POST", at(queue), { body, headers: { "content-type": "application/json", BrokerProperties: JSON.stringify(broker), ...headers } })); } catch (e) { failed = e; }
      if (status === 201) return;
      // The rest is the queue's own no; asking again changes nothing.
      if (n >= SENDS || (status !== null && status < 500 && status !== 401)) throw failed ?? unknown("sent", status!);
    }
  };

  /** The address the service gave for a locked message, when it is one of this queue and carries the lock it names. */
  const lockOf = (location: string | null, token: string): string => {
    let u: URL | null = null;
    try { u = new URL(location ?? ""); } catch { /* said below */ }
    const want = new RegExp(`^/${o.queue}/messages/[^/]{1,200}/${token}$`, "i");
    if (!u || u.protocol !== "https:" || u.host.toLowerCase() !== o.host || u.username || u.password || u.search || u.hash || !want.test(u.pathname)) throw new Error(`the queue ${o.queue} gave a message whose address is not its own`);
    return location!;
  };

  const settle = (what: string, method: string) => async (m: Taken): Promise<boolean> => {
    const status = await done(await ask(what, method, m.lock));
    if (status === 200) return true;
    // No message under this lock: it ran out, and the message is another receiver's or was settled.
    if (status === 404 || status === 410) return false;
    throw unknown(what, status);
  };
  const complete = settle("taken off", "DELETE");

  return {
    queue: o.queue,
    send: (body, { id, at: from }) => send(o.queue, body, { MessageId: id, ...(from === undefined ? {} : { ScheduledEnqueueTimeUtc: new Date(from).toUTCString() }) }),
    receive: async (seconds, stop) => {
      const r = await ask("received", "POST", `${at(o.queue)}/head?timeout=${seconds}`, { waitMs: seconds * 1000, ...(stop ? { stop } : {}) });
      if (r.status === 204) { await done(r); return null; }
      if (r.status !== 201) throw unknown("received", await done(r));
      // One that cannot be read is not settled here: its lock runs out, and after ten times Service Bus takes it off itself.
      let said: unknown = null;
      try { said = JSON.parse(r.headers.get("brokerproperties") ?? ""); } catch { /* said below */ }
      const p = Broker.safeParse(said), count = r.headers.get(ATTEMPTS) ?? "0", body = await r.text();
      if (!p.success || !/^\d{1,3}$/.test(count) || body.length > MAX_BODY) throw new Error(`the queue ${o.queue} gave a message that cannot be read`);
      return { body, lock: lockOf(r.headers.get("location"), p.data.LockToken), sequence: p.data.SequenceNumber, attempts: Number(count) + Math.max(1, p.data.DeliveryCount) };
    },
    renew: settle("kept", "POST"),
    complete,
    abandon: settle("given back", "PUT"),
    later: async (m, delaySeconds) => {
      await send(o.queue, m.body, { MessageId: `later-${sha256(`${o.queue}/${m.sequence}`)}`, ScheduledEnqueueTimeUtc: new Date(now() + delaySeconds * 1000).toUTCString() }, { [ATTEMPTS]: String(m.attempts) });
      return complete(m);
    },
    deadLetter: async (m, why) => {
      // In quotes it is text for Service Bus; only plain words go in, since a header is one line of ASCII.
      const said = why.replace(/[^A-Za-z0-9 .,:;_()-]/g, " ").slice(0, 200);
      await send(o.dead, m.body, { MessageId: `dead-${sha256(`${o.queue}/${m.sequence}`)}`, Label: o.queue }, { "purser-why": `"${said}"`, [ATTEMPTS]: String(m.attempts) });
      return complete(m);
    },
  };
}
