// Checking a Purser Cloud webhook (docs/connections.md): x-purser-signature is t=<seconds>,v1=<hex>, HMAC-SHA256 under
// the webhook's secret of "<t>.<the raw body>". It uses the platform's Web Crypto (Node 18+, Workers, Deno, Bun), whose
// verify compares in constant time. An event is a reason to look, never the truth: read the invoice or proposal again
// before acting. No event approves or pays anything.

/** The events about payments and the books; alerts and security events come under other names. */
export type BusinessEventType = "approval.needed" | "payment.paid" | "payment.reopened" | "books.closed";
/** After payment.reopened the invoice is paid no more: read it again. */
export type WebhookEventType = BusinessEventType | (string & {});
/** One event as Purser posts it. The same id on every attempt. */
export interface WebhookEvent { id: string; type: WebhookEventType; created_at: string; data: Record<string, unknown> }
/** Why an event was refused: no_signature, bad_signature, too_old or bad_body. */
export type WebhookRefusal = "no_signature" | "bad_signature" | "too_old" | "bad_body";
export class WebhookError extends Error {
  constructor(readonly code: WebhookRefusal, message: string) { super(message); this.name = "WebhookError"; }
}

const bytes = (x: string | Uint8Array): Uint8Array<ArrayBuffer> => (typeof x === "string" ? new TextEncoder().encode(x) : new Uint8Array(x));

/**
 * The event, when Purser signed it at most five minutes ago (toleranceSeconds); else it throws a WebhookError. rawBody:
 * the body as it came in, before any JSON parsing. It keeps no memory: remember event.id, and answer 200 to one you
 * already handled, since Purser sends an event again until it gets a 2xx.
 */
export async function verifyWebhook(o: { rawBody: string | Uint8Array; signature: string | null | undefined; secret: string; toleranceSeconds?: number; now?: Date }): Promise<WebhookEvent> {
  if (!o.secret) throw new TypeError("verifyWebhook needs the webhook's secret");
  if (!o.signature) throw new WebhookError("no_signature", "the request has no x-purser-signature header");
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(o.signature);
  if (!m) throw new WebhookError("bad_signature", "the signature does not read");
  const head = bytes(`${m[1]!}.`), body = bytes(o.rawBody), signed = new Uint8Array(head.length + body.length);
  signed.set(head); signed.set(body, head.length);
  const key = await crypto.subtle.importKey("raw", bytes(o.secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const mac = new Uint8Array(m[2]!.match(/../g)!.map((h) => parseInt(h, 16)));
  if (!(await crypto.subtle.verify("HMAC", key, mac, signed))) throw new WebhookError("bad_signature", "the signature is not Purser's for this body");
  if (Math.abs((o.now ?? new Date()).getTime() / 1000 - Number(m[1])) > (o.toleranceSeconds ?? 300)) throw new WebhookError("too_old", "the event was signed too long ago");
  let event: unknown;
  try { event = JSON.parse(new TextDecoder().decode(body)); } catch { throw new WebhookError("bad_body", "the body is not JSON"); }
  const e = event as Partial<WebhookEvent> | null;
  if (typeof e?.id !== "string" || typeof e.type !== "string") throw new WebhookError("bad_body", "the body is no Purser event");
  return e as WebhookEvent;
}
