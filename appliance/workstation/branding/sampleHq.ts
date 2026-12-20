// Agent HQ's sample (ui/hq.js on the sample backend): a little more of the army's day than the board's sample ledger
// (src/agentOps.ts sampleLedger), so every room of the office has someone in it. Every row is made by the real runner,
// every stop by the real kill switch (agentControl.ts pause), every connector state by agentConnectors.ts markOn; all
// labelled sample. Nothing here is a committed record.
import { OPEN, pause, type ControlState } from "../src/agentControl.js";
import { ALL_OFF, type ConnectorState, markOn } from "../src/agentConnectors.js";
import { findAgent } from "../src/agentRegistry.js";
import { createRunner, type RunLedger } from "../src/agentRuns.js";

/** Two more runs on the sample ledger: the Coder at work on a bill, the Outreach drafter writing drafts for review. */
export function sampleHqRuns(ledger: RunLedger, now: Date): RunLedger {
  let t = now.getTime() - 25 * 60_000, n = 0xa0;
  const runner = createRunner({ ledger, control: () => OPEN, now: () => t, id: () => (n++).toString(16).padStart(16, "0") });
  const coder = runner.start("coder", { kind: "agent", ref: "checker/P-1042" }, "system");
  if (coder.ok) { coder.run.tool("policy.read", {}); coder.run.usage(9_800, 1_100, 6); }
  t += 6 * 60_000;
  const out = runner.start("outreach-drafter", { kind: "person", ref: "operator" }, "operator");
  if (out.ok) out.run.usage(4_200, 700, 3);
  return ledger;
}

/** The kill switch as the sample has it: one agent paused by the operator, so the break room is not empty. */
export function sampleHqControl(now: Date): ControlState {
  const socials = findAgent("socials-draft");
  return socials ? pause(OPEN, socials.id, "operator", "paused while the owner reviews the post queue (sample)", new Date(now.getTime() - 2 * 3_600_000)) : OPEN;
}

/** The connectors as the sample has them: Claude and Turnstone on (read only), Grok off. */
export function sampleHqConnectors(now: Date): ConnectorState {
  return markOn(markOn(ALL_OFF, "claude", new Date(now.getTime() - 3 * 86_400_000)), "turnstone", new Date(now.getTime() - 86_400_000), "operator", null);
}
