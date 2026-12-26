// X-PLAN-042: Trusted Types on the site and in Purser Cloud's console. The policy lets through only Purser's own icons
// and the exact worker paths a page names; every page with a script says require-trusted-types-for in its CSP.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import * as dashboard from "../src/servers/dashboard.js";
import { ICONS } from "../src/ui/icons.js";
import { iconSet } from "../src/redesign/ui.js";
import { TT_CSP, TT_NONE_CSP, isIconHtml, ttDefaultJs } from "../src/ui/trustedTypes.js";
import { consoleCsp, consolePage } from "../cloud/src/console.js";
import { PQ_WORKER_PATH } from "../cloud/src/pqHybridUi.js";

const SINK = /innerHTML|insertAdjacentHTML|outerHTML\s*=|serviceWorker\.register|new Worker\(/;
const inlineScript = (page: string) => /<script>([\s\S]*?)<\/script\s*>/i.exec(page)?.[1] ?? "";

/** Runs the policy snippet against a stand-in for window.trustedTypes and returns the policy it made. */
function policyOf(js: string) {
  let made: { name: string; rules: Record<string, (s: unknown) => unknown> } | null = null;
  const trustedTypes = { defaultPolicy: null, createPolicy: (name: string, rules: Record<string, (s: unknown) => unknown>) => { made = { name, rules }; return rules; } };
  runInNewContext(js, { window: { trustedTypes }, trustedTypes });
  return made as unknown as { name: string; rules: Record<string, (s: unknown) => unknown> };
}

describe("the icon test", () => {
  it("passes every one of Purser's icons and the empty string", () => {
    const all = iconSet(Object.keys(ICONS) as never) as Record<string, string>;
    expect(Object.keys(all).length).toBeGreaterThan(20);
    for (const [name, html] of Object.entries(all)) expect({ name, ok: isIconHtml(html) }).toEqual({ name, ok: true });
    expect(isIconHtml("")).toBe(true);
  });

  it("refuses markup that could run, link or style", () => {
    for (const bad of [
      '<img src=x onerror="alert(1)">', '<svg onload="alert(1)"></svg>', "<svg><script>alert(1)</script></svg>", "<svg/onload=alert(1)></svg>", "<svg><path/onclick=alert(1)></svg>", "<svg><g/onfocus=x tabindex=1 autofocus></svg>", '<svg><path d="M0 0" onclick=x></svg>', '<svg><path d="M0" foo="1"/></svg>',
      '<svg><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>', '<svg><path d="M0 0" onclick="x()"/></svg>',
      "<svg><foreignObject><div>x</div></foreignObject></svg>", '<svg><path style="x:url(//e)"/></svg>', "<svg><use href=\"#a\"/></svg>",
      "<b>Acme Ltd</b>", "Pay 1 EUR", '<svg><path d="M0 0"/></svg><img src=x>',
    ]) expect({ bad, ok: isIconHtml(bad) }).toEqual({ bad, ok: false });
  });
});

describe("the default policy", () => {
  it("is named default and lets through only icons, the named worker paths, and no script", () => {
    const p = policyOf(ttDefaultJs(["/sw.js"]));
    expect(p.name).toBe("default");
    const icon = (iconSet(["shield-check"]) as Record<string, string>)["shield-check"]!;
    expect(p.rules.createHTML!(icon)).toBe(icon);
    expect(p.rules.createHTML!("<b>Acme</b>")).toBeNull();
    expect(p.rules.createHTML!('<svg onload="x()"></svg>')).toBeNull();
    expect(p.rules.createScriptURL!("/sw.js")).toBe("/sw.js");
    expect(p.rules.createScriptURL!("https://evil.example/sw.js")).toBeNull();
    expect(p.rules.createScriptURL!("/sw.js?x")).toBeNull();
    expect(p.rules.createScript!("alert(1)")).toBeNull();
  });

  it("does nothing, and throws nothing, in a browser without Trusted Types or with a default policy already", () => {
    expect(() => runInNewContext(ttDefaultJs(), { window: {} })).not.toThrow();
    let calls = 0;
    const tt = { defaultPolicy: {}, createPolicy: () => { calls += 1; } };
    runInNewContext(ttDefaultJs(), { window: { trustedTypes: tt }, trustedTypes: tt });
    expect(calls).toBe(0);
  });

  it("takes only same-origin paths", () => {
    expect(() => ttDefaultJs(["https://cdn.example/sw.js"])).toThrow(/same-origin/);
    expect(() => ttDefaultJs(["//cdn.example/sw.js"])).toThrow(/same-origin/);
  });
});

describe("the pages", () => {
  const csps = Object.entries(dashboard).filter(([k, v]) => /_CSP$|^CSP$/.test(k) && typeof v === "string" && (v as string).includes("script-src")) as [string, string][];

  // "default" only on a page that makes that policy (test/support/domSinks.ts pageFaults); the others may make none.
  it("every site CSP that allows a script requires Trusted Types", () => {
    expect(csps.length).toBeGreaterThan(10);
    for (const [name, csp] of csps) expect({ name, tt: csp.includes(TT_CSP) || csp.includes(TT_NONE_CSP) }).toEqual({ name, tt: true });
  });

  it("every site page whose script reaches a sink starts that script with the policy", () => {
    const pages = Object.entries(dashboard).filter(([k, v]) => /_PAGE$|^PAGE$/.test(k) && typeof v === "string") as [string, string][];
    const withSink = pages.filter(([, p]) => SINK.test(inlineScript(p)));
    expect(withSink.map(([k]) => k)).toEqual(expect.arrayContaining(["PAGE", "WATCH_PAGE", "VERIFY_BUNDLE_PAGE", "TRY_SIGN_PAGE", "TRY_VERIFY_PAGE"]));
    for (const [name, p] of withSink) expect({ name, first: inlineScript(p).trimStart().startsWith("try{if(window.trustedTypes") }).toEqual({ name, first: true });
  });

  it("Purser Cloud's console requires Trusted Types, and its policy names only its service worker and post-quantum worker", () => {
    expect(consoleCsp("n0nce")).toContain(TT_CSP);
    const html = consolePage("n0nce", { origin: "https://app.example", rpId: "app.example", mailDomain: "" });
    const js = /<script type="module" nonce="n0nce">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? "";
    expect(js.trimStart().startsWith("try{if(window.trustedTypes")).toBe(true);
    const p = policyOf(js.slice(0, js.indexOf("\n") + 1));
    expect(p.rules.createScriptURL!("/sw.js")).toBe("/sw.js");
    expect(p.rules.createScriptURL!(PQ_WORKER_PATH)).toBe(PQ_WORKER_PATH);
    expect(p.rules.createScriptURL!("/evil.js")).toBeNull();
  });
});
