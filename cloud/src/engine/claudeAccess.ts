// Claude for a company's engine in the Worker (src/engine/budget.ts ClaudeAccess), made by its Durable Object's host
// (./hostWorker.ts). Off unless the Worker's var ENGINE_CLAUDE is "on". With it on: no key, no reservation (no_key);
// with the key, every action that may ask Claude reserves its ceiling in D1 (./spend.ts) under the switches the owner
// set, reads with the visitor's client (a 30 s timeout, no SDK retries), at most 4,000 tokens an answer, and writes a
// claude.asking row before each call. The switches and the company's pool come from lane C (cloud/src/try): until it
// lands, the stand-ins below say nothing is set, so Claude is off (switch_off) and nothing is spent.
import type Anthropic from "@anthropic-ai/sdk";
import type { Asker } from "../../../src/ap/read.js";
import { ClaudeReader, MODELS } from "../../../src/claude/reader.js";
import type { DB } from "../../../src/db/open.js";
import { budgetedClient, tryClaudeClient, type Budget, type ClaudeAccess } from "../../../src/engine/budget.js";
import type { Sql } from "../store.js";
import type { AiChainEnv, AiFetchOptions, AiStop } from "../../../src/lib/aiChain.js";
import { d1Spend } from "./spend.js";

/** The most an answer may hold for a visitor's company (the agents' turns get 2,000: AGENT_MAX_TOKENS, task A6). */
export const READER_MAX_TOKENS = 4_000;

/**
 * The demo reads an invoice with the fastest model the product uses (Haiku, the classifier's), not the runner's Sonnet:
 * a visitor waits on every read, and the owner measured about 6.4 s a request on the live demo (12 Nov). Low effort and
 * no extended thinking, as every reader call.
 */
// 12 Nov: the review note written when a payment is filed (role review, Opus on the runner) is not Opus here: the live
// panel showed Claude Opus for 17 s on Pay. 4 Dec (integration with the held-out round's second reader,
// src/ap/secondReader.ts): role review is also a scan's independent second reading, which must come from another model
// than the scan's own (role act, Haiku here), or the scan is held for a person; with both on Haiku every scan in the Cloud
// waited for one. So review is Sonnet 5.5 (evaluated for every reader role), faster than Opus; act stays Haiku.
export const READER_MODELS = { act: MODELS.classify, review: "claude-sonnet-5-5" } as const;
/**
 * 16 Dec 2026, for the pilots (the owner: "rather stronger better model", then "more cost efficient"), set by that
 * day's live runs. On 34 practice invoices in three languages and three currencies the parser, Haiku and Sonnet each
 * read every field right; Sonnet cost 18 times Haiku (USD 0.0035 an invoice against 0.0002). On the bench's own cases
 * Haiku alone had 2 readings of 18 refused by the code check, which the step up now reads again. So a pilot's invoices
 * are read by Haiku, and what the stronger role does (a reading that did not match the document, read once more; a
 * scan's independent second reading; a payment's review note) by Opus: the cheap model where the document is plain,
 * the strongest where a reading was refused or a payment is filed. The two roles stay different models. Each call's
 * worst case still has to fit the action's budget; one that does not is not sent, and the parser reads.
 */
// 17 Dec 2026 (the owner: "we dont need opus all the time"): the stronger role is Sonnet, not Opus. On the live runs
// of 16 Dec Sonnet read 34 of 34 practice invoices right and the Checker eval 49 of 49, at about half Opus's price. Still
// another model than the reader's, as a scan's second reading needs.
export const PILOT_READER_MODELS = { act: MODELS.classify, review: MODELS.act } as const;
/** The reader's models for a company: a pilot's stronger pair, or the demo's fast one. */
export const readerModels = (pilot: boolean): { act: string; review: string } => (pilot ? PILOT_READER_MODELS : READER_MODELS);

/** Until lane C's readSwitches is wired in: no switch is set. */
export const noSwitches = async (): Promise<Record<string, unknown>> => ({});
/** Until lane C's tryScopes is wired in: a company made by the platform admin is in the smoke pool, with no address. */
export const smokePool = async (): Promise<{ pool: string; address: string | null }> => ({ pool: "smoke", address: null });

/**
 * 22 Dec 2026 (AI first): how long an action a person waits on waits for its turn when the most actions allowed at once
 * (max_inflight, across every company) are already asking Claude. Before, one such moment sent the invoice to Purser's
 * code. No cap is raised: the same reservation is tried again, and after the last try code reads, labelled "busy".
 * 24 Dec 2026: 25 tries, about 20 seconds (it was 5): practice invoices are read several beside each other, and a company's
 * own invoice never waits shorter for its turn than those do.
 * Each try asks the platform's switches and the caller's `stop` (the company's own choice) again.
 */
