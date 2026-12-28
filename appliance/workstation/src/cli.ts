// `purser`: the common actions from a terminal, through purser-desk's own API (the same registry, role checks, gate and
// audit as the apps; an outward action still asks for the PIN and key on the secure screen, never in the terminal).
//
//   purser status                     the guard, the vault, the N1 link, approvals, the image
//   purser doctor [--json] [--save]   every Purser unit, socket, credential and file, with the fix (purser-doctor)
//   purser guard [--findings]         run a guard pass (catalogue: guard.pass), or list the findings
//   purser update [--check|--stage]   the signed image: booted, staged, rollback; check or stage
//   purser health                     this boot's health check: protections running, the kernel's hardening read back
//   purser vault                      ask the vault for its status (vsock API)
//   purser release --dry-run <tag>    the local dry run (catalogue: release.dry_run); --notes for the draft notes
//   purser kb <words> | kb open <path> search the knowledge base, or print a note with its backlinks
//   purser prompt-segment             one short line for the shell prompt, from the state file (no network, fast)
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { indicatorView } from "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { readState as readBootHealth, STATE_FILE as BOOT_HEALTH_FILE, type BootHealthState } from "./bootHealth.js";
import { bootRows } from "./posture.js";
import { applyDayNight, dayNightStatus, readFileOrNull, readSetting, setDayNight, type DayNightDeps } from "./dayNight.js";
import { PORT } from "./desk.js";
import { findWindows } from "./migrate.js";
import { hashPin } from "../../shell/src/auth.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";

const C = { ok: "\x1b[38;2;52;211;153m", warn: "\x1b[38;2;245;181;68m", bad: "\x1b[38;2;248;113;113m", off: "\x1b[38;2;148;163;184m", info: "\x1b[38;2;110;168;255m", dim: "\x1b[38;2;139;149;170m", b: "\x1b[1m", r: "\x1b[0m" };
type Paint = (c: keyof typeof C, s: string) => string;
export const paint = (on: boolean): Paint => (c, s) => (on ? `${C[c]}${s}${C.r}` : s);

/** `purser status`: one line per check, a dot in its colour, nothing green without a live answer. */
export function formatStatus(raw: unknown, now: number, color = true): string {
  const p = paint(color), v = indicatorView(raw, now);
  const head = { ok: p("ok", "● all checks hold"), attention: p("warn", "● something waits for you"), alert: p("bad", "● needs attention now"), unknown: p("off", "● no live answer (is purser-desk running?)") }[v.level];
  const rows = v.rows.map((r) => `  ${p(r.level === "ok" ? "ok" : r.level === "warn" ? "warn" : r.level === "bad" ? "bad" : "off", "●")} ${r.label.padEnd(18)} ${r.value}`);
  return [`${p("b", "Purser OS Workstation")}  ${head}`, ...rows, p("dim", "  Approvals are signed only on the vault's own screen, with your security key.")].join("\n");
}

/** `purser health`: the health check's two rows (the same as the Status app's), then each weakened setting by name. */
export function formatHealth(state: BootHealthState | null, bootId: string | null, color = true): string {
  const p = paint(color);
  const lines = bootRows(state, bootId).map((r) => `  ${p(r.level, "●")} ${r.label.padEnd(18)} ${r.value}\n    ${p("dim", r.detail)}`);
  const k = state?.kernel;
  if (k && state?.boot_id === bootId?.trim()) {
    for (const d of k.sysctl.differ) lines.push(`    ${p("bad", "✗")} ${d.key} is ${d.have}, the image sets ${d.want}`);
    for (const m of k.kargs.missing) lines.push(`    ${p("warn", "!")} kernel argument ${m} is not on this boot's command line`);
    for (const m of k.modules.loaded) lines.push(`    ${p("bad", "✗")} module ${m} is loaded, the image blocks it`);
  }
  for (const r of state?.boot_id === bootId?.trim() ? state?.firmware?.rows ?? [] : []) if (r.level !== "ok") lines.push(`    ${p(r.level, r.level === "bad" ? "✗" : "!")} ${r.label}: ${r.value}`);
  return [`${p("b", "Purser OS Workstation")}  health check after boot`, ...lines].join("\n");
}

