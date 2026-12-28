// The recovery record inside the attestation quote (P07-009; docs/security/purser-os-hardening.md, 7 and 11). A factory
// reset, or the rescue USB's rollback or re-enrol, is an exception to the trust checks. The laptop counts each one in its
// TPM (an NV counter that only goes up, purser-recovery-record) and writes a line for it on the ESP. Until now that
// record stayed on the machine. Here it leaves it: the laptop sends the count and the lines with its quote, and the TPM
// signs over them, as with the BIOS settings (./biosEvidence.ts): the quote's nonce becomes
//
//     SHA-256("purser/attest-recovery/v1\n" || the nonce so far || SHA-256(the record's exact JSON text))
//
// so the record cannot be changed, left out or taken from another quote on the way. The engine keeps every exception it
// is told of and shows it (src/notary/deviceFeed.ts). What it proves, and no more: this is what the signed system in that
// quote read from its TPM counter and its ESP. The engine asks for it with each nonce; an older image sends none.
import { createHash } from "node:crypto";
import { z } from "zod";

export const RECOVERY_REASONS = ["factory-reset", "rescue-rollback", "rescue-re-enrol"] as const;
export const RecoveryEvent = z.strictObject({
  count: z.number().int().min(1).max(1_000_000),
  reason: z.enum(RECOVERY_REASONS),
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  version: z.string().regex(/^[A-Za-z0-9._-]{1,40}$/),
});
export type RecoveryEvent = z.infer<typeof RecoveryEvent>;
/** `count`: what the TPM counted; null when the TPM did not answer. `events`: the record's lines, the newest 32. */
export const RecoveryEvidence = z.strictObject({ schema: z.literal("purser.recovery-evidence/v1"), count: z.number().int().min(0).max(1_000_000).nullable(), events: z.array(RecoveryEvent).max(32) });
export type RecoveryEvidence = z.infer<typeof RecoveryEvidence>;
export const RECOVERY_TEXT_MAX = 8192;

/** The record's lines (purser-recovery-record), read as data; a line that is not one of its own is left out, and then its count has no line. */
export function recoveryEvents(record: string): RecoveryEvent[] {
  return record.split("\n").flatMap((line) => {
    const m = /^(\S+) (\S+) version=(\S+) count=(\d{1,7})$/.exec(line.trim());
    const e = m && RecoveryEvent.safeParse({ at: m[1], reason: m[2], version: m[3], count: Number(m[4]) });
    return e?.success ? [e.data] : [];
  }).slice(-32);
}
export const recoveryEvidenceText = (count: number | null, record: string) => JSON.stringify(RecoveryEvidence.parse({ schema: "purser.recovery-evidence/v1", count, events: recoveryEvents(record) }));

/** The nonce the TPM signs when the record is bound to the quote; `nonce` is the one before it (the settings' when both are). */
export function recoveryQuoteNonce(nonce: Uint8Array, text: string): Buffer {
  if (nonce.length !== 32) throw new Error("the nonce is 32 bytes");
  return createHash("sha256").update("purser/attest-recovery/v1\n").update(nonce).update(createHash("sha256").update(text, "utf8").digest()).digest();
}

/** The record out of the text, or null when it is not one. */
export function parseRecoveryEvidence(text: string): RecoveryEvidence | null {
  if (text.length > RECOVERY_TEXT_MAX) return null;
  try { const r = RecoveryEvidence.safeParse(JSON.parse(text)); return r.success ? r.data : null; } catch { return null; }
}

/** The counts the TPM made that no line explains, among the newest 32: a line was taken away, or never written. */
export function countsWithoutLine(e: RecoveryEvidence): number[] {
  if (e.count === null) return [];
  const has = new Set(e.events.map((x) => x.count)), out: number[] = [];
  for (let n = Math.max(1, e.count - 31); n <= e.count; n++) if (!has.has(n)) out.push(n);
  return out;
}
