import { describe, expect, it } from "vitest";
import { mainRunAgentLine, mainRunFallbacks, mdCell, pageText, wallFigures } from "../src/cli/verifyAllFormat.js";
import { NEVER_ON_PROOF } from "../src/redesign/proofQuestions.js";

describe("verify-all's text helpers", () => {
  it("decode an entity once: &amp; last, so &amp;quot; stays &quot;", () => {
    expect(pageText("a &amp;quot; b")).toBe("a &quot; b");
    expect(pageText("<p>x &quot;y&quot; &#39;z&#39; &amp; w</p>")).toBe(" x \"y\" 'z' & w ");
  });
  it("escape a table cell's backslash before its pipe", () => {
    expect(mdCell("a \\| b")).toBe("a \\\\\\| b");
    expect(mdCell("a | b\nc")).toBe("a \\| b c");
  });
});

// Outside audit, 22 November: verify-all read the wall's figures with a regex that wanted <b class="ew-f"> right after the
// tile's link; /proof's tiles have put a visual (<span class="ew-v …">) in between since 19bddc1d8, so all 58 read as
// missing. wallFigures reads each tile's figure inside its own <li>, run here on the pages as they are built now.
describe("verify-all reads every evidence-wall tile on the pages as built", () => {
  it("/proof: every tile on /proof, with the figure docs/evidence/evidence-wall.json holds", async () => {
    const { proofPage } = await import("../src/redesign/proof.js");
    const { committedWall, onProof } = await import("../src/redesign/evidenceWall.js");
    const html = proofPage();
    expect(html).toContain('<span class="ew-v'); // the shape that broke the old regex is there
    const seen = wallFigures(html);
    const tiles = onProof(committedWall()!).groups.flatMap((g) => g.tiles).filter((t) => !NEVER_ON_PROOF.has(t.key));
    expect(tiles.length).toBeGreaterThan(40);
    for (const t of tiles) expect({ key: t.key, fig: seen.get(t.key) }).toEqual({ key: t.key, fig: t.fig });
  });

  it("a partner page's strip, and a tile with no figure, and &amp;", async () => {
    const { airwallexPage } = await import("../src/redesign/partners.js");
    const { PARTNER_STRIPS, committedWall } = await import("../src/redesign/evidenceWall.js");
    const seen = wallFigures(airwallexPage());
    const wall = committedWall()!.groups.flatMap((g) => g.tiles);
    for (const key of PARTNER_STRIPS.airwallex.keys) {
      const t = wall.find((x) => x.key === key);
      if (t) expect({ key, fig: seen.get(key) }).toEqual({ key, fig: t.fig });
    }
    expect(wallFigures('<li data-wall="a"><a href="x"><span class="ew-v"><svg></svg></span><b class="ew-f">1 &amp; 2</b></a></li><li data-wall="b">no figure</li><li data-wall="c"><a><b class="ew-f">3</b></a></li>'))
      .toEqual(new Map([["a", "1 & 2"], ["c", "3"]]));
    // 22 Nov: the newest held-out eval's figure carries spans for its two colours; its text is still the wall's figure.
    expect(wallFigures('<li data-wall="eval-v17"><a><b class="ew-f"><span class="ew-was">14</span> → <span class="ew-now">0</span></b></a></li>')).toEqual(new Map([["eval-v17", "14 → 0"]]));
  });
});

// 2 Dec (live proof run): verify-all read the main run's fallbacks and each agent's line with the wording /proof had before
// "in the main run" moved into the sentence ("Sourcing agent on Haiku: all 11 decisions by Claude in the main run, 0
// fallbacks, 26 calls, USD 0.0088"), so it reported 4 FAILs for figures the page shows. Read from the page as built now.
describe("verify-all reads the main run's Claude figures on /proof as built", () => {
  it("the fallbacks and each agent's decisions, fallbacks, calls and cost, as docs/demo/main-run.json gives them", async () => {
    const { readFileSync } = await import("node:fs");
    const { proofPage } = await import("../src/redesign/proof.js");
    const proof = pageText(proofPage());
    const run = JSON.parse(readFileSync("docs/demo/main-run.json", "utf8")) as { snapshot: { agent_stats: { agent: string; by_claude: number; fallback: number; claude_calls: number; cost_usd_micros: number }[] } };
    const st = run.snapshot.agent_stats;
    expect(st.length).toBe(3);
    expect(mainRunFallbacks(proof)).toBe(String(st.reduce((n, a) => n + a.fallback, 0)));
    for (const a of st) {
      expect(mainRunAgentLine(proof, a.agent)).toEqual({ by_claude: String(a.by_claude), fallbacks: String(a.fallback), calls: String(a.claude_calls), usd: (a.cost_usd_micros / 1e6).toFixed(4) });
    }
    expect(mainRunAgentLine("Support agent on Sonnet: 3 of 4 decisions by Claude in the main run, 1 fallback, 7 calls, USD 0.0500", "support"))
      .toEqual({ by_claude: "3", fallbacks: "1", calls: "7", usd: "0.0500" });
    expect(mainRunAgentLine("nothing here", "support")).toBeUndefined();
    expect(mainRunFallbacks("nothing here")).toBeUndefined();
  });
});
