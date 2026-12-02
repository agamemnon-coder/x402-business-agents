// The API reference page (/api on Purser Cloud) at phone width (live check, 2 Dec): the longest operationId,
// postV1AdminTenantsByIdRecoveryByRequestApprove, is one unbreakable word in a <code> in running text and ran 31 px past
// a 360 px screen, so the whole page scrolled sideways. Inline code in prose, lists and headings may break anywhere;
// a <pre> keeps its own scroll.
import { describe, expect, it } from "vitest";
import { referencePage } from "../cloud/src/discovery.js";
import { openApi } from "../cloud/src/app.js";

describe("/api: inline code wraps at phone width", () => {
  it("the page's style lets inline code in text, lists and headings break, and keeps pre scrolling", () => {
    const html = referencePage(openApi("https://example.test"), "n0nce");
    expect(html).toContain("postV1AdminTenantsByIdRecoveryByRequestApprove");
    const css = /<style nonce="n0nce">([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(css).toMatch(/p code,li code,h3 code\{overflow-wrap:anywhere\}/);
    expect(css).toMatch(/pre\{[^}]*overflow:auto/);
  });
});
