// Who asked for a pilot, on the admin page (28 Dec 2026, the owner: "inbox can be gone or added to admin"). The requests
// stay where the form puts them, sealed on the website's own desk (worker/src/pilotDesk.ts): nothing of them is stored
// here. This file asks that desk over the service binding PILOT_INBOX (worker/src/pilotInbox.ts) and lets through only the
// fields named below, each checked and cut to size: what a stranger typed is data, shown as text and never followed.
import { z } from "zod";
import { MAIL_OUTCOMES } from "../../src/business/pilotRequest.js";
import { logEvent } from "./log.js";

export interface PilotInboxPort { ask(a: { op: string; reference?: string; status?: string; delivery?: { outcome: string; why: string; at: number } }): Promise<{ status: number; body: unknown; file?: ArrayBuffer }> }
export const ASK_STATUSES = ["new", "replied", "done", "spam"] as const;
export const ASK_REFERENCE = /^PR-[A-Z0-9]{10}$/;
export const PilotAskBody = z.union([z.strictObject({ status: z.enum(ASK_STATUSES) }), z.strictObject({ confirm: z.literal(true) })]);

const text = (max: number) => z.string().transform((s) => s.slice(0, max));
const Mail = z.object({ sent: z.boolean(), at: text(40), error: z.string().regex(/^[A-Za-z_ :,]{1,80}$/).optional().catch("send failed"), plain: z.boolean().optional(), outcome: z.enum(MAIL_OUTCOMES).optional(), why: text(80).optional() });
const Row = z.object({
  reference: z.string().regex(ASK_REFERENCE), name: text(200), email: text(254), received_at: text(40), status: z.enum(ASK_STATUSES), status_at: text(40).optional(),
  phone: text(60).optional(), residence: text(200).optional(), comments: text(4000).optional(), company: text(200).optional(), message: text(4000).optional(),
  signed_in_with: text(20).optional(), invoice: z.object({ name: text(200), size: z.number() }).optional(), confirmation: Mail.optional(), unconfirmed: z.boolean().optional(),
});
export type PilotAsk = z.infer<typeof Row>;
const List = z.object({ requests: z.array(z.unknown()), channels: z.array(text(20)).catch([]), channel_problems: z.array(text(300)).catch([]) });

/** The desk did not answer, or not with what it should: said as such, never as "nobody asked". */
export class AsksAway extends Error { constructor(readonly status: number, message: string, readonly code: string) { super(message); } }
const AWAY = "the pilot requests could not be read just now; they are safe on the website's desk. Try again in a minute";

async function ask(port: PilotInboxPort | undefined, a: Parameters<PilotInboxPort["ask"]>[0]): Promise<{ status: number; body: unknown; file?: ArrayBuffer }> {
  if (!port) throw new AsksAway(503, "this deployment has no way to the pilot requests (the service binding PILOT_INBOX)", "pilot_inbox_unset");
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // A confirmation may take ten seconds at the desk (CONFIRM_TIMEOUT_MS), so the wait here is longer than that.
    return await Promise.race([port.ask(a), new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error("timeout")), 25_000); })]);
  } catch (e) {
    logEvent("warn", "pilot_inbox_unreachable", { op: a.op, error: e instanceof Error ? e.name : "unknown" });
    throw new AsksAway(503, AWAY, "pilot_inbox_away");
  } finally { clearTimeout(timer); }
}
/** The desk's own words for a refusal the admin can do something about (not found, tried too often); anything else is AWAY. */
function refused(r: { status: number; body: unknown }): AsksAway {
  const said = (r.body as { error?: unknown } | null)?.error;
  return [404, 429].includes(r.status) && typeof said === "string" ? new AsksAway(r.status, said.slice(0, 300), r.status === 404 ? "not_found" : "too_often") : new AsksAway(503, AWAY, "pilot_inbox_away");
}

/** Every request, the newest first; `unread`: how many rows did not have the shape they should, so none goes missing unsaid. */
export async function pilotAsks(port: PilotInboxPort | undefined): Promise<{ requests: PilotAsk[]; unread: number; told_by: string[]; problems: string[] }> {
  const r = await ask(port, { op: "list" });
  const list = r.status === 200 ? List.safeParse(r.body) : null;
  if (!list?.success) throw refused(r);
  const rows = list.data.requests.map((x) => Row.safeParse(x));
  return { requests: rows.flatMap((x) => (x.success ? [x.data] : [])), unread: rows.filter((x) => !x.success).length, told_by: list.data.channels, problems: list.data.channel_problems };
}

/** One request's status, or its confirmation e-mail once more; the answer is what now stands. */
export async function pilotAskSet(port: PilotInboxPort | undefined, reference: string, b: z.infer<typeof PilotAskBody>): Promise<{ status?: string; confirmation?: z.infer<typeof Mail> }> {
  const r = await ask(port, "confirm" in b ? { op: "confirm", reference } : { op: "status", reference, status: b.status });
  const now = z.object({ status: z.enum(ASK_STATUSES).optional(), confirmation: Mail.optional() }).safeParse(r.body);
  if (r.status !== 200 || !now.success) throw refused(r);
  return now.data;
}

export async function pilotAskErase(port: PilotInboxPort | undefined, reference: string): Promise<void> {
  const r = await ask(port, { op: "erase", reference });
  const gone = z.object({ erased: z.array(z.string()) }).safeParse(r.body);
  if (r.status !== 200 || !gone.success) throw refused(r);
  if (!gone.data.erased.includes(reference)) throw new AsksAway(404, "no such request", "not_found");
}

/** What the mail service said became of a confirmation, told to the desk that sent it (./mailEvents.ts). False: try again later. */
export async function pilotMailOutcome(port: PilotInboxPort, reference: string, delivery: { outcome: string; why: string; at: number }): Promise<boolean> {
  try { return (await ask(port, { op: "delivery", reference, delivery })).status !== 503; } catch { return false; }
}

/** The sample invoice's bytes: a PDF from a stranger, only ever a download. */
export async function pilotAskFile(port: PilotInboxPort | undefined, reference: string): Promise<ArrayBuffer> {
  const r = await ask(port, { op: "invoice", reference });
  if (r.status !== 200 || !(r.file instanceof ArrayBuffer)) throw refused(r);
  return r.file;
}
