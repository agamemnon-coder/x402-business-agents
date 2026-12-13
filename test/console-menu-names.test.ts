// Every page's name in the console, in English and Dutch (12 Dec 2026). The Overview's "You open often" chips showed a
// raw key, "cs.nav.invoices", because they asked the catalogue for keys it does not have. Now the menu, the search, the
// phone's segmented control and the chips name a page by one map (cloud/src/consoleShell.ts TAB_KEYS, tabName); this
// runs the page's own tabName against the catalogue the page itself carries, for every page of the menu.
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { NAV_GROUPS, TAB_ICONS, TAB_KEYS } from "../cloud/src/consoleShell.js";
import { MESSAGES } from "../src/ui/i18n.js";

const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const script = /<script type="module"[^>]*>([\s\S]*?)<\/script>/.exec(html)![1]!;
/** The catalogue the page carries (const LS=…;), as the page reads it. */
const LS = JSON.parse(/\nconst LS=(\{.*?\});\n/.exec(script)![1]!) as Record<"en" | "nl", { m: Record<string, string> }>;
/** The page's own tabName, run here with the page's t over that catalogue. */
function tabNameIn(lang: "en" | "nl"): (k: string) => string {
  const keys = /\nconst TAB_KEY=(\{.*?\});\n/.exec(script)![1]!;
  const fn = /\n(function tabName\(k\)\{.*?\})\n/.exec(script)![1]!;
  const t = (k: string) => LS[lang].m[k] ?? k;
  return new Function("t", `const TAB_KEY=${keys};${fn};return tabName;`)(t) as (k: string) => string;
}
const pages = NAV_GROUPS.flatMap(([, ps]) => [...ps]);

describe("the console names every page", () => {
  it("every page of the menu has a name key (or is a product's own name), an icon, and its key in both languages", () => {
    expect(Object.keys(TAB_KEYS).sort()).toEqual([...pages].sort());
    for (const k of pages) {
      expect(TAB_ICONS[k], k).toBeTruthy();
      const key = TAB_KEYS[k];
      if (key === null) continue;
      expect(MESSAGES.en[key as keyof typeof MESSAGES.en], `${k}: ${key} in English`).toBeTruthy();
      expect(MESSAGES.nl[key as keyof typeof MESSAGES.nl], `${k}: ${key} in Dutch`).toBeTruthy();
    }
  });

  for (const lang of ["en", "nl"] as const) {
    it(`${lang}: the page's tabName gives a word for every page, never a raw key (the "You open often" chips)`, () => {
      const tabName = tabNameIn(lang);
      for (const k of pages) {
        const name = tabName(k);
        expect(name, k).not.toMatch(/^[a-z]+(\.[a-z_]+)+$/);
        expect(name, k).not.toBe("");
        const key = TAB_KEYS[k];
        expect(name, k).toBe(key ? MESSAGES[lang][key as keyof typeof MESSAGES.en] : "Claude");
      }
      expect(tabName("invoices")).toBe(lang === "en" ? "Invoices" : MESSAGES.nl["nav.invoices"]);
    });
  }

  it("the chips name a page by tabName, and no page's script asks for a menu key the catalogue lacks", () => {
    expect(script).toMatch(/const links=pages\.map\(\(p\)=>p\.slice\(1\)\)\.filter\(\(k\)=>Object\.prototype\.hasOwnProperty\.call\(TAB_KEY,k\)\)\.map\(\(k\)=>\{const a=el\('a','wg-chip',\[ic\(TAB_IC\[k\]\|\|'arrow-up-right'\),tabName\(k\)\]\)/);
    for (const m of script.matchAll(/'(cs\.nav\.[a-z_]+)'/g)) expect(MESSAGES.en, m[1]).toHaveProperty([m[1]!]);
    expect(script).not.toContain("'cs.nav.invoices'");
  });

  it("the menu's links carry their keys, so a Dutch page re-words every one", () => {
    for (const k of pages) {
      const key = TAB_KEYS[k];
      // Plain strings, not a built regular expression (CodeQL: incomplete escaping).
      const open = `<a href="#/${k}" data-tab="${k}"${key ? ` data-t="${key}"` : ""}`;
      expect(html.includes(`${open}>`) || html.includes(`${open} hidden>`), k).toBe(true);
    }
  });
});
