// Labelled sample data for Purser OS Workstation's screenshots (appliance/workstation/branding/render.ts) and for the
// tests that click every action. Only the renderer and the tests import this; purser-desk's production entry point
// uses live.ts (test/purser-os-workstation.test.ts holds the bundle to that). The top bar says "Sample data".
//
// Real wherever it can be: the hub runs the real catalogue, role checks and gate (with a sample touch that is never
// given, so gated tasks are refused here as they would be without the operator); the audit is really hash-chained and
// signed (Ed25519 + ML-DSA-65, a key made for the run); the knowledge base is the real parser over sample notes and the
// repository's own docs/; the egress table is config.ts's; release notes come from this repository's git history.
// The money is test money: the suppliers and amounts are made up.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { newHybridKeys, publicOf } from "../../shell/src/admin.js";
import { hashPin } from "../../shell/src/auth.js";
import { canonicalTerms, termsHash, type Terms } from "../../../src/lib/terms.js";
import { CATALOGUE, EDGES, NODES, runTask, type Executors, type Task } from "../src/hub.js";
import { createAudit, verifyAudit } from "../src/audit.js";
import { defaults, egressRules, type Role, type Settings } from "../src/config.js";
import { connectorHealth } from "../src/connectorHealth.js";
import { exactTerms } from "../src/exactTerms.js";
import { attestationView } from "../src/attestationView.js";
import type { DeskBackend, Reply } from "../src/desk.js";
import { gate } from "../src/gate.js";
import { buildIndex, loadVault, search, type Index } from "../src/kb.js";
import { draftNotes, dryRun, type ReleaseView } from "../src/releases.js";
import { newDraft, type Draft } from "../src/socials.js";
import { TARGETS } from "../../research-sandbox/host/defense.js";
import { posture } from "../src/posture.js";
import { sampleDoctor, sampleLock } from "./sampleDoctor.js";
import { sampleObserve } from "./sampleObserve.js";
import { sampleWelcome } from "./sampleWelcome.js";
import { brainService } from "../src/brain/service.js";
import { runAgent } from "../src/brain/agent.js";
import { agentFlow } from "../src/brain/flow.js";
import { mergeProgress, pilotStatus } from "../src/pilot.js";
import { cockpitView, readyToSign, sampleCockpitInput } from "../src/cockpit.js";
import { cloudWaiting } from "../src/approvalsView.js";
import { generate, passwordVault } from "../src/passwords/vault.js";
import { samplePulse } from "../src/pulse.js";
import { cidr, encode, hash, jwt, pqSign, pqVerify, time, uuids } from "../src/forge.js";
import { sampleNet } from "../src/net.js";
import { sampleJournal } from "../src/journal.js";
import { sampleDevices } from "../src/devices.js";
import { enrolPlan, sampleKey } from "../src/purserKey.js";
import { samplePqc } from "../src/pqcStatus.js";
import { sampleFirewall } from "../src/firewall.js";
import { scanner } from "../src/scan.js";
import { readGithub } from "../src/stack/github.js";
import { readCloudflare } from "../src/stack/cloudflare.js";
import { parseMigrations } from "../src/stack/schema.js";
import { readdirSync } from "node:fs";
import { MODELS } from "../src/llm.js";
import { askSample } from "./sampleAsk.js";
import { sampleUpdates } from "./sampleUpdates.js";
import { SAMPLE_VERSIONS, sampleLaptop } from "./sampleLaptop.js";
import { tmpdir } from "node:os";
import { officeStore } from "../src/office/store.js";
import { docx } from "../src/office/ooxml.js";
import { fileVault } from "../src/files/vault.js";
import { explorer } from "../src/files/explorer.js";
import { sampleHome } from "./sampleHome.js";
import { randomBytes } from "node:crypto";
import { agentOps, sampleLedger } from "../src/agentOps.js";
import { payDemoCalls } from "../src/payDemo.js";
import { sampleHqConnectors, sampleHqControl, sampleHqRuns } from "./sampleHq.js";
import { hubRunRecorder } from "../src/hubLedger.js";
import type { ControlState } from "../src/agentControl.js";
import { LABS } from "../src/labs.js";
import { parseRadios, RadioTarget } from "../src/radios.js";
import { lockdownOn, lockdownTile, offState } from "../src/lockdown.js";
import { parseRedteam, sentinelView } from "../src/sentinel.js";
import { sampleRun, securityToolCalls } from "../src/securityTools.js";
import { rdpFile, type Server } from "../src/vps.js";
import { NOT_ONE, OneAddress, WAY_BACK } from "../src/vpsFirewall.js";
import { SAMPLE_OFFICE } from "./sampleOffice.js";
import { actionsFor } from "../src/actions.js";
import { systemCalls } from "../src/systemSettings.js";
import { renderTurnstoneEgressConf, TURNSTONE_ALLOW_DEFAULT, turnstoneCalls } from "../src/turnstone.js";
import { filteredDnsCalls } from "../src/filteredDns.js";
import { SAMPLE_U2F, sampleSystem } from "./sampleSystem.js";
import { sampleYourKey } from "./sampleYourKey.js";
import { planSigninRemoval, SIGNIN_PATHS, SigninRemoveBody } from "../src/signin.js";
import { sampleAgentHttp } from "./sampleAgent.js";
import { PROBES, status as uptimeStatus, type Round } from "../src/uptime.js";

const ROOT = join(import.meta.dirname, "..", "..", "..");
export const SAMPLE_KB = join(import.meta.dirname, "sample-kb");
const TARGET_LABELS: Record<string, string> = { "appliance-config": "This machine's configuration", "appliance-logs": "This machine's logs (7 days)", repo: "The Purser repository", hosts: "Purser's own hosts" };

export type Variant = "healthy" | "incident";

/** A call's body, or the sample's own when the body is empty (the registry test calls every call with {}). */
/** A sample JWT for Forge, put together here from its parts (a token never sits in the code as a literal). */
const sampleJwt = [{ alg: "HS256", typ: "JWT" }, { sub: "sample", exp: 1700000000 }].map((x) => Buffer.from(JSON.stringify(x)).toString("base64url")).join(".") + ".c2FtcGxl";
const filled = (b: unknown, d: object) => (b && typeof b === "object" && Object.keys(b).length ? b : d);

