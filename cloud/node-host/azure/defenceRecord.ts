// What the daily look at Microsoft's findings writes down (./defenceLook.ts), one small file for each, and how the server reads the
// newest (./defence.ts). Of a finding: its name in Microsoft's words, how bad Microsoft calls it, what kind of thing it is about and
// since when. Never which thing: no name, id or address of anything of ours. Those words are data: shown, and never followed.
import { z } from "zod";
import type { BackupStore } from "./backupStore.js";

/** Who finds: Defender for Cloud what is not set as it should be, Azure Policy what breaks the sandbox's own rules, Microsoft Sentinel what happened. */
export const SOURCES = ["defender", "policy", "sentinel"] as const;
export type Source = (typeof SOURCES)[number];
/** The sandbox's own rules, by their key in infra/azure/defence/rules.json, in the words that file has for them: each language by itself, since a page shows one. */
export const RULES = {
  stays: { en: "what cannot be made again stays", nl: "wat niet opnieuw te maken is, blijft" },
  rights: { en: "no right that is not on the list", nl: "geen recht dat niet op de lijst staat" },
  noKeys: { en: "no key that opens a service", nl: "geen sleutel die een dienst opent" },
  shut: { en: "the doors stay shut", nl: "de deuren blijven dicht" },
  inEurope: { en: "everything stays in the EU", nl: "alles blijft in de EU" },
} as const;
export type Rule = keyof typeof RULES;
export const isRule = (k: unknown): k is Rule => typeof k === "string" && Object.hasOwn(RULES, k);
/** So many findings are kept by name; the count is of all of them. */
export const MOST_NAMED = 200;

/** Microsoft's words on one line, without what a terminal or a page could take for something else. */
export const plain = (s: unknown, most = 200): string => (typeof s === "string" ? s : "").replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, most);

const Finding = z.object({
  source: z.enum(SOURCES), name: z.string().min(1).max(200), severity: z.enum(["high", "medium", "low", "unknown"]),
  /** Such as Microsoft.Storage/storageAccounts; null: Microsoft did not say. */
  about: z.string().regex(/^Microsoft\.[A-Za-z]{2,40}(?:\/[A-Za-z]{2,60}){1,4}$/).nullable(),
  since: z.string().datetime().nullable(),
  /** One of our own rules, by its key: the page has words for it in both languages. `name` has the English ones. */
  rule: z.string().refine(isRule, "a rule of ours").optional(),
}).strict();
export type Finding = z.infer<typeof Finding>;

/** Open findings of each source; null: it could not be told, which is not nought. */
const Open = z.object({ defender: z.number().int().min(0).nullable(), policy: z.number().int().min(0).nullable(), sentinel: z.number().int().min(0).nullable() }).strict();
export const LookRecord = z.object({ v: z.literal(1), at: z.string().datetime(), open: Open, findings: z.array(Finding).max(MOST_NAMED) }).strict()
  .refine((r) => SOURCES.every((s) => r.findings.filter((f) => f.source === s).length <= (r.open[s] ?? 0)), "no more findings by name than there are");
export type LookRecord = z.infer<typeof LookRecord>;

/** How many are open, and who of the three did not say. */
export const counted = (r: LookRecord): { open: number; silent: Source[] } => ({ open: SOURCES.reduce((n, s) => n + (r.open[s] ?? 0), 0), silent: SOURCES.filter((s) => r.open[s] === null) });

const NAME = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;
export const lookName = (at: string): string => `${at.replace(/[:.]/g, "-")}.json`;

/** The newest look; null: there was none yet. A record that cannot be read is a throw. */
export async function newestLook(store: Pick<BackupStore, "top" | "text">): Promise<LookRecord | null> {
  const name = (await store.top()).filter((n) => NAME.test(n)).sort().at(-1), text = name === undefined ? null : await store.text(name, 256 * 1024);
  if (text === null) return null;
  let r: ReturnType<typeof LookRecord.safeParse> | null = null;
  try { r = LookRecord.safeParse(JSON.parse(text)); } catch { /* said below, not in JSON's words: those repeat a part of it */ }
  if (!r?.success) throw new Error("the newest look at the findings is not what that look writes");
  return r.data;
}
