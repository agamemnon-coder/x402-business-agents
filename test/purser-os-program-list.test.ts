// P06-024: the program list on the Workstation. A program starts from Downloads, a temporary folder or a stick only when
// the owner listed exactly that file; the image's own programs are allowed before any rule can say no, so the list
// cannot lock anyone out. The rules are read here as fapolicyd reads them (first match wins); the owner's command runs
// on a temporary root with a stand-in for fapolicyd's own tool; the guard tells a refusal once.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { collect, detect, emptyState, plan, type Signals } from "../appliance/shell/src/guard.js";

const WS = join(import.meta.dirname, "../appliance/workstation"), ETC = join(WS, "rootfs/etc/fapolicyd");
const files = readdirSync(join(ETC, "rules.d")).sort();
const lines = files.flatMap((f) => readFileSync(join(ETC, "rules.d", f), "utf8").split("\n")).filter((l) => l && !l.startsWith("#"));
const sets = Object.fromEntries(lines.filter((l) => l.startsWith("%")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).split(",")]));
/** The first rule that matches a start, as fapolicyd.rules(5) says: dir is a prefix, glob's * stops at a slash. */
const start = (path: string, listed = false, extra: string[] = []): string => {
  const all = [...lines]; all.splice(all.length - 1, 0, ...extra);
  for (const l of all.filter((x) => !x.startsWith("%"))) {
    const m = /^(\w+) perm=(\w+) all : (?:(all)|(\w+)=(\S+))$/.exec(l);
    if (!m) throw new Error(`not a rule this test can read: ${l}`);
    if (m[2] !== "any" && m[2] !== "execute") continue;
    const values = m[5] ? (sets[m[5]] ?? [m[5]]) : [];
    const hit = m[3] === "all" || (m[4] === "trust" && listed) || (m[4] === "dir" && values.some((v) => path.startsWith(v)))
      || (m[4] === "path" && values.some((v) => new RegExp(`^${v.replace(/^glob:/, "").replace(/[\\.]/g, "\\$&").replace(/\*/g, "[^/]*")}$`).test(path)));
    if (hit) return m[1]!;
  }
  return "none";
};

describe("P06-024: what may start from where", () => {
  it("a file a page, a message or a stick left does not start, however deep, unless it is listed", () => {
    for (const p of ["/tmp/x", "/tmp/a/b/x", "/var/tmp/x", "/dev/shm/x", "/run/user/1000/x", "/run/media/o/STICK/setup", "/var/home/o/Downloads/x", "/home/o/Downloads/a/b/c/d/e/f/x"]) {
      expect(start(p), p).toBe("deny_syslog");
      expect(start(p, true), p).toBe("allow");
    }
  });
  it("the image's own programs come first, whatever a later rule says: no rule can lock the owner out", () => {
    expect(lines[0]).toBe("allow perm=any all : dir=/usr/");
    expect(files[0]).toBe("10-purser-system.rules");
    for (const p of ["/usr/bin/bash", "/usr/libexec/gdm-session-worker", "/usr/bin/node-24", "/usr/bin/bootc"]) expect(start(p, false, ["deny_syslog perm=execute all : all"])).toBe("allow");
    // Opening and reading is never refused, anywhere: only starting is.
    for (const l of lines.filter((x) => x.startsWith("deny"))) expect(l).toContain(" perm=execute ");
    expect(lines.at(-1)).toBe("allow perm=any all : all");
    expect(start("/var/home/o/bin/x")).toBe("allow");
  });
  it("only the owner's list counts, by SHA-256, and it is really on", () => {
    const conf = readFileSync(join(ETC, "fapolicyd.conf"), "utf8");
    for (const w of [/^permissive = 0$/m, /^trust = file$/m, /^integrity = sha256$/m]) expect(conf).toMatch(w);
    // Every file system a stick usually has, NTFS (both drivers) and UDF included: one that is not named is not watched.
    for (const fs of ["btrfs", "tmpfs", "vfat", "exfat", "ext4", "xfs", "ext2", "ext3", "ntfs", "ntfs3", "fuseblk", "udf", "iso9660", "hfsplus", "f2fs"]) expect(/^watch_fs = (.*)$/m.exec(conf)![1]!.split(",")).toContain(fs);
  });
  it("a daemon that keeps failing stays off instead of trying for ever, and the boot menu can leave it out", () => {
    const d = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/fapolicyd.service.d/50-purser.conf"), "utf8");
    for (const w of ["StartLimitBurst=3", "StartLimitIntervalSec=10min", "ConditionKernelCommandLine=!purser.programs=off"]) expect(d).toContain(w);
  });
  it("the image build drops Fedora's own rules, reads ours with fapolicyd's parser and stops when /usr is not first", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    expect(cf).toMatch(/dnf -y install \$ca [^\n]*\$common/); expect(cf).toMatch(/common="[^"]*\bfapolicyd fapolicyd-selinux"/);
    for (const w of ["! -name '[0-9][0-9]-purser-*.rules' -delete", "fapolicyd-cli --check-rules", "fapolicyd-cli --ftype /usr/bin/true", `= "allow perm=any all : dir=/usr/" ]`]) expect(cf).toContain(w);
    expect(cf).toMatch(/systemctl enable [^;]*fapolicyd\.service/s);
  });
});

