// This machine's reads for src/ops/startGate.ts: files, programs (no shell, 10 s at most, stderr dropped), real paths.
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import type { GateDeps } from "./startGate.js";

export const nodeGateDeps = (): GateDeps => ({
  platform: process.platform,
  cwd: process.cwd(),
  readFile: (p) => { try { return readFileSync(p, "utf8"); } catch { return null; } },
  exec: (file, args, input) => { try { return execFileSync(file, args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "ignore"], timeout: 10_000 }); } catch { return null; } },
  realpath: (p) => { try { return realpathSync(p); } catch { return null; } },
});
