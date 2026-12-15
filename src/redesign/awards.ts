// Purser's awards (15 Dec 2026, the owner: "the 3× winner line and a /press page"). Read from the committed record of
// Airwallex's announcement (docs/evidence/airwallex-hackathon-2026.json), never typed here: every figure and quote the
// site shows comes from that file, and test/press-page.test.ts holds each to it.
import { readFileSync } from "node:fs";
import { z } from "zod";

export const AWARDS_RECORD = "docs/evidence/airwallex-hackathon-2026.json";

const Record = z.object({
  source: z.object({ url: z.string().url(), title: z.string(), author: z.string(), published: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).passthrough(),
  event: z.string(),
  project: z.literal("Purser"),
  awards: z.array(z.string()).min(1),
  prize_usd: z.number().int().positive(),
  winning_teams: z.number().int().positive(),
  award_categories: z.number().int().positive(),
  build_phase_teams: z.number().int().positive(),
  judges_from: z.array(z.string()).min(1),
  quotes: z.array(z.string()).min(1),
}).passthrough();
export type AwardsRecord = z.infer<typeof Record>;

/** The record, parsed (a malformed record fails the build, not the page). */
export const AWARDS: AwardsRecord = Record.parse(JSON.parse(readFileSync(new URL(`../../${AWARDS_RECORD}`, import.meta.url), "utf8")));

/** "3× winner · Airwallex Agentic Banking Hackathon": the short line the pages show, linked to /press. */
export const AWARD_LINE = `${AWARDS.awards.length}× winner · ${AWARDS.event}`;
export const PRESS_PATH = "/press";

/** The prize in dollars as the announcement writes it ("$22,500"). */
export const prizeText = (usd = AWARDS.prize_usd) => `$${usd.toLocaleString("en-US")}`;

/** The one quote that says Purser led the winners, as the announcement words it. */
export const LEAD_QUOTE = AWARDS.quotes.find((q) => q.includes("led by Purser")) ?? AWARDS.quotes[0]!;
