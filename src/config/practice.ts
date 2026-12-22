// The practice payment (22 Dec 2026, src/policy/practiceNow.ts): its cap, where the engine that keeps it and the generator
// that makes the invoices both read it. No imports, so the Worker's routes read it without the engine.

/** At most EUR 500.00 for a practice payment that goes out at once. */
export const PRACTICE_NOW_MAX_CENTS = 50_000;