export function sampleBackend(now: number, variant: Variant = "healthy", role: Role = "operator", look: "day" | "night" = "day"): DeskBackend & { audit: ReturnType<typeof createAudit>; index: Index } {
  const iso = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();
  const hhmm = (minAgo: number) => iso(minAgo).slice(11, 16);
  const settings: Settings = { ...defaults(), cloud_host: "purser-cloud.example", role, claude: { enabled: true, model: "claude-opus-5-5" }, github: { enabled: true, repo: "agamemnon-coder/x402-business-agents" }, n1: { host: "203.0.113.10", port: 7443 } };
  const currentRole: Role = role;
  const welcomeS = sampleWelcome(now);
  const keys = newHybridKeys();
  const audit = createAudit(keys, { now: () => new Date(now) });
  // The agent army (agentOps.ts): runs made by the real runner on the sample's clock; a resume needs the secure screen,
  // which the sample has not, so it is refused with the gate's word, as the live desk refuses it without the operator.
  let agentControl: ControlState = sampleHqControl(new Date(now)); // Agent HQ (sampleHq.ts): one agent paused, two more runs, two connectors on
  const agentLedger = sampleHqRuns(sampleLedger(new Date(now)), new Date(now));
  const agentsDesk = agentOps({ connectors: () => sampleHqConnectors(new Date(now)), ledger: agentLedger, control: { get: () => agentControl, set: (st) => { agentControl = st; } }, authorize: () => ({ ok: false, code: "gate", reason: "the operator's PIN and key are needed on the secure screen (sample: there is none)" }), audit, role: () => role, now: () => new Date(now), sample: true });
  const incident = variant === "incident";
  // The one count of what waits for the CFO's signature (cockpit.ts readyToSign), the same in the Cockpit, the status
  // line, the top bar and the Security Center.
  const ready = readyToSign(cloudWaiting(sampleCockpitInput(new Date(now)).approvals.raw, "cloud.purser.example")).length;
  // The connections (src/connectorHealth.ts), read by the real code from a record of the sample's own: all working on a
  // healthy day; in the incident GitHub's token was revoked an hour ago, so what came from it reads as stale.
  const connections = connectorHealth({
    read: () => JSON.stringify({ schema: "purser.connections/v1", items: { cloud: { ok_at: now - 120_000, fail_at: null, fail: null }, claude: { ok_at: now - 540_000, fail_at: null, fail: null }, github: incident ? { ok_at: now - 7_200_000, fail_at: now - 3_600_000, fail: "refused" } : { ok_at: now - 3_600_000, fail_at: null, fail: null } } }),
    write: () => undefined, now: () => now, settings: () => settings, sealed: (n) => ["purser-cloud", "purser-claude", "purser-github-read"].includes(n),
  });
  const state = { at: iso(0), guard: { state: incident ? "incident" : "ok", incidents: incident ? 1 : 0, proposals: incident ? 1 : 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: ready }, connections: { stale: connections.view().filter((c) => c.state === "stale").map((c) => ({ id: c.id, name: c.name, label: c.label, line: c.line })) }, update: { state: "staged", due: true, version: SAMPLE_VERSIONS.staged }, keys: { rotation_due: false } };
  const notes = loadVault(SAMPLE_KB, join(ROOT, "docs"));
  const index = buildIndex(notes);
  // Purser Brain over the same sample notes and the repository's docs; nothing is written in the sample.
  const brain = brainService({ vault: SAMPLE_KB, docs: join(ROOT, "docs"), now: () => new Date(now), dryRun: true });

  const terms = (id: string, payee: string, amount: string, memo: string): Terms => ({ schema: "kit11.approval-terms/v1", kind: "supplier_payment", proposal_id: id, expires_at: new Date(now + 47 * 60_000).toISOString().replace(/\.\d{3}Z$/, "Z"), payee, amount, currency: "EUR", memo } as Terms);
  const waiting = [terms("P-2412-0031", "Demo Supplier GmbH", "12,400.00", "Invoice AP-1188, tents and canopies (sample)"), terms("P-2412-0034", "Fjord Textiles AS", "1,850.00", "Invoice AP-1191, merino base layers (sample)")];

  let tags = ["v1.7.0", "v1.6.1", "v1.6.0", "v1.5.4"];
  const view: ReleaseView = {
    releases: [{ tag: "v1.7.0", name: "Purser v1.7.0", published: "2026-12-02T16:10:00Z", prerelease: false, draft: false, url: "https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.7.0", notes: "" }, { tag: "v1.6.1", name: "v1.6.1", published: "2026-11-28T11:02:00Z", prerelease: false, draft: false, url: "https://github.com/agamemnon-coder/x402-business-agents/releases/tag/v1.6.1", notes: "" }],
    tags: tags.map((t, i) => ({ name: t, sha: `${"0123456789abcdef".slice(i)}${"a".repeat(40)}`.slice(0, 40) })),
    ci: [{ workflow: "CI", state: "success", sha: "635359b", at: iso(38), url: "https://github.com" }, { workflow: "CodeQL", state: "success", sha: "635359b", at: iso(38), url: "https://github.com" }, { workflow: "OSV-Scanner", state: "success", sha: "635359b", at: iso(41), url: "https://github.com" }, { workflow: "Purser OS Workstation image", state: "running", sha: "635359b", at: iso(6), url: "https://github.com" }],
  };
  let log: string;
  try { log = execFileSync("git", ["-C", ROOT, "log", "--first-parent", "--format=%cs%x09%s%x09%b", "v1.5.0..v1.7.0"], { encoding: "utf8", maxBuffer: 8 << 20 }); } catch { log = ""; }
  const notesDraft = draftNotes(log, "v1.5.0", settings.github.repo);
  tags = ["v1.8.0", ...tags];
  view.tags.unshift({ name: "v1.8.0", sha: "635359b2" + "0".repeat(32) });

  let drafts: Draft[] = [
    { ...newDraft("Purser OS Workstation: my laptop is now a daily desktop and an approval vault at once.\n\nThe desktop is an atomic, signed bootc image. The CFO's passkey and our notary N2 live in a separate microVM on the same machine; the desktop can only ask it, over a typed API. An approval shows on the vault's own screen, and only a touch of a hardware key signs it.\n\nSeparate hardware is still stronger, and we say so in the docs.\n\nPurser moves test money only (sandbox and testnet).", "workstation-desktop", new Date(now - 3_600_000)), id: "d-7c1e9a42b0" },
    { ...newDraft("Every Purser release is Sigstore-signed with SLSA provenance. [figure] releases so far.", "purser-security-mark", new Date(now - 86_400_000)), id: "d-19f02c6d88" },
  ];

  const touchNever = () => ({ ok: false as const, reason: "the sample has no security key (renders and tests)" });
  const gateState = { pinRecord: hashPin("12345678", 1 << 10), key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } };
  const executors: Executors = {
    "guard.pass": async () => ({ summary: incident ? "Guard pass: 1 open incident (USB burst), 1 proposal" : "Guard pass: no finding" }),
    "ci.status": async () => ({ summary: "CI on main: 3 green, 1 running", data: view.ci }),
    "cloud.status": async () => ({ summary: "Purser Cloud: healthy, 2 approvals waiting" }),
    "release.dry_run": async (t) => ({ summary: `Dry run for ${t.tag}`, data: { tag: t.tag, ...dryRun(t.tag, view, { sdk: "1.8.0", mcp: "1.8.0" }) } }),
    "kb.summary": async (t) => ({ summary: `Summary of ${t.note ?? "the vault"} ready (sample)` }),
    "defense.scan": async () => ({ summary: "not run in the sample" }),
    "release.publish_dry_run": async () => ({ summary: "not run in the sample" }),
    "release.dispatch": async () => ({ summary: "not run in the sample" }),
    "release.publish": async () => ({ summary: "not run in the sample" }),
    "social.publish": async () => ({ summary: "not run in the sample" }),
    "kb.sync": async () => ({ summary: "not run in the sample" }),
  };
  const activity: { node: string; state: string; at: string }[] = [{ node: "defense", state: "running", at: iso(1) }, { node: "release", state: "running", at: iso(6) }];
  const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
  const no = (code: string, message: string): Reply => ({ ok: false, code, message });
  const gated = (what: string): Reply => no("gate", `${what}: confirm on the secure screen (the sample has no operator key, so this is refused here)`);

  // A few real audit lines (signed), as the log would hold after a morning's work.
  audit.append({ role: "operator", action: "guard.pass", params: { kind: "guard.pass" }, gate: "none", outcome: "done", detail: "Guard pass: no finding" });
  audit.append({ role: "operator", action: "release.dry_run", params: { kind: "release.dry_run", tag: "v1.8.0" }, gate: "none", outcome: "done", detail: "Dry run for v1.8.0: 3 of 4 checks hold" });
  audit.append({ role: "operator", action: "release.dispatch", params: { kind: "release.dispatch", tag: "v1.8.0" }, gate: "pin+key", outcome: "refused", detail: "refused on the secure screen" });
  audit.append({ role: "approver", action: "approvals.send_to_vault", params: { proposal_id: "P-2412-0031" }, gate: "none", outcome: "done", detail: "terms sent to the vault; confirmed there" });
  audit.append({ role: "operator", action: "social.publish", params: { kind: "social.publish", draft: "d-19f02c6d88" }, gate: "pin+key", outcome: "refused", detail: "wrong PIN" });
  audit.append({ role: "operator", action: "unknown", params: { kind: "shell.exec" }, gate: "none", outcome: "refused", detail: "not in the catalogue" });
  audit.append({ role: "operator", action: "defense.scan", params: { kind: "defense.scan", target: "repo" }, gate: "pin+key", outcome: "started", detail: "Defense scan of an in-scope target" });

  const filesVault = fileVault({ dir: null, keyFile: null, key: new Uint8Array(randomBytes(32)), now: () => new Date(now) });
  // Files' explorer over the sample home (./sampleHome.ts): a temporary folder of made-up files, a drive, the trash.
  const files = explorer(sampleHome(now)), inHome = (rel: string) => join(files.home, rel);
  const scratch = (name: string) => { const p = inHome(`Documents/${name} ${randomBytes(3).toString("hex")}.txt`); writeFileSync(p, "A sample file.\n"); return p; };
  // Sample passwords (labelled, example.com only; never in the image).
  const pwVault = passwordVault({ dir: null, keyFile: null, key: new Uint8Array(randomBytes(32)), now: () => new Date(now), seed: [
    { kind: "login", title: "Airwallex sandbox (sample)", username: "owner@example.com", password: "sample-Correct-Horse-91!", url: "https://demo.example.com", notes: "", totp: "JBSWY3DPEHPK3PXP", folder: "Banking", tags: ["sandbox"], favourite: true },
    { kind: "login", title: "Contabo panel (sample)", username: "owner@example.com", password: "Summer2024", url: "https://panel.example.com", notes: "", totp: "", folder: "Servers", tags: [], favourite: false },
    { kind: "login", title: "Old forum (sample)", username: "owner", password: "Summer2024", url: "http://forum.example.com", notes: "", totp: "", folder: "", tags: [], favourite: false },
    { kind: "note", title: "Wi-Fi at the office (sample)", username: "", password: "", url: "", notes: "Network: Example-Office\nKey: sample-only", totp: "", folder: "Notes", tags: [], favourite: false },
  ] });
  filesVault.add({ name: "Pilot contract (draft).md", type: "text/markdown", data: Buffer.from("# Pilot contract (draft)\n\nThree weeks, test money only. Sample file.\n").toString("base64"), folder: "Pilot" });
  filesVault.add({ name: "Board questions.txt", type: "text/plain", data: Buffer.from("1. What does the agent never do?\n2. Who approves above the limit?\n").toString("base64"), folder: "Board" });
  // The sample scan: the same scanner over the sample machine's answers, in a fresh temporary directory (renders, tests).
  const sampleScans = scanner({ dir: join(tmpdir(), `purser-sample-scans-${process.pid}-${randomBytes(4).toString("hex")}`), now: () => new Date(now), sign: (text) => pqSign({ text }, new Uint8Array(32).fill(1)), inputs: {
    posture: async () => posture({ uptime: null, firewall: { state: "running", zone: "purser", perService: "active" }, boot: { bootctl: "  Secure Boot: enabled (user)\n TPM2 Support: yes\n", lockdown: "none [integrity] confidentiality", cmdline: "lockdown=integrity" }, updates: { booted: { version: SAMPLE_VERSIONS.booted, signed: true }, staged: { version: SAMPLE_VERSIONS.staged }, timer: "active", lastCheck: "08:00", available: null }, vault: { vault: "ready", n2: "authenticated", measured: true, fido2: "enrolled" }, usbguard: "active", auditd: "active", selinux: "Enforcing", integrity: null, seal: { state: "ok", changed: [] }, unlockKeys: 0 }, now),
    net: async () => sampleNet(new Date(now)), devices: async () => sampleDevices(now), firewall: async () => sampleFirewall(now),
    passwords: async () => pwVault.health(), guard: async () => ({ findings: [] }),
    session: async () => ({ lockEnabled: true, idleSeconds: 300, autologin: false, sshd: false }),
  } });
  const sampleHttp = (routes: [string, unknown][]) => async (r: { url: string }) => { const k = routes.find(([p]) => r.url.includes(p)); return k ? { status: 200, body: JSON.stringify(k[1]) } : { status: 404, body: "{}" }; };
  const at = (min: number) => new Date(now - min * 60_000).toISOString();
  const SAMPLE_GH: [string, unknown][] = [
    ["/pulls?", [{ number: 639, title: "Purser OS: Scan, Devices, Stack (sample)", draft: true, user: { login: "claude" }, updated_at: at(4), head: { ref: "claude/charming-maxwell-pezr3l" }, html_url: "https://github.com/agamemnon-coder/x402-business-agents/pull/639" }, { number: 641, title: "Cloud: passkey order by rowid (sample)", draft: false, user: { login: "claude" }, updated_at: at(90), head: { ref: "claude/passkey-order" }, html_url: "https://github.com/agamemnon-coder/x402-business-agents/pull/641" }]],
    ["/actions/runs?", { workflow_runs: [["CI", "success", 3, 9.5], ["CodeQL", "success", 3, 6.2], ["workstation-image", null, 1, 0], ["secrets", "success", 3, 1.1], ["CI", "failure", 70, 11.4], ["CI", "success", 140, 9.8], ["pages", "success", 300, 2.4], ["CI", "success", 400, 10.1]].map(([name, c, ago, mins], i) => ({ id: 9000 + i, name, head_branch: "claude/charming-maxwell-pezr3l", event: "pull_request", status: c === null ? "in_progress" : "completed", conclusion: c, created_at: at(Number(ago) + Number(mins)), updated_at: at(Number(ago)), html_url: `https://github.com/agamemnon-coder/x402-business-agents/actions/runs/${9000 + i}` })) }],
    ["/commits?", ["Purser OS: Scan, Devices, firewall refusals (sample)", "Approval page record (sample)", "Net, Journal, PQ signer (sample)", "gitleaks: ignore one fingerprint (sample)"].map((m, i) => ({ sha: (String(i + 1).repeat(40)).slice(0, 40).replace(/[^0-9a-f]/g, "a"), commit: { message: m, author: { name: "Max", date: at(20 + i * 35) } } }))],
    ["/repos/", { default_branch: "main", pushed_at: at(4), open_issues_count: 12, visibility: "public" }],
  ];
  const SAMPLE_CF: [string, unknown][] = [
    ["/deployments", { success: true, result: { deployments: [0, 1, 2].map((i) => ({ id: `dep-${i}`, created_on: at(60 * 24 * (i + 1)), source: "wrangler", versions: [{ version_id: `ver-${i}`, percentage: 100 }] })) } }],
    ["/workers/scripts", { success: true, result: [{ id: "kit11", modified_on: at(60 * 24), created_on: at(60 * 24 * 40) }, { id: "purser-try", modified_on: at(60 * 24 * 3), created_on: at(60 * 24 * 20) }] }],
    ["/d1/database", { success: true, result: [{ uuid: "00000000-0000-4000-8000-000000000001", name: "purser-cloud (sample)", created_at: at(60 * 24 * 2), version: "production", num_tables: 82, file_size: 3_457_024 }, { uuid: "00000000-0000-4000-8000-000000000002", name: "purser-try (sample)", created_at: at(60 * 24 * 20), version: "production", num_tables: 41, file_size: 1_220_608 }] }],
  ];
  const hasId = (b: unknown) => typeof b === "object" && b !== null && "id" in b;
  const fullSampleScan = async () => { const st = sampleScans.start(); for (const c of st.checks) await sampleScans.step({ id: st.id, check: c.id }); return sampleScans.finish({ id: st.id }); };
  let radioOn: Record<string, boolean> = { bluetooth: true, wlan: true };
  // Lockdown Mode (sample): on for real in this backend; off needs the operator's touch, which the sample never gives.
  let lockdown = offState();
  // The Sentinel console's guard state (sample, labelled): a few passes of the real detectors' kinds.
  const sampleGuard = () => ({ at: iso(1), findings: [{ id: "usb-burst-s1", kind: "usb-burst", severity: "high", at: iso(3), summary: "6 USB devices blocked in 10 minutes (sample)" }, { id: "journal-integrity-s2", kind: "journal-integrity", severity: "critical", at: iso(190), summary: "journalctl --verify fails on 1 journal file(s) that verified clean before: system@0006.journal (sample)" }, { id: "config-drift-s3", kind: "config-drift", severity: "high", at: iso(600), summary: "1 managed file(s) differ from what Settings writes: /etc/chrony.conf (sample)" }],
    actions: [{ id: "lock_screen-usb-burst-s1", action: "lock_screen", finding: "usb-burst-s1", reason: "a burst of unknown USB devices", at: iso(3), status: "done" }, { id: "lock_screen-journal-integrity-s2", action: "lock_screen", finding: "journal-integrity-s2", reason: "the evidence may have been changed", at: iso(190), status: "done" }],
    proposals: [{ id: "block_usb-usb-burst-s1", action: "block_usb", finding: "usb-burst-s1", reason: "reject every new USB device until reboot", at: iso(3) }] });
  const redteamFiles = () => { try { const d = join(ROOT, "docs/redteam"); return readdirSync(d).filter((f) => f.endsWith(".json")).map((name) => ({ name, text: readFileSync(join(d, name), "utf8") })); } catch { return []; } };
  const sampleSys = sampleSystem(() => JSON.stringify({ rfkilldevices: Object.entries(radioOn).map(([type, on]) => ({ type, soft: on ? "unblocked" : "blocked", hard: "unblocked" })) }), look);
  const radios = () => parseRadios(JSON.stringify({ rfkilldevices: [{ type: "bluetooth", soft: radioOn.bluetooth ? "unblocked" : "blocked", hard: "unblocked" }, { type: "wlan", soft: radioOn.wlan ? "unblocked" : "blocked", hard: "unblocked" }] }));
  const sampleServers: Server[] = [
    { id: 202612001, name: "Purser N1 (sample)", region: "EU · Nuremberg", product: "Cloud VPS 20", status: "running", os: "Windows", cpu: 6, ramGb: 12, diskGb: 100, ip: "203.0.113.25", user: "Administrator", created: "2026-11-02", windows: true },
    { id: 202612002, name: "Purser N2 relay (sample)", region: "EU · Düsseldorf", product: "Cloud VPS 10", status: "stopped", os: "Linux", cpu: 4, ramGb: 8, diskGb: 75, ip: "203.0.113.26", user: "root", created: "2026-11-20", windows: false },
  ];
  const sampleSnaps = [{ id: "snap-1", name: "before-update", description: "Made from Purser OS (sample)", created: "2026-12-01", autoDelete: "2026-12-31" }];
  const office = officeStore({ dir: null, now: () => new Date(now), seed: SAMPLE_OFFICE(new Date(now)) });
  const backend: DeskBackend & { audit: typeof audit; index: Index } = {
    sample: true,
    audit,
    index,
    role: () => currentRole,
    reads: {
      state: async () => state,
      // The Status app: the real status() over a sample week of rounds (one every 10 minutes, a short purser-try /health
      // outage two days ago, the link reconnecting once), and the real posture() over sample answers.
      status: async () => {
        const rounds: Round[] = [];
        for (let m = 7 * 24 * 60; m >= 0; m -= 10) {
          const outage = m <= 2 * 24 * 60 + 40 && m >= 2 * 24 * 60;
          const reconnect = m <= 26 * 60 && m >= 26 * 60 - 10;
          rounds.push({ at: iso(m), results: PROBES.map((p) => p.kind === "https" ? { id: p.id, state: outage && p.id === "purser-try:health" ? "down" : "up", ms: outage && p.id === "purser-try:health" ? null : 70 + ((m / 10 + p.id.length * 7) % 60), detail: outage && p.id === "purser-try:health" ? "HTTP 503" : "HTTP 200" }
            : p.kind === "link" ? { id: p.id, state: reconnect ? "degraded" : "up", ms: reconnect ? null : 41 + ((m / 10) % 9), detail: reconnect ? "connecting" : "authenticated" }
            : p.kind === "witness" ? { id: p.id, state: "off", ms: null, detail: "no witness on this machine" }
            : { id: p.id, state: "up", ms: null, detail: p.kind === "vault" ? "ready" : "running" }) });
        }
        const up = uptimeStatus(rounds, now);
        return { uptime: up, posture: posture({
          uptime: up,
          firewall: { state: "running", zone: "purser", perService: "active" },
          boot: { bootctl: "  Secure Boot: enabled (user)\n TPM2 Support: yes\n", lockdown: "none [integrity] confidentiality", cmdline: "rhgb quiet lockdown=integrity module.sig_enforce=1" },
          updates: { booted: { version: SAMPLE_VERSIONS.booted, signed: true }, staged: { version: SAMPLE_VERSIONS.staged }, timer: "active", lastCheck: hhmm(40), available: null },
          vault: { vault: "ready", n2: "authenticated", measured: true, fido2: "enrolled" },
          usbguard: "active", auditd: "active", selinux: "Enforcing",
          integrity: { schema: "purser.integrity/v1", at: iso(300), state: "ok", aide: { added: [], removed: [], changed: [], expected: 3 }, ostree: { at: iso(3 * 24 * 60), ok: true, detail: "every object's hash holds" } },
          seal: { state: "ok", changed: [] }, unlockKeys: SAMPLE_U2F.length,
        }, now), doctor: sampleDoctor(now) };
      },
      security: async () => ({
        state, overall: incident ? "alert" : "attention",
        image: { signed: true, booted: SAMPLE_VERSIONS.booted, digest: "sha256:7f3a…c19e" },
        defences: [
          { name: "Secure Boot", value: "On", detail: "the owner's db key + the signed shim", level: "ok" },
          { name: "SELinux", value: "Enforcing", detail: "targeted policy, 0 denials today", level: "ok" },
          { name: "Disk", value: "LUKS2, TPM2 + PIN", detail: "PCR 7 + signed PCR 11 policy", level: "ok" },
          { name: "Firewall", value: "firewalld: purser", detail: "inbound: nothing; outbound per service", level: "ok" },
          { name: "USBGuard", value: "New devices blocked", detail: incident ? "1 blocked in a burst" : "3 enrolled", level: incident ? "warn" : "ok" },
          { name: "Apps", value: "Flathub, verified only", detail: "14 apps, all verified", level: "ok" },
          { name: "Browser", value: "Purser Browser, hardened", detail: "managed policies, HTTPS only, no telemetry", level: "ok" },
          { name: "Updates", value: "Automatic, signed", detail: "bootc, every 6 h, cosign-verified", level: "ok" },
          lockdownTile(lockdown),
        ],
        guard: { last: `${hhmm(1)} today`, findings: incident ? [{ at: iso(3), kind: "usb-burst", severity: "high", summary: "6 USB devices blocked in 40 s on port 2 (USBGuard)" }, { at: iso(80), kind: "selftest-regression", severity: "medium", summary: "firewalld zone changed outside Purser; restored" }] : [] },
        defense: { targets: TARGETS.map((t) => [t, TARGET_LABELS[t] ?? t]), findings: [{ severity: "medium", target: "repo", title: "A workflow pins an action by tag, not SHA (sample)" }, { severity: "low", target: "appliance-config", title: "journald retention below 30 days (sample)" }] },
        updates: { booted: { version: SAMPLE_VERSIONS.booted, digest: "sha256:7f3a…c19e", signed: true }, staged: { version: SAMPLE_VERSIONS.staged, digest: "sha256:91c4…07ab" }, rollback: { version: SAMPLE_VERSIONS.rollback, digest: "sha256:02be…91d0" }, auto: true, last_check: `${hhmm(52)} today` },
        keys: [
          { name: "CFO passkey (ML-DSA-65)", where: "Vault, sealed to the TPM (vault policy)", state: "Ready", level: "ok", rotation: "yearly · next 2027-11", due: false },
          { name: "Notary N2 (Ed25519 + ML-DSA-65)", where: "Vault, sealed to the TPM", state: "Ready", level: "ok", rotation: "yearly", due: false },
          { name: "Vault security key", where: "YubiKey 5C NFC, enrolled in the vault", state: "Enrolled", level: "ok", rotation: "—", due: false },
          { name: "Operator key", where: "Solo 2, enrolled with purser-gated", state: "Enrolled", level: "ok", rotation: "—", due: false },
          { name: "Audit signing key", where: "purser-gated, sealed to the TPM", state: "Sealed", level: "ok", rotation: "yearly", due: false },
          { name: "Claude API key", where: "systemd-creds, TPM", state: "Sealed", level: "ok", rotation: "owner's choice", due: false },
          { name: "GitHub read token", where: "systemd-creds, TPM", state: "Sealed", level: "ok", rotation: "expires in 41 days", due: false },
          { name: "GitHub dispatch token", where: "purser-gated, TPM", state: "Sealed", level: "ok", rotation: "expires in 41 days", due: false },
          { name: "LinkedIn token", where: "—", state: "Not set", level: "off", rotation: "—", due: false },
        ],
        activity: [
          { at: `${hhmm(1)}`, unit: "purser-guard", level: "ok", message: "pass: no new finding" },
          { at: `${hhmm(4)}`, unit: "purser-vault", level: "ok", message: "status: ready, measured image 9c41e0d27a55b3f1" },
          { at: `${hhmm(9)}`, unit: "purser-vault-broker", level: "warn", message: "refused a desktop request: not_in_api" },
          { at: `${hhmm(12)}`, unit: "usbguard", level: incident ? "bad" : "ok", message: incident ? "blocked 6 devices on port 2" : "allowed enrolled YubiKey 5C" },
          { at: `${hhmm(31)}`, unit: "bootc", level: "ok", message: `${SAMPLE_VERSIONS.staged} is staged for the next restart` },
          { at: `${hhmm(44)}`, unit: "setroubleshoot", level: "ok", message: "0 AVC denials since boot" },
        ],
        pet: incident ? { mood: "alert", says: "A guard incident needs you." } : { mood: "note", says: `${ready} approval${ready === 1 ? "" : "s"} waiting.` },
      }),
      approvals: async () => ({
        vault: { vault: "ready", measured: true, image: "9c41e0d27a55b3f1", key_host: "ready", n2: "authenticated", pending: 0, fido2: "enrolled" },
        waiting: waiting.map((t) => ({ proposal_id: t.proposal_id, payee: String(t.payee), amount: String(t.amount), currency: String(t.currency), memo: String(t.memo), expires_at: t.expires_at, terms_sha256: termsHash(t) })),
      }),
      cloud: async () => ({
        host: "purser-cloud.example", health: { state: "ok", label: "Healthy" },
        sentinel: { design: 83, operation: 43, next: ["Merge the PRF-unlocked hybrid passkey, deploy it to the preview, approve one test payment with both legs and commit the evidence.", "Install notary N1 (the VPS in France) and N2 (the Linux node), set the genesis pin, co-sign one test payment and commit the evidence.", "Set the key log's Worker secret on the preview, connect the outside witness and commit a cosigned head."] },
        approvals_waiting: ready, session: { signed_in: true, note: "Passkey sign-in in the confined Cloud profile, 18 min ago" },
        signals: [{ name: "Execution guard", state: "holding", level: "ok", detail: "0 tampered terms in 24 h" }, { name: "Webhooks", state: "verified", level: "ok", detail: "HMAC checked, 0 refused" }, { name: "Key log", state: "witness pending", level: "warn", detail: "no cosigned head yet" }, { name: "Notaries", state: "N1 · N2 live", level: "ok", detail: "N3 not deployed" }],
      }),
      agents: async () => ({
        nodes: NODES.map((n) => ({ ...n, state: n.id === "defense" ? "running" : n.id === "release" ? "running" : n.id === "vault" ? "ready" : n.id === "guard" && incident ? "waiting" : "ok", last: n.id === "guard" ? `${hhmm(1)} today` : n.id === "defense" ? `started ${hhmm(1)}` : `${hhmm(30 + n.id.length * 7)} today`, runs: 3 + n.id.length % 5, log: n.id === "guard" ? [`${hhmm(1)} pass started (catalogue: guard.pass)`, `${hhmm(1)} signals: usb 0, pins 0, journal sealed, selftest 15/15, fw drops 4 (baseline 6), link authenticated`, `${hhmm(1)} no finding; nothing to tighten`] : n.id === "defense" ? [`${hhmm(1)} defense.scan target=repo (PIN + key confirmed on the secure screen)`, `${hhmm(1)} Firecracker VM up: no network device, repo disk read-only`, `${hhmm(0)} reading .github/workflows (Read, Glob, Grep only)`] : [`${hhmm(40)} idle`] })),
        edges: EDGES, tasks: (Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]).map((k) => ({ kind: k, ...CATALOGUE[k] })), activity, targets: TARGETS.map((t) => [t, TARGET_LABELS[t] ?? t]), tags,
      }),
      releases: async () => ({ view, notes: notesDraft, dry_run: { tag: "v1.8.0", ...dryRun("v1.8.0", view, { sdk: "1.8.0", mcp: "1.7.0" }) } }),
      brain: async () => brain.read(),
      kb: async () => ({ home: "Vault.md", graph: index.graph() }),
      socials: async () => ({ drafts, linkedin: { connected: false, scope: "w_member_social" }, author: "Purser · owner" }),
      settings: async () => ({
        claude: { connected: true, key_sealed: true, model: settings.claude.model, models: [{ id: "claude-opus-5-5", name: "Claude Opus 5.5" }, { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" }, { id: "claude-haiku-5-5", name: "Claude Haiku 5.5" }] },
        integrations: [
          { key: "github", name: "GitHub", detail: "Repository, CI, releases; dispatch only after PIN and key", host: "api.github.com", enabled: true, sealed: true },
          { key: "linkedin", name: "LinkedIn", detail: "Posting a confirmed draft (w_member_social)", host: "api.linkedin.com", enabled: false, sealed: false },
        ],
        connections: connections.view(), egress: egressRules(settings), companion: settings.companion, labs: LABS, lock: sampleLock(),
      }),
      welcome: welcomeS.welcome.read,
      migrate: welcomeS.migrate.read,
      audit: async () => {
        const lines = audit.lines();
        const v = verifyAudit(lines, [publicOf(keys)]);
        return { verified: v.ok, count: lines.length, key_id: publicOf(keys).key_id, entries: lines.map((l) => (JSON.parse(l) as { entry: unknown }).entry).reverse() };
      },
    },
    calls: {
      "approvals.send_to_vault": async () => ok(null, "Sent to the vault: check its screen and your three words, then touch your key"),
      "approvals.refresh": async () => ok(null, "2 approvals waiting"),
      "attestation.read": async () => ok(attestationView({ device: "purser-sample", as_of: iso(0), pinned: true, latest: incident ? { ok: false, at: iso(9), max_age_seconds: 1800, reason: "pcr11_not_blessed: sample" } : { ok: true, at: iso(9), max_age_seconds: 1800, reason: null }, counts_now: !incident, reported_lost: false })),
      "approvals.terms": async (b) => { const id = (filled(b, { proposal_id: waiting[0]!.proposal_id }) as { proposal_id?: unknown }).proposal_id, t = waiting.find((x) => x.proposal_id === id); const v = t ? exactTerms({ proposal_id: t.proposal_id, canonical: canonicalTerms(t), terms_sha256: termsHash(t), approved: false, status: "PENDING" }, String(t.proposal_id)) : { ok: false as const, why: "No such sample payment." }; return v.ok ? ok(v) : { ok: false, code: "not_shown", message: v.why }; },
      "approvals.wait": async () => ok({ outcome: "timeout", shown: null, polls: 1, says: "Still waiting for Face ID on the phone." }, "Still waiting for Face ID on the phone."),
      "cloud.open_console": async () => ok(null, "Opening Purser Cloud in its confined profile"),
      "cloud.sign_in": async () => ok(null, "Sign in with your passkey in the confined profile"),
      "ask.question": async () => ok({ ok: true, text: "The vault is ready and measured, and N2's link to N1 is authenticated, so an approval can be signed now. Two payments are waiting: open Approvals and send one to the vault. Its own screen shows the payee, the amount and the terms hash it computed itself, with your three words; touch your security key only if all of that matches what you meant to approve [[Vault.md]].\n\nIf the three words are missing or wrong, refuse and follow the guard runbook [[Runbooks/Guard incident.md]].", citations: ["Vault.md", "Runbooks/Guard incident.md"], dropped: [], flagged: [] }),
      "brain.view": async (b) => ok(brain.view(b)),
      "brain.living": async (b) => ok(brain.living(b)),
      "brain.recall": async (b) => ok(brain.recall(b)),
      "brain.remember": async () => ok(null, "Remembered (sample: nothing written)"),
      "brain.link": async () => ok(null, "Linked (sample: nothing written)"),
      "brain.duplicates": async () => ok([]),
      "brain.merge": async () => ok(null, "Merged (sample: nothing written)"),
      "brain.confirm": async () => ok(null, "Confirmed (sample: nothing written)"),
      "brain.version": async () => ok({ text: null, diff: [], sample: true }),
      "brain.answer": async (b) => ok(brain.answer({ kind: "stream", ...((b ?? {}) as object) })),
      "brain.agent": async (b) => {
        const q = typeof (b as { question?: unknown } | null)?.question === "string" ? String((b as { question: string }).question).slice(0, 2000) : "Where is this machine weakest, and what should I do first?";
        const security = await backend.reads.security(), audit = await backend.reads.audit(), tracker = JSON.parse(readFileSync(join(ROOT, "docs/security/master-checklist/tracker.json"), "utf8")) as unknown;
        return ok(await runAgent(sampleAgentHttp(), "sample", "sample", {
          reads: { security: async () => security, audit: async () => audit, state: () => backend.reads.state(), agents: () => backend.reads.agents() },
          notes: () => [],
          health: () => brain.health({}, { security, audit, tracker }),
          graph: () => brain.system({}, { security, audit }),
          actions: () => actionsFor(role).map((x) => ({ id: x.id, label: x.label, gate: x.gate, app: x.app, hint: x.hint })),
        }, q));
      },
      // With no body, each acts on the first sample file (every action must answer when pressed bare).
      "radios.status": async () => ok(radios()),
      "radios.off": async (b) => { const t = RadioTarget.parse((b as { radio?: unknown } | null)?.radio ?? "bluetooth"); radioOn = Object.fromEntries(Object.entries(radioOn).map(([k, v]) => [k, t === "all" || t === k ? false : v])); return ok(radios(), t === "all" ? "Airplane mode on" : "Turned off"); },
      "radios.on": async (b) => { const t = RadioTarget.parse((b as { radio?: unknown } | null)?.radio ?? "bluetooth"); radioOn = Object.fromEntries(Object.entries(radioOn).map(([k, v]) => [k, t === "all" || t === k ? true : v])); return ok(radios(), t === "all" ? "Airplane mode off" : "Turned on"); },
      // Purser Settings' system pages over the sample machine's commands (./sampleSystem.ts), through the real parsers and planSet().
      ...((sys) => ({ ...sys, "system.set": async (b: unknown) => (b && typeof b === "object" && "control" in b ? sys["system.set"](b) : ok(null, "Sample machine: choose a setting on its page")) }))(systemCalls(sampleSys, () => true)),
      // Turnstone's sandbox on the sample machine (../src/turnstone.ts): not running, the default allowlist, no stop to lift.
      ...turnstoneCalls({ run: (_c, a) => ({ status: a[0] === "stop" ? 0 : 3, stdout: "", stderr: "" }), user: "owner", readText: (f) => (f === TURNSTONE_ALLOW_DEFAULT ? renderTurnstoneEgressConf() : null), resume: async () => ({ ok: false, code: "gate", reason: "the operator's PIN and key are needed on the secure screen (sample: there is none)" }) }),
      // Filtered DNS on the sample machine (../src/filteredDns.ts): off, and the gate has no operator to ask.
      ...filteredDnsCalls({ readDropIn: () => null, gate: async () => ({ ok: false, code: "gate", reason: "the operator's PIN and key are needed on the secure screen (sample: there is none)" }) }),
      // Sign-in removals: the real plan (signin.ts), then the sample's stand-in for the gate's root helper. Bare: nothing removed.
      "signin.remove": async (b) => {
        if (!b || typeof b !== "object" || !("kind" in b)) return ok(null, "Sample machine: choose what to remove on the Sign-in page");
        const x = SigninRemoveBody.safeParse(b);
        const plan = planSigninRemoval(x.success ? x.data : b, { mappings: sampleSys.readText(SIGNIN_PATHS.u2fKeys), owner: sampleSys.user, role });
        if (!plan.ok) return { ok: false, code: plan.code, message: plan.reason };
        sampleSys.run("purser-signin-remove", plan.line.trim().split(" "));
        return ok(null, plan.removal.kind === "u2f" ? "Sample machine: the login key is removed (the gate does this on the machine)" : "Sample machine: your fingerprints are removed (the gate does this on the machine)");
      },
      // A sample server, marked as such: no Contabo account is reached here.
      "vps.list": async () => ok(sampleServers),
      "vps.power": async (b) => { const x = { instance: sampleServers[0]!.id, action: "restart", ...((b ?? {}) as object) } as { instance: number; action: string }; const s = sampleServers.find((v) => v.id === x.instance); if (s) s.status = x.action === "stop" || x.action === "shutdown" ? "stopped" : "running"; return ok(null, `Sample: Contabo would be asked to ${x.action} the server`); },
      "vps.door": async () => ok({ firewall: "00000000-0000-4000-8000-000000000001", name: "Sample", before: "0".repeat(64), open_to: ["every address"], back: WAY_BACK }),
      "vps.rdp_only": async (b) => { const a = OneAddress.safeParse((b as { address?: unknown } | null)?.address); return a.success ? ok(null, `Sample: the remote desktop would be open to ${a.data} only`) : { ok: false as const, code: "address", message: NOT_ONE }; },
      "vps.snapshots": async () => ok(sampleSnaps),
      "vps.snapshot": async (b) => { const name = String((b as { name?: unknown } | null)?.name ?? "sample snapshot").slice(0, 30); sampleSnaps.unshift({ id: `snap-${sampleSnaps.length + 1}`, name, description: "Made from Purser OS (sample)", created: new Date(now).toISOString().slice(0, 10), autoDelete: "" }); return ok(null, "Sample: snapshot asked for"); },
      "vps.rdp": async () => ok({ filename: "Purser-N1-sample.rdp", content: rdpFile(sampleServers[0]!) }),
      "pulse.read": async () => ok(samplePulse(Date.now())),
      "forge.hash": async (b) => ok(hash(filled(b, { text: "abc" }))),
      "forge.encode": async (b) => ok(encode(filled(b, { text: "hello", as: "base64", dir: "encode" }))),
      "forge.uuid": async (b) => ok(uuids(b)),
      "forge.jwt": async (b) => ok(jwt(filled(b, { token: sampleJwt }))),
      "forge.cidr": async (b) => ok(cidr(filled(b, { range: "10.0.0.0/24" }))),
      "forge.time": async (b) => ok(time(b)),
      "forge.pqsign": async (b) => ok(pqSign(filled(b, { text: "sample" }), new Uint8Array(32).fill(1))),
      "forge.pqverify": async (b) => { const s = pqSign({ text: "sample" }, new Uint8Array(32).fill(1)); return ok(pqVerify(filled(b, { text: "sample", publicKey: s.publicKey, signature: s.signature }))); },
      "net.read": async () => ok(sampleNet(new Date(now))),
      "journal.read": async () => ok(sampleJournal(now)),
      "devices.read": async () => ok(sampleDevices(now)),
      "key.read": async () => ok(sampleKey()),
      "key.enrol": async (b) => { const plan = enrolPlan(b, "owner", true); return plan.ok ? ok(null, `Sample machine: no terminal opened (it would run ${plan.argv.join(" ")})`) : { ok: false, code: plan.code, message: plan.message }; },
      "pqc.read": async () => ok(samplePqc(new Date(now).toISOString())),
      // Purser Stack on the sample machine: the same readers over canned answers (GitHub, Cloudflare); the schema is the
      // repository's own migrations when the sample runs from a checkout.
      "stack.github": async () => ok({ ...(await readGithub(sampleHttp(SAMPLE_GH), "agamemnon-coder/x402-business-agents", "sample")), sample: true }),
      "stack.cloudflare": async () => ok({ ...(await readCloudflare(sampleHttp(SAMPLE_CF), "0123456789abcdef0123456789abcdef", "sample")), sample: true }),
      "stack.schema": async () => { const dir = join(import.meta.dirname, "../../../cloud/migrations"); let names: string[] = []; try { names = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort(); } catch { /* not a checkout */ } return ok({ ...parseMigrations(names.map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }))), dir: "~/Purser/Repository/cloud/migrations", sample: true }); },
      "stack.commands": async () => ok({ commands: ["/usr/bin/purser-claude", "/usr/bin/purser-doctor", "/usr/bin/purser-integrity", "/usr/bin/purser-unlock-enrol", "/usr/bin/purser-usb-enrol", "/usr/libexec/purser/purser-app", "/usr/libexec/purser/purser-bootc-status", "/usr/libexec/purser/purser-update-check", "/usr/libexec/purser/purser-vault-prompt", "/usr/libexec/purser/purser-ws-firstboot"], repo: "~/Purser/Repository", clone: "git clone https://github.com/agamemnon-coder/x402-business-agents.git ~/Purser/Repository", sample: true }),
      // The local model on the sample machine: the real pins, nothing fetched or run; the answers say they are samples.
      "meet.state": async () => ok({ camera: false, microphone: false, meeting: null, users: [], devices: { cameras: ["Integrated Camera (sample)"], microphones: ["sof-hda-dsp (sample)"] }, sample: true }),
      "meet.start": async () => ok({ pid: 0, url: "meet.jit.si", since: new Date(now).toISOString() }, "Meeting (sample: nothing was opened)"),
      "meet.lock": async () => ok(null, "Off (sample)"),
      "taskman.read": async () => ok({ at: new Date(now).toISOString(), memTotalMb: 31744, count: 214, sample: true, processes: [["chromium", 1274, 12.4, 1290, 86, "/usr/lib64/chromium-browser/chromium-browser --class=os.purser.Browser"], ["gnome-shell", 1237, 3.1, 420, 24, "/usr/bin/gnome-shell"], ["purser-desk", 1200, 1.2, 180, 11, "node /usr/lib/purser/workstation/purser-desk.mjs"], ["purser-terminal", 1348, 0.4, 96, 8, "gjs -m /usr/libexec/purser/purser-terminal"], ["purser-vault-broker", 1311, 0.3, 42, 4, "node purser-vault-broker.mjs"], ["code", 2210, 4.8, 860, 40, "/usr/share/code/code"], ["pipewire", 1180, 0.2, 24, 3, "/usr/bin/pipewire"], ["NetworkManager", 820, 0.1, 22, 4, "/usr/sbin/NetworkManager"], ["usbguard-daemon", 790, 0, 9, 3, "/usr/sbin/usbguard-daemon"]].map(([name, pid, cpu, memMb, threads, cmd]) => ({ name: `${name} (sample)`, pid, cpu, memMb, threads, cmd, uid: ["NetworkManager", "usbguard-daemon"].includes(String(name)) ? 0 : 1000, mine: !["NetworkManager", "usbguard-daemon"].includes(String(name)), endable: ["firefox", "code", "purser-terminal"].includes(String(name)), state: "S" })) }),
      "taskman.end": async () => ok(null, "Asked it to end (sample: nothing was ended)"),
      "vpn.list": async () => ok({ connections: [{ name: "Mullvad NL (sample)", uuid: "0a1b2c3d-1111-4222-8333-444455556666", type: "wireguard", device: "", active: false }, { name: "Office (sample)", uuid: "9f8e7d6c-1111-4222-8333-444455556666", type: "vpn", device: "", active: false }], note: null, killswitch: false, endpointsKnown: 1, sample: true }),
      "vpn.up": async () => ok(null, "VPN connecting (sample)"),
      "vpn.ip": async () => ok({ ip: "203.0.113.47", country: "NL", warp: false, sample: true }),
      "vpn.killswitch": async () => ok(null, "Kill switch (sample: nothing changed)"),
      "vpn.down": async () => ok(null, "VPN off (sample)"),
      "vpn.import": async () => ok(null, "Added (sample: nothing was added)"),
      "llm.status": async () => ok({ models: MODELS.map((m, i) => ({ id: m.id, name: m.name, sizeGb: Math.round(m.size / 1e8) / 10, ramGb: m.ramGb, note: m.note, repo: m.repo, commit: m.commit, sha256: m.sha256, present: i < 2, armed: false, running: false, fetching: false })), memAvailableGb: 18.4, server: false, advisor: { at: new Date(now - 40 * 60_000).toISOString(), model: "Qwen3 4B", score: 60, scan: "sample", findings: [{ severity: "high", title: "A risky USB device: USB Keyboard (sample)", app: "devices" }, { severity: "high", title: "Common passwords", app: "passwords" }], advice: "1. Unplug the USB keyboard USBGuard blocked (Devices). It is not enrolled and has the shape of a keystroke-injection stick.\n2. Replace the two common passwords (Passwords → Health). One leak would open both accounts.\n3. Enrol your security key for unlocking (Settings → Security key). Today the screen unlocks with the password alone.\n(sample answer: no model ran)", perSecond: 24.6, signature: { algorithm: "ML-DSA-65", publicKey: "", signature: "" } }, sample: true }),
      "llm.fetch": async () => ok(null, "Fetching (sample: nothing was downloaded)"),
      "llm.start": async () => ok(null, "Starting (sample: nothing was started)"),
      "llm.stop": async () => ok(null, "Stopped (sample)"),
      "llm.chat": async (b) => { const q = (b as { messages?: { content?: string }[] } | null)?.messages?.at(-1)?.content ?? ""; return ok({ text: `(sample: no model runs here) You asked: "${String(q).slice(0, 200)}". On Purser OS, Qwen3 answers this on 127.0.0.1, and the answer never leaves the machine.`, tokens: 38, perSecond: 24.6, sample: true }); },
      "advisor.run": async () => ok({ at: new Date(now).toISOString(), model: "Qwen3 4B", score: 60, scan: "sample", findings: [], advice: "(sample: no model ran)", perSecond: null, sample: true }),
      ...askSample(now),
      "terminal.open": async () => ok(null, "Terminal opened (sample: nothing was started)"),
      "scan.start": async () => ok(sampleScans.start()),
      // An empty body (the registry test's) gets a scan of its own, so every call answers on the sample machine.
      "scan.step": async (b) => ok(await sampleScans.step(hasId(b) ? b : { id: sampleScans.start().id, check: "posture" })),
      "scan.finish": async (b) => ok(hasId(b) ? sampleScans.finish(b) : await fullSampleScan()),
      "scan.list": async () => ok(sampleScans.list()),
      "scan.get": async (b) => ok(sampleScans.get(hasId(b) ? b : { id: (sampleScans.list()[0] ?? await fullSampleScan()).id })),
      "firewall.read": async () => ok(sampleFirewall(now)),
      "panic.now": async () => ok(null, "Sample: radios off, screen locked"),
      ...sampleYourKey(() => new Date(now), pwVault),
      ...agentsDesk.calls,
      ...payDemoCalls({ sample: true }),
      ...sampleObserve(now).calls,
      "lockdown.on": async () => { lockdown = lockdownOn(lockdown, now, "wlp0s20f3"); return ok(lockdown, "Lockdown Mode on (sample)"); },
      "lockdown.off": async () => gated("Turn Lockdown Mode off"),
      "sentinel.read": async () => ok(sentinelView({ guard: sampleGuard(), lockdown, redteam: parseRedteam(redteamFiles()), now, sample: true })),
      // The red team runs for real (offline, on the repository's corpus); the self-audit reads labelled sample outputs.
      ...securityToolCalls({
        run: sampleRun(now), repo: ROOT, role: () => currentRole, now: () => new Date(now), sample: true,
        actions: () => actionsFor(currentRole).map((x) => ({ id: x.id, label: x.label, gate: x.gate, app: x.app, hint: x.hint })),
        sign: (text) => pqSign({ text }, new Uint8Array(32).fill(1)), guard: () => sampleGuard(), audit: () => backend.reads.audit(),
        seal: () => ({ at: new Date(now - 45 * 60_000).toISOString(), state: "ok", changed: [] }), integrity: () => null,
        honeyScript: () => { try { return readFileSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-honey-plant"), "utf8"); } catch { return null; } },
        connect: async (_h, p) => p === 8470, terminal: () => true,
      }),
      "passwords.list": async () => ok(pwVault.list()),
      "passwords.reveal": async (b) => ok(pwVault.reveal({ id: pwVault.list()[0]!.id, ...((b ?? {}) as object) })),
      "passwords.code": async (b) => ok(pwVault.code({ id: pwVault.list()[0]!.id, ...((b ?? {}) as object) })),
      "passwords.save": async (b) => ok(pwVault.save({ title: "New (sample)", ...((b ?? {}) as object) }), "Sample: saved, sealed"),
      "passwords.remove": async (b) => { const l = pwVault.list(); return ok(pwVault.remove({ id: l[l.length - 1]!.id, ...((b ?? {}) as object) }), "Sample: removed"); },
      "passwords.generate": async (b) => ok(generate(b)),
      "passwords.health": async () => ok(pwVault.health()),
      "passwords.import": async (b) => { const r = pwVault.import({ csv: "name,url,username,password\nSample,https://example.com,me,sample-pass-123!", ...((b ?? {}) as object) }); return ok(r, `Sample: ${r.added} imported, ${r.refused} refused`); },
      "passwords.export": async () => ok(pwVault.export(), "Sample: exported"),
      "files.list": async () => ok(filesVault.list()),
      "files.add": async (b) => ok(filesVault.add({ name: "note.txt", data: Buffer.from("A sample note.").toString("base64"), ...((b ?? {}) as object) }), "Sealed and added"),
      "files.read": async (b) => ok(filesVault.read({ id: filesVault.list()[0]!.id, ...((b ?? {}) as object) })),
      "files.rename": async (b) => ok(filesVault.rename({ id: filesVault.list()[0]!.id, ...((b ?? {}) as object) })),
      "explorer.roots": async () => ok(files.roots()),
      "explorer.list": async (b) => ok(files.list(b ?? {})),
      "explorer.search": async (b) => ok(files.search({ q: "sample", ...((b ?? {}) as object) })),
      "explorer.stat": async (b) => ok(files.stat((b as { path?: string } | null)?.path ? b : { path: inHome("Documents/Contracts/Pilot contract (draft).md"), hash: true })),
      "explorer.preview": async (b) => ok(files.preview({ path: inHome("Documents/Contracts/Pilot contract (draft).md"), ...((b ?? {}) as object) })),
      "explorer.mkdir": async (b) => { const r = files.mkdir({ path: inHome("Documents"), ...((b ?? {}) as object) }); return ok(r, `Made ${r.name}`); },
      "explorer.rename": async (b) => { const x = (b ?? {}) as { path?: string }; const r = files.rename(x.path ? x : { path: scratch("Renamed"), name: `Renamed ${randomBytes(3).toString("hex")}.txt` }); return ok(r, `Renamed to ${r.name}`); },
      "explorer.trash": async (b) => { const x = (b ?? {}) as { paths?: string[] }; const r = files.trash(x.paths ? x : { paths: [scratch("Scratch")] }); return r.moved.length ? ok(r, `${r.moved.length} moved to the trash`) : no("refused", r.refused[0]?.why ?? "nothing moved"); },
      "explorer.restore": async (b) => { const name = (b as { name?: string } | null)?.name ?? files.trash({ paths: [scratch("Restored")] }).moved[0]!.name; const r = files.restore({ name }); return ok(r, `Restored to ${r.path}`); },
      "files.remove": async (b) => { const f = filesVault.add({ name: "to-remove.txt", data: "eA==" }); return ok(filesVault.remove({ id: f.id, ...((b ?? {}) as object) }), "Removed"); },
      "labs.open_test": async () => ok(null, "The test environment: every beta on a home of its own (this sample is already a test copy)"),
      "office.list": async () => ok(office.list()),
      // With no body (a button pressed bare), each acts on the first sample file, so every action answers.
      "office.open": async (b) => { const f = office.open({ id: office.list()[0]!.id, ...((b ?? {}) as object) }); return f ? ok(f) : no("not_found", "no such file"); },
      "office.new": async (b) => ok(office.create({ kind: "doc", ...((b ?? {}) as object) })),
      "office.save": async (b) => ok(office.save({ file: office.open({ id: office.list()[0]!.id }), ...((b ?? {}) as object) })),
      "office.compute": async (b) => ok(office.compute({ cells: {}, ...((b ?? {}) as object) })),
      "office.export": async (b) => { const first = office.list()[0]!; return ok(office.export({ id: first.id, format: first.kind === "sheet" ? "csv" : "html", ...((b ?? {}) as object) })); },
      "office.import": async (b) => { const r = office.import({ name: "Sample memo.docx", data: docx("Sample memo", "# Sample memo\n\nOpened from a Word file.").toString("base64"), ...((b ?? {}) as object) }); return ok(r.file, "Opened"); },
      "brain.space": async (b) => ok(await brain.space(b)),
      "agents.decisions": async () => ok({ sample: true, items: (sampleCockpitInput(new Date(now)).decisions.raw as { items: { at: string; who: string; text: string; by: string }[] }).items, read_at: iso(1), stale: false, line: "Read from Purser Cloud's own record. This laptop can read it, never approve." }),
      "cockpit.read": async () => ok(cockpitView(sampleCockpitInput(new Date(now)))),
      "pilot.status": async () => { const st = pilotStatus({ record: JSON.parse(readFileSync(join(ROOT, "docs/pilot/acceptance-record.json"), "utf8")), checklist: readFileSync(join(ROOT, "docs/pilot/onboarding-checklist.md"), "utf8"), now: new Date(now) }); return ok({ ...st, progress: mergeProgress(st.onboarding, { steps: st.onboarding.map((x) => ({ n: x.n, state: x.from === "by hand" ? "outside" : x.n <= 5 ? "done" : x.n === 6 ? "open" : "open", missing: x.n === 6 ? ["bill.paid"] : x.n > 6 && x.from !== "by hand" ? ["pilot_feedback"] : [], last_at: x.n <= 5 && x.from !== "by hand" ? new Date(now - (6 - x.n) * 86_400_000).toISOString() : null })), done: 3 }), sample: true }); },
      /* The command centre: the weak spots, the agents and their gates, the space and the notes as one posture (./brain/command.ts). */
      "brain.command": async () => {
        const security = await backend.reads.security(), audit = await backend.reads.audit();
        return ok(brain.command({ security, audit, tracker: JSON.parse(readFileSync(join(ROOT, "docs/security/master-checklist/tracker.json"), "utf8")), flow: agentFlow({ agents: await backend.reads.agents(), audit, security }), clusters: brain.clusters() }));
      },
      "brain.inspect": async (b) => ok(brain.inspect(b)),
      "brain.sources": async (b) => ok(brain.sources(b)),
      "brain.closest": async (b) => ok(await brain.closest({ path: "", ...((b ?? {}) as object) })),
      "brain.flow": async () => ok(agentFlow({ agents: await backend.reads.agents(), audit: await backend.reads.audit(), security: await backend.reads.security() })),
      "brain.health": async (b) => ok(brain.health(b, { security: await backend.reads.security(), audit: await backend.reads.audit(), tracker: JSON.parse(readFileSync(join(ROOT, "docs/security/master-checklist/tracker.json"), "utf8")) })),
      "brain.system": async (b) => ok(brain.system(b, { security: await backend.reads.security(), audit: await backend.reads.audit() })),
      "kb.search": async (b) => ok(search(index, String((b as { q?: unknown } | null)?.q ?? ""))),
      "kb.open": async (b) => {
        const p = String((b as { path?: unknown } | null)?.path ?? "");
        const n = index.notes.get(p);
        if (!n) return no("not_found", "No such note");
        return ok({ path: n.path, title: n.title, body: n.body, tags: n.tags, readOnly: n.readOnly, backlinks: index.backlinks(n.path), resolved: Object.fromEntries(n.links.map((l) => [l, index.resolve(l)])) });
      },
      "kb.save": async () => ok(null, "Saved"),
      "kb.new_note": async () => ok({ path: "Untitled.md" }, "New note"),
      "social.draft": async () => ok({ id: drafts[0]!.id }, "Claude proposed a draft: read and edit it before anything else"),
      "social.edit": async (b) => { const x = b as { id?: string; text?: string }; drafts = drafts.map((d) => (d.id === x.id && typeof x.text === "string" ? { ...d, text: x.text, confirmed_sha256: null, state: "draft" } : d)); return ok(null, "Draft saved; any confirmation is cleared"); },
      "social.discard": async (b) => { drafts = drafts.filter((d) => d.id !== (b as { id?: string }).id); return ok(null, "Draft discarded"); },
      "settings.set": async () => ok(null, "Saved"),
      "settings.seal_secret": async () => gated("Seal a token"),
      "settings.list_models": async () => ok({ models: 3 }, "3 models for this key"),
      "update.check": async () => ok(null, "No newer signed image"),
      "update.stage": async () => ok(null, "Nothing to stage"),
      "update.rollback": async () => gated("Roll back"),
      "update.view": async () => { const r = sampleUpdates().view(); return r.ok ? ok(r.data) : no(r.code, r.reason); },
      "update.restart": async () => ok(null, "Sample: the staged image is verified, on AC power, no call; this sample does not restart"),
      "update.health": async () => { const r = await sampleUpdates().afterBoot(); return r.ok ? ok(r.data, r.message || undefined) : no(r.code, r.reason); },
      "laptop.read": async () => ok(sampleLaptop(now, incident ? [{ severity: "high" }, { severity: "medium" }] : undefined)),
      "update.news": async () => ok(null),
      "update.news_seen": async () => ok(null),
      ...welcomeS.migrate.calls,
      ...welcomeS.welcome.calls,
      "audit.verify": async () => { const v = verifyAudit(audit.lines(), [publicOf(keys)]); return v.ok ? ok(v, `${v.count} lines verify (Ed25519 + ML-DSA-65)`) : no("broken", v.reason); },
      "audit.export": async () => ok(null, "Exported to ~/Purser/Exports"),
      "vault.status": async () => ok({ vault: "ready", key_host: "ready", n2: "authenticated" }),
      "role.switch": async () => gated("Switch role"),
      "welcome.done": async () => ok(null, "Welcome closed"),
    },
    task: (raw, pin) => runTask({ executors, runs: hubRunRecorder(agentLedger), authorize: (t: Task, p) => gate(gateState, t, p, touchNever, now).result, audit, role: () => currentRole, onActivity: (node, s) => { activity.unshift({ node, state: s, at: new Date().toISOString() }); } }, raw, pin),
  };
  return backend;
}

