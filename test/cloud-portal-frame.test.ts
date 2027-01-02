// The portal's frame after the redesign (21 Dec 2026; cloud/src/consoleShell.ts): nothing got lost. Every page the menu
// had before still opens at its old address, has a name in both languages, and has one place: in the menu, a tab of a
// page in the menu, or a page behind one. The frame's own functions run here on the menu the server writes.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { NAV_GROUPS, NAV_PART_OF, NAV_UNDER, SHELL_JS, SHELL_WORDS, TAB_ICONS, TAB_KEYS } from "../cloud/src/consoleShell.js";
import { MESSAGES } from "../src/ui/i18n.js";

/** Every address the console answered before the redesign (24113d39), menu or not, and where it is now. */
const PLACES: Record<string, "menu" | { tab: string } | { behind: string }> = {
  overview: "menu", invoices: "menu", suppliers: "menu", receivables: "menu", cash: "menu", transactions: "menu", books: "menu",
  agents: "menu", passports: "menu", tokenisation: "menu", security: "menu", register: "menu", pq: "menu", records: "menu", connections: "menu", pilot: "menu", settings: "menu",
  airwallex: { tab: "connections" }, claude: { tab: "connections" }, sandbox: "menu", onboarding: { tab: "pilot" }, exit: { tab: "pilot" },
  own: { behind: "sandbox" }, "month-end": { behind: "books" }, report: { behind: "pilot" }, archive: { behind: "invoices" }, stopped: { behind: "invoices" }, callbacks: { behind: "suppliers" }, orders: { behind: "suppliers" }, shadow: { behind: "register" }, "approval-log": { behind: "register" }, "security-settings": { behind: "security" }, encrypted: { behind: "security" }, laptops: { behind: "security" }, company: { behind: "settings" }, incident: { behind: "security" }, welcome: { behind: "pilot" }, fool: { behind: "pilot" }, closing: { behind: "overview" }, finder: { behind: "overview" }, payday: { behind: "overview" }, key: { behind: "overview" },
};
const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const script = /<script type="module" nonce="n">([\s\S]*?)<\/script>/.exec(html)![1]!;
/** The pages in the router's own table, and Records, which it opens by its tab (#/records/access). */
const routes = [...(/const rcf=\/\^\\\/records/.test(script) ? ["records"] : []), ...[.../const pages=\{([\s\S]*?)\};\n/.exec(script)![1]!.matchAll(/'\/([a-z-]+)':/g)].map((m) => m[1]!)];
const menu = [...html.matchAll(/<a href="#\/([a-z-]+)" data-tab="([a-z-]+)"([^>]*)>/g)].map((m) => ({ href: m[1]!, tab: m[2]!, hidden: / hidden/.test(m[3]!) }));

/** groupOf and familyOf as the page runs them, with the menu's pages shown except those in `off`. */
function frame(off: string[] = []) {
  const a = (k: string) => (menu.some((m) => m.tab === k) ? { hidden: off.includes(k) } : null);
  const src = ["const groupOf=", "const tabAt=", "function familyOf("].map((s) => { const at = SHELL_JS.indexOf(`\n${s}`); expect(at, s).toBeGreaterThan(0); return SHELL_JS.slice(at, SHELL_JS.indexOf("\n", at + 1)); }).join("\n");
  return runInNewContext(`${src};({groupOf,familyOf})`, {
    NAV_GROUPS, NAV_UNDER, NAV_PART_OF, document: { querySelector: (q: string) => a(/data-tab=([a-z-]+)\]/.exec(q)![1]!) },
  }) as { groupOf: (k: string) => readonly [string, readonly string[]] | null; familyOf: (k: string) => string[] };
}

