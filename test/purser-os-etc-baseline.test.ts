// P06-031: a system setting changed outside Purser's own files is seen (appliance/shell/src/etcBaseline.ts). A small
// made-up machine: the signed image's /usr with its links and its factory copies, and an /etc filled from it. Findings
// first: a file put in, changed, removed, with other rights, a link that goes elsewhere. Then what is honest: an update
// to a new image, the first boot's own files, and each exception with its reason.
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { CHANGES, etcDrift, etcFinding, type EtcState, links, parseEtcState } from "../appliance/shell/src/etcBaseline.js";
import { emptyState, STATE } from "../appliance/shell/src/guard.js";
import { detect } from "../appliance/shell/src/guard.js";
import { defaults } from "../appliance/shell/src/settings.js";
import { etcPass, settingsd } from "../appliance/shell/src/settingsd.js";

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });

/** The machine after its first boot: links and copies from the image, and the files the first boot makes itself. */
function machine() {
  const root = mkdtempSync(join(tmpdir(), "purser-etc-")); dirs.push(root);
  const put = (p: string, text: string, mode = 0o644) => { const f = join(root, p); mkdirSync(join(f, ".."), { recursive: true, mode: 0o755 }); writeFileSync(f, text); chmodSync(f, mode); };
  const image = (v: string, issue = "Purser OS\n") => { put("usr/lib/os-release", `ID=purser\nIMAGE_VERSION=${v}\n`); put("usr/share/factory/etc/issue", issue); };
  image("1");
  put("usr/lib/tmpfiles.d/purser-etc.conf", "# links\nL  /etc/nsswitch.conf - - - - ../usr/share/factory/etc/nsswitch.conf\nL  /etc/security - - - - ../usr/share/factory/etc/security\nL? /etc/udev - - - - ../usr/share/factory/etc/udev\n");
  put("usr/share/factory/etc/nsswitch.conf", "hosts: files\n"); put("usr/share/factory/etc/security/limits.conf", "\n");
  mkdirSync(join(root, "etc"));
  symlinkSync("../usr/share/factory/etc/nsswitch.conf", join(root, "etc/nsswitch.conf")); symlinkSync("../usr/share/factory/etc/security", join(root, "etc/security"));
  put("etc/issue", "Purser OS\n"); put("etc/passwd", "root:x:0:0\n"); put("etc/shadow", "root:!\n", 0o600); put("etc/purser/update.conf", "CHANNEL=stable\n"); put("etc/adjtime", "0.0\n");
  let state: EtcState | null = null;
  const pass = (v = "1") => { const r = etcDrift(root, v, ["/etc/purser/update.conf"], state)!; state = r.state; return r; };
  return { root, put, image, pass, at: (p: string) => join(root, p), state: () => state };
}
const said = (r: { news: { path: string; what: string }[] }) => r.news.map((n) => `${n.what} ${n.path}`);

