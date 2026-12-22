// One source of truth for the Purser Security visuals (scripts/security-visuals/status.ts, the trust architecture, the
// globe and the layer cards): a statement a visual draws about a layer Sentinel's registry holds takes its status from
// Sentinel's posture record, never from a hand-set value. The visuals' four words map one to one onto the registry's:
//   live -> live, integrated (integrated, not live) -> integrated, progress (in progress) -> in-progress, planned -> planned.
// VISUAL_LINKS names, by the visual layer's id and the statement's opening words, which statement is which registry
// layer; applySentinel overwrites their statuses, and visualDisagreements lists any statement that still differs (held
// at zero by test/sentinel-registry.test.ts whenever the visuals are in the tree).

import type { RegistryStatus } from "./registry.js";

export type VisualStatus = "live" | "integrated" | "progress" | "planned";
export const TO_VISUAL: Readonly<Record<RegistryStatus, VisualStatus>> = { live: "live", integrated: "integrated", "in-progress": "progress", planned: "planned" };

export interface VisualLink { layer: string; startsWith: string; registry: string }

/** The visuals' statements about registry layers (scripts/security-visuals/status.ts, 4 Dec 2026). */
export const VISUAL_LINKS: readonly VisualLink[] = [
  { layer: "guard", startsWith: "Re-checks terms hash, signature and window", registry: "money-path" },
  { layer: "guard", startsWith: "Formally modelled", registry: "formal-model" },
  { layer: "guard", startsWith: "Never pays twice", registry: "money-path" },
  { layer: "cfo", startsWith: "WebAuthn passkey (Face ID) over the exact terms", registry: "passkey-approval" },
  { layer: "cfo", startsWith: "Hybrid PQ passkey", registry: "hybrid-passkeys" },
  { layer: "notary", startsWith: "N1 Windows VPS", registry: "notaries" },
  { layer: "notary", startsWith: "N3 offline recovery notary", registry: "notaries" },
  { layer: "transparency", startsWith: "Anchor head of committed records in Sigstore Rekor", registry: "anchoring" },
  { layer: "transparency", startsWith: "Approver-key transparency log", registry: "key-transparency" },
  { layer: "code", startsWith: "Signed manifests of the code that is deployed", registry: "code-transparency" },
  { layer: "rails", startsWith: "X25519MLKEM768 into Purser's workers.dev hosts", registry: "pq-tls" },
];

/** The shape the visuals hold (a subset of status.ts's Layer). */
export interface VisualLayer { id: string; items: { text: string; status: string }[] }

const linkOf = (layer: string, text: string) => VISUAL_LINKS.find((k) => k.layer === layer && text.startsWith(k.startsWith));

/** Each visual statement linked to a registry layer whose status differs from Sentinel's. */
export function visualDisagreements(visual: readonly VisualLayer[], sentinel: ReadonlyMap<string, RegistryStatus>): { layer: string; text: string; visual: string; sentinel: VisualStatus | "absent" }[] {
  const out: { layer: string; text: string; visual: string; sentinel: VisualStatus | "absent" }[] = [];
  for (const l of visual) for (const it of l.items) {
    const link = linkOf(l.id, it.text);
    if (!link) continue;
    const s = sentinel.get(link.registry);
    if (!s || TO_VISUAL[s] !== it.status) out.push({ layer: l.id, text: it.text, visual: it.status, sentinel: s ? TO_VISUAL[s] : "absent" });
  }
  return out;
}

/** The visuals with every linked statement's status taken from Sentinel: what status.ts draws from. */
export function applySentinel<T extends VisualLayer>(visual: readonly T[], sentinel: ReadonlyMap<string, RegistryStatus>): T[] {
  return visual.map((l) => ({ ...l, items: l.items.map((it) => {
    const link = linkOf(l.id, it.text);
    const s = link ? sentinel.get(link.registry) : undefined;
    return s ? { ...it, status: TO_VISUAL[s] } : it;
  }) }));
}

/** The statuses the posture record publishes for the visuals, by registry id. */
export const visualStatuses = (layers: readonly { id: string; status: RegistryStatus }[]): Record<string, VisualStatus> =>
  Object.fromEntries(layers.map((l) => [l.id, TO_VISUAL[l.status]]));
