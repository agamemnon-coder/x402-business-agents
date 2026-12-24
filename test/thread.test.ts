// The thread (src/ui/threadLook.ts, 24 Dec 2026): one payment, six steps, one drawing on every surface. The picture may never
// claim a step that the record does not hold: what is missing is dots, what is not known is the word "unknown", and each
// state has a shape and a word of its own, so nothing hangs on a colour.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { SEAL_JS } from "../src/ui/seal.js";
import { THREAD_CSS, THREAD_JS } from "../src/ui/threadLook.js";
import { FakeDocument, type FakeElement } from "./support/fakeDom.js";

type State = "done" | "wait" | "held" | "refused" | "bank" | "back" | "failed" | "next" | "unknown";
interface Payment { steps: State[]; by?: "you" | "alone" | null; sha?: string | null; checks?: string[] }
interface ThreadApi {
  big(el: FakeElement, p: Payment): void; tall(el: FakeElement, p: Payment): void; mini(el: FakeElement, p: Payment, label: string): void;
  steps(p: Payment, w: typeof WORDS, o?: object): FakeElement; rows(p: Payment, w: typeof WORDS, o?: object): FakeElement; tiny(sha: string | null, state: string, size: number): FakeElement;
  seal(p: Payment): string; name(p: Payment, i: number, w: typeof WORDS): string; say(p: Payment, w: typeof WORDS): string; glyph(name: string, h: number): FakeElement;
}
const WORDS = { steps: ["Invoice", "Checked", "Signed", "Paid", "Booked", "Proof"], head: "Approval", you: "You sign", alone: "In your limit", held: "Held", refused: "Refused", bank: "At the bank", unknown: "Unknown", not_yet: "Not yet", not_done: "Not done", all: "All six steps are done", steps_of: "The steps of this payment" };

const doc = new FakeDocument(), make = doc.createElement.bind(doc);
doc.createElement = (tag) => Object.assign(make(tag), { style: {} });
// The large seal is a canvas (test/seal.test.ts, test/motion-seal.test.ts); here it is enough that it was asked for.
const T = new Function("document", "matchMedia", `${SEAL_JS}; PurserSeal.seal = (el) => { el.dataset.drawn = "1"; }; ${THREAD_JS}; return PurserThread;`)(doc, () => ({ matches: false })) as ThreadApi;
const sha = createHash("sha256").update("one payment").digest("hex");
const d6 = "done done done done done done".split(" ") as State[], s = (...x: State[]) => x;
const PAY = {
  invoice: { steps: s("done", "next", "next", "next", "next", "next") },
  wait: { steps: s("done", "done", "wait", "next", "next", "next"), sha },
  held: { steps: s("done", "held", "next", "next", "next", "next") },
  stopped: { steps: s("done", "refused", "next", "next", "next", "next") },
  refused: { steps: s("done", "done", "refused", "next", "next", "next"), sha },
  signed: { steps: s("done", "done", "done", "next", "next", "next"), by: "you", sha },
  bank: { steps: s("done", "done", "done", "bank", "next", "next"), by: "you", sha },
  back: { steps: s("done", "done", "done", "back", "next", "next"), by: "you", sha },
  failed: { steps: s("done", "done", "done", "failed", "next", "next"), by: "you", sha },
  unbooked: { steps: s("done", "done", "done", "done", "next", "next"), by: "you", sha },
  paid: { steps: d6, by: "you", sha },
  alone: { steps: d6, by: "alone", sha },
  gap: { steps: s("done", "done", "unknown", "done", "done", "next"), by: null },
} satisfies Record<string, Payment>;
type Name = keyof typeof PAY;

const box = (w: number, h = 400) => { const e = doc.createElement("div"); e.clientWidth = w; e.clientHeight = h; return e; };
const cls = (e: FakeElement) => e.getAttribute("class") ?? "";
const drawn = (e: FakeElement) => e.descendants().map((x) => [cls(x), x.getAttribute("d") ?? "", x.getAttribute("transform") ?? "", x.getAttribute("r") ?? "", x.getAttribute("cx") ?? ""].join("|")).join("\n");
const big = (n: Name) => { const e = box(1000); T.big(e, PAY[n]); return e; };
const mini = (n: Name) => { const e = box(372); T.mini(e, PAY[n], "x"); return e; };
const tall = (n: Name) => { const e = T.rows(PAY[n], WORDS); e.clientHeight = 504; e.children.forEach((li, i) => { li.offsetTop = i * 84; }); T.tall(e, PAY[n]); return e; };
const has = (e: FakeElement, c: string) => e.descendants().some((x) => cls(x).split(" ").includes(c));
/** Where the dots run on a horizontal drawing: [from, to] of each piece. */
const dots = (e: FakeElement) => e.descendants().filter((x) => cls(x) === "pt-next").flatMap((x) => [...x.getAttribute("d")!.matchAll(/M([\d.-]+) [\d.]+H([\d.-]+)/g)].map((m) => [Number(m[1]), Number(m[2])] as const));
const COLS = [1, 2.5, 1.45, 1, 1, 1], mid = COLS.map((c, i) => ((COLS.slice(0, i).reduce((a, b) => a + b, 0) + c / 2) * 1000) / 7.95);

