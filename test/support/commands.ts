// The commands the tests start, the same on every platform (28 Nov, the owner's Windows laptop): tsx through this
// Node and the installed package, not `npx` (on Windows that is npx.cmd, which execFile cannot start without a shell),
// and Python as `python3` where that is its name, `python` on Windows (PYTHON overrides both).
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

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

const execFileP = promisify(execFile);

/**
 * Runs a command and returns its output with "\n" line ends: Python on Windows writes "\r\n" to a pipe (text mode),
 * which a test reading lines would otherwise see as part of each line.
 */
export async function runText(cmd: string, args: string[], o: { env?: Record<string, string>; timeout?: number } = {}): Promise<{ stdout: string; stderr: string }> {
  const r = await execFileP(cmd, args, { ...o, encoding: "utf8" });
  return { stdout: r.stdout.replace(/\r\n/g, "\n"), stderr: r.stderr.replace(/\r\n/g, "\n") };
}
