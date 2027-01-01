// The clock of a test that runs on the real time, set to another moment to see whether it holds there: CLOCK_AT=2027-01-01T03:16:30Z. It goes on
// from then. Imported before anything that reads the time. `CLOCK_AHEAD_MS`: for a process the test starts (./azureStandIn.cjs WORLD_AHEAD_MS).
const at = process.env["CLOCK_AT"], Real = Date;
if (at !== undefined && Number.isNaN(Real.parse(at))) throw new Error("CLOCK_AT is no moment");
export const CLOCK_AHEAD_MS = at === undefined ? 0 : Real.parse(at) - Real.now();
if (CLOCK_AHEAD_MS) globalThis.Date = class extends Real { constructor(...a: unknown[]) { if (a.length) super(...a as [number]); else super(Real.now() + CLOCK_AHEAD_MS); } static override now(): number { return Real.now() + CLOCK_AHEAD_MS; } } as DateConstructor;
