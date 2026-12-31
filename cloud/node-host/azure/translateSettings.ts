// The settings of the translator (./translate.ts). In a file of its own: whoever reads the settings loads none of the Worker's code (./parts.ts).
import { fallbackRecorded } from "../../../src/compliance/recordedServices.js";
import { SettingsRefusedHere } from "../settings.js";

/** `characters` and `cents`: the most of a day, for all companies together. The smaller of the two counts. */
export interface TranslateSettings { resource: string; identity: string; characters: number; cents: number }
/** Euro cents for a million characters, S1 in France Central before VAT (prices.azure.com, read 31 Dec 2026: 9.1154 euro, 10 US dollars). */
export const CENTS_A_MILLION = 912;

const SETTINGS = {
  AZURE_TRANSLATE_RESOURCE: ["the id of the resource in Azure, as Azure writes it", /^\/subscriptions\/[0-9a-f-]{36}\/resourceGroups\/[\w.()-]{1,90}\/providers\/Microsoft\.CognitiveServices\/accounts\/[A-Za-z0-9][A-Za-z0-9-]{1,63}$/i],
  AZURE_TRANSLATE_IDENTITY: ["the client id of the server's managed identity", /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i],
  AZURE_TRANSLATE_CHARACTERS: ["the most characters of a day, 1000 to 2000000", /^(?:[1-9]\d{3,5}|1\d{6}|2000000)$/],
  AZURE_TRANSLATE_CENTS: ["the most euro cents of a day, 1 to 2000", /^(?:[1-9]\d{0,2}|1\d{3}|2000)$/],
} as const satisfies Record<string, readonly [string, RegExp]>;

/** Null: this part is off. Half set, wrong or misspelled: refused, with every problem at once, by name and never by value. `recorded`: as ./shield.ts has it. */
export function readTranslateSettings(env: Record<string, string | undefined>, recorded = fallbackRecorded("azure-translator")): TranslateSettings | null {
  const at = (name: string): string => env[name]?.trim() ?? "", problems: string[] = [];
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_TRANSLATE_") && at(n)).sort();
  if (!set.length) return null;
  for (const name of set) if (!Object.hasOwn(SETTINGS, name)) problems.push(`${name} is no setting of this server`);
  for (const [name, [what, right]] of Object.entries(SETTINGS)) {
    if (!at(name)) problems.push(`${name} is not set, and another setting of Azure AI Translator is (${what})`);
    else if (!right.test(at(name))) problems.push(`${name} is not ${what}`);
  }
  if (!recorded) problems.push("Azure AI Translator is not recorded in full in docs/compliance/third-parties.json (azure-translator), so no invoice's text may go there");
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { resource: at("AZURE_TRANSLATE_RESOURCE"), identity: at("AZURE_TRANSLATE_IDENTITY"), characters: Number(at("AZURE_TRANSLATE_CHARACTERS")), cents: Number(at("AZURE_TRANSLATE_CENTS")) };
}
/** The most characters of a day, by both settings. */
export const charactersADay = (s: Pick<TranslateSettings, "characters" | "cents">): number => Math.min(s.characters, Math.floor((s.cents * 1_000_000) / CENTS_A_MILLION));
