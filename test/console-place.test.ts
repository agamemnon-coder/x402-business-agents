// Where the reader stands when the portal changes page (cloud/src/consolePlace.ts, 24 Dec 2026): a new step starts at
// the top with the focus on its heading, Back returns to the place that was left, a refused field says so beside itself,
// and a button that worked gets its focus back.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { PLACE_JS } from "../cloud/src/consolePlace.js";
import { START_WORDS } from "../cloud/src/consoleStart.js";
import { MESSAGES } from "../src/ui/i18n.js";

class Node_ {
  attrs = new Map<string, string>(); kids: Node_[] = []; on = new Map<string, () => void>(); isConnected = true; disabled = false; id = ""; tabIndex = 0;
  constructor(readonly name: string, private readonly w: World) {}
  hasAttribute(k: string) { return this.attrs.has(k); }
  setAttribute(k: string, v: string) { this.attrs.set(k, v); }
  removeAttribute(k: string) { this.attrs.delete(k); }
  focus() { this.w.document.activeElement = this; }
  contains(n: Node_): boolean { return n === this || this.kids.some((k) => k.contains(n)); }
  closest() { return null; }
  querySelector() { return this.kids.find((k) => k.name === "h1") ?? null; }
  addEventListener(e: string, f: () => void) { this.on.set(e, f); }
  replaceChildren(...k: Node_[]) { for (const x of this.kids) x.isConnected = false; this.kids = k; }
  remove() { this.isConnected = false; }
}
interface World { document: { activeElement: Node_ | null; body: Node_; querySelector(s: string): Node_ | null } }

function world() {
  const w = { document: { activeElement: null, body: null, querySelector: () => null } } as unknown as World & Record<string, unknown>;
  const body = new Node_("body", w), view = new Node_("view", w); w.document.body = body; w.document.activeElement = body;
  // The browser's history: entries with an address and a state; a link adds one, back returns to the one before.
  const entries: { hash: string; state: unknown }[] = [{ hash: "#/overview", state: null }]; let at = 0;
  const scrolls: Record<string, () => void> = {};
  const location = { get hash() { return entries[at]!.hash; } };
  const history = { get state() { return entries[at]!.state; }, scrollRestoration: "auto", replaceState(s: unknown, _: string, to?: string) { entries[at]!.state = s; if (to) entries[at]!.hash = to; } };
  const page: { redirect?: string; own?: Node_ } = {};
  const ctx: Record<string, unknown> = {
    ...w, location, history, RUN: 0, scrollY: 0, setTimeout, clearTimeout, Date, Map, Math, view: () => view,
    scrollTo: (_: number, y: number) => { ctx.scrollY = y; }, addEventListener: (e: string, f: () => void) => { scrolls[e] = f; },
    MutationObserver: class { observe() { /* the drawing is not watched here */ } },
    note: (text: string) => Object.assign(new Node_("p", w), { text }),
  };
  ctx.route = async () => { ctx.RUN = (ctx.RUN as number) + 1; view.replaceChildren(new Node_("h1", w)); if (page.redirect) { history.replaceState(null, "", page.redirect); delete page.redirect; } };
  const api = runInNewContext(`${PLACE_JS};({arrive,placeWatch,fieldBad,plAfter,PL})`, ctx) as { arrive(): Promise<void>; placeWatch(): void; fieldBad(f: Node_, out: Node_, words: string): void; plAfter(): void; PL: { pressed: Node_ | null; near: Node_[]; till: number } };
  api.placeWatch();
  return {
    ...api, ctx, view, body, page, w,
    y: () => ctx.scrollY as number, focus: () => w.document.activeElement!.name,
    scroll(y: number) { ctx.scrollY = y; scrolls.scroll!(); },
    async open(hash: string) { entries.splice(at + 1); entries.push({ hash, state: null }); at++; await api.arrive(); },
    async back() { at--; await api.arrive(); },
  };
}

