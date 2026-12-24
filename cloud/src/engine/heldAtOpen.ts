// What an engine whose company key is not accepted (./companyKeyKept.ts) held before it opened: the stops, frozen payees
// and revoked keys of its ledger, which may be another company's. They stand in that engine, but they are not written to
// D1 under this company: they would be in its export, and the right engine, opening later, would stop on them. What a
// person does in the engine after it opened is this company's and is written. Once the key is accepted, all of it is.

/** Why this engine's ledger may not be this company's, or null (./companyKeyKept.ts); a D1 that did not say is no null. */
export type OtherLedger = () => Promise<string | null>;
export interface HeldAtOpen { ids: Set<string>; otherLedger: OtherLedger }

/** At the open: `ids`, what the ledger holds and D1 does not, held back unless the key is accepted. Asks only when there is something. */
export async function heldAtOpen(otherLedger: OtherLedger | undefined, ids: readonly string[]): Promise<HeldAtOpen | null> {
  return otherLedger && ids.length && await otherLedger() ? { ids: new Set(ids), otherLedger } : null;
}

/** Which of these ids may be written to D1 now: all but the ones held back, and those too once the key is accepted. */
export async function writable(held: HeldAtOpen | null | undefined, ids: readonly string[]): Promise<Set<string>> {
  if (held && ids.some((id) => held.ids.has(id))) {
    if (await held.otherLedger()) return new Set(ids.filter((id) => !held.ids.has(id)));
    held.ids.clear();
  }
  return new Set(ids);
}
