// The card art (27 Nov, Max chose Obsidian; 24 Dec in the site's own night): the shared shapes are generated once, with fixed seeds, by
// cloud/src/cardArtBuild.ts into cloud/src/agentCardArt.gen.ts (npm run cloud:card-art). Breaks if the generated file
// drifts from its builder, if the art grows past its share of the Worker's size, if anything in it could run or fetch,
// or if a card's words stop being escaped or show more than the last four.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { FAMILY } from "../src/ui/family.js";
import { cardArtDefs, cardArtGenSource } from "../cloud/src/cardArtBuild.js";
import { CARD_ART_CSS, CARD_ART_DEFS, CARD_LIVE_CSS, cardBackHtml, cardSvg, noCardHtml, RELIEF, reliefOf, turnCardHtml } from "../cloud/src/agentCardArt.js";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

describe("the card art", () => {
  it("is generated from its builder: run npm run cloud:card-art after changing cloud/src/cardArtBuild.ts", () => {
    expect(readFileSync(new URL("../cloud/src/agentCardArt.gen.ts", import.meta.url), "utf8")).toBe(cardArtGenSource());
    expect(CARD_ART_DEFS).toBe(cardArtDefs());
    // Fixed seeds: the same output every time.
    expect(cardArtDefs()).toBe(cardArtDefs());
    expect(readFileSync(new URL("../cloud/src/cardArtBuild.ts", import.meta.url), "utf8")).not.toMatch(/Math\.random|Date\.now|new Date/);
  });

  it("stays small: all the cards' shared shapes in at most 12 KB gzipped (the Worker's budget is tight)", () => {
    expect(gzipSync(CARD_ART_DEFS).length).toBeLessThanOrEqual(12 * 1024);
  });

  it("holds every shape a card uses, and nothing that could run, fetch or take a style attribute", () => {
    for (const id of ["ground", "rel-leaves", "rel-sea", "rel-night", "rel-lines", "band", "fade", "medal", "quill", "chip", "word", "frame", "sheen", "frost", "back", "mo", "ch", "pw", "vs"]) expect(CARD_ART_DEFS, id).toContain(`id="pc-${id}"`);
    expect(CARD_ART_DEFS.replace('xmlns="http://www.w3.org/2000/svg"', "")).not.toMatch(/<script|<foreignObject|\son[a-z]+=|style=|https?:|javascript:/i);
    expect(CARD_ART_CSS).toContain(".pc-defs {");
  });

  it("gives Sourcing leaves, Treasury the sea and Support the night sky; any other agent a guilloche rosette", () => {
    expect(RELIEF).toEqual({ sourcing: "leaves", treasury: "sea", support: "night" });
    expect(reliefOf("checker")).toBe("lines");
    expect(cardSvg({ agent: "treasury", name: "Treasury agent", last4: "4006", logo: null, initials: null }, esc)).toContain('<use href="#pc-rel-sea" opacity=".2"/>');
  });

  it("is of the family: the night, the silver and the teal of src/ui/family.ts, and no champagne left", () => {
    expect(CARD_ART_DEFS).toContain(FAMILY.dark.sheet);
    expect(CARD_ART_DEFS).toContain(FAMILY.dark.teal);
    expect(CARD_ART_DEFS + CARD_ART_CSS + CARD_LIVE_CSS).not.toMatch(/#e6dcc6|#fbf6ea|#c9bda4|#070708|236,222,190/);
  });

  it("draws a card's words as escaped text, the last four only, frost on a frozen one, and no card where there is none", () => {
    const paid = cardSvg({ agent: "sourcing", name: "Sourcing <b>agent</b>", last4: "4002", logo: null, initials: null }, esc);
    expect(paid).toContain("SOURCING &lt;B&gt;AGENT&lt;/B&gt;");
    expect(paid).toContain(">•••• 4002</text>");
    expect(paid).toMatch(/<use class="ac-pf" href="#pc-quill"\/>/);
    expect(paid).toContain('<use href="#pc-chip"');
    expect(paid).toContain(">VISA</text>");
    expect(paid).not.toContain("#pc-frost");
    expect(cardSvg({ agent: "treasury", name: "T", last4: "4417", logo: null, initials: "N&W", frozen: true }, esc)).toMatch(/<use class="ac-frost" href="#pc-frost"\/>.*>•••• 4417</);
    expect(cardSvg({ agent: "", name: "T", last4: "1111", logo: null, initials: "N&W", net: "Test card" }, esc)).toMatch(/>N&amp;W<.*>TEST CARD<\/text>/);
    expect(noCardHtml("No <card>", esc)).toMatch(/^<div class="nocard">.*No &lt;card&gt;/);
    expect(noCardHtml("No card", esc)).not.toMatch(/pc-|VISA|••••/);
  });
  it("turns over without a script, its back's words said to a screen reader and escaped", () => {
    const facts = [["Per purchase", "€60.00"], ["May pay for", "<b>software"]] as const;
    const html = turnCardHtml({ id: "x", front: "<i></i>", back: cardBackHtml("Support", facts, "Sandbox card", esc), label: "Turn", facts }, esc);
    expect(html).toContain('id="x-d">Per purchase: €60.00. May pay for: &lt;b&gt;software.</span>');
    expect(html).not.toMatch(/style=|<b>software|<script/i);
    expect(CARD_LIVE_CSS).toMatch(/prefers-reduced-motion: reduce\) \{ \.pcard-in,[^}]*transition: none/);
  });
});
