// The runner's enrolment seal key (src/passkey/seal.ts), kept with its other keys outside the code repo and outside the
// ledger: PURSER_ENROLMENT_SEAL_KEY when set, else the file passkey-seal.key in KIT11_KEYS_DIR (mode 600, 32 random
// bytes as hex, made on first use). npm run relay, npm run passkey and npm run verify load it; whoever only writes the
// ledger file does not have it. npm run dossier and npm run dispute-evidence load it too, and never
// make one (existingSealKey).

import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { keyPath } from "../metal/agentCli.js";
import { SEAL_KEY_ENV, useEnrolmentSealKey } from "./seal.js";

export const SEAL_KEY_FILE = "passkey-seal.key";

/** Loads (or makes) the runner's seal key and sets it for this process; answers where it came from. */
export function loadRunnerSealKey(env: NodeJS.ProcessEnv = process.env, path = keyPath(SEAL_KEY_FILE)): string {
  if (env[SEAL_KEY_ENV]) {
    useEnrolmentSealKey(env[SEAL_KEY_ENV]);
    return SEAL_KEY_ENV;
  }
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("hex") + "\n", { mode: 0o600 });
  useEnrolmentSealKey(readFileSync(path, "utf8").trim());
  return path;
}

/** Why such a command makes no paper of a ledger that holds passkeys when that key is not there. */
export const SEAL_KEY_MISSING = `this runner's enrolment seal key is not here (${SEAL_KEY_ENV}, or ${SEAL_KEY_FILE} in KIT11_KEYS_DIR), so a passkey the CFO enrolled cannot be told from one written into the ledger. Run this where npm run relay runs, or with its keys`;

/**
 * Loads the seal key this runner already has, and answers whether there is one; makes no file. For a command that only
 * judges what a ledger says (npm run dossier, npm run dispute-evidence), perhaps on another computer: a key made there would match no seal and
 * would call every passkey the CFO enrolled a planted one. Without a key the process gets a random one it forgets, so
 * sealing is never off and no passkey counts.
 */
export function existingSealKey(env: NodeJS.ProcessEnv = process.env, path = keyPath(SEAL_KEY_FILE)): boolean {
  if (env[SEAL_KEY_ENV] || existsSync(path)) { loadRunnerSealKey(env, path); return true; }
  useEnrolmentSealKey(randomBytes(32).toString("hex"));
  return false;
}
