// Claude for a company's engine in the Worker, under the hands-on demo's own switches and the company's own pool: the
// same try_switches POST /v1/try/start reads when it tells the visitor "Claude reads live", and the pool and address
// try_companies holds for the company (an admin-made company is "smoke"). Jury check H4 (12 Nov): the object handed
// claudeAccess no switches, so every reservation said switch_off and the parser read every invoice while the band said
// Claude was live. A switch table that cannot be read keeps Claude off (fail closed), as a missing row does.
import { readSwitches } from "../try/switches.js";
import { tryScopes } from "../try/start.js";
import type { Sql } from "../store.js";
import { aiTeller } from "../aiOutage.js";
import { claudeAccess, readerModels, type OtherReader } from "./claudeAccess.js";
import { allowanceFor, companyClaudeOff, isKeyCompany, isPilot, keySwitches, pilotSwitches, withPilotAllowance, type ReadAllowance } from "../pilotReads.js";
import { madeUpThere } from "../pilotAgreement.js";
import { isPilotFive, PILOT_FIVE_READS, PILOT_FIVE_READS_USED, trialSwitches } from "../try/pilotFiveCompany.js";

import { anthropicBaseUrl } from "../../../src/lib/anthropicBase.js";
import type { AiChainEnv } from "../../../src/lib/aiChain.js";

/** The deployment's Claude settings; the AI_BEDROCK_* vars and AWS_BEARER_TOKEN_BEDROCK only matter where the owner set them (src/lib/aiChain.ts). */
export interface TryClaudeEnv extends AiChainEnv { ENGINE_CLAUDE?: string; KIT11_ANTHROPIC_API_KEY?: string; ANTHROPIC_GATEWAY_URL?: string; OTHER_READER?: OtherReader | undefined }

/**
 * 12 Dec (the pilot programme, ../pilotReads.ts): a pilot company reads under its own pool ("pilot") and caps, so its
 * Claude is on wherever the deployment has ENGINE_CLAUDE=on and the key, and held to its allowance of 100 reads. A
 * company whose mode cannot be read is not taken for a pilot (the demo's switches apply: fail closed).
 */
export function tryClaudeAccess(env: TryClaudeEnv, sql: Sql, tenantId: string): ReturnType<typeof claudeAccess> {
  if (env.OTHER_READER?.access) return env.OTHER_READER.access;
  // Whether the company is a pilot, as last read: every reservation reads it (below) before a reader is made, so the
  // reader's models follow it. Not read yet, or not readable: the demo's fast pair.
  // 21 Dec 2026: the pilot in 5 minutes (../try/pilotFiveCompany.ts) reads as a pilot does, in the pilot's pool and
  // caps, held to its own allowance of PILOT_FIVE_READS.
  let known = false;
  const five = async () => isPilotFive(sql, tenantId).catch(() => false);
  // 23 Dec 2026: a company opened with a pilot key reads its practice invoices in the pilots' pool too, for USD 5 at most.
  const keyed = async () => isKeyCompany(sql, tenantId).catch(() => false);
  const pilot = async () => (known = (await isPilot(sql, tenantId).catch(() => false)) || (await five()) || (await keyed()));
  // A trial: its own pool and caps (TRIAL_CLAUDE_CAPS), never the pilot programme's.
  // A row that cannot be read throws here, and the reservation is refused (fail closed): the parser reads.
  const allowance = async (): Promise<ReadAllowance | null> => (await isPilotFive(sql, tenantId)) ? { limit: PILOT_FIVE_READS, usedWords: PILOT_FIVE_READS_USED } : allowanceFor(sql, tenantId);
  // 1 Jan 2027: another company's AI in Claude's place (the sandbox on Azure) reads for a made-up company that the host's owner
  // named, and for nobody else: for every other company there it is as switched off, a practice invoice of Purser's included.
  // What cannot be read counts as not named.
  const notForIt = async (): Promise<boolean> => !!env.OTHER_READER && !(await madeUpThere(sql, tenantId).catch(() => false));
  const access = claudeAccess({ other: env.OTHER_READER,
    engineClaude: env.ENGINE_CLAUDE, key: env.KIT11_ANTHROPIC_API_KEY, baseUrl: anthropicBaseUrl(env), chain: env, sql, tenantId,
    models: () => readerModels(known),
    // Refused because of the key or the bill: one row for the owner's health answer and alarm (../aiOutage.ts).
    told: aiTeller(sql),
    // The company's own "read without AI" (../pilotReads.ts), before every call; one that cannot be read counts as off.
    stop: async () => ((await companyClaudeOff(sql, tenantId)) ? "company_off" : (await notForIt()) ? "not_made_up" : null),
    switches: async (s) => {
      if (await notForIt()) return {};
      let sw: Record<string, unknown>;
      try { sw = await readSwitches(s); } catch { return {}; }
      if (await five()) { known = true; return trialSwitches(sw); }
      if (await keyed()) { known = true; return keySwitches(sw); }
      return (await pilot()) ? pilotSwitches(sw) : sw;
    },
    scopes: async (s, id) => {
      if (await five()) { const x = await tryScopes(s, id).catch(() => null); return { pool: "trial", address: x?.addr ?? null }; }
      if (await pilot()) return { pool: "pilot", address: null };
      const x = await tryScopes(s, id).catch(() => null); return { pool: x?.pool ?? "smoke", address: x?.addr ?? null };
    },
  });
  return access ? withPilotAllowance(access, sql, tenantId, undefined, allowance) : access;
}
