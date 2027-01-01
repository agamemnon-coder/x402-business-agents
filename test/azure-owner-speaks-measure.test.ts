// 1 January 2027: on the real vault a command ended without a word, because the stand-in was kinder than Azure. Here each call in turn fails like that
// (./support/azureOwner.ts speaksAtEveryEnd). No network.
import { describe, it } from "vitest";
import { RUNS, speaksAtEveryEnd } from "./support/azureOwner.js";

describe("whichever call of Azure's fails without a word, no command ends without one, and what was opened is shut", { timeout: 400_000 }, () => {
  it("measure scans", () => { speaksAtEveryEnd(RUNS, ["measure", "scans"], "\nyes\n"); });
});