describe("P06-024: the owner's command", () => {
  const root = mkdtempSync(join(tmpdir(), "programs-"));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "etc/fapolicyd/trust.d"), { recursive: true }); mkdirSync(join(root, "etc/fapolicyd/rules.d")); mkdirSync(join(root, "bin")); mkdirSync(join(root, "dl"));
  const bin = (n: string, body: string) => { writeFileSync(join(root, "bin", n), `#!/bin/bash\n${body}\n`); chmodSync(join(root, "bin", n), 0o755); };
  bin("id", "echo ${FAKE_UID:-0}"); bin("systemctl", `echo "$*" >>${root}/calls; [ "$2" != is-active ]`); bin("fagenrules", ":");
  // fapolicyd-cli --file add <path> --trust-file <name>: one line "path size sha256", as the real one writes it.
  bin("fapolicyd-cli", `[ "$1" = --file ] || exit 0; [ "$2" = add ] || exit 3; echo "$3 $(stat -c %s "$3") $(sha256sum "$3" | cut -d' ' -f1)" >>${root}/etc/fapolicyd/trust.d/$5`);
  const script = join(root, "purser-programs");
  writeFileSync(script, readFileSync(join(WS, "rootfs/usr/bin/purser-programs"), "utf8").replaceAll("/etc/fapolicyd", join(root, "etc/fapolicyd")));
  const run = (args: string[], uid = "0") => spawnSync("bash", [script, ...args], { encoding: "utf8", env: { PATH: `${root}/bin:/usr/bin:/bin`, FAKE_UID: uid } });
  const list = () => { try { return readFileSync(join(root, "etc/fapolicyd/trust.d/purser-owner"), "utf8").split("\n").filter(Boolean); } catch { return []; } };
  const f = join(root, "dl/tool one"), g = join(root, "dl/tool");
  writeFileSync(f, "one"); writeFileSync(g, "two");

  it("changes nothing without the owner's password, and takes only a real file", () => {
    for (const a of [["allow", f], ["remove", f], ["home", "on"], ["off"]]) { const r = run(a, "1000"); expect(r.status, a[0]).toBe(1); expect(r.stderr).toContain("run0 purser-programs"); }
    expect(run(["allow", join(root, "dl")]).status).toBe(1);
    expect(run(["allow", join(root, "dl/none")]).status).toBe(1);
    expect(run(["allow"]).status).toBe(1);
    expect(run(["home", "maybe"]).status).toBe(1);
    expect(list()).toEqual([]);
  });
  it("lists a file by its SHA-256, once, and takes only that line out again, also when the file is gone", () => {
    expect(run(["allow", f]).status).toBe(0); expect(run(["allow", g]).status).toBe(0);
    writeFileSync(f, "one, newer"); const again = run(["allow", f]); expect(again.stdout).toMatch(/SHA-256: {3}[0-9a-f]{64}/);
    expect(list()).toHaveLength(2); expect(list().find((l) => l.startsWith(f))).toContain(" 10 ");
    rmSync(f); expect(run(["remove", f]).status).toBe(0);
    expect(list()).toHaveLength(1); expect(list()[0]).toContain(`${g} 3 `);
    const r = run(["remove", f]); expect(r.status).toBe(1); expect(r.stderr).toContain("was not in the list");
    expect(list()).toHaveLength(1);
  });
  it("closing the whole home is the owner's choice, and is undone by the same command", () => {
    const h = join(root, "etc/fapolicyd/rules.d/31-purser-home.rules");
    expect(run(["home", "on"]).status).toBe(0);
    const extra = readFileSync(h, "utf8").split("\n").filter((l) => l.startsWith("deny"));
    expect(start("/var/home/o/bin/x", false, extra)).toBe("deny_syslog"); expect(start("/var/home/o/bin/x", true, extra)).toBe("allow"); expect(start("/usr/bin/bash", false, extra)).toBe("allow");
    expect(run(["home", "off"]).status).toBe(0); expect(() => readFileSync(h)).toThrow();
  });
});

