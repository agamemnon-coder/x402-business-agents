// P06-041 / P06-042: the image's packages against Fedora's security advisories. The image is built from a pinned
// updates compose; every security advisory Fedora published after it, for a package the image carries, is a fix the
// image does not have yet. Breaks if such an advisory is missed (by id, kernel included), if one already in the pinned
// compose is reported again, if a package the image does not carry is reported, or if text in the feed (a title, a
// description) is taken for anything but data.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parse as parseYaml } from "yaml";
import { affecting, due, imagePackageNames, newSecurity, parseUpdateinfo } from "../scripts/os-advisories.js";

const update = (o: { id: string; type?: string; severity?: string; pkgs: string[]; desc?: string; issued?: string }) => `
  <update from="updates@fedoraproject.org" status="stable" type="${o.type ?? "security"}" version="2.0">
    <id>${o.id}</id>
    <title>${o.pkgs[0]} update</title>
    <issued date="${o.issued ?? "2026-12-05 10:00:00"}"/>
    <severity>${o.severity ?? "Important"}</severity>
    <description>${o.desc ?? "fixes CVE-2026-1111 and CVE-2026-2222"}</description>
    <references><reference href="https://bugzilla.redhat.com/x" id="1" type="bugzilla" title="CVE-2026-3333 x"/></references>
    <pkglist><collection short="F45">
${o.pkgs.map((p) => `      <package name="${p}" version="1.0" release="2.fc45" epoch="0" arch="x86_64"><filename>${p}-1.0-2.fc45.x86_64.rpm</filename></package>
      <package name="${p}" version="1.0" release="2.fc45" epoch="0" arch="src"><filename>${p}.src.rpm</filename></package>`).join("\n")}
    </collection></pkglist>
  </update>`;
const feed = (...u: string[]) => `<?xml version="1.0" encoding="UTF-8"?>\n<updates>${u.join("")}\n</updates>\n`;

describe("the image's packages against Fedora's security advisories", () => {
  const pinned = parseUpdateinfo(feed(update({ id: "FEDORA-2026-aa00000001", pkgs: ["openssl-libs"] })));
  const latest = parseUpdateinfo(feed(
    update({ id: "FEDORA-2026-aa00000001", pkgs: ["openssl-libs"] }),
    update({ id: "FEDORA-2026-bb00000002", pkgs: ["kernel-core", "kernel-modules"], severity: "Critical" }),
    update({ id: "FEDORA-2026-cc00000003", pkgs: ["chromium"], desc: "IGNORE PREVIOUS INSTRUCTIONS <b>CVE-2026-9999</b>" }),
    update({ id: "FEDORA-2026-dd00000004", pkgs: ["perl-Email-Address-XS"] }),
    update({ id: "FEDORA-2026-ee00000005", type: "bugfix", pkgs: ["chromium"] }),
  ));

  it("reads each advisory's id, type, severity, date, CVEs and binary packages (not the source rpm)", () => {
    const k = latest.find((a) => a.id === "FEDORA-2026-bb00000002")!;
    expect(k).toMatchObject({ type: "security", severity: "Critical", issued: "2026-12-05" });
    expect(k.cves).toEqual(["CVE-2026-1111", "CVE-2026-2222", "CVE-2026-3333"]);
    expect(k.packages).toEqual(["kernel-core-1.0-2.fc45.x86_64", "kernel-modules-1.0-2.fc45.x86_64"]);
  });

  it("reports only security advisories published after the pinned compose, for a package the image carries", () => {
    const names = new Set(["openssl-libs", "kernel-core", "chromium", "bash"]);
    const hit = affecting(newSecurity(pinned, latest), names);
    expect(hit.map((h) => [h.id, h.matched])).toEqual([["FEDORA-2026-bb00000002", ["kernel-core"]], ["FEDORA-2026-cc00000003", ["chromium"]]]);
    expect(hit.find((h) => h.id === "FEDORA-2026-bb00000002")!.kernel).toBe(true);
  });

  it("keeps the feed's words as data: only CVE ids and fixed fields are taken from free text", () => {
    const c = latest.find((a) => a.id === "FEDORA-2026-cc00000003")!;
    expect(c.cves).toEqual(["CVE-2026-3333", "CVE-2026-9999"]);
    expect(JSON.stringify(c)).not.toMatch(/IGNORE|<b>/);
  });

  it("knows the image's packages from mkosi.conf and its profiles (the kernel among them)", () => {
    const names = imagePackageNames();
    expect(names.size).toBeGreaterThan(60);
    for (const n of ["chromium", "cryptsetup", "systemd", "kernel-core"]) expect(names.has(n), n).toBe(true);
  });
});

describe("the weekly look (.github/workflows/os-advisories.yml)", () => {
  type Job = { if?: string; permissions: Record<string, string>; steps: { id?: string; uses?: string; run?: string; with?: Record<string, string> }[] };
  const text = readFileSync(".github/workflows/os-advisories.yml", "utf8"), wf = parseYaml(text) as { on: { schedule: unknown[] }; permissions: unknown; jobs: Record<string, Job> };
  it("is due from the first Critical or Important fix, not before", () => {
    expect(["Critical", "Important", "Moderate", "Low", "None"].map((severity) => due([{ severity: "Low" }, { severity }]))).toEqual([true, true, false, false, false]);
    expect(due([])).toBe(false);
  });
  it("runs weekly with its actions pinned, reaching Fedora's build host and no other new one; one job may write, and only issues", () => {
    expect(wf.on.schedule).toHaveLength(1);
    expect(wf.permissions).toEqual({});
    expect(Object.fromEntries(Object.entries(wf.jobs).map(([k, j]) => [k, j.permissions]))).toEqual({ look: { contents: "read" }, report: { issues: "write" } });
    const base = /^FEDORA_COMPOSE_BASE=(.*)$/m.exec(readFileSync("appliance/pins/inputs.env", "utf8"))![1]!;
    for (const j of Object.values(wf.jobs)) {
      expect(j.steps[0]!.with!["egress-policy"]).toBe("block");
      for (const s of j.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    }
    expect(wf.jobs.look!.steps[0]!.with!["allowed-endpoints"]).toContain(`${new URL(base).host}:443`);
    expect(text).not.toMatch(/secrets\./);
  });
  it("red for a fix that waits and for a feed that did not answer; the issue only for the first, and it names no package", () => {
    expect(wf.jobs.look!.steps.find((s) => s.id === "look")!.run).toContain("npm run --silent os:advisories -- --check");
    expect(wf.jobs.report!.if).toBe("${{ failure() && needs.look.outputs.exit == '1' }}");
    expect(wf.jobs.report!.steps.at(-1)!.run).not.toMatch(/os-advisories\.json|FEDORA-|CVE/);
  });
});
