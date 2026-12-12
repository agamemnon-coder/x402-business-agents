// P06-031: configuration drift on the appliance. Every file the settings decide has one right content and mode, the
// one settingsd's render() writes for settings.json; settingsd compares (purser-settingsd --drift) and the guard, which
// imports nothing of the settings, reads its answer each minute. A file changed by anyone but
// settingsd (a firewall rule loosened by hand, a policy edited, a file left behind) is a finding that alerts the
// owner. Breaks if a changed, removed, re-moded or unexpected managed file goes unseen, or if the files settingsd
// wrote are reported.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { collect, detect, emptyState, plan, type GuardEnv, type Signals } from "../appliance/shell/src/guard.js";
import { configDrift } from "../appliance/shell/src/settingsd.js";
import { defaults, render } from "../appliance/shell/src/settings.js";

function machine() {
  const root = mkdtempSync(join(tmpdir(), "drift-"));
  const s = defaults("");
  const settings = join(root, "etc/purser/settings/settings.json");
  mkdirSync(dirname(settings), { recursive: true });
  writeFileSync(settings, `${JSON.stringify(s, null, 2)}\n`);
  const files = render(s);
  for (const f of files) {
    if (f.content === null) continue;
    mkdirSync(dirname(join(root, f.path)), { recursive: true });
    writeFileSync(join(root, f.path), f.content);
    chmodSync(join(root, f.path), f.mode);
  }
  return { root, files: files.filter((f) => f.content !== null), absent: files.filter((f) => f.content === null) };
}

const quiet: Signals = { at: "2026-12-11T23:30:00.000Z", usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], drift: [] };

describe("configuration drift", () => {
  it("finds none when every managed file is what settingsd writes", () => {
    expect(configDrift(machine().root)).toEqual([]);
  });

  it("finds a file whose content, mode or presence differs, by path only", () => {
    const m = machine();
    const [a, b, c] = m.files;
    writeFileSync(join(m.root, a!.path), "changed by hand\n");
    chmodSync(join(m.root, b!.path), 0o666);
    rmSync(join(m.root, c!.path));
    const d = configDrift(m.root)!;
    expect(d).toEqual([a!.path, b!.path, c!.path].sort());
    if (m.absent[0]) {
      const x = join(m.root, m.absent[0].path);
      mkdirSync(dirname(x), { recursive: true }); writeFileSync(x, "left behind\n");
      expect(configDrift(m.root)).toContain(m.absent[0].path);
    }
  });

  it("is unknown, not clean, without a readable settings.json", () => {
    const m = machine();
    rmSync(join(m.root, "etc/purser/settings/settings.json"));
    expect(configDrift(m.root)).toBeNull();
    expect(existsSync(m.root)).toBe(true);
  });

  it("the guard reads settingsd's answer: a list of paths, or unknown for anything else", () => {
    const env = (status: number | null, stdout: string): GuardEnv => ({ root: mkdtempSync(join(tmpdir(), "drift-g-")), now: () => Date.parse(quiet.at), log: () => undefined,
      run: (cmd) => (cmd[0] === "/usr/libexec/purser/purser-settingsd" && cmd[1] === "--drift" ? { status, stdout } : { status: 1, stdout: "" }) });
    expect(collect(env(0, '["/etc/purser/egress.conf"]\n')).drift).toEqual(["/etc/purser/egress.conf"]);
    expect(collect(env(0, "[]\n")).drift).toEqual([]);
    expect(collect(env(3, "")).drift).toBeNull();
    expect(collect(env(0, '{"not":"a list"}')).drift).toBeNull();
  });

  it("a drifted file alerts the owner (high), and takes no action of its own", () => {
    const f = detect({ ...quiet, drift: ["/etc/purser/egress/allow.conf"] }, emptyState().last);
    expect(f).toEqual([expect.objectContaining({ kind: "config-drift", severity: "high" })]);
    expect(plan(f)).toEqual({ auto: [expect.objectContaining({ action: "alert" })], proposals: [] });
    expect(detect({ ...quiet, drift: null }, emptyState().last)).toEqual([]);
  });
});
