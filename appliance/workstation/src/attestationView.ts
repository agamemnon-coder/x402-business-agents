/**
 * This laptop's last attestation, in words (X-591-053): what its security chip (the TPM) last proved to Purser Cloud
 * about the system it started. The verdict is Purser Cloud's own check of the chip's quote (src/notary/deviceFeed.ts),
 * read with the laptop's read-only key (GET /v1/security/device-attestation); this laptop never vouches for itself. A
 * proof past its time, a failed one, or no answer is said as that, never as good.
 */
import { z } from "zod";

const Answer = z.object({
  device: z.string().max(64), as_of: z.string().datetime(), pinned: z.boolean(),
  latest: z.object({ ok: z.boolean(), at: z.string().datetime(), max_age_seconds: z.number().int().min(1).max(31_536_000), reason: z.string().max(400).nullable() }).nullable(),
  counts_now: z.boolean(), reported_lost: z.boolean(),
});
export type AttestationState = "proved" | "old" | "failed" | "lost" | "none" | "not_set" | "not_read";
export interface AttestationView { state: AttestationState; level: "ok" | "bad" | "warn" | "off"; title: string; line: string; device: string | null; at: string | null; until: string | null; reason: string | null }

/** The engine's refusal codes (src/attest/deviceAttestation.ts) an owner can act on, in words; any other is shown as it is. */
const REASONS: readonly [RegExp, string][] = [
  [/^(pcr_not_allowed|pcr11_not_blessed|ima_mismatch)\b/, "It started a system or firmware that is not on the list of the ones Purser released for it."],
  [/^bios/, "A setting in its BIOS is not as it must be."],
];

export function attestationView(raw: unknown, why: string | null = null): AttestationView {
  const none = { device: null, at: null, until: null, reason: null };
  const p = Answer.safeParse(raw);
  if (!p.success) return { ...none, state: "not_read", level: "off", title: "Not read", line: `Purser Cloud's last check of this laptop could not be read${why ? `: ${why}` : ""}. Nothing is assumed.` };
  const a = p.data, l = a.latest, until = l ? new Date(Date.parse(l.at) + l.max_age_seconds * 1000).toISOString() : null;
  const facts = { device: a.device, at: l?.at ?? null, until, reason: null as string | null };
  if (a.reported_lost) return { ...facts, state: "lost", level: "bad", title: "Reported lost", line: "This laptop was reported lost, so nothing it proves counts any more. An owner enrols it again under a new name." };
  if (!a.pinned) return { ...facts, state: "not_set", level: "off", title: "Not set up", line: "Purser Cloud does not check this laptop yet. An owner enrols its security chip once; from then on it proves itself every ten minutes." };
  if (!l) return { ...facts, state: "none", level: "warn", title: "Nothing proved yet", line: "This laptop is enrolled, but its security chip has proved nothing yet. Its notary signature does not count until it does." };
  if (!l.ok) return { ...facts, state: "failed", level: "bad", title: "The last check failed", reason: REASONS.find(([re]) => re.test(l.reason ?? ""))?.[1] ?? l.reason, line: "This laptop could not prove that it is unchanged. Its notary signature does not count, and you should not approve payments on it until someone has looked." };
  // Good only when the engine says it counts now and its own clock agrees; one of the two saying no is no.
  const inTime = Date.parse(a.as_of) >= Date.parse(l.at) && Date.parse(a.as_of) <= Date.parse(until!);
  if (!a.counts_now || !inTime) return { ...facts, state: "old", level: "warn", title: "The last proof is too old", line: "It passed then, but it says nothing of now. This laptop proves itself again every ten minutes while it is online." };
  return { ...facts, state: "proved", level: "ok", title: "Proved unchanged", line: "Its security chip showed Purser Cloud that it started the signed system Purser released for it." };
}
