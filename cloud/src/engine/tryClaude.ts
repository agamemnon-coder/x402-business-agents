// Claude for a company's engine in the Worker, under the hands-on demo's own switches and the company's own pool: the
// same try_switches POST /v1/try/start reads when it tells the visitor "Claude reads live", and the pool and address
// try_companies holds for the company (an admin-made company is "smoke"). Jury check H4 (12 Nov): the object handed
// claudeAccess no switches, so every reservation said switch_off and the parser read every invoice while the band said
// Claude was live. A switch table that cannot be read keeps Claude off (fail closed), as a missing row does.
import { readSwitches } from "../try/switches.js";
import { tryScopes } from "../try/start.js";
import type { Sql } from "../store.js";
import { claudeAccess, readerModels } from "./claudeAccess.js";
import { isPilot, PILOT_ALLOWANCE, PILOT_CLAUDE_CAPS, pilotSwitches, withPilotAllowance, type ReadAllowance } from "../pilotReads.js";
import { isPilotFive, PILOT_FIVE_READS, PILOT_FIVE_READS_USED } from "../try/pilotFiveCompany.js";

/**
 * The trials' own Claude (21 Dec 2026, money-path review L3; ../try/pilotFive.ts): a pool of its own ("trial"), so trials
 * never use up the pilot programme's day, at most USD 5 a company and USD 5 an address a UTC day (whatever trials that
 * address starts), USD 20 a UTC day across trials, within the deployment's all-time cap. The platform's own values win
 * when set (cap_company_micros_trial, cap_addr_micros_trial, cap_day_micros_trial); its switch claude "off" stops it.
 */
export const TRIAL_CLAUDE_CAPS = { action_micros: 500_000, company_micros: 5_000_000, addr_micros: 5_000_000, day_micros: 20_000_000, max_inflight: 4 } as const;
const positive = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d{1,12}$/.test(v) ? Number(v) : NaN;
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};
export function trialSwitches(platform: Record<string, unknown>): Record<string, unknown> {
  const c = TRIAL_CLAUDE_CAPS;
  return {
    ...platform,
    claude: platform.claude === "off" ? "off" : "on",
    cap_action_micros: positive(platform.cap_action_micros) ?? c.action_micros,
    cap_company_micros: positive(platform.cap_company_micros_trial) ?? c.company_micros,
    cap_addr_micros: positive(platform.cap_addr_micros_trial) ?? c.addr_micros,
    cap_day_micros_trial: positive(platform.cap_day_micros_trial) ?? c.day_micros,
    cap_all_micros: positive(platform.cap_all_micros) ?? PILOT_CLAUDE_CAPS.all_micros,
    max_inflight: positive(platform.max_inflight) ?? c.max_inflight,
  };
}
import { anthropicBaseUrl } from "../../../src/lib/anthropicBase.js";
import type { AiChainEnv } from "../../../src/lib/aiChain.js";

/** The deployment's Claude settings; the AI_BEDROCK_* vars and AWS_BEARER_TOKEN_BEDROCK only matter where the owner set them (src/lib/aiChain.ts). */
export interface TryClaudeEnv extends AiChainEnv { ENGINE_CLAUDE?: string; KIT11_ANTHROPIC_API_KEY?: string; ANTHROPIC_GATEWAY_URL?: string }

/**
 * 12 Dec (the pilot programme, ../pilotReads.ts): a pilot company reads under its own pool ("pilot") and caps, so its
 * Claude is on wherever the deployment has ENGINE_CLAUDE=on and the key, and held to its allowance of 100 reads. A
 * company whose mode cannot be read is not taken for a pilot (the demo's switches apply: fail closed).
 */
export function tryClaudeAccess(env: TryClaudeEnv, sql: Sql, tenantId: string): ReturnType<typeof claudeAccess> {
  // Whether the company is a pilot, as last read: every reservation reads it (below) before a reader is made, so the
  // reader's models follow it. Not read yet, or not readable: the demo's fast pair.
  // 21 Dec 2026: the pilot in 5 minutes (../try/pilotFiveCompany.ts) reads as a pilot does, in the pilot's pool and
  // caps, held to its own allowance of PILOT_FIVE_READS.
  let known = false;
  const five = async () => isPilotFive(sql, tenantId).catch(() => false);
  const pilot = async () => (known = (await isPilot(sql, tenantId).catch(() => false)) || (await five()));
  // A trial: its own pool and caps (TRIAL_CLAUDE_CAPS), never the pilot programme's.
  // A row that cannot be read throws here, and the reservation is refused (fail closed): the parser reads.
  const allowance = async (): Promise<ReadAllowance | null> => (await isPilotFive(sql, tenantId)) ? { limit: PILOT_FIVE_READS, usedWords: PILOT_FIVE_READS_USED } : (await isPilot(sql, tenantId)) ? PILOT_ALLOWANCE : null;
  const access = claudeAccess({
    engineClaude: env.ENGINE_CLAUDE, key: env.KIT11_ANTHROPIC_API_KEY, baseUrl: anthropicBaseUrl(env), chain: env, sql, tenantId,
    models: () => readerModels(known),
    switches: async (s) => {
      let sw: Record<string, unknown>;
      try { sw = await readSwitches(s); } catch { return {}; }
      if (await five()) { known = true; return trialSwitches(sw); }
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
