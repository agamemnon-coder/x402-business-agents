// The brain's command centre stays alive (appliance/workstation/ui/brain-command.js): its loop keeps running when its
// first frames come before the page attaches the canvas (the gauge once stayed at 0 for good), the sweep turns by the
// clock, a live read moves the figures to the new values and marks what changed. Run on a stand-in canvas.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";

const UI = join(import.meta.dirname, "../appliance/workstation/ui");
const data = (level: number, weak: number, feed: { who: string; at: string; text: string; level: string }[] = []) => ({
  sentence: "Sample posture.", threat: { level, posture: "elevated", why: ["11 high"] },
  sectors: [{ label: "Money path", weak: 3, worst: "high" }, { label: "Keys", weak: 1, worst: null }],
  blips: [{ id: "b1", angle: 1, r: 0.5, severity: "high", title: "A weak spot", at: "docs/x.md" }],
  tiles: [{ label: "Weak spots", value: weak, of: null, says: "from the records", level: "warn" }, { label: "Notes current", value: 40, of: 50, says: "current", level: "ok" }],
  pulse: [{ day: "2026-12-01", learned: 1, changed: 0 }], gates: [{ label: "One cent changed: refused", fn: "beginExecution" }], feed,
});
function stage() {
  const texts: string[] = [], frames: ((t: number) => void)[] = [];
  const ctx = new Proxy({}, { get: (_t, k) => k === "measureText" ? (s: string) => ({ width: String(s).length * 6 }) : k === "fillText" ? (s: string) => { texts.push(String(s)); } : typeof k === "string" && /^create/.test(k) ? () => ({ addColorStop: () => undefined }) : () => undefined, set: () => true });
  const canvas = { isConnected: false, width: 0, height: 0, style: {}, getContext: () => ctx, getBoundingClientRect: () => ({ width: 1400, height: 800, left: 0, top: 0 }), addEventListener: () => undefined };
  const win: Record<string, unknown> = { devicePixelRatio: 1 };
  runInNewContext(readFileSync(join(UI, "brain-command.js"), "utf8"), { window: win, requestAnimationFrame: (f: (t: number) => void) => { frames.push(f); return frames.length; }, cancelAnimationFrame: () => undefined });
  const engine = (win.PurserBrainCommand as { create: (c: unknown, o: unknown) => { set: (d: unknown) => void; update: (d: unknown) => void } }).create(canvas, { reduced: false });
  let now = 0;
  const run = (ms: number) => { for (const end = now + ms; now < end;) { now += 1000 / 120; const f = frames.shift(); if (!f) break; texts.length = 0; f(now); } };
  return { canvas, engine, texts, run, frames };
}

describe("the brain's command centre, live", () => {
  it("frames before the canvas is attached do not stop it: the gauge reaches the level once it is on the page", () => {
    const s = stage();
    s.engine.set(data(35, 110));
    s.run(200);
    expect(s.frames.length).toBe(1);
    s.canvas.isConnected = true;
    s.run(3000);
    expect(s.texts).toContain("35");
    expect(s.texts).toContain("110");
    s.canvas.isConnected = false;
    s.run(100);
    expect(s.frames.length).toBe(0);
  });
  it("a live read eases the figures to the new values and shows the difference for a moment; a new feed line is marked", () => {
    const s = stage();
    s.canvas.isConnected = true;
    s.engine.set(data(35, 110));
    s.run(3000);
    s.engine.update(data(40, 112, [{ who: "Guard", at: "2026-12-12T13:00", text: "a pass", level: "ok" }]));
    s.run(100);
    expect(s.texts).toContain("+2");
    s.run(3000);
    expect(s.texts).toContain("40");
    expect(s.texts).toContain("112");
    expect(s.texts).not.toContain("+2");
    expect(s.texts.some((t) => t.startsWith("Guard"))).toBe(true);
  });
});
