// The scripts of the three largest pages are strings joined together, so neither tsc nor the linter sees them: after a
// join of two branches a name that no longer exists throws only when somebody gets there. Here each page is built as it is
// served, every script in it is read by ESLint, and what it finds must be on a list below with its reason: a name that is
// new there is a mistake, and a name that is gone from the page leaves the list.

import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { tryPage } from "../cloud/src/tryPage.js";
import { trySignPage } from "../src/try/sign.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";

const RULES: Linter.RulesRecord = { "no-undef": "error", "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }], "no-dupe-keys": "error", "no-unreachable": "error", "no-const-assign": "error" };
/** What a script does wrong, each as "rule name", once. A script that cannot be read at all throws. */
function faults(script: string): string[] {
  const found = new Linter().verify(script, [{ languageOptions: { ecmaVersion: 2024, sourceType: "module" }, linterOptions: { noInlineConfig: true }, rules: RULES }]);
  return [...new Set(found.map((m) => {
    if (!m.ruleId) throw new Error(`${m.line}: ${m.message}`);
    const name = /'(.+?)'/.exec(m.message)?.[1] ?? `line ${m.line}`;
    return m.ruleId === "no-undef" && BROWSER.has(name) ? "" : `${m.ruleId} ${name}`;
  }))].filter(Boolean).sort();
}
/** What the scripts take from the browser. A name that is new here is either a browser's own, or a mistake. */
const BROWSER = new Set("AbortController AbortSignal Blob CSS CustomEvent Element Event File FileReader HTMLInputElement Image ImageBitmap IntersectionObserver MutationObserver Node PaymentRequest ResizeObserver SpeechSynthesisUtterance TextDecoder TextEncoder URL URLSearchParams ViewTimeline Worker XMLSerializer addEventListener alert atob btoa cancelAnimationFrame cancelIdleCallback clearInterval clearTimeout confirm crypto devicePixelRatio document fetch getComputedStyle getSelection history innerHeight innerWidth localStorage location matchMedia navigator performance print prompt queueMicrotask removeEventListener requestAnimationFrame requestIdleCallback scrollTo scrollY sessionStorage setInterval setTimeout speechSynthesis trustedTypes window".split(" "));

const unused = (names: string) => names.split(" ").map((n) => `no-unused-vars ${n}`);
/** The parts a page shares with others (the card of a batch, the key's step, the film's strokes) come whole, used or not. */
const SHARED_TRY = unused("WAITS_KINDS batchView earlierIn keyIds keyStep keyWords noPrfResults pickVoice pqOfferFor rail signedByMe tour warningsOf");
/** /try says its language with each call; the shared parts ask the console's NL only when none is said. */
const TRY = ["no-undef NL", ...SHARED_TRY, ...unused("cap1")]; // cap1: left over in tryPage.ts, to go with the page's next change

const CONFIG = { origin: "https://app.example", rpId: "app.example" };
const PAGES: { name: string; html: () => string; least: number; known: string[] }[] = [
  { name: "Purser Cloud's console", least: 500_000, html: () => consolePage("n", { ...CONFIG, mailDomain: "", engine: true, trial: false, idps: [], mailLogin: false } as Parameters<typeof consolePage>[1]), known: [
    // Asked for with typeof first: words of a part that a page may be without (consoleTrace.ts isSaid), and the loader, which
    // stands only where the portal is served in parts (cloud/src/parts/loader.ts; consoleOpening.ts pwFilm, consoleNl.ts nlReady).
    ...["wdw", "partsOf", "partOne", "PART_VIEW"].map((n) => `no-undef ${n}`),
    // The passports' words name agent_key twice (consolePassports.ts), so the form's box reads "Agent key" and not that it
    // wants the public key as JSON. A change of the page, so it waits for the next one.
    "no-dupe-keys agent_key",
    // Left over, harmless, to go with the next change of each page.
    ...unused("D askView caseView kpi l live liveView m out reader saidView signedByMe sorted strokeRings timeline tn"),
  ] },
  { name: "/try", least: 100_000, html: () => tryPage("n", CONFIG), known: [...TRY, ...unused("retryCall")] },
  { name: "/try, one slip", least: 100_000, html: () => tryPage("n", CONFIG, undefined, undefined, "en"), known: [...TRY, ...unused("stampOf strokeRings")] },
  { name: "/try/sign", least: 30_000, html: () => trySignPage(), known: [] },
];

describe("the scripts of the large pages", () => {
  it.each(PAGES)("$name: nothing beyond the list, and the list has nothing that is gone", ({ html, least, known }) => {
    const scripts = scriptBlocks(html()).filter((b) => !b.startsWith('<script type="application/json"')).map(scriptBody);
    expect(scripts.join("").length).toBeGreaterThan(least);
    expect([...new Set(scripts.flatMap(faults))].sort()).toEqual([...new Set(known)].sort());
  }, 60_000);
  it("would see each kind of fault", () => {
    expect(faults("const a=()=>{(1?split:chain).after(document.body)};a()")).toEqual(["no-undef chain", "no-undef split"]);
    expect(faults("const a=1,b={c:a,c:a};b.c;const d=()=>{return 1;a()};d();a=2;const e=3")).toEqual(["no-const-assign a", "no-dupe-keys c", "no-unreachable line 1", "no-unused-vars e"]);
    expect(() => faults("const a=(")).toThrow("Parsing error");
  });
});
