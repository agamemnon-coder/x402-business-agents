// The enrolment seal fails open where its key is not loaded (src/passkey/seal.ts: no key, sealRefusal answers null), and
// the execution guard re-checks a passkey approval's seal in whichever process carries the payment out
// (src/policy/signedApproval.ts). So every command that runs the executor on what the CFO approved, or takes a passkey's
// decision, loads the runner's seal key first (src/passkey/sealKeyFile.ts), as npm run relay always has (posture review,
// 4 Dec: npm run autopilot and npm run ask did not). A new such command without it fails here, unless it is named below
// with the reason the seal cannot decide anything in it.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** Commands that need not load it, and why. */
const EXEMPT: Record<string, string> = {
  "airiVic1.ts": "a recorded drill on its own ledger with a labelled stand-in decision, never a runner's ledger",
  "awxDepth.ts": "a recorded Airwallex sandbox drill on its own ledger",
  "awxSwitchOn.ts": "a recorded Airwallex sandbox drill on its own ledger",
  "airwallexBills.ts": "a recorded Airwallex sandbox drill on its own ledger",
  "twoLocks.ts": "a recorded drill on its own ledger with a labelled virtual test passkey",
  "lateFailure.ts": "a recorded Airwallex sandbox drill on its own ledger",
};

/** It imports the executor or the passkey decisions, statically or with import(). */
const RUNS_MONEY = /(?:from |import\()"\.\.\/(?:executors\/index|passkey\/process)\.js"/;

describe("the seal key at every command that carries out what the CFO approved", () => {
  const cli = readdirSync("src/cli").filter((f) => f.endsWith(".ts"));
  const runs = cli.filter((f) => RUNS_MONEY.test(readFileSync(`src/cli/${f}`, "utf8")));

  it("loads the runner's seal key, or is exempt with a reason", () => {
    expect(runs).toEqual(expect.arrayContaining(["relay.ts", "autopilot.ts", "ask.ts"]));
    const missing = runs.filter((f) => !EXEMPT[f] && !/\bloadRunnerSealKey\(\)/.test(readFileSync(`src/cli/${f}`, "utf8")));
    expect(missing).toEqual([]);
  });

  it("so does every command that makes a payment's dossier or its dispute evidence pack, which say whether the approval stood (24 Dec); it makes no new key", () => {
    const makes = cli.filter((f) => /from "\.\.\/(?:dossier\/dossier|evidence\/disputePack)\.js"/.test(readFileSync(`src/cli/${f}`, "utf8")));
    expect(makes).toEqual(expect.arrayContaining(["dossier.ts", "disputeEvidence.ts"]));
    expect(makes.filter((f) => !/\bexistingSealKey\(\)/.test(readFileSync(`src/cli/${f}`, "utf8")))).toEqual([]);
  });

  it("names no exemption for a command that no longer runs the executor, or that loads the key anyway", () => {
    for (const f of Object.keys(EXEMPT)) {
      expect({ f, runs: runs.includes(f) }).toEqual({ f, runs: true });
      expect({ f, loads: /\bloadRunnerSealKey\(\)/.test(readFileSync(`src/cli/${f}`, "utf8")) }).toEqual({ f, loads: false });
    }
  });
});
