// P06-040: every long-running Purser OS service carries memory, task, file-descriptor and CPU limits.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const D = "appliance/mkosi.extra/usr/lib/systemd/system/";
const LONG_RUNNING = ["purser-settingsd", "purser-egress", "purser-egress-fetch", "purser-fetchd", "purser-guard", "purser-tunnel", "purser-browser", "purser-assistant@", "purser-shell", "purser-network", "purser-lock"];

describe("P06-040: resource limits on Purser OS services", () => {
  for (const u of LONG_RUNNING) it(`${u}.service has MemoryMax, TasksMax, LimitNOFILE and CPUQuota`, () => {
    const s = readFileSync(`${D}${u}.service`, "utf8");
    for (const k of ["MemoryMax=", "TasksMax=", "LimitNOFILE=", "CPUQuota="]) expect(s).toContain(k);
  });
});

// P06-017: the units that read the network or untrusted input (the browser's proxy, the update check and install, a
// DisposableVM conversion, the local model, the attestation feed and quotes) carry cgroup v2 limits too, so one hostile
// input cannot take the machine's memory, processes or CPU. Every unit that sets one sets a real value, never infinity.
const H = "appliance/hardening/mkosi.extra/usr/lib/systemd/system/";
const UNTRUSTED_INPUT = [`${D}purser-web-proxy`, `${D}purser-update-check`, `${D}purser-update-install@`, `${H}purser-dispvm-convert@`, `${H}purser-npu-triage@`, `${H}purser-attest-feed`, `${H}purser-attest-quote@`];

describe("P06-017: cgroup v2 limits on the units that take untrusted input", () => {
  for (const u of UNTRUSTED_INPUT) it(`${u.split("/").pop()}.service has MemoryMax and TasksMax`, () => {
    const s = readFileSync(`${u}.service`, "utf8");
    expect(s).toMatch(/^MemoryMax=\d+[MG]$/m);
    expect(s).toMatch(/^TasksMax=\d+$/m);
  });
  it("no unit lifts a limit to infinity", () => {
    for (const dir of [D, H]) for (const f of readdirSync(dir).filter((n) => n.endsWith(".service"))) {
      expect(readFileSync(`${dir}${f}`, "utf8"), f).not.toMatch(/^(MemoryMax|TasksMax|CPUQuota|LimitNOFILE)=(infinity|0)$/m);
    }
  });
});
