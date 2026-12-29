// The lines that join the Copilot agent to the Node host (cloud/node-host/main.ts and settings.ts), as the join of all Azure parts has
// to put them in. Until then test/copilot-host.test.ts builds the host with them, so they are tried and not only written down.
// Where the host has them already, nothing is changed here.
import { readFileSync } from "node:fs";
import type { Plugin } from "esbuild";

/** Each: in this file, right after (or, `before`, right in front of) this text, which stands there once. */
export const WIRING: Record<"settings.ts" | "main.ts", readonly { at: string; add: string; before?: true }[]> = {
  "settings.ts": [
    { at: `import type { Bindings } from "../src/worker.js";\n`, add: `import { COPILOT_NAME, CopilotSettingsRefused, readCopilotSettings } from "./azure/copilotSettings.js";\n` },
    { at: `"PURSER_TRUSTED_PROXIES", "PURSER_HOST_IN_EU"`, add: `, COPILOT_NAME` },
    { at: `  inEu: boolean;\n`, add: `  /** Purser's agent in Microsoft 365 Copilot may connect here (./azure/copilot.ts). */\n  copilot: boolean;\n` },
    { before: true, at: `  if (problems.length) throw new SettingsRefusedHere(problems);\n`,
      add: `  let copilot = false;\n  try { copilot = readCopilotSettings(env); } catch (e) { if (!(e instanceof CopilotSettingsRefused)) throw e; problems.push(...e.problems); }\n` },
    { at: `origin: at("ORIGIN"), trusted, inEu,`, add: ` copilot,` },
  ],
  "main.ts": [
    { at: `  const { default: worker } = await import("../src/worker.js");\n`, add: `  if (s.copilot) (await import("./azure/copilot.js")).startCopilot();\n` },
  ],
};

export const joined = (source: string): boolean => /\.\/azure\/copilot(?:Settings)?\.js/.test(source);

export function wired(name: keyof typeof WIRING, source: string): string {
  if (joined(source)) return source;
  return WIRING[name].reduce((text, { at, add, before }) => {
    if (text.split(at).length !== 2) throw new Error(`${name} has changed: this does not stand in it once: ${at}`);
    return text.replace(at, () => (before ? add + at : at + add));
  }, source);
}

export const wiringPlugin: Plugin = {
  name: "copilot-wiring",
  setup(b) { b.onLoad({ filter: /\/cloud\/node-host\/(?:settings|main)\.ts$/ }, ({ path }) => ({ loader: "ts", contents: wired(path.endsWith("main.ts") ? "main.ts" : "settings.ts", readFileSync(path, "utf8")) })); },
};
