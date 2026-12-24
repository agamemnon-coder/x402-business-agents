// The console's `today` (review 153): the demo company's figures stand at its own last day, but leaving the demo without
// reloading the page (signing out, switching company, a passkey sign-in: each sets ME=null) must bring back the real day,
// or a real company's invoices read as overdue, or not, against the demo's calendar.
import { Script, createContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { TODAY_WORDS } from "../cloud/src/consoleToday.js";
import { scriptBlocks, scriptBody } from "./support/scriptBlocks.js";
import { ORIGIN, RP } from "./support/cloud.js";

const js = (() => {
  const html = consolePage("n", { origin: ORIGIN, rpId: RP, mailDomain: "" });
  const blocks = scriptBlocks(html).filter((b) => !/src=|type="application\/json"/.test(b.slice(0, b.indexOf(">"))));
  return blocks.map(scriptBody).join("\n");
})();

/** One top-level line of the console's script, from where `start` begins to the end of its line. */
function line(start: string): string {
  const a = js.indexOf(start);
  expect(a, start).toBeGreaterThanOrEqual(0);
  return js.slice(a, js.indexOf("\n", a));
}

/** One top-level function of it, to the line before the next statement at the margin. */
function fn(start: string): string {
  const a = js.indexOf(start);
  expect(a, start).toBeGreaterThanOrEqual(0);
  return js.slice(a, a + js.slice(a).search(/\n(?! )/));
}

describe("the console's day", () => {
  it("is the demo's last day in the demo, and the real day again once the person leaves it", async () => {
    const real = new Date().toISOString().slice(0, 10);
    const answers = [{ demo: { as_of: "2026-10-31T23:59:59Z" }, user: null }, { demo: null, user: { language: null } }];
    const ctx = createContext({ api: async () => answers.shift(), langOf: () => "en", PREF: null, L: { lang: "en" }, useLanguage: () => undefined, easyFor: () => undefined, ME: null, S: null, NL: false, nx: (x: string) => x });
    new Script(`${line("let today=")}\nvar ME=null;\n${fn("async function me(){")}\nglobalThis.me=me;globalThis.day=()=>today;globalThis.leave=()=>{ME=null};`).runInContext(ctx);
    const c = ctx as unknown as { me: () => Promise<unknown>; day: () => string; leave: () => void };
    expect(c.day()).toBe(real);
    await c.me();
    expect(c.day()).toBe("2026-10-31");
    c.leave(); // sign-out, a company switch or a passkey sign-in
    await c.me();
    expect(c.day()).toBe(real);
  });
});

// 24 Dec 2026 (the money-path review of the new Home): its one sheet read "Just paid" over a payment the bank had not settled,
// and "Every check passed" over an invoice a check had noted something about.
describe("the sheet on Home says what the ledger says", () => {
  type Node = { tag: string; cls: string; kids: unknown; attrs: Record<string, string> };
  const all = (n: unknown): string => typeof n === "string" ? n : Array.isArray(n) ? n.map(all).join(" | ") : n && typeof n === "object" ? all((n as Node).kids) : "";
  const sheet = (k: string, i: unknown) => {
    const el = (tag: string, cls: string, kids: unknown) => ({ tag, cls, kids, attrs: {} });
    const btn = { className: "btn", textContent: "Open", setAttribute: () => undefined };
    const ctx = createContext({ el, ic: (n: string) => `icon:${n}`, tdWave: () => "", ma: (c: string, a: string) => `${c} ${a}`, maI: () => "amount", nb: (x: string) => x, dday: (x: string) => x,
      td: (key: string) => (TODAY_WORDS.en as unknown as Record<string, string>)[key] ?? key, heldWhy: () => "A check noted this", heldNext: () => "", row: { querySelector: (q: string) => (q === ".td-do .btn" ? btn : null) }, i, k });
    new Script(`${line("const readyWhy=")}\n${fn("function tdSheet(")}\nglobalThis.out=tdSheet(k,i,row,null);`).runInContext(ctx);
    return all((ctx as unknown as { out: Node }).out);
  };
  const paid = { payee: "Bergtex", by: "signed", at: "2026-12-24", currency: "EUR", amount: "10.00" };

  it("a payment the bank has not settled is never called paid, and has no tick", () => {
    const sent = sheet("paid", { ...paid, settled: false });
    expect(sent).toContain(TODAY_WORDS.en.sent);
    expect(sent).not.toMatch(/\bpaid\b/i);
    expect(sent).not.toContain("icon:check");
    expect(sheet("paid", { ...paid, settled: true })).toContain(TODAY_WORDS.en.sh_paid);
  });

  it("an invoice a check noted something about is never called every check passed", () => {
    const noted = sheet("ready", { vendor: "Bergtex", id: "AP-1", findings: [{ level: "warn", code: "unusual_amount" }] });
    expect(noted).toContain("A check noted this");
    expect(noted).not.toContain(TODAY_WORDS.en.sh_ready);
    expect(sheet("ready", { vendor: "Bergtex", id: "AP-1", findings: [{ level: "info" }] })).toContain(TODAY_WORDS.en.sh_ready);
  });
});
