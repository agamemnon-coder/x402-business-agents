// The stop button when Purser's engine does not answer (review of 22 Dec 2026, finding 8). A network fault or a 5xx used
// to read as "no engine": the button and the red banner went away, and Settings lost the card. Now no answer is never
// kept, the last known state stays, and the button opens a card that says so and asks again. The page's own script runs
// here over a stand-in document: nothing reaches the network.
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { consolePage } from "../cloud/src/console.js";
import { SHELL_WORDS } from "../cloud/src/consoleShell.js";
import { t as words, type Key } from "../src/ui/i18n.js";

const html = consolePage("n", { origin: "https://purser.example", rpId: "purser.example", mailDomain: "", engine: true });
/** The script's text from one marker to the next: the functions as the page carries them. */
const cut = (from: string, to: string): string => {
  const a = html.indexOf(from), b = html.indexOf(to, a);
  expect(a, from).toBeGreaterThan(0);
  expect(b, to).toBeGreaterThan(a);
  return html.slice(a, b);
};
const SRC = [
  cut("const ENG={", "// The company switcher's workspace line"),
  cut("const stopOn=", "  const m=await me();const ps=") + "return Object.assign(node('div'),{id:'estop',real:true})}",
  cut("function stopBar(", "// The pilot sandbox's page"),
  cut("async function openStop()", "{const b=$('#stopbtn')"),
].join("\n");

interface Node { id: string; hidden: boolean; textContent: string; kids: unknown[]; on: string[]; onclick?: () => Promise<void>; real?: boolean; disabled?: boolean }
type Engine = { emergency_stop?: { on: boolean }; person_stop?: { by: string | null; at: string } | null } | null;
interface Page {
  ENG: { down: boolean; last: Engine }; engineStatus(): Promise<Engine>; engineStale(): void; engineLook(): void; openStop(): Promise<void>; stopBar(st: Engine): void;
}
class Expired extends Error {}
const later = () => new Promise((r) => setImmediate(r));
const answer = (status: number) => Object.assign(new Error("no"), { status });

function page(nl = false) {
  const button = { id: "stopbtn", hidden: true, textContent: "" } as Node, bar = { id: "stopbar", hidden: true } as Node;
  const shown: Node[] = [], timers: { f: () => void; ms: number }[] = [], chips: boolean[] = [];
  let next: () => Promise<Engine> = () => Promise.reject(new TypeError("Failed to fetch"));
  let asked = 0;
  const bg: boolean[] = [];
  const node = (tag: string, _c?: string, kids?: unknown): Node => {
    const n = { id: "", hidden: false, kids: [kids].flat(), on: [] as string[], textContent: typeof kids === "string" ? kids : "" } as Node;
    const swap = (x: Node) => { const d = shown[0]; if (d) d.kids = d.kids.map((k) => (k === n ? x : k)); };
    return Object.assign(n, {
      tag, classList: { toggle: () => {} }, setAttribute: () => {}, append: (...k: unknown[]) => n.kids.push(...k), querySelector: () => null, replaceWith: swap,
      closest: () => null, remove: () => { shown.length = 0; }, close: () => { shown.length = 0; }, showModal: () => { shown.push(n); },
    });
  };
  const S = { token: "t1" } as { token: string; guest?: boolean };
  const w = SHELL_WORDS[nl ? "nl" : "en"] as Record<string, string>;
  const ctx = {
    CFG: { engine: true }, S, Expired, addEventListener: () => {}, removeEventListener: () => {}, sw: (k: string) => w[k] ?? `?${k}`, t: (k: string) => k, setTimeout: (f: () => void, ms: number) => { timers.push({ f, ms }); return timers.length; }, clearTimeout: () => {},
    api: (_: string, o?: { bg?: boolean }) => { asked++; bg.push(!!o?.bg); return next(); }, engineChip: (on: boolean) => { chips.push(on); }, el: node, btn: (s: string) => node("button", "", s), settingsRow: (...k: unknown[]) => node("div", "", k),
    node, $: (q: string) => (q === "#stopbar" ? bar : q === "#stopdlg" ? (shown[0] ?? null) : null),
    document: { querySelectorAll: () => [Object.assign(button, { classList: { toggle: (_: string, on: boolean) => { button.on = on ? ["is-on"] : []; } } })], body: { append: () => {} } },
  };
  const P = runInNewContext(`${SRC};({ENG,engineStatus,engineStale,engineLook,openStop,stopBar})`, ctx) as Page;
  const texts = (n: unknown): string => (n && typeof n === "object" ? [(n as Node).textContent, ...((n as Node).kids ?? []).map((k) => (typeof k === "string" ? "" : texts(k)))].join(" ") : "");
  return { P, S, button, bar, shown, timers, chips, asks: () => asked, bg, gives: (f: () => Promise<Engine>) => { next = f; }, said: () => texts(shown[0]), find: (id: string): Node => {
    const look = (n: unknown): Node | null => { if (!n || typeof n !== "object") return null; if ((n as Node).id === id) return n as Node; for (const k of (n as Node).kids ?? []) { const x = look(k); if (x) return x; } return null; };
    return look(shown[0])!;
  } };
}
const RUNS = { emergency_stop: { on: false } }, STOPPED = { emergency_stop: { on: true } };
/** The stop of a person with the button (src/policy/personStop.ts), not the CFO's signed one. */
const PERSON = { emergency_stop: { on: false }, person_stop: { by: "karin", at: "2026-12-22T09:00:00Z" } };

