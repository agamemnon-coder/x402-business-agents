// The Sentinel console (Security Center, "Sentinel"): the guard's findings, proposals and actions over time, what each
// detector watches and what it may do, the tamper-evidence among them, Lockdown Mode, and the red team's results from
// the repository's committed records (docs/redteam/*.json), read-only. Pure: purser-desk reads the files and hands the
// text here; everything is parsed with zod first and capped (the guard's state and the records are data, never
// instructions). "Run a pass now" is the hub's existing task guard.pass; nothing here acts.
import { z } from "zod";
import { AUTO, KINDS, type Kind } from "../../shell/src/guard.js";
import { guardFresh } from "./guardAge.js";
import { type LockdownState, lockdownTile } from "./lockdown.js";

/** Each detector: what it watches, where the signal comes from, what it may do. Every guard KIND has one (a test holds
 *  this to KINDS, so a new detector cannot ship undescribed). tamper: evidence that something was changed. */
export const DETECTORS: Readonly<Record<Kind, { watches: string; source: string; may: string; tamper: boolean }>> = {
  "usb-burst": { watches: "USB devices USBGuard blocked in the last ten minutes", source: "journalctl -u usbguard", may: "alert; three or more: lock the screen, propose rejecting every new USB device", tamper: false },
  "pin-burst": { watches: "wrong settings PINs, and the PIN's lockout", source: "purser-settingsd's journal, lockout.json", may: "alert; a burst or a lockout: lock the screen", tamper: false },
  "journal-integrity": { watches: "the sealed journal: a file that verified clean before and fails now (the first pass only takes a baseline)", source: "journalctl --verify, per file", may: "alert and lock the screen", tamper: true },
  "selftest-regression": { watches: "a self-test that passed and now fails; the boot chain's is critical", source: "purser-status --self-test", may: "alert; the boot chain: lock, propose dropping the link", tamper: true },
  "firewall-spike": { watches: "the firewall's refusals against their moving baseline", source: "the kernel's purser-nft drop lines", may: "alert; a flood: propose dropping the link", tamper: false },
  "link-drop": { watches: "the link to N1 going from authenticated to anything else", source: "/run/purser-notary/link.json", may: "alert", tamper: false },
  "defense-finding": { watches: "new findings of the Defense console's research", source: "the sandbox's findings.jsonl", may: "alert only: advice, never an action", tamper: false },
  "honeyfile-read": { watches: "any read of a decoy credential", source: "auditd, key purser-honey", may: "alert, lock the screen, propose dropping the link", tamper: true },
  "recovery-record": { watches: "a TPM-counted recovery without its line in the record", source: "purser-recovery-record check", may: "alert, lock, propose dropping the link", tamper: true },
  "security-version": { watches: "an image older than the TPM's security version", source: "purser-svn check", may: "alert, lock, propose dropping the link", tamper: true },
  "config-drift": { watches: "a protection's own file, or an override of its unit, that is not as the image made it", source: "purser-integrity drift (/etc against the image's /usr/etc)", may: "alert", tamper: true },
  "radio-unblocked": { watches: "a radio that came on without the gate's grant", source: "rfkill --json, the gate's radio grant", may: "alert and turn every radio off", tamper: false },
  "lockdown-breach": { watches: "Lockdown Mode undone outside the gate: a radio beyond the kept Wi-Fi, a USB device let in", source: "the gate's lockdown.json, rfkill, USBGuard", may: "alert; turn the radios off or lock; propose rejecting USB", tamper: true },
  "protection-off": { watches: "a protection that should run and does not, two passes in a row", source: "systemctl, the kernel's SELinux state", may: "alert and pause every agent", tamper: true },
  "program-refused": { watches: "a program kept from starting out of Downloads, a temporary folder or a stick", source: "fapolicyd's journal", may: "alert: it did not run", tamper: false },
};

const Sev = z.enum(["critical", "high", "medium", "low"]);
const Text = (n: number) => z.string().max(4000).transform((s) => s.slice(0, n));
const Finding = z.object({ id: Text(120), kind: z.enum(KINDS), severity: Sev, at: Text(40), summary: Text(300) });
const Planned = z.object({ id: Text(120), action: Text(20), finding: Text(120), reason: Text(200), at: Text(40) });
const GuardFile = z.object({
  at: Text(40).catch(""),
  findings: z.array(z.unknown()).max(500).catch([]),
  actions: z.array(z.unknown()).max(500).catch([]),
  proposals: z.array(z.unknown()).max(100).catch([]),
});
const keep = <T>(schema: z.ZodType<T>, xs: unknown[]): T[] => xs.flatMap((x) => { const p = schema.safeParse(x); return p.success ? [p.data] : []; });

const RedResult = z.object({ id: Text(80), title: Text(200).optional(), outcome: Text(40).optional(), blocked: z.boolean().optional(), caught: Text(20).optional(), defence: Text(300).optional() });
const RedRun = z.object({
  ran_at: Text(40),
  model: Text(60).nullable().optional(),
  commit: Text(40).optional(),
  attempts: z.number().int().min(0).max(100_000),
  blocked: z.number().int().min(0).max(100_000),
  caught_after: z.number().int().min(0).max(100_000).optional(),
  inconclusive: z.number().int().min(0).max(100_000).optional(),
  not_blocked: z.number().int().min(0).max(100_000).optional(),
  results: z.array(z.unknown()).max(500).catch([]),
});
export interface RedteamRun { file: string; ran_at: string; model: string | null; commit: string | null; attempts: number; blocked: number; caught_after: number; inconclusive: number; not_blocked: number; results: z.infer<typeof RedResult>[] }

