// The CFO's window for structuring (salami) detection (src/policy/structuring.ts), in a module with no imports, so the
// rules (src/policy/rules.ts) and what loosens them (src/policy/loosens.ts) read it without importing the check.

export const STRUCTURING_KEY = "ap.structuring_hours";
/** 72 hours: three days, long enough to add up parts sent a day or two apart, short of a supplier's weekly bill. */
export const STRUCTURING_HOURS_DEFAULT = "72";
export const STRUCTURING_HOURS_CHOICES = ["24", "48", "72", "168", "336", "720"];

/** A shorter window, or one that cannot be read, loosens (fewer payments are added up); a longer one tightens. */
export function structuringLoosens(from: string, to: string): boolean {
  const ok = (v: string) => STRUCTURING_HOURS_CHOICES.includes(v);
  const f = ok(from) ? Number(from) : Number(STRUCTURING_HOURS_DEFAULT);
  return !ok(to) || Number(to) < f;
}
