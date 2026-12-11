// Purser Sentinel's Purser OS layer (11 Dec 2026, the owner: "a real layer for the OS"). It reads the image's sources:
//   - docs/security/os/cis-mapping.md: each row names a setting and the file that must hold it; the sensor reads that
//     file now, so a setting removed later is a finding, not a stale table;
//   - the image's pinned inputs (appliance/pins/inputs.env, appliance/hardening/pins.env): a commit is 40 hex, a hash
//     64 hex, an integrity a sha512 SRI, and every tag has its commit; anything else is a loose pin.
// Deterministic, no network, no model (invariant 6: the scores are code's).

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Finding, SensorResult } from "../types.js";
import { APPROVED_BY, unmeasured } from "./util.js";

export const CIS_MAP = "docs/security/os/cis-mapping.md";
export const OS_PINS = ["appliance/pins/inputs.env", "appliance/hardening/pins.env"] as const;

const ROW = /^\|\s*([^|]+?)\s*\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|/;
const PIN_RULES: [RegExp, RegExp, string][] = [
  [/_COMMIT$/, /^[0-9a-f]{40}$/, "a 40-hex commit"],
  [/_SHA256$/, /^[0-9a-f]{64}$/, "a 64-hex SHA-256"],
  [/_INTEGRITY$/, /^sha512-[A-Za-z0-9+/]{80,}={0,2}$/, "a sha512 integrity"],
];

const readText = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };

export function osSensor(root: string): SensorResult {
  const map = readText(join(root, CIS_MAP));
  if (map === null) return unmeasured("os", `${CIS_MAP} is missing`);
  const f: Finding[] = [];
  const add = (kind: string, severity: Finding["severity"], subject: string, title: string, evidence: string, summary: string, steps: string[], approvedBy: string = APPROVED_BY.pr) =>
    f.push({ id: `os:${kind}:${subject}`, layer: "purser-os", sensor: "os", kind, severity, subject, title, evidence: [evidence], proposal: { action: kind === "no-certified-scan" ? "run-scan" : "restore-setting", summary, steps, approvedBy } });

  const rows = map.split("\n").map((l) => l.match(ROW)).filter((m): m is RegExpMatchArray => m !== null && m[1] !== "CIS area");
  let holding = 0;
  for (const [, area, setting, file] of rows) {
    const text = readText(join(root, file!));
    if (text !== null && text.includes(setting!)) { holding += 1; continue; }
    add("setting-missing", "high", setting!, `Purser OS no longer holds ${area}: \`${setting}\` is not in ${file}`, `${CIS_MAP}: ${area} → ${file}: ${text === null ? "file missing" : "setting absent"}`,
      `Put \`${setting}\` back in ${file}, or change the mapping in a reviewed pull request`, [`git log -p -- ${file}`, "Restore the setting, or record the departure in the mapping with its reason", "npx vitest run test/purser-os-cis.test.ts"]);
  }
  if (/no CIS-CAT run has been recorded/i.test(map)) add("no-certified-scan", "info", CIS_MAP, "The CIS mapping is by area, not a certified scan: no CIS-CAT run is recorded", `${CIS_MAP}: "no CIS-CAT run has been recorded"`,
    "Run CIS-CAT (or OpenSCAP's CIS profile) on a built image and commit its report beside the mapping", ["Build the image (appliance/README.md)", "Run the scan offline on it", "Commit the report in a reviewed pull request"], APPROVED_BY.ownerCommand);

  let pins = 0, loose = 0;
  const sources: string[] = [CIS_MAP];
  for (const p of OS_PINS) {
    const text = readText(join(root, p));
    if (text === null) continue;
    sources.push(p);
    const kv = new Map(text.split("\n").filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()] as [string, string]));
    for (const [k, v] of kv) {
      const rule = PIN_RULES.find(([name]) => name.test(k));
      const tagLacksCommit = /_TAG$/.test(k) && !kv.has(k.replace(/_TAG$/, "_COMMIT"));
      if (!rule && !/_TAG$/.test(k)) continue;
      pins += 1;
      if ((rule && !rule[1].test(v)) || tagLacksCommit) {
        loose += 1;
        add("pin-loose", "medium", k, tagLacksCommit ? `${k} names a tag with no commit beside it` : `${k} is not ${rule![2]}`, `${p}: ${k}=${v.slice(0, 24)}`,
          `Pin ${k} by its exact commit or hash`, ["Read the input's release and its commit or digest", `Set it in ${p} in a reviewed pull request`, "npx vitest run test/purser-os-pins.test.ts"]);
      }
    }
  }
  if (!existsSync(join(root, OS_PINS[0]))) add("pin-loose", "medium", OS_PINS[0], `${OS_PINS[0]} is missing: the image's inputs are not pinned`, `${OS_PINS[0]}: not in the repository`, "Restore the pinned inputs", ["Restore the file from git history"]);
  return { sensor: "os", measured: true, sources, facts: { cis_rows: rows.length, cis_holding: holding, pins, pins_loose: loose }, findings: f, note: null };
}
