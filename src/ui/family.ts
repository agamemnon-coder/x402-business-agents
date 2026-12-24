/**
 * The colours of everything Purser draws (24 Dec 2026, the owner's design "one thread"): the site, the portal, the demo
 * and Purser OS read these and no others. This is the one file with a hex value for them; a surface keeps its own names
 * (src/ui/siteLook.ts, cloud/src/consoleLook.ts PALETTE) and takes the value from here.
 *
 *   ground, sheet, tint   the paper, what lies on it, and what is chosen or pressed
 *   line, edge, next      a hairline, a line that carries meaning (3 to 1), the dots of what has not happened yet
 *   ink, ink2, soft       words; `on` is words on an ink button
 *   teal, tealText        "it is your turn": the quill, the focus ring and bars; as words the darker one (teal on paper
 *                         is 4.36 to 1, under AA)
 *   red, amber            refused, and nothing else; test money, and nothing else
 *   s1, s2, s3            the three inks of a signature, the seal's own (src/ui/seal.ts)
 *
 * The night tint is #132536, not the design's #0e1d2b: on the night sheet that one cannot be told from the sheet (1.05 to
 * 1), so the chosen row of the menu would vanish. It is also what the site and the portal had.
 */
export const FAMILY = {
  light: {
    ground: "#eef3f4", sheet: "#ffffff", tint: "#e2eaec", line: "#c5d1d6", edge: "#6f8390", next: "#8fa3ae",
    ink: "#0b1c2c", ink2: "#1d3448", soft: "#46596a", on: "#eef3f4", teal: "#007f78", tealText: "#00706a",
    red: "#c42f08", amber: "#855200", s1: "#cc1f73", s2: "#7429cf", s3: "#1f3fd6", shade: "rgba(11,28,44,.30)",
  },
  dark: {
    ground: "#07121d", sheet: "#0b1826", tint: "#132536", line: "#24394d", edge: "#7189a0", next: "#587086",
    ink: "#eef4f6", ink2: "#c9d6de", soft: "#a5b8c5", on: "#07121d", teal: "#3fd0bf", tealText: "#3fd0bf",
    red: "#ff7a52", amber: "#f0b037", s1: "#ff6fb0", s2: "#b184ff", s3: "#7d95ff", shade: "rgba(0,0,0,.75)",
  },
} as const;

/** What older rules still ask for beside the family. Nothing new takes a colour from here; a name goes when its last rule does. */
export const OLDER = {
  site: {
    light: { white: "#ffffff", cyan: "#0e8fb3", bad2: "#e8590c", bad3: "#b0184a", night: "#0a1826", nightSoft: "#a9bccb", track: "#cbd6da" },
    dark: { cyan: "#4cc4ee", cobalt: "#8ea2ff", bad2: "#ff9152", bad3: "#ff5c86", night: "#0e1d2b", track: "#2b4157" },
  },
  portal: {
    light: { onAccent: "#ffffff", track: "#b9c8cd", wash: "#dcecea" },
    dark: { onAccent: "#07121d", track: "#3a536b", wash: "#10302f" },
  },
} as const;

/** The CSS names. The seal's inks are --ink-a to --ink-c: the site already spaces its pages with --s1 to --s6. */
const NAMES: Record<keyof (typeof FAMILY)["light"], string> = {
  ground: "ground", sheet: "sheet", tint: "tint", line: "line", edge: "edge", next: "next", ink: "ink", ink2: "ink-2", soft: "soft", on: "on",
  teal: "teal", tealText: "teal-t", red: "red", amber: "amber", s1: "ink-a", s2: "ink-b", s3: "ink-c", shade: "shade",
};
/** The family's tokens for two selectors, by day and by night. */
export function familyTokens(light: string, dark: string): string {
  const block = (theme: "light" | "dark") => `color-scheme: ${theme}; ${(Object.keys(NAMES) as (keyof typeof NAMES)[]).map((k) => `--${NAMES[k]}: ${FAMILY[theme][k]};`).join(" ")}`;
  return `${light} { ${block("light")} }\n${dark} { ${block("dark")} }\n`;
}