describe("the portal's pages: place and focus", () => {
  it("the page a visit opens on takes no focus and no scroll", async () => {
    const p = world(); await p.arrive();
    expect(p.focus()).toBe("body");
  });

  it("a new step starts at the top with its heading in focus; Back returns to the place that was left", async () => {
    const p = world(); await p.arrive(); p.scroll(900);
    await p.open("#/invoices");
    expect([p.y(), p.focus()]).toEqual([0, "h1"]);
    p.scroll(300); await p.open("#/invoices/AP-1"); expect(p.y()).toBe(0);
    await p.back(); expect([p.y(), p.focus()]).toEqual([300, "h1"]);
    await p.back(); expect(p.y()).toBe(900);
  });

  it("a filter on the same page keeps the place", async () => {
    const p = world(); await p.arrive(); await p.open("#/invoices"); p.scroll(200);
    await p.open("#/invoices?f=ready"); expect(p.y()).toBe(200);
  });

  it("a page that tidies its own address stays one step, with its place", async () => {
    const p = world(); await p.arrive(); p.page.redirect = "#/connections/claude"; await p.open("#/connections?at=claude");
    expect(p.focus()).toBe("h1"); p.scroll(120); await p.open("#/settings"); await p.back(); expect(p.y()).toBe(120);
  });

  it("a button gets the focus back after its work; gone, the card's heading takes it", () => {
    const p = world(), b = new Node_("button", p.w), card = new Node_("card", p.w), h = new Node_("h1", p.w); card.kids = [h, b];
    p.PL.pressed = b; p.PL.near = [card, p.view];
    b.disabled = true; p.plAfter(); expect(p.focus()).toBe("body");
    b.disabled = false; p.plAfter(); expect(p.focus()).toBe("button");
    p.w.document.activeElement = p.body; b.isConnected = false; p.plAfter(); expect(p.focus()).toBe("h1");
    // Someone who is typing elsewhere is left alone.
    const field = new Node_("input", p.w); field.focus(); p.PL.pressed = b; p.plAfter(); expect(p.focus()).toBe("input");
  });

  it("a refused field is marked, described by the words, and in focus; typing clears it", () => {
    const p = world(), f = new Node_("input", p.w), out = new Node_("div", p.w); f.id = "start-key";
    p.fieldBad(f, out, "Paste the whole key.");
    expect([f.attrs.get("aria-invalid"), f.attrs.get("aria-describedby"), out.kids[0]!.id, p.focus()]).toEqual(["true", "start-key-bad", "start-key-bad", "input"]);
    f.on.get("input")!(); expect(f.attrs.size).toBe(0); expect(out.kids[0]!.isConnected).toBe(false);
  });
});

describe("the portal's page", () => {
  const html = consolePage("n0nce", { origin: "https://cloud.test", rpId: "cloud.test", mailDomain: "", engine: true });
  it("is not read out whole at every change; what went wrong is", () => {
    expect(html).toContain('<div class="wrap" id="view"></div>');
    expect(html).toContain("if(tone==='bad')n.setAttribute('role','alert')");
    expect(html).toContain("window.addEventListener('hashchange',arrive);");
  });
  it("the three key and code fields say their own fault beside themselves", () => {
    for (const w of ["fieldBad(k,said,si('pkey_bad'))", "fieldBad(slug,ss,t('cs.slug_rule'))", "fieldBad(k,status,words)"]) expect(html).toContain(w);
  });
  it("draws no box round a heading that only got the focus to be read out", () => {
    expect(html).toContain('[tabindex="-1"]:focus { outline: none; }');
  });
  it("small links and checkboxes take a finger", () => {
    expect(html).toMatch(/:is\(\.si-lang, a\.back[^{]*input\[type="checkbox"\]:not\(\.set-sw\)::after \{ content: ""; position: absolute; inset: -12px -8px; \}/);
  });
  it("one name for the key, and nothing opens \"Closed\"", () => {
    expect(START_WORDS.en.p1).toBe("Not set up yet"); expect(START_WORDS.nl.p1).toBe("Nog niet ingesteld");
    for (const l of ["en", "nl"] as const) for (const [k, v] of Object.entries(MESSAGES[l])) expect(String(v), k).not.toMatch(/starter key|startsleutel/i);
  });
  it("the settings say what the company's language is for: never the pages of someone who chose none", () => {
    expect(MESSAGES.en["cs.set.lang_company_d"]).toMatch(/payment terms/); expect(MESSAGES.nl["cs.set.lang_company_d"]).toMatch(/betaalgegevens/);
    expect(html).toContain("useLanguage(r.language||L.lang)");
  });
});