describe("P06-024: the guard tells a refused start, once", () => {
  const at = "2026-12-25T10:00:00.000Z", now = Date.parse(at);
  const line = (n: number, path: string, dec = "deny_syslog") => JSON.stringify({ __REALTIME_TIMESTAMP: String(1_798_000_000_000_000 + n), MESSAGE: `rule=3 dec=${dec} perm=execute uid=1000 exe=/usr/bin/bash : path=${path}` });
  const env = (out: string) => ({ root: "/nonexistent", now: () => now, log: () => undefined, run: (c: string[]) => ({ status: 0, stdout: c.includes("fapolicyd.service") ? out : "" }) });
  const sig = (programs: string[]): Signals => ({ at, usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], programs });
  it("reads only refused starts, and keeps a hostile file name plain", () => {
    const s = collect(env([line(1, "/tmp/x"), line(2, "/tmp/ok", "allow"), line(3, "/tmp/\u001b[31mred\u202e"), JSON.stringify({ MESSAGE: "dec=deny_syslog perm=open uid=0 exe=/a : path=/b" })].join("\n")));
    expect(s.programs).toEqual(["1798000000000001 /tmp/x", "1798000000000003 /tmp/?[31mred?"]);
  });
  it("a very long name is told too: it cannot hide the refusal", () => {
    expect(collect(env(line(1, `/tmp/${"a".repeat(900)}`))).programs).toEqual([`1798000000000001 /tmp/${"a".repeat(115)}`]);
  });
  it("alerts and does nothing else; the same refusal is not told again the next minute", () => {
    const f = detect(sig(["1 /tmp/x", "2 /tmp/x"]), emptyState().last);
    expect(f).toMatchObject([{ kind: "program-refused", severity: "medium", summary: "2 start(s) of a program that is not on the list refused: /tmp/x" }]);
    expect(plan(f)).toMatchObject({ auto: [{ action: "alert" }], proposals: [] });
    expect(detect(sig(["1 /tmp/x"]), { ...emptyState().last, programs: ["1 /tmp/x"] })).toEqual([]);
    expect(detect(sig([]), emptyState().last)).toEqual([]);
    expect(detect(sig(Array.from({ length: 12 }, (_, i) => `${i} /tmp/x`)), emptyState().last)).toMatchObject([{ severity: "high" }]);
  });
});
