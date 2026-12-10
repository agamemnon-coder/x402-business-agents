// P06-040: every long-running Purser OS service carries memory, task, file-descriptor and CPU limits.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const D = "appliance/mkosi.extra/usr/lib/systemd/system/";
const LONG_RUNNING = ["purser-settingsd", "purser-egress", "purser-egress-fetch", "purser-fetchd", "purser-guard", "purser-tunnel", "purser-browser", "purser-assistant@", "purser-shell", "purser-network", "purser-lock"];

describe("P06-040: resource limits on Purser OS services", () => {
  for (const u of LONG_RUNNING) it(`${u}.service has MemoryMax, TasksMax, LimitNOFILE and CPUQuota`, () => {
    const s = readFileSync(`${D}${u}.service`, "utf8");
    for (const k of ["MemoryMax=", "TasksMax=", "LimitNOFILE=", "CPUQuota="]) expect(s).toContain(k);
  });
});
