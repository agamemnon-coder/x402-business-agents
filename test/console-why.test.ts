// What each page is for, on top of it, for whoever tries Purser (cloud/src/consoleWhy.ts, 28 Dec 2026).
import { describe, expect, it } from "vitest";
import { NAV_GROUPS } from "../cloud/src/consoleShell.js";
import { TAB_WHY } from "../cloud/src/consoleWhy.js";
import { consolePage } from "../cloud/src/console.js";

describe("what each page is for", () => {
  const pages = NAV_GROUPS.flatMap((g) => g[1]).filter((p) => p !== "pilot");
  it("every page of the menu says it, in both languages; Your pilot says it itself", () => {
    for (const l of ["en", "nl"] as const) expect(Object.keys(TAB_WHY[l]).sort(), l).toEqual([...pages].sort());
  });
  it("in one or two short sentences, with no word only a maker knows", () => {
    for (const l of ["en", "nl"] as const) for (const [k, v] of Object.entries(TAB_WHY[l])) {
      expect(v.length, k).toBeLessThanOrEqual(115); expect(v, k).toMatch(/[.]$/);
      expect(v, k).not.toMatch(/\b(?:rail|tenant|WebAuthn|MCP|API|ledger|hash|bank(?:ing|ieren) (?:app|platform))\b/i);
    }
  });
  it("for a sandbox company only, and not on a record's own page", () => {
    const page = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
    expect(page).toContain("const says=S&&inSandbox(ME)&&location.hash.split('/').length<3&&");
  });
});
