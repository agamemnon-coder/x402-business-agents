// The network ground behind a page's header (20 Dec 2026, src/redesign/netGround.ts): the site's network over a dotted
// Earth (src/ui/netGlobe.ts, placement "page"), as on Home's hero, on /trust, /press and /for-agents. It must keep the
// site's motion rules (one still frame under reduced motion, paused off screen and in a hidden tab, requestAnimationFrame
// and no point allocated per frame), never take a click or shift the layout, and run under the page's CSP hash.
import { createHash } from "node:crypto";
import { Script } from "node:vm";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { NET_GROUND_CLASS, NET_GROUND_CSS, NET_GROUND_JS, netGroundHtml } from "../src/redesign/netGround.js";
import { netScript } from "../src/ui/netGlobe.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";

const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`https://relay.example.test${path}`), pages)!;
const GROUND_PAGES = ["/trust", "/press", "/for-agents"] as const;

describe("the network ground", () => {
  it("is netGlobe on its own canvas, placement page, at Home's brightness", () => {
    expect(NET_GROUND_JS).toBe(netScript({ selector: `canvas.${NET_GROUND_CLASS}`, placement: "page", intensity: 1 }));
    expect(() => new Script(NET_GROUND_JS)).not.toThrow();
  });

  it("keeps the site's motion rules: still under reduced motion, paused off screen and hidden, one frame per animation frame", () => {
    expect(NET_GROUND_JS).toContain('matchMedia("(prefers-reduced-motion: reduce)")');
    // Under reduced motion the script draws one frame and returns before it asks for another.
    expect(NET_GROUND_JS).toContain("if (still) { frame(9000); return; }");
    expect(NET_GROUND_JS).toContain("requestAnimationFrame(loop)");
    expect(NET_GROUND_JS).toContain("IntersectionObserver");
    expect(NET_GROUND_JS).toContain("visibilitychange");
    expect(NET_GROUND_JS).not.toMatch(/setInterval|fetch\(|XMLHttpRequest|WebSocket|localStorage|document\.cookie/);
  });

  it("allocates no projected point per frame: each is written into an array made once", () => {
    expect(NET_GROUND_JS).not.toContain("return [G.cx");
    expect(NET_GROUND_JS).not.toMatch(/var NP = nodes\.map\(function \(n\) \{ return proj/);
    expect(NET_GROUND_JS).toContain("proj(nodes[ni].lo, nodes[ni].la, rot * .8, 1.14, NP[ni])");
  });

  it("never takes a click, never sets the header's size, and is hidden from readers and from print", () => {
    expect(netGroundHtml("<header></header>", "A & B")).toBe(`<section class="ng-head" aria-label="A &amp; B"><canvas class="${NET_GROUND_CLASS}" aria-hidden="true"></canvas><div class="wrap"><header></header></div></section>`);
    expect(NET_GROUND_CSS).toContain(`canvas.${NET_GROUND_CLASS} { position: absolute; inset: 0; z-index: -1; display: block; width: 100%; height: 100%; pointer-events: none;`);
    expect(NET_GROUND_CSS).toContain(`@media print { canvas.${NET_GROUND_CLASS} { display: none; } }`);
    expect(NET_GROUND_CSS).not.toMatch(/animation|transition/);
  });

  for (const path of GROUND_PAGES) {
    it(`${path}: one canvas in its header, before the h1, and the page's one script under its CSP hash`, async () => {
      const res = get(path);
      expect(res.status).toBe(200);
      const html = await res.text();
      const main = /<main[\s\S]*<\/main>/.exec(html)?.[0] ?? "";
      expect(main.match(/<canvas\b[^>]*>/g)).toEqual([`<canvas class="${NET_GROUND_CLASS}" aria-hidden="true">`]);
      expect(main.indexOf('<section class="ng-head"')).toBeLessThan(main.indexOf("<h1"));
      expect(main.indexOf(`<canvas class="${NET_GROUND_CLASS}"`)).toBeLessThan(main.indexOf("<h1"));
      const scripts = scriptBlocks(html);
      expect(scripts).toHaveLength(1);
      expect(scripts[0]).toContain(NET_GROUND_JS);
      // The body by position (scriptBody), not by an HTML-filtering regular expression (CodeQL js/bad-tag-filter).
      const inner = scriptBody(scripts[0]!);
      const hash = createHash("sha256").update(inner).digest("base64");
      expect(res.headers.get("content-security-policy")).toContain(`script-src 'sha256-${hash}'`);
      expect(html).toContain(NET_GROUND_CSS);
      expect(html).not.toMatch(/\sstyle="/);
    });
  }
});
