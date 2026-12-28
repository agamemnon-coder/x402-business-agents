// purser-desk's production backend: every read and every action of the registry, wired to the real pieces.
//
//   the vault        /run/purser-vault/api.sock (the broker; vaultApi.ts on both sides)
//   the gate         /run/purser-gate/gate.sock (purser-gated: the secure screen, PIN + key, tokens, the signed audit)
//   Purser Cloud     https://<host>/v1/health (public) and its MCP server's read tools, with this laptop's read-only key
//   Claude           claude.ts, the key from the user's sealed credential, the model from Settings
//   GitHub           releases.ts with the read token; dispatches only through purser-gated
//   the image        rpm-ostree status --json (read); bootc's check, stage and rollback as root units, which polkit lets
//                    the desktop user start (check and stage) or only purser-gated (rollback)
//   the guard        /var/lib/purser/guard/state.json (the Purser OS guard, unchanged)
//   knowledge        ~/Purser/Knowledge and, read-only, ~/Purser/Repository/docs
//
// Approving a payment: "Open in Purser Cloud to sign" opens the proposal in the confined Purser Cloud profile; the
// page asks for the passkey; the PQ authenticator extension's native host there is purser-vault-nm (vaultNm.ts), which
// passes the exact terms to the vault; the vault shows them on VT 9 and signs only after the touch.
import { MODEL_CALLS_PER_DAY, takeModelCall } from "./modelBudget.js";
import { execFileSync, spawn, spawnSync } from "node:child_process";

/** The desk runs in the user's systemd manager, outside any login session, so `loginctl lock-session` alone has no
 * session to lock: lock the user's graphical session by its id (logind lets a user lock their own sessions). */
function lockSession() {
  const s = spawnSync("loginctl", ["show-user", String(process.getuid?.() ?? ""), "-p", "Display", "--value"], { encoding: "utf8", timeout: 5000 }), id = (s.stdout ?? "").trim();
  return /^[\w-]{1,32}$/.test(id) ? spawnSync("loginctl", ["lock-session", id], { timeout: 5000 }) : { status: 1 };
}
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { NODES, EDGES, CATALOGUE, runTask, type Executors, type Task } from "./hub.js";
import { hubRunRecorder } from "./hubLedger.js";
import { acceptTurnstoneLink } from "./agentConnectors.js";
import type { AuditLog } from "./audit.js";
import { acceptModel, ask, CREDENTIAL, listModels, sealSecret, type ModelList } from "./claude.js";
import { defaults, egressRules, renderFetchConf, type Role, Settings } from "./config.js";
import type { DeskBackend, Reply } from "./desk.js";
import { askSocket, credential, proxiedHttp as rawHttp, readJson, writeAtomic } from "./io.js";
import { cloudReader } from "./cloudRead.js";
import { connectorHealth, RIGHTS } from "./connectorHealth.js";
import { buildIndex, loadVault, search, writeNote, writeUntrustedNote } from "./kb.js";
import { isPrivate, syncIgnore, untrustedSource } from "./kbGuard.js";
import { draftNotes, dryRun, gitMergeLog, readReleases, type ReleaseView } from "./releases.js";
import { DRAFT_SYSTEM, Draft, edit, newDraft } from "./socials.js";
import { fsDeps, migrateOps, welcomeOps } from "./welcomeOps.js";
import { TARGETS } from "../../research-sandbox/host/defense.js";
import { indicatorView, petView } from "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { yourKeyLive } from "./key/live.js";
import { IntegrityState, STATE_FILE as INTEGRITY_FILE } from "./integrity.js";
import { posture, type PostureInputs } from "./posture.js";
import { diskEncrypted, laptopSafe, type LaptopExtras } from "./laptopSafe.js";
import { readState as readBootHealth, remembered, rollbackNotice, STATE_FILE as BOOT_HEALTH_FILE } from "./bootHealth.js";
import { brainService } from "./brain/service.js";
import { runAgent } from "./brain/agent.js";
import { answerProvenance, provenanceDetail, provenanceSha256, recording, type AnswerProvenance } from "./answerProvenance.js";
import { agentFlow } from "./brain/flow.js";
import { mergeProgress, pilotStatus } from "./pilot.js";
import { sealedKeyAge } from "./keyAge.js";
import { MODELS, ModelId, byId, localChat } from "./llm.js";
import { advisorPrompt } from "./advisor.js";
import { mayEnd, processTable } from "./taskman.js";
import { cameraUsers, meetControl } from "./meet.js";
import { deploymentImage, liveUpdates, SNAPSHOT as BOOTC_SNAPSHOT, updateState } from "./updates.js";
import { driftOf } from "./drift.js";
import { guardForScan, guardNow } from "./guardAge.js";
import { parseEndpoints, parseTrace, vpnControl, wireguardName, withPq } from "./vpn.js";
import { lookup } from "node:dns/promises";
import { generate, passwordVault } from "./passwords/vault.js";
import { pulseSampler } from "./pulse.js";
import { cidr, encode, hash, jwt, pqSign, pqVerify, time, uuids } from "./forge.js";
import { netReader } from "./net.js";
import { agentOps } from "./agentOps.js";
import { payDemoCalls } from "./payDemo.js";
import { AGENT_CONTROL_FILE, loadControl } from "./agentControl.js";
import { createRunLedger } from "./agentRuns.js";
import { readJournal } from "./journal.js";
import { devicesReader } from "./devices.js";
import { enrolPlan, INFO_SOCKET, keyReader } from "./purserKey.js";
import { pqcReader } from "./pqcStatus.js";
import { readFirewall } from "./firewall.js";
import { scanner } from "./scan.js";
import { cloudWaiting as mapCloudWaiting } from "./approvalsView.js";
import { waitForPhone } from "./phoneWait.js";
import { exactTerms } from "./exactTerms.js";
import { attestationView } from "./attestationView.js";
import { readGithub } from "./stack/github.js";
import { readCloudflare } from "./stack/cloudflare.js";
import { parseMigrations } from "./stack/schema.js";
import { officeStore } from "./office/store.js";
import { fileVault } from "./files/vault.js";
import { explorer } from "./files/explorer.js";
import { LABS, TEST_PORT, TEST_UNIT } from "./labs.js";
import { allRadiosOff, parseRadios, RadioTarget } from "./radios.js";
import { LOCKDOWN_FILE, lockdownIndicator, lockdownTile, readLockdown } from "./lockdown.js";
import { parseRedteam, sentinelView } from "./sentinel.js";
import { connectLocal, execRun, exportWriter, HONEY_PLANT, openTerminal, purserTerminal, securityToolCalls, terminalArgs } from "./securityTools.js";
import { contabo, Creds as ContaboCreds, InstanceId, rdpFile, rdpName } from "./vps.js";
import { FirewallId, NOT_ONE, OneAddress } from "./vpsFirewall.js";
import { actionsFor } from "./actions.js";
import { noteTaskResult } from "./brain/agentNotes.js";
import { notesForModel } from "./brain/forModel.js";
import { liveAskCalls } from "./askLive.js";
import { commitBrainWrite, gitRunner } from "./brain/history.js";
import { STATUS_FILE as UPTIME_FILE, StatusFile } from "./uptime.js";
import { doctorView, lastDoctor, realProbe, runDoctor } from "./doctor.js";
import { observeOps, CONFIG_FILE as OBSERVE_CONFIG } from "./observe/ops.js";
import { DESK_REQUESTS } from "./observe/requestLog.js";
import { deskProcess, readServices, resourcesOf } from "./observe/system.js";
import { lockView, parseVariant } from "./lockView.js";
import { systemCalls } from "./systemSettings.js";
import { turnstoneCalls } from "./turnstone.js";
import { DROPIN_PATH, filteredDnsCalls } from "./filteredDns.js";
import { signinKeys, SigninRemoveBody } from "./signin.js";
import { cockpitSignal, cockpitView, readyToSign, rememberCockpit, type CockpitView, type Fetched } from "./cockpit.js";

