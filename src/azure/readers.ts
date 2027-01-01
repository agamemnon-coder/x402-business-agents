// The two readers of the sandbox on Azure as one Asker (29 Dec 2026): Azure OpenAI reads, twice over for a scan
// (src/ap/scan.ts), and Document Intelligence is the scan's independent second reader (src/ap/secondReader.ts). Which of
// the two is asked is decided by the question's own schema: Document Intelligence answers the second reader's five fields
// and nothing else, so no figure of its own can become an invoice's reading. Two readers that agree can both be wrong;
// what is paid is still decided by code's checks and, above the limit, by the CFO's signature.
//
// Off three times over: no setting names them (./settings.ts), the register of third parties does not hold Microsoft's row
// in full (src/compliance/recordedServices.ts), or no evaluation has measured the models (./evaluated.ts). The Worker on
// Cloudflare never loads this file (test/azure-readers.test.ts); a host on Azure hands readersFor's reader to
// the Worker and the engine, with the words that go with it (./elsewhere.ts).

import type { Asker } from "../ap/read.js";
import { SecondReadingSchema, type SecondReading } from "../ap/secondReader.js";
import type { Read } from "../claude/reader.js";
import { fallbackRecorded } from "../compliance/recordedServices.js";
import type { DB } from "../db/open.js";
import type { Budget } from "../engine/budget.js";
import type { AiStop } from "../lib/aiChain.js";
import { aiName } from "../lib/readBy.js";
import type { AzureDeps, Evaluated } from "./askOnce.js";
import { DOCUMENT_AUDIENCE, DOCUMENT_READER, DocumentIntelligenceReader } from "./documentIntelligence.js";
import { AZURE_SCAN_EVALUATED, AZURE_TEXT_EVALUATED } from "./evaluated.js";
import type { TokenSource } from "./http.js";
import { AzureOpenAiReader, OPENAI_AUDIENCE, tooDear } from "./openai.js";
import { azureModelId, azureSettings, type AzureSettings } from "./settings.js";

/** A source of tokens for each of the two audiences. */
export interface AzureTokens { openai: TokenSource; documents: TokenSource }
/** The host's: a source for an audience (the container's managed identity). */
export type TokensFor = (audience: string) => TokenSource;
export const tokensOf = (of: TokensFor): AzureTokens => ({ openai: of(OPENAI_AUDIENCE), documents: of(DOCUMENT_AUDIENCE) });

/** The names in the settings that read a text, and those that read a scan: what has to be evaluated, each for its own. */
export const textReaders = (s: AzureSettings): string[] => [...new Set([azureModelId(s.openai.read), azureModelId(s.openai.review)])];
export const scanReaders = (s: AzureSettings): string[] => [azureModelId(s.openai.read), DOCUMENT_READER];
export const readerNames = (s: AzureSettings): string[] => [...new Set([...textReaders(s), ...scanReaders(s)])];
/** What the invoice says of a scan while no pair of readers has passed on scans. */
export const NO_SCANS = "no AI here has read enough scans right to read one without you, so read this one yourself";

export function azureAsker(db: DB, s: AzureSettings, tokens: AzureTokens, deps: Omit<AzureDeps, "tokens">): Asker {
  const first = new AzureOpenAiReader(db, s.openai, { ...deps, tokens: tokens.openai });
  const second = new DocumentIntelligenceReader(db, s.document_intelligence, { ...deps, tokens: tokens.documents });
  const ask: Asker["ask"] = (a, fallback) => first.ask(a, fallback);
  // Both or neither: one reader of a picture is never enough, and a pair was measured as a pair.
  if (!scanReaders(s).every((n) => deps.evaluated.scan.includes(n))) return { name: aiName("azure"), ask, noScans: NO_SCANS };
  return {
    name: aiName("azure"),
    ask,
    askPdf: (a, fallback) => ((a.schema as unknown) === SecondReadingSchema
      ? second.second(a, fallback as () => SecondReading) as Promise<Read<never>>
      : first.askPdf(a, fallback)),
  };
}

export type AzureReaders = { on: false; why: string } | { on: true; /** Whether the two also read a scan. */ scans: boolean; reader: (db: DB, budget: Budget, o: { stop?: AiStop }) => Asker };

/** What a host on Azure has from its settings: a reader for the engine, or why there is none. Throws where the settings are not right. */
export function readersFor(env: { AZURE_READERS?: string | undefined }, tokensFor: TokensFor, o: { /** The most one action may spend here, in micro-USD (cloud/src/pilotReads.ts PILOT_CLAUDE_CAPS.action_micros, or the owner's own switch). */ actionMicros: number; fetcher?: typeof fetch; recorded?: boolean; evaluated?: Evaluated }): AzureReaders {
  const s = azureSettings(env);
  if (!s) return { on: false, why: "no Azure reader is named" };
  if (!(o.recorded ?? fallbackRecorded("microsoft-azure"))) return { on: false, why: "Microsoft's row in docs/compliance/third-parties.json is not recorded in full" };
  const evaluated = o.evaluated ?? { text: AZURE_TEXT_EVALUATED, scan: AZURE_SCAN_EVALUATED }, not = textReaders(s).filter((n) => !evaluated.text.includes(n));
  if (not.length) return { on: false, why: `not evaluated (npm run eval:azure-readers): ${not.join(", ")}` };
  const scans = scanReaders(s).every((n) => evaluated.scan.includes(n)), dear = tooDear(s, o.actionMicros, scans);
  if (dear) throw new Error(`AZURE_READERS cannot be used: ${dear}`);
  const tokens = tokensOf(tokensFor);
  return { on: true, scans, reader: (db, budget, on) => azureAsker(db, s, tokens, { budget, evaluated, ...on, ...(o.fetcher ? { fetcher: o.fetcher } : {}) }) };
}