describe("the picture claims only what the record holds", () => {
  it("draws every state in a shape of its own, in each of the three forms", () => {
    for (const form of [big, tall, mini]) {
      const all = (Object.keys(PAY) as Name[]).map((n) => drawn(form(n)));
      expect(new Set(all).size, form.name).toBe(all.length);
    }
  });
  it("puts dots over each step that has not happened, and none over one that has", () => {
    for (const n of Object.keys(PAY) as Name[]) PAY[n].steps.forEach((st, i) => {
      if (i === 2) return; // the seal stands there, in its own state
      const over = dots(big(n)).some(([a, b]) => a <= mid[i]! && b >= mid[i]!);
      expect(over, `${n}, step ${i}`).toBe(st === "next" || st === "unknown");
    });
  });
  it("draws a later step that is known without filling in the one before it", () => {
    const e = big("gap");
    expect(has(e, "pt-1"), "no ink of a signature nobody recorded").toBe(false);
    expect(T.seal(PAY.gap)).toBe("unknown");
  });
  it("gives the yarn the seal's three inks only after a person's signature", () => {
    for (const form of [big, tall]) {
      for (const n of ["bank", "unbooked", "paid"] as Name[]) expect(has(form(n), "pt-3"), `${form.name} ${n}`).toBe(true);
      for (const n of ["invoice", "wait", "held", "stopped", "refused", "alone", "gap"] as Name[]) expect(has(form(n), "pt-3"), `${form.name} ${n}`).toBe(false);
    }
  });
  it("has a seal only where there was a signature: a check that refused breaks no seal", () => {
    const seals = Object.fromEntries((Object.keys(PAY) as Name[]).map((n) => [n, T.seal(PAY[n])]));
    expect(seals).toEqual({ invoice: "empty", back: "signed", failed: "signed", wait: "empty", held: "empty", stopped: "empty", refused: "broken", signed: "signed", bank: "signed", unbooked: "signed", paid: "signed", alone: "alone", gap: "unknown" });
    expect(T.seal({ steps: d6 }), "done, and nobody said by whom").toBe("unknown");
  });
  it("draws no pattern without the hash of the terms", () => {
    for (const st of ["signed", "broken"]) expect(T.tiny(null, st, 26).descendants().some((x) => x.tagName === "path"), st).toBe(false);
    expect(T.tiny(sha, "signed", 26).descendants().filter((x) => x.tagName === "path").length).toBeGreaterThan(4);
  });
  it("shows only the checks it is told of", () => {
    const e = box(1000), f = box(1000); T.big(e, PAY.wait); T.big(f, { ...PAY.wait, checks: ["checker"] });
    expect(drawn(f).length).toBeLessThan(drawn(e).length);
  });
});

describe("the meaning is always also in a word", () => {
  it("never says Signed of a payment nobody signed", () => {
    expect([T.name(PAY.alone, 2, WORDS), T.name(PAY.wait, 2, WORDS), T.name(PAY.held, 2, WORDS), T.name(PAY.gap, 2, WORDS), T.name(PAY.paid, 2, WORDS), T.name(PAY.refused, 2, WORDS)]).toEqual(["In your limit", "You sign", "Approval", "Approval", "Signed", "Refused"]);
  });
  it("says unknown of what is not known, and not yet of what has not happened: neither says unpaid", () => {
    const at = (p: Payment, i: number) => T.steps(p, WORDS).children[i]!.textContent;
    expect([at(PAY.gap, 2), at(PAY.gap, 5), at(PAY.wait, 3)]).toEqual(["ApprovalUnknown", "ProofNot yet", "PaidNot yet"]);
    expect(at({ steps: s("done", "done", "done", "unknown", "next", "next"), by: "you", sha }, 3)).toBe("PaidUnknown");
  });
  it("does not say not yet of what a refusal ended", () => {
    for (const p of [PAY.stopped, PAY.refused]) expect(T.steps(p, WORDS).children[3]!.textContent).toBe("PaidNot done");
  });
  it("shows not yet once, at the first step to come; the later ones keep the word for a screen reader", () => {
    const quiet = (e: FakeElement) => e.descendants().filter((x) => x.tagName === "span" && (cls(x) === "pt-sr" || x.className === "pt-sr")).map((x) => x.textContent);
    for (const form of [T.steps(PAY.wait, WORDS), T.rows(PAY.wait, WORDS)]) expect(quiet(form)).toEqual(["Not yet", "Not yet"]);
    expect(quiet(T.steps(PAY.stopped, WORDS))).toEqual(["Not done", "Not done", "Not done"]);
    expect(quiet(T.steps(PAY.gap, WORDS)), "unknown is always in sight").toEqual([]);
  });
  it("starts a row's line at its first step: no dots before the invoice", () => {
    for (const n of Object.keys(PAY) as Name[]) for (const [a] of dots(mini(n))) expect(a, n).toBeGreaterThan(372 / 12);
  });
  it("tells a row's drawing in one sentence", () => {
    expect(T.say(PAY.wait, WORDS)).toBe("Invoice, Checked, You sign");
    expect(T.say(PAY.held, WORDS)).toBe("Invoice, Held");
    expect(T.say(PAY.gap, WORDS)).toBe("Invoice, Checked, Approval: unknown, Paid, Booked");
    expect(T.say(PAY.alone, WORDS)).toBe("Invoice, Checked, In your limit, Paid, Booked, Proof");
    const e = box(372); T.mini(e, PAY.held, "Invoice, Held");
    expect([e.children[0]!.getAttribute("role"), e.children[0]!.getAttribute("aria-label")]).toEqual(["img", "Invoice, Held"]);
  });
  it("puts words in as text, whatever they are", () => {
    const e = T.steps(PAY.wait, WORDS, { subs: ["<img src=x onerror=alert(1)>"] });
    expect(e.children[0]!.textContent).toContain("<img src=x");
    expect(e.descendants().some((x) => x.tagName === "img")).toBe(false);
  });
});