describe("every page of the portal is still there", () => {
  it.each(Object.keys(PLACES))("#/%s opens, has its place, and lights the menu", (page) => {
    expect(routes, "its old address").toContain(page);
    const at = PLACES[page]!, f = frame();
    if (at === "menu") {
      expect(NAV_GROUPS.some((g) => g[1].includes(page))).toBe(true);
      expect(NAV_UNDER[page]).toBeUndefined();
      expect(menu.filter((m) => m.tab === page)).toEqual([expect.objectContaining({ href: page })]);
    } else if ("tab" in at) {
      expect(NAV_UNDER[page]).toBe(at.tab);
      expect([...f.familyOf(at.tab)]).toContain(page);
      expect([...f.familyOf(page)][0], "the page it is a tab of comes first").toBe(at.tab);
    } else {
      expect(NAV_PART_OF[page]).toBe(at.behind);
      expect(script, "a link leads to it").toMatch(new RegExp(`#/${page}['"?\`]`));
    }
    expect(f.groupOf(page), "a group is lit").not.toBeNull();
  });

  it("has no page without a place, and no place without a page", () => {
    // More and What's new belong to no group: a phone's bottom bar leads to the one, Help to the other.
    expect(routes.filter((r) => r !== "more" && r !== "whats-new").sort()).toEqual(Object.keys(PLACES).sort());
    const placed = [...NAV_GROUPS.flatMap((g) => [...g[1]]), ...Object.keys(NAV_PART_OF)];
    expect(placed.sort()).toEqual(Object.keys(PLACES).sort());
    for (const top of [...Object.values(NAV_UNDER), ...Object.values(NAV_PART_OF)]) expect(PLACES[top], top).toBe("menu");
  });

  // 23 Dec 2026: a slow page that finished after the next one was opened drew itself over it (two browser walks met it).
  it("a page that reads first asks whether it is still the one open before it draws", () => {
    const views = [...new Set([...[.../const pages=\{([\s\S]*?)\};\n/.exec(script)![1]!.matchAll(/:([a-zA-Z]+View)/g)].map((m) => m[1]!), "recordsView", "invoiceView", "payeeView", "overviewNext"])];
    expect(views.length).toBeGreaterThan(25);
    const body = (n: string) => { const at = script.indexOf(`async function ${n}(`); expect(at, n).toBeGreaterThan(0); return script.slice(at, script.indexOf("\n}", at)); };
    for (const n of views.filter((v) => v !== "overviewView")) expect(body(n), n).toMatch(n === "overviewNext" ? /location\.hash!==here/ : /=running\(\)[;,]/);
  });

  it("every link inside the console leads to a page there is", () => {
    const known = new Set([...routes, "sign-in", "sign-up", "start", "platform", "enrol", "oidc", "passkey", "deleted", "guest", "connect"]);
    const links = [...new Set([...script.matchAll(/['"`]#\/([a-z-]+)/g)].map((m) => m[1]!))];
    expect(links.length).toBeGreaterThan(15);
    expect(links.filter((l) => !known.has(l))).toEqual([]);
  });

  it("every page has an icon and a name in English and in Dutch; every group too", () => {
    for (const k of NAV_GROUPS.flatMap((g) => [...g[1]])) {
      expect(TAB_ICONS[k], k).toBeTruthy();
      const key = TAB_KEYS[k];
      if (key === null) continue; // a product's own name
      for (const lang of ["en", "nl"] as const) expect((MESSAGES[lang] as Record<string, string>)[key!], `${lang} ${k}`).toBeTruthy();
    }
    for (const [g] of NAV_GROUPS) if (g !== "overview") for (const lang of ["en", "nl"] as const) expect((SHELL_WORDS[lang] as Record<string, string>)[`g_${g}`], g).toBeTruthy();
    expect(Object.keys(SHELL_WORDS.nl).sort()).toEqual(Object.keys(SHELL_WORDS.en).sort());
  });
});

describe("the menu follows the company", () => {
  it("a company without a pilot has no pilot page and no tabs of it; its bank page stands alone until something is connected", () => {
    const f = frame(["pilot", "sandbox", "onboarding", "exit", "claude", "airwallex"]);
    for (const k of ["pilot", "sandbox", "onboarding", "exit", "connections"]) expect([...f.familyOf(k)], k).toEqual([]);
  });

  it("shows a pilot company its own pilot, everyone else the way to ask for one, never both", () => {
    expect(menu.find((m) => m.tab === "pilot")!.hidden).toBe(true);
    // 23 Dec 2026: every company on test money is already in one, also one a pilot key opened (sandbox, not yet "pilot").
    expect(script).toContain("const inSandbox=(m)=>!!(m&&m.sandbox&&m.sandbox.on);");
    expect(script).toMatch(/\$\('#rqp'\)[\s\S]{0,40}\.hidden=[^;]*inSandbox\(ME\)/);
  });

  it("on a phone: five places at the bottom, the rest behind More", () => {
    expect([...html.matchAll(/data-group="([a-z]+)"/g)].map((m) => m[1])).toEqual(["overview", "money", "agents", "security", "more"]);
    expect(script).toContain("async function moreView()");
  });
});
