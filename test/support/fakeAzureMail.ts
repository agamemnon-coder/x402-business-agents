// Azure as far as invoices by mail go (cloud/node-host/azure/mail*.ts), for the tests: Service Bus queues with peek-lock,
// delivery counts, delayed messages, duplicate detection and a dead queue, and one container with ETags, tags, conditions
// and Defender's scan. Written from Microsoft's REST pages (read 29 Dec 2026); on a clock of the test's own, no network.
import { createHash, randomUUID } from "node:crypto";

interface Msg { id: string; body: string; seq: number; from: number; deliveries: number; lock: string | null; until: number; headers: Record<string, string> }
interface Blob { bytes: Uint8Array; etag: string; written: number; tags: Record<string, string> }
export type Instead = { status: number } | "silent" | "acts";

const DUPLICATE_MS = 600_000, LOCK_MS = 60_000, MAX_DELIVERIES = 10;
const HOST = "purser-mail-test.servicebus.windows.net", ACCOUNT = "https://pursermailtest.blob.core.windows.net";
const xml = (s: string): string => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

export class FakeAzureMail {
  readonly host = HOST;
  readonly container = `${ACCOUNT}/mail-drop`;
  readonly queues: Record<string, Msg[]> = { "mail-inbox": [], "mail-scans": [], "mail-dead": [] };
  readonly blobs = new Map<string, Blob>();
  readonly asked: { method: string; url: string; headers: Record<string, string> }[] = [];
  /** In place of the next answer to a request that matches, once each: "acts" does it and then says nothing. */
  readonly next: { method: string; at: RegExp; then: Instead }[] = [];
  /** Run once before a request that matches is answered: what happens in between. */
  readonly before: { method: string; at: RegExp; run: () => void }[] = [];
  /** The verdict Defender's tag has; null: it wrote none (yet). */
  tagOf: (verdict: string) => string | null = (v) => v;
  tagKey = "Malware Scanning scan result";
  private seen = new Map<string, number>();
  private seq = 0;
  private version = 0;
  constructor(public now: number) {}

  /** Mail put in the drop, over what was there under that name; its scan is said on the queue. */
  drop(name: string, text: string | Uint8Array, verdict: string | null = "No threats found", event: object = {}): Blob {
    const bytes = typeof text === "string" ? new TextEncoder().encode(text) : text;
    const blob: Blob = { bytes, etag: `0x8DD${String(++this.version).padStart(12, "0")}`, written: this.now, tags: {} };
    this.blobs.set(name, blob);
    if (verdict !== null) this.scan(name, verdict, event);
    return blob;
  }
  scan(name: string, verdict: string, over: object = {}): void {
    const blob = this.blobs.get(name)!, tag = this.tagOf(verdict);
    if (tag !== null) blob.tags = { [this.tagKey]: tag, "Malware Scanning scan time UTC": "2026-12-29 20:00:00Z" };
    this.put("mail-scans", JSON.stringify(this.result(name, blob, verdict, over)), { MessageId: randomUUID() });
  }
  /** Defender's message, as Microsoft prints it. */
  result(name: string, blob: Blob, verdict: string, over: object = {}): object {
    return { id: randomUUID(), subject: `storageAccounts/pursermailtest/containers/mail-drop/blobs/${name}`, eventType: "Microsoft.Security.MalwareScanningResult", dataVersion: "1.0", metadataVersion: "1", eventTime: new Date(this.now).toISOString(), topic: "/made-up/topic",
      data: { correlationId: randomUUID(), blobUri: `${this.container}/${name}`, eTag: blob.etag, scanFinishedTimeUtc: new Date(this.now).toISOString(), scanResultType: verdict, scanResultDetails: { malwareNamesFound: [], sha256: createHash("sha256").update(blob.bytes).digest("hex").toUpperCase() }, ...over } };
  }

