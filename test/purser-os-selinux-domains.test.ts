// P06-016: the SELinux domains of the Workstation's own services, and the check that stops an image build. Refusals
// first: a service nobody wrote down, one unconfined without a real reason, a unit that does not name its domain, a
// domain the compiled policy does not hold or holds as unconfined or permissive. Then the record against the units.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { contexts, declared, type Entry, type Facts, main, problems, readUnits, typesOf, type Unit } from "../appliance/hardening/selinux/domains.js";

const ROOT = join(import.meta.dirname, ".."), WS = join(ROOT, "appliance/workstation"), UNITS = join(WS, "rootfs/usr/lib/systemd");
const te = readFileSync(join(WS, "selinux/purserws.te"), "utf8"), fc = readFileSync(join(WS, "selinux/purserws.fc"), "utf8");
const record = JSON.parse(readFileSync(join(WS, "selinux/domains.json"), "utf8")) as { schema: string; units: Record<string, Entry> };
const cf = readFileSync(join(WS, "Containerfile"), "utf8");
const own = declared(te);
const facts = (x: Partial<Record<keyof Facts, string[]>> = {}): Facts => ({ types: new Set(x.types ?? [...own]), unconfined: new Set(x.unconfined ?? ["unconfined_t"]), permissive: new Set(x.permissive ?? []) });
// The image's units: the Workstation's own, and the four the Containerfile copies from the appliance.
const shared = [...cf.matchAll(/^COPY ((?:hardening\/)?mkosi\.extra\/usr\/lib\/systemd\/system\/(purser-[a-z-]+\.service)) \/usr\/lib\//gm)].map((m): Unit => ({ name: m[2]!, text: readFileSync(join(ROOT, "appliance", m[1]!), "utf8") }));
const units = [...readUnits([join(UNITS, "system"), join(UNITS, "user")], new Set(Object.keys(record.units))), ...shared];
const reason = "root for one command that only takes something away, no network";
const mini = (e: Entry | null, text = "[Service]\nExecStart=/usr/bin/node x.mjs\n", f = facts()) =>
  problems({ record: { schema: "purser.selinux-domains/v1", units: e ? { "purser-x.service": e } : {} }, te: "purserws_domain(purserws_x_t)\n", units: [{ name: "purser-x.service", text }], facts: f }).filter((p) => !p.startsWith("purserws_x_t: declared"));
const X = "[Service]\nSELinuxContext=-system_u:system_r:purserws_x_t:s0\n", withX = (x: Partial<Record<keyof Facts, string[]>> = {}) => facts({ types: ["purserws_x_t"], ...x });

describe("P06-016: the image build stops", () => {
  it("at a service nobody wrote down, and at one that is unconfined without a real reason", () => {
    expect(mini(null)).toEqual(["purser-x.service: neither a domain nor a reason in domains.json"]);
    expect(mini({ unconfined: "it is fine" })).toEqual(["purser-x.service: unconfined without a real reason"]);
    expect(mini({ unconfined: " ".repeat(80) })).toEqual(["purser-x.service: unconfined without a real reason"]);
    expect(mini({ unconfined: reason })).toEqual([]);
    expect(mini({ unconfined: reason, domain: "purserws_x_t" })).toEqual(["purser-x.service: give exactly one of domain or unconfined"]);
    expect(mini({})).toHaveLength(1);
  });
  it("at a unit that does not enter its domain, or names one while the record says unconfined", () => {
    expect(mini({ domain: "purserws_x_t" }, "[Service]\n", withX())).toEqual(["purser-x.service: SELinuxContext=-system_u:system_r:purserws_x_t:s0 is missing"]);
    // Without the dash a machine that lacks the module would not start the service at all.
    expect(mini({ domain: "purserws_x_t" }, X.replace("=-", "="), withX())).toHaveLength(1);
    expect(mini({ domain: "purserws_x_t" }, `${X}SELinuxContext=-system_u:system_r:unconfined_service_t:s0\n`, withX())).toHaveLength(1);
    expect(mini({ unconfined: reason }, X)).toHaveLength(1);
    expect(mini({ domain: "purserws_x_t" }, X, withX())).toEqual([]);
  });
  it("at a domain the compiled policy does not hold, or holds as unconfined or permissive", () => {
    expect(mini({ domain: "purserws_x_t" }, X, facts({ types: [] }))).toEqual(["purser-x.service: purserws_x_t is not in the compiled policy"]);
    expect(mini({ domain: "purserws_x_t" }, X, withX({ unconfined: ["purserws_x_t"] }))).toEqual(["purser-x.service: purserws_x_t is unconfined in the compiled policy"]);
    expect(mini({ domain: "purserws_x_t" }, X, withX({ permissive: ["purserws_x_t"] }))).toEqual(["purser-x.service: purserws_x_t is permissive in the compiled policy"]);
    expect(mini({ domain: "unconfined_service_t" }, X.replace("purserws_x_t", "unconfined_service_t"), facts({ types: ["unconfined_service_t"] }))).toEqual(["purser-x.service: unconfined_service_t is not one of our module's domains"]);
  });
  it("at a module that loosens itself, a record of another shape, a unit that is gone, and no units at all", () => {
    const go = (x: { record?: unknown; te?: string; units?: Unit[] }) => problems({ record, te, units, facts: facts(), ...x });
    expect(go({ te: `${te}\npermissive purserws_llm_t;\n` })).toContain("the module makes a domain permissive or unconfined");
    expect(go({ te: `${te}\nunconfined_domain(purserws_llm_t)\n` })).toContain("the module makes a domain permissive or unconfined");
    expect(go({ record: { units: {} } })).toHaveLength(1);
    expect(go({ record: null })).toHaveLength(1);
    expect(go({ units: [] })).toContain("no Purser unit was found to check");
    expect(go({ units: units.filter((u) => u.name !== "purser-gated.service") })).toEqual(["purser-gated.service: in the record, but not in the image"]);
  });
});

describe("P06-016: the Workstation's record, module and units agree", () => {
  it("every service of the image is in it, and nothing is wrong", () => {
    expect(shared.map((u) => u.name).sort()).toEqual(["purser-honey-plant.service", "purser-honey-replant.service", "purser-seal-check.service", "purser-tpm-lockout.service"]);
    expect(units.length).toBeGreaterThan(50);
    expect(problems({ record, te, units, facts: facts() })).toEqual([]);
  });
  it("the ones that face the network, a download or a device are confined; the way back in never is", () => {
    const d = (n: string) => record.units[`${n}.service`]?.domain;
    expect(["purser-uptime-egress", "purser-turnstone-egress", "purser-uptime", "purser-llm@", "purser-llm-fetch@", "purser-key-info@", "purser-llm-proxy@", "purser-turnstone-mcp-relay", "purser-guard-send"].map(d)).toEqual(["purserws_egress_t", "purserws_egress_t", "purserws_uptime_t", "purserws_llm_t", "purserws_llmfetch_t", "purserws_keyinfo_t", "purserws_relay_t", "purserws_relay_t", "purserws_send_t"]);
    // A module that has never been booted must not stand between the owner and the laptop, or keep an agent running.
    for (const n of ["purser-key-trial", "purser-key-open@", "purser-update-rollback", "purser-key-away", "purser-lockdown", "purser-guard"]) expect(d(n)).toBeUndefined();
  });
  it("each domain may be entered under NoNewPrivileges, and each of its file types is labelled, on an older machine too", () => {
    expect(te).toContain("init_nnp_daemon_domain($1)");
    for (const m of fc.matchAll(/object_r:(\w+),s0/g)) expect(te).toMatch(new RegExp(`^type ${m[1]};$`, "m"));
    const tmp = readFileSync(join(WS, "rootfs/usr/lib/tmpfiles.d/purser-selinux.conf"), "utf8");
    expect([...tmp.matchAll(/^(\S+) (\S+) (.*)$/gm)].filter((m) => !m[0].startsWith("#")).map((m) => [m[1], m[2], m[3]])).toEqual([["Z", "/var/lib/private/purser-uptime", "- - - -"], ["Z", "/var/lib/purser-llm", "- - - -"], ["Z", "/var/lib/private/purser-guard-send", "- - - -"]]);
  });
  it("the Containerfile compiles, links and checks in a stage of its own, and installs only what passed", () => {
    const stage = cf.slice(cf.indexOf("FROM ${BASE} AS selinux"), cf.indexOf("\nFROM ${BASE}\n"));
    for (const w of ["selinux-policy-devel", "purserws.pp", "seinfo -a unconfined_domain_type", "seinfo --permissive", "node-24 domains.ts domains.json purserws.te facts units/system units/user"]) expect(stage).toContain(w);
    for (const u of shared) expect(stage).toContain(`mkosi.extra/usr/lib/systemd/system/${u.name}`);
    for (const d of own) expect(stage).toMatch(new RegExp(`for d in [a-z ]*\\b${d.slice("purserws_".length, -2)}\\b`));
    expect(cf.slice(cf.indexOf("\nFROM ${BASE}\n"))).toMatch(/COPY --from=selinux \/build\/purserws\.pp [\s\S]*semodule -N -s targeted -X 300 -i \/usr\/share\/selinux\/packages\/purserws\.pp/);
  });
  it("the appliance compiles its module where the compiler is, and its settings step is not caught in the daemon's domain", () => {
    const conf = readFileSync(join(ROOT, "appliance/mkosi.conf.d/53-selinux.conf"), "utf8"), S = join(ROOT, "appliance/hardening/selinux");
    expect(conf).toContain("BuildScripts=%D/hardening/selinux/mkosi.build.selinux.chroot");
    expect(readFileSync(join(S, "mkosi.postinst.selinux.chroot"), "utf8")).not.toMatch(/^[^#]*(devel\/Makefile|checkmodule)/m);
    expect(contexts(readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/systemd/system/purser-settings-apply.service"), "utf8"))).toEqual(["-system_u:system_r:unconfined_service_t:s0"]);
  });
});

describe("P06-016: the check as the build runs it", () => {
  const dir = mkdtempSync(join(tmpdir(), "selinux-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const lay = (o: { unconfined?: string } = {}) => {
    mkdirSync(join(dir, "facts"), { recursive: true }); mkdirSync(join(dir, "system"), { recursive: true });
    writeFileSync(join(dir, "facts/types"), `\nTypes: 5000\n${[...own, ...Array.from({ length: 200 }, (_, i) => `filler${i}_t`)].map((t) => `   ${t}`).join("\n")}\n`);
    writeFileSync(join(dir, "facts/unconfined"), o.unconfined ?? "\n   attribute unconfined_domain_type;\n\tunconfined_t\n");
    writeFileSync(join(dir, "facts/permissive"), "\nPermissive Types: 1\n   type bootupd_t, daemon, domain;\n");
    for (const u of units.filter((x) => !x.name.startsWith("user/"))) writeFileSync(join(dir, "system", u.name), u.text);
  };
  const run = () => main([join(WS, "selinux/domains.json"), join(WS, "selinux/purserws.te"), join(dir, "facts"), join(dir, "system"), join(UNITS, "user")]);
  it("passes the image as it is, refuses one more service, and refuses when the policy could not be read", () => {
    const err = vi.spyOn(process.stderr, "write").mockReturnValue(true), out = vi.spyOn(process.stdout, "write").mockReturnValue(true);
    try {
      lay(); expect(run()).toBe(0);
      writeFileSync(join(dir, "system/purser-new.service"), "[Service]\nExecStart=/usr/bin/true\n"); expect(run()).toBe(1);
      expect(err.mock.calls.join("")).toContain("purser-new.service: neither a domain nor a reason");
      rmSync(join(dir, "system/purser-new.service")); lay({ unconfined: "" }); expect(run()).toBe(1);
      expect(main([])).toBe(2);
    } finally { err.mockRestore(); out.mockRestore(); }
  });
  it("reads setools' listings: names only, never the header", () => {
    expect([...typesOf("\nTypes: 2\n   a_t\n   type b_t, domain, x_t_y;\n")]).toEqual(["a_t", "b_t"]);
    expect(readdirSync(join(UNITS, "system")).filter((f) => f.startsWith("purser-") && f.endsWith(".service")).every((f) => Object.hasOwn(record.units, f))).toBe(true);
  });
});
