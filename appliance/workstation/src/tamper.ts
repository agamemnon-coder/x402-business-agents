// The tamper timeline (Security Center, "Tamper"; ROADMAP P2 263): every sign that something on this machine was
// changed, refused or forced, from four records, on one line with filters:
//
//   - the signed audit log (purser-gated): refused and failed actions, and every action behind the PIN and key;
//   - the journal: the integrity check (AIDE, ostree fsck), the seal check, USBGuard, the guard, auditd and SELinux;
//   - the guard's state: its findings (the detectors whose findings are tamper evidence are marked) and what it did;
//   - the seal check's last result and the integrity state file.
//
// Pure: purser-desk reads the records and hands them here; every record is parsed with zod first and capped, and a
// record that does not parse is named as missing, never shown as quiet.
import { z } from "zod";
import { DETECTORS } from "./sentinel.js";
import { KINDS } from "../../shell/src/guard.js";

export const SOURCES = ["audit", "journal", "guard", "seal", "integrity"] as const;
export type TamperSource = (typeof SOURCES)[number];
export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type TamperSeverity = (typeof SEVERITIES)[number];
export interface TamperEvent { at: string; source: TamperSource; severity: TamperSeverity; kind: string; text: string; tamper: boolean }

export const TamperFilter = z.strictObject({
  sources: z.array(z.enum(SOURCES)).max(SOURCES.length).optional(),
  min: z.enum(SEVERITIES).default("info"),
  since: z.string().datetime().optional(),
  q: z.string().max(80).optional(),
  tamperOnly: z.boolean().default(false),
});
export type TamperFilter = z.infer<typeof TamperFilter>;

const T = (n: number) => z.string().max(4000).transform((s) => s.slice(0, n));
const AuditEntry = z.object({ at: T(40), action: T(64), gate: z.enum(["none", "pin+key"]), outcome: z.enum(["done", "refused", "failed", "started"]), role: T(20), detail: T(200) });
const JLine = z.object({ at: T(40), priority: z.number().int().min(0).max(7), unit: T(80), message: T(300) });
const Finding = z.object({ kind: z.enum(KINDS), severity: z.enum(["critical", "high", "medium", "low"]), at: T(40), summary: T(300) });
const Action = z.object({ action: T(20), reason: T(200), at: T(40), status: z.enum(["done", "failed"]) });
const Guard = z.object({ findings: z.array(z.unknown()).max(500).catch([]), actions: z.array(z.unknown()).max(500).catch([]) });
const Seal = z.object({ at: T(40), state: z.enum(["ok", "changed", "no_seal"]), changed: z.array(T(8)).max(24).default([]) });
const Integrity = z.object({ at: T(40), state: z.enum(["ok", "changed", "no_baseline", "error"]), aide: z.object({ added: z.array(T(420)).max(200), removed: z.array(T(420)).max(200), changed: z.array(T(420)).max(200) }).passthrough(), ostree: z.object({ ok: z.boolean().nullable(), detail: T(200) }).passthrough() }).passthrough();
const keep = <S extends z.ZodTypeAny>(s: S, xs: readonly unknown[]): z.infer<S>[] => xs.flatMap((x) => { const p = s.safeParse(x); return p.success ? [p.data as z.infer<S>] : []; });

/** Journal lines that speak of tamper, or come from a unit that only does. */
const TAMPER_UNITS = /^(purser-integrity|purser-seal-check|purser-guard|usbguard|auditd|purser-honey|purser-lockdown|setroubleshootd)/;
const TAMPER_TEXT = /\b(tamper|integrity|seal|honey|AVC|denied|FAIL|changed|refused|reject|block|lockdown|fsck)\b/i;
const jSeverity = (p: number): TamperSeverity => (p <= 2 ? "critical" : p === 3 ? "high" : p === 4 ? "medium" : p === 5 ? "low" : "info");
const rank = (s: TamperSeverity) => SEVERITIES.indexOf(s);

