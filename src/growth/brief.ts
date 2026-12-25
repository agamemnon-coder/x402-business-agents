// The Growth desk's two agents that need no model (21 Dec 2026): Follow-up says which conversations wait on the owner
// (what each lead waits for, never more than two follow-ups, never after an answer or a stop: ./rules.ts), and the
// Monday brief counts them and names one next step, the first that applies.
import type { Brief, LeadView, WeekView } from "./api.js";
import type { DraftKind } from "./rules.js";

/** The message after `sent` messages: the first, a follow-up, or none. */
export const nextKind = (sent: number): DraftKind | null => (["first", "followup1", "followup2"] as const)[sent] ?? null;

/** What a conversation waits on the owner for, or null. */
export function waitsFor(l: Pick<LeadView, "state" | "fit" | "contact" | "contact_refusals" | "sent" | "next" | "draft">): LeadView["waits"] {
  if (l.state === "replied") return "reply";
  if (l.state !== "open" || l.fit === "no_fit") return null;
  // Where Purser may not write, also by a rule from after the draft was made, the address comes first.
  const may = !l.contact_refusals.length;
  if (l.draft) return may ? "draft" : "contact";
  if (l.sent.length) return l.next && l.next.from === null ? may ? "follow_up" : "contact" : null;
  if (l.fit === "unknown") return "decide";
  return l.contact && may ? "write" : "contact";
}

export function mondayBrief(o: { monday: string; leads: readonly LeadView[]; week: WeekView | null; requests: Brief["requests"]; pilots: Brief["pilots"] }): Brief {
  const by = (w: LeadView["waits"]) => o.leads.filter((l) => l.waits === w);
  const first = (w: LeadView["waits"], say: (company: string) => string): Brief["next"] | null => { const l = by(w).at(-1); return l ? { say: say(l.company), lead: l.id, go: "lead" } : null; };
  const post = o.week?.drafts.find((d) => d.kind === "post");
  const next = first("reply", (c) => `Answer ${c}: they wrote back.`)
    ?? (o.requests.new ? { say: o.requests.new === 1 ? "Answer the new pilot request." : `Answer the ${o.requests.new} new pilot requests.`, go: "requests" as const } : null)
    ?? first("draft", (c) => `Read the message to ${c}, and send it yourself.`)
    ?? first("follow_up", (c) => `Write the follow-up to ${c}.`)
    ?? first("write", (c) => `Write the first message to ${c}.`)
    ?? first("contact", (c) => `Find where to write to ${c}.`)
    ?? first("decide", (c) => `Decide whether ${c} fits.`)
    ?? (!o.week ? { say: "Make this week's posts.", go: "week" as const } : post && !post.posted_at ? { say: "Read and post this week's LinkedIn post.", go: "week" as const } : null)
    ?? { say: "Check one new company.", go: "check" as const };
  return { monday: o.monday, replies_waiting: by("reply").length, followups_due: by("follow_up").length, drafts_ready: o.leads.filter((l) => l.draft?.ready).length, requests: o.requests, pilots: o.pilots, next };
}
