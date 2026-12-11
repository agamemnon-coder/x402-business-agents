// P07-017: attestation after every update, configuration change and recovery, not only on request. A quote at every
// boot covers updates and recoveries (both end in a reboot into the new or rescued image), a daily one bounds the gap,
// and a path unit asks for one whenever Purser OS's configuration changes. All three run the one quote service, whose
// evidence N1 checks; none of them can sign or approve anything.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const SYS = "appliance/hardening/mkosi.extra/usr/lib/systemd/system";
const R = (f: string) => readFileSync(`${SYS}/${f}`, "utf8");
const preset = readFileSync("appliance/hardening/mkosi.extra/usr/lib/systemd/system-preset/05-purser-secureblue.preset", "utf8");

describe("attestation triggers", () => {
  it("a quote at every boot and daily", () => {
    const t = R("purser-attest.timer");
    expect(t).toMatch(/^OnBootSec=\d+min$/m);
    expect(t).toMatch(/^OnCalendar=daily$/m);
    expect(t).toMatch(/^Persistent=true$/m);
    expect(t).toMatch(/^Unit=purser-attest\.service$/m);
  });
  it("a quote after a configuration change", () => {
    const p = R("purser-attest-config.path");
    expect(p).toMatch(/^PathChanged=\/etc\/purser$/m);
    expect(p).toMatch(/^Unit=purser-attest\.service$/m);
  });
  it("both enabled in the image, and the service they start stays offline and only quotes", () => {
    expect(preset).toMatch(/^enable purser-attest\.timer$/m);
    expect(preset).toMatch(/^enable purser-attest-config\.path$/m);
    const s = R("purser-attest.service");
    expect(s).toMatch(/PrivateNetwork=yes/);
    expect(s).toMatch(/purser-attest quote "\$n"/);
    expect(s).not.toMatch(/sign|approve|enrol/);
  });
});
