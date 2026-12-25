// The portal's budget (cloud/src/parts/budget.ts): the bytes of the shell and of each screen as they travel, and the number
// of requests. It fails when a part goes over, and says which one and by how much. docs/portal-parts.md: what to do then.
import { gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { PORTAL_BUDGET } from "../cloud/src/parts/budget.js";
import { portalOf, portalPage } from "../cloud/src/parts/page.js";

const cfg = { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "in.cloud.test", engine: true };
const page = (n: string) => consolePage(n, cfg);
const p = await portalOf(page), gz = (b: string | Uint8Array) => gzipSync(b, { level: 9 }).length;
const larger = (f: { en: { body: string | Uint8Array }; nl: { body: string | Uint8Array } }) => Math.max(gz(f.en.body), gz(f.nl.body));
/** What is over its budget, in words: nothing when all is within it. */
function over(list: readonly (readonly [string, number, number])[], unit = "bytes (gzip)"): string[] {
  return list.filter(([, is, may]) => is > may).map(([what, is, may]) => `${what}: ${is} ${unit}, ${is - may} over its budget of ${may}`);
}

describe("the portal's budget", () => {
  it("the page, the shell and its stylesheet", async () => {
    expect(over([["the page at /", gz(await portalPage("n0nce", JSON.stringify(cfg), page)), PORTAL_BUDGET.document], ["the shell's script", larger(p.shell), PORTAL_BUDGET.shell], ["the shell's stylesheet", gz(p.look.body), PORTAL_BUDGET.look]])).toEqual([]);
  });
  it("each screen's own files", () => {
    expect(over([...p.views].map(([view, ids]) => [view, ids.reduce((n, id) => n + larger(p.late.get(id)!), 0), PORTAL_BUDGET.screens[view] ?? PORTAL_BUDGET.screen] as const))).toEqual([]);
    for (const view of Object.keys(PORTAL_BUDGET.screens)) expect(p.views.has(view), `${view} has a budget and is not a screen of its own file`).toBe(true);
  });
  it("the number of requests", () => {
    expect(over([...p.views].map(([view, ids]) => [view, ids.length, PORTAL_BUDGET.filesPerScreen] as const), "files")).toEqual([]);
    expect(over([["a first visit that opens on Home", 3 + p.views.get("overviewView")!.length, PORTAL_BUDGET.requests], ["the same in Dutch, with the server's sentences", 4 + p.views.get("overviewView")!.length, PORTAL_BUDGET.requestsInDutch]], "requests")).toEqual([]);
  });
  it("says what is over and by how much", () => {
    expect(over([["the shell's script", 212_500, 212_000], ["cashView", 9, 12_000]])).toEqual(["the shell's script: 212500 bytes (gzip), 500 over its budget of 212000"]);
  });
});
