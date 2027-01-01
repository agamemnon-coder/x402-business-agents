// The frames of a short film without sound, taken while a browser check walks through the real pages: what the screen shows,
// where the hand goes and what it presses. Without a folder it takes none and only moves the page. scripts/film/walk.ts makes
// the film of them. Every frame is the page itself; nothing in it is drawn afterwards but the hand and the words beside it.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator, Page } from "playwright";

export interface Shot { part: string; img: string; /** Seconds it stands. */ hold: number; /** Where the hand is at its end, in the page's own pixels; it presses there. */ to?: [number, number] }
export interface Reel { still(part: string, hold?: number): Promise<void>; scroll(selector: string, block?: "start" | "center"): Promise<void>; press(what: string | Locator): Promise<void>; close(): Promise<void> }

export function film(page: Page, dir: string): Reel {
  const shots: Shot[] = []; let n = 0, part = "";
  if (dir) mkdirSync(dir, { recursive: true });
  const take = async (hold: number, to?: [number, number]): Promise<void> => { if (!dir) return; const img = `f-${String(++n).padStart(3, "0")}.png`; await page.screenshot({ path: join(dir, img) }); shots.push({ part, img, hold, ...(to ? { to } : {}) }); };
  return {
    still: async (name, hold = 0.9) => { part = name; await take(hold); },
    scroll: async (selector, block = "start") => {
      const goal = await page.locator(selector).first().evaluate((e, b) => { const r = e.getBoundingClientRect(), y = b === "center" ? r.top + r.height / 2 - innerHeight / 2 : r.top - 92; return Math.max(0, Math.min(document.documentElement.scrollHeight - innerHeight, scrollY + y)); }, block);
      const from = await page.evaluate(() => scrollY), steps = dir ? Math.min(26, Math.max(1, Math.round(Math.abs(goal - from) / 26))) : 1;
      for (let i = 1; i <= steps; i++) { const t = i / steps, ease = t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2; await page.evaluate((y) => { scrollTo(0, y); }, from + (goal - from) * ease); await page.waitForTimeout(dir ? 30 : 150); if (steps > 1) await take(1 / 30); }
      await take(0.9);
    },
    press: async (what) => {
      const l = typeof what === "string" ? page.locator(what).first() : what; await l.scrollIntoViewIfNeeded(); if (!dir) return; await page.waitForTimeout(120);
      const b = await l.boundingBox(); await take(0.75, b ? [b.x + Math.min(b.width / 2, 190), b.y + b.height / 2] : undefined);
    },
    close: async () => { if (dir) writeFileSync(join(dir, "reel.json"), JSON.stringify({ size: page.viewportSize(), shots }, null, 1)); },
  };
}
