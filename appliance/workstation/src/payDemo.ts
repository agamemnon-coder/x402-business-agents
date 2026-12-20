// The Agent payments demo app's one call (ui/paydemo.js, paydemo.run): the Turnstone proposal's story, run by the same
// code as npm run demo:turnstone (examples/turnstone-agent-payments.ts), on Purser's own passport functions
// (src/agentpass/). Both backends use this module (live.ts and branding/sample.ts), so they cannot drift.
//
// Offline and test money only: no network, no bank, no gate, no file. The company and agent keys are fresh throwaway
// keys each run; the CFO's passkey is the test passkey fake, and the answer says so (simulated_cfo). Nothing here can
// approve or pay anything real: the run's spend counter, approvals and revocations live in memory for that one run.
import { runTurnstoneDemo } from "../../../examples/turnstone-agent-payments.js";
import type { Reply } from "./desk.js";

export const PAYDEMO_CALLS = ["paydemo.run"] as const;
export type PayDemoCall = (typeof PAYDEMO_CALLS)[number];

const RULE = "Offline demo, test money only: nothing is paid and nothing leaves this machine.";
const SIMULATED = "The CFO's Face ID is simulated with Purser's test passkey fake (FakeAuthenticator): no real passkey signs anything here.";

export function payDemoCalls(o: { sample: boolean; run?: typeof runTurnstoneDemo }): { [K in PayDemoCall]: (body: unknown) => Promise<Reply> } {
  const run = o.run ?? runTurnstoneDemo;
  return {
    "paydemo.run": async () => {
      try {
        const r = await run(new Date("2026-12-21T09:00:00.000Z"));
        return { ok: true, data: { sample: o.sample, rule: RULE, simulated_cfo: SIMULATED, sections: r.sections, steps: r.steps } };
      } catch {
        return { ok: false, code: "demo_failed", message: "The demo did not run to the end; nothing was paid." };
      }
    },
  };
}
