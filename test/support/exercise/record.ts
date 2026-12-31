// The record of the exercise (../../../scripts/azure-exercise.ts): what it has to hold, checked before it is written and by
// test/azure-exercise.test.ts for the one in docs/evidence/. The same as a JSON schema: docs/evidence/azure-exercise.schema.json.
import { z } from "zod";
import { KINDS } from "./check.js";

const n = z.number().int().min(0), ms = z.number().min(0), spread = z.object({ median: ms, most: ms }).strict();
const faults = z.object(Object.fromEntries(KINDS.map((k) => [k, n])) as Record<(typeof KINDS)[number], typeof n>).strict();
const speed = z.object({ requests: n, a_second: ms, p50_ms: ms, p95_ms: ms, p99_ms: ms, longest_ms: ms, still_ms: ms.describe("the longest time the process did nothing else, by its own clock"), memory_mb: n }).strict();

export const Failure = z.object({
  id: z.string(), what: z.string().describe("what was broken, in words"),
  times: n, payments: n.describe("payments under way at those moments: begun, and not answered"),
  back_ms: spread.nullable().describe("from the start of the next server until it answers; null: it never went away"),
  settled_ms: spread.nullable().describe("from the same moment (or from when the fault was over) until no signed payment was open any more, with nobody doing anything"),
  by_itself: n.describe("signed payments that the server finished by itself afterwards"), by_hand: n.describe("signed payments a person had to press again, each with the reason on the screen"),
  asked_again: n.describe("times the bank was asked for a transfer it had already taken in"),
  faults, not_as_expected: z.array(z.string()).describe("whatever else did not go as this exercise expects it, one line each"),
}).strict();
export type Failure = z.infer<typeof Failure>;

export const ExerciseRecord = z.object({
  schema: z.literal("purser.azure-exercise/v1"),
  at: z.iso.datetime(), commit: z.string().regex(/^[0-9a-f]{40}$/), changed: z.boolean().describe("files differed from that commit"),
  seed: n, form: z.enum(["short", "long"]), seconds: n,
  machine: z.object({ cpu: z.string(), cores: n, memory_gb: n, node: z.string(), system: z.string(), busy_before: ms.describe("the machine's load average over a minute just before, this exercise not in it"), busy_after: ms }).strict(),
  load: z.object({ companies: n, seconds: n, paid: n, unsigned: n, refused_signatures: n, no_answer: n.describe("requests with no answer or a 5xx"), answers: z.record(z.string(), n), all: speed, routes: z.record(z.string(), z.object({ requests: n, p50_ms: ms, p95_ms: ms, p99_ms: ms }).strict()) }).strict(),
  hostile: z.object({ what: z.array(z.object({ file: z.string(), mb: ms, answer: z.string(), paid: z.boolean() }).strict()), others: speed, others_no_answer: n }).strict(),
  steps: z.array(z.object({ step: n, after: z.string(), stood: z.string().describe("the payout's row in the dead server's files") }).strict()).describe("each step of one payment after which a server was killed"),
  steps_of_a_payment: n.describe("every step up to this one was tried; two payments may differ by one or two at the end"),
  failures: z.array(Failure),
  bills: z.object({ handed_in: n, paid: n, waiting: n, unsigned: n, refused: n, reasons: z.record(z.string(), n) }).strict(),
  bank: z.object({ transfers: n }).strict(),
  faults, wrong: z.array(z.string()).describe("every fault in words; empty when there was none"),
}).strict();
export type ExerciseRecord = z.infer<typeof ExerciseRecord>;

/** The schema as a file, for whoever reads the record without this code. */
export const schemaText = (): string => `${JSON.stringify({ title: "The exercise of Purser's server for Azure", ...z.toJSONSchema(ExerciseRecord) }, null, 2)}\n`;
