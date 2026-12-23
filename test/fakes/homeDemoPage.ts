// Home's example (src/redesign/homeDemo.ts DEMO_JS), run as it is served, in a page small enough to read: only the elements
// it uses. It has no network, no passkey and no storage on purpose: a script that reached for one would throw here.
import { runInNewContext } from "node:vm";
import { DEMO_JS } from "../../src/redesign/homeDemo.js";

class El {
  children: (El | string)[] = []; attrs: Record<string, string> = {}; dataset: Record<string, string> = {}; hidden = false;
  private on: Record<string, (() => unknown)[]> = {};
  get textContent(): string { return this.children.map((c) => (typeof c === "string" ? c : c.textContent)).join(""); }
  set textContent(v: string) { this.children = [v]; }
  replaceChildren(...k: (El | string)[]) { this.children = k; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  toggleAttribute(k: string, on: boolean) { if (on) this.attrs[k] = ""; else delete this.attrs[k]; }
  addEventListener(k: string, f: () => unknown) { (this.on[k] ??= []).push(f); }
  click() { for (const f of this.on.click ?? []) f(); }
}

export interface Told { state: string; sha: string; asked?: string; signatures: string }
/** The drawing's place on the page (src/ui/plate.ts): what the page tells it, and the drawing's own word that its moment has come. */
export interface DrawingPlace { now: Told | null; told: ((n: Told) => void) | null; due: boolean; word: (() => void) | null }

/** A page with the example in view. less: less motion asked for. bare: a browser without what it needs to play. */
export function homeDemoPage(o: { less?: boolean; bare?: boolean } = {}) {
  const ids: Record<string, El> = Object.fromEntries(["d-am", "d-say", "d-seal", "d-pause"].map((i) => [i, new El()])), root = new El(), html = new El(), steps = new Map<number, () => void>(); let n = 0;
  ids["d-pause"]!.hidden = true;
  const document = { hidden: false, getElementById: (i: string) => (i === "demo" ? root : ids[i] ?? null), createElement: () => new El(), documentElement: html };
  const sees = o.bare ? {} : { matchMedia: () => ({ matches: !!o.less }), IntersectionObserver: class { constructor(private f: (seen: { isIntersecting: boolean }[]) => void) {} observe() { this.f([{ isIntersecting: true }]); } disconnect() { /* seen once */ } } };
  runInNewContext(DEMO_JS, { ...sees, document, setTimeout: (f: () => void) => { steps.set(++n, f); return n; }, clearTimeout: (i: number) => void steps.delete(i) });
  const place = (root as unknown as { seal: DrawingPlace }).seal, drawn: Told[] = place.now ? [place.now] : [];
  place.told = (t) => void drawn.push(t);
  return {
    place, drawn, document, say: () => ids["d-say"]!.textContent, amount: () => ids["d-am"]!.textContent, show: () => root.dataset.show ?? "", seal: () => ids["d-seal"]!.attrs["aria-label"] ?? "",
    /** The next step, when its pause is over; false when none is waiting. */
    next: () => { const [i, f] = [...steps][0] ?? []; if (!f) return false; steps.delete(i!); f(); return true; },
    halt: () => ids["d-pause"]!.click(), halts: () => (ids["d-pause"]!.hidden ? "" : ids["d-pause"]!.attrs["aria-label"] ?? ""), still: () => "data-still" in html.attrs,
  };
}
