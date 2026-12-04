// Sample answers for the Purser OS shell, for the screenshots (render.ts) and a local try. NOT from the ThinkPad: every
// reply carries sample: true and the shell then shows "Sample data" in its top bar. The words have the exact shape
// purser-status and purser-settingsd give; addresses are documentation ranges (RFC 5737), hosts are .example, keys and
// serials are made up. No figure here is a measurement (the Sentinel score is left "not reachable" on purpose).
import { RULES, POLICIES } from "../shell/src/firewall.js";
import { defaults, DEFS } from "../shell/src/settings.js";
import type { Backend } from "../shell/src/server.js";
import type { Reply } from "../shell/src/settingsd.js";

const HOST = "cloud.purser.example";
const MODEL = "claude-sonnet-4-5"; // a sample choice: the model id is the owner's setting, never built in
const settings = {
  ...defaults(HOST), usb: { enrolled: [{ vendor: "1050", product: "0407", serial: "SAMPLE0001", name: "YubiKey 5C NFC", kind: "security-key" as const }] },
  features: { defense: true, assistant: true, browser: false }, claude: { model: MODEL },
  integrations: { github: true, cloud_guard: true, updates_github: true }, siem: { endpoint: "" },
};
// Sentinel's scores as recorded in security/record/sentinel.json (branch sentinel-upgrade, 4 December 2026), and the
// owner steps that record names for its three weakest layers. Everything else on these screens is sample.
const RECORDED = { design: 83, operation: 43, steps: [
  "Merge the PRF-unlocked hybrid passkey, deploy it to the preview, approve one test payment with both legs and commit the evidence.",
  "Install notary N1 (the VPS in France) and N2 (the Linux node), set the genesis pin, co-sign one test payment and commit the evidence.",
  "Set the key log's Worker secret on the preview, connect the outside witness and commit a cosigned head.",
] };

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
  const days = (d: number) => new Date(now - d * 86_400_000).toISOString().replace(/\.\d+Z$/, "Z");
  replies.guard = { ok: true, sample: true,
    local: { at: ago(1), findings: [
      { id: "usb-burst-1", kind: "usb-burst", severity: "low", at: ago(34), summary: "1 USB device blocked (the install stick, not enrolled)" },
      { id: "defense-finding-1", kind: "defense-finding", severity: "medium", at: ago(18), summary: "Defense research: the release host is empty, so updates come by USB only" },
    ], actions: [{ id: "alert-defense-finding-1", action: "alert", finding: "defense-finding-1", reason: "Defense research finding (advice)", at: ago(18), status: "done" }],
    proposals: [{ id: "block_usb-usb-burst-2", action: "block_usb", finding: "usb-burst-2", reason: "reject every new USB device until reboot", at: ago(6) }],
    last: { selftest: null, link: "authenticated", fw_baseline: 2, defense_seen: [] } },
    cloud: { checked_at: ago(3), ok: true, host: HOST, detail: `Sentinel Guard's endpoint is not deployed on ${HOST} yet (HTTP 404; branch sentinel-guard).`,
      scores: { design: RECORDED.design, operation: RECORDED.operation, overall: null }, next_steps: RECORDED.steps, layers: [], signals: [],
      guard: { deployed: false, incidents: [], actions: [], proposals: [] }, public_logs: "unknown", trend: [{ at: ago(3), design: RECORDED.design, operation: RECORDED.operation }], cert: { host: HOST, valid_to: days(-63), issuer: "Sample CA" } } };
  replies.defense = { ok: true, sample: true, enabled: true, model: MODEL, key: true, sandbox: true, targets: ["appliance-config", "appliance-logs", "repo", "hosts"], own_hosts: [HOST], countries: "NL", retention_days: 90,
    runs: [{ id: "d20261204t101500-3f2a", at: ago(25), targets: ["appliance-config", "appliance-logs"] }],
    findings: [
      { schema: "purser.defense-finding/v1", id: "d20261204t101500-3f2a-1", run: "d20261204t101500-3f2a", target: "appliance-config", severity: "medium", title: "Updates come by USB only", advice: "Either keep USB-only updates and record a monthly check, or switch on the GitHub check (Settings, Integrations) so a freeze becomes visible.", evidence: "/scope/appliance/etc/purser/update.conf: RELEASE_HOST=", at: ago(18) },
      { schema: "purser.defense-finding/v1", id: "d20261204t101500-3f2a-2", run: "d20261204t101500-3f2a", target: "appliance-logs", severity: "low", title: "One blocked USB device in seven days", advice: "Enrol the install stick by its serial or leave it blocked; nothing else to do.", evidence: "/scope/logs/journal.txt: usbguard block", at: ago(18) },
    ] };
  replies.assistant = { ok: true, sample: true, enabled: true, model: MODEL, key: true, answers: [{ id: "a20261204t102000-9b1c", at: ago(12), ok: true, model: MODEL, flagged: [], question: "Is anything on this machine asking for my attention?",
    text: "Sample answer. Everything purser-status checks holds: Secure Boot is on, the PCR 11 policy is signed, the kernel is in lockdown and the link to N1 is authenticated.\n\nTwo things to look at:\n1. The guard proposes rejecting every new USB device until reboot, after a stick was blocked. Confirm it on the Guard screen if you did not plug that stick in yourself (PIN and key).\n2. Updates come by USB only. That is the strictest choice, but a withheld update would look the same as no update.\n\nI cannot change anything myself." }] };
  replies.repo = { ok: true, sample: true, enabled: true, token: true, snapshot: { checked_at: ago(4), ok: true, detail: "", repo: "agamemnon-coder/x402-business-agents",
    main: [{ workflow: "ci", conclusion: "success", status: "completed", updated_at: ago(38), url: "https://github.com/" }, { workflow: "claude-security-audit", conclusion: "success", status: "completed", updated_at: ago(300), url: "https://github.com/" }, { workflow: "scorecard", conclusion: "success", status: "completed", updated_at: ago(600), url: "https://github.com/" }, { workflow: "osv-scanner", conclusion: "success", status: "completed", updated_at: ago(700), url: "https://github.com/" }],
    pulls: [{ number: 412, title: "Purser OS v2: the trust globe, Guard, Defense, Updates centre", author: "agamemnon-coder", draft: false, ci: "success", review: "passed", updated_at: ago(15), url: "https://github.com/" }, { number: 409, title: "Sentinel Guard: tighten-only actions and the canary", author: "agamemnon-coder", draft: true, ci: "running", review: "running", updated_at: ago(70), url: "https://github.com/" }],
    code_scanning: { access: true, open: 0, by_severity: {} }, dependabot: { access: true, open: 0, by_severity: {} },
    release: { tag: "v1.6.1", published_at: days(3), url: "https://github.com/", running: "2026.12.04.1", current: false } } };
  replies.fleet = { ok: true, sample: true, nodes: [
    { id: "n2", name: "N2 · this ThinkPad", role: "notary, PQ key host", state: "up", detail: "Purser OS 2026.12.04.1 (image 2026.12.04.1, dedicated)" },
    { id: "n1", name: "N1", role: "hub notary, C2SP witness", state: "up", detail: `authenticated since ${ago(42)} · 3 answered · 23 ms` },
    { id: "n3", name: "N3", role: "third notary (partner)", state: "unknown", detail: "configured; this machine has no status source for it yet" },
  ] };
  replies.admin = { ok: true, sample: true, roles: [
    { role: "operator", enrolled: true, credential: "settings PIN + FIDO2 key", can: ["loosen a setting", "confirm a guard proposal", "install an update", "set a sealed key", "apply a loosening bundle", "export"] },
    { role: "approver", enrolled: true, credential: "the kiosk's login; payments with the CFO's passkey in Purser Cloud", can: ["use the kiosk", "open Purser Cloud"] },
    { role: "auditor", enrolled: false, credential: "auditor PIN + its own FIDO2 key", can: ["export the signed audit log", "export the compliance evidence"] },
  ], admin_keys: ["7c41e09a2b5d1f38"], device_key: "4f1c2a9be07d3361", bundle_seq: 2, bundles: [{ file: "2026-12-idle-2min.json", seq: 3, ok: true, reason: "", settings: ["lock.idle_minutes"] }],
    exports: [{ file: "compliance-20261204T091500.json", at: ago(95) }], key_backup: days(40), siem: null, siem_endpoint: "" };
  replies.health = { ok: true, sample: true, battery: { status: "Discharging", capacity: 82, health: 94, cycles: 61 }, disk: { size: 1_000_000_000_000, used: 212_000_000_000, wear: 1, warning: 0 },
    keys: [{ name: "N2 notary key (sealed)", since: "2026-12-04T10:00:00Z", age_days: 0, rotate_days: 365 }, { name: "Claude API key (sealed)", since: days(12), age_days: 12, rotate_days: 90 }, { name: "GitHub token (sealed)", since: days(80), age_days: 80, rotate_days: 90 }],
    certs: [{ host: HOST, valid_to: days(-63), days_left: 63 }], link: { state: "authenticated", up_since: ago(42), rtt_ms: 23 }, key_backup: days(40) };
  replies.browser = { ok: true, sample: true, enabled: false, blocklist: { entries: 0, ok: false, reason: "Sample: the list is fetched by the image build (fetch-inputs.sh --browser)" }, running: false };
  replies.claude = { ok: true, sample: true, defense: true, assistant: true, browser: false, model: MODEL, sealed: { anthropic: true, github: true, cloud: true }, sealed_at: {}, integrations: settings.integrations, siem: settings.siem };
  const upd = replies.updates as unknown as Record<string, unknown>;
  upd.github_on = true;
  upd.github = { checked_at: ago(4), source: "github", verified: true, detail: "2026.12.11.1: every check holds; the operator installs it (PIN and key).",
    release: { tag: "purser-os-v2026.12.11.1", version: "2026.12.11.1", published_at: days(1), prerelease: false, url: "https://github.com/", changelog: "Sample changelog.\n\n- Kernel 7.4.2 with the hardened command line unchanged\n- Chromium 145 (the kiosk's policies unchanged)\n- purser-status: a Thunderbolt check that names the firmware setting\n- Fedora 45 updates compose of 10 December" },
    checks: [
      { id: "sums", label: "SHA256SUMS and the image manifest", ok: true, detail: "purser-appliance_2026.12.11.1.image.json matches SHA256SUMS" },
      { id: "slh_dsa", label: "SLH-DSA-SHA2-192s signature", ok: true, detail: "verified under the image's release key" },
      { id: "hss", label: "HSS/LMS signature", ok: true, detail: "verified under the image's HSS key" },
      { id: "attestation", label: "GitHub build attestation (Sigstore)", ok: true, detail: "slsa.dev/provenance/v1 by agamemnon-coder/x402-business-agents/.github/workflows/release.yml@refs/tags/purser-os-v2026.12.11.1, logged in Rekor" },
      { id: "rollback", label: "Rollback floor and channel", ok: true, detail: "2026.12.11.1 is newer than 2026.12.04.1 and not below the floor 2026.12.04.1" },
    ] };
  if (variant === "degraded") {
    const g = upd.github as { verified: boolean; detail: string; checks: { id: string; ok: boolean; detail: string }[] };
    g.verified = false; g.detail = "2026.12.11.1: 1 check(s) refuse it.";
    const a = g.checks.find((c) => c.id === "attestation")!; a.ok = false; a.detail = "the release has no build attestation (*.intoto.jsonl): refused";
    (replies.fleet as unknown as { nodes: { id: string; state: string; detail: string }[] }).nodes[1] = { ...(replies.fleet as unknown as { nodes: { id: string; state: string; detail: string }[] }).nodes[1]!, state: "down", detail: "service failed (no link status)" };
    (replies.health as unknown as { link: unknown }).link = { state: "failed", up_since: "", rtt_ms: null };
  }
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
