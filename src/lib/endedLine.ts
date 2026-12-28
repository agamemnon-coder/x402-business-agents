// One line of what was ended on a company's own runner (src/ops/endedKept.ts), as it travels to Purser Cloud and back
// (src/cloudsync/ended.ts, cloud/src/runnerEnded.ts): numbered per ledger, each with the hash of the one before it, so a
// line that was changed, moved or left out in between shows. Both sides hash it here. No keys, no network.
import { canonicalJson } from "./canonicalJson.js";

export const ENDED_KINDS = ["passkey", "security_key", "pq_leg", "agent", "agent_key", "agent_token", "approval", "bill"] as const;
export type EndedKind = (typeof ENDED_KINDS)[number];
export interface EndedLine { n: number; kind: EndedKind; ref: string; at: string; prev: string; hash: string }

/** The hash of a line; the first one's `prev` is the ledger's own id. */
export async function endedHash(ledger: string, l: Omit<EndedLine, "hash">): Promise<string> {
  const text = canonicalJson({ v: "purser.runner-ended/v1", ledger, n: l.n, kind: l.kind, ref: l.ref, at: l.at, prev: l.prev }, "integers");
  return [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Why these lines do not go on from `head`, or null. */
export async function endedRefusal(ledger: string, lines: readonly EndedLine[], head: { n: number; hash: string }): Promise<string | null> {
  for (const l of lines) {
    if (l.n !== head.n + 1 || l.prev !== head.hash) return `line ${l.n} does not follow line ${head.n}`;
    if (await endedHash(ledger, l) !== l.hash) return `line ${l.n} is not what its hash says`;
    head = l;
  }
  return null;
}
