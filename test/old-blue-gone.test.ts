// The old blue (22 Dec 2026, the owner): the pages, the console and the pictures take the design's tokens (paper #eef3f4,
// ink #0b1c2c, teal, night #07121d; red only for refused). The old accent family, in hex or rgb(), never comes back in
// cloud/src, src/redesign, src/ui or src/visuals. Kept on purpose: the seal's inks (cobalt, violet) and the home's art
// drawn with them, and partners' brand colours (Google, Visa). The two files another builder is in (consoleShell.ts,
// consolePayment.ts) are listed here until that work is joined; anything new outside them fails.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PALETTE } from "../cloud/src/consoleLook.js";
import { palette } from "../src/visuals/tokens.js";

const ROOTS = ["cloud/src", "src/redesign", "src/ui", "src/visuals"];
/** The old accents, as they were written: blues of the earlier look. */
export const OLD_BLUES = [
  "5996f9", "6ea0ff", "a8c6ff", "89b5fc", "5c9afd", "c9d6ee", "1e3a6e", "2563eb", "4382e8", "2469db", "62a8ff", "7cc4ff", "2e4e81",
  "356fcd", "818cf8", "60a5fa", "93c5fd", "1d4ed8", "a5b4fc", "8fa5ff", "6f88f7", "182a4d", "e8ecfb", "9cc3ff", "c6e2ff", "7aa7ff",
  "70a2f3", "98bfff", "8ab4ff", "2f6fd6", "246bdd", "aacbff", "3987e5", "2a78d6", "6099f4", "1d3f8f", "1e3a8a", "c3e2ff", "8ccbff",
  "5fb1ff", "c6d6f0", "1f5fcf", "2a5fb0", "13265a", "2c5aa8", "498af3", "243857", "c9d1ff", "13243e", "c6d3ec", "1d2d47", "85b4ff",
];
const rgbOf = (h: string) => [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
/** Files another builder is in: what is there is listed, not changed (22 Dec 2026). */
const NOT_OURS: Record<string, string[]> = {
  "cloud/src/consoleShell.ts": ["5c8bd6", "2e4e81", "4382e8", "2563eb"],
  "cloud/src/consolePayment.ts": [],
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => { const p = join(dir, n); return statSync(p).isDirectory() ? files(p) : /\.(ts|html|css)$/.test(n) && !/\.gen\.ts$/.test(n) ? [p] : []; });
}

describe("the old blue stays gone", () => {
  it("no old accent hex or rgb() in cloud/src, src/redesign, src/ui or src/visuals", () => {
    const found: string[] = [];
    for (const f of ROOTS.flatMap(files)) {
      const s = readFileSync(f, "utf8").toLowerCase();
      for (const h of OLD_BLUES) {
        const [r, g, b] = rgbOf(h);
        const hit = new RegExp(`#${h}(?![0-9a-z])|rgba?\\(\\s*${r}\\s*,\\s*${g}\\s*,\\s*${b}\\s*[,)]`).test(s);
        if (hit && !(NOT_OURS[f] ?? []).includes(h)) found.push(`${f}: #${h}`);
      }
    }
    expect(found).toEqual([]);
  });

  it("the console's accent, the charts' first series and the pictures' accent are the design's teal, in both themes", () => {
    expect([PALETTE.light.accent, PALETTE.light.ser1, PALETTE.light.bg, PALETTE.light.text]).toEqual(["#00706a", "#007f78", "#eef3f4", "#0b1c2c"]);
    expect([PALETTE.dark.accent, PALETTE.dark.ser1, PALETTE.dark.bg]).toEqual(["#3fd0bf", "#3fd0bf", "#07121d"]);
    expect([palette("light").accent, palette("dark").accent]).toEqual(["#00706a", "#3fd0bf"]);
  });
});
