// The game days by name, and running one into its record (src/cli/gameday.ts; docs/security/gamedays.md).

import { cloudflareTakeover } from "./cloudflareTakeover.js";
import { Drill, recordOf, type GamedayDeps, type GamedayRecord, type Scenario, type ScenarioId } from "./drill.js";
import { lostPasskey } from "./lostPasskey.js";
import { promptInjection } from "./promptInjection.js";
import { quantumBreak } from "./quantumBreak.js";
import { stolenCheckpointKey } from "./stolenCheckpointKey.js";

export const SCENARIO_LIST: Record<ScenarioId, Scenario> = {
  "stolen-checkpoint-key": stolenCheckpointKey,
  "cloudflare-takeover": cloudflareTakeover,
  "prompt-injection": promptInjection,
  "lost-passkey": lostPasskey,
  "quantum-break": quantumBreak,
};

/**
 * Runs one game day. A scenario that throws is not contained: the error goes into the record as a failed observation,
 * so a broken drill never reads as a passed one.
 */
export async function runGameday(id: ScenarioId, o: { deps?: GamedayDeps; now?: () => Date } = {}): Promise<GamedayRecord> {
  const s = SCENARIO_LIST[id];
  const started = (o.now ?? (() => new Date()))();
  const d = new Drill();
  try {
    await s.run(d, o.deps ?? {});
  } catch (e) {
    d.check("drill-ran", "containment", "the scripted drill runs to its end", false, `the drill stopped: ${(e as Error).message}`);
  }
  return recordOf(s, d, started);
}
