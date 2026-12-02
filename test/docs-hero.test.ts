// The developer pages' architecture pictures (2 December 2026, owner): scripts/docs-hero-svg.ts draws them; each file is
// what the script draws, each page shows its picture under the line the script names, the counts are the code's, and the
// SVGs follow the README's rules for animated pictures: no script, nothing outside, reduced motion stops them, small.
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { describe, expect, it } from "vitest";
import { HERO_ALT, HERO_FACTS, HERO_PAGES, SHOWN, heroPicture, heroSvgs } from "../scripts/docs-hero-svg.js";
import { execFileSync } from "node:child_process";
import { PROMPTS, READ_TOOLS, toolsFor } from "../cloud/src/claude/mcp.js";
import type { Caller } from "../cloud/src/auth.js";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("the developer pages' architecture pictures", () => {
  it("are what the script draws", () => {
    for (const [f, svg] of Object.entries(heroSvgs())) expect({ f, same: read(f) === svg }).toEqual({ f, same: true });
  });

  it("each page shows its picture right under the line the script names, and the paths resolve", () => {
    for (const h of HERO_PAGES) {
      const lines = read(h.page).split("\n");
      const dir = posix.dirname(h.page);
      const pic = heroPicture(h.kind, dir, HERO_ALT[h.kind]);
      expect(lines[lines.indexOf(h.after) + 2]).toBe(pic);
      for (const src of [...pic.matchAll(/(?:src|srcset)="([^"]+)"/g)].map((m) => m[1]!)) expect({ src, there: existsSync(new URL(`../${posix.join(dir, src)}`, import.meta.url)) }).toEqual({ src, there: true });
    }
  });

  it("state the MCP server's own counts", () => {
    const all = toolsFor({ purpose: "claude-propose" } as unknown as Caller);
    expect(HERO_FACTS).toEqual({ tools: all.length, readTools: READ_TOOLS.length, proposeTools: all.length - READ_TOOLS.length, prompts: PROMPTS.length });
  });

  it("name only what the code has: policy keys, tools, prompts and events", () => {
    const tools = toolsFor({ purpose: "claude-propose" } as unknown as Caller).map((t) => t.name);
    for (const t of SHOWN.tools) expect(tools).toContain(t);
    for (const p of SHOWN.prompts) expect(PROMPTS.map((x) => x.name)).toContain(p);
    const grep = (needle: string, dirs: string[]) => execFileSync("git", ["grep", "-l", "-F", `"${needle}"`, "--", ...dirs], { encoding: "utf8" }).trim().length > 0;
    for (const k of SHOWN.policy) expect({ k, inPolicy: grep(k, ["src/policy"]) }).toEqual({ k, inPolicy: true });
    for (const e of SHOWN.events) expect({ e, inCloud: grep(e, ["cloud/src"]) }).toEqual({ e, inCloud: true });
  });

  it("have no script, nothing outside, an animation reduced motion stops, valid attributes, and stay small", () => {
    for (const [f, svg] of Object.entries(heroSvgs())) {
      expect({ f, script: /<script|on[a-z]+=|<foreignObject|javascript:/i.test(svg) }).toEqual({ f, script: false });
      expect({ f, external: /(?:xlink:)?href="(?!#)|src="|url\((?!#)|@import|="https?:\/\/(?!www\.w3\.org\/2000\/svg")/.test(svg) }).toEqual({ f, external: false });
      expect(svg).toMatch(/@keyframes/);
      expect(svg).toMatch(/@media \(prefers-reduced-motion: reduce\)/);
      expect({ f, twice: /<[^>]*\s(fill|stroke)="[^"]*"[^>]*\s\1="/.test(svg) }).toEqual({ f, twice: false });
      expect(Buffer.byteLength(svg)).toBeLessThan(16 * 1024);
    }
  });
});