  put(queue: string, body: string, broker: { MessageId?: string; ScheduledEnqueueTimeUtc?: string }, headers: Record<string, string> = {}): void {
    const id = broker.MessageId ?? randomUUID(), key = `${queue}/${id}`, last = this.seen.get(key);
    // The queue says yes and drops it.
    if (last !== undefined && this.now - last < DUPLICATE_MS) return;
    this.seen.set(key, this.now);
    this.queues[queue]!.push({ id, body, seq: ++this.seq, from: broker.ScheduledEnqueueTimeUtc ? Date.parse(broker.ScheduledEnqueueTimeUtc) : this.now, deliveries: 0, lock: null, until: 0, headers });
  }
  /** The window of the duplicate detection is over. */
  forgetSeen(): void { this.seen.clear(); }
  waiting(queue: string): number { return this.queues[queue]!.length; }

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const method = init.method!, headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    this.asked.push({ method, url, headers });
    const hits = <T extends { method: string; at: RegExp }>(list: T[]): T | undefined => { const i = list.findIndex((x) => x.method === method && x.at.test(url)); return i < 0 ? undefined : list.splice(i, 1)[0]; };
    hits(this.before)?.run();
    const instead = hits(this.next)?.then;
    if (typeof instead === "object") return new Response(null, { status: instead.status });
    if (headers.authorization !== `Bearer token-for-${url.startsWith(ACCOUNT) ? "storage" : "bus"}`) return new Response(null, { status: 401 });
    const r = instead === "silent" ? null : url.startsWith(ACCOUNT) ? this.storage(method, new URL(url), headers) : this.bus(method, new URL(url), headers, init.body as string);
    if (instead) throw new DOMException("no answer", "TimeoutError");
    // An empty queue: a real one waits; here the caller is let go at the next turn, and hears when it stops.
    if (r!.status === 204) await new Promise((ok) => { setTimeout(ok, 2); });
    if (init.signal?.aborted) throw init.signal.reason as Error;
    return r!;
  };

  private bus(method: string, u: URL, h: Record<string, string>, body: string): Response {
    if (u.host !== HOST) throw new TypeError("another host");
    const [queue = "", , ref, token] = u.pathname.slice(1).split("/"), q = this.queues[queue];
    if (!q) return new Response(null, { status: 410 });
    for (const m of [...q]) {
      if (m.lock && m.until <= this.now) m.lock = null;
      if (!m.lock && m.deliveries >= MAX_DELIVERIES) { q.splice(q.indexOf(m), 1); this.put("mail-dead", m.body, { MessageId: m.id }, m.headers); }
    }
    if (method === "POST" && !ref) {
      const { brokerproperties, authorization: _a, "content-type": _c, ...custom } = h;
      this.put(queue, body, JSON.parse(brokerproperties ?? "{}") as object, custom);
      return new Response(null, { status: 201 });
    }
    if (method === "POST" && ref === "head") {
      const m = q.find((x) => !x.lock && x.from <= this.now);
      if (!m) return new Response(null, { status: 204 });
      Object.assign(m, { lock: randomUUID(), until: this.now + LOCK_MS, deliveries: m.deliveries + 1 });
      return new Response(m.body, { status: 201, headers: { ...m.headers, location: `https://${HOST}/${queue}/messages/${m.seq}/${m.lock}`, brokerproperties: JSON.stringify({ DeliveryCount: m.deliveries, LockToken: m.lock, MessageId: m.id, SequenceNumber: m.seq, State: "Active" }) } });
    }
    const m = q.find((x) => String(x.seq) === ref && x.lock === token);
    if (!m) return new Response(null, { status: 404 });
    if (method === "DELETE") q.splice(q.indexOf(m), 1);
    else if (method === "PUT") m.lock = null;
    else m.until = this.now + LOCK_MS;
    return new Response(null, { status: 200 });
  }

  private storage(method: string, u: URL, h: Record<string, string>): Response {
    const tagSet = (b: Blob) => `<TagSet>${Object.entries(b.tags).map(([k, v]) => `<Tag><Key>${xml(k)}</Key><Value>${xml(v)}</Value></Tag>`).join("")}</TagSet>`;
    if (u.searchParams.get("comp") === "list") {
      return new Response(`<?xml version="1.0" encoding="utf-8"?><EnumerationResults><Blobs>${[...this.blobs].map(([n, b]) => `<Blob><Name>${xml(n)}</Name><Properties><Last-Modified>${new Date(b.written).toUTCString()}</Last-Modified><Etag>${b.etag}</Etag></Properties>${Object.keys(b.tags).length ? `<Tags>${tagSet(b)}</Tags>` : ""}</Blob>`).join("")}</Blobs><NextMarker /></EnumerationResults>`);
    }
    const name = decodeURIComponent(u.pathname.slice("/mail-drop/".length)), b = this.blobs.get(name);
    if (!b) return new Response(null, { status: 404, headers: { "x-ms-error-code": "BlobNotFound" } });
    if (u.searchParams.get("comp") === "tags") return new Response(`<?xml version="1.0" encoding="utf-8"?><Tags>${tagSet(b)}</Tags>`);
    if (h["if-match"] && h["if-match"] !== `"${b.etag}"`) return new Response(null, { status: 412, headers: { "x-ms-error-code": "ConditionNotMet" } });
    if (method === "DELETE") { this.blobs.delete(name); return new Response(null, { status: 202 }); }
    return new Response(b.bytes as BodyInit, { headers: { etag: `"${b.etag}"`, "content-length": String(b.bytes.byteLength) } });
  }
  /** How often a mail's own bytes were asked for. */
  reads(): number { return this.asked.filter((a) => a.method === "GET" && a.url.startsWith(this.container) && !a.url.includes("comp=")).length; }
}
