// npm run purser-key:emulate [-- --interactive] [--screens DIR] [--tft]
//
// Runs the Purser Key emulator (hardware/purser-key/firmware) as the CFO's authenticator through the pilot ceremony
// (ceremony.ts, the same steps npm run purser-key:pilot runs on a real key): enrols its ES256 key as the hardware
// passkey and its ML-DSA-87 key as the post-quantum leg, binds them, shows that the device and Purser refuse one cent
// changed, approves a fictional invoice payment on the device's screen and runs the execution guard. Every screen is
// written as PNG. With --interactive you are the finger: each screen is saved, and Enter presses confirm (measured on
// the emulator's own clock: press too soon and it refuses), "c" then Enter cancels.
// Test money only: the payee, IBAN and amount are fictional, and nothing is paid.

import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { CeremonyStop, runCeremony } from "./ceremony.js";
import { PurserKeyEmulator, type Screen } from "./emulator.js";

const args = process.argv.slice(2);
const interactive = args.includes("--interactive");
const screens = args.includes("--screens") ? args[args.indexOf("--screens") + 1]! : join(tmpdir(), "purser-key-screens");
mkdirSync(screens, { recursive: true });
const RP = "purser.localhost";
const ORIGIN = "https://purser.localhost";
const PIN = "4071";

const key = PurserKeyEmulator.start({ rpId: RP, origins: [ORIGIN], simulatedClock: !interactive, screensDir: screens, geometry: args.includes("--tft") ? "tft" : "epaper", timeoutMs: interactive ? 120_000 : 5000 });
const rl = interactive ? createInterface({ input: process.stdin, output: process.stdout }) : null;
key.onScreen = (s: Screen) => {
  console.log(`  [screen] ${s.kind} / ${s.footer}${s.reason ? `: ${s.reason}` : ""}   (${join(screens, "latest.png")})`);
  if (rl && (s.footer === "press-to-sign" || s.footer === "press-to-confirm")) {
    rl.question("  Read the screen. Enter = press confirm, c = cancel: ", (a) => (a.trim() === "c" ? key.cancel() : key.press()));
  }
};
if (!interactive) key.autoPress = 2400;

try {
  console.log(`Purser Key emulator (software, test money only); screens in ${screens}`);
  await key.setPin(PIN);
  const rec = await runCeremony(key, { rpId: RP, origin: ORIGIN, pin: async () => PIN, touch: (what) => console.log(`- ${what}`) });
  for (const s of rec.steps) console.log(`  ${s.ok ? "ok  " : "FAIL"} ${s.step}: ${s.detail}`);
} catch (e) {
  console.error(e instanceof CeremonyStop ? `Stopped: ${e.message}` : `Refused or failed: ${(e as Error).message}`);
  process.exitCode = 1;
} finally {
  rl?.close();
  key.close();
}
