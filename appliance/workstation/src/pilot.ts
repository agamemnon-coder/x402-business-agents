// Purser Pilot (PILOT.md): where the pilot stands, from the repository's own committed records. The acceptance tests A1
// to A7 come from docs/pilot/acceptance-record.json (written by `npm run pilot:acceptance`: the commit, the time and each
// test's verdict); the onboarding steps from docs/pilot/onboarding-checklist.md. Nothing is run here and nothing is
// guessed: a record that is missing or older than a week says so. The company's own progress comes from Purser Cloud
// (`GET /v1/pilot/progress`, with the sealed connector key; mergeProgress): each step done, open with the records it
// lacks, or outside what a record can show; when that answer does not come, every step stays "unknown", never done.
import { z } from "zod";

const Row = z.object({ id: z.string().regex(/^A\d{1,2}$/), test: z.string().max(300), passes_when: z.string().max(300), held_by: z.array(z.string().max(200)).max(20), tests: z.number().int().min(0), failed: z.number().int().min(0), verdict: z.enum(["PASS", "FAIL", "MISSING"]) });
const Record = z.object({ schema: z.literal("purser.pilot-acceptance/v1"), commit: z.string().regex(/^[0-9a-f]{7,40}$/), ran_at: z.string().max(40), note: z.string().max(600).optional(), rows: z.array(Row).max(30) });

export interface Step { n: number; step: string; who: string[]; done_when: string; from: "records" | "by hand" }
export interface Pilot {
  acceptance: { verdict: "PASS" | "FAIL" | "NO RECORD"; commit: string | null; ran_at: string | null; age_days: number | null; stale: boolean; passed: number; total: number; tests: number; rows: z.infer<typeof Row>[]; note: string | null };
  onboarding: Step[];
  rollback: string[];
  sentence: string;
}

const MD_LINK = /\[([^\]]+)\]\([^)]*\)/g;
const plain = (s: string) => s.replace(MD_LINK, "$1").replace(/`/g, "").trim();

/** The onboarding table: `| # | Step | Who | Done when |`. Steps 1, 2, 9 and 10 have no record in Purser Cloud (the checklist says so). */
export function onboardingSteps(md: string): Step[] {
  const byHand = new Set([1, 2, 9, 10]);
  return md.split("\n").map((l) => l.match(/^\|\s*(\d{1,2})\s*\|([^|]+)\|([^|]+)\|([^|]+)\|\s*$/)).filter((m): m is RegExpMatchArray => !!m)
    .map((m) => ({ n: Number(m[1]), step: plain(m[2]!).slice(0, 200), who: plain(m[3]!).split(/,\s*/).map((w) => w.slice(0, 40)).filter(Boolean).slice(0, 4), done_when: plain(m[4]!).slice(0, 200), from: byHand.has(Number(m[1])) ? "by hand" as const : "records" as const }))
    .slice(0, 30);
}

const Progress = z.object({ steps: z.array(z.object({ n: z.number().int().min(1).max(30), state: z.enum(["done", "open", "outside"]), missing: z.array(z.string().max(80)).max(20), last_at: z.string().max(40).nullable() })).max(30), done: z.number().int().min(0) });
export interface Tracked extends Step { state: "done" | "open" | "outside" | "unknown"; missing: string[]; last_at: string | null }
/** Purser Cloud's progress laid over the checklist's steps, by number. */
export function mergeProgress(steps: Step[], raw: unknown, why: string | null = null): { read: boolean; why: string | null; done: number; steps: Tracked[] } {
  const p = raw === null ? null : Progress.safeParse(raw);
  if (!p || !p.success) return { read: false, why: why ?? "Purser Cloud's answer was not its progress", done: 0, steps: steps.map((s) => ({ ...s, state: "unknown", missing: [], last_at: null })) };
  const by = new Map(p.data.steps.map((x) => [x.n, x]));
  const out = steps.map((s): Tracked => { const x = by.get(s.n); return x ? { ...s, state: x.state, missing: x.missing, last_at: x.last_at } : { ...s, state: "unknown", missing: [], last_at: null }; });
  return { read: true, why: null, done: out.filter((s) => s.state === "done").length, steps: out };
}

export const ROLLBACK = ["Pull the emergency stop: no payment leaves until it is lifted with the passkey", "Export the records (Settings, Your data)", "End the company: self-service offboarding (POST /v1/offboarding, 30 days' grace) or ask Purser", "Nothing the company runs depends on Purser: invoices stay in its own books"];

export function pilotStatus(input: { record: unknown; checklist: string | null; now: Date }): Pilot {
  const r = Record.safeParse(input.record);
  const onboarding = input.checklist ? onboardingSteps(input.checklist) : [];
  if (!r.success) {
    return { acceptance: { verdict: "NO RECORD", commit: null, ran_at: null, age_days: null, stale: true, passed: 0, total: 0, tests: 0, rows: [], note: null }, onboarding, rollback: ROLLBACK, sentence: "No acceptance record on this machine: run npm run pilot:acceptance and commit docs/pilot/acceptance-record.json." };
  }
  const rec = r.data, ran = Date.parse(rec.ran_at), age = Number.isFinite(ran) ? Math.max(0, Math.floor((input.now.getTime() - ran) / 86_400_000)) : null;
  const passed = rec.rows.filter((x) => x.verdict === "PASS").length, verdict = passed === rec.rows.length && rec.rows.length > 0 ? "PASS" : "FAIL";
  const stale = age === null || age > 7, tests = rec.rows.reduce((s, x) => s + x.tests, 0);
  const sentence = `Acceptance ${verdict}: ${passed} of ${rec.rows.length} held by ${tests} tests at ${rec.commit.slice(0, 8)}, ${age === null ? "at an unknown time" : age === 0 ? "today" : `${age} day${age === 1 ? "" : "s"} ago`}${stale ? " (older than a week: run it again)" : ""}. The company's own run on its sandbox is what the sign-off names.`;
  return { acceptance: { verdict, commit: rec.commit, ran_at: rec.ran_at, age_days: age, stale, passed, total: rec.rows.length, tests, rows: rec.rows, note: rec.note ?? null }, onboarding, rollback: ROLLBACK, sentence };
}
