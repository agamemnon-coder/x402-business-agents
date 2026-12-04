// npm run crypto-drill: a timed rehearsal of the crypto-agility switch (src/config/cryptoAgility.ts; CIRG statement 1,
// https://cirg.org/statements/1/: "designing agile systems so that individual schemes can be replaced quickly"). For each
// scenario it switches one scheme off in a temporary policy (PURSER_CRYPTO_DISABLE, in a fresh process, exactly as a
// deploy would set it; nothing committed changes), runs test/crypto-drill.test.ts, which asks every verifier of every
// scheme (test/support/cryptoProbes.ts), and records how long the cut-over took to prove and what each verifier said:
// the disabled scheme refused everywhere, naming the switch, and everything else still accepted.
//
//   npm run crypto-drill [-- --out docs/evidence/crypto-drill-<date>.json] [--scheme kind:id ...]
//
// Exit 1 when a scenario's test fails (a verifier accepted a disabled scheme, or refused one still on).

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { CRYPTO_DISABLE_ENV, parseDisable } from "../src/config/cryptoAgility.js";

const ROOT = resolve(import.meta.dirname, "..");
export const DRILL_TEST = "test/crypto-drill.test.ts";

/** The default scenarios: what CIRG and the research note name as the first schemes to retire, one at a time. */
export const SCENARIOS: { scheme: string; why: string }[] = [
  { scheme: "passkey-alg:-257", why: "RS256 passkeys (some Windows Hello keys): the weakest classical passkey algorithm Purser accepts" },
  { scheme: "sealed-format:v1", why: "sealed values in the v1 format (the raw Worker secret as the AES key, no key id), written before 30 Nov 2026" },
  { scheme: "record-suite:ed25519", why: "Ed25519-only audit checkpoints and money rows' intents (no post-quantum half), written before 30 Nov and 4 Dec 2026" },
  { scheme: "challenge-version:v0", why: "approvals over the raw terms hash (challenge scheme v0), made before 1 Dec 2026" },
];

interface VitestJson { numPassedTests: number; numFailedTests: number; numTotalTests: number; testResults: { assertionResults: { title: string; status: string; failureMessages?: string[] }[] }[] }

export interface ScenarioResult {
  disable: string;
  why: string;
  elapsedMs: number;
  passed: boolean;
  tests: { total: number; passed: number; failed: number };
  refused: string[];
  stillAccepted: number;
  failures: string[];
}

export function runScenario(scheme: string, why: string): ScenarioResult {
  parseDisable(scheme); // a typo is caught here, before anything runs
  const dir = mkdtempSync(join(tmpdir(), "purser-crypto-drill-"));
  const out = join(dir, "vitest.json");
  const t0 = performance.now();
  const r = spawnSync(process.execPath, [join(ROOT, "node_modules/vitest/vitest.mjs"), "run", DRILL_TEST, "--reporter=json", `--outputFile=${out}`], {
    cwd: ROOT, env: { ...process.env, [CRYPTO_DISABLE_ENV]: scheme }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  const elapsedMs = Math.round(performance.now() - t0);
  let json: VitestJson | null = null;
  try { json = JSON.parse(readFileSync(out, "utf8")) as VitestJson; } catch { /* the run did not get as far as a report */ }
  rmSync(dir, { recursive: true, force: true });
  const results = json?.testResults.flatMap((f) => f.assertionResults) ?? [];
  return {
    disable: scheme, why, elapsedMs,
    passed: r.status === 0 && json !== null && json.numFailedTests === 0,
    tests: { total: json?.numTotalTests ?? 0, passed: json?.numPassedTests ?? 0, failed: json?.numFailedTests ?? 0 },
    refused: results.filter((a) => a.status === "passed" && a.title.startsWith("refuses ")).map((a) => a.title.replace(/^refuses /, "")),
    stillAccepted: results.filter((a) => a.status === "passed" && a.title.startsWith("still accepts ")).length,
    failures: json ? results.filter((a) => a.status !== "passed").map((a) => `${a.title}: ${(a.failureMessages ?? []).join(" ").slice(0, 300)}`) : [`vitest exited ${r.status}: ${(r.stderr || r.stdout).slice(-500)}`],
  };
}

function main(argv: string[]): void {
  const at = argv.indexOf("--out");
  const outFile = at >= 0 ? argv[at + 1] : undefined;
  const picked = argv.flatMap((a, i) => (argv[i - 1] === "--scheme" ? [a] : []));
  const scenarios = picked.length ? picked.map((scheme) => ({ scheme, why: "chosen on the command line" })) : SCENARIOS;
  const started = new Date().toISOString();
  const results: ScenarioResult[] = [];
  for (const s of scenarios) {
    const r = runScenario(s.scheme, s.why);
    results.push(r);
    console.log(`${r.passed ? "ok  " : "FAIL"}  ${s.scheme} switched off: ${r.refused.length} verifier(s) refused it naming the switch, ${r.stillAccepted} other check(s) still accepted; ${r.tests.passed}/${r.tests.total} passed in ${(r.elapsedMs / 1000).toFixed(1)} s`);
    for (const f of r.failures) console.log(`      ${f}`);
  }
  if (outFile) {
    const record = {
      what: "The crypto-agility switch rehearsed: each scheme switched off in a fresh process (PURSER_CRYPTO_DISABLE), every verifier asked (npm run crypto-drill, scripts/crypto-drill.ts, test/crypto-drill.test.ts)",
      at: started, node: process.versions.node, switch: "src/config/cryptoAgility.ts",
      method: `for each scenario, ${DRILL_TEST} run by vitest with ${CRYPTO_DISABLE_ENV}=<scheme>; elapsed is the whole run, process start to report (what proving the cut-over takes, not what the cut-over itself takes: that is one deploy of the changed list)`,
      scenarios: results,
    };
    writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`recorded ${outFile}`);
  }
  process.exit(results.every((r) => r.passed) ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2));