export const BUSY_WAIT = { tries: 25, ms: 800 } as const;
/**
 * 29 Dec 2026: a reader that is not Claude, handed in by a host outside Cloudflare (the sandbox on Azure:
 * src/azure/readers.ts readersFor). A function, so no setting or binding of a Worker can be one. It reads in Claude's
 * place under the same reservation, caps, switches and choice of the company. Claude's agents do not run beside it: its own
 * do, where it has them (`agents`), and else code decides alone.
 */
export type OtherReader = ((db: DB, budget: Budget, on: { stop?: AiStop }) => Asker) & {
  /** A reader on the person's own computer (scripts/local/ai/reader.ts) costs nobody anything: it brings its own access, which no cap or allowance counts (./tryClaude.ts). */
  access?: ClaudeAccess;
  /** The model in Claude's place for the Checker, the Coder and the Payer (src/azure/agents.ts), where one was measured as each of them. Absent: no agent runs beside such a reader, and code decides alone. */
  agents?: (on: { stop?: AiStop }) => Anthropic;
};
export function claudeAccess(o: {
  other?: OtherReader | undefined;
  engineClaude: string | undefined;
  key: string | undefined;
  sql: Sql;
  tenantId: string;
  switches?: (sql: Sql) => Promise<Record<string, unknown>>;
  scopes?: (sql: Sql, tenantId: string) => Promise<{ pool: string; address: string | null }>;
  /** The Anthropic client from the key (the visitor's client; tests hand in one on a stand-in fetch). */
  client?: (key: string) => Anthropic;
  /**
   * 22 Dec 2026: the company's own choice, asked by the default client before every single call of an action (the reader,
   * the second reading, each turn of the agents, a retry after its wait; src/lib/aiChain.ts AiStop), not only when the
   * action is reserved: a reason, and the call is not sent.
   */
  stop?: AiStop;
  /** Where the default client calls Claude: Anthropic's API (unset), or the owner's AI Gateway (src/lib/anthropicBase.ts). */
  baseUrl?: string;
  /** The fallback chain's settings for the default client (src/lib/aiChain.ts): retries, breakers, Bedrock when configured. */
  chain?: AiChainEnv;
  /** Hears whether each service answers or refuses because of the key or the bill (src/lib/aiChain.ts `told`). */
  told?: AiFetchOptions["told"];
  /** The reader's models, asked when a reader is made (after the action's reservation); absent: the demo's fast pair. */
  models?: () => { act: string; review: string };
  /** Tests: the wait between tries when every turn is taken (BUSY_WAIT). */
  sleep?: (ms: number) => Promise<void>;
}): ClaudeAccess | undefined {
  const other = typeof o.other === "function" ? o.other : null;
  if (o.engineClaude !== "on" && !other) return undefined;
  const client = o.key && !other ? (o.client ?? ((k: string) => tryClaudeClient(k, o.baseUrl, o.chain, o.stop, o.told)))(o.key) : null;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const spend = async () => d1Spend(o.sql, await (o.switches ?? noSwitches)(o.sql), { tenantId: o.tenantId, ...(await (o.scopes ?? smokePool)(o.sql, o.tenantId)) });
  return {
    reserve: async (opts) => {
      if (!client && !other) return { ok: false, reason: "no_key" };
      for (let n = 0; ; n++) {
        // The switches are read again on each try, and so is the company's own choice (`stop`): a cap reached, Claude
        // switched off or "read without AI" chosen while waiting refuses at once.
        const stopped = (await opts?.stop?.()) ?? null;
        if (stopped) return { ok: false, reason: stopped };
        const got = await (await spend()).reserve(opts);
        if (got.ok || got.reason !== "busy" || opts?.spare || n >= BUSY_WAIT.tries) return got;
        await sleep(BUSY_WAIT.ms);
      }
    },
    reader: (db, budget, about) => other ? other(db, budget, o.stop ? { stop: o.stop } : {}) : new ClaudeReader(db, client, Date.now, o.models?.() ?? READER_MODELS, { budget, maxTokens: READER_MAX_TOKENS, announce: true, ...(about ? { about } : {}) }),
    // Task A6: the payables agents, on the same key and the same action's budget (each call's worst case first).
    ...(other ? { by: "azure" as const, ...(other.agents ? { agents: (budget: Budget, about?: string) => budgetedClient(other.agents!(o.stop ? { stop: o.stop } : {}), budget, undefined, undefined, about) } : {}) } : { agents: (budget: Budget, about?: string) => (client ? budgetedClient(client, budget, undefined, undefined, about) : null) }),
    status: async () => (client || other ? (await spend()).status() : { on: false, cap_micros: null, spent_micros: null }),
  };
}