export function tamperTimeline(o: { audit: unknown; journal: unknown; guard: unknown; seal: unknown; integrity: unknown }, filterBody: unknown = {}) {
  const f = TamperFilter.parse(filterBody ?? {});
  const missing: TamperSource[] = [];
  const ev: TamperEvent[] = [];
  // The audit log.
  const auditEntries = Array.isArray(o.audit) ? o.audit : (o.audit as { entries?: unknown } | null)?.entries;
  if (Array.isArray(auditEntries)) {
    for (const e of keep(AuditEntry, auditEntries.slice(0, 2000))) {
      if (e.outcome === "refused" || e.outcome === "failed") ev.push({ at: e.at, source: "audit", severity: e.gate === "pin+key" ? "high" : "medium", kind: e.action, text: `${e.action} ${e.outcome} (${e.role}): ${e.detail}`, tamper: false });
      else if (e.gate === "pin+key") ev.push({ at: e.at, source: "audit", severity: "low", kind: e.action, text: `${e.action} ${e.outcome} with the PIN and key (${e.role})`, tamper: false });
    }
  } else missing.push("audit");
  // The journal.
  if (Array.isArray(o.journal)) {
    for (const l of keep(JLine, o.journal.slice(0, 5000))) {
      if (!TAMPER_UNITS.test(l.unit) && !TAMPER_TEXT.test(l.message)) continue;
      if (l.priority > 5 && !TAMPER_TEXT.test(l.message)) continue;
      ev.push({ at: l.at, source: "journal", severity: jSeverity(l.priority), kind: l.unit, text: l.message, tamper: /purser-integrity|purser-seal|honey/.test(l.unit) && l.priority <= 4 });
    }
  } else missing.push("journal");
  // The guard.
  const g = Guard.safeParse(o.guard);
  if (g.success && o.guard !== null && o.guard !== undefined) {
    for (const x of keep(Finding, g.data.findings)) ev.push({ at: x.at, source: "guard", severity: x.severity, kind: x.kind, text: x.summary, tamper: DETECTORS[x.kind as keyof typeof DETECTORS].tamper });
    for (const a of keep(Action, g.data.actions)) ev.push({ at: a.at, source: "guard", severity: a.status === "failed" ? "high" : "info", kind: a.action, text: `${a.action.replace("_", " ")} ${a.status}: ${a.reason}`, tamper: false });
  } else missing.push("guard");
  // The seal and integrity checks.
  const s = Seal.safeParse(o.seal);
  if (s.success) ev.push({ at: s.data.at, source: "seal", severity: s.data.state === "changed" ? "critical" : s.data.state === "no_seal" ? "medium" : "info", kind: `seal.${s.data.state}`, text: s.data.state === "changed" ? `the firmware's measurements changed since the seal: PCR ${s.data.changed.join(", ")}` : s.data.state === "no_seal" ? "no seal recorded yet: run0 purser-seal new" : "the firmware's measurements match the seal", tamper: s.data.state === "changed" });
  else missing.push("seal");
  const ig = Integrity.safeParse(o.integrity);
  if (ig.success) {
    const d = ig.data;
    const files = [...d.aide.changed.map((p) => `changed ${p}`), ...d.aide.added.map((p) => `added ${p}`), ...d.aide.removed.map((p) => `removed ${p}`)];
    ev.push({ at: d.at, source: "integrity", severity: d.state === "changed" ? "critical" : d.state === "error" ? "high" : d.state === "no_baseline" ? "medium" : "info", kind: `integrity.${d.state}`, text: d.state === "changed" ? `files changed: ${files.slice(0, 6).join("; ") || "(ostree fsck: " + d.ostree.detail + ")"}` : d.state === "ok" ? "AIDE and ostree fsck: nothing unexpected" : d.state === "no_baseline" ? "no baseline yet" : `the check failed: ${d.ostree.detail}`, tamper: d.state === "changed" });
  } else missing.push("integrity");

  const since = f.since ?? "";
  const q = f.q?.toLowerCase() ?? "";
  const shown = ev
    .filter((e) => !f.sources || f.sources.includes(e.source))
    .filter((e) => rank(e.severity) <= rank(f.min))
    .filter((e) => !since || e.at >= since)
    .filter((e) => !q || e.text.toLowerCase().includes(q) || e.kind.toLowerCase().includes(q))
    .filter((e) => !f.tamperOnly || e.tamper)
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0))
    .slice(0, 300);
  const by = Object.fromEntries(SOURCES.map((x) => [x, ev.filter((e) => e.source === x).length])) as Record<TamperSource, number>;
  return { filter: f, events: shown, total: ev.length, bySource: by, tamper: ev.filter((e) => e.tamper).length, missing, sentence: missing.length ? `Not read: ${missing.join(", ")}; those records are not shown as quiet.` : `${ev.length} event(s) from five records, ${ev.filter((e) => e.tamper).length} of them tamper evidence.` };
}
