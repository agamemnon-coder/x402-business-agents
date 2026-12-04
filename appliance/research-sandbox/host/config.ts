// The research sandbox's settings (/etc/purser/sandbox.conf, KEY=VALUE, read as data: never sourced) and the checks
// that use them before a run: the location guard and the retention floor.
//
// Location guard (docs/security/research-sandbox.md, "Location"): the Cyber Verification Program may be used only from
// the countries the owner's CVP approval names. The appliance does not geolocate (no third-party service, no IP
// lookup, no Wi-Fi scan): the operator states the country they are in at the start of every run, and it must be one
// of ALLOWED_COUNTRIES. An empty list refuses every run, so the guard is on until the owner configures it.

export const MIN_RETENTION_DAYS = 30;

export interface SandboxConfig {
  allowedCountries: string[];
  retentionDays: number;
  stagingPort: number;
  killCombo: string[];
  vcpus: number;
  memoryMib: number;
}

const COUNTRY = /^[A-Z]{2}$/;
const KEY_NAME = /^KEY_[A-Z0-9]+$/;

export function parseConfig(text: string): SandboxConfig {
  const kv = new Map<string, string>();
  for (const [i, raw] of text.split("\n").entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const m = /^([A-Z_]+)=(.*)$/.exec(line);
    if (!m) throw new Error(`sandbox.conf line ${i + 1}: not KEY=VALUE`);
    if (kv.has(m[1]!)) throw new Error(`sandbox.conf: ${m[1]} given twice`);
    kv.set(m[1]!, m[2]!.trim());
  }
  const known = new Set(["ALLOWED_COUNTRIES", "RETENTION_DAYS", "STAGING_PORT", "KILL_COMBO", "VM_VCPUS", "VM_MEMORY_MIB"]);
  for (const k of kv.keys()) if (!known.has(k)) throw new Error(`sandbox.conf: unknown setting ${k}`);

  const allowedCountries = (kv.get("ALLOWED_COUNTRIES") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const c of allowedCountries) if (!COUNTRY.test(c)) throw new Error(`sandbox.conf: ALLOWED_COUNTRIES: ${c} is not an ISO 3166-1 alpha-2 code`);

  const retentionDays = intSetting(kv, "RETENTION_DAYS", 90);
  if (retentionDays < MIN_RETENTION_DAYS) {
    throw new Error(`sandbox.conf: RETENTION_DAYS=${retentionDays} is under the ${MIN_RETENTION_DAYS}-day minimum: refused`);
  }
  const stagingPort = intSetting(kv, "STAGING_PORT", 8787);
  if (stagingPort < 1024 || stagingPort > 65535) throw new Error("sandbox.conf: STAGING_PORT must be 1024-65535");
  const killCombo = (kv.get("KILL_COMBO") ?? "KEY_LEFTCTRL+KEY_LEFTALT+KEY_LEFTSHIFT+KEY_K").split("+").map((s) => s.trim());
  if (killCombo.length < 2 || !killCombo.every((k) => KEY_NAME.test(k))) throw new Error("sandbox.conf: KILL_COMBO is two or more KEY_ names joined by +");
  const vcpus = intSetting(kv, "VM_VCPUS", 2);
  const memoryMib = intSetting(kv, "VM_MEMORY_MIB", 4096);
  if (vcpus < 1 || vcpus > 8 || memoryMib < 1024 || memoryMib > 16384) throw new Error("sandbox.conf: VM_VCPUS 1-8, VM_MEMORY_MIB 1024-16384");
  return { allowedCountries, retentionDays, stagingPort, killCombo, vcpus, memoryMib };
}

function intSetting(kv: Map<string, string>, key: string, fallback: number): number {
  const v = kv.get(key);
  if (v === undefined || v === "") return fallback;
  if (!/^\d{1,6}$/.test(v)) throw new Error(`sandbox.conf: ${key} is a whole number, not ${JSON.stringify(v)}`);
  return Number(v);
}

export type LocationVerdict = { ok: true; country: string } | { ok: false; reason: string };

/** The operator's statement at the start of a run: the country they are in now, and a confirmation. */
export function locationGuard(config: SandboxConfig, typedCountry: string, confirmation: string): LocationVerdict {
  if (config.allowedCountries.length === 0) {
    return { ok: false, reason: "no ALLOWED_COUNTRIES in /etc/purser/sandbox.conf: set the countries your CVP approval covers first" };
  }
  const country = typedCountry.trim().toUpperCase();
  if (!COUNTRY.test(country)) return { ok: false, reason: "type the two-letter ISO 3166-1 code of the country you are in now" };
  if (!config.allowedCountries.includes(country)) {
    return { ok: false, reason: `${country} is not an approved country for CVP use on this appliance: no run while you are there` };
  }
  if (confirmation.trim() !== "yes") return { ok: false, reason: "not confirmed" };
  return { ok: true, country };
}

export interface RunRecord {
  id: string;
  endedAt: Date | null;
  chainOk: boolean;
}

export interface PrunePlan {
  prune: string[];
  keep: string[];
  refused: { id: string; reason: string }[];
}

/** Which finished runs are older than the retention period. A run whose logs do not verify is never pruned. */
export function planPrune(runs: RunRecord[], retentionDays: number, now: Date): PrunePlan {
  if (!Number.isInteger(retentionDays) || retentionDays < MIN_RETENTION_DAYS) {
    throw new Error(`retention of ${retentionDays} days is under the ${MIN_RETENTION_DAYS}-day minimum: nothing is pruned`);
  }
  const cutoff = now.getTime() - retentionDays * 86_400_000;
  const plan: PrunePlan = { prune: [], keep: [], refused: [] };
  for (const r of runs) {
    if (r.endedAt === null) plan.keep.push(r.id);
    else if (r.endedAt.getTime() >= cutoff) plan.keep.push(r.id);
    else if (!r.chainOk) plan.refused.push({ id: r.id, reason: "its logs do not verify: kept for review" });
    else plan.prune.push(r.id);
  }
  return plan;
}
