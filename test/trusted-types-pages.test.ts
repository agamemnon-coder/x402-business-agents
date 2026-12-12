// Trusted Types on the pages that still lacked them (P11-007, X-PLAN-042): the local approvals page, the phone's
// approval, enrolment and policy pages, the installed app's start page, Ask Purser and /try's admin page. Each CSP
// requires Trusted Types for scripts; the pages with no DOM sink allow no policy at all ('none'), and the phone pages'
// one policy (src/ui/trustedTypes.ts) is their script's first statement and lets only the service worker's URL through.
// Breaks if a CSP loses the directive, or the phone pages' policy lets another script URL, any HTML but an icon, or a
// script string through.
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { askCsp } from "../cloud/src/ask/page.js";
import { adminPageHeaders } from "../cloud/src/try/adminPage.js";
import { APP_START_SCRIPT } from "../src/pwa/appPage.js";
import { buildPages, phonePages } from "../src/relay/assets.js";
import { APPROVALS_CSP } from "../src/servers/approvals.js";

const TT = "require-trusted-types-for 'script'";

/** Runs a page's script start in a sandbox with a stand-in trustedTypes, and answers the policy it made. */
function policyOf(script: string): { createHTML: (s: string) => string | null; createScript: (s: string) => string | null; createScriptURL: (s: string) => string | null } {
  let made: Record<string, (s: string) => string | null> | null = null;
  const trustedTypes = { defaultPolicy: null, createPolicy: (name: string, p: Record<string, (s: string) => string | null>) => { expect(name).toBe("default"); made = p; return p; } };
  const start = script.slice(0, script.indexOf("catch(e){}") + "catch(e){}".length);
  vm.runInNewContext(start, { window: { trustedTypes }, trustedTypes });
  if (!made) throw new Error("no policy");
  return made as never;
}

describe("Trusted Types on the remaining pages", () => {
  it("the pages with no DOM sink require Trusted Types and allow no policy", () => {
    for (const csp of [APPROVALS_CSP, askCsp("n0nce"), adminPageHeaders("n0nce")["content-security-policy"]!]) {
      expect(csp).toContain(TT);
      expect(csp).toContain("trusted-types 'none'");
    }
  });

  it("the phone pages and the app's start page: the directive, and their one policy first, passing only /sw.js", () => {
    const pages = phonePages();
    for (const p of Object.values(pages)) {
      expect(p.csp).toContain(TT);
      expect(p.csp).toContain("trusted-types default");
      const inline = /<script type="module">([\s\S]*?)<\/script>/.exec(p.page)![1]!;
      expect(inline.startsWith("try{if(window.trustedTypes")).toBe(true);
    }
    expect(buildPages({}).app!.startCsp).toContain(TT);
    expect(APP_START_SCRIPT).toMatch(/^"use strict";\ntry\{if\(window\.trustedTypes/);
    for (const script of [/<script type="module">([\s\S]*?)<\/script>/.exec(pages.approve.page)![1]!, APP_START_SCRIPT.replace('"use strict";\n', "")]) {
      const pol = policyOf(script);
      expect(pol.createScriptURL("/sw.js")).toBe("/sw.js");
      for (const u of ["/sw.js?x", "https://evil.example/sw.js", "//evil.example/sw.js", "/assets/approve.js", "data:text/javascript,1"]) expect(pol.createScriptURL(u), u).toBeNull();
      expect(pol.createScript("alert(1)")).toBeNull();
      expect(pol.createHTML("<img src=x onerror=alert(1)>")).toBeNull();
      expect(pol.createHTML('<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>')).toBe('<svg viewBox="0 0 24 24"><path d="M1 1"/></svg>');
    }
  });
});