describe("the stop button while the engine does not answer", () => {
  for (const [what, fault] of [["the network fails", () => Promise.reject(new TypeError("Failed to fetch"))], ["the server answers 503", () => Promise.reject(answer(503))]] as const) {
    it(`${what}: the button stays, and it asks again by itself until there is an answer`, async () => {
      const x = page();
      x.gives(fault);
      x.P.engineLook();
      await later();
      expect(x.button.hidden).toBe(false);
      expect(x.button.textContent).toBe("Stop all payments");
      expect(x.bar.hidden).toBe(true);
      expect(x.timers.map((t) => t.ms)).toEqual([5000]);
      // The failure is not kept: the next look asks the engine, not the memory of the page.
      x.gives(() => Promise.resolve(STOPPED));
      x.timers[0]!.f();
      await later();
      expect(x.asks()).toBe(2);
      // Its own question does not count as the person being there (the session's idle end).
      expect(x.bg).toEqual([false, true]);
      expect(x.button.textContent).toBe("Payments are stopped");
      expect(x.bar.hidden).toBe(false);
      expect(x.timers).toHaveLength(1);
    });
  }

  for (const [whose, stopped] of [["the CFO's", STOPPED], ["a person's", PERSON]] as const) it(`keeps the banner of ${whose} stop it knows of, and never says stopped when it does not know`, async () => {
    const x = page();
    x.gives(() => Promise.resolve(stopped));
    x.P.engineLook();
    await later();
    expect(x.bar.hidden).toBe(false);
    x.gives(() => Promise.reject(answer(502)));
    x.P.engineStale();
    x.P.engineLook();
    await later();
    expect(x.bar.hidden).toBe(false);
    expect(x.button.textContent).toBe("Payments are stopped");
    // Another session: what the last one knew is not this company's.
    x.S.token = "t2";
    x.P.engineLook();
    await later();
    expect(x.bar.hidden).toBe(true);
    expect(x.button.hidden).toBe(false);
    expect(x.button.textContent).toBe("Stop all payments");
  });

  it("no engine, no right to it or a guest: no button, and nothing asks again", async () => {
    for (const status of [403, 404]) {
      const x = page();
      x.gives(() => Promise.reject(answer(status)));
      x.P.engineLook();
      await later();
      expect(x.button.hidden, String(status)).toBe(true);
      expect(x.timers).toHaveLength(0);
    }
    const g = page();
    g.S.guest = true;
    g.P.engineLook();
    await later();
    expect(g.button.hidden).toBe(true);
    expect(g.asks()).toBe(0);
  });

  it("pressed without an answer it says so, in English and Dutch, and its button brings the real card", async () => {
    for (const nl of [false, true]) {
      const x = page(nl);
      await x.P.openStop();
      expect(x.shown).toHaveLength(1);
      expect(x.said()).toContain(nl ? "Purser gaf geen antwoord" : "Purser did not answer");
      expect(x.said()).not.toMatch(/Payments are stopped|Betalingen zijn gestopt/);
      await x.find("estop-again").onclick!();
      expect(x.said()).toContain(nl ? "Purser gaf geen antwoord" : "Purser did not answer");
      x.gives(() => Promise.resolve(RUNS));
      await x.find("estop-again").onclick!();
      expect(x.find("estop").real).toBe(true);
    }
  });

  it("an engine that hangs opens the same card after 8 seconds", async () => {
    const x = page();
    x.gives(() => new Promise(() => {}));
    const open = x.P.openStop();
    await later();
    expect(x.shown).toHaveLength(0);
    x.timers.find((t) => t.ms === 8000)!.f();
    await open;
    expect(x.said()).toContain("Purser did not answer");
  });

  it("Try again gives up after the same 8 seconds, so its button is never left dead", async () => {
    const x = page();
    await x.P.openStop();
    x.gives(() => new Promise(() => {}));
    const again = x.find("estop-again").onclick!();
    await later();
    x.timers.filter((t) => t.ms === 8000).at(-1)!.f();
    await again;
    expect(x.said()).toContain("Purser did not answer");
    expect(x.find("estop-again").disabled).toBeFalsy();
  });

  it("the demo's guest in the same tab sees nothing of the company before: no banner, no question", async () => {
    const x = page();
    x.gives(() => Promise.resolve(STOPPED));
    x.P.engineLook();
    await later();
    x.gives(() => Promise.reject(answer(502)));
    x.P.engineStale();
    x.P.engineLook();
    await later();
    expect(x.bar.hidden).toBe(false);
    x.S.token = "demo";
    x.S.guest = true;
    const asked = x.asks(), waiting = x.timers.length;
    x.P.engineLook();
    await later();
    expect([x.bar.hidden, x.button.hidden]).toEqual([true, true]);
    expect([x.asks(), x.timers.length]).toEqual([asked, waiting]);
  });
});

