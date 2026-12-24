// The pilot's invite link (16 Dec 2026, the owner: "it should be much easier"): after the platform admin makes a company,
// the Platform page shows one link the owner opens; the start page reads the company's address and the starter key from
// the fragment (never sent to a server), takes them out of the address bar and the history at once, and continues as if
// both had been typed. A link that is not well formed fills nothing. The starter key's own rules are unchanged: it works
// only until the first owner's passkey exists and expires after 7 days (cloud/src/auth.ts).
import { describe, expect, it } from "vitest";
import { MESSAGES } from "../src/ui/i18n.js";
import { consolePage } from "../cloud/src/console.js";
import { adminPasskeyPage } from "../cloud/src/adminPasskeyPage.js";
import { ADMIN_KEY_DEFAULT_SCOPES, ADMIN_KEY_PLATFORM_URL, adminKeyPage } from "../src/ops/adminKeyPage.js";

/** The text of each script element of a page Purser made itself, by plain search: no pattern over markup. */
function scriptBodies(page: string): string[] {
  const out: string[] = [];
  for (let at = page.indexOf("<script"); at >= 0; at = page.indexOf("<script", at + 1)) {
    const open = page.indexOf(">", at), close = page.indexOf("</script>", open);
    if (open < 0 || close < 0) break;
    out.push(page.slice(open + 1, close));
  }
  return out;
}

const html = consolePage("n", { origin: "https://app.example", rpId: "app.example", mailDomain: "", engine: true });

describe("the invite link", () => {
  it("is made on the Platform page from the answer, with the key in the fragment, and kept nowhere", () => {
    expect(html).toContain("const link=CFG.origin+'/#/start?c='+encodeURIComponent(j.tenant.slug)+'&k='+encodeURIComponent(j.api_key)+'&l='+body.language;");
    expect(html).toContain("lk.id='pf-invite-link'");
    expect(html).not.toMatch(/localStorage\.setItem\([^)]*api_key/);
    for (const lang of ["en", "nl"] as const) {
      const m = MESSAGES[lang] as Record<string, string>;
      for (const k of ["cs.pf.new.copy_link", "cs.pf.new.link_h", "cs.pf.new.link_next", "cs.pf.new.key_h"]) expect(m[k], `${lang} ${k}`).toBeTruthy();
    }
    expect((MESSAGES.en as Record<string, string>)["cs.pf.new.link_next"]).toMatch(/expires in 7 days/);
  });

  it("the start page takes the address and the key out of the address bar and the history before anything else", () => {
    const start = html.slice(html.indexOf("function startView(q){"), html.indexOf("function enrolView(q){"));
    expect(start).toContain("if(inv){history.replaceState(null,'','#/start');");
    // Scrubbed before the first step is drawn, so a failed check leaves no key in the address bar either.
    expect(start.indexOf("history.replaceState(null,'','#/start')")).toBeLessThan(start.indexOf("function stage1(){"));
    expect(html).toContain("if(open[path])return open[path](q);");
  });

  it("opens in the language it was made in, once; a language somebody chose in this browser wins, and so does the switch", () => {
    const line = /function inviteLang\(l\)\{.*\}/.exec(html)![0];
    const run = (l: string | null, o: { PREF?: string | null; now?: string; keep?: string | null } = {}) => {
      const at: string[] = [], used: string[] = [];
      const took = (new Function("PREF", "L", "siKeep", "history", "useLanguage", `${line};return inviteLang`)(o.PREF ?? null, { lang: o.now ?? "en" }, o.keep === undefined ? "#/start?c=acme&k=pck_x" : o.keep,
        { replaceState: (_a: unknown, _b: string, u: string) => at.push(u) }, (x: string) => used.push(x)) as (l: string | null) => boolean)(l);
      return { took, at, used };
    };
    // The address it opens again with carries no language, so it can never open again and again.
    expect(run("nl")).toEqual({ took: true, at: ["#/start?c=acme&k=pck_x"], used: ["nl"] });
    for (const r of [run("en"), run("nl", { PREF: "en" }), run("nl", { now: "nl" }), run("nl", { keep: null }), run(null), run("xx"), run("<b>")]) expect(r).toEqual({ took: false, at: [], used: [] });
    for (const f of ["function startView(q){", "function enrolView(q){"]) expect(html.slice(html.indexOf(f)).slice(0, 1700), f).toContain("if(inv");
    expect(html).toContain("if(inv&&inviteLang(q.get('l')))return;"); expect(html).toContain("if(inviteLang(q.get('l')))return;");
  });

  it("a link that is not well formed fills nothing: the address and the key are held to their own shapes", () => {
    expect(html).toContain(String.raw`/^[a-z0-9][a-z0-9-]{1,40}$/.test(inv.c)&&/^pck_[A-Za-z0-9_-]{10,200}$/.test(inv.k)`);
    const slug = /^[a-z0-9][a-z0-9-]{1,40}$/, key = /^pck_[A-Za-z0-9_-]{10,200}$/;
    expect(slug.test("purser-test")).toBe(true);
    expect(slug.test("../admin")).toBe(false);
    expect(key.test("pck_abc_0123456789abcdef")).toBe(true);
    expect(key.test("pak_admin-2026q4_x")).toBe(false);
    expect(key.test("pck_<script>alert(1)</script>")).toBe(false);
  });
});

describe("the admin's own pages", () => {
  it("the admin passkey page asks for a pak_ key, and says so when given a starter key", () => {
    const page = adminPasskeyPage("n", { rpId: "app.example" });
    expect(page).toContain('placeholder="pak_…"');
    expect(page).toContain("That is a starter key (pck_…)");
    expect(page).toContain("An admin key starts with pak_.");
    expect(page).toContain("Purser Cloud does not know this key yet");
    // The page's script still parses: a quote in a message once ended a string early (caught by lint, 16 Dec 2026).
    const js = scriptBodies(page).find((x) => x.includes("Not registered"))!;
    expect(() => new Function(`return async function(){${js}}`)).not.toThrow();
  });

  it("the console's script parses with the invite link in it", () => {
    const scripts = scriptBodies(html).filter((x) => x.includes("function startView(q){"));
    expect(scripts).toHaveLength(1);
    expect(() => new Function(`return async function(){${scripts[0]}}`)).not.toThrow();
  });

  it("the admin key page ticks what running pilots needs, never recovery, and leads to the Platform page", () => {
    expect(ADMIN_KEY_DEFAULT_SCOPES).toEqual(["tenants", "read"]);
    const page = adminKeyPage();
    expect(page).toContain(`href="${ADMIN_KEY_PLATFORM_URL}"`);
    expect(page).toContain("Make my admin key");
  });
});
