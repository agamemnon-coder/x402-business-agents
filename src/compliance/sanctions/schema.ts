// The sanctions dataset's schemas (src/compliance/sanctions/list.ts builds and reads it): zod only, no parser and no
// I/O, so Purser Cloud's Worker checks an uploaded list (cloud/src/sanctionsList.ts) without carrying the XML parsers.

import { z } from "zod";

export const SANCTIONS_SCHEMA = "purser.sanctions/v1";

export const SanctionsEntry = z.object({
  id: z.string().min(1).max(64),
  list: z.enum(["EU", "UN", "OFAC"]),
  type: z.enum(["person", "entity", "vessel", "aircraft"]),
  names: z.array(z.string().min(1).max(300)).min(1).max(300),
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).max(40),
  addresses: z.array(z.string().regex(/^0x[0-9a-f]{40}$/)).max(100).optional(),
}).strict();
export type SanctionsEntry = z.infer<typeof SanctionsEntry>;

export const SanctionsSource = z.object({
  list: z.enum(["EU", "UN", "OFAC"]),
  url: z.string().url(),
  /** When the publisher says it generated the file (ISO 8601). */
  generated_at: z.string().datetime({ offset: true }),
  fetched_at: z.string().datetime(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive(),
  entries: z.number().int().nonnegative(),
}).strict();
export type SanctionsSource = z.infer<typeof SanctionsSource>;

export const SanctionsDataset = z.object({
  schema: z.literal(SANCTIONS_SCHEMA),
  /** Names this version: the lists and their publishers' dates. */
  version: z.string().min(1).max(300),
  built_at: z.string().datetime(),
  sources: z.array(SanctionsSource).min(1).max(3),
  entries: z.array(SanctionsEntry).max(100_000),
}).strict().superRefine((d, ctx) => {
  if (!d.sources.some((s) => s.list === "EU")) ctx.addIssue({ code: "custom", message: "the EU consolidated list is required" });
});
export type SanctionsDataset = z.infer<typeof SanctionsDataset>;

/** The record committed beside the dataset: what was fetched, its checksums and counts. */
export const SanctionsRecord = z.object({
  schema: z.literal("purser.sanctions-record/v1"),
  version: z.string(),
  built_at: z.string().datetime(),
  dataset_file: z.string(),
  dataset_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  dataset_bytes: z.number().int().positive(),
  entries: z.number().int().nonnegative(),
  names: z.number().int().nonnegative(),
  sources: z.array(SanctionsSource),
  kept: z.string(),
}).strict();
export type SanctionsRecord = z.infer<typeof SanctionsRecord>;
