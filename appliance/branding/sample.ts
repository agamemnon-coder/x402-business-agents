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

export function sampleBackend(now = Date.now()): Backend {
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
        boot_integrity: "verified: Secure Boot, signed PCR 11 policy, lockdown, hardened kernel",
      },
      sentinel: null,
      egress: { host: HOST, last_ok: ago(2), last_refused: "", refused: 0 },
    },
    settings: { ok: true, sample: true, settings, enrolled: true, lockout: { failures: 0, lockouts: 0, locked_until: 0 }, hostname: "purser-security", defs: DEFS.map((d) => ({ key: d.key, effect: d.effect, writes: d.writes })) },
    firewall: { ok: true, sample: true, policies: POLICIES, rules: RULES, sets: { tunnel_endpoints: ["198.51.100.20 . 51820", "198.51.100.20 . 9999"], notary_link: ["203.0.113.10 . 7443"], cloud_host: ["192.0.2.44"], nts_servers: ["192.0.2.123", "198.51.100.123", "203.0.113.123"], release_host: [] } },
    notary: { ok: true, sample: true, service: "active", link: { state: "authenticated", since: ago(42), hub: "203.0.113.10:7443", hub_key_id: "fedcba9876543210", served: 3 }, key: { key_id: "0123456789abcdef", sealed_at: "2026-12-04T10:00:00Z", binding: "TPM2 + host key; signed PCR 11 policy and PCR 7" }, recent: [] },
    updates: { ok: true, sample: true, current: "2026.12.04.1", previous: null, slots: [{ version: "2026.12.04.1", tries: "blessed" }], floor: "2026.12.04.1", channel: "stable", check: { checked_at: ago(180), source: "usb", available: "", verified: false, detail: "No release host is set: updates come from a USB stick (the operator runs purser-update)." } },
    keys: { ok: true, sample: true, keyHost: { runs: true, version: "purser-pq-key-host 0.1.0", configured: true, rp: HOST, secondFactor: false }, operatorKey: true, enrolled: settings.usb.enrolled, present: [{ name: "Purser Key", present: false }, { name: "Solo 2", present: false }, { name: "YubiKey", present: true }] },
    activity: { ok: true, sample: true, sealed: true, entries: [] },
    time: { ok: true, sample: true, synced: true, reference: "192.0.2.123", stratum: "2", offset_s: "0.000012", leap: "Normal", min_sources: 2, sources: [{ state: "*", name: "time.cloudflare.com", reach: "377", nts: true }, { state: "+", name: "nts.netnod.se", reach: "377", nts: true }, { state: "+", name: "ptbtime1.ptb.de", reach: "377", nts: true }] },
    usb: { ok: true, sample: true, devices: [{ id: 7, target: "block", vendor: "0781", product: "5583", serial: "SAMPLE-STICK", name: "Ultra Fit", connect: "hotplug" }], enrolled: settings.usb.enrolled },
    wifi: { ok: true, sample: true, networks: ["Home.psk"], radio: true, rfkill: "" },
    recovery: { ok: true, sample: true, slots: [{ slot: 0, type: "recovery" }, { slot: 1, type: "tpm2" }, { slot: 2, type: "fido2" }], recovery: true },
  };
  return {
    ask: async (r) => {
      const q = r as { op: string; what?: string };
      if (q.op === "read" && q.what && replies[q.what]) return replies[q.what]!;
      return { ok: false, code: "pin_required", message: "Sample: this change loosens security." };
    },
  };
}
