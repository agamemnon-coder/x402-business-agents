// The allowlist of approval-key models (approval.aaguids, src/policy/deviceBound.ts) as text: read, checked and compared.
// Pure (no database, no Node modules), so the rules and the loosening check (src/policy/loosens.ts) share it.

const AAGUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The allowlist, lowercased; empty: any model. */
export function aaguidList(v: string): string[] {
  return v.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
}

/** Why a value cannot be the allowlist, or null. */
export function aaguidListProblem(v: string): string | null {
  const bad = aaguidList(v).filter((x) => !AAGUID.test(x));
  return bad.length ? `not an AAGUID (8-4-4-4-12 hex digits): ${bad.slice(0, 3).join(", ")}` : null;
}

/** Whether changing the allowlist loosens it: emptied (any model), or a model added. */
export function aaguidsLoosen(from: string, to: string): boolean {
  const [a, b] = [aaguidList(from), aaguidList(to)];
  if (a.length === 0) return false;
  return b.length === 0 || b.some((x) => !a.includes(x));
}
