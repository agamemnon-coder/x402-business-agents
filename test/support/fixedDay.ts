// A test whose invoices carry a printed date has a day of its own: on today's clock the product itself would one day say that a bill of
// 2 November is more than half a year old (src/ap/fraudChecks.ts), which is right, and the test would end by the calendar. Imported first,
// for its effect, before anything takes the time. The clock runs on from there; only the date is not today's.
import { afterAll, vi } from "vitest";

vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T10:00:00Z"), shouldAdvanceTime: true });
afterAll(() => { vi.useRealTimers(); });
