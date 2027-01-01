// The fraud lab's nightly program (./fraudLab.ts): a job of its own beside the server (infra/azure/services/fraudLab-job.bicep),
// started by Azure's clock. It goes in by the front door, with an identity that may write the lab's records and no other thing.
//   node fraud-lab.mjs     one night, and it ends: 0 when the night is on record (also when it was there already), 2 when a setting
//                          is wrong, 1 when nothing could be written down. A night that was cut short is on record, and ends in 0
import { randomBytes } from "node:crypto";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { blobNights, type Fetch } from "./fraudLabRecord.js";
import { runNight, type RunDeps } from "./fraudLabRun.js";
import { readFraudLabJobSettings } from "./fraudLabSettings.js";

export async function fraudLabJob(env: Record<string, string | undefined>, o: { token?: TokenSource; fetch?: Fetch; now?: () => Date; wait?: (ms: number) => Promise<void>; seed?: string; draw?: RunDeps["draw"]; say?: (s: string) => void } = {}): Promise<0 | 1 | 2> {
  const say = o.say ?? ((s: string) => { process.stderr.write(s); });
  try {
    const settings = readFraudLabJobSettings(env), more = o.fetch ? { fetch: o.fetch } : {};
    const token = o.token ?? managedIdentity({ resource: "https://storage.azure.com/", clientId: settings.identity, env });
    const r = await runNight({ settings, store: blobNights({ url: settings.records, token, ...more }), seed: () => o.seed ?? randomBytes(8).toString("hex"), ...(o.draw ? { draw: o.draw } : {}), ...more, ...(o.now ? { now: o.now } : {}), ...(o.wait ? { wait: o.wait } : {}) });
    if (!r.ran) logEvent("warn", "fraud_lab_night_there", { night: r.night });
    else {
      const n = (trick: boolean, outcome: string): number => r.end.sent.filter((x) => (x.trick !== null) === trick && x.outcome === outcome).length;
      logEvent("info", "fraud_lab_night", { night: r.night, result: r.end.result, why: r.end.why, reader: r.end.reader, forged_held: n(true, "held"), forged_passed: n(true, "passed"), honest_passed: n(false, "passed"), honest_held: n(false, "held"), unknown: n(true, "unknown") + n(false, "unknown") });
    }
    return 0;
  } catch (e) {
    if (e instanceof SettingsRefusedHere) { say(`The fraud lab does not start here:\n${e.problems.map((p) => `  - ${p}\n`).join("")}`); return 2; }
    logEvent("error", "fraud_lab_failed", { error: e });
    return 1;
  }
}

// Under the name infra/azure/setup/build.ts gives it, and only then: a test that loads this file starts nothing.
if (process.argv[1]?.endsWith("fraud-lab.mjs")) process.exit(await fraudLabJob(process.env));
