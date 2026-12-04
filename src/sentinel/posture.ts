// Purser Sentinel's posture record (docs/security/sentinel.md): the layer registry evaluated for a day, its two scores
// (design: built and tested; operation: switched on and verified live), the findings posture of the sensors
// (./report.ts, the weakest defence layer's score), and the drift alarms. Deterministic: the same repository on the
// same day gives the same record, byte for byte (no clock, no network: an endpoint probe only enters a run that is
// never recorded). `npm run sentinel -- --record` writes it to security/record/sentinel/<day>.json.

import { keysOverAge, killSwitchDrift, sortAlarms, staleRecords, statusDown, type Alarm, type PreviousRecord } from "./alarms.js";
import { countByStatus, evaluateRegistry, METHOD_VERSION, REGISTRY, scoresOf, STATUS_LABEL, type LayerResult, type ProbeResult, type RegistryLayer, type RegistryStatus, type Scores, type Tree } from "./registry.js";
import type { SentinelReport } from "./report.js";
import type { LayerStatus } from "./layers.js";
import type { LayerId } from "./types.js";
import { visualStatuses, type VisualStatus } from "./visuals.js";

export const POSTURE_SCHEMA = "purser.sentinel-posture/v1";
export const POSTURE_DIR = "security/record/sentinel";

export interface FindingsPosture { score: number | null; status: LayerStatus; weakest: LayerId | null; rule: string; counts: SentinelReport["counts"] }

export interface PostureRecord {
  schema: typeof POSTURE_SCHEMA;
  method: string;
  as_of: string;
  scores: Scores & { findings: FindingsPosture };
  counts: Record<RegistryStatus, number>;
  layers: LayerResult[];
  alarms: Alarm[];
  /** The day of the record status-down compared against, or null for the first. */
  previous: string | null;
  /** Whether endpoints were probed (never in a committed record). */
  probed: boolean;
  /** Each layer's status in the Purser Security visuals' words (./visuals.ts): what the visuals draw. */
  visuals: Record<string, VisualStatus>;
  note: string;
}

/** The newest dated record before `asOf` in security/record/sentinel/, or null. */
export function previousRecord(tree: Tree, asOf: string): PreviousRecord | null {
  const days = tree.list(POSTURE_DIR).map((n) => n.match(/^(\d{4}-\d{2}-\d{2})\.json$/)?.[1]).filter((d): d is string => !!d && d < asOf).sort();
  for (const day of days.reverse()) {
    const text = tree.read(`${POSTURE_DIR}/${day}.json`);
    if (text === null) continue;
    try {
      const r = JSON.parse(text) as { as_of?: unknown; layers?: { id?: unknown; status?: unknown }[] };
      const layers = (r.layers ?? []).filter((l): l is { id: string; status: RegistryStatus } => typeof l.id === "string" && typeof l.status === "string" && l.status in STATUS_LABEL);
      return { as_of: typeof r.as_of === "string" ? r.as_of : day, layers };
    } catch { continue; }
  }
  return null;
}

export interface PostureInput {
  tree: Tree;
  asOf: string;
  /** The sensors' findings report for the same day (./report.ts). */
  findings: Pick<SentinelReport, "overall" | "rule" | "counts" | "findings">;
  registry?: readonly RegistryLayer[];
  probes?: ReadonlyMap<string, ProbeResult>;
}

export function buildPosture(i: PostureInput): PostureRecord {
  const layers = evaluateRegistry(i.tree, i.asOf, i.registry ?? REGISTRY, i.probes ?? new Map());
  const prev = previousRecord(i.tree, i.asOf);
  const alarms = sortAlarms([...statusDown(layers, prev), ...killSwitchDrift(i.tree), ...keysOverAge(i.findings.findings), ...staleRecords(layers)]);
  return {
    schema: POSTURE_SCHEMA, method: METHOD_VERSION, as_of: i.asOf,
    scores: { ...scoresOf(layers), findings: { score: i.findings.overall.score, status: i.findings.overall.status, weakest: i.findings.overall.weakest, rule: i.findings.rule, counts: i.findings.counts } },
    counts: countByStatus(layers), layers, alarms, previous: prev?.as_of ?? null, probed: !!i.probes?.size, visuals: visualStatuses(layers),
    note: "Computed by code from the repository's committed records and configuration (npm run sentinel). Design: the weights of the layers built and tested (integrated or live). Operation: the weights of the layers switched on and verified live by a committed record. Integrated, not live, counts for design only. Test money only.",
  };
}

/** The record as plain text, for the terminal. */
export function formatPosture(r: PostureRecord): string {
  const f = r.scores.findings;
  const L = [
    `Purser Sentinel, ${r.as_of} (${r.method})`,
    `Design    ${String(r.scores.design).padStart(3)} / 100   built and tested (integrated or live)`,
    `Operation ${String(r.scores.operation).padStart(3)} / 100   switched on and verified live`,
    `Findings  ${String(f.score ?? "-").padStart(3)} / 100   the weakest defence layer${f.weakest ? ` (${f.weakest})` : ""}, ${f.status}`,
    `Layers: ${(["live", "integrated", "in-progress", "planned"] as const).map((s) => `${r.counts[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(", ")}${r.probed ? " (endpoints probed: not a record)" : ""}`,
    "",
  ];
  for (const l of r.layers) {
    L.push(`  ${l.name.padEnd(38)} ${STATUS_LABEL[l.status].padEnd(21)} weight ${String(l.weight).padStart(2)}  design +${l.points.design}  operation +${l.points.operation}`);
    for (const why of l.reasons) L.push(`      ${why}`);
    if (l.status !== "live") L.push(`      owner step: ${l.owner_step}`);
  }
  L.push("", r.alarms.length ? `Drift alarms (${r.alarms.length}):` : `Drift alarms: none${r.previous ? ` (compared with ${r.previous})` : " (no earlier record to compare with)"}`);
  for (const a of r.alarms) L.push(`  [${a.severity.toUpperCase()}] ${a.kind}: ${a.subject}: ${a.detail}`, `      owner step: ${a.owner_step}`);
  L.push("", "Code computes every status and score; nothing here approves, pays, rotates or switches anything on.");
  return L.join("\n");
}
