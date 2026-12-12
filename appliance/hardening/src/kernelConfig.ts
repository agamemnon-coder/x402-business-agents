// P06-013: a review of the kernel's own build options against the Kernel Self Protection Project's recommendations
// (https://kspp.github.io/Recommended_Settings, "x86_64" and "CONFIG" sections), so the Fedora kernel the image takes
// is held to a written baseline, not assumed. Reads a kernel .config (the image's /usr/lib/modules/<version>/config, or
// /proc/config.gz decompressed) and the image's own kernel command line: an option the build leaves off can be made up
// for at boot (lockdown=confidentiality, module.sig_enforce=1, init_on_free=1 ...), and the review says which.
//
//   ok           the build sets the option as recommended
//   compensated  it does not, and the command line argument named does the same at boot
//   gap          neither: listed, with why it matters
// Pure: the texts in, the review out. `purser-hardening kernel-config` runs it on the device or the build machine.

export interface KernelRule { option: string; want: "y" | "unset"; why: string; compensatedBy?: string; aliases?: string[] }

export const KSPP_RULES: readonly KernelRule[] = [
  { option: "CONFIG_STRICT_KERNEL_RWX", want: "y", why: "kernel text read-only, data not executable" },
  { option: "CONFIG_STRICT_MODULE_RWX", want: "y", why: "the same for modules" },
  { option: "CONFIG_RANDOMIZE_BASE", want: "y", why: "KASLR" },
  { option: "CONFIG_RANDOMIZE_MEMORY", want: "y", why: "randomised kernel memory regions" },
  { option: "CONFIG_STACKPROTECTOR_STRONG", want: "y", why: "stack canaries in the kernel" },
  { option: "CONFIG_VMAP_STACK", want: "y", why: "guard pages around kernel stacks" },
  { option: "CONFIG_HARDENED_USERCOPY", want: "y", why: "bounds on copies between kernel and user memory" },
  { option: "CONFIG_FORTIFY_SOURCE", want: "y", why: "checked string and memory functions in the kernel" },
  { option: "CONFIG_SLAB_FREELIST_RANDOM", want: "y", why: "randomised slab free lists" },
  { option: "CONFIG_SLAB_FREELIST_HARDENED", want: "y", why: "free-list pointer hardening" },
  { option: "CONFIG_SHUFFLE_PAGE_ALLOCATOR", want: "y", why: "page allocator randomisation", compensatedBy: "page_alloc.shuffle=1" },
  { option: "CONFIG_INIT_ON_ALLOC_DEFAULT_ON", want: "y", why: "memory zeroed when allocated", compensatedBy: "init_on_alloc=1" },
  { option: "CONFIG_INIT_ON_FREE_DEFAULT_ON", want: "y", why: "memory zeroed when freed (also against cold-boot reads)", compensatedBy: "init_on_free=1" },
  { option: "CONFIG_INIT_STACK_ALL_ZERO", want: "y", why: "kernel stack variables zeroed" },
  { option: "CONFIG_SCHED_STACK_END_CHECK", want: "y", why: "kernel stack overflow detection" },
  { option: "CONFIG_BUG_ON_DATA_CORRUPTION", want: "y", why: "stop on detected list corruption", compensatedBy: "oops=panic" },
  { option: "CONFIG_LIST_HARDENED", want: "y", why: "linked-list integrity checks" },
  { option: "CONFIG_SECURITY_LOCKDOWN_LSM", want: "y", why: "kernel lockdown available" },
  { option: "CONFIG_MODULE_SIG", want: "y", why: "signed modules" },
  { option: "CONFIG_MODULE_SIG_FORCE", want: "y", why: "unsigned modules refused", compensatedBy: "module.sig_enforce=1" },
  { option: "CONFIG_SECCOMP_FILTER", want: "y", why: "system call filters (systemd's SystemCallFilter=)" },
  { option: "CONFIG_X86_KERNEL_IBT", want: "y", why: "Intel CET indirect branch tracking in the kernel" },
  { option: "CONFIG_X86_USER_SHADOW_STACK", want: "y", why: "CET shadow stacks for user programs (glibc.cpu.x86_shstk)" },
  { option: "CONFIG_MITIGATION_PAGE_TABLE_ISOLATION", want: "y", why: "Meltdown", aliases: ["CONFIG_PAGE_TABLE_ISOLATION"] },
  { option: "CONFIG_MITIGATION_RETPOLINE", want: "y", why: "Spectre v2", aliases: ["CONFIG_RETPOLINE"] },
  { option: "CONFIG_LEGACY_VSYSCALL_NONE", want: "y", why: "no fixed-address vsyscall page", compensatedBy: "vsyscall=none" },
  { option: "CONFIG_STRICT_DEVMEM", want: "y", why: "no raw physical memory through /dev/mem" },
  { option: "CONFIG_IO_STRICT_DEVMEM", want: "y", why: "nor device I/O memory", compensatedBy: "lockdown=confidentiality" },
  { option: "CONFIG_COMPAT_BRK", want: "unset", why: "heap randomisation for every program" },
  { option: "CONFIG_PROC_KCORE", want: "unset", why: "no kernel memory image in /proc", compensatedBy: "lockdown=confidentiality" },
  { option: "CONFIG_KEXEC", want: "unset", why: "no replacing the running kernel", compensatedBy: "lockdown=confidentiality" },
  { option: "CONFIG_HIBERNATION", want: "unset", why: "no memory image written to disk", compensatedBy: "lockdown=confidentiality" },
  { option: "CONFIG_BINFMT_MISC", want: "unset", why: "no arbitrary interpreters for files" },
  { option: "CONFIG_LDISC_AUTOLOAD", want: "unset", why: "no TTY line disciplines loaded on demand" },
  { option: "CONFIG_DEBUG_FS", want: "unset", why: "no debugfs", compensatedBy: "debugfs=off" },
  { option: "CONFIG_IA32_EMULATION", want: "unset", why: "no 32-bit system calls", compensatedBy: "ia32_emulation=0" },
];

