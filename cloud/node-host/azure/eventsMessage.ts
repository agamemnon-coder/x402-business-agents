// The one message between the function that hears from Microsoft 365 (infra/azure/functions/events/) and the server that then
// looks for itself (./events.ts): which subscription it is about, and whether to look at the mailbox or at the subscription
// too. No sender, no subject, no mail's id: what Microsoft's notice says of those is never handed on.
//
// One message for all notices about a subscription in the same window, by the queue's duplicate detection. That drops a second
// one also when the first was already dealt with, so a mail that came right after the look would be missed. Hence nobody is
// given the message before its window is over: the look then comes after every notice it stands for.
import { z } from "zod";

export const LOOKS_QUEUE = "mailbox-looks";
export const BUS_HOST = /^[a-z][a-z0-9-]{4,48}[a-z0-9]\.servicebus\.windows\.net$/;
export const GUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** What the subscriptions ask Microsoft for: mail that came, and what happens to the subscription itself. */
export type What = "look" | "keep";

export const Look = z.strictObject({ what: z.enum(["look", "keep"]), subscription: z.string().regex(GUID) });
export type Look = z.infer<typeof Look>;

/** Far below the queue's ten minutes of duplicate detection (infra/azure/services/events.bicep). */
export const WINDOW_MS = 30_000;
/** For two instances of the function whose clocks differ. */
const CLOCKS_MS = 5_000;

export function lookMessage(l: Look, now: number): { body: string; id: string; at: number } {
  const window = Math.floor(now / WINDOW_MS);
  return { body: JSON.stringify(Look.parse(l)), id: `${l.what}-${l.subscription}-${window}`, at: (window + 1) * WINDOW_MS + CLOCKS_MS };
}
