// The two readers of the sandbox on Azure as one Asker (29 Dec 2026): Azure OpenAI reads, twice over for a scan
// (src/ap/scan.ts), and Document Intelligence is the scan's independent second reader (src/ap/secondReader.ts). Which of
// the two is asked is decided by the question's own schema: Document Intelligence answers the second reader's five fields
// and nothing else, so no figure of its own can become an invoice's reading. Two readers that agree can both be wrong;
// what is paid is still decided by code's checks and, above the limit, by the CFO's signature.
//
// Off four times over: no setting names them (./settings.ts), the register of third parties does not hold Microsoft's row
// in full, the owner has not said yes to this use (src/compliance/recordedServices.ts), or no evaluation has measured the models
// (./evaluated.ts). And where they are on, only for a made-up company (cloud/src/engine/tryClaude.ts). The Worker on
// Cloudflare never loads this file (test/azure-readers.test.ts); a host on Azure hands readersFor's reader to
// the Worker and the engine, with the words that go with it (./elsewhere.ts).

import type Anthropic from "@anthropic-ai/sdk";
import { ClassifySchema } from "../ap/classify.js";
import type { Asker } from "../ap/read.js";
import { ApReadingSchema } from "../ap/reading.js";
import { SecondReadingSchema, type SecondReading } from "../ap/secondReader.js";
import type { Read } from "../claude/reader.js";
import { fallbackRecorded, ownerSaidYes } from "../compliance/recordedServices.js";
import type { DB } from "../db/open.js";
import type { Budget } from "../engine/budget.js";
import type { AiStop } from "../lib/aiChain.js";
import { aiName } from "../lib/readBy.js";
import { agentsModel, azureAgents } from "./agents.js";
import type { AzureDeps, Evaluated } from "./askOnce.js";
import { DOCUMENT_AUDIENCE, DOCUMENT_READER, DocumentIntelligenceReader } from "./documentIntelligence.js";
import { AZURE_AGENTS_EVALUATED, AZURE_SCAN_EVALUATED, AZURE_TEXT_EVALUATED } from "./evaluated.js";
import type { TokenSource } from "./http.js";
import { AzureOpenAiReader, OPENAI_AUDIENCE, tooDear } from "./openai.js";
import { azureModelId, azureSettings, scanTurns, type AzureSettings } from "./settings.js";

/** A source of tokens for each of the two audiences. */
export interface AzureTokens { openai: TokenSource; documents: TokenSource }
/** The host's: a source for an audience (the container's managed identity). */
export type TokensFor = (audience: string) => TokenSource;
export const tokensOf = (of: TokensFor): AzureTokens => ({ openai: of(OPENAI_AUDIENCE), documents: of(DOCUMENT_AUDIENCE) });

/** The names in the settings that read a text: what has to be evaluated, each by itself. */
export const textReaders = (s: AzureSettings): string[] => [...new Set([azureModelId(s.openai.read), azureModelId(s.openai.review)])];
/**
 * How these settings read a scan, as one name: who reads it, who reads it again, the second reader beside them, who looks at the
 * lines cut out of it, and the number of the way itself. Measured as a whole, so another order is another name.
 */
export function scanPlan(s: AzureSettings): string {
  const t = scanTurns(s.openai);
  return `scan 2: ${[t.first, t.again].map(azureModelId).join(", then ")}, with ${DOCUMENT_READER}, close up by ${azureModelId(t.close)}`;
}
export const readerNames = (s: AzureSettings): string[] => [...textReaders(s), DOCUMENT_READER];
/** What the invoice says of a scan while no such plan has passed. */
export const NO_SCANS = "no AI here has read enough scans right to read one without you, so read this one yourself";

/** What a text is sent for: to be told what it is, and to be read. */
const READS = [ClassifySchema, ApReadingSchema] as const;

