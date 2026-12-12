// P06-013: the kernel's own build options reviewed against KSPP's recommendations (appliance/hardening/src/
// kernelConfig.ts), with the image's command line making up for what the build leaves off. A config that sets the
// options is all "ok"; one that leaves them off shows each gap, unless the image's command line does the same at boot,
// and every such argument the review counts on is really in the image's command line.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { KSPP_RULES, mkosiCmdline, parseKernelConfig, reviewKernelConfig } from "../appliance/hardening/src/kernelConfig.js";

const IMAGE_CMDLINE = [...mkosiCmdline(readFileSync("appliance/mkosi.conf", "utf8")), ...mkosiCmdline(readFileSync("appliance/mkosi.conf.d/50-hardening.conf", "utf8"))];
const hardened = KSPP_RULES.map((r) => (r.want === "y" ? `${r.option}=y` : `# ${r.option} is not set`)).join("\n");

describe("kernel config review (P06-013)", () => {
  it("parses set, module, valued and unset options", () => {
    const c = parseKernelConfig('CONFIG_A=y\nCONFIG_B=m\nCONFIG_C="x"\n# CONFIG_D is not set\n# a comment\n');
    expect([...c]).toEqual([["CONFIG_A", "y"], ["CONFIG_B", "m"], ["CONFIG_C", "x"], ["CONFIG_D", "unset"]]);
  });
  it("a config that follows KSPP is all ok", () => {
    const r = reviewKernelConfig(hardened, []);
    expect(r).toMatchObject({ gaps: 0, compensated: 0, ok: KSPP_RULES.length });
  });
  it("a distribution-like config: each gap named, and what the image's command line makes up for counted as such", () => {
    const fedoraLike = hardened.replace("CONFIG_MODULE_SIG_FORCE=y", "# CONFIG_MODULE_SIG_FORCE is not set").replace("# CONFIG_KEXEC is not set", "CONFIG_KEXEC=y")
      .replace("# CONFIG_BINFMT_MISC is not set", "CONFIG_BINFMT_MISC=m").replace("CONFIG_INIT_ON_FREE_DEFAULT_ON=y", "# CONFIG_INIT_ON_FREE_DEFAULT_ON is not set");
    const r = reviewKernelConfig(fedoraLike, IMAGE_CMDLINE);
    expect(r.items.filter((i) => i.status === "compensated").map((i) => [i.option, i.by])).toEqual([["CONFIG_INIT_ON_FREE_DEFAULT_ON", "init_on_free=1"], ["CONFIG_MODULE_SIG_FORCE", "module.sig_enforce=1"], ["CONFIG_KEXEC", "lockdown=confidentiality"]]);
    expect(r.items.filter((i) => i.status === "gap").map((i) => [i.option, i.have])).toEqual([["CONFIG_BINFMT_MISC", "m"]]);
    // Without the command line, nothing is made up for.
    expect(reviewKernelConfig(fedoraLike, []).gaps).toBe(4);
  });
  it("reads the older names of the mitigations, and refuses a text that is not a config", () => {
    const old = hardened.replace("CONFIG_MITIGATION_RETPOLINE=y", "CONFIG_RETPOLINE=y");
    expect(reviewKernelConfig(old, []).items.find((i) => i.option === "CONFIG_RETPOLINE")?.status).toBe("ok");
    expect(() => reviewKernelConfig("hello", [])).toThrow(/not a kernel configuration/);
  });
  it("every command line argument the review counts on is in the image's command line", () => {
    for (const r of KSPP_RULES) if (r.compensatedBy) expect(IMAGE_CMDLINE, r.option).toContain(r.compensatedBy);
  });
});