describe("the parts a person presses", () => {
  it("are tabs with one stop, or links to the step's own address", () => {
    const tabs = T.steps(PAY.wait, WORDS, { tabs: "tr", on: 2 });
    expect(tabs.getAttribute("role")).toBe("tablist");
    expect(tabs.children.map((b) => [b.tagName, b.getAttribute("role"), b.getAttribute("aria-selected"), b.tabIndex])).toEqual([0, 1, 2, 3, 4, 5].map((i) => ["button", "tab", String(i === 2), i === 2 ? 0 : -1]));
    const links = T.steps(PAY.wait, WORDS, { href: (k: string) => "#/invoices/AP-1/" + k });
    expect(links.children.map((a) => a.href)).toEqual(["invoice", "checked", "signed", "paid", "booked", "proof"].map((k) => "#/invoices/AP-1/" + k));
  });
});

describe("it runs where the portal runs", () => {
  it("under its CSP and Trusted Types, inside a String.raw string", () => {
    expect(THREAD_JS).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|setAttribute\(["']style|\bstyle:|toString\(|url\(|eval|`|\$\{|<\/|https?:\/\/(?!www\.w3\.org)/);
    expect(THREAD_CSS).not.toMatch(/url\(|gradient|box-shadow|`|<\//);
  });
  it("takes every colour from the family", () => {
    const own = THREAD_CSS.replace(/--[\w-]+: ?[^;]+;/g, "");
    expect(own.match(/#[0-9a-f]{3,8}\b|rgba?\(/gi)).toBeNull();
    expect(THREAD_JS.match(/["']#[0-9a-f]{3,8}\b/gi)).toBeNull();
  });
  it("moves only when something happened, and only for who wants it", () => {
    const outside = THREAD_CSS.replace(/@media \(prefers-reduced-motion: no-preference\) \{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g, "");
    expect(outside).not.toMatch(/animation|transition|@keyframes/);
  });
  it("keeps a row light: under 6 kB of path in a list's drawing", () => {
    for (const n of Object.keys(PAY) as Name[]) expect(drawn(mini(n)).length, n).toBeLessThan(6000);
  });
});

describe("money that did not stay", () => {
  it("draws what came back and what did not go through each in its own way, at every size, and never as a cut: a cut is a no", () => {
    const w = { ...WORDS, back: "Came back", failed: "Did not go through" };
    const html = (p: Payment, form: "big" | "mini") => { const e = box(form === "big" ? 1100 : 300); if (form === "big") T.big(e, p); else T.mini(e, p, "x"); return e.descendants().map((n) => `${n.getAttribute("class")} ${n.getAttribute("d") ?? n.getAttribute("r")}`).filter((x) => !x.startsWith("pt-next")).join("|"); };
    for (const form of ["big", "mini"] as const) {
      const seen = [PAY.back, PAY.failed, PAY.bank, PAY.unbooked].map((p) => html(p, form));
      expect(new Set(seen).size, form).toBe(4);
      for (const x of seen) expect(x).not.toMatch(/pt-cut/);
    }
    expect([T.name(PAY.back, 3, w), T.name(PAY.failed, 3, w)]).toEqual(["Came back", "Did not go through"]);
    expect(T.steps(PAY.back, w).textContent).toContain("Not done");
  });
});
