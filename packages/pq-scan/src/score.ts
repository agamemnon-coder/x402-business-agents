// The PQ-readiness score, 0 to 100, with one documented rule (README.md, "The score"):
//
//   1. Readiness of the public-key cryptography in use (what Shor's algorithm breaks): each such asset earns
//      post-quantum 1, hybrid 1, classical with a post-quantum algorithm of its family alongside 0.5, classical 0.
//      Key agreement, key transport and KEMs (harvest now, decrypt later) weigh 2; signatures weigh 1.
//      base = 100 x (points earned / points possible); 100 when no public-key cryptography is found.
//   2. Penalties: 10 for each asset below the policy's minimum sizes (2 when .pq-scan.json says an outside format
//      fixes it); 15 for each asset NIST IR 8547 deprecates on the report's date, 30 for each it disallows.
//   3. score = max(0, round(base - penalties)). Grade: A 90+, B 75+, C 50+, D 25+, F below.
//
// It measures what the code shows, nothing else: keys, certificates, TLS of the hosts you talk to and libraries'
// advisories are outside a source scan.

import { HNDL_PRIMITIVES } from "./policy.js";
import type { AssetReadiness, Finding } from "./readiness.js";

export interface Score {
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  rule: string;
  base: number;
  penalties: { ref: string; points: number; why: string }[];
}

export const SCORE_RULE = "purser-pq-scan.score/v1: base = 100 x weighted readiness of the public-key assets (PQ or hybrid 1, classical with PQ alongside 0.5, classical 0; key agreement/KEM weigh 2); minus 10 per asset below minimum (2 if legacy-allowed), 15 per NIST IR 8547-deprecated asset, 30 per disallowed one";

export function score(assets: readonly AssetReadiness[], findings: readonly Finding[]): Score {
  let earned = 0, possible = 0;
  for (const a of assets) {
    if (a.status === "not-affected") continue;
    const w = a.primitive && HNDL_PRIMITIVES.has(a.primitive) ? 2 : 1;
    possible += w;
    earned += w * (a.status === "classical" ? (a.pqAlongside ? 0.5 : 0) : 1);
  }
  const base = possible === 0 ? 100 : (100 * earned) / possible;
  const penalties: Score["penalties"] = [];
  for (const f of findings) {
    if (f.kind === "below-minimum") penalties.push({ ref: f.ref, points: f.severity === "low" ? 2 : 10, why: f.title });
  }
  for (const a of assets) {
    const stage = a.nistIr8547?.stage;
    if (stage === "deprecated") penalties.push({ ref: a.ref, points: 15, why: `${a.name} is deprecated under NIST IR 8547` });
    if (stage === "disallowed") penalties.push({ ref: a.ref, points: 30, why: `${a.name} is disallowed under NIST IR 8547` });
  }
  const s = Math.max(0, Math.round(base - penalties.reduce((n, p) => n + p.points, 0)));
  const grade = s >= 90 ? "A" : s >= 75 ? "B" : s >= 50 ? "C" : s >= 25 ? "D" : "F";
  return { score: s, grade, rule: SCORE_RULE, base: Math.round(base * 10) / 10, penalties };
}
