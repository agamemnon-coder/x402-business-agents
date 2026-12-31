// Ask Purser with a model of Azure's (31 Dec 2026; infra/azure/services/ask.md): the way to it is src/azure/ask.ts, and who answers is
// given to the Worker before this (./parts.ts, src/azure/elsewhere.ts). Here are the switches and the money that Ask looks at
// (../../src/ask/limits.ts): on the live product a person sets them by hand; there no model answers until they do.
import type { AzureAskSettings } from "../../../src/azure/ask.js";
import { logEvent } from "../../src/log.js";
import { PILOT_CLAUDE_CAPS } from "../../src/pilotReads.js";
import type { Sql } from "../../src/store.js";

/** For one address a day, in micro-dollars: the most the switch takes (../../src/try/switches.ts), which is two questions at their dearest and some twenty as they mostly are. */
const EACH_ADDRESS = 200_000;

/** `settings`: null while the model may not be asked. Then nothing is switched on here, and code answers. */
export async function startAsk(o: { sql: Sql; settings: AzureAskSettings | null; now?: () => Date }): Promise<{ stop(): Promise<void> }> {
  if (o.settings) {
    const at = (o.now?.() ?? new Date()).toISOString();
    // The day's most is what the setting says, each start again. The others only where nobody ever set one: an operator who switched Ask off keeps it off.
    await o.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('cap_day_micros_ask', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at", [String(Math.round(o.settings.day_usd * 1e6)), at]);
    for (const [k, v] of [["claude", "on"], ["ask", "on"], ["cap_ask_addr_micros", EACH_ADDRESS], ["cap_all_micros", PILOT_CLAUDE_CAPS.all_micros], ["max_inflight", PILOT_CLAUDE_CAPS.max_inflight]] as const)
      await o.sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING", [k, String(v), at]);
    logEvent("info", "azure_ask_on", {});
  }
  return { stop: async () => undefined };
}