/** The prompt segment: ⛨ guard · vault · N1 · approvals, each a coloured glyph; empty-ish when there is no live state. */
export function promptSegment(raw: unknown, now: number, color = true): string {
  const p = paint(color), v = indicatorView(raw, now);
  if (v.stale) return p("off", "⛨ ?");
  const by = (id: string) => v.rows.find((r) => r.id === id)!;
  const g = (id: string, label: string) => { const r = by(id); return p(r.level === "ok" ? "ok" : r.level === "warn" ? "warn" : r.level === "bad" ? "bad" : "off", label); };
  const a = by("approvals");
  return [g("guard", "⛨"), g("vault", "vault"), g("n1", "N1"), a.level === "warn" ? p("warn", `✎${a.value}`) : ""].filter(Boolean).join(" ");
}

function api(method: "GET" | "POST", path: string, body?: unknown): Promise<{ ok?: boolean; data?: unknown; message?: string; summary?: string; reason?: string; code?: string }> {
  const origin = `http://127.0.0.1:${PORT}`;
  return new Promise((resolve) => {
    const text = body === undefined ? undefined : JSON.stringify(body);
    const r = request({ host: "127.0.0.1", port: PORT, path, method, headers: { host: `127.0.0.1:${PORT}`, "x-purser-desk": "1", ...(text ? { origin, "content-type": "application/json", "content-length": Buffer.byteLength(text) } : {}) }, timeout: 200_000 }, (res) => {
      let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => { try { resolve(JSON.parse(b)); } catch { resolve({ ok: false, message: "purser-desk answered nonsense" }); } });
    });
    r.on("error", () => resolve({ ok: false, message: "purser-desk is not running (systemctl --user status purser-desk)" }));
    r.end(text);
  });
}

