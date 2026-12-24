// Alta's testnet no longer returns the transactions our records name (22 Dec 2026, src/ui/testnetNote.ts): every public
// page that links one says so, and none says that anyone can look one up.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { dashboardPage } from "../src/servers/dashboard.js";
import { TESTNET_NOTE, TESTNET_READ, withTestnetNote } from "../src/ui/testnetNote.js";

const LINK = /href="https:\/\/testnet\.metalntwx\.com\/(tx|address)\//;
const words = (html: string) => html.replace(/&#39;/g, "'");
/** Every HTML page of the bundle by its key. */
function htmlPages(v: unknown, k = "", out: [string, string][] = []): [string, string][] {
  if (typeof v === "string") { if (/^\s*<!doctype html/i.test(v)) out.push([k, v]); }
  else if (v && typeof v === "object" && !Buffer.isBuffer(v) && k.split(".").length < 5) for (const [a, b] of Object.entries(v)) htmlPages(b, `${k}.${a}`, out);
  return out;
}

describe("the testnet note", () => {
  const pages = htmlPages(buildPages({} as NodeJS.ProcessEnv));

  it("is on every page that links an Alta testnet transaction or account, once", () => {
    const linked = pages.filter(([, h]) => LINK.test(h));
    // Eight since 24 Dec 2026: Home links the refusal's own row on /alta, not the testnet's explorer, which no longer returns it.
    expect(linked.length).toBeGreaterThanOrEqual(8);
    for (const [k, h] of linked) expect({ k, n: words(h).split(TESTNET_NOTE).length - 1 }).toEqual({ k, n: 1 });
  });

  it("no page says that anyone can look a transaction up", () => {
    // The Growth desk's "look it up at kvk.nl" is a company's legal form in the Dutch register, not a transaction.
    for (const [k, h] of pages) expect({ k, said: /look (it|them) up(?! at kvk\.nl)|anyone can re-check them/i.test(h) }).toEqual({ k, said: false });
    expect(readFileSync(new URL("../cloud/src/try/presentMode.ts", import.meta.url), "utf8")).not.toMatch(/look it up|metalntwx\.com/i);
  });

  it("the recorded CFO dashboard, whose script draws such links, carries the note, for its recordings only", () => {
    const h = dashboardPage();
    expect(h).toContain(`id="testnet-note" data-rec="${TESTNET_READ}" hidden>`); expect(words(h).split(TESTNET_NOTE).length - 1).toBe(1);
    // Shown by the page once a recording has drawn one: test/browser/pages.check.ts.
    expect(h.match(/altaNote\(\)/g)).toHaveLength(3);
  });

  it("a page without such a link is left as it is; one with a link and no main is refused", () => {
    expect(withTestnetNote("<main><p>x</p></main>")).toBe("<main><p>x</p></main>");
    expect(withTestnetNote("<main></main>", 'const u=`https://testnet.metalntwx.com/tx/${h}`')).toContain('id="testnet-note"');
    expect(() => withTestnetNote('<a href="https://testnet.metalntwx.com/tx/0x1">x</a>')).toThrow(/no main/);
  });
});