export interface KernelReviewItem { option: string; want: "y" | "unset"; have: string | null; status: "ok" | "compensated" | "gap"; why: string; by?: string }
export interface KernelReview { items: KernelReviewItem[]; ok: number; compensated: number; gaps: number }

/** The options a .config sets: "y", "m", a value, or "unset" for "# CONFIG_X is not set". */
export function parseKernelConfig(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    const set = /^(CONFIG_[A-Z0-9_]+)=(.*)$/.exec(line);
    if (set) { out.set(set[1]!, set[2]!.replace(/^"(.*)"$/, "$1")); continue; }
    const off = /^# (CONFIG_[A-Z0-9_]+) is not set$/.exec(line);
    if (off) out.set(off[1]!, "unset");
  }
  return out;
}

/** The review of one kernel config against the rules, with the image's command line. Throws on a text with no option. */
export function reviewKernelConfig(configText: string, cmdline: readonly string[], rules: readonly KernelRule[] = KSPP_RULES): KernelReview {
  const cfg = parseKernelConfig(configText);
  if (cfg.size === 0) throw new Error("not a kernel configuration: no CONFIG_ option in it");
  const items = rules.map((r): KernelReviewItem => {
    const name = [r.option, ...(r.aliases ?? [])].find((o) => cfg.has(o)) ?? r.option;
    const have = cfg.get(name) ?? null;
    const good = r.want === "y" ? have === "y" : have === null || have === "unset";
    if (good) return { option: name, want: r.want, have, status: "ok", why: r.why };
    if (r.compensatedBy && cmdline.includes(r.compensatedBy)) return { option: name, want: r.want, have, status: "compensated", why: r.why, by: r.compensatedBy };
    return { option: name, want: r.want, have, status: "gap", why: r.why };
  });
  const n = (s: KernelReviewItem["status"]) => items.filter((i) => i.status === s).length;
  return { items, ok: n("ok"), compensated: n("compensated"), gaps: n("gap") };
}

/** The arguments of a mkosi.conf's KernelCommandLine= (one per line, comments dropped), as the image boots with them. */
export function mkosiCmdline(conf: string): string[] {
  const part = conf.split("KernelCommandLine=")[1];
  if (!part) return [];
  return part.split(/\n(?=\S)/)[0]!.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")).flatMap((l) => l.split(/\s+/));
}