export async function main(argv = process.argv.slice(2), out = (s: string) => process.stdout.write(`${s}\n`)): Promise<number> {
  const color = process.stdout.isTTY === true && !process.env.NO_COLOR;
  const p = paint(color);
  const said = (r: { ok?: boolean; message?: string; summary?: string; reason?: string }) => { out(r.ok ? p("ok", `✓ ${r.summary ?? r.message ?? "done"}`) : p("bad", `✗ ${r.reason ?? r.message ?? "refused"}`)); return r.ok ? 0 : 1; };
  const [cmd, ...rest] = argv;
  switch (cmd) {
    case "prompt-segment": {
      let raw: unknown;
      try { raw = JSON.parse(readFileSync(join(process.env.XDG_RUNTIME_DIR ?? "/nonexistent", "purser", "state.json"), "utf8")); } catch { raw = null; }
      out(promptSegment(raw, Date.now(), !rest.includes("--plain")));
      return 0;
    }
    case "hash-pin": {
      // For purser-operator-setup: the operator PIN's scrypt record (the Purser OS format), the PIN on stdin.
      let text = ""; for await (const c of process.stdin) text += String(c);
      try { out(hashPin(text.trim())); return 0; } catch (e) { out((e as Error).message); return 2; }
    }
    case "vault-pubkey": {
      // For purser-vault-setup: the ML-DSA-65 public key of the seed on stdin (never on a command line).
      let text = ""; for await (const c of process.stdin) text += String(c);
      const seed = text.trim();
      if (!/^[0-9a-f]{64}$/.test(seed)) { out("a 32-byte seed in hex on stdin"); return 2; }
      out(Buffer.from(ml_dsa65.keygen(Buffer.from(seed, "hex")).publicKey).toString("base64"));
      return 0;
    }
    case "migrate-pick": {
      // For purser-migrate: the first readable (not BitLocker) Windows volume from lsblk's JSON on stdin.
      let text = ""; for await (const c of process.stdin) text += String(c);
      const v = findWindows(text).find((x) => x.state === "ntfs");
      if (v) out(v.dev);
      return v ? 0 : 1;
    }
    case "status": case undefined: { const r = await api("GET", "/api/read/state"); out(formatStatus(r.ok ? r.data : null, Date.now(), color)); return r.ok ? 0 : 1; }
    case "health": {
      const t = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return null; } };
      const st = readBootHealth(t(BOOT_HEALTH_FILE)), id = t("/proc/sys/kernel/random/boot_id");
      out(formatHealth(st, id, color));
      return st && st.boot_id === id?.trim() && st.healthy && st.kernel?.level === "ok" ? 0 : 1;
    }
    case "guard": {
      if (rest.includes("--findings")) { const r = await api("GET", "/api/read/security"); const f = (r.data as { guard?: { findings?: { at: string; severity: string; summary: string }[] } } | undefined)?.guard?.findings ?? []; out(f.length ? f.map((x) => `${x.at.slice(0, 16)}  ${x.severity.padEnd(8)} ${x.summary}`).join("\n") : "No findings."); return 0; }
      return said(await api("POST", "/api/task", { task: { kind: "guard.pass" } }));
    }
    case "update": {
      if (rest.includes("--check")) return said(await api("POST", "/api/call", { id: "update.check" }));
      if (rest.includes("--stage")) return said(await api("POST", "/api/call", { id: "update.stage" }));
      const r = await api("GET", "/api/read/security"); const u = (r.data as { updates?: Record<string, { version?: string; digest?: string } | null> } | undefined)?.updates ?? {};
      for (const k of ["booted", "staged", "rollback"]) out(`${k.padEnd(9)} ${u[k] ? `${u[k]!.version}  ${u[k]!.digest}` : "—"}`);
      return r.ok ? 0 : 1;
    }
    case "vault": { const r = await api("POST", "/api/call", { id: "vault.status" }); if (!r.ok) return said(r); out(Object.entries(r.data as Record<string, unknown>).map(([k, v]) => `${k.padEnd(10)} ${String(v)}`).join("\n")); return 0; }
    case "release": {
      const tag = rest.find((x) => /^v\d+\.\d+\.\d+$/.test(x));
      if (rest.includes("--notes")) { const r = await api("GET", "/api/read/releases"); out(((r.data as { notes?: { markdown?: string } } | undefined)?.notes?.markdown) ?? r.message ?? ""); return r.ok ? 0 : 1; }
      if (!rest.includes("--dry-run") || !tag) { out("purser release --dry-run vX.Y.Z   (publishing starts from the Release centre: PIN and key on the secure screen)"); return 2; }
      const r = await api("POST", "/api/task", { task: { kind: "release.dry_run", tag } });
      if (!r.ok) return said(r);
      for (const c of ((r.data as { checks?: { name: string; ok: boolean; detail: string }[] }).checks ?? [])) out(`${c.ok ? p("ok", "✓") : p("bad", "✗")} ${c.name.padEnd(32)} ${p("dim", c.detail)}`);
      return (r.data as { ok?: boolean }).ok ? 0 : 1;
    }
    case "kb": {
      if (rest[0] === "open" && rest[1]) { const r = await api("POST", "/api/call", { id: "kb.open", body: { path: rest.slice(1).join(" ") } }); if (!r.ok) return said(r); const n = r.data as { title: string; body: string; backlinks: string[] }; out(`${p("b", n.title)}\n\n${n.body}\n${p("dim", `Backlinks: ${n.backlinks.join(", ") || "none"}`)}`); return 0; }
      const r = await api("POST", "/api/call", { id: "kb.search", body: { q: rest.join(" ") } });
      if (!r.ok) return said(r);
      for (const h of r.data as { path: string; title: string; snippet: string }[]) out(`${p("info", h.path)}  ${h.title}\n  ${p("dim", h.snippet)}`);
      return 0;
    }
    // `purser doctor`: the checks of every unit, socket, credential and file (purser-doctor, src/doctor.ts), its own program.
    // Day and night (dayNight.ts): apply is what the user timer runs.
    case "daynight": {
      const run = (args: string[]) => { const r = spawnSync("gsettings", args, { encoding: "utf8", timeout: 5000 }); return { status: r.status, stdout: r.stdout ?? "" }; };
      const d: DayNightDeps = { home: homedir(), zone: Intl.DateTimeFormat().resolvedOptions().timeZone, now: Date.now(), readText: readFileOrNull, gsettings: run };
      if (rest[0] === "apply") return applyDayNight(d) === "failed" ? 1 : 0;
      if (rest[0] === "status") { out(JSON.stringify(dayNightStatus(d))); return 0; }
      if (rest[0] === "set") { const was = readSetting(d), r = setDayNight(d, { mode: rest[1], day: rest[2] ?? was.day, night: rest[3] ?? was.night }); out(r.message); return r.ok ? 0 : 1; }
      out("purser daynight status | set sun|clock|off [<day hh:mm> <night hh:mm>] | apply"); return 2;
    }
    case "doctor": { const r = spawnSync("/usr/bin/purser-doctor", rest, { stdio: "inherit" }); return r.status ?? 1; }
    default:
      out("purser status | health | doctor [--json] [--save] | guard [--findings] | update [--check|--stage] | vault | release --dry-run vX.Y.Z [--notes] | kb <words> | kb open <path> | daynight status|set|apply | prompt-segment");
      return 2;
  }
}
