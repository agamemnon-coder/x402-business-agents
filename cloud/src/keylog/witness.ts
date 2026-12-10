// Each new tree head of a company's approver-key log, handed to the outside witness (docs/security/key-transparency.md).
// The witness itself is built elsewhere (branch witness-ers); this is the one place it plugs in: it registers a function
// with onKeyLogHead, and from then on every head the cloud's engines sign (cloud/src/keylog/setup.ts) is handed to it,
// after the action that signed it, before the head is anchored in D1. A witness that cosigns heads and refuses one
// that does not extend the last it saw makes a split view (one head for the guard, another for the world) visible.
//
// What a witness gets names no company: the blinded log id (src/keylog/head.ts keyLogId), the size, the root, the time,
// both signatures and the log's two public keys. Never an entry, a credential id, a person or the tenant id.
// A witness that fails is logged and the next head is handed to it as usual; the head itself is never held back.

import type { TreeHead } from "../../../src/keylog/head.js";

export interface KeyLogHeadForWitness {
  /** The signed tree head, exactly as the log stores it. */
  head: TreeHead;
  /** The log's public keys (raw, base64url), to check both signatures. */
  public_keys: { ed25519: string; ml_dsa_65: string };
}

export type KeyLogWitness = (h: KeyLogHeadForWitness) => Promise<void> | void;

/** What a witness throws when a head does not extend the last it cosigned: a split view, not an outage (P20-015). */
export class WitnessRefusedHead extends Error {}

const witnesses = new Set<KeyLogWitness>();

/** Registers a witness for every new head; answers the function that unregisters it. */
export function onKeyLogHead(w: KeyLogWitness): () => void {
  witnesses.add(w);
  return () => { witnesses.delete(w); };
}

/** Hands one head to every registered witness; answers how many took it, failed, or refused it (never throws). */
export async function publishKeyLogHead(h: KeyLogHeadForWitness): Promise<{ handed: number; failed: number; refused: number }> {
  let handed = 0, failed = 0, refused = 0;
  for (const w of [...witnesses]) {
    try { await w({ head: { ...h.head }, public_keys: { ...h.public_keys } }); handed++; } catch (e) { if (e instanceof WitnessRefusedHead) refused++; else failed++; }
  }
  return { handed, failed, refused };
}