/** `evaluated`: the models for a text, and the plans for a scan. */
export function azureAsker(db: DB, s: AzureSettings, tokens: AzureTokens, deps: Omit<AzureDeps, "tokens">): Asker {
  // Inside, the scan's list is the names of the one plan that passed, or nobody.
  const scans = deps.evaluated.scan.includes(scanPlan(s)), inner = { ...deps, evaluated: { text: deps.evaluated.text, scan: scans ? readerNames(s) : [] } };
  const first = new AzureOpenAiReader(db, s.openai, { ...inner, tokens: tokens.openai });
  const second = new DocumentIntelligenceReader(db, s.document_intelligence, { ...inner, tokens: tokens.documents });
  // What the owner said yes to, and its row in the register says: what comes in as an invoice is read. Any other question is not sent.
  const ask: Asker["ask"] = async (a, fallback) => ((READS as readonly unknown[]).includes(a.schema) ? first.ask(a, fallback) : { value: fallback(), source: "fallback", model: null, note: "Azure only reads here" });
  if (!scans) return { name: aiName("azure"), onlyReads: true, ask, noScans: NO_SCANS };
  return {
    name: aiName("azure"), onlyReads: true,
    ask,
    askPdf: (a, fallback) => ((a.schema as unknown) === SecondReadingSchema
      ? second.second(a, fallback as () => SecondReading) as Promise<Read<never>>
      : first.askPdf(a, fallback)),
    closeUp: (a) => first.closeUp(a),
  };
}

export type AzureReaders = { on: false; why: string } | { on: true; /** Whether the two also read a scan. */ scans: boolean; /** The model for the three agents, where one of the two passed as each of them (./agents.ts). */ agents: string | null; reader: ((db: DB, budget: Budget, o: { stop?: AiStop }) => Asker) & { agents?: (o: { stop?: AiStop }) => Anthropic } };

/** What a host on Azure has from its settings: a reader for the engine, or why there is none. Throws where the settings are not right. */
export function readersFor(env: { AZURE_READERS?: string | undefined }, tokensFor: TokensFor, o: { /** The most one action may spend here, in micro-USD (cloud/src/pilotReads.ts PILOT_CLAUDE_CAPS.action_micros, or the owner's own switch). */ actionMicros: number; fetcher?: typeof fetch; recorded?: boolean; evaluated?: Evaluated; /** The models that may decide as an agent. */ deciders?: readonly string[] }): AzureReaders {
  const s = azureSettings(env);
  if (!s) return { on: false, why: "no Azure reader is named" };
  if (!(o.recorded ?? fallbackRecorded("microsoft-azure"))) return { on: false, why: "Microsoft's row in docs/compliance/third-parties.json is not recorded in full" };
  if (!(o.recorded ?? ownerSaidYes("azure-text"))) return { on: false, why: "the owner has not said yes to it (src/compliance/recordedServices.ts)" };
  const evaluated = o.evaluated ?? { text: AZURE_TEXT_EVALUATED, scan: AZURE_SCAN_EVALUATED }, not = textReaders(s).filter((n) => !evaluated.text.includes(n));
  if (not.length) return { on: false, why: `not evaluated (npm run eval:azure-readers): ${not.join(", ")}` };
  const scans = evaluated.scan.includes(scanPlan(s)), dear = tooDear(s, o.actionMicros, scans);
  if (dear) throw new Error(`AZURE_READERS cannot be used: ${dear}`);
  const tokens = tokensOf(tokensFor);
  const via = o.fetcher ? { fetcher: o.fetcher } : {}, deciders = o.deciders ?? AZURE_AGENTS_EVALUATED, agent = agentsModel(s, deciders);
  const reader = (db: DB, budget: Budget, on: { stop?: AiStop }) => azureAsker(db, s, tokens, { budget, evaluated, ...on, ...via });
  return { on: true, scans, agents: agent ? azureModelId(agent) : null, reader: agent ? Object.assign(reader, { agents: (on: { stop?: AiStop }) => azureAgents(s.openai.endpoint, agent, { tokens: tokens.openai, evaluated: deciders, ...on, ...via }) }) : reader };
}
