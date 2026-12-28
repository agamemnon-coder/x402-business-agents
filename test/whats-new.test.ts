// "What's new" in the portal (22 Dec 2026; cloud/src/whatsNew.ts, cloud/src/consoleNews.ts): every item is one plain
// sentence in both languages and its link leads to a page there is; the line on Home shows once a release, for one person,
// closes, works without storage, and never stands above something held or waiting for a signature.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { NEWS_JS, NEWS_WORDS } from "../cloud/src/consoleNews.js";
import { consolePage } from "../cloud/src/console.js";
import { SETTINGS } from "../cloud/src/settingsList.js";
import { TODAY_JS } from "../cloud/src/consoleToday.js";
import { NEWS, NEWS_MAX } from "../cloud/src/whatsNew.js";

const html = consolePage("n", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
const script = /<script type="module" nonce="n">([\s\S]*?)<\/script>/.exec(html)![1]!;
const routes = [.../const pages=\{([\s\S]*?)\};\n/.exec(script)![1]!.matchAll(/'\/([a-z-]+)':/g)].map((m) => m[1]!);
const items = NEWS.flatMap((r) => r.items);

describe("the list", () => {
  it("has a real day for each release, the newest first, and at most five items", () => {
    const days = NEWS.map((r) => r.date);
    for (const d of days) expect(new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10)).toBe(d);
    expect(days).toEqual([...new Set(days)].sort().reverse());
    for (const r of NEWS) { expect(r.items.length).toBeGreaterThan(0); expect(r.items.length).toBeLessThanOrEqual(NEWS_MAX); }
  });

  it("says each item in both languages, as one short sentence, without markup, figures of its own or big words", () => {
    for (const i of items) for (const words of [i.en, i.nl]) {
      expect(words.trim(), JSON.stringify(i)).toBe(words);
      expect(words).toMatch(/^[A-Z][^.!?]{10,118}\.$/);
      expect(words).not.toMatch(/[<>&]|\d|[\u2013\u2014]|\p{Extended_Pictographic}/u);
      expect(words).not.toMatch(/guarantee|unhackable|seamless|revolution|real money|echt geld|100%|quantum/i);
    }
    for (const i of items) expect(i.en).not.toBe(i.nl);
    expect(Object.keys(NEWS_WORDS.nl)).toEqual(Object.keys(NEWS_WORDS.en));
    expect([NEWS_WORDS.en.lede, NEWS_WORDS.nl.lede].join(" ")).toMatch(/test money.*testgeld/);
  });

  it("links only to a page there is, and to a setting there is", () => {
    const cards = SETTINGS.flatMap((s) => s.cards.map((c) => c.id));
    for (const i of items.filter((x) => x.href)) {
      const [, page, at] = /^#\/([a-z-]+)(?:\?(?:at=([a-z-]+)|f=[a-z_]+))?$/.exec(i.href!) ?? [];
      expect(routes, i.href).toContain(page);
      if (page === "settings") expect(cards, i.href).toContain(at);
    }
  });
});

interface El { tag: string; cls: string; kids: unknown[]; id?: string; href?: string; gone?: boolean; focused?: boolean; attrs: Record<string, string>; onclick?: () => void; setAttribute: (k: string, v: string) => void; remove: () => void; focus: () => void }
const flat = (e: unknown): El[] => (e && typeof e === "object" && "tag" in e ? [e as El, ...(e as El).kids.flatMap(flat)] : []);
const text = (e: unknown): string => (typeof e === "string" ? e : e && typeof e === "object" && "kids" in e ? (e as El).kids.map(text).join("") : "");
/** The page's own code over a store that may refuse; each call is a new page load. */
function load(store: Map<string, string> | null, nl = false) {
  const el = (tag: string, cls = "", kids: unknown = []): El => { const e: El = { tag, cls, kids: ([] as unknown[]).concat(kids ?? []).filter((x) => x !== null), attrs: {}, setAttribute: (k, v) => { e.attrs[k] = v; }, remove: () => { e.gone = true; }, focus: () => { e.focused = true; } }; return e; };
  const h1 = el("h1"), drawn: { kids: unknown[] } = { kids: [] };
  const localStorage = { getItem: (k: string) => { if (!store) throw new Error("blocked"); return store.get(k) ?? null; }, setItem: (k: string, v: string) => { if (!store) throw new Error("blocked"); store.set(k, v); } };
  const ctx = { el, ic: (n: string) => el("i", n), NL: nl, localStorage, scrollTo: () => {}, running: () => () => true, view: () => ({ querySelector: () => h1, replaceChildren: (...k: unknown[]) => { drawn.kids = k; } }), title: () => {}, me: async () => PERSON, head: (h: string, s: string) => el("div", "head", [el("h1", "", h), s]),
    stampDay: (ms: number) => new Date(ms).toISOString().slice(0, 10), tabName: (k: string) => k, SET_LIST: SETTINGS, SET_SEE: new Proxy({}, { get: (_, k) => (m: { sees: string[] }) => m.sees.includes(String(k)) }) };
  const f = runInNewContext(`${NEWS_JS};({newsLine,newsHref,newsView})`, ctx) as { newsLine: (m: unknown) => El | null; newsHref: (i: unknown, m: unknown) => string | null; newsView: () => Promise<void> };
  return { ...f, h1, drawn };
}
const PERSON = { user: { id: "u_1" }, demo: null, sees: ["engine"] };

