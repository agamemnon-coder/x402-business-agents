// The company desk behind /inbox (22 Dec 2026, the owner: "make agents to run our business"): what its agents hand to the
// start page, and the one path it is served on. An agent hands over items and nothing else: a warning, or a draft, for
// the owner to act on. No item, action or answer here sends, posts, pays, approves, deletes, changes a setting or merges.
import { z } from "zod";
import type { Cost } from "./costs.js";
import type { SetupRow } from "./setup.js";
import type { SupportAnswer } from "./support.js";

export const COMPANY_PATH = "/api/company";

/** The owner's two languages; each word on the desk is written in both. */
export interface Words { en: string; nl: string }

/** The order of Today, most urgent first (./today.ts); an item's group is set by the code that makes it, never by a model. */
export const GROUPS = ["legal", "security", "person", "other"] as const;
export type Group = (typeof GROUPS)[number];
export const AGENTS = ["watch", "deadlines", "pilots", "support", "costs", "growth"] as const;
export type AgentName = (typeof AGENTS)[number];

/** What the owner's one button does: opens a page, copies the words to use elsewhere, or opens a part of the desk. */
export type Act =
  | { do: "open"; url: string; label: Words }
  | { do: "copy"; text: string; label: Words }
  | { do: "go"; to: "watch" | "deadlines" | "requests" | "growth" | "costs"; label: Words }
  | { do: "go"; to: "record"; id: string; label: Words }
  /** The owner says it is handled: closes a case and nothing else. */
  | { do: "done"; id: string; label: Words }
  /** The owner saw an alarm: it is not told again on the phone. The alarm itself stands until its cause is gone. */
  | { do: "seen"; ids: string[]; label: Words };

export interface Item {
  /** The same while the matter is the same; a matter that gets worse has another id, so "not now" never hides the worse one. */
  id: string;
  from: AgentName; group: Group;
  title: Words; why: Words;
  /** Until when, ISO; null when there is no moment. */
  due: string | null;
  act: Act;
  /** A second way, such as the command for a computer beside the page for a phone. */
  also?: Act;
}

export type CheckState = "good" | "bad" | "soon" | "unknown" | "off";
/** One thing Watch looked at. "unknown" says it could not look: never shown as good. */
export interface Check { id: string; name: Words; state: CheckState; says: Words }
export interface WatchReport { at: string; checks: Check[]; items: Item[] }

export type DeadlineKind = "sanctions" | "review" | "access" | "key" | "expiry" | "exception" | "law" | "legal_clock" | "task" | "proof";
export interface Deadline {
  id: string; kind: DeadlineKind; title: Words;
  /** What happens when it is not done, in plain words, where the kind alone does not say it. */
  miss?: Words;
  /** YYYY-MM-DD, or a whole ISO time for a clock that runs in hours; null when the source names no date. */
  due: string | null;
  /** What the source says of when, word for word. */
  when: string;
  /** The file in the repository it stands in, with its section where there is one: the only place it is kept. */
  source: string;
}

export interface CompanyState {
  now: string;
  /** How many things and of what kind, in one line of code's; null when there is nothing to do. */
  opening: Words | null;
  /** At most three. */
  today: Item[];
  /** What else waits, most urgent first. */
  waiting: Item[];
  /** What the owner put off, and until when: still in reach, never gone. */
  later: { item: Item; until: string }[];
  watch: { at: string | null; checks: Check[] };
  deadlines: Deadline[];
  /** Questions people asked, without names, kept as ideas for the site's answer pages. */
  ideas: { id: string; question: string }[];
  costs: Cost[];
  /** The morning message: whether a channel is set, and whether the owner wants it. */
  morning: { channel: boolean; on: boolean };
  /** Who can open this desk and what is sealed. */
  setup: SetupRow[];
}
/** What Support made of what somebody wrote. A case is for the owner alone: then there is no answer. */
export interface SupportRead { case: { kind: "security" | "privacy"; due: string } | null; answers: SupportAnswer[] }

export const CompanyAction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("later"), id: z.string().min(1).max(200) }),
  z.strictObject({ action: z.literal("back"), id: z.string().min(1).max(200) }),
  z.strictObject({ action: z.literal("look") }),
  z.strictObject({ action: z.literal("done"), id: z.string().regex(/^CA-[A-HJ-NP-Z2-9]{8}$/) }),
  z.strictObject({ action: z.literal("seen"), ids: z.array(z.string().regex(/^down:[a-z0-9_]{1,40}#\d{1,9}$/)).min(1).max(10) }),
  z.strictObject({ action: z.literal("morning"), on: z.boolean() }),
  // Read once and not kept.
  z.strictObject({ action: z.literal("ask"), text: z.string().trim().min(1).max(10_000) }),
  z.strictObject({ action: z.literal("idea"), question: z.string().trim().min(8).max(300).transform((s) => s.replace(/\s+/g, " ")), lang: z.enum(["en", "nl"]) }),
  z.strictObject({ action: z.literal("idea_drop"), id: z.string().regex(/^QU-[A-HJ-NP-Z2-9]{8}$/) }),
]);
export type CompanyAction = z.infer<typeof CompanyAction>;