// Stopping works at once with the session, starting again only with the passkey (src/policy/personStop.ts).
// The review of this branch: right after a stop or a signed start the card may not say "nothing was changed", and it says
// "on" or "lifted" only when the engine reads so, or approved it and ran it. The card's own code, from its first line to its last.
describe("a stop, or a start signed, while the engine then falls silent", () => {
  const CARD = [
    cut("const ENG={", "// The company switcher's workspace line"),
    cut("const stopOn=", "// The platform freeze ("),
    cut("function stopBar(", "// The pilot sandbox's page"),
    cut("function stopSync(", "{const b=$('#stopbtn')"),
  ].join("\n");
  type N = Node & { tag: string; cls: string };
  const RAN = { status: "approved", message: "approved", settled: { error: null } };

  const state = (on: boolean, person: boolean) => ({ emergency_stop: { on: on && !person, since: null }, person_stop: on && person ? { by: "karin", at: "2026-12-22T09:00:00Z", sent: 0, files: 0 } : null, my_passkey: { credential_id: "k" } });

  function card(nl: boolean, on: boolean, person: boolean, o: { approve: () => Promise<unknown>; after: () => Promise<unknown> }) {
    const lang = nl ? "nl" : "en", w = SHELL_WORDS[lang] as Record<string, string>;
    const node = (tag: string, cls = "", kids: unknown = []): N => {
      const n = { tag, cls, id: "", hidden: false, on: [], kids: [kids].flat() } as unknown as N;
      return Object.assign(n, { setAttribute: () => {}, focus: () => {}, append: (...k: unknown[]) => n.kids.push(...k), replaceChildren: (...k: unknown[]) => { n.kids = k; }, querySelector: () => null,
        closest: () => null, remove: () => {}, replaceWith: (x: N) => { shown = x; } });
    };
    let shown: N;
    let engine: () => Promise<unknown> = () => Promise.resolve(state(on, person));
    const signedCalls: string[] = [];
    const bar = { hidden: true };
    const ctx = {
      CFG: { engine: true, rpId: "purser.example" }, S: { token: "t1" }, Expired, sw: (k: string) => w[k] ?? `?${k}`, t: (k: string, v?: Record<string, string>) => words(lang, k as Key, v), stamp: String,
      el: node, btn: (s: string, cls: string) => node("button", cls, s), note: (s: string, cls = "") => node("p", `note ${cls}`, s), settingsRow: (...k: unknown[]) => node("div", "row", k.flat()),
      me: () => Promise.resolve({ kind: "session", scopes: ["approve"] }), engineChip: () => {}, setTimeout: () => 0, clearTimeout: () => {},
      api: () => engine(), engineCall: (path: string, r?: { body?: { on?: boolean } }) => { signedCalls.push(path); if (!path.endsWith("/approve") && r?.body?.on !== true) return Promise.resolve({ proposal: { id: "P-1", challenge: "c" } }); engine = o.after; return o.approve(); },
      navigator: { credentials: { get: () => Promise.resolve({}) } }, fromB64u: () => new Uint8Array(1), myAllow: () => [], pqExt: () => ({}), approvalBody: () => Promise.resolve({}),
      $: () => bar, document: { querySelectorAll: () => [] },
    };
    const P = runInNewContext(`${CARD};({stopCard})`, ctx) as { stopCard(): Promise<N> };
    const texts = (n: unknown): string => (typeof n === "string" ? n : n && typeof n === "object" && !(n as N).hidden ? (n as N).kids.map(texts).join(" ") : "");
    const find = (n: unknown, id: string): N | null => { if (!n || typeof n !== "object") return null; if ((n as N).id === id) return n as N; for (const k of (n as N).kids) { const x = find(k, id); if (x) return x; } return null; };
    return { bar, calls: signedCalls, sign: async () => { shown = await P.stopCard(); await find(shown, "estop-yes")!.onclick!(); return texts(shown); }, again: async (f: () => Promise<unknown>) => { engine = f; await find(shown, "estop-again")!.onclick!(); return texts(shown); } };
  }
  const silent = () => Promise.reject(new TypeError("Failed to fetch"));
  const reads = (on: boolean) => () => Promise.resolve(state(on, true));
  const UNCHANGED = /nothing was changed|niets veranderd/i;

  for (const nl of [false, true]) for (const [on, person] of [[false, false], [true, false], [true, true]] as const) {
    const lang = nl ? "nl" : "en", done = words(lang, on ? "cs.stop.done_off" : "cs.stop.done_on"), lost = SHELL_WORDS[lang].stop_lost, what = `${on ? `start again after ${person ? "a person's" : "the CFO's"} stop` : "stop"} (${lang})`;

    it(`${what}: approved, then no answer: says what was signed, never that nothing changed`, async () => {
      const x = card(nl, on, person, { approve: () => Promise.resolve(RAN), after: silent });
      const said = await x.sign();
      expect(said).toContain(done);
      expect(said).toContain(SHELL_WORDS[lang].stop_again);
      expect(said).not.toMatch(UNCHANGED);
      expect(said).not.toContain(lost);
      expect(x.bar.hidden).toBe(on);
      expect(x.calls).toEqual(on ? [person ? "/v1/engine/payment-stop" : "/v1/engine/emergency-stop", "/v1/engine/proposals/P-1/approve"] : ["/v1/engine/payment-stop"]);
      // Asked again and still silent: the same words, not the general card.
      expect(await x.again(silent)).toContain(done);
      expect(await x.again(reads(!on))).toContain(words(lang, on ? "cs.stop.is_off" : "cs.stop.is_on"));
    });

    it(`${what}: the approval itself got no answer: what the engine then reads decides`, async () => {
      expect(await card(nl, on, person, { approve: silent, after: reads(!on) }).sign()).toContain(done);
      const not = await card(nl, on, person, { approve: silent, after: reads(on) }).sign();
      expect(not).not.toContain(done);
      expect(not).toContain("Failed to fetch");
      const dark = await card(nl, on, person, { approve: silent, after: silent }).sign();
      expect(dark).toContain(lost);
      expect(dark).not.toContain(done);
      expect(dark).not.toMatch(UNCHANGED);
    });

    if (on) it(`${what}: approved but it did not run: never told as done`, async () => {
      const failed = () => Promise.resolve({ ...RAN, settled: { error: "the policy change did not run" } });
      for (const after of [silent, reads(on)]) expect(await card(nl, on, person, { approve: failed, after }).sign()).not.toContain(done);
    });
  }
});
