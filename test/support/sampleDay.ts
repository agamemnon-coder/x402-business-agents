// The tray's sample invoices (src/engine/tryWorld.ts) carry fixed dates of November 2026 to January 2027, and the engine
// under a test cloud reads the machine's clock. A test that holds what the engine says of a sample runs on a day those
// dates are current, or it fails by itself once they pass (24 December 2026: the suite run with the clock in 2027).
import { afterAll, beforeAll, vi } from "vitest";

/** The day the samples are held on: 14 December 2026, after every sample's invoice date and before every due date. */
export const SAMPLE_DAY = new Date("2026-12-14T12:00:00Z");

/** Call at the top of a test file, before its other hooks: the clock starts at `day` and runs on from there. */
export function onSampleDay(day: Date = SAMPLE_DAY): void {
  beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(day); });
  afterAll(() => { vi.useRealTimers(); });
}
