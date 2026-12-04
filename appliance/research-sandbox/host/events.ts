// The research sandbox's hand-off to the Purser Security agent (branch purser-security-agent): one JSON object per
// line, schema purser.sandbox-event/v1, appended to /var/lib/purser-sandbox/handoff/events.jsonl and printed to the
// journal with the prefix PURSER_SANDBOX_EVENT= (journal-upload forwards it). The agent reads either; a record that
// does not parse with this schema is not one (docs/security/research-sandbox.md, "Hand-off record").
import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { z } from "zod";

export const EVENT_SCHEMA = "purser.sandbox-event/v1";

export const EventKind = z.enum([
  "run.start",
  "run.end",
  "location.confirmed",
  "location.refused",
  "preflight.ok",
  "preflight.failed",
  "tooling.check",
  "egress.denied",
  "scope.flag",
  "scope.terminate",
  "tool.approval",
  "killswitch",
  "validation.result",
  "log.broken",
  "retention.pruned",
]);
export type EventKind = z.infer<typeof EventKind>;

export const Severity = z.enum(["info", "low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof Severity>;

export const SandboxEvent = z.strictObject({
  schema: z.literal(EVENT_SCHEMA),
  id: z.uuid(),
  ts: z.iso.datetime(),
  run_id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  kind: EventKind,
  severity: Severity,
  summary: z.string().min(1).max(500),
  /** True: a person must look at it (the Security agent puts it in its review queue). */
  needs_human_review: z.boolean(),
  /** What the sandbox already did about it. */
  action: z.enum(["none", "blocked", "terminated", "refused"]),
  /** Where the full record is: the run's hash-chained log, the row's seq and hash (null for run-less events). */
  evidence: z.strictObject({
    log: z.string().max(300),
    seq: z.number().int().positive(),
    row_hash: z.string().regex(/^[0-9a-f]{64}$/),
  }).nullable(),
  /** Small, flat facts (rule names, counts, paths); never a secret, never model output verbatim beyond 300 chars. */
  detail: z.record(z.string().max(64), z.union([z.string().max(300), z.number(), z.boolean()])),
});
export type SandboxEvent = z.infer<typeof SandboxEvent>;

export function makeEvent(
  e: Omit<SandboxEvent, "schema" | "id" | "ts"> & { ts?: string },
  now: () => Date = () => new Date(),
): SandboxEvent {
  return SandboxEvent.parse({ schema: EVENT_SCHEMA, id: randomUUID(), ts: e.ts ?? now().toISOString(), ...e });
}

/** Append one event (validated again) to the hand-off file and print it for the journal. */
export function writeEvent(path: string, event: SandboxEvent, print: (line: string) => void = (l) => process.stdout.write(l)): void {
  const parsed = SandboxEvent.parse(event);
  const line = JSON.stringify(parsed);
  const fd = openSync(path, "a", 0o640);
  try {
    writeSync(fd, `${line}\n`);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  print(`PURSER_SANDBOX_EVENT=${line}\n`);
}
