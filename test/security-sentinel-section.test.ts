// The security page shows Purser Sentinel's layers as the committed record has them: every layer, its score and status,
// the overall (the weakest layer), and a layer that measured nothing as "not measured", never as a score.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SENTINEL_SUMMARY, sentinelCss, sentinelHtml } from "../src/redesign/securitySentinel.js";
import { securityPage } from "../src/redesign/security.js";

const rec = JSON.parse(readFileSync(SENTINEL_SUMMARY, "utf8")) as { as_of: string; overall: { score: number; weakest: string }; layers: { id: string; name: string; score: number | null; status: string }[] };

describe("Purser Sentinel on /security", () => {
  const html = sentinelHtml(rec);
  it("lists every layer of the record, in its order, with its score and status", () => {
    const rows = [...html.matchAll(/<li class="sn-l" data-layer="([^"]+)" data-status="([^"]+)"/g)].map((m) => [m[1], m[2]]);
    expect(rows).toEqual(rec.layers.map((l) => [l.id, l.status]));
    for (const l of rec.layers) if (l.score !== null) {
      expect(html).toContain(`data-layer="${l.id}" data-status="${l.status}" data-s="${l.score}"`);
      expect(sentinelCss(rec)).toContain(`.sn-l[data-s="${l.score}"]{--s:${l.score}}`);
    }
    expect(html).not.toMatch(/\sstyle="/);
    expect(rec.layers.length).toBeGreaterThanOrEqual(15);
  });
  it("names the overall as the weakest layer's score, and the day", () => {
    expect(html).toContain(`<b class="sn-o">${rec.overall.score}</b>`);
    expect(html).toContain(rec.layers.find((l) => l.id === rec.overall.weakest)!.name);
    expect(html).toContain(rec.as_of);
  });
  it("refuse: a layer that measured nothing is shown as not measured, never as a score", () => {
    const h = sentinelHtml({ ...rec, layers: [{ id: "runtime", name: "Runtime", score: null, status: "unmeasured" }] });
    expect(h).toContain("not measured");
    expect(h).not.toMatch(/data-layer="runtime"[^>]*data-s=/);
  });
  it("escapes what it reads", () => {
    const h = sentinelHtml({ ...rec, layers: [{ id: "x", name: "<img src=x onerror=alert(1)>", score: 50, status: "watch" }] });
    expect(h).not.toContain("<img src=x");
  });
  it("is on the page, after the trust layers", () => {
    const p = securityPage();
    expect(p.indexOf('id="sentinel-layers"')).toBeGreaterThan(p.indexOf('id="trust-layers"'));
  });
});
