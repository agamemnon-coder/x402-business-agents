// The practice payment (22 Dec 2026, src/policy/practiceNow.ts): its cap, where the engine that keeps it and the generator
// that makes the invoices both read it. No imports, so the Worker's routes read it without the engine.

/** At most EUR 2,500.00 for a practice payment that goes out at once after the passkey (23 Dec 2026: the big one of a pack too). */
export const PRACTICE_NOW_MAX_CENTS = 250_000;

/**
 * The practice limit (23 Dec 2026, src/policy/practiceAlone.ts): once whoever approves in a sandbox company switches it on, code
 * pays a practice invoice Purser made itself up to EUR 500.00 without a signature, at the made-up bank only. At most this
 * many for the life of a company: enough to see it work every day of a pilot, and no more.
 */
export const PRACTICE_ALONE_LIMIT = { currency: "EUR", amount: "500.00", cents: 50_000 } as const;
export const PRACTICE_ALONE_MAX_PAYMENTS = 60;
/**
 * The free test euros a sandbox company starts with at the made-up bank, above its floor (26 Dec 2026): enough for all of
 * those payments with their fees, and for the larger ones a person signs beside them, so that none of the small ones has to
 * wait for a currency exchange. Test money: it exists nowhere else.
 */
export const PRACTICE_FREE_CENTS = 15_000_000;
