// The central audit of every action started from Purser OS Workstation (the agents hub, the command palette, the
// release centre, socials, the knowledge base): one JSON line per attempt, allowed or refused, hash-chained (each line
// names the SHA-256 of the one before) and signed with the workstation's hybrid key, Ed25519 AND ML-DSA-65, both of
// which must verify (the Purser OS shell's admin.ts hybridSign/hybridVerify, reused). The signing key is sealed to the
// TPM (systemd-creds, purser-desk's credential `purser-audit.key`) and never leaves purser-desk.
//
// What a line holds: when, who (the role), the task kind, the SHA-256 of its canonical parameters (not the parameters:
// a draft's text or a question stays out of the log), the gate's verdict and the outcome. Never a PIN, a token, a key or
// a model's answer.
import { createHash } from "node:crypto";
import { z } from "zod";
import { type HybridKeys, hybridSign, hybridVerify, HybridSignature, type PublicHybrid, redact } from "../../shell/src/admin.js";
import { canonical } from "../../shell/src/settings.js";

export const AUDIT_SCHEMA = "purser.ws-audit/v1";
export const GENESIS = "0".repeat(64);

export const AuditEntry = z.strictObject({
  schema: z.literal(AUDIT_SCHEMA),
  seq: z.number().int().min(1),
  at: z.string().datetime(),
  role: z.enum(["operator", "approver", "auditor", "system"]),
  action: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/),
  params_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  gate: z.enum(["none", "pin+key"]),
  outcome: z.enum(["done", "refused", "failed", "started"]),
  detail: z.string().max(200),
  prev_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AuditEntry = z.infer<typeof AuditEntry>;
export const AuditLine = z.strictObject({ entry: AuditEntry, signature: HybridSignature });

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const lineHash = (line: string) => sha(line);

export interface AuditLog { append: (e: Omit<AuditEntry, "schema" | "seq" | "prev_sha256" | "at" | "params_sha256"> & { params: unknown }) => AuditEntry; lines: () => string[] }

/** An append-only log in memory, written through `write` (purser-desk appends each line to its file with O_APPEND). */
export function createAudit(keys: HybridKeys, o: { now?: () => Date; write?: (line: string) => void; secrets?: () => readonly string[]; start?: string[] } = {}): AuditLog {
  const lines: string[] = [...(o.start ?? [])];
  return {
    append(e) {
      const prev = lines.length ? lineHash(lines[lines.length - 1]!) : GENESIS;
      const entry: AuditEntry = AuditEntry.parse({
        schema: AUDIT_SCHEMA, seq: lines.length + 1, at: (o.now ?? (() => new Date()))().toISOString(), role: e.role, action: e.action,
        params_sha256: sha(canonical(e.params ?? null)), gate: e.gate, outcome: e.outcome, detail: redact(e.detail, o.secrets?.() ?? []).slice(0, 200), prev_sha256: prev,
      });
      const line = JSON.stringify({ entry, signature: hybridSign(new TextEncoder().encode(canonical(entry)), keys) });
      lines.push(line);
      o.write?.(line);
      return entry;
    },
    lines: () => [...lines],
  };
}

/** Check the whole log: each line parses, follows the one before, and both signatures verify under a trusted key. */
export function verifyAudit(lines: readonly string[], trusted: readonly PublicHybrid[]): { ok: true; count: number } | { ok: false; seq: number; reason: string } {
  let prev = GENESIS;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    let parsed;
    try { parsed = AuditLine.parse(JSON.parse(raw)); } catch { return { ok: false, seq: i + 1, reason: "the line does not parse" }; }
    if (parsed.entry.seq !== i + 1) return { ok: false, seq: i + 1, reason: "out of sequence (a line was removed or moved)" };
    if (parsed.entry.prev_sha256 !== prev) return { ok: false, seq: i + 1, reason: "the chain is broken (a line before it changed)" };
    const v = hybridVerify(new TextEncoder().encode(canonical(parsed.entry)), parsed.signature, trusted);
    if (!v.ok) return { ok: false, seq: i + 1, reason: v.reason };
    prev = lineHash(raw);
  }
  return { ok: true, count: lines.length };
}
