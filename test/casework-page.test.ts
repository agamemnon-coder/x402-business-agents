// The page of the Caseworker (cloud/src/consoleCase.ts): its words in both languages, the presses it may make and no other, and that what it says
// is the engine's. The page itself, with its presses, in a browser: npx tsx test/browser/casework.check.ts.
import { expect, it } from "vitest";
import { CASE_JS, CASE_WORDS } from "../cloud/src/consoleCase.js";
import { NL_PATTERNS } from "../cloud/src/consoleNl.js";
import { consolePage } from "../cloud/src/console.js";
import { pieces } from "../cloud/src/parts/page.js";
import { splitScript } from "../cloud/src/parts/split.js";

it("every word is there in both languages, asked for by the page, and none has a long dash or is left empty", () => {
  expect(Object.keys(CASE_WORDS.nl).sort()).toEqual(Object.keys(CASE_WORDS.en).sort());
  for (const k of Object.keys(CASE_WORDS.en) as (keyof typeof CASE_WORDS.en)[]) {
    const holes = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();
    expect(holes(CASE_WORDS.nl[k]), k).toEqual(holes(CASE_WORDS.en[k])); expect(CASE_JS, k).toMatch(new RegExp(`'${k}'`));
    for (const s of [CASE_WORDS.en[k], CASE_WORDS.nl[k]]) { expect(s).not.toMatch(/[—–]/); expect(s.trim()).not.toBe(""); }
  }
});

it("it presses three routes that were there and their two new neighbours, and none that pays, approves, clears or releases", () => {
  const sent = [...CASE_JS.matchAll(/api\(([^,]+),\{method:'POST'/g)].map((m) => m[1]!).sort();
  expect(sent).toEqual(["'/v1/engine/purchase-orders/link'", "'/v1/engine/purchase-orders/receipt'", "'/v1/engine/purchase-orders/unlink'", "at+'/do-not-pay'", "at+'/notes'"]);
  expect(CASE_JS).not.toMatch(/\/pay'|approve|hold-cleared|release|innerHTML|passkey/);
});

it("it is a file of its own: nothing but an invoice that was worked out loads it", () => {
  const at = (path: string) => cut.views.get(path) ?? [], cut = splitScript(pieces(consolePage("PORTAL-NONCE", { origin: "https://portal.test", rpId: "portal.test", mailDomain: "in.test", engine: true })).script);
  expect(at("caseView")).toContain("case"); expect([...cut.views].filter(([v, files]) => v !== "caseView" && files.includes("case"))).toEqual([]);
});

it("why a link was refused is said in Dutch too", () => {
  const nl = (s: string) => { const p = NL_PATTERNS.find(([re]) => new RegExp(re).test(s)); return p ? s.replace(new RegExp(p[0]), p[1]) : null; };
  expect([nl("AP-0001 does not wait for an order"), nl("PO-7 is no open purchase order of this supplier"), nl("AP-0001 names order PO-118 itself"), nl("PO-30 is in USD and this invoice is not"), nl("AP-0001 asks EUR 501.00, and EUR 500.00 is left of order PO-118"), nl("what came in on PO-118 was noted by somebody else in the meantime: look at it again")]).toEqual(["AP-0001 wacht niet op een order: kijk op de pagina wat er nu staat", "PO-7 is geen open inkooporder van deze leverancier", "AP-0001 noemt zelf al order PO-118", "PO-30 is in USD, en deze factuur niet", "AP-0001 vraagt EUR 501.00, en op order PO-118 is nog EUR 500.00 over", "Iemand anders noteerde intussen wat er van PO-118 binnen is: kijk opnieuw"]);
});
