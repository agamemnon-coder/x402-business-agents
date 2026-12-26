// The BIOS settings inside the attestation quote (docs/security/purser-os-hardening.md, 7). The firmware PCRs say that
// something in the firmware changed; they do not say that the supervisor password was taken off or the boot order was
// opened, and on many models a setting changes no PCR at all. So the laptop reads its settings (think-lmi, read only:
// appliance/hardening/src/biosSettings.ts) and the TPM signs over them: the quote's nonce is not the engine's nonce
// itself but
//
//     SHA-256("purser/attest-bios/v1\n" || the engine's nonce || SHA-256(the settings' exact JSON text))
//
// so the settings cannot be changed, left out or taken from another quote on the way to the engine without the
// quote failing. What it proves, and no more: this is what the signed system that was quoted (PCR 7 and 11) read from
// its BIOS for this nonce. A BIOS that lies to its own system is not found this way.
//
// The settings are asked for by the engine with each nonce; a laptop with an older image ignores that and sends the
// plain quote, which stays good unless its pinned policy requires the settings.
import { createHash } from "node:crypto";
import { z } from "zod";

export const BIOS_IDS = ["supervisor", "boot_order_lock", "rollback_prevention", "tamper"] as const;
const Level = z.enum(["ok", "warn", "bad", "off"]);
export const BiosRow = z.strictObject({ id: z.enum(BIOS_IDS), label: z.string().max(60), value: z.string().max(80), level: Level });
export const BiosReport = z.strictObject({ level: Level, rows: z.array(BiosRow).max(8), summary: z.string().max(300) });
export type BiosReport = z.infer<typeof BiosReport>;

/** What goes into the quote; report is null when this laptop's BIOS tells nothing (no think-lmi). */
export const BiosEvidence = z.strictObject({ schema: z.literal("purser.bios-evidence/v1"), report: BiosReport.nullable() });
export type BiosEvidence = z.infer<typeof BiosEvidence>;
export const BIOS_TEXT_MAX = 4096;

/** What a policy asks: the settings must be there, and none of these may be off. Left out of a policy, they are only
 *  recorded. A policy is pinned once and one laptop is one device (src/notary/deviceFeed.ts), so whatever this refuses
 *  must be something the owner can put right on the laptop itself: a setting that is off is turned on in the BIOS; one
 *  this BIOS does not offer cannot be, and is recorded, never refused. */
export const BiosPolicy = z.strictObject({ required: z.boolean(), must_be_on: z.array(z.enum(BIOS_IDS)).max(BIOS_IDS.length) });

export const biosEvidenceText = (report: BiosReport | null) => JSON.stringify(BiosEvidence.parse({ schema: "purser.bios-evidence/v1", report }));

/** The nonce the TPM signs when the settings are bound to the quote. */
export function biosQuoteNonce(nonce: Uint8Array, text: string): Buffer {
  if (nonce.length !== 32) throw new Error("the nonce is 32 bytes");
  return createHash("sha256").update("purser/attest-bios/v1\n").update(nonce).update(createHash("sha256").update(text, "utf8").digest()).digest();
}

/** The settings out of the text, or null when it is not one. */
export function parseBiosEvidence(text: string): BiosEvidence | null {
  if (text.length > BIOS_TEXT_MAX) return null;
  try { const r = BiosEvidence.safeParse(JSON.parse(text)); return r.success ? r.data : null; } catch { return null; }
}

/** Why the settings do not hold against the policy, or null. */
export function biosRefusal(b: BiosEvidence | null, policy: z.infer<typeof BiosPolicy>): { code: "bios_missing" | "bios_not_allowed"; reason: string } | null {
  if (!b?.report) return policy.required ? { code: "bios_missing", reason: b ? "the policy requires the BIOS settings and this laptop's BIOS tells none" : "the policy requires the BIOS settings in the quote" } : null;
  for (const id of policy.must_be_on) {
    const row = b.report.rows.find((r) => r.id === id);
    if (row && (row.level === "bad" || row.level === "warn")) return { code: "bios_not_allowed", reason: `BIOS: ${row.label.toLowerCase()} is ${row.value.toLowerCase()} (turn it on in the BIOS: F1 at start)` };
  }
  return null;
}
