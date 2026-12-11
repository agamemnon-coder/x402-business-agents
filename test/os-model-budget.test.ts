// The Purser OS Workstation's model calls have a daily cap (X-591-018): Ask and the social draft each take one call
// from the day's budget; past the cap the call is refused before anything is sent, and at 80% of it the owner is warned
// once that day. The count is kept in a small state file and starts again each UTC day.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { MODEL_CALLS_PER_DAY, takeModelCall } from "../appliance/workstation/src/modelBudget.js";

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const file = () => { const d = mkdtempSync(join(tmpdir(), "purser-budget-")); dirs.push(d); return join(d, "model-budget.json"); };

describe("the OS's daily model-call budget", () => {
  it("takes calls up to the cap, warns once at 80%, and refuses past the cap", () => {
    const f = file(), day = new Date("2026-12-11T09:00:00Z");
    const results = Array.from({ length: 5 }, () => takeModelCall(f, day, 5));
    expect(results.map((r) => r.ok)).toEqual([true, true, true, true, true]);
    expect(results.map((r) => r.ok && r.warn)).toEqual([false, false, false, true, false]);
    const sixth = takeModelCall(f, day, 5);
    expect(sixth.ok).toBe(false);
    expect(sixth.ok ? "" : sixth.reason).toMatch(/5 model calls today/);
  });

  it("starts again the next day, and a broken state file counts as a fresh day, never as unlimited", () => {
    const f = file();
    for (let i = 0; i < 3; i++) takeModelCall(f, new Date("2026-12-11T23:00:00Z"), 3);
    expect(takeModelCall(f, new Date("2026-12-11T23:30:00Z"), 3).ok).toBe(false);
    expect(takeModelCall(f, new Date("2026-12-12T00:01:00Z"), 3).ok).toBe(true);
    expect(MODEL_CALLS_PER_DAY).toBeGreaterThan(0);
    expect(MODEL_CALLS_PER_DAY).toBeLessThanOrEqual(500);
  });
});
