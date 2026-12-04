// Sample answers for the Purser OS shell, for the screenshots (render.ts) and a local try. NOT from the ThinkPad: every
// reply carries sample: true and the shell then shows "Sample data" in its top bar. The words have the exact shape
// purser-status and purser-settingsd give; addresses are documentation ranges (RFC 5737), hosts are .example, keys and
// serials are made up. No figure here is a measurement (the Sentinel score is left "not reachable" on purpose).
import { RULES, POLICIES } from "../shell/src/firewall.js";
import { defaults, DEFS } from "../shell/src/settings.js";
import type { Backend } from "../shell/src/server.js";
import type { Reply } from "../shell/src/settingsd.js";

const HOST = "cloud.purser.example";
const settings = { ...defaults(HOST), usb: { enrolled: [{ vendor: "1050", product: "0407", serial: "SAMPLE0001", name: "YubiKey 5C NFC", kind: "security-key" as const }] } };

/** healthy: everything holds. degraded: N1 down, no TPM answer, an update on trial, no connection to Purser Cloud yet,
 *  Thunderbolt unprotected. offline: settingsd does not answer at all. */
export type Variant = "healthy" | "degraded" | "offline";

export function sampleBackend(now = Date.now(), variant: Variant = "healthy"): Backend {
  const ago = (min: number) => new Date(now - min * 60_000).toISOString().replace(/\.\d+Z$/, "Z");
  const replies: Record<string, Reply> = {
    status: {
      ok: true, sample: true,
      status: {
        os: "Purser OS 2026.12.04.1 (image 2026.12.04.1, dedicated)",
        secure_boot: "on (user mode)",
        pcr11_policy: "signed: 4 PCR 11 phase signature(s) by key 3f9c0a17b2e4d581… (the image's); PCR 11 a1b2c3d4e5f60718…",
        tpm: "discrete TPM chip (NTC)",
        notary_key: "sealed (systemd-creds: TPM2 + host key; signed PCR 11 policy and PCR 7, sealed 2026-12-04T10:00:00Z, key_id 0123456789abcdef)",
        notary_link: `authenticated since ${ago(42)}, hub 203.0.113.10:7443 (key fedcba9876543210), 3 answered`,
        version_floor: "2026.12.04.1",
        boot_counting: "blessed (or booted without a counter)",
        lockdown: "confidentiality",
        kernel_cmdline: "hardened: all 15 options",
        sysctl: "hardened: all 43 settings as set",
        usbguard: "active: new devices blocked",
        ssh: "no SSH server in this image",
        audit: "rules loaded and locked until reboot",
        autolock: "after 5 min idle; on security-key removal: on",
        journal_seal: "sealed (Forward Secure Sealing)",
        time: "synchronised over NTS (Normal)",
        egress: `only ${HOST} on 443; last connection ${ago(2)}, 0 refused`,
        firewall: "loaded: default deny in, out and forward",
        kiosk: "locked down: no devtools, downloads, printing, file dialogs, popups or clipboard reads; one host",
        thunderbolt: "domain0 user, IOMMU DMA protection on, 0 device(s) authorised",
        boot_integrity: "verified: Secure Boot, signed PCR 11 policy, lockdown, hardened kernel",
      },
      sentinel: null,
      egress: { host: HOST, last_ok: ago(2), last_refused: "", refused: 0 },
    },
    settings: { ok: true, sample: true, settings, enrolled: true, lockout: { failures: 0, lockouts: 0, locked_until: 0 }, hostname: "purser-security", defs: DEFS.map((d) => ({ key: d.key, effect: d.effect, writes: d.writes })) },
    firewall: { ok: true, sample: true, policies: POLICIES, rules: RULES, sets: { tunnel_endpoints: ["198.51.100.20 . 51820", "198.51.100.20 . 9999"], notary_link: ["203.0.113.10 . 7443"], cloud_host: ["192.0.2.44"], nts_servers: ["192.0.2.123", "198.51.100.123", "203.0.113.123"], release_host: [] } },
    notary: { ok: true, sample: true, service: "active", link: { state: "authenticated", since: ago(42), hub: "203.0.113.10:7443", hub_key_id: "fedcba9876543210", served: 3 }, key: { key_id: "0123456789abcdef", sealed_at: "2026-12-04T10:00:00Z", binding: "TPM2 + host key; signed PCR 11 policy and PCR 7" }, recent: [] },
    updates: { ok: true, sample: true, current: "2026.12.04.1", previous: null, slots: [{ version: "2026.12.04.1", tries: "blessed", installed: "2026-12-04T09:10:00Z" }], last_verified_boot: { version: "2026.12.04.1", at: ago(55) }, last_update: "2026-12-04T09:10:00Z", floor: "2026.12.04.1", channel: "stable", check: { checked_at: ago(180), source: "usb", available: "", verified: false, detail: "No release host is set: updates come from a USB stick (the operator runs purser-update)." } },
    keys: { ok: true, sample: true, keyHost: { runs: true, version: "purser-pq-key-host 0.1.0", configured: true, rp: HOST, secondFactor: false }, operatorKey: true, enrolled: settings.usb.enrolled, present: [{ name: "Purser Key", present: false }, { name: "Solo 2", present: false }, { name: "YubiKey", present: true }] },
    activity: { ok: true, sample: true, sealed: true, entries: [] },
    time: { ok: true, sample: true, synced: true, reference: "192.0.2.123", stratum: "2", offset_s: "0.000012", leap: "Normal", min_sources: 2, sources: [{ state: "*", name: "time.cloudflare.com", reach: "377", nts: true }, { state: "+", name: "nts.netnod.se", reach: "377", nts: true }, { state: "+", name: "ptbtime1.ptb.de", reach: "377", nts: true }] },
    usb: { ok: true, sample: true, devices: [{ id: 7, target: "block", vendor: "0781", product: "5583", serial: "SAMPLE-STICK", name: "Ultra Fit", connect: "hotplug" }], enrolled: settings.usb.enrolled },
    wifi: { ok: true, sample: true, networks: ["Home.psk"], radio: true, rfkill: "" },
    recovery: { ok: true, sample: true, slots: [{ slot: 0, type: "recovery" }, { slot: 1, type: "tpm2" }, { slot: 2, type: "fido2" }], recovery: true },
  };
  if (variant === "degraded") {
    const st = (replies.status as unknown as { status: Record<string, string> }).status;
    Object.assign(st, {
      tpm: "unreadable (run0, or no TPM)",
      notary_link: `service failed (no link status; run0 to read it)`,
      boot_counting: "ON TRIAL: this version is not blessed yet (purser-health-check decides)",
      egress: `only ${HOST} on 443 (no connection yet)`,
      thunderbolt: "NOT protected: domain0 security none, domain0 without IOMMU DMA protection",
      time: "NOT synchronised (NTS sources do not agree yet)",
    });
    (replies.status as unknown as Record<string, unknown>).egress = { host: HOST, last_ok: "", last_refused: "", refused: 0 };
    replies.notary = { ok: true, sample: true, service: "failed", link: null, key: { key_id: "0123456789abcdef", sealed_at: "2026-12-04T10:00:00Z", binding: "TPM2 + host key; signed PCR 11 policy and PCR 7" }, recent: [] };
  }
  const st = (replies.status as unknown as { status: Record<string, string> }).status;
  const pass = (id: string, re: RegExp) => re.test(st[id] ?? "");
  const CHECKS: [string, string, RegExp, string][] = [
    ["secure_boot", "Secure Boot", /^on /, "Enrol the owner's keys and turn Secure Boot on (appliance/KEYS.md part 3, INSTALL.md C5)"],
    ["pcr11_policy", "PCR 11 policy", /^signed:/, "Boot only a UKI the owner signed; reinstall the release if this one is not (INSTALL.md part F)"],
    ["lockdown", "Kernel lockdown", /^confidentiality$/, "The UKI's command line must carry lockdown=confidentiality: rebuild from appliance/mkosi.conf"],
    ["kernel_cmdline", "Kernel command line", /^hardened/, "Boot the signed Purser OS UKI; a missing option means another kernel or command line booted"],
    ["sysctl", "Sysctl set", /^hardened/, "Something changed a kernel setting at run time: reboot, then look in the journal for who did (audit)"],
    ["firewall", "Firewall", /^loaded: default deny/, "run0 systemctl restart nftables; if it fails, the network stays down (by design)"],
    ["usbguard", "USBGuard", /^active: new devices blocked/, "run0 systemctl restart usbguard; its files must be 0600 (journalctl -u usbguard)"],
    ["kiosk", "Kiosk policies", /^locked down/, "The managed Chromium policy is missing or changed: reboot (purser-settings-apply writes it again)"],
    ["time", "Time (NTS)", /^synchronised/, "Check the tunnel to N1 and the NTS servers (Settings, Time); chronyc -N authdata"],
    ["notary_key", "N2 key sealed", /^sealed/, "run0 /usr/libexec/purser/notary-n2 --init (purser-firstboot step 4); never keep a plain-text key"],
    ["thunderbolt", "Thunderbolt DMA", /^(no Thunderbolt|domain[0-9]+ (user|secure|dponly|usbonly))/, "Firmware: Thunderbolt Security Level User Authorization, Kernel DMA Protection on (INSTALL.md C1)"],
    ["ssh", "No SSH server", /^no SSH/, "Build without the remote-admin profile, or keep sshd on the tunnel only"],
    ["audit", "Audit rules locked", /locked until reboot/, "run0 systemctl restart purser-audit-rules, then reboot (the rules lock until the next boot)"],
    ["journal_seal", "Journal sealed", /^sealed/, "run0 journalctl --setup-keys, write the verification key down, then journalctl --rotate"],
    ["boot_integrity", "Boot integrity", /^verified/, "See the failing lines above; a boot that is not verified is not blessed"],
  ];
  replies.selftest = { ok: true, sample: true, at: new Date(now).toISOString(), checks: CHECKS.map(([id, label, re, fix]) => ({ id, label, ok: pass(id, re), detail: st[id] ?? "", fix })) };
  return {
    ask: async (r) => {
      if (variant === "offline") return { ok: false, code: "unavailable", message: "settingsd is not running" };
      const q = r as { op: string; what?: string };
      if (q.op === "read" && q.what && replies[q.what]) return replies[q.what]!;
      return { ok: false, code: "pin_required", message: "Sample: this change loosens security." };
    },
  };
}
