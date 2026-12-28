// What became of a mail Purser sent (28 Dec 2026, the owner: "really fix the confirmation email"). Cloudflare answers "taken"
// when a mail is handed over, and only later finds that a spam check stopped it or that the other side sent it back; until
// now nobody heard. Its Email Sending events (developers.cloudflare.com/email-service/reference/event-subscriptions) come over the queue this
// Worker already reads (cloud/wrangler.jsonc, purser-cloud-inbox) once the owner subscribes it to them (docs/runbook.md, "What
// became of a mail"); without that subscription nothing here runs, and a mail stands as handed over.
//
// A confirmation of a pilot request carries its reference in the subject, and the website's desk is told by that reference.
// Of any other mail only the outcome is logged. The address and the subject in an event are read and dropped, never stored
// or logged, and of the other server's answer only its codes are kept: its words are a stranger's.
import { z } from "zod";
import { PILOT_CONFIRM_SUBJECT } from "../../src/business/pilotRequest.js";
import type { QueuedMessage } from "./edge/inbox.js";
import { logEvent } from "./log.js";
import { pilotMailOutcome, type PilotInboxPort } from "./pilotAsks.js";

const KIND = "cf.email.sending.message.";
const Event = z.object({
  type: z.string().startsWith(KIND),
  payload: z.object({
    sender: z.string(), subject: z.string().nullish(),
    delivery: z.object({ status: z.enum(["delivered", "deferred", "bounced", "failed", "rejected", "complained"]), smtpStatusCode: z.string().nullish(), smtpEnhancedStatusCode: z.string().nullish() }),
    rejection: z.object({ reason: z.string() }).nullish(), failure: z.object({ reason: z.string() }).nullish(),
  }),
  metadata: z.object({ eventTimestamp: z.string() }),
});
const CODE = /^[A-Za-z0-9_.-]{1,30}$/;
/** The visitor's confirmation and nothing else: the owner's own notice names the same reference and leaves at the same moment. */
const CONFIRMATION = new RegExp(`^${PILOT_CONFIRM_SUBJECT.replace("{ref}", "(PR-[A-Z0-9]{10})")}$`);
const TRIES = 5;

/** Takes the events out of a batch and answers the messages that are none, for the inbox to file. */
export async function takeMailEvents(port: PilotInboxPort | undefined, messages: readonly QueuedMessage[]): Promise<QueuedMessage[]> {
  const rest: QueuedMessage[] = [];
  for (const m of messages) {
    if (!String((m.body as { type?: unknown } | null)?.type ?? "").startsWith(KIND)) { rest.push(m); continue; }
    const e = Event.safeParse(m.body);
    const at = e.success ? Date.parse(e.data.metadata.eventTimestamp) : NaN;
    if (!e.success || Number.isNaN(at)) { logEvent("warn", "mail_event_unreadable", {}); m.ack(); continue; }
    const p = e.data.payload, why = [p.delivery.smtpStatusCode, p.delivery.smtpEnhancedStatusCode, p.rejection?.reason, p.failure?.reason].filter((x): x is string => !!x && CODE.test(x)).join(" ").slice(0, 80);
    const reference = /^pilot@/i.test(p.sender) ? CONFIRMATION.exec(p.subject ?? "")?.[1] : undefined;
    logEvent(p.delivery.status === "delivered" || p.delivery.status === "deferred" ? "info" : "warn", "mail_outcome", { outcome: p.delivery.status, why, ...(reference ? { reference } : {}) });
    if (reference && port && !(await pilotMailOutcome(port, reference, { outcome: p.delivery.status, why, at })) && m.attempts < TRIES) m.retry({ delaySeconds: 60 * m.attempts });
    else m.ack();
  }
  return rest;
}
