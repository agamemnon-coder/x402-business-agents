// The Finder's one sum (docs/finder.md), apart from its reader so the cloud's routes hold none of the engine. Pure.

/** The euros of these findings, each counted once: what two of them both claim counts for the most one of them says. */
export function totals(found: readonly { currency: string; claims: readonly { id: string; cents: number }[] }[]): { currency: string; year: number; once: number }[] {
  const by = new Map<string, Map<string, number>>();
  for (const f of found) for (const c of f.claims) { const m = by.get(f.currency) ?? new Map<string, number>(); m.set(c.id, Math.max(m.get(c.id) ?? 0, c.cents)); by.set(f.currency, m); }
  return [...by].map(([currency, m]) => { const sum = (k: string) => [...m].filter(([id]) => id.startsWith(`${k}|`)).reduce((n, [, c]) => n + c, 0); return { currency, year: sum("y"), once: sum("o") }; }).sort((a, b) => Number(b.currency === "EUR") - Number(a.currency === "EUR") || a.currency.localeCompare(b.currency));
}
