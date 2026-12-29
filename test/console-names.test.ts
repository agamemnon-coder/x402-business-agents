// The portal's script is strings joined together, so neither tsc nor the linter sees a name in it that no longer exists:
// after a join of two branches such a line throws only when somebody gets there. Here the whole script is read once, and
// every name it uses must be declared in it or be the browser's own.

import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";

const undeclared = (script: string): string[] => {
  const found = new Linter().verify(script, [{ languageOptions: { ecmaVersion: 2024, sourceType: "module" }, linterOptions: { noInlineConfig: true }, rules: { "no-undef": "error" } }]);
  for (const m of found) if (m.ruleId !== "no-undef") throw new Error(`${m.line}: ${m.message}`);
  return [...new Set(found.map((m) => /^'(.+)' is not defined/.exec(m.message)![1]!))].sort();
};
/** What the script takes from the browser. A name that is new here is either a browser's own, or a mistake. */
const BROWSER = new Set("AbortController AbortSignal Blob CSS CustomEvent Element File FileReader HTMLInputElement Image ImageBitmap IntersectionObserver MutationObserver Node PaymentRequest ResizeObserver SpeechSynthesisUtterance TextDecoder TextEncoder URL URLSearchParams ViewTimeline Worker XMLSerializer addEventListener alert atob btoa cancelAnimationFrame clearTimeout confirm crypto devicePixelRatio document fetch getComputedStyle getSelection history innerHeight innerWidth localStorage location matchMedia navigator performance print prompt removeEventListener requestAnimationFrame requestIdleCallback scrollTo scrollY sessionStorage setInterval setTimeout speechSynthesis trustedTypes window".split(" "));
/** Asked for with typeof first: words of a part that a page may be without (consoleTrace.ts isSaid), and the loader, which
 * stands only where the portal is served in parts (cloud/src/parts/loader.ts; consoleOpening.ts pwFilm, consoleNl.ts nlReady). */
const ASKED_FIRST = new Set(["wdw", "partsOf", "partOne", "PART_VIEW"]);

describe("the portal's script", () => {
  it("uses no name that is declared nowhere", () => {
    const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]);
    const script = [...html.matchAll(/<script (?=[^>]*nonce="n")(?=[^>]*module)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]!).join("\n");
    expect(script.length).toBeGreaterThan(500_000);
    expect(undeclared(script).filter((n) => !BROWSER.has(n) && !ASKED_FIRST.has(n)).join(" ")).toBe("");
  });
  it("would see one", () => expect(undeclared("const a=()=>{(1?split:chain).after(document.body)};a()")).toEqual(["chain", "document", "split"]));
});