const HOME = homedir();
const P = {
  settings: join(HOME, ".config/purser/settings.json"),
  drafts: join(HOME, ".local/state/purser/drafts.json"),
  budget: join(HOME, ".local/state/purser/model-budget.json"),
  connections: join(HOME, ".local/state/purser/connections.json"),
  noteKey: join(HOME, ".config/purser/note-signing.pem"),
  kb: join(HOME, "Purser/Knowledge"),
  office: join(HOME, "Purser/Office"),
  files: join(HOME, "Purser/Files"),
  filesKey: join(HOME, ".local/share/purser/files.key"),
  passwords: join(HOME, "Purser/Passwords"),
  passwordsKey: join(HOME, ".local/share/purser/passwords.key"),
  forgeKey: join(HOME, ".local/share/purser/forge-mldsa.seed"),
  scans: join(HOME, ".local/share/purser/scans"),
  advisor: join(HOME, ".local/share/purser/advisor.json"),
  vpnEndpoints: join(HOME, ".local/share/purser/vpn-endpoints.json"),
  repo: join(HOME, "Purser/Repository"),
  exports: join(HOME, "Purser/Exports"),
  state: join(process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 1000}`, "purser/state.json"),
  fetchConf: join(HOME, ".config/purser/egress-fetch.conf"),
  vault: "/run/purser-vault/api.sock",
  gate: "/run/purser-gate/gate.sock",
  role: "/var/lib/purser-gate/role.json",
  guard: "/var/lib/purser/guard/state.json",
  update: "/var/lib/purser/update-check.json",
  uptime: UPTIME_FILE,
  integrity: INTEGRITY_FILE,
  seal: "/var/lib/purser/seal/last.json",
  unlockKeys: "/etc/security/purser-u2f-keys",
};

/** One model call from the day's budget (./modelBudget.ts, X-591-018); at 80% the owner is warned once, in the journal. */
function modelCall(): ReturnType<typeof takeModelCall> {
  const g = takeModelCall(P.budget, new Date());
  if (g.ok && g.warn) console.warn(`purser: ${g.used} of ${MODEL_CALLS_PER_DAY} model calls used today (Ask and drafts); past the cap they wait until tomorrow`);
  return g;
}
const rid = () => `d-${randomBytes(6).toString("hex")}`;
/** Lockdown Mode's state file (the gate's; readable, never writable, by the desktop user). */
const lockText = () => { try { return readFileSync(LOCKDOWN_FILE, "utf8"); } catch { return null; } };
const ok = (data?: unknown, message?: string, open?: string): Reply => ({ ok: true, data, message, open });
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });
const run = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 60_000 }); return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; };

export function settings(): Settings { const s = Settings.safeParse(readJson(P.settings, null)); return s.success ? s.data : defaults(); }
function saveSettings(s: Settings): void { writeAtomic(P.settings, JSON.stringify(s, null, 2)); writeAtomic(P.fetchConf, renderFetchConf(s), 0o644); }
function role(): Role { const r = z.object({ role: z.enum(["operator", "approver", "auditor"]) }).safeParse(readJson(P.role, null)); return r.success ? r.data.role : "operator"; }

/** X-591-009: every answer shown carries its provenance record, and the record goes into the signed audit chain. */
function withProvenance<T extends { ok: boolean }>(answer: T, p: AnswerProvenance): T & { provenance: AnswerProvenance; provenance_sha256: string } {
  gatedAudit.append({ role: role(), action: "ai.answer", params: p, gate: "none", outcome: answer.ok ? "done" : "failed", detail: provenanceDetail(p) });
  return { ...answer, provenance: p, provenance_sha256: provenanceSha256(p) };
}

/** The audit lives in purser-gated (its key, its file); purser-desk only appends claims and reads. */
const gatedAudit: AuditLog = {
  append: (e) => { void askSocket(P.gate, { op: "audit", role: e.role, action: e.action, params: e.params ?? null, outcome: e.outcome, detail: e.detail.slice(0, 200) }); return { schema: "purser.ws-audit/v1", seq: 0, at: new Date().toISOString(), role: e.role, action: e.action, params_sha256: "0".repeat(64), gate: e.gate, outcome: e.outcome, detail: e.detail, prev_sha256: "0".repeat(64) }; },
  lines: () => [],
};

async function vaultStatus(): Promise<{ vault: string; key_host: string; n2: string; pending: number; fido2: string; measured: boolean; image: string } | null> {
  const r = (await askSocket(P.vault, { op: "status", id: rid() }, 10_000)) as { ok?: boolean; status?: never };
  return r && r.ok && r.status ? r.status : null;
}

/** Every connection's last good answer and last failure (./connectorHealth.ts); every request with a key goes through it. */
const health = connectorHealth({ read: () => { try { return readFileSync(P.connections, "utf8"); } catch { return null; } }, write: (t) => writeAtomic(P.connections, t), now: Date.now, settings, sealed: (n) => !!credential(n) });
const proxiedHttp = health.wrap(rawHttp);
/** Purser Cloud's reading tools with the laptop's read-only key (./cloudRead.ts). */
const cloud = cloudReader({ http: proxiedHttp, host: () => settings().cloud_host, token: () => credential("purser-cloud"), health, now: Date.now });
/** How many payments wait, from Purser Cloud's last answer; null as soon as that answer is old or a later one failed. */
let waitingRead: { n: number; at: number; host: string } | null = null;
/** `host`: the Purser Cloud that said it, never shown for another. `at`: when it was asked, not when it was written down, so a refusal in between still counts. */
const noteWaiting = (n: number, at: number, host: string): number => { if (!waitingRead || waitingRead.at <= at) waitingRead = { n, at, host }; return n; };
const waitingNow = (): number | null => (waitingRead && waitingRead.host === settings().cloud_host && health.usable("cloud", waitingRead.at) ? waitingRead.n : null);

/** X-591-119: the money agents' decisions from Purser Cloud's audit log; null when they cannot be read now (a stale list is not drawn as live). */
async function cloudDecisions(): Promise<unknown> {
  if (!settings().cloud_host || !credential("purser-cloud")) return null;
  const d = await cloud.decisions();
  return d.stale ? null : { items: d.items };
}

/** The Cockpit (./cockpit.ts): Purser Cloud's read tools through the read-only connector, the pilot's record and the
 *  guard's state; each answer parsed there, a missing one shown as not read with why. Reads only, approves nothing. */
export async function cockpitRead(): Promise<CockpitView> {
  const h = settings().cloud_host, t = credential("purser-cloud");
  const why = !h ? "no Purser Cloud host is set (Welcome, step 1)" : !t ? "no Purser Cloud key is sealed (Settings, Purser Cloud)" : null;
  const get = async (tool: string): Promise<Fetched> => (why || !h ? { raw: null, why } : cloud.call(tool).then((raw) => ({ raw, why: null }), (e: Error) => ({ raw: null, why: e.message.slice(0, 160) })));
  const askedAt = Date.now();
  const [overview, cash, attention, approvals, decisions] = await Promise.all(["company_overview", "cash_position", "what_needs_attention", "pending_approvals", "agent_decisions"].map(get));
  const st = pilotStatus({ record: readJson(join(P.repo, "docs/pilot/acceptance-record.json"), null), checklist: (() => { try { return readFileSync(join(P.repo, "docs/pilot/onboarding-checklist.md"), "utf8"); } catch { return null; } })(), now: new Date() });
  let progress: unknown = null;
  if (h && t) { const r = await rawHttp({ method: "GET", url: `https://${h}/v1/pilot/progress`, headers: { authorization: `Bearer ${t}`, accept: "application/json" } }).catch(() => ({ status: 0, body: "" })); if (r.status === 200) { try { progress = JSON.parse(r.body); } catch { progress = null; } } }
  const guard = readJson<unknown>(P.guard, null);
  const v = cockpitView({ sample: false, host: h ?? "", now: new Date(), overview: overview!, cash: cash!, attention: attention!, approvals: approvals!, decisions: decisions!, pilot: { raw: { ...st, progress: mergeProgress(st.onboarding, progress, why) }, why: null }, guard: { raw: guard, why: guard === null ? "the guard's state file is not there" : null } });
  rememberCockpit(v);
  if (h && v.answers.sign.ready !== null) noteWaiting(v.answers.sign.ready, askedAt, h);
  return v;
}
/** The indicator's "payment executed" and "bank details changed" need a fresh read now and then, not only when the
 *  Cockpit is open: at most every five minutes, in the background, and only once a Cloud host and key are set. */
let cockpitAt = 0;
function cockpitTick(): void {
  if (Date.now() - cockpitAt < 300_000 || !settings().cloud_host || !credential("purser-cloud")) return;
  cockpitAt = Date.now();
  void cockpitRead().catch(() => undefined);
}

interface Deployed { version: string; digest: string; signed: boolean; /** The image's own digest (the ostree commit is another number); null when it was not named. */ image: string | null }
function deployments(): { booted: Deployed | null; staged: Deployed | null; rollback: Deployed | null } {
  try {
    const st = JSON.parse(execFileSync("rpm-ostree", ["status", "--json"], { encoding: "utf8", timeout: 20_000 })) as { deployments: { booted?: boolean; staged?: boolean; version?: string; checksum: string; "container-image-reference"?: string; "container-image-reference-digest"?: unknown; timestamp?: number }[] }, snapshot = textOf(BOOTC_SNAPSHOT);
    const view = (d: (typeof st.deployments)[number] | undefined) => d ? { version: d.version ?? "?", digest: `${d.checksum.slice(0, 8)}…${d.checksum.slice(-4)}`, signed: (d["container-image-reference"] ?? "").startsWith("ostree-image-signed:"), image: deploymentImage(d, snapshot) } : null;
    const booted = st.deployments.find((d) => d.booted);
    return { booted: view(booted), staged: view(st.deployments.find((d) => d.staged)), rollback: view(st.deployments.find((d) => !d.booted && !d.staged)) };
  } catch { return { booted: null, staged: null, rollback: null }; }
}

/** The same, for the state file (written every 15 seconds): asked again only when ostree wrote its deployments or a
 *  staged one, or after ten minutes. An answer that did not come is asked again next time, never kept. */
let deployed: { key: string; at: number; view: ReturnType<typeof deployments> } | null = null;
function deploymentsNow(): ReturnType<typeof deployments> {
  const key = ["/ostree/deploy", "/run/ostree/staged-deployment"].map((p) => { try { return String(statSync(p).mtimeMs); } catch { return "-"; } }).join(" ");
  if (!deployed || deployed.key !== key || Date.now() - deployed.at > 600_000) { const view = deployments(); if (!view.booted) return view; deployed = { key, at: Date.now(), view }; }
  return deployed.view;
}

/** The state file the top-bar indicator and the companion read, from live answers only. */
export async function deskState(): Promise<Record<string, unknown>> {
  const v = await vaultStatus();
  cockpitTick();
  const ck = cockpitSignal();
  return {
    at: new Date().toISOString(),
    // An old pass is "unknown", never "ok" (guardAge.ts): the bar, the opening screen, the lock screen and the top bar read this.
    guard: guardNow(readJson(P.guard, null), Date.now()),
    vault: v ? { state: v.vault === "ready" ? "ready" : v.vault, pending: v.pending } : { state: "down" },
    n1: v ? v.n2 : "unknown",
    approvals: { waiting: waitingNow() },
    // A connection whose last answer failed: named, so nothing that came from it reads as new (X-591-069).
    connections: { stale: health.view().filter((c) => c.state === "stale").map((c) => ({ id: c.id, name: c.name, label: c.label, line: c.line })) },
    update: updateState(readJson(P.update, null), deploymentsNow(), remembered(textOf(BOOT_HEALTH_FILE))?.rolled_back ?? [], Date.now()),
    keys: { rotation_due: keyRows().some((k) => k.due) },
    lockdown: lockdownIndicator(readLockdown(lockText())),
    cockpit: ck ? { executed: ck.executed, bank_changes: ck.bank_changes, at: ck.at } : null,
    // The boot health check went back to the previous image (src/bootHealth.ts): the top bar says so once.
    rollback: rollbackNotice((() => { try { return readFileSync(BOOT_HEALTH_FILE, "utf8").slice(0, 256 * 1024); } catch { return null; } })()),
    ...monitorState(),
  };
}

/** The uptime monitor's and the integrity checks' part of the state file: which probes are down (the indicator raises
 *  a notification when one goes down and when it recovers), and whether files or the seal changed. */
function monitorState(): Record<string, unknown> {
  const up = StatusFile.safeParse(readJson(P.uptime, null));
  const ig = IntegrityState.safeParse(readJson(P.integrity, null));
  const seal = readJson<{ state?: string } | null>(P.seal, null);
  return {
    uptime: up.success && Date.now() - Date.parse(up.data.at) < 5 * 60_000 ? { down: up.data.probes.filter((p) => p.state === "down").map((p) => ({ id: p.id, label: p.label })) } : { down: null },
    integrity: { state: ig.success ? (ig.data.state === "changed" || seal?.state === "changed" ? "changed" : "ok") : seal?.state === "changed" ? "changed" : "unknown" },
  };
}

/** The keys the desk holds, each with its age from its sealed file and whether it is due for rotation (./keyAge.ts). */
function keyRows() {
  const dir = join(HOME, ".config/credstore.encrypted");
  return ([["Claude API key", CREDENTIAL, "owner's choice"], ["GitHub read token", "purser-github-read", "fine-grained, expiring"], ["Purser Cloud connector", "purser-cloud", "revocable in the Cloud"], ["Contabo API", "purser-contabo", "in Contabo's panel"], ["Cloudflare (read only)", "purser-cloudflare", "in Cloudflare's dashboard"]] as const).map(([name, id, rotation]) => {
    const a = sealedKeyAge(dir, id, !!credential(id));
    return { name, where: "systemd-creds (user), TPM", state: a.label, level: !a.sealed ? "off" : a.due ? "warn" : a.days === null ? "off" : "ok", rotation, due: a.due };
  });
}

const textOf = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return null; } };

/** What "Is this laptop safe?" reads besides the panel's answers (laptopSafe.ts): the disk under /sysroot, GNOME's
 *  lock, and whether the unlock keys' file could be read at all. */
function laptopExtras(): LaptopExtras {
  const dms: { name: string; uuid: string }[] = [];
  try { for (const d of readdirSync("/sys/block").filter((n) => /^dm-\d+$/.test(n)).slice(0, 32)) dms.push({ name: (textOf(`/sys/block/${d}/dm/name`) ?? "").trim(), uuid: (textOf(`/sys/block/${d}/dm/uuid`) ?? "").trim() }); } catch { /* not read: the row says so */ }
  const gs = (schema: string, key: string) => { const r = run("gsettings", ["get", schema, key]); return r.status === 0 ? parseVariant(r.stdout) : null; };
  const lock = gs("org.gnome.desktop.screensaver", "lock-enabled"), idle = gs("org.gnome.desktop.session", "idle-delay"), delay = gs("org.gnome.desktop.screensaver", "lock-delay");
  return {
    firewalld: run("systemctl", ["is-active", "firewalld.service"]).stdout,
    diskEncrypted: diskEncrypted(textOf("/proc/self/mountinfo"), dms),
    lock: { enabled: typeof lock === "boolean" ? lock : null, idleSeconds: typeof idle === "number" ? idle : null, delaySeconds: typeof delay === "number" ? delay : null },
    unlockKeys: myUnlockKeys(),
    guard: GuardRecord.safeParse(readJson(P.guard, null)).data ?? null,
  };
}
const GuardRecord = z.object({ at: z.string().max(40).catch(""), findings: z.array(z.object({ severity: z.unknown() })) });
/** The unlock keys of who is signed in, not everybody's: 0 without the file, null when it is there and was not read. */
function myUnlockKeys(): number | null {
  if (!existsSync(P.unlockKeys)) return 0;
  try { return signinKeys(textOf(P.unlockKeys), userInfo().username)?.count ?? null; } catch { return null; }
}

