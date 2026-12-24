// What /inbox's Growth desk and the Worker say to each other (21 Dec 2026): one path, the owner's only (behind the inbox
// key or the Cloudflare Access session, worker/src/inboxSession.ts), read with GET, one action a POST. Bodies are parsed
// with zod, strict. No company, name or address is ever in the path or a query.
import { z } from "zod";
import { KEEP } from "../company/keep.js";
import type { ContentDraft } from "./content.js";
import type { Fact, Fit } from "./agents.js";
import type { Contact, DraftKind, Lang, Refusal } from "./rules.js";

export const GROWTH_PATH = "/api/growth";
/** A lead never written to goes after this many days; one written to, this many days after the last message or change (src/company/keep.ts). */
export const KEEP_UNTOUCHED_DAYS = KEEP.not_written;
export const KEEP_CONTACTED_DAYS = KEEP.written;
/** The most of a pasted page's words. */
export const MAX_PASTED = 20_000;

const Id = z.string().regex(/^GL-[A-HJ-NP-Z2-9]{8}$/);
const text = (max: number) => z.string().trim().min(1).max(max);
const Words = z.string().max(4_000);
/** The states a conversation is in after a message went out; "open" is before and while Purser waits. */
export const LEAD_STATES = ["open", "replied", "answered", "pilot", "finished", "closed"] as const;
export type LeadState = (typeof LEAD_STATES)[number];

export const GrowthAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("check"), company: text(120), website: text(500), pasted: z.string().max(MAX_PASTED).optional(), lang: z.enum(["en", "nl"]) }),
  z.strictObject({ action: z.literal("decide"), id: Id, fit: z.enum(["fit", "no_fit"]) }),
  z.strictObject({
    action: z.literal("contact"), id: Id, lang: z.enum(["en", "nl"]), channel: z.enum(["email", "linkedin"]), address: text(254),
    found: z.enum(["website", "kvk", "linkedin", "invited"]), found_where: z.string().trim().max(300), legal_form: z.enum(["company", "person", "unknown"]),
    /** The words with which their page asks for offers: a first e-mail needs them (./rules.ts). */
    quote: z.string().trim().max(500).optional(),
  }),
  z.strictObject({ action: z.literal("write"), id: Id }),
  z.strictObject({ action: z.literal("edit"), id: Id, rev: z.number().int(), subject: z.string().max(200), text: Words }),
  z.strictObject({ action: z.literal("sent"), id: Id, rev: z.number().int() }),
  z.strictObject({ action: z.literal("replied"), id: Id, answer: z.string().max(10_000).optional(), /** The owner's own word on a line that may ask to stop: without it nothing is changed and they are asked. */ stop: z.boolean().optional() }),
  z.strictObject({ action: z.literal("state"), id: Id, state: z.enum(["answered", "pilot", "finished", "closed"]) }),
  z.strictObject({ action: z.literal("stop"), id: Id }),
  z.strictObject({ action: z.literal("erase"), id: Id }),
  z.strictObject({ action: z.literal("block"), contact: text(254) }),
  z.strictObject({ action: z.literal("is_blocked"), contact: text(254) }),
  z.strictObject({ action: z.literal("week") }),
  z.strictObject({ action: z.literal("posted"), kind: z.enum(["post", "article", "answer"]) }),
]);
export type GrowthAction = z.infer<typeof GrowthAction>;

/** A draft as the page shows it: only a draft with no refusal can be copied or marked as sent. */
export interface DraftView { kind: DraftKind; subject: string; text: string; rev: number; made_by: "agent" | "code" | "owner"; note: string | null; refusals: Refusal[]; ready: boolean }
export interface LeadView {
  id: string; company: string; host: string; url: string; read: "site" | "pasted"; lang: Lang; fit: Fit; decided_by: "agent" | "owner" | "none"; facts: Fact[];
  /** Sentences on the page that spoke to an AI: left out before the agent read it. */
  ai_orders: number;
  contact: Contact | null; contact_refusals: Refusal[]; state: LeadState; sent: { kind: DraftKind; at: string }[];
  /** The next message Purser may write, and from when; null when there is none. */
  next: { kind: DraftKind; from: string | null } | null;
  /** Whether the conversation waits on the owner, and for what. */
  waits: "reply" | "follow_up" | "draft" | "write" | "contact" | "decide" | null;
  draft: DraftView | null; delete_after: string;
}
export interface Brief {
  monday: string; replies_waiting: number; followups_due: number; drafts_ready: number;
  requests: { new: number; this_week: number };
  pilots: { started: number; finished: number };
  next: { say: string; lead?: string; go: "lead" | "requests" | "check" | "week" };
}
export interface WeekView { monday: string; made_by: "agent" | "code"; note: string | null; drafts: (ContentDraft & { posted_at: string | null })[] }
export interface GrowthState {
  agents: { on: boolean; why: string | null; spent_usd: number; budget_usd: number };
  sender: { name: string; kvk: string }; about: { id: string; label: string; weight: string; ask: string }[];
  /** No usable PILOT_SEAL_KEY: nothing of a company or a person is stored until there is one. */
  seal_key_missing: boolean;
  brief: Brief; leads: LeadView[]; /** Companies whose sealed row does not open with this Worker's key: never shown, never written to. */ unreadable: number; week: WeekView | null; blocked: number;
}
