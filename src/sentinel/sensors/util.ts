// What every sensor shares: repository-relative paths, a JSON file read as data, and the words for who approves.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { SensorId, SensorResult } from "../types.js";

export const rel = (root: string, p: string): string => relative(root, p).split("\\").join("/") || p;

/** A file's JSON, or null when it is missing or does not parse (the caller says which record it lacks). */
export function readJson(path: string): unknown {
  if (!existsSync(path)) return null;
  try { return JSON.parse(readFileSync(path, "utf8")) as unknown; } catch { return null; }
}

export function listFiles(dir: string, re: RegExp): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => re.test(n) && statSync(join(dir, n)).isFile()).sort().map((n) => join(dir, n));
}

const DAY = 86_400_000;
/** Whole days from `from` to `now`; null for a date that does not parse. */
export const daysSince = (from: string | null | undefined, now: Date): number | null => {
  const t = from ? Date.parse(from) : NaN;
  return Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / DAY);
};

/** Who approves each kind of proposal: always a person, through a step that already exists. */
export const APPROVED_BY = {
  pr: "a reviewed pull request, merged by a person (never an AI: GOVERNANCE.md)",
  ownerCommand: "the owner, who runs the named command and commits its record in a reviewed pull request",
  ownerRotates: "the owner, who rotates the key with the key's own command (docs/security/key-management.md); the sentinel rotates nothing",
  ownerPartner: "the owner, who writes to the outside party and records the answer beside the measurement",
  ownerAccepts: "the owner, who decides in a reviewed pull request whether to narrow the risk or keep accepting it",
} as const;

/** An unmeasured sensor's result: it read nothing, says why, and is never counted as fine. */
export const unmeasured = (sensor: SensorId, note: string, findings: SensorResult["findings"] = []): SensorResult =>
  ({ sensor, measured: false, sources: [], facts: {}, findings, note });