/** The security panel's raw answers (posture.ts decides what they mean). */
const postureNow = async (): Promise<ReturnType<typeof posture>> => posture(await postureInputs(), Date.now());
async function postureInputs(): Promise<PostureInputs> {
  const up = StatusFile.safeParse(readJson(P.uptime, null));
  const dep = deployments();
  const v = await vaultStatus();
  const ig = IntegrityState.safeParse(readJson(P.integrity, null));
  const text = textOf;
  const upd = readJson<{ at?: string; available?: string | null; digest?: string | null; newer?: boolean } | null>(P.update, null);
  return {
    uptime: up.success ? up.data : null,
    firewall: { state: run("firewall-cmd", ["--state"]).stdout, zone: run("firewall-cmd", ["--get-default-zone"]).stdout, perService: run("systemctl", ["is-active", "purser-ws-nft.service"]).stdout },
    boot: { bootctl: run("bootctl", ["status", "--no-pager"]).stdout, lockdown: text("/sys/kernel/security/lockdown"), cmdline: text("/proc/cmdline") ?? "" },
    updates: { booted: dep.booted, staged: dep.staged, timer: run("systemctl", ["is-active", "purser-update-stage.timer"]).stdout, lastCheck: upd?.at ?? "never", available: upd?.available ?? null, digest: upd?.digest ?? null, newer: upd?.newer, previous: dep.rollback, rolledBack: remembered(text(BOOT_HEALTH_FILE))?.rolled_back ?? [] },
    vault: v ? { vault: v.vault, n2: v.n2, measured: v.measured, fido2: v.fido2 } : null,
    usbguard: run("systemctl", ["is-active", "usbguard"]).stdout,
    auditd: run("systemctl", ["is-active", "auditd"]).stdout,
    selinux: run("getenforce", []).stdout,
    integrity: ig.success ? ig.data : null,
    seal: readJson<{ state: string; changed: string[] } | null>(P.seal, null),
    unlockKeys: myUnlockKeys() ?? 0,
    vpnPq: withPq(vpnControl().list(), (f) => readJson<unknown>(f, null), Date.now()).pq,
    drift: driftOf(readJson<unknown>(P.guard, null), Date.now()),
    bootHealth: { state: readBootHealth(text(BOOT_HEALTH_FILE)), bootId: text("/proc/sys/kernel/random/boot_id") },
  };
}

/** `warm`: the purser-desk programs build the brain's vector space once, in its worker, a few seconds after start
 *  (./brain/spaceHost.ts), so the command centre shows the count of subjects soon; the tests leave it off. */