describe("the line on Home", () => {
  it("shows once for a release, for this person, and stays on the page until it is closed", () => {
    const store = new Map<string, string>([["purser.cloud.news.u_1", "2026-01-01"]]), a = load(store), line = a.newsLine(PERSON)!;
    expect(text(line)).toBe("Purser was updated. See what's new");
    expect(flat(line).find((e) => e.tag === "a")!.href).toBe("#/whats-new");
    expect([...store]).toEqual([["purser.cloud.news.u_1", NEWS[0]!.date]]);
    // Home is drawn again by itself; the line does not go under somebody's eyes.
    expect(a.newsLine(PERSON)).not.toBeNull();
    const x = flat(line).find((e) => e.tag === "button")!;
    expect(x.attrs["aria-label"]).toBe("Close");
    x.onclick!();
    expect([line.gone, a.h1.focused, a.newsLine(PERSON)]).toEqual([true, true, null]);
    expect(load(store).newsLine(PERSON)).toBeNull();
    // Somebody else on this computer has their own; and the next release.
    store.set("purser.cloud.news.u_2", "2026-01-01"); expect(load(store).newsLine({ user: { id: "u_2" } })).not.toBeNull();
    store.set("purser.cloud.news.u_1", "2026-01-01");
    expect(load(store, true).newsLine(PERSON)!.kids.map(text).join("")).toContain("Purser is bijgewerkt.");
  });

  it("says nothing at a first visit, when all of it is new; from then on the next release is told", () => {
    // 27 Dec 2026: a pilot read "Purser was updated" minutes after their first sign-in.
    const store = new Map<string, string>(), a = load(store);
    expect(a.newsLine(PERSON)).toBeNull(); expect(a.newsLine(PERSON)).toBeNull(); expect([...store]).toEqual([["purser.cloud.news.u_1", NEWS[0]!.date]]);
  });

  it("never fails where the browser keeps nothing", () => {
    for (let i = 0; i < 2; i++) expect(load(null).newsLine(PERSON)).toBeNull();
  });

  it("is not for a guest of the demo", () => {
    expect(load(new Map()).newsLine({ user: null, demo: { as_of: "x" } })).toBeNull();
    expect(load(new Map()).newsLine({ user: { id: "u" }, demo: { as_of: "x" } })).toBeNull();
  });

  it("comes after every group that is held or waits, and not while payments are stopped or the pilot is over", () => {
    const at = TODAY_JS.indexOf("newsLine(m)");
    for (const g of ["td-need", "td-open", "td-signed", "td-held", "td-ready", "td-file"]) expect(TODAY_JS.lastIndexOf(`'${g}'`), g).toBeLessThan(at);
    expect(TODAY_JS.lastIndexOf("c.id='td-try'"), "td-try").toBeLessThan(at);
    expect(TODAY_JS).toContain("items.length&&!over&&!off?newsLine(m):null");
    expect(NEWS_JS).not.toMatch(/innerHTML|insertAdjacent|showModal|document\.cookie|role','alert/);
  });
});

describe("the page", () => {
  it("lists every item as text, once seen no line follows, and a setting's link only for whoever sees that setting", async () => {
    const store = new Map<string, string>(), a = load(store);
    await a.newsView();
    const all = a.drawn.kids.map(text).join(" ");
    for (const i of items) expect(all).toContain(i.en);
    expect(a.newsLine(PERSON)).toBeNull();
    const links = a.drawn.kids.flatMap(flat).filter((e) => e.tag === "a").map((e) => e.href);
    expect(links).toContain("#/settings?at=own-bank");
    expect(links).not.toContain("#/settings?at=security");
    expect(a.newsHref({ href: "#/settings?at=security" }, { sees: ["ownerHere"] })).toBe("#/settings?at=security");
    expect(a.newsHref({ href: "#/settings?at=gone" }, { sees: ["ownerHere"] })).toBeNull();
  });

  it("is reached from Help in the menu and from More on a phone", () => {
    expect(script.match(/#\/whats-new/g)!.length).toBeGreaterThanOrEqual(3);
    expect(routes).toContain("whats-new");
  });
});
