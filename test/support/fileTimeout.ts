// Vitest setup (vitest.config.ts setupFiles): a slow kind of test file (test/support/slowFiles.ts) gets its longer
// default timeout for its tests and hooks, from the map the config provides. Never shorter than the config's own
// (Windows has 30 s for every test).
import { relative, resolve } from "node:path";
import { expect, inject, vi } from "vitest";

declare module "vitest" {
  export interface ProvidedContext {
    fileTimeouts: Record<string, number>;
  }
}

const ROOT = resolve(import.meta.dirname, "../..");
const file = expect.getState().testPath;
const ms = file ? inject("fileTimeouts")?.[relative(ROOT, file).split("\\").join("/")] : undefined;
if (ms) {
  const base = process.platform === "win32" ? 30_000 : 0;
  vi.setConfig({ testTimeout: Math.max(ms, base), hookTimeout: Math.max(ms, base * 2) });
}