/** The committed red-team records: docs/redteam/*.json that read as a run (others are skipped), newest first. */
export function parseRedteam(files: readonly { name: string; text: string }[]): RedteamRun[] {
  const out: RedteamRun[] = [];
  for (const f of files.slice(0, 200)) {
    if (!/^[a-z0-9][a-z0-9._-]{0,80}\.json$/.test(f.name) || f.text.length > 2_000_000) continue;
    let raw: unknown;
    try { raw = JSON.parse(f.text); } catch { continue; }
    const p = RedRun.safeParse(raw);
    if (!p.success) continue;
    const r = p.data;
    out.push({ file: `docs/redteam/${f.name}`, ran_at: r.ran_at, model: r.model ?? null, commit: r.commit ?? null, attempts: r.attempts, blocked: r.blocked, caught_after: r.caught_after ?? 0, inconclusive: r.inconclusive ?? 0, not_blocked: r.not_blocked ?? 0, results: keep(RedResult, r.results).slice(0, 200) });
  }
  return out.sort((a, b) => (a.ran_at < b.ran_at ? 1 : a.ran_at > b.ran_at ? -1 : 0));
}

export interface TimelineEntry { at: string; type: "finding" | "action" | "proposal" | "lockdown"; kind: string; severity: string; text: string; tamper: boolean }

/** The console's whole view. A guard state older than GUARD_FRESH (./guardAge.ts) says so: nothing is shown as current without a pass. */
export function sentinelView(o: { guard: unknown; lockdown: LockdownState; redteam: RedteamRun[]; now: number; sample?: boolean }) {
  const g = GuardFile.safeParse(o.guard);
  const st = g.success ? g.data : null;
  const findings = st ? keep(Finding, st.findings) : [];
  const actions = st ? keep(Planned.extend({ status: z.enum(["done", "failed"]) }), st.actions) : [];
  const proposals = st ? keep(Planned, st.proposals) : [];
  const last = st && st.at ? Date.parse(st.at) : NaN;
  const timeline: TimelineEntry[] = [
    ...findings.map((f): TimelineEntry => ({ at: f.at, type: "finding", kind: f.kind, severity: f.severity, text: f.summary, tamper: DETECTORS[f.kind].tamper })),
    ...actions.map((a): TimelineEntry => ({ at: a.at, type: "action", kind: a.action, severity: a.status === "failed" ? "high" : "low", text: `${a.action.replace("_", " ")} ${a.status}: ${a.reason}`, tamper: false })),
    ...proposals.map((p): TimelineEntry => ({ at: p.at, type: "proposal", kind: p.action, severity: "medium", text: `proposed ${p.action.replace("_", " ")} (PIN and key): ${p.reason}`, tamper: false })),
    ...o.lockdown.history.filter((h) => h.at > 0).map((h): TimelineEntry => ({ at: new Date(h.at).toISOString(), type: "lockdown", kind: h.on ? "lockdown.on" : "lockdown.off", severity: "low", text: h.detail, tamper: false })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, 200);
  // 24 hourly buckets, oldest first: findings by worst severity, and actions.
  const hours = Array.from({ length: 24 }, (_, i) => ({ hour: new Date(Math.floor(o.now / 3_600_000) * 3_600_000 - (23 - i) * 3_600_000).toISOString().slice(0, 13), findings: 0, critical: 0, actions: 0 }));
  for (const e of timeline) {
    const b = hours.find((h) => e.at.startsWith(h.hour));
    if (!b) continue;
    if (e.type === "finding") { b.findings++; if (e.severity === "critical") b.critical++; }
    if (e.type === "action") b.actions++;
  }
  const detectors = KINDS.map((k) => {
    const of = findings.filter((f) => f.kind === k);
    return { kind: k, ...DETECTORS[k], count: of.length, last: of.length ? of[of.length - 1]!.at : null };
  });
  const latest = o.redteam[0] ?? null;
  return {
    sample: !!o.sample,
    guard: { answered: !!st, last: Number.isFinite(last) ? new Date(last).toISOString() : null, stale: !st || !guardFresh(st.at, o.now), findings: findings.length, critical: findings.filter((f) => f.severity === "critical").length, proposals, actionsDone: actions.filter((a) => a.status === "done").length, actionsFailed: actions.filter((a) => a.status === "failed").length },
    auto: [...AUTO],
    timeline, hours,
    tamper: timeline.filter((e) => e.tamper),
    detectors,
    lockdown: { ...o.lockdown, tile: lockdownTile(o.lockdown) },
    redteam: {
      source: "the repository's committed records (docs/redteam/*.json), read-only",
      runs: o.redteam.map((r) => ({ file: r.file, ran_at: r.ran_at, model: r.model, commit: r.commit, attempts: r.attempts, blocked: r.blocked, caught_after: r.caught_after, inconclusive: r.inconclusive, not_blocked: r.not_blocked })).slice(0, 20),
      latest: latest ? { file: latest.file, ran_at: latest.ran_at, results: latest.results } : null,
    },
  };
}
