// The Overview's widgets and personalisation (11 Dec, cloud/src/consoleOverviewPlus.ts wg*): the person's order and
// hidden widgets are kept in this browser only, per company and person; untouched, the widgets they open most move up,
// with the invoices to act on never below second; a broken or foreign value in storage is ignored, never trusted; an
// API key's session (no person) arranges nothing.
import { describe, expect, it } from "vitest";
import { OVERVIEW_PLUS_JS } from "../cloud/src/consoleOverviewPlus.js";

const src = OVERVIEW_PLUS_JS.slice(OVERVIEW_PLUS_JS.indexOf("const WG_IDS="), OVERVIEW_PLUS_JS.indexOf("function wgMount("));
function load(store: Record<string, string> = {}) {
  const localStorage = { getItem: (k: string) => store[k] ?? null, setItem: (k: string, v: string) => { store[k] = v; } };
  const f = new Function("localStorage", `${src}; return { WG_IDS, wgKey, wgState, wgUse, wgOrder };`);
  return { ...(f(localStorage) as { WG_IDS: string[]; wgKey: (m: unknown) => string | null; wgState: (m: unknown) => { order: string[] | null; hidden: string[]; uses: Record<string, number>; size: Record<string, string> }; wgUse: (m: unknown, w: string) => void; wgOrder: (s: unknown) => string[] }), store };
}
const ME = { tenant: { id: "t_abc" }, user: { id: "u_1" } };

describe("Overview widgets", () => {
  it("are kept per company and person; a key's session (no person) arranges nothing", () => {
    const w = load();
    expect(w.wgKey(ME)).toBe("purser.cloud.wg.t_abc.u_1");
    expect(w.wgKey({ tenant: { id: "t_abc" } })).toBeNull();
    w.wgUse({ tenant: { id: "t_abc" } }, "w:money");
    expect(Object.keys(w.store)).toEqual([]);
  });

  it("untouched, the default order; then what the person opens most rises, the work never below second", () => {
    const w = load();
    // 12 Dec 2026: the passports and post-quantum figures are a widget of their own, under the key figures.
    expect(w.wgOrder(w.wgState(ME))).toEqual(["work", "figures", "trust", "arch", "money", "activity", "flow", "more"]);
    for (let i = 0; i < 5; i++) w.wgUse(ME, "w:flow");
    for (let i = 0; i < 3; i++) w.wgUse(ME, "w:money");
    expect(w.wgOrder(w.wgState(ME)).slice(0, 3)).toEqual(["flow", "work", "money"]);
  });

  it("the person's own order wins, and unknown widget ids or broken values in storage are ignored", () => {
    const w = load({ "purser.cloud.wg.t_abc.u_1": JSON.stringify({ order: ["more", "evil", "work"], hidden: ["figures", "<img>"], uses: { "w:money": 2, "__proto__": 9, "w:flow": "x" } }) });
    const s = w.wgState(ME);
    expect(s.order).toEqual(["more", "work"]);
    expect(s.hidden).toEqual(["figures"]);
    expect(s.uses).toEqual({ "w:money": 2 });
    expect(s.size).toEqual({});
    const sized = load({ "purser.cloud.wg.t_abc.u_1": JSON.stringify({ size: { work: "s", money: "l", flow: "xxl", evil: "s" } }) });
    expect(sized.wgState(ME).size).toEqual({ work: "s", money: "l" });
    expect(w.wgOrder(s)).toEqual(["more", "work", "figures", "trust", "arch", "money", "activity", "flow"]);
    const broken = load({ "purser.cloud.wg.t_abc.u_1": "{not json" });
    // 11 Dec 2026 (the owner: "how money moves twice"): with nothing stored, the invoices' flow starts hidden.
    expect(broken.wgState(ME)).toEqual({ order: null, hidden: ["flow"], uses: {}, size: {} });
  });
});
