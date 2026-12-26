// The shell's light stylesheet (stylesheet-light.css), made from the night one (stylesheet.css): GNOME Shell loads an
// extension's stylesheet-light.css instead of stylesheet.css when the shell's style is light, so by day the top bar, the
// menus, Quick Settings, the launcher, the Purser bar and the notifications are paper and ink, by night as before. One
// source, one mapping: every night colour of Purser's palette has its paper twin (cloud/src/consoleLook.ts PALETTE).
// The lock screen's rules, and the top bar's on it, are kept as they are: it is the night at every hour (a dimmed room, no light behind it).
//
//   npx tsx appliance/workstation/branding/shellLight.ts     writes stylesheet-light.css beside stylesheet.css
// test/purser-os-ws-paper.test.ts holds the file to lightStylesheet(stylesheet.css).
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Night to paper, hex: ground, surface, sunken, line, words, muted, teal and its tints, red (refused), the track. */
const HEX: Record<string, string> = {
  "#07121d": "#eef3f4", "#0b1826": "#ffffff", "#132536": "#e2eaec", "#24394d": "#c5d1d6", "#eef4f6": "#0b1c2c", "#a5b8c5": "#46596a",
  "#3fd0bf": "#00706a", "#2fb3a4": "#007f78", "#6fe0d2": "#00857c", "#ff7a52": "#c42f08", "#46596a": "#b9c8cd",
};
/** Night to paper, rgb (the alpha stays): the same pairs; black shadows become a soft ink shadow. */
const RGB: Record<string, [number, number, number]> = {
  "7,18,29": [238, 243, 244], "11,24,38": [255, 255, 255], "19,37,54": [226, 234, 236], "36,57,77": [197, 209, 214], "58,83,107": [185, 200, 205],
  "238,244,246": [11, 28, 44], "165,184,197": [70, 89, 106], "63,208,191": [0, 112, 106], "0,0,0": [11, 28, 44],
};
export const LOCK_START = "/* The lock screen inside the session";
export const LOCK_END = "/* ---------------------------------------------------------------------------------------------------------------\n * Purser's own parts of the shell";

function mapColours(css: string): string {
  return css.split("\n").map((line) => (line.startsWith("#panel.unlock-screen") ? line : mapLine(line))).join("\n");
}
function mapLine(css: string): string {
  return css
    .replace(/#[0-9a-f]{6}\b/gi, (c) => HEX[c.toLowerCase()] ?? c)
    .replace(/rgba\((\d+), (\d+), (\d+), ([\d.]+)\)/g, (all, r: string, g: string, b: string, a: string) => {
      const n = RGB[`${r},${g},${b}`];
      if (!n) return all;
      const alpha = `${r},${g},${b}` === "0,0,0" ? String(Math.round(Number(a) * 40) / 100) : a;
      return `rgba(${n[0]}, ${n[1]}, ${n[2]}, ${alpha})`;
    });
}

/** The light stylesheet: the night one with every colour mapped to paper, except the lock screen's block. */
export function lightStylesheet(night: string): string {
  const a = night.indexOf(LOCK_START), b = night.indexOf(LOCK_END);
  if (a < 0 || b < a) throw new Error("the lock screen's block is not where shellLight.ts expects it");
  const head = "/* Purser OS's shell by day: made from stylesheet.css by appliance/workstation/branding/shellLight.ts (do not edit by hand). */\n";
  return head + mapColours(night.slice(0, a)) + night.slice(a, b) + mapColours(night.slice(b));
}

const DIR = join(import.meta.dirname, "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os");
if (process.argv[1] && /shellLight\.ts$/.test(process.argv[1])) {
  writeFileSync(join(DIR, "stylesheet-light.css"), lightStylesheet(readFileSync(join(DIR, "stylesheet.css"), "utf8")));
}
