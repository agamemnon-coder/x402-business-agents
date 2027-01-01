// The one setting that names Azure's two readers (29 Dec 2026): AZURE_READERS, a JSON text without a secret in it. Unset:
// there is no Azure reader, and nothing here is asked. Set, but not whole or not right: the host does not start, and says
// what is wrong with it, never a value. Both readers are named or neither: a scan needs both.
//
//   { "openai": { "endpoint": "https://<resource>.openai.azure.com",
//       "read": { "model": "<name>", "version": "YYYY-MM-DD", "reasoning": false, "input_usd_per_million": 0, "output_usd_per_million": 0 },
//       "review": { the same, for another model: a reading that was refused is read once more by it },
//       "scan": { "first": "review", "again": "review" } },   who of the two reads a scan, and reads it again; this is what it is when left out
//     "document_intelligence": { "endpoint": "https://<resource>.cognitiveservices.azure.com", "usd_per_1000_pages": 0 } }
//
// Each deployment is named after its model and version ("<name>-<version>"), and made not to upgrade by itself: that name
// is what the evaluation measured (./evaluated.ts), what is asked for and what stands on the invoice. The prices are the
// dearest that apply (a write to the prompt cache, the tier for long prompts), so a cost is never counted too low.

import { z } from "zod";

/** Only an address of the service itself: a token of this host goes there. */
export const endpoint = (hosts: RegExp) => z.string().max(200).transform((raw, ctx) => {
  let u: URL | null = null;
  try { u = new URL(raw); } catch { /* said below */ }
  if (!u || u.protocol !== "https:" || u.port || u.username || u.password || u.search || u.hash || u.pathname !== "/" || !hosts.test(u.hostname)) { ctx.addIssue({ code: "custom", message: "not the plain https address of an Azure resource" }); return z.NEVER; }
  return u.origin;
});
export const NAME = "[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?";
const price = z.number().positive().max(10_000);
export const ModelSetting = z.strictObject({
  model: z.string().regex(/^[a-z0-9][a-z0-9.-]{0,60}$/), version: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  /** Whether it thinks before it answers: only then an effort is sent, which another model refuses. */
  reasoning: z.boolean(),
  max_output_tokens: z.number().int().min(500).max(64_000).optional(),
  input_usd_per_million: price, output_usd_per_million: price,
});
export type AzureModel = z.output<typeof ModelSetting>;
/**
 * The most an answer may hold, its thinking included; another model than one that thinks gets what Claude gets here. Microsoft
 * advises at least 25,000 for one that thinks "until you know what your prompts need" (how-to/reasoning), and that was the room
 * until 1 January 2027. Now it is known for a text (docs/evals/azure-readers.json): the dearest of 88 came to 1,381 tokens at the
 * most, had all it cost been answer. So 10,000: seven times that. An answer that does not fit is cut off and not used, and the
 * bill waits for a person; what a scan takes of a dearer model is measured with this room.
 */
export const roomOf = (m: Pick<AzureModel, "reasoning" | "max_output_tokens">): number => m.max_output_tokens ?? (m.reasoning ? 10_000 : 4_000);
/** The model's one name: its deployment, what the evaluation measured, and what the invoice says. */
export const azureModelId = (m: Pick<AzureModel, "model" | "version">): string => `${m.model}-${m.version}`;

/** Which of the two models reads a scan first, and which reads it again with its questions in another order. The line cut out of it is looked at by the one that did not read it first. */
const ScanTurns = z.strictObject({ first: z.enum(["read", "review"]), again: z.enum(["read", "review"]) });
const AzureReaders = z.strictObject({
  openai: z.strictObject({ endpoint: endpoint(new RegExp(`^${NAME}\\.(?:openai|services\\.ai)\\.azure\\.com$`)), read: ModelSetting, review: ModelSetting, scan: ScanTurns.optional() }),
  document_intelligence: z.strictObject({ endpoint: endpoint(new RegExp(`^${NAME}\\.cognitiveservices\\.azure\\.com$`)), usd_per_1000_pages: price }),
});
export type AzureSettings = z.output<typeof AzureReaders>;

/** Who reads a scan, from the settings: the stronger of the two twice where they do not say (`review` is the one that reads what the other read badly). */
export function scanTurns(s: Pick<AzureSettings["openai"], "read" | "review" | "scan">): { first: AzureModel; again: AzureModel; close: AzureModel } {
  const t = s.scan ?? { first: "review", again: "review" };
  return { first: s[t.first], again: s[t.again], close: s[t.first === "read" ? "review" : "read"] };
}

/** The settings, or null when none are named. Throws where they are not right. */
export function azureSettings(env: { AZURE_READERS?: string | undefined }): AzureSettings | null {
  const raw = env.AZURE_READERS?.trim();
  if (!raw) return null;
  let json: unknown;
  try { json = JSON.parse(raw); } catch { throw new Error("AZURE_READERS is not JSON"); }
  const p = AzureReaders.safeParse(json);
  if (!p.success) throw new Error(`AZURE_READERS is not right: ${p.error.issues.map((i) => `${i.path.join(".") || "all of it"}: ${i.code === "custom" ? i.message : i.code}`).join("; ")}`);
  return p.data;
}