export function liveBackend(o: { warm?: boolean } = {}): DeskBackend {
  let models: ModelList | null = null;
  const drafts = () => z.array(Draft).catch([]).parse(readJson(P.drafts, []));
  const saveDrafts = (d: Draft[]) => writeAtomic(P.drafts, JSON.stringify(d, null, 1));
  const index = () => buildIndex(loadVault(P.kb, existsSync(join(P.repo, "docs")) ? join(P.repo, "docs") : null));
  // Purser Brain (./brain/service.ts): the same vault and docs, writes signed with the note key.
  const brain = brainService({ vault: P.kb, docs: existsSync(join(P.repo, "docs")) ? join(P.repo, "docs") : null, now: () => new Date(), sign: { keyFile: P.noteKey }, git: gitRunner(P.kb) });
  if (o.warm) setTimeout(() => brain.warm(), 5_000).unref();
  const brainReply = (r: { ok: boolean; reason?: string }) => (r.ok ? ok(r) : no("refused", r.reason ?? "refused"));
  // Welcome and Move from Windows (./welcome.ts, ./winmove.ts, ./welcomeOps.ts): steps done only from real state.
  const wDeps = { ...fsDeps(), home: HOME, user: process.env.USER ?? userInfo().username, run: (cmd: string, args: string[]) => run(cmd, args), doctor: () => lastDoctor(HOME), settings: () => { const s = settings(); return { cloud_host: s.cloud_host, claude_model: s.claude.model }; }, sealed: (n: string) => !!credential(n), now: () => new Date() };
  const welcomeW = welcomeOps(wDeps), migrateW = migrateOps(wDeps);
  const ghRead = async (): Promise<ReleaseView> => { const t = credential("purser-github-read"); if (!t) throw new Error("no GitHub read token is sealed (Settings)"); return readReleases(proxiedHttp, settings().github.repo, t); };
  const claudeKey = () => { const k = credential(CREDENTIAL); if (!k) throw new Error("no Claude key is sealed (Settings, Claude)"); return k; };
  const model = () => { const m = settings().claude.model; if (!m) throw new Error("choose your model in Settings, Claude"); return m; };
  const gated = (action: unknown, content?: unknown) => askSocket(P.gate, { op: "authorize", action, ...(content ? { content } : {}) }) as Promise<{ ok: boolean; grant?: string; code?: string; reason?: string }>;
  // The agent army (agentOps.ts): the run ledger in the desktop user's state; the kill switch in the gate's directory
  // (read here, written only by the gate: a pause through "agents.control", which takes only a tighter state, and a
  // resume by the gate itself after it confirmed exactly that resume on the secure screen with the PIN and key).
  const agentRunsFile = join(HOME, ".local/state/purser/agent-runs.jsonl");
  const agentLedger = createRunLedger({ start: (() => { try { return readFileSync(agentRunsFile, "utf8").split("\n").filter(Boolean); } catch { return []; } })(), write: (line) => { mkdirSync(join(HOME, ".local/state/purser"), { recursive: true }); appendFileSync(agentRunsFile, `${line}\n`, { mode: 0o600 }); } });
  const agentsDesk = agentOps({
    ledger: agentLedger,
    control: { get: () => loadControl(AGENT_CONTROL_FILE), set: (st) => { void askSocket(P.gate, { op: "agents.control", state: st }).catch(() => undefined); } },
    authorize: async (action) => { const g = await gated(action).catch(() => ({ ok: false, reason: "the gate did not answer" }) as { ok: boolean; grant?: string; code?: string; reason?: string }); if (!g.ok) return { ok: false, code: g.code ?? "gate", reason: g.reason ?? "refused" }; const r = (await askSocket(P.gate, { op: "execute", action, grant: g.grant })) as { ok: boolean; reason?: string }; return r.ok ? { ok: true } : { ok: false, code: "refused", reason: r.reason ?? "the gate refused" }; },
    audit: gatedAudit, role,
  });
  const grants = new Map<string, string>();
  const viaGate = async (action: unknown, content?: unknown): Promise<{ summary: string; data?: unknown }> => {
    const key = JSON.stringify(action);
    const grant = grants.get(key); grants.delete(key);
    const r = (await askSocket(P.gate, { op: "execute", action, grant, ...(content ? { content } : {}) })) as { ok: boolean; summary?: string; data?: unknown; reason?: string };
    if (!r.ok) throw new Error(r.reason ?? "the gate refused");
    return { summary: r.summary ?? "done", data: r.data };
  };
  const contentFor = (t: Task) => { if (t.kind !== "social.publish") return undefined; const d = drafts().find((x) => x.id === t.draft); return d ? { text: d.text, visual: d.visual } : undefined; };

  const executors: Executors = {
    "guard.pass": async () => { const r = run("systemctl", ["start", "purser-guard.service"]); return { summary: r.status === 0 ? "Guard pass done" : "The guard pass did not start" }; },
    "ci.status": async () => { const v = await ghRead(); return { summary: `CI on main: ${v.ci.filter((c) => c.state === "success").length} green, ${v.ci.filter((c) => c.state === "failure").length} failing`, data: v.ci }; },
    "cloud.status": async () => { const h = settings().cloud_host; if (!h) throw new Error("no Purser Cloud host is set"); const at = Date.now(); return { summary: `${noteWaiting(readyToSign(mapCloudWaiting(await cloud.call("pending_approvals"), h)).length, at, h)} waiting in Purser Cloud` }; },
    "release.dry_run": async (t) => { const v = await ghRead(); const pkg = (p: string) => readJson<{ version?: string } | null>(join(P.repo, p, "package.json"), null)?.version ?? null; return { summary: `Dry run for ${t.tag}`, data: { tag: t.tag, ...dryRun(t.tag, v, { sdk: pkg("sdk"), mcp: pkg("packages/mcp") }) } }; },
    "kb.summary": async (t) => { const ix = index(); const notes = [...ix.notes.values()].filter((n) => !isPrivate(n.path, n.frontmatter) && (!t.note || n.path === t.note || ix.backlinks(t.note).includes(n.path))).slice(0, 12).map((n) => ({ id: n.path, text: n.body, untrusted: untrustedSource(n.frontmatter) })); const a = await ask(proxiedHttp, claudeKey(), { question: t.note ? `Summarise ${t.note} and the notes that link to it.` : "Summarise these notes: what is decided, what is open.", model: model(), notes }); if (!a.ok) throw new Error(a.text); const w = writeUntrustedNote(P.kb, `Summaries/${new Date().toISOString().slice(0, 10)}.md`, `---\ntitle: Summary ${new Date().toISOString().slice(0, 10)}\ntags: [summary]\n---\n${a.text}\n`, "model"); if (!w.ok) throw new Error(`the summary was not written: ${w.reason}`); return { summary: "Summary written to Summaries/ (marked as written by a model)", data: a }; },
    "defense.scan": (t) => viaGate(t),
    "release.publish_dry_run": (t) => viaGate(t),
    "release.dispatch": (t) => viaGate(t),
    "release.publish": (t) => viaGate(t),
    "social.publish": async (t) => { const r = await viaGate(t, contentFor(t)); saveDrafts(drafts().map((d) => (d.id === t.draft ? { ...d, state: (r.data as { via?: string } | undefined)?.via === "browser" ? "opened_in_browser" : "published" } : d))); return r; },
    "kb.sync": async () => { const remote = settings().kb.sync_remote; if (!remote) throw new Error("no sync remote is set"); /* X-591-014: private notes stay on this laptop: ignored, and out of the index before anything is added. */ const notes = loadVault(P.kb, null); writeFileSync(join(P.kb, ".gitignore"), syncIgnore(notes)); const priv = syncIgnore(notes).split("\n").filter((l) => l.startsWith("/") && l.endsWith(".md")).map((l) => l.slice(1)); if (priv.length) run("git", ["-C", P.kb, "rm", "-q", "--cached", "--ignore-unmatch", "--", ...priv]); run("git", ["-C", P.kb, "rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", "Private"]); for (const a of [["add", "-A"], ["commit", "-q", "-m", `Purser notes ${new Date().toISOString()}`, "--allow-empty"], ["push", "-q", remote, "HEAD"]]) { const r = run("git", ["-C", P.kb, ...a]); if (r.status !== 0 && a[0] !== "commit") throw new Error(`git ${a[0]} failed`); } return { summary: "Knowledge base pushed" }; },
  };

  const filesVault = fileVault({ dir: P.files, keyFile: P.filesKey, now: () => new Date() });
  // Files' explorer (./files/explorer.ts): the home and the user's own drives; lsblk only for the drives' labels and sizes.
  const files = explorer({ home: HOME, user: (() => { try { return userInfo().username; } catch { return String(process.getuid?.() ?? ""); } })(), lsblk: () => { const r = run("lsblk", ["-J", "-b", "-o", "NAME,LABEL,SIZE,RM"]); return r.status === 0 ? r.stdout : null; } });
  // The Observability console (./observe/ops.ts): the run ledger as traces, the desk's request log, the doctor's
  // history, Purser's units, the resources (its own sampler, so Pulse's rates are not shared). Reads; the one write is
  // an export the owner names, new, 0600; a collector only when ~/.config/purser/observe.json names one.
  const observeStarted = Date.now(), observePulse = pulseSampler(), doctorHistoryFile = join(HOME, ".local/state/purser/doctor-history.jsonl");
  const sysRead = (p: string) => { try { return readFileSync(join("/", p), "utf8").slice(0, 4096); } catch { return ""; } }, sysList = (p: string) => { try { return readdirSync(join("/", p)); } catch { return []; } };
  const observeDesk = observeOps({
    lines: () => { try { return readFileSync(join(HOME, ".local/state/purser/agent-runs.jsonl"), "utf8").split("\n").filter(Boolean); } catch { return []; } },
    requests: DESK_REQUESTS,
    services: () => readServices((cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 15_000, env: { ...process.env, LC_ALL: "C", SYSTEMD_PAGER: "", SYSTEMD_COLORS: "0" } }); return { status: r.status, stdout: (r.stdout ?? "").slice(0, 1 << 20) }; }),
    resources: () => resourcesOf(observePulse.read(), { read: sysRead, list: sysList }, deskProcess(observeStarted)),
    doctor: { latest: () => doctorView(lastDoctor(HOME)), run: async () => doctorView(await runDoctor(realProbe())), lines: () => { try { return readFileSync(doctorHistoryFile, "utf8").split("\n").filter(Boolean); } catch { return []; } }, append: (line) => { mkdirSync(join(HOME, ".local/state/purser"), { recursive: true }); appendFileSync(doctorHistoryFile, `${line}\n`, { mode: 0o600 }); } },
    home: HOME,
    writeNew: (path, text) => { mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 }); writeFileSync(path, text, { flag: "wx", mode: 0o600 }); },
    config: () => readJson<unknown>(join(HOME, OBSERVE_CONFIG), null),
    post: async (url, text) => (await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: text, signal: AbortSignal.timeout(10_000), redirect: "error" })).status,
  });
  const pulse = pulseSampler(), net = netReader(), devices = devicesReader(), tasks = processTable(), vpn = vpnControl(), meet = meetControl(join(HOME, ".local/share/purser/meet-profile"));
  // The Updates center (updates.ts): signed images only, no restart on low battery or in a call, rollback only through the gate.
  const updates = liveUpdates({
    home: HOME, run, meeting: () => meet.state().meeting !== null, camera: () => cameraUsers().map((u) => u.name),
    doctor: async () => runDoctor(realProbe()),
    rolledBack: () => remembered(textOf(BOOT_HEALTH_FILE))?.rolled_back ?? [],
    gate: async (action) => { const g = await gated(action).catch(() => ({ ok: false, reason: "the gate did not answer" }) as { ok: boolean; grant?: string; code?: string; reason?: string }); if (!g.ok) return { ok: false, code: g.code ?? "gate", reason: g.reason ?? "refused" }; const r = (await askSocket(P.gate, { op: "execute", action, grant: g.grant })) as { ok: boolean; reason?: string }; return r.ok ? { ok: true } : { ok: false, code: "failed", reason: r.reason ?? "the gate refused" }; },
  });
  const upd = (r: { ok: true; data: unknown; message: string } | { ok: false; code: string; reason: string }) => (r.ok ? ok(r.data, r.message || undefined) : no(r.code, r.reason));
  // The Purser Key page and the post-quantum page (./purserKey.ts, ./pqcStatus.ts): getInfo only through purser-key-info.socket (the desktop user cannot open a key); every PQ line from config read now.
  const keyPage = keyReader({ ask: () => askSocket(INFO_SOCKET, { op: "info" }, 7000) }), pqc = pqcReader({ scansDir: P.scans, vpnPq: () => withPq(vpn.list(), (f) => readJson<unknown>(f, null), Date.now()).pq, keys: async () => (await keyPage.read()).keys, verify: pqVerify });
  /** Forge's signing seed: 32 random bytes made on first use, 0600, in the sealed home. */
  const forgeSeed = (): Uint8Array => { if (!existsSync(P.forgeKey)) writeFileSync(P.forgeKey, randomBytes(32), { mode: 0o600, flag: "wx" }); const k = readFileSync(P.forgeKey); if (k.length !== 32) throw new Error("the Forge key is not 32 bytes"); return new Uint8Array(k); };
  // The local model (./llm.ts): which pinned weights are here (size checked here; the SHA-256 before every start).
  const llmState = async () => {
    const mem = (() => { try { const m = /MemAvailable:\s+(\d+) kB/.exec(readFileSync("/proc/meminfo", "utf8")); return m ? Math.round(Number(m[1]) / 1048576 * 10) / 10 : null; } catch { return null; } })();
    const models = MODELS.map((m) => { let present = false; try { present = statSync(`/var/lib/purser-llm/models/${m.id}.gguf`).size === m.size; } catch { /* not here */ } return { id: m.id, name: m.name, sizeGb: Math.round(m.size / 1e8) / 10, ramGb: m.ramGb, note: m.note, repo: m.repo, commit: m.commit, sha256: m.sha256, present, armed: run("systemctl", ["is-active", `purser-llm-proxy@${m.id}.socket`]).stdout.trim() === "active", running: run("systemctl", ["is-active", `purser-llm@${m.id}.service`]).stdout.trim() === "active", fetching: run("systemctl", ["is-active", `purser-llm-fetch@${m.id}.service`]).stdout.trim() === "activating" }; });
    const health = await fetch("http://127.0.0.1:8475/health", { signal: AbortSignal.timeout(1500) }).then((r) => r.status === 200).catch(() => false);
    return { models, memAvailableGb: mem, server: health, advisor: readJson(P.advisor, null) };
  };
  const stopModel = (id: string) => { run("systemctl", ["stop", `purser-llm-proxy@${id}.socket`]); run("systemctl", ["stop", `purser-llm-proxy@${id}.service`]); run("systemctl", ["stop", `purser-llm@${id}.service`]); };
  // The advisor: a fresh scan, read by the local model, which proposes the next steps (text only; nothing runs).
  const advise = async () => {
    const st = scans.start(); for (const c of st.checks) await scans.step({ id: st.id, check: c.id }); const rep = scans.finish({ id: st.id });
    const a = await localChat({ messages: [{ role: "user", content: advisorPrompt(rep) }], max_tokens: 900 });
    const out = { at: new Date().toISOString(), model: MODELS.find((m) => run("systemctl", ["is-active", `purser-llm-proxy@${m.id}.socket`]).stdout.trim() === "active")?.name ?? "local model", score: rep.score, scan: rep.id, findings: rep.findings.map((f) => ({ severity: f.severity, title: f.title, app: f.app })), advice: a.text.slice(0, 6000), perSecond: a.perSecond };
    // Signed with this machine's ML-DSA-65 key (Forge's), like the scan reports: a changed word no longer verifies.
    const sig = pqSign({ text: JSON.stringify(out) }, forgeSeed()), signed = { ...out, signature: { algorithm: "ML-DSA-65", publicKey: sig.publicKey, signature: sig.signature } };
    writeAtomic(P.advisor, JSON.stringify(signed, null, 1), 0o600); return signed;
  };
  // Proactive: every 6 hours, while a local model runs, the advisor reads a fresh scan; the Local AI app shows it.
  setInterval(() => { if (MODELS.some((m) => run("systemctl", ["is-active", `purser-llm-proxy@${m.id}.socket`]).stdout.trim() === "active")) advise().catch(() => undefined); }, 6 * 3_600_000).unref();
  // Purser Scan (./scan.ts): every input is a real reader above; nothing here is assumed.
  const scans = scanner({ dir: P.scans, sign: (text) => pqSign({ text }, forgeSeed()), inputs: {
    posture: () => postureNow(),
    net: async () => net.read(),
    devices: async () => devices.read(),
    firewall: async () => readFirewall(),
    passwords: async () => { const h = pwVault.health(); return h.entries ? h : null; },
    guard: async () => guardForScan(readJson(P.guard, null), Date.now()),
    session: async () => {
      const gs = (schema: string, key: string) => { const r = run("gsettings", ["get", schema, key]); return r.status === 0 ? r.stdout.trim() : null; };
      const lock = gs("org.gnome.desktop.screensaver", "lock-enabled"), idle = gs("org.gnome.desktop.session", "idle-delay");
      let autologin: boolean | null; try { autologin = /^\s*AutomaticLoginEnable\s*=\s*(true|1)\s*$/im.test(readFileSync("/etc/gdm/custom.conf", "utf8")); } catch (e) { autologin = (e as NodeJS.ErrnoException).code === "ENOENT" ? false : null; }
      const ssh = run("systemctl", ["is-active", "sshd.service"]);
      return { lockEnabled: lock === null ? null : lock === "true", idleSeconds: idle === null ? null : Number(/(\d+)\s*$/.exec(idle)?.[1] ?? NaN) || 0, autologin, sshd: ssh.stdout.trim() === "active" ? true : /^(inactive|failed|unknown)?$/.test(ssh.stdout.trim()) ? false : null };
    },
  } });
  const yourKey = yourKeyLive({ dir: P.passwords, keyFile: P.passwordsKey, repo: P.repo, user: process.env.USER ?? "", page: keyPage }); // "Your key" (./key/live.ts)
  const pwVault = passwordVault({ dir: P.passwords, keyFile: P.passwordsKey, key: yourKey.holder.key, now: () => new Date() });
  const vps = () => { if (!settings().contabo.enabled) throw new Error("the VPS integration is off (Settings)"); const raw = credential("purser-contabo"); if (!raw) throw new Error("no Contabo credentials are sealed (VPS, Connect)"); return contabo(proxiedHttp, ContaboCreds.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")))); };
  const office = officeStore({ dir: P.office, now: () => new Date() });
  const backend: DeskBackend = {
    role,
    reads: {
      state: () => deskState(),
      security: async () => {
        const st = await deskState(), dep = deployments() as { booted: { version: string; digest: string; signed: boolean } | null; staged: unknown; rollback: unknown };
        const pet = petView(st, Date.now(), { enabled: settings().companion.enabled });
        const sel = run("getenforce", []).stdout.trim() || "unknown";
        const g = readJson<{ at?: string; findings?: { at: string; kind: string; severity: string; summary: string }[] } | null>(P.guard, null);
        return {
          state: st, overall: indicatorView(st, Date.now()).level,
          image: { signed: !!dep.booted?.signed, booted: dep.booted?.version ?? "unknown", digest: dep.booted?.digest ?? "unknown" },
          defences: [
            lockdownTile(readLockdown(lockText())),
            { name: "SELinux", value: sel, detail: "targeted policy", level: sel === "Enforcing" ? "ok" : "bad" },
            { name: "Firewall", value: run("firewall-cmd", ["--state"]).stdout.trim() === "running" ? "firewalld running" : "NOT running", detail: "zone purser", level: run("firewall-cmd", ["--state"]).status === 0 ? "ok" : "bad" },
            { name: "USBGuard", value: run("systemctl", ["is-active", "usbguard"]).stdout.trim(), detail: "new devices blocked", level: run("systemctl", ["is-active", "usbguard"]).status === 0 ? "ok" : "bad" },
            // bootc's own timer is masked on purpose (it reboots); Purser's staging timer is the one that runs.
            { name: "Updates", value: run("systemctl", ["is-active", "purser-update-stage.timer"]).stdout.trim(), detail: "staged every 6 h, signed images only", level: run("systemctl", ["is-active", "purser-update-stage.timer"]).status === 0 ? "ok" : "warn" },
          ],
          guard: { last: g?.at ?? null, findings: g?.findings ?? [] },
          // The defense sandbox (research-sandbox/) is not in this image: say so instead of an empty "no findings".
          defense: run("systemctl", ["cat", "purser-defense@.service"]).status === 0
            ? { available: true, targets: TARGETS.map((t) => [t, t]), findings: (() => { try { return readFileSync("/var/lib/purser-sandbox/defense/findings.jsonl", "utf8").split("\n").filter(Boolean).slice(-50).flatMap((l) => { try { const f = JSON.parse(l) as { severity?: unknown; title?: unknown; target?: unknown }; return [{ severity: String(f.severity ?? "info").slice(0, 10), title: String(f.title ?? "").slice(0, 200), target: String(f.target ?? "").slice(0, 200) }]; } catch { return []; } }); } catch { return []; } })() }
            : { available: false, why: "The defense sandbox is not part of this image (research-sandbox/ runs it on its own machine).", targets: [], findings: [] },
          updates: { ...dep, auto: run("systemctl", ["is-active", "purser-update-stage.timer"]).status === 0, last_check: readJson<{ at?: string } | null>(P.update, null)?.at ?? "never" },
          keys: [
            ...keyRows(),
          ],
          activity: run("journalctl", ["-o", "short-iso", "-n", "40", "--no-pager", "-u", "purser-*", "-u", "usbguard", "-u", "firewalld"]).stdout.split("\n").filter(Boolean).slice(-20).reverse().map((l) => ({ at: l.slice(11, 16), unit: (/\s([a-z0-9@._-]+)\[/.exec(l)?.[1] ?? "").slice(0, 40), level: /refus|deny|fail|block/i.test(l) ? "warn" : "ok", message: l.replace(/^\S+\s+\S+\s+/, "").slice(0, 200) })),
          pet,
        };
      },
      status: async () => { const up = StatusFile.safeParse(readJson(P.uptime, null)); return { uptime: up.success ? up.data : null, posture: await postureNow(), doctor: doctorView(lastDoctor(HOME)) }; },
      approvals: async () => {
        const v = await vaultStatus(), h = settings().cloud_host, at = Date.now();
        // Cloud's answer, mapped field by field (./approvalsView.ts); a Cloud that does not answer is an error, not "nothing waiting".
        const waiting = h ? mapCloudWaiting(await cloud.call("pending_approvals"), h) : [];
        // The one count (cockpit.ts readyToSign): what can be signed; an entry Cloud sent that could not be read is not.
        if (h) noteWaiting(readyToSign(waiting).length, at, h);
        return { vault: v ?? { vault: "down", key_host: "unknown", n2: "unknown", pending: "unknown", fido2: "unknown", measured: false, image: "unknown" }, waiting, cloud: h ? "answered" : "no Purser Cloud host is set (Welcome, step 1)" };
      },
      cloud: async () => {
        const h = settings().cloud_host; if (!h) throw new Error("no Purser Cloud host is set (Welcome, step 1)");
        const up = await proxiedHttp({ method: "GET", url: `https://${h}/v1/health`, headers: {} }).catch(() => ({ status: 0, body: "" }));
        // The count is asked for here, so a revoked key says "not read", never "0".
        if (credential("purser-cloud")) await executors["cloud.status"]({ kind: "cloud.status" }).catch(() => null);
        return { host: h, health: { state: up.status === 200 ? "ok" : "bad", label: up.status === 200 ? "Healthy" : up.status ? `HTTP ${up.status}` : "No answer" }, sentinel: { design: null, operation: null, next: ["Sentinel's scores need a read-only device key on Purser Cloud's side (purser-os-next.md #6); until then they show in the console."] }, approvals_waiting: waitingNow(), session: null, signals: [] };
      },
      agents: async () => ({ nodes: NODES.map((n) => ({ ...n, state: "unknown", last: null, runs: null, log: [] })), edges: EDGES, tasks: (Object.keys(CATALOGUE) as (keyof typeof CATALOGUE)[]).map((k) => ({ kind: k, ...CATALOGUE[k] })), activity: [], targets: TARGETS.map((t) => [t, t]), tags: (await ghRead().catch(() => null))?.tags.map((t) => t.name) ?? [] }),
      releases: async () => { const v = await ghRead(); const since = v.releases[0]?.tag ?? "v1.0-submission"; let log: string; try { log = gitMergeLog(P.repo, since); } catch { log = ""; } return { view: v, notes: draftNotes(log, since, settings().github.repo), dry_run: null }; },
      brain: async () => brain.read(),
      kb: async () => { const ix = index(); return { home: ix.notes.has("Home.md") ? "Home.md" : ([...ix.notes.keys()][0] ?? "Home.md"), graph: ix.graph() }; },
      socials: async () => ({ drafts: drafts(), linkedin: { connected: settings().linkedin.enabled, scope: "w_member_social" }, author: "You" }),
      settings: async () => { const s = settings(); return { claude: { connected: !!credential(CREDENTIAL) && !!s.claude.model, key_sealed: !!credential(CREDENTIAL), model: s.claude.model, models: models?.ok ? models.models : [] }, integrations: [{ key: "github", name: "GitHub", detail: "Repository, CI, releases; dispatch only after PIN and key", host: "api.github.com", enabled: s.github.enabled, sealed: !!credential("purser-github-read") }, { key: "linkedin", name: "LinkedIn", detail: "Posting a confirmed draft (w_member_social)", host: "api.linkedin.com", enabled: s.linkedin.enabled, sealed: null }, { key: "contabo", name: "Contabo", detail: "Your servers (Purser VPS); power and snapshots after PIN and key", host: "api.contabo.com", enabled: s.contabo.enabled, sealed: !!credential("purser-contabo") }, { key: "cloudflare", name: "Cloudflare", detail: "Workers, deployments, D1 (Purser Stack), read only", host: "api.cloudflare.com", enabled: s.cloudflare.enabled, sealed: !!credential("purser-cloudflare") }], connections: health.view(), egress: egressRules(s), companion: s.companion, labs: LABS, lock: lockView((schema, key) => { const r = run("gsettings", ["get", schema, key]); return r.status === 0 ? r.stdout.trim() : null; }, (schema, key) => { const r = run("gsettings", ["writable", schema, key]); return r.status === 0 ? r.stdout.trim() === "true" : null; }) }; },
      welcome: welcomeW.read,
      migrate: migrateW.read,
      audit: async () => { const r = (await askSocket(P.gate, { op: "audit.read" })) as { ok?: boolean; lines?: string[] }; const lines = r.ok ? r.lines ?? [] : []; return { verified: r.ok === true, count: lines.length, key_id: "purser-gated", entries: lines.map((l) => (JSON.parse(l) as { entry: unknown }).entry).reverse() }; },
    },
    calls: {
      "approvals.send_to_vault": async (b) => { const id = z.object({ proposal_id: z.string().regex(/^[A-Za-z0-9_-]{2,64}$/) }).parse(b).proposal_id; const h = settings().cloud_host; if (!h) return no("no_cloud", "no Purser Cloud host is set"); const kind = z.object({ kind: z.enum(["invoice", "proposal"]).default("invoice") }).parse(b).kind; void id; return ok(null, "Opening Purser Cloud: the CFO signs the exact terms there, with Face ID", `https://${h}/#/${kind === "invoice" ? "invoices" : "overview"}`); },
      "approvals.refresh": async () => { await executors["cloud.status"]({ kind: "cloud.status" }).catch(() => null); const n = waitingNow(); return ok(null, n === null ? "Purser Cloud did not answer" : `${n} waiting`); },
      "cloud.open_console": async () => { const h = settings().cloud_host; return h ? ok(null, "Opening Purser Cloud", `https://${h}/console`) : no("no_cloud", "no Purser Cloud host is set"); },
      "cloud.sign_in": async () => { const h = settings().cloud_host; return h ? ok(null, "Sign in with your passkey", `https://${h}/sign-in`) : no("no_cloud", "no Purser Cloud host is set"); },
      "ask.question": async (b) => { const q = z.object({ question: z.string().min(3).max(2000) }).parse(b).question; const g = modelCall(); if (!g.ok) return no("budget", g.reason); const ix = index(); /* The brain's recall: current notes first, never a private or superseded note (./brain/forModel.ts). */ const notes = notesForModel([...ix.notes.values()], q, { now: new Date(), vault: P.kb, keyFile: P.noteKey, limit: 6 }); const rec = recording(proxiedHttp), m = model(); const a = await ask(rec.http, claudeKey(), { question: q, model: m, state: await deskState(), notes }); return ok(withProvenance(a, answerProvenance({ kind: "ask", requested: m, calls: rec.calls, text: a.text, sources: notes, at: new Date() }))); },
      "brain.view": async (b) => ok(brain.view(b)),
      "brain.living": async (b) => ok(brain.living(b)),
      "brain.recall": async (b) => ok(brain.recall(b)),
      "brain.remember": async (b) => brainReply(brain.remember(b)),
      "brain.link": async (b) => brainReply(brain.link(b)),
      "brain.duplicates": async () => ok(brain.duplicates()),
      "brain.merge": async (b) => brainReply(brain.merge(b)),
      "brain.confirm": async (b) => brainReply(brain.confirm(b)),
      "brain.version": async (b) => ok(brain.version(b)),
      "brain.answer": async (b) => ok(brain.answer(b)),
      /* The whole OS as one graph: the Security Center's and the audit log's own reads, names, levels and outcomes only (./brain/system.ts). */
      /* Weak spots and dead zones: the same reads, and the repository's committed security tracker (./brain/health.ts). */
      /* Purser's agent: Claude with read-only tools over this machine; it proposes, the owner acts (./brain/agent.ts). One question is one model call of the budget. */
      "brain.agent": async (b) => {
        const q = z.object({ question: z.string().min(3).max(2000), history: z.array(z.object({ q: z.string().max(2000), a: z.string().max(4000) })).max(4).default([]) }).parse(b);
        const g = modelCall(); if (!g.ok) return no("budget", g.reason);
        const sec = () => backend.reads.security().catch(() => null), aud = () => backend.reads.audit().catch(() => null);
        const security = await sec(), audit = await aud(), tracker = readJson(join(P.repo, "docs/security/master-checklist/tracker.json"), null);
        const ix = index();
        const rec = recording(proxiedHttp), m = model();
        const a = await runAgent(rec.http, claudeKey(), m, {
          reads: { state: () => backend.reads.state(), security: async () => security, status: () => backend.reads.status(), approvals: () => backend.reads.approvals(), cloud: () => backend.reads.cloud(), agents: () => backend.reads.agents(), releases: () => backend.reads.releases(), settings: () => backend.reads.settings(), audit: async () => audit },
          notes: (text) => notesForModel([...ix.notes.values()], text, { now: new Date(), vault: P.kb, keyFile: P.noteKey, limit: 8 }),
          health: () => brain.health({}, { security, audit, tracker }),
          graph: () => brain.system({}, { security, audit }),
          actions: () => actionsFor(role()).map((x) => ({ id: x.id, label: x.label, gate: x.gate, app: x.app, hint: x.hint })),
        }, q.question, q.history);
        return ok(withProvenance(a, answerProvenance({ kind: "agent", requested: m, calls: rec.calls, text: a.text, sources: a.steps.map((st) => ({ id: st.tool })), at: new Date() })));
      },
      /* Which agent does what: the hub's read, the audit log and Sentinel's findings, with the money path's gates (./brain/flow.ts). */
      /* Labs: the test environment, a second desk on a home of its own (bin/purser-desk-test.ts), started only now. */
      /* Radios (./radios.ts): off is one press as the user; on goes through the gate, with PIN and key. */
      "radios.status": async () => ok(parseRadios(run("rfkill", ["--json"]).stdout)),
      /* X-591-134: /dev/rfkill is the gate's alone, so off goes through it too (no PIN: off only takes away). */
      "radios.off": async (b) => { const t = z.object({ radio: RadioTarget }).parse(b).radio; const r = await askSocket(P.gate, { op: "radio.off", radio: t }).catch(() => ({ ok: false, reason: "the gate did not answer" })) as { ok: boolean; reason?: string }; return r.ok ? ok(parseRadios(run("rfkill", ["--json"]).stdout), t === "all" ? "Airplane mode on" : "Turned off") : no("failed", `not turned off: ${(r.reason ?? "the gate refused").slice(0, 120)}`); },
      "radios.on": async (b) => { const t = z.object({ radio: RadioTarget }).parse(b).radio; const g = await gated({ kind: "radio.on", radio: t }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "radio.on", radio: t }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? ok(parseRadios(run("rfkill", ["--json"]).stdout), t === "all" ? "Airplane mode off" : "Turned on") : no("refused", r.reason ?? "the gate refused"); },
      /* Purser VPS (./vps.ts): reads with the sealed Contabo credentials; power and snapshots after PIN and key on the secure screen. */
      "vps.list": async () => ok(await vps().servers()),
      "vps.power": async (b) => { const x = z.object({ instance: InstanceId, action: z.enum(["start", "stop", "restart", "shutdown"]) }).parse(b); const g = await gated({ kind: "vps.power", ...x }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "vps.power", ...x }, grant: g.grant }) as { ok: boolean; reason?: string }; if (!r.ok) return no("refused", r.reason ?? "the gate refused"); await vps().power(x.instance, x.action); return ok(null, `Contabo asked to ${x.action} the server`); },
      "vps.snapshots": async (b) => ok(await vps().snapshots(z.object({ instance: InstanceId }).parse(b).instance)),
      "vps.snapshot": async (b) => { const x = z.object({ instance: InstanceId, name: z.string() }).parse(b); const g = await gated({ kind: "vps.snapshot", ...x }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "vps.snapshot", ...x }, grant: g.grant }) as { ok: boolean; reason?: string }; if (!r.ok) return no("refused", r.reason ?? "the gate refused"); await vps().snapshot(x.instance, x.name); return ok(null, "Snapshot asked for"); },
      "vps.door": async (b) => ok(await vps().door(z.object({ instance: InstanceId }).parse(b).instance)),
      "vps.rdp_only": async (b) => { if (!OneAddress.safeParse((b as { address?: unknown } | null)?.address).success) return no("address", NOT_ONE); const x = z.strictObject({ instance: InstanceId, firewall: FirewallId, before: z.string(), address: OneAddress }).parse(b); const g = await gated({ kind: "vps.rdp_only", ...x }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "vps.rdp_only", ...x }, grant: g.grant }) as { ok: boolean; reason?: string }; if (!r.ok) return no("refused", r.reason ?? "the gate refused"); await vps().rdpOnly(x); return ok(null, `The remote desktop is open to ${x.address} only`); },
      "vps.rdp": async (b) => { const { instance: id, share } = z.object({ instance: InstanceId, share: z.unknown().optional() }).parse(b); const s = (await vps().servers()).find((x) => x.id === id); return s ? ok({ filename: rdpName(s, share), content: rdpFile(s, share) }) : no("not_found", "no such server"); },
      /* Passwords (./passwords/vault.ts): sealed with the post-quantum envelope; the list never carries a secret. */
      /* Pulse and Forge (./pulse.ts, ./forge.ts): this machine's numbers, and small local tools. */
      "pulse.read": async () => ok(pulse.read()),
      "forge.hash": async (b) => ok(hash(b)),
      "forge.encode": async (b) => ok(encode(b)),
      "forge.uuid": async (b) => ok(uuids(b)),
      "forge.jwt": async (b) => ok(jwt(b)),
      "forge.cidr": async (b) => ok(cidr(b)),
      "forge.time": async (b) => ok(time(b)),
      "forge.pqsign": async (b) => ok(pqSign(b, forgeSeed())),
      "meet.state": async () => ok(meet.state()),
      "meet.start": async (b) => ok(meet.start(z.object({ url: z.string().max(500) }).parse(b).url), "Camera and microphone on for this meeting; off again when its window closes"),
      "meet.lock": async () => { meet.lock(); return ok(null, "Camera and microphone off for every app"); },
      "taskman.read": async () => ok(tasks.read()),
      "taskman.end": async (b) => { const pid = z.object({ pid: z.number().int().min(2).max(4_194_304) }).parse(b).pid; const p = tasks.read().processes.find((x) => x.pid === pid); if (!p) return no("gone", "that process has already ended"); if (!mayEnd(p, process.getuid?.() ?? -1)) return no("refused", "only your own processes, never Purser's or the session's"); try { process.kill(pid, "SIGTERM"); } catch { return no("failed", "the process did not take the signal"); } return ok(null, `Asked ${p.name} (${pid}) to end`); },
      "vpn.list": async () => ok({ ...withPq(vpn.list(), (f) => readJson<unknown>(f, null), Date.now()), killswitch: run("systemctl", ["is-active", "purser-vpn-killswitch.service"]).stdout.trim() === "active", endpointsKnown: Object.keys(readJson<Record<string, unknown>>(P.vpnEndpoints, {})).length }),
      // The address the internet sees, asked once of Cloudflare's trace page through purser-egress --fetch (on a click).
      "vpn.ip": async () => { if (!settings().vpn.ip_check) return no("off", "checking is off: turn it on here (one request to www.cloudflare.com each time you check)"); const r = await proxiedHttp({ method: "GET", url: "https://www.cloudflare.com/cdn-cgi/trace", headers: {} }); if (r.status !== 200) return no("failed", `Cloudflare answered HTTP ${r.status}`); return ok(parseTrace(r.body)); },
      // The kill switch: the VPN servers of the WireGuard files added here, resolved now, allowed; all else through the VPN.
      "vpn.killswitch": async (b) => {
        const on = z.object({ on: z.boolean() }).parse(b).on;
        const hosts = Object.values(readJson<Record<string, { host: string; port: number }[]>>(P.vpnEndpoints, {})).flat();
        const endpoints = on ? (await Promise.all(hosts.map(async (e) => (await lookup(e.host, { all: true }).catch(() => [])).map((a) => ({ ip: a.address, port: e.port }))))).flat().slice(0, 16) : [];
        if (on && !endpoints.length) return no("no_endpoints", "no VPN server known: add your WireGuard file here first (its Endpoint lines say where the VPN is)");
        const g = await gated({ kind: "vpn.killswitch", on, endpoints }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused");
        const r = await askSocket(P.gate, { op: "execute", action: { kind: "vpn.killswitch", on, endpoints }, grant: g.grant }) as { ok: boolean; reason?: string };
        return r.ok ? ok(null, on ? "Kill switch on: traffic leaves only through the VPN" : "Kill switch off") : no("refused", r.reason ?? "the gate refused");
      },
      "vpn.up": async (b) => (vpn.up(z.object({ uuid: z.string() }).parse(b).uuid) ? ok(null, "VPN connecting") : no("failed", "NetworkManager did not bring it up")),
      "vpn.down": async (b) => (vpn.down(z.object({ uuid: z.string() }).parse(b).uuid) ? ok(null, "VPN off") : no("failed", "NetworkManager did not take it down")),
      "vpn.import": async (b) => {
        const x = z.strictObject({ file: z.string().max(40), conf: z.string().min(20).max(8000) }).parse(b), name = wireguardName(x.file);
        if (!name) return no("bad_name", "the file's name becomes the interface's: at most 15 letters, digits, - or _, then .conf");
        if (!/^\[Interface\]/m.test(x.conf) || !/^\[Peer\]/m.test(x.conf)) return no("bad_file", "not a WireGuard file ([Interface] and [Peer])");
        const g = await gated({ kind: "vpn.import", name }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused");
        const r = await askSocket(P.gate, { op: "execute", action: { kind: "vpn.import", name }, grant: g.grant }) as { ok: boolean; reason?: string }; if (!r.ok) return no("refused", r.reason ?? "the gate refused");
        const dir = mkdtempSync(join(process.env.XDG_RUNTIME_DIR ?? "/tmp", "purser-wg-")), f = join(dir, `${name}.conf`);
        try {
          writeFileSync(f, x.conf, { mode: 0o600 }); if (!vpn.importWireguard(f)) return no("failed", "NetworkManager refused the file");
          // Only where the VPN is (Endpoint lines), for the kill switch; never the keys.
          writeAtomic(P.vpnEndpoints, JSON.stringify({ ...readJson<Record<string, unknown>>(P.vpnEndpoints, {}), [name]: parseEndpoints(x.conf) }), 0o600);
          return ok(null, `WireGuard connection ${name} added`);
        } finally { rmSync(dir, { recursive: true, force: true }); }
      },
      "llm.status": async () => ok(await llmState()),
      "llm.fetch": async (b) => { const model = ModelId.parse(z.object({ model: z.string() }).parse(b).model); const g = await gated({ kind: "llm.fetch", model }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "llm.fetch", model }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? ok(null, `Fetching ${byId(model).name}: its SHA-256 is checked before it is kept`) : no("refused", r.reason ?? "the gate refused"); },
      // Arm: the model's socket listens on 127.0.0.1:8475; the model loads on the first question and stops 15 minutes
      // after the last (purser-llm-proxy@). One armed at a time.
      "llm.start": async (b) => { const model = ModelId.parse(z.object({ model: z.string() }).parse(b).model); for (const m of MODELS) if (m.id !== model) stopModel(m.id); const r = run("systemctl", ["start", `purser-llm-proxy@${model}.socket`]); return r.status === 0 ? ok(null, `${byId(model).name} armed: it loads when you ask, and frees its memory after 15 minutes idle`) : no("failed", "systemd did not arm it (are the weights fetched?)"); },
      "llm.stop": async () => { for (const m of MODELS) stopModel(m.id); return ok(null, "The local model is off: no socket, no memory"); },
      "llm.chat": async (b) => ok(await localChat(b)),
      "advisor.run": async () => ok(await advise()),
      // Ask Purser, second generation, and Local AI's model manager (./askLive.ts): private data goes only to Local AI.
      ...liveAskCalls({ role, notes: () => [...index().notes.values()], vault: P.kb, noteKey: P.noteKey, http: proxiedHttp, model, state: () => deskState(), budget: () => { const g = modelCall(); return g.ok ? { ok: true as const } : { ok: false as const, reason: g.reason }; } }),
      "stack.github": async () => { const s = settings(); if (!s.github.enabled) return no("off", "GitHub is off (Settings → Integrations)"); const t = credential("purser-github-read"); if (!t) return no("no_token", "no GitHub read token is sealed (Settings)"); return ok(await readGithub(proxiedHttp, s.github.repo, t)); },
      "stack.cloudflare": async () => { const s = settings(); if (!s.cloudflare.enabled) return no("off", "Cloudflare is off (Settings → Integrations)"); if (!s.cloudflare.account) return no("no_account", "no Cloudflare account id is set (Stack → Cloudflare)"); const t = credential("purser-cloudflare"); if (!t) return no("no_token", "no Cloudflare token is sealed (Stack → Cloudflare)"); return ok(await readCloudflare(proxiedHttp, s.cloudflare.account, t)); },
      "stack.schema": async () => { const dir = join(P.repo, "cloud/migrations"); if (!existsSync(dir)) return no("no_clone", `no clone of the repository at ${P.repo} (Stack → Terminal: clone it)`); const files = readdirSync(dir).filter((f) => /^[\w.-]+\.sql$/.test(f)).sort().slice(0, 500).map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") })); return ok({ ...parseMigrations(files), dir }); },
      "stack.commands": async () => { const ls = (d: string, re: RegExp) => { try { return readdirSync(d).filter((f) => re.test(f)).sort().map((f) => join(d, f)); } catch { return []; } }; return ok({ commands: [...ls("/usr/bin", /^purser-/), ...ls("/usr/libexec/purser", /^purser-/)].slice(0, 200), repo: existsSync(P.repo) ? P.repo : null, clone: `git clone https://github.com/${settings().github.repo}.git ${P.repo}` }); },
      "terminal.open": async (b) => { const x = z.object({ where: z.enum(["home", "repo"]).default("home"), claude: z.boolean().default(false), run: z.literal("fprintd-enroll").optional() }).parse(b ?? {}), where = x.where; if (x.run) { openTerminal(terminalArgs(HOME, ["fprintd-enroll"])); return ok(null, "A terminal opened: fprintd-enroll. Touch the reader when it asks; the finger unlocks the screen only"); } if (x.claude && !credential(CREDENTIAL)) return no("no_key", "no Claude key is sealed yet (Settings, Claude)"); const dir = where === "repo" && existsSync(P.repo) ? P.repo : HOME; openTerminal(terminalArgs(dir, x.claude ? ["/usr/bin/purser-claude"] : undefined)); return ok(null, `Terminal opened in ${dir}`); },
      "scan.start": async () => ok(scans.start()),
      "scan.step": async (b) => ok(await scans.step(b)),
      "scan.finish": async (b) => ok(scans.finish(b)),
      "scan.list": async () => ok(scans.list()),
      "scan.get": async (b) => ok(scans.get(b)),
      "forge.pqverify": async (b) => ok(pqVerify(b)),
      "net.read": async () => ok(net.read()),
      "journal.read": async (b) => ok(readJournal(b)),
      "devices.read": async () => ok(devices.read()),
      "key.read": async () => ok(await keyPage.read()),
      "key.enrol": async (b) => { const user = process.env.USER ?? "", plan = enrolPlan(b, user, (await keyReader().read()).gate.enrolled); if (!plan.ok) return no(plan.code, plan.message); purserTerminal(plan.argv); return ok(null, `A terminal opened: ${plan.argv.join(" ")}. Plug the key in and touch it when it blinks.`); },
      "pqc.read": async () => ok(await pqc.read()),
      "firewall.read": async () => ok(readFirewall()),
      /* The kill switch: only takes away (radios off as the user, the session locked), so no PIN; both logged. */
      // Sign-in (signin.ts): the gate removes the owner's fingerprints or one login key (never the last); it only removes.
      "signin.remove": async (b) => { const x = SigninRemoveBody.parse(b); const r = await askSocket(P.gate, { op: "signin.remove", what: x }, 60_000).catch(() => ({ ok: false, reason: "the gate did not answer" })) as { ok: boolean; code?: string; reason?: string }; return r.ok ? ok(null, x.kind === "u2f" ? "The login key is removed" : "Your fingerprints are removed") : no(r.code ?? "refused", (r.reason ?? "the gate refused").slice(0, 160)); },
      "lockdown.on": async () => { const r = await askSocket(P.gate, { op: "lockdown.on" }, 30_000).catch(() => ({ ok: false, reason: "the gate did not answer" })) as { ok: boolean; reason?: string; state?: unknown }; return r.ok ? ok(readLockdown(JSON.stringify(r.state ?? null)), "Lockdown Mode on") : no("failed", `Lockdown Mode not turned on: ${(r.reason ?? "the gate refused").slice(0, 120)}`); },
      "lockdown.off": async () => { const g = await gated({ kind: "lockdown.off" }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "lockdown.off" }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? ok(readLockdown(lockText()), "Lockdown Mode off") : no("refused", r.reason ?? "the gate refused"); },
      ...yourKey.calls(pwVault),
      ...agentsDesk.calls,
      ...payDemoCalls({ sample: false }),
      ...observeDesk.calls,
      /* The red team against this machine's own Ask, Brain agent, advisor and notes (offline), the self-audit, the
         honeyfiles and the tamper timeline (./securityTools.ts); nothing here reaches another host. */
      ...securityToolCalls({
        run: execRun, repo: existsSync(P.repo) ? P.repo : null, role, now: () => new Date(),
        actions: () => actionsFor(role()).map((x) => ({ id: x.id, label: x.label, gate: x.gate, app: x.app, hint: x.hint })),
        sign: (text) => pqSign({ text }, forgeSeed()), guard: () => readJson(P.guard, null), audit: () => backend.reads.audit(),
        seal: () => readJson(P.seal, null), integrity: () => readJson(P.integrity, null),
        honeyScript: () => { try { return readFileSync(HONEY_PLANT, "utf8").slice(0, 64 * 1024); } catch { return null; } },
        connect: connectLocal, terminal: purserTerminal, write: exportWriter(P.exports),
      }),
      "sentinel.read": async () => { const dir = join(P.repo, "docs/redteam"); const files = (() => { try { return readdirSync(dir).filter((f) => /^[a-z0-9][a-z0-9._-]{0,80}\.json$/.test(f)).slice(0, 200).map((name) => ({ name, text: readFileSync(join(dir, name), "utf8") })); } catch { return []; } })(); return ok(sentinelView({ guard: readJson(P.guard, null), lockdown: readLockdown(lockText()), redteam: parseRedteam(files), now: Date.now() })); },
      "panic.now": async () => { const a = await allRadiosOff(async () => (await askSocket(P.gate, { op: "radio.off", radio: "all" }, 5000)) as { ok: boolean }, (u) => run("systemctl", ["start", u])), l = lockSession(); return a && l.status === 0 ? ok(null, "Radios off, screen locked") : no("partial", `radios ${a ? "off" : "not changed"}, screen ${l.status === 0 ? "locked" : "not locked"}`); },
      "passwords.list": async () => ok(pwVault.list()),
      "passwords.reveal": async (b) => ok(pwVault.reveal(b)),
      "passwords.code": async (b) => ok(pwVault.code(b)),
      "passwords.save": async (b) => ok(pwVault.save(b), "Saved, sealed"),
      "passwords.remove": async (b) => ok(pwVault.remove(b), "Removed"),
      "passwords.generate": async (b) => ok(generate(b)),
      "passwords.health": async () => ok(pwVault.health()),
      "passwords.import": async (b) => { const r = pwVault.import(b); return ok(r, `${r.added} imported, ${r.refused} refused`); },
      "passwords.export": async () => { const n = pwVault.list().length; const g = await gated({ kind: "passwords.export", entries: n }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "passwords.export", entries: n }, grant: g.grant }) as { ok: boolean; reason?: string }; if (!r.ok) return no("refused", r.reason ?? "the gate refused"); return ok(pwVault.export(), "Exported"); },
      "files.list": async () => ok(filesVault.list()),
      "files.add": async (b) => ok(filesVault.add(b), "Sealed and added"),
      "files.read": async (b) => ok(filesVault.read(b)),
      "files.rename": async (b) => ok(filesVault.rename(b)),
      "files.remove": async (b) => ok(filesVault.remove(b), "Removed"),
      "explorer.roots": async () => ok(files.roots()),
      "explorer.list": async (b) => ok(files.list(b)),
      "explorer.search": async (b) => ok(files.search(b)),
      "explorer.stat": async (b) => ok(files.stat(b)),
      "explorer.preview": async (b) => ok(files.preview(b)),
      "explorer.mkdir": async (b) => { const r = files.mkdir(b); return ok(r, `Made ${r.name}`); },
      "explorer.rename": async (b) => { const r = files.rename(b); return ok(r, `Renamed to ${r.name}`); },
      "explorer.trash": async (b) => { const r = files.trash(b); return r.moved.length ? ok(r, `${r.moved.length} moved to the trash${r.refused.length ? `, ${r.refused.length} refused: ${r.refused[0]!.why}` : ""}`) : no("refused", r.refused[0]?.why ?? "nothing moved"); },
      "explorer.restore": async (b) => { const r = files.restore(b); return ok(r, `Restored to ${r.path}`); },
      "labs.open_test": async () => { const r = run("systemctl", ["--user", "start", TEST_UNIT]); return r.status === 0 ? ok(null, "The test environment: every beta, on a home of its own", `http://127.0.0.1:${TEST_PORT}/#brain`) : no("failed", `the test environment did not start: ${r.stderr.trim().slice(0, 120)}`); },
      "office.list": async () => ok(office.list()),
      "office.open": async (b) => { const f = office.open(b); return f ? ok(f) : no("not_found", "no such file"); },
      "office.new": async (b) => ok(office.create(b)),
      "office.save": async (b) => ok(office.save(b)),
      "office.compute": async (b) => ok(office.compute(b)),
      "office.export": async (b) => ok(office.export(b)),
      "office.import": async (b) => { const r = office.import(b); return ok(r.file, r.notes.length ? `Opened. ${r.notes.join("; ")}.` : "Opened"); },
      "brain.space": async (b) => ok(await brain.space(b)),
      /* The pilot: the repository's own committed acceptance record and onboarding checklist (./pilot.ts). */
      "cockpit.read": async () => ok(await cockpitRead()),
      "agents.decisions": async () => ok(await cloud.decisions()),
      "pilot.status": async () => {
        const st = pilotStatus({ record: readJson(join(P.repo, "docs/pilot/acceptance-record.json"), null), checklist: (() => { try { return readFileSync(join(P.repo, "docs/pilot/onboarding-checklist.md"), "utf8"); } catch { return null; } })(), now: new Date() });
        // The company's own progress, from Purser Cloud with the sealed connector key (read only).
        const h = settings().cloud_host, t = credential("purser-cloud");
        let raw: unknown = null, why: string | null = !h ? "no Purser Cloud host is set" : !t ? "no Purser Cloud key is sealed (Settings)" : null;
        if (h && t) { const r = await rawHttp({ method: "GET", url: `https://${h}/v1/pilot/progress`, headers: { authorization: `Bearer ${t}`, accept: "application/json" } }).catch(() => ({ status: 0, body: "" })); if (r.status === 200) { try { raw = JSON.parse(r.body); } catch { why = "Purser Cloud's answer was not JSON"; } } else why = r.status ? `Purser Cloud answered HTTP ${r.status}` : "Purser Cloud did not answer"; }
        return ok({ ...st, progress: mergeProgress(st.onboarding, raw, why) });
      },
      /* The command centre: the weak spots, the agents and their gates, the space and the notes as one posture (./brain/command.ts). */
      "brain.command": async () => {
        const security = await backend.reads.security().catch(() => null), audit = await backend.reads.audit().catch(() => null);
        return ok(brain.command({ security, audit, tracker: readJson(join(P.repo, "docs/security/master-checklist/tracker.json"), null), flow: agentFlow({ agents: await backend.reads.agents().catch(() => null), audit, security }), clusters: brain.clusters() }));
      },
      "brain.inspect": async (b) => ok(brain.inspect(b)),
      "brain.sources": async (b) => ok(brain.sources(b)),
      "brain.closest": async (b) => ok(await brain.closest({ path: "", ...((b ?? {}) as object) })),
      /* X-591-047: show a payment that waits for Face ID and wait for the phone; this machine never approves (./phoneWait.ts). */
      // This laptop's last attestation as Purser Cloud judged it (./attestationView.ts).
      "attestation.read": async () => { let why: string | null = null; const raw = await cloud.get("/v1/security/device-attestation").catch((e: Error) => { why = e.message.slice(0, 200); return null; }); return ok(attestationView(raw, why)); },
      // A waiting payment's exact terms, hashed on this laptop before they are shown (./exactTerms.ts). A read: nothing here approves.
      "approvals.terms": async (b) => { const id = z.object({ proposal_id: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).parse(b).proposal_id; const t = exactTerms(await cloud.get(`/v1/engine/proposals/${id}/terms`), id); return t.ok ? ok(t) : no("not_shown", t.why); },
      "approvals.wait": async (b) => {
        const id = z.object({ proposal_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,64}$/) }).parse(b).proposal_id;
        const h = settings().cloud_host; if (!h) return no("no_cloud", "no Purser Cloud host is set (Welcome, step 1)");
        const shownSha = z.object({ terms_sha256: z.string().regex(/^[0-9a-f]{64}$/).optional() }).parse(b).terms_sha256;
        const w = await waitForPhone({ proposalId: id, ...(shownSha ? { shownSha, sha: async () => { const t = exactTerms(await cloud.get(`/v1/engine/proposals/${encodeURIComponent(id)}/terms`), id); return t.ok ? t.terms_sha256 : "does not add up"; } } : {}), read: async () => mapCloudWaiting(await cloud.call("pending_approvals"), h) });
        return ok(w, w.says);
      },
      "brain.flow": async () => ok(agentFlow({ agents: await backend.reads.agents().catch(() => null), audit: await backend.reads.audit().catch(() => null), security: await backend.reads.security().catch(() => null), cloudDecisions: await cloudDecisions() })),
      "brain.health": async (b) => ok(brain.health(b, { security: await backend.reads.security().catch(() => null), audit: await backend.reads.audit().catch(() => null), tracker: readJson(join(P.repo, "docs/security/master-checklist/tracker.json"), null) })),
      "brain.system": async (b) => ok(brain.system(b, { security: await backend.reads.security().catch(() => null), audit: await backend.reads.audit().catch(() => null) })),
      "kb.search": async (b) => ok(search(index(), z.object({ q: z.string().max(200) }).parse(b).q)),
      "kb.open": async (b) => { const p = z.object({ path: z.string().max(220) }).parse(b).path; const ix = index(); const n = ix.notes.get(p); return n ? ok({ path: n.path, title: n.title, body: n.body, tags: n.tags, readOnly: n.readOnly, backlinks: ix.backlinks(n.path), resolved: Object.fromEntries(n.links.map((l) => [l, ix.resolve(l)])) }) : no("not_found", "no such note"); },
      "kb.save": async (b) => { const x = z.object({ path: z.string().max(220), text: z.string().max(1 << 20) }).parse(b); const r = writeNote(P.kb, x.path, x.text, { keyFile: P.noteKey }); return r.ok ? ok(null, "Saved") : no("refused", r.reason); },
      "kb.new_note": async (b) => { const t = z.object({ title: z.string().regex(/^[A-Za-z0-9 _-]{1,80}$/) }).parse(b).title; let p = `${t}.md`, i = 2; while (existsSync(join(P.kb, p))) p = `${t} ${i++}.md`; const r = writeNote(P.kb, p, `# ${t}\n\n`, { keyFile: P.noteKey }); return r.ok ? ok({ path: p }, "New note") : no("refused", r.reason); },
      "social.draft": async (b) => { const brief = z.object({ brief: z.string().min(3).max(1000) }).parse(b).brief; const g = modelCall(); if (!g.ok) return no("budget", g.reason); const facts = readJson<unknown>(join(P.repo, "docs/assets/test-summary.json"), {}); const r = await proxiedHttp({ method: "POST", url: "https://api.anthropic.com/v1/messages", headers: { "content-type": "application/json", "x-api-key": claudeKey(), "anthropic-version": "2023-06-01" }, body: JSON.stringify({ model: model(), max_tokens: 1500, system: DRAFT_SYSTEM, messages: [{ role: "user", content: `<facts>\n${JSON.stringify(facts).slice(0, 20_000)}\n</facts>\n<brief>\n${brief}\n</brief>` }] }) }); const text = r.status === 200 ? ((JSON.parse(r.body) as { content: { type: string; text?: string }[] }).content.filter((c) => c.type === "text").map((c) => c.text ?? "").join("\n").trim().slice(0, 3000)) : ""; if (!text) return no("failed", `Claude did not draft (HTTP ${r.status})`); const d = newDraft(text, null); saveDrafts([d, ...drafts()]); return ok({ id: d.id }, "Claude proposed a draft: read and edit it before anything else"); },
      "social.edit": async (b) => { const x = z.object({ id: z.string(), text: z.string().min(1).max(3000) }).parse(b); saveDrafts(drafts().map((d) => (d.id === x.id ? edit(d, x.text) : d))); return ok(null, "Draft saved; any confirmation is cleared"); },
      "social.discard": async (b) => { const id = z.object({ id: z.string() }).parse(b).id; saveDrafts(drafts().filter((d) => d.id !== id)); return ok(null, "Draft discarded"); },
      "settings.set": async (b) => { const s = settings(); const patch = (b ?? {}) as Record<string, Record<string, unknown> | undefined>; const next = Settings.safeParse({ ...s, claude: { ...s.claude, ...(patch.claude ?? {}) }, github: { ...s.github, ...(patch.github ?? {}) }, linkedin: { ...s.linkedin, ...(patch.linkedin ?? {}) }, companion: { ...s.companion, ...(patch.companion ?? {}) }, contabo: { ...s.contabo, ...(patch.contabo ?? {}) }, cloudflare: { ...s.cloudflare, ...(patch.cloudflare ?? {}) }, vpn: { ...s.vpn, ...(patch.vpn ?? {}) } }); if (!next.success) return no("bad_setting", "not a valid setting"); if (patch.claude?.model !== undefined) { const m = acceptModel(patch.claude.model, models ?? { ok: false, reason: "", freeText: true }); if (!m.ok) return no("bad_model", m.reason); next.data.claude.enabled = true; } saveSettings(next.data); return ok(null, "Saved"); },
      "settings.seal_secret": async (b) => { const x = z.object({ name: z.enum(["purser-claude", "purser-github-read", "purser-cloud", "purser-github-dispatch", "purser-linkedin", "purser-contabo", "purser-cloudflare", "purser-grok", "purser-turnstone"]), value: z.string() }).parse(b); if (x.name === "purser-turnstone") { const l = acceptTurnstoneLink(x.value); if (!l.ok) return no("bad_link", l.reason); } if (x.name === "purser-github-dispatch" || x.name === "purser-linkedin") { const g = await gated({ kind: "settings.seal_secret", name: x.name, value: x.value }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "settings.seal_secret", name: x.name, value: x.value }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? ok(null, "Sealed to the TPM in purser-gated") : no("failed", r.reason ?? "failed"); } const g = await gated({ kind: "settings.seal_secret", name: x.name, value: x.value }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = sealSecret(x.name, x.value, join(HOME, ".config/credstore.encrypted")); if (r.ok) { const c = RIGHTS.find((y) => y.credential === x.name); if (c) health.forget(c.id); } return r.ok ? ok(null, "Sealed to the TPM; restart purser-desk to use it") : no("failed", r.reason); },
      "settings.list_models": async () => { models = await listModels(proxiedHttp, claudeKey()); return models.ok ? ok({ models: models.models.length }, `${models.models.length} models for this key`) : no("free_text", `${models.reason}: type the model id instead`); },
      /* Purser Settings for the whole machine (./systemSettings.ts): read now, changed by a fixed argv, never loosened here. */
      ...systemCalls({ run, user: process.env.USER ?? "", exists: existsSync, readText: (f) => { try { return readFileSync(f, "utf8").slice(0, 256 * 1024); } catch { return null; } } }, (cmd, args) => { try { const c = spawn(cmd, args, { detached: true, stdio: "ignore" }); c.on("error", () => undefined); c.unref(); return true; } catch { return false; } }),
      /* Turnstone's sandbox (./turnstone.ts): its status, stop at once (no key), and resume after the guard's stop (the gate). */
      ...turnstoneCalls({ run, user: process.env.USER ?? "", readText: (f) => { try { return readFileSync(f, "utf8").slice(0, 64 * 1024); } catch { return null; } }, resume: async () => { const g = await gated({ kind: "turnstone.resume" }); if (!g.ok || !g.grant) return { ok: false, code: g.code ?? "gate", reason: g.reason ?? "refused" }; const r = await askSocket(P.gate, { op: "execute", action: { kind: "turnstone.resume" }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? { ok: true } : { ok: false, code: "refused", reason: r.reason ?? "the gate refused" }; } }),
      // Filtered DNS (filteredDns.ts): the drop-in is world-readable; on and off are asked of the gate (PIN and key), which
      // writes its own record and starts the root unit; the hostname was checked here and is checked again by both.
      ...filteredDnsCalls({ readDropIn: () => { try { return readFileSync(DROPIN_PATH, "utf8").slice(0, 4096); } catch { return null; } }, gate: async (a) => { const g = await gated(a); if (!g.ok || !g.grant) return { ok: false, code: g.code ?? "gate", reason: g.reason ?? "refused" }; const r = await askSocket(P.gate, { op: "execute", action: a, grant: g.grant }, 60_000) as { ok: boolean; reason?: string }; return r.ok ? { ok: true } : { ok: false, code: "refused", reason: r.reason ?? "the gate refused" }; } }),
      "update.check": async () => upd(updates.check()),
      "update.stage": async () => upd(updates.stage()),
      "update.rollback": async (b) => upd(await updates.rollback(z.object({ to: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional() }).nullable().parse(b ?? null)?.to)),
      "update.view": async () => upd(updates.view()),
      "update.restart": async () => upd(updates.restart()),
      "update.health": async () => upd(await updates.afterBoot()),
      "update.news": async () => upd(updates.whatsNew()),
      "update.news_seen": async () => upd(updates.whatsNewSeen()),
      "laptop.read": async () => ok(laptopSafe(await postureInputs(), laptopExtras(), Date.now())),
      ...migrateW.calls,
      ...welcomeW.calls,
      "audit.verify": async () => { const r = (await askSocket(P.gate, { op: "audit.read" })) as { ok?: boolean; lines?: string[] }; return r.ok ? ok({ count: r.lines?.length ?? 0 }, `${r.lines?.length ?? 0} lines read from purser-gated (it verifies each before it signs the next)`) : no("unavailable", "purser-gated did not answer"); },
      "audit.export": async () => { const r = (await askSocket(P.gate, { op: "audit.read" })) as { ok?: boolean; lines?: string[] }; if (!r.ok) return no("unavailable", "purser-gated did not answer"); const f = join(P.exports, `audit-${new Date().toISOString().slice(0, 10)}.jsonl`); writeAtomic(f, `${(r.lines ?? []).join("\n")}\n`, 0o644); return ok({ file: f }, `Exported to ${f}`); },
      "vault.status": async () => { const v = await vaultStatus(); return v ? ok(v) : no("down", "the vault did not answer"); },
      "role.switch": async (b) => { const r0 = z.object({ role: z.enum(["operator", "approver", "auditor"]) }).parse(b).role; const g = await gated({ kind: "role.switch", role: r0 }); if (!g.ok) return no(g.code ?? "gate", g.reason ?? "refused"); const r = await askSocket(P.gate, { op: "execute", action: { kind: "role.switch", role: r0 }, grant: g.grant }) as { ok: boolean; reason?: string }; return r.ok ? ok(null, `Role: ${r0}`) : no("failed", r.reason ?? "failed"); },
      "welcome.done": async () => { writeAtomic(join(HOME, ".config/purser/welcome-done"), new Date().toISOString(), 0o644); return ok(null, "Welcome closed"); },
    },
    task: (raw, pin) => runTask({
      executors, audit: gatedAudit, role, runs: hubRunRecorder(agentLedger),
      // What each agent learned, as its own (untrusted) note in the brain (./brain/agentNotes.ts).
      onDone: (t, c, summary) => { const r = noteTaskResult(P.kb, { kind: t.kind, node: c.node, label: c.label, summary }, new Date(), { keyFile: P.noteKey }); if (r.ok && r.action !== "deduplicated") commitBrainWrite(gitRunner(P.kb), r.path, "agent note"); },
      authorize: async (t: Task) => { const g = await gated(t, contentFor(t)); if (g.ok && g.grant) { grants.set(JSON.stringify(t), g.grant); return { ok: true }; } return { ok: false, code: "no_touch", reason: g.reason ?? "refused on the secure screen" }; },
    }, raw, pin),
  };
  return backend;
}
