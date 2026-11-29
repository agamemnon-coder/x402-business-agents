// The commands the tests start, the same on every platform (28 Nov, the owner's Windows laptop): tsx through this
// Node and the installed package, not `npx` (on Windows that is npx.cmd, which execFile cannot start without a shell),
// and Python as `python3` where that is its name, `python` on Windows (PYTHON overrides both).
import { fileURLToPath } from "node:url";

/** tsx's command-line entry: run it as `execFile(process.execPath, [TSX, ...args])`, as `npx tsx ...args` would. */
export const TSX = fileURLToPath(import.meta.resolve("tsx/cli"));

/** The Python interpreter. */
export const PYTHON = process.env.PYTHON || (process.platform === "win32" ? "python" : "python3");

/**
 * A child's environment of only PATH and `extra`, plus on Windows the few variables a process there cannot start
 * without (Python's sockets need SYSTEMROOT; TEMP and the user profile for its temporary files).
 */
export function bareEnv(extra: Record<string, string> = {}): Record<string, string> {
  const keep = process.platform === "win32" ? ["SYSTEMROOT", "TEMP", "TMP", "USERPROFILE", "PATHEXT", "COMSPEC"] : [];
  const env: Record<string, string> = { PATH: process.env.PATH ?? "" };
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k]!;
  return { ...env, ...extra };
}