describe("P06-031: /etc against the running signed image", () => {
  it("a clean machine says nothing, also on its first pass", () => {
    const m = machine(), first = m.pass();
    expect(first).toMatchObject({ first: true, news: [] });
    expect(etcFinding(first)).toBeNull();
    expect(m.pass()).toMatchObject({ first: false, news: [] });
  });

  it.each<[string, (m: ReturnType<typeof machine>) => void, string[]]>([
    ["a service put in", (m) => m.put("etc/systemd/system/evil.service", "[Service]\n"), ["added systemd/system/evil.service"]],
    ["a sign-in rule put over the image's", (m) => m.put("etc/pam.d/login", "auth sufficient pam_permit.so\n"), ["added pam.d/login"]],
    ["a file of the image with another content", (m) => m.put("etc/issue", "Purser 0S\n"), ["changed issue"]],
    ["a file of the image that others may write", (m) => chmodSync(m.at("etc/issue"), 0o666), ["rights issue"]],
    ["a link that goes elsewhere", (m) => { unlinkSync(m.at("etc/nsswitch.conf")); symlinkSync("/tmp/nsswitch.conf", m.at("etc/nsswitch.conf")); }, ["changed nsswitch.conf"]],
    ["a file where a link belongs", (m) => { unlinkSync(m.at("etc/nsswitch.conf")); m.put("etc/nsswitch.conf", "hosts: files\n"); }, ["changed nsswitch.conf"]],
    ["a link the image needs, gone", (m) => unlinkSync(m.at("etc/security")), ["removed security"]],
    ["a folder everyone may write in", (m) => { mkdirSync(m.at("etc/systemd")); chmodSync(m.at("etc/systemd"), 0o777); }, ["added systemd"]],
    ["an account more", (m) => m.put("etc/passwd", "root:x:0:0\nx:x:0:0\n"), ["account passwd"]],
  ])("finds %s, once", (_, harm, want) => {
    const m = machine();
    m.pass(); harm(m);
    const r = m.pass();
    expect(said(r)).toEqual(want);
    expect(etcFinding(r)).toMatchObject({ severity: want[0]!.startsWith("account") ? "medium" : "high", summary: expect.stringContaining(`/etc/${want[0]!.split(" ")[1]!}`) as string });
    expect(said(m.pass())).toEqual([]);
  });

  it("the same harm done before the guard's first look is told too, in one line", () => {
    const m = machine();
    m.put("etc/systemd/system/evil.service", "x"); m.put("etc/ld.so.preload", "/tmp/x.so\n");
    const r = m.pass();
    expect(said(r)).toEqual(["added ld.so.preload", "added systemd/system/evil.service"]);
    expect(etcFinding(r)!.summary).toMatch(/^the first look at \/etc found 2 system file\(s\) the image does not know/);
  });

  it("changed again after it was told is told again; put right is right, and the next harm counts", () => {
    const m = machine();
    m.pass(); m.put("etc/issue", "a"); m.pass(); m.put("etc/issue", "b");
    expect(said(m.pass())).toEqual(["changed issue"]);
    m.put("etc/issue", "Purser OS\n");
    expect(said(m.pass())).toEqual([]);
    m.put("etc/issue", "a");
    expect(said(m.pass())).toEqual(["changed issue"]);
  });

  it("an update to a new image renews the list: its links and copies count, an old copy nobody touched is no finding, harm still is", () => {
    const m = machine();
    m.pass(); m.put("etc/hosts.allow", "ALL: ALL\n"); m.pass();
    m.image("2", "Purser OS 2\n");
    m.put("usr/lib/tmpfiles.d/new.conf", "L /etc/services - - - - ../usr/share/factory/etc/services\n");
    symlinkSync("../usr/share/factory/etc/services", m.at("etc/services"));
    expect(said(m.pass("2"))).toEqual([]);
    expect(said(m.pass("2"))).toEqual([]);
    m.put("etc/issue", "changed\n"); unlinkSync(m.at("etc/services"));
    expect(said(m.pass("2"))).toEqual(["changed issue", "removed services"]);
  });

  it("what cannot be read is unknown, never clean: no /etc, no factory copy, no image version", () => {
    for (const gone of ["etc", "usr/share/factory/etc", "usr/lib/tmpfiles.d"]) {
      const m = machine(); rmSync(m.at(gone), { recursive: true });
      expect(etcDrift(m.root, "1", [], null), gone).toBeNull();
    }
    expect(etcDrift(machine().root, "", [], null)).toBeNull();
    for (const t of [null, "", "{}", '{"image":"1","seen":{},"told":{},"x":1}']) expect(parseEtcState(t)).toBeNull();
  });

  it("every exception has its reason, and none opens a place that decides who signs in or what starts", () => {
    for (const c of CHANGES) { expect(c.why.length, c.path).toBeGreaterThan(15); expect(["own", "told"]).toContain(c.how); }
    expect(new Set(CHANGES.map((c) => c.path)).size).toBe(CHANGES.length);
    const own = CHANGES.filter((c) => c.how === "own").map((c) => c.path);
    for (const p of own) expect(p).not.toMatch(/\*/);
    for (const p of ["pam.d/login", "sudoers.d/x", "systemd/system/a.service", "ld.so.preload", "ssh/sshd_config", "polkit-1/rules.d/a.rules", "cron.d/a"]) { const m = machine(); m.pass(); m.put(`etc/${p}`, "x"); expect(etcFinding(m.pass()), p).toMatchObject({ severity: "high" }); }
  });

  it("the guard's pass: kept on the machine, one alert in the guard's own findings, a strange name as plain text", () => {
    const m = machine(), logged: object[] = [], log = (e: object) => { logged.push(e); };
    expect(etcPass(m.root, log)).toBeNull();
    m.put("etc/systemd/system/\u001b[2Jx\n.service", "x");
    const e = etcPass(m.root, log)!;
    expect(e.summary).toMatch(/^outside Settings, 1 system file\(s\): \/etc\/systemd\/system\/\?\[2Jx\?\.service \(added\)$/);
    const f = detect({ at: "2026-12-26T10:00:00.000Z", usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: null, selftest: null, fw_drops: 0, link: "", defense: [], etc: e }, emptyState().last);
    expect(f).toMatchObject([{ kind: "config-drift", severity: "high", summary: e.summary }]);
    expect(etcPass(m.root, log)).toBeNull();
    expect(JSON.parse(readFileSync(join(m.root, STATE, "../etc.json"), "utf8"))).toMatchObject({ image: "1" });
    expect(logged).toEqual([]);
    rmSync(m.at("usr/lib/tmpfiles.d"), { recursive: true });
    expect(etcPass(m.root, log)).toBeNull();
    expect(logged).toMatchObject([{ event: "guard.etc_unknown" }]);
  });

  it("what the owner changes in Settings is no finding; the same file changed by somebody else is", () => {
    const m = machine(), log = () => {}, file = m.at("etc/purser/settings/settings.json");
    const d = settingsd({ root: m.root, run: () => ({ status: 0, stdout: "", stderr: "" }), touch: () => ({ ok: true }), now: () => Date.now(), log, hostname: () => "h" });
    m.put("etc/purser/settings/settings.json", JSON.stringify({ ...defaults(), radios: { ...defaults().radios, wifi: true } }));
    etcPass(m.root, log);
    const was = readFileSync(file, "utf8");
    // Somebody changed another of Purser's files just before: Settings takes only what it wrote itself.
    m.put("etc/purser/pq-key-host.json", "{}");
    expect(d.handle({ op: "change", key: "radios.wifi", value: false })).toMatchObject({ ok: true });
    expect(readFileSync(file, "utf8")).not.toBe(was);
    expect(etcPass(m.root, log)!.summary).toBe("outside Settings, 1 system file(s): /etc/purser/pq-key-host.json (added)");
    expect(etcPass(m.root, log)).toBeNull();
    writeFileSync(file, was);
    expect(etcPass(m.root, log)!.summary).toBe("outside Settings, 1 system file(s): /etc/purser/settings/settings.json (changed)");
  });

  it("reads the image's real links: every one of them goes into /usr", () => {
    const root = mkdtempSync(join(tmpdir(), "purser-links-")); dirs.push(root);
    cpSync("appliance/mkosi.extra/usr/lib/tmpfiles.d", join(root, "usr/lib/tmpfiles.d"), { recursive: true });
    const l = links(root)!;
    expect(l.size).toBeGreaterThan(15);
    expect(l.get("security")).toEqual({ to: "../usr/share/factory/etc/security", must: true });
    expect(l.get("udev")!.must).toBe(false);
  });
});
