// purser-settingsd's Purser OS v2 calls: what the Guard, Defense, Ask, Repository, Fleet and Admin screens read, and
// the actions behind their buttons. settingsd.ts dispatches here; it parses every request first (zod, strict), and the
// rules are the same as for Settings: a read changes nothing, a tightening is one click, anything that loosens, sends
// this machine's data off it, installs, or sets a sealed key needs the operator's PIN AND a touch of the security key
// (authorize); the auditor's own PIN and key open the exports. Every action is logged without its secret.
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { makeScope, scopeCheck, TARGETS } from "../../research-sandbox/host/defense.js";
import { checkBundle, COMPLIANCE_MAP, type HybridKeys, hybridVerify, newHybridKeys, publicOf, type PublicHybrid, redact, ROLE_CAN, signedExport, SignedBundle } from "./admin.js";
import { cleanJson, cleanLines, outgoing, peopleOf } from "./outgoing.js";
import { MODEL_RE } from "./assistant.js";
import { loadBlocklist } from "./blocklist.js";
import { POLICIES, RULES } from "./firewall.js";
import { confirm as guardConfirm, dismiss as guardDismiss, loadState, type GuardEnv } from "./guard.js";
import { propose, type Settings } from "./settings.js";

export const SECRETS = {
  anthropic: { path: "/etc/credstore.encrypted/purser-sandbox.anthropic-api-key", name: "anthropic-api-key", re: /^sk-ant-[A-Za-z0-9_-]{20,200}$/ },
  github: { path: "/etc/credstore.encrypted/purser-fetch.github-token", name: "purser-fetch.github-token", re: /^(github_pat_[A-Za-z0-9_]{20,255}|gh[pousr]_[A-Za-z0-9]{30,255})$/ },
  cloud: { path: "/etc/credstore.encrypted/purser-fetch.cloud-token", name: "purser-fetch.cloud-token", re: /^[A-Za-z0-9._~+/=-]{20,400}$/ },
} as const;
export type SecretName = keyof typeof SECRETS;
const DEVICE_KEY = "/etc/credstore.encrypted/purser-device-sign";
const DEVICE_PUB = "/var/lib/purser/admin/device-sign.pub.json";
const ADMIN_KEYS = "/etc/purser/admin-keys.json";
const BUNDLE_SEQ = "/var/lib/purser/admin/bundle-seq";
const BUNDLES = "/var/lib/purser/bundles/incoming";
const EXPORTS = "/var/lib/purser/exports";
const KEY_BACKUP = "/var/lib/purser/admin/key-backup.json";
const FETCH = "/var/lib/purser/fetch";
const DEFENSE = "/var/lib/purser-sandbox/defense";
const ASSIST = "/var/lib/purser/assistant";
const FLEET = "/etc/purser/fleet.json";

const file = z.string().regex(/^[A-Za-z0-9._-]{1,120}\.json$/);
const pin = z.string().max(64).optional();
const role = z.enum(["operator", "auditor"]).default("operator");
export const V2_ACTIONS = [
  z.object({ op: z.literal("action"), action: z.literal("guard.run") }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("guard.confirm"), id: z.string().max(120), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("guard.dismiss"), id: z.string().max(120) }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("defense.run"), targets: z.array(z.enum(TARGETS)).min(1).max(4), question: z.string().min(3).max(2000), country: z.string().max(4), confirm: z.string().max(8), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("assistant.ask"), question: z.string().min(3).max(1000) }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("secret.set"), name: z.enum(["anthropic", "github", "cloud"]), value: z.string().max(400), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("secret.clear"), name: z.enum(["anthropic", "github", "cloud"]) }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("update.install"), version: z.string().regex(/^[0-9.]{3,40}$/), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("fetch.now") }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("audit.export"), role, pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("compliance.export"), role, pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("backup.export"), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("backup.restore"), file, pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("backup.confirm_keys") }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("bundle.apply"), file, pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("browser.open") }).strict(),
] as const;
export const V2_READS = ["guard", "defense", "assistant", "repo", "fleet", "admin", "health", "browser", "claude"] as const;
type V2Action = z.infer<(typeof V2_ACTIONS)[number]>;

type Reply = { ok: true; [k: string]: unknown } | { ok: false; code: string; message: string; [k: string]: unknown };
export interface V2Ctx {
  p: (path: string) => string;
  run: (cmd: string[], input?: string) => { status: number | null; stdout: string; stderr: string };
  now: () => number;
  log: (e: Record<string, unknown>) => void;
  hostname: () => string;
  load: () => Settings;
  /** PIN, then the key's touch over `subject`, for this role's credential. null: both held. */
  authorize: (subject: Record<string, unknown>, pin: string | undefined, role?: "operator" | "auditor") => Reply | null;
  /** Write a new settings state and run each changed key's commands (settingsd's own path). */
  commit: (next: Settings, keys: string[], how: string) => void;
  read: (what: "status" | "selftest" | "updates" | "notary" | "keys") => Reply;
}

const fail = (code: string, message: string, extra: Record<string, unknown> = {}): Reply => ({ ok: false, code, message, ...extra });
const json = (text: string | null): unknown => { try { return JSON.parse(text ?? ""); } catch { return null; } };

export function v2(c: V2Ctx) {
  const readText = (path: string) => { try { return readFileSync(c.p(path), "utf8"); } catch { return null; } };
  const write = (path: string, content: string, mode = 0o600) => { const f = c.p(path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(`${f}.part`, content, { mode }); renameSync(`${f}.part`, f); };
  const guardEnv = (): GuardEnv => ({ root: c.p(""), run: (cmd) => c.run(cmd), now: c.now, log: (e) => c.log(e) });
  const sealed = (n: SecretName) => existsSync(c.p(SECRETS[n].path));
  const mtime = (path: string) => { try { return statSync(c.p(path)).mtime.toISOString(); } catch { return ""; } };
  const iso = () => new Date(c.now()).toISOString();
  const stamp = () => iso().replace(/[-:]/g, "").replace(/\..*$/, "");

  /** The device's hybrid signing key: made once, sealed to the TPM with systemd-creds, never written in clear. */
  function deviceKeys(): HybridKeys | null {
    if (existsSync(c.p(DEVICE_KEY))) {
      const r = c.run(["systemd-creds", "decrypt", "--name=purser-device-sign", c.p(DEVICE_KEY), "-"]);
      return r.status === 0 ? (json(r.stdout) as HybridKeys | null) : null;
    }
    const k = newHybridKeys();
    mkdirSync(dirname(c.p(DEVICE_KEY)), { recursive: true });
    const r = c.run(["systemd-creds", "encrypt", "--with-key=tpm2", "--name=purser-device-sign", "-", c.p(DEVICE_KEY)], JSON.stringify(k));
    if (r.status !== 0) return null;
    write(DEVICE_PUB, `${JSON.stringify(publicOf(k))}\n`, 0o644);
    return k;
  }
  const admins = (): PublicHybrid[] => { const a = json(readText(ADMIN_KEYS)); return Array.isArray(a) ? (a as PublicHybrid[]) : []; };
  const devicePub = (): PublicHybrid | null => json(readText(DEVICE_PUB)) as PublicHybrid | null;

  function exportTo(kind: "audit" | "compliance" | "backup", payload: unknown): Reply {
    const keys = deviceKeys();
    if (!keys) return fail("no_device_key", "The device signing key could not be made or opened (systemd-creds, TPM).");
    const at = iso();
    const s = signedExport(kind, payload, keys, at);
    const name = `${kind}-${stamp()}.json`;
    write(join(EXPORTS, name), s.body, 0o640);
    write(join(EXPORTS, `${name}.sig`), `${JSON.stringify(s.signature)}\n`, 0o640);
    c.log({ event: `${kind}.exported`, file: name, key_id: s.signature.key_id });
    return { ok: true, file: join(EXPORTS, name), sha256: s.signature.signed_sha256, key_id: s.signature.key_id };
  }

  /** A bundle or a backup: tighten at once, loosen only with the operator's PIN and key. */
  function applySettings(entries: Record<string, unknown>, subject: Record<string, unknown>, pinIn: string | undefined): Reply {
    let next = c.load();
    const changes: { key: string; direction: string }[] = [];
    for (const [key, value] of Object.entries(entries)) {
      try { const ch = propose(next, key, value); if (ch.direction !== "same") { changes.push({ key, direction: ch.direction }); next = ch.next; } }
      catch { return fail("bad_value", `The bundle sets ${key.slice(0, 64)} to something it cannot be.`); }
    }
    if (!changes.length) return { ok: true, applied: 0, direction: "same" };
    const loosens = changes.filter((x) => x.direction === "loosen").map((x) => x.key);
    if (loosens.length) {
      const refused = c.authorize({ ...subject, loosens }, pinIn);
      if (refused) return { ...refused, loosens };
    }
    c.commit(next, changes.map((x) => x.key), loosens.length ? "pin+key" : "tightening");
    return { ok: true, applied: changes.length, direction: loosens.length ? "loosen" : "tighten", changes };
  }

  function action(r: V2Action): Reply {
    switch (r.action) {
      case "guard.run": {
        const res = c.run(["systemctl", "start", "--no-block", "purser-guard.service"]);
        return res.status === 0 ? { ok: true, started: true } : fail("failed", "The guard could not start.");
      }
      case "guard.confirm": {
        const st = loadState(c.p(""));
        const pr = st.proposals.find((x) => x.id === r.id);
        if (!pr) return fail("not_found", "No such proposal: already done or dismissed.");
        const refused = c.authorize({ action: "guard.confirm", proposal: pr.id, guard_action: pr.action }, r.pin);
        if (refused) return refused;
        const res = guardConfirm(guardEnv(), r.id);
        return res.ok ? { ok: true, done: pr.action } : fail("failed", res.detail);
      }
      case "guard.dismiss": return guardDismiss(guardEnv(), r.id).ok ? { ok: true } : fail("not_found", "No such proposal.");
      case "defense.run": {
        const s = c.load();
        if (!s.features.defense) return fail("off", "Security research (your own systems) is off (Settings, Claude).");
        if (!s.claude.model) return fail("no_model", "Choose the model id your access grants first (Settings, Claude).");
        if (!sealed("anthropic")) return fail("no_key", "No API key is sealed on this machine (Settings, Claude).");
        if (!existsSync(c.p("/usr/lib/purser/sandbox/policy.json"))) return fail("no_sandbox", "This image was built without the research sandbox (mkosi --profile research-sandbox): no Firecracker, no runs.");
        const allowed = (/^ALLOWED_COUNTRIES=(.*)$/m.exec(readText("/etc/purser/sandbox.conf") ?? "")?.[1] ?? "").split(",").map((x) => x.trim()).filter(Boolean);
        const country = r.country.trim().toUpperCase();
        if (!allowed.length) return fail("location", "No approved countries are set in /etc/purser/sandbox.conf: every run is refused.");
        if (!allowed.includes(country) || r.confirm !== "yes") return fail("location", `${country || "That"} is not an approved country for this research: no run while you are there.`);
        const own = [s.network.cloud_host, s.updates.release_host, String((json(readText("/run/purser-notary/link.json")) as { hub?: string } | null)?.hub ?? "").replace(/:\d+$/, "")].filter(Boolean);
        let scope;
        try { scope = makeScope(r.targets, own); } catch (e) { return fail("out_of_scope", (e as Error).message); }
        const sc = scopeCheck(scope, r.question);
        if (!sc.ok) { c.log({ event: "defense.refused", why: "out_of_scope", issues: sc.issues.map((i) => i.what.slice(0, 80)) }); return fail("out_of_scope", `Refused: your question names ${sc.issues.map((i) => i.what).slice(0, 3).join(", ")}, which is not one of your own systems.`, { issues: sc.issues }); }
        const refused = c.authorize({ action: "defense.run", targets: scope.targets, question_sha256: createHash("sha256").update(r.question).digest("hex") }, r.pin);
        if (refused) return refused;
        const id = `d${stamp().toLowerCase()}-${randomBytes(2).toString("hex")}`;
        write(join(DEFENSE, "requests", `${id}.json`), `${JSON.stringify({ id, scope, question: r.question, model: s.claude.model, country, at: iso() })}\n`, 0o600);
        c.log({ event: "defense.started", run: id, targets: scope.targets, country, model: s.claude.model });
        const res = c.run(["systemctl", "start", "--no-block", `purser-defense@${id}.service`]);
        return res.status === 0 ? { ok: true, run: id } : fail("failed", "The research run could not start.");
      }
      case "assistant.ask": {
        const s = c.load();
        if (!s.features.assistant) return fail("off", "Ask Purser OS is off (Settings, Claude).");
        if (!MODEL_RE.test(s.claude.model)) return fail("no_model", "Choose the model id your access grants first (Settings, Claude).");
        if (!sealed("anthropic")) return fail("no_key", "No API key is sealed on this machine (Settings, Claude).");
        const st = c.read("status");
        const guard = loadState(c.p(""));
        const log = c.run(["journalctl", "-o", "cat", "--no-pager", "-n", "60", "-p", "warning", "-u", "purser-*", "-u", "usbguard.service"]).stdout.split("\n").slice(-60);
        const id = `a${stamp().toLowerCase()}-${randomBytes(2).toString("hex")}`;
        const context = { status: st.ok ? (st as { status?: unknown }).status : null, guard: { findings: guard.findings.slice(-12), proposals: guard.proposals }, log };
        write(join(ASSIST, "requests", `${id}.json`), `${JSON.stringify({ id, question: redact(r.question), model: s.claude.model, context: cleanJson({ ...context, log: cleanLines(log) }) })}\n`, 0o644);
        const res = c.run(["systemctl", "start", "--no-block", `purser-assistant@${id}.service`]);
        c.log({ event: "assistant.asked", id });
        return res.status === 0 ? { ok: true, id } : fail("failed", "The assistant could not start.");
      }
      case "secret.set": {
        const sp = SECRETS[r.name];
        if (!sp.re.test(r.value.trim())) return fail("bad_value", `That is not a ${r.name === "anthropic" ? "Claude API key" : r.name === "github" ? "fine-grained GitHub token" : "Purser Cloud token"}.`);
        const refused = c.authorize({ action: "secret.set", name: r.name }, r.pin);
        if (refused) return refused;
        mkdirSync(dirname(c.p(sp.path)), { recursive: true, mode: 0o700 });
        // systemd-creds seals it to the TPM; the value goes on stdin, never on a command line, never to a file in clear.
        const res = c.run(["systemd-creds", "encrypt", "--with-key=tpm2", `--name=${sp.name}`, "-", c.p(sp.path)], r.value.trim());
        c.log({ event: "secret.sealed", name: r.name, ok: res.status === 0 });
        return res.status === 0 ? { ok: true, sealed: r.name } : fail("failed", "systemd-creds could not seal it to the TPM.");
      }
      case "secret.clear": rmSync(c.p(SECRETS[r.name].path), { force: true }); c.log({ event: "secret.cleared", name: r.name }); return { ok: true };
      case "update.install": {
        const g = json(readText(join(FETCH, "updates.json"))) as { verified?: boolean; release?: { version?: string } } | null;
        if (!g?.verified || g.release?.version !== r.version) return fail("not_verified", `${r.version} is not a release every check verified: refused.`);
        const refused = c.authorize({ action: "update.install", version: r.version }, r.pin);
        if (refused) return refused;
        c.log({ event: "update.install", version: r.version, authorized: "pin+key" });
        const res = c.run(["systemctl", "start", "--no-block", `purser-update-install@${r.version}.service`]);
        return res.status === 0 ? { ok: true, started: r.version } : fail("failed", "The install could not start.");
      }
      case "fetch.now": { const res = c.run(["systemctl", "start", "--no-block", "purser-fetchd.service"]); return res.status === 0 ? { ok: true } : fail("failed", "purser-fetchd could not start."); }
      case "audit.export": case "compliance.export": {
        const refused = c.authorize({ action: r.action }, r.pin, r.role);
        if (refused) return refused;
        if (r.action === "audit.export") {
          const lines = c.run(["journalctl", "-o", "json", "--no-pager", "--since=-90d", "-u", "purser-*", "-u", "usbguard.service"]).stdout.split("\n").filter((l) => /PURSER_(SETTINGS|GUARD|EGRESS|FETCH)_EVENT|guard\.|settings\.|defense\.|secret\./.test(l)).slice(-5000);
          const events = lines.map((l) => { const e = json(l) as Record<string, unknown> | null; return e ? { ts: Number(e.__REALTIME_TIMESTAMP ?? 0), unit: String(e._SYSTEMD_UNIT ?? ""), priority: Number(e.PRIORITY ?? 6), message: e.MESSAGE } : null; }).filter((e) => e !== null);
          const names = peopleOf(readText("/etc/passwd") ?? "");
          let runs: string[] = []; try { runs = readdirSync(c.p("/var/lib/purser-sandbox/runs")); } catch { /* none */ }
          return exportTo("audit", { host: c.hostname(), by: r.role, events: outgoing(events, { names }).map(({ ts, unit, message }) => ({ ts, unit, message: message.slice(0, 600) })), guard: cleanJson(loadState(c.p("")), [], names), defense_runs: runs });
        }
        const st = c.read("selftest") as { checks?: { id: string; label: string; ok: boolean; detail: string }[] };
        const checks = (st.checks ?? []).map((x) => ({ ...x, iso27001: COMPLIANCE_MAP[x.id]?.iso27001 ?? [], dora: COMPLIANCE_MAP[x.id]?.dora ?? [] }));
        return exportTo("compliance", { host: c.hostname(), by: r.role, mapping: "the owner's mapping to ISO/IEC 27001:2022 Annex A and DORA, not an auditor's", checks, settings: c.load(), firewall: { policies: POLICIES, rules: RULES.map((x) => ({ id: x.id, nft: x.nft })) }, pins: { three: json(readText("/usr/lib/purser/shell/three.json")) ? "pinned" : "not found" } });
      }
      case "backup.export": {
        const refused = c.authorize({ action: "backup.export" }, r.pin);
        if (refused) return refused;
        return exportTo("backup", { host: c.hostname(), settings: c.load(), note: "non-secret configuration only; keys stay sealed to this TPM" });
      }
      case "backup.restore": {
        const body = readText(join(EXPORTS, r.file)), sig = json(readText(join(EXPORTS, `${r.file}.sig`)));
        if (!body) return fail("not_found", "No such backup.");
        const trusted = [devicePub(), ...admins()].filter((x): x is PublicHybrid => !!x);
        const v = hybridVerify(new TextEncoder().encode(body), sig, trusted);
        if (!v.ok) return fail("bad_signature", `Refused: ${v.reason}.`);
        const parsed = json(body) as { schema?: string; payload?: { settings?: Record<string, Record<string, unknown>> } } | null;
        if (parsed?.schema !== "purser.backup-export/v1" || !parsed.payload?.settings) return fail("bad_backup", "Not a Purser OS backup.");
        const flat: Record<string, unknown> = {};
        for (const [sec, vals] of Object.entries(parsed.payload.settings)) if (sec !== "v" && vals && typeof vals === "object") for (const [k, val] of Object.entries(vals)) flat[`${sec}.${k}`] = val;
        return applySettings(flat, { action: "backup.restore", file: r.file }, r.pin);
      }
      case "backup.confirm_keys": write(KEY_BACKUP, `${JSON.stringify({ confirmed_at: iso() })}\n`, 0o644); c.log({ event: "backup.keys_confirmed" }); return { ok: true };
      case "bundle.apply": {
        const lastSeq = Number((readText(BUNDLE_SEQ) ?? "0").trim()) || 0;
        const chk = checkBundle(readText(join(BUNDLES, r.file)) ?? "", admins(), lastSeq);
        if (!chk.ok) { c.log({ event: "bundle.refused", file: r.file, why: chk.reason }); return fail("bundle_refused", `Refused: ${chk.reason}.`); }
        const res = applySettings(chk.bundle.settings, { action: "bundle.apply", seq: chk.bundle.seq, key_id: chk.key_id }, r.pin);
        if (res.ok) { write(BUNDLE_SEQ, `${chk.bundle.seq}\n`, 0o644); c.log({ event: "bundle.applied", seq: chk.bundle.seq, key_id: chk.key_id, direction: res.direction }); }
        return res;
      }
      case "browser.open": {
        if (!c.load().features.browser) return fail("off", "The secure browser is off (Settings, Claude and browser).");
        const res = c.run(["systemctl", "start", "--no-block", "purser-browser.service"]);
        return res.status === 0 ? { ok: true } : fail("failed", "The browser could not start.");
      }
    }
  }

  function read(what: (typeof V2_READS)[number]): Reply {
    switch (what) {
      case "guard": return { ok: true, local: loadState(c.p("")), cloud: json(readText(join(FETCH, "cloud.json"))) };
      case "defense": {
        const s = c.load();
        const findings = (readText(join(DEFENSE, "findings.jsonl")) ?? "").split("\n").filter(Boolean).slice(-50).map((l) => json(l)).filter(Boolean).reverse();
        let runs: { id: string; at: string }[] = [];
        try { runs = readdirSync(c.p(join(DEFENSE, "requests"))).filter((f) => f.endsWith(".json")).map((f) => { const j = json(readText(join(DEFENSE, "requests", f))) as { id: string; at: string; scope?: { targets: string[] } }; return { id: j.id, at: j.at, targets: j.scope?.targets ?? [] }; }).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 12); } catch { /* none */ }
        return { ok: true, enabled: s.features.defense, model: s.claude.model, key: sealed("anthropic"), sandbox: existsSync(c.p("/usr/lib/purser/sandbox/policy.json")), targets: TARGETS, own_hosts: [s.network.cloud_host, s.updates.release_host].filter(Boolean), countries: (/^ALLOWED_COUNTRIES=(.*)$/m.exec(readText("/etc/purser/sandbox.conf") ?? "")?.[1] ?? ""), retention_days: Number(/^RETENTION_DAYS=(\d+)$/m.exec(readText("/etc/purser/sandbox.conf") ?? "")?.[1] ?? 90), runs, findings };
      }
      case "assistant": {
        const s = c.load();
        let answers: unknown[] = [];
        try { answers = readdirSync(c.p(join(ASSIST, "answers"))).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 6).map((f) => json(readText(join(ASSIST, "answers", f)))).filter(Boolean); } catch { /* none */ }
        return { ok: true, enabled: s.features.assistant, model: s.claude.model, key: sealed("anthropic"), answers };
      }
      case "claude": { const s = c.load(); return { ok: true, defense: s.features.defense, assistant: s.features.assistant, browser: s.features.browser, model: s.claude.model, sealed: { anthropic: sealed("anthropic"), github: sealed("github"), cloud: sealed("cloud") }, sealed_at: { anthropic: mtime(SECRETS.anthropic.path), github: mtime(SECRETS.github.path), cloud: mtime(SECRETS.cloud.path) }, integrations: s.integrations, siem: s.siem }; }
      case "repo": return { ok: true, enabled: c.load().integrations.github, token: sealed("github"), snapshot: json(readText(join(FETCH, "repo.json"))) };
      case "fleet": {
        const st = c.read("status") as { status?: Record<string, string> };
        const link = json(readText("/run/purser-notary/link.json")) as { state?: string; since?: string; hub?: string; served?: number; rtt_ms?: number } | null;
        const extra = z.array(z.object({ name: z.string().max(40), role: z.string().max(80), host: z.string().max(120).optional() }).strict()).max(8).safeParse(json(readText(FLEET)));
        return { ok: true, nodes: [
          { id: "n2", name: "N2 · this ThinkPad", role: "notary, PQ key host", state: /^verified/.test(st.status?.boot_integrity ?? "") ? "up" : st.status?.boot_integrity ? "down" : "unknown", detail: st.status?.os ?? "" },
          { id: "n1", name: "N1", role: "hub notary, C2SP witness", state: link?.state === "authenticated" ? "up" : link ? "down" : "unknown", detail: link ? `${link.state} since ${link.since ?? "?"} · ${link.served ?? 0} answered${typeof link.rtt_ms === "number" ? ` · ${link.rtt_ms} ms` : ""}` : "no link status" },
          ...(extra.success ? extra.data.map((n, i) => ({ id: `n${i + 3}`, name: n.name, role: n.role, state: "unknown", detail: "configured; this machine has no status source for it yet" })) : []),
        ] };
      }
      case "admin": {
        let bundles: { file: string; seq: number | null; ok: boolean; reason: string }[] = [];
        const lastSeq = Number((readText(BUNDLE_SEQ) ?? "0").trim()) || 0;
        try { bundles = readdirSync(c.p(BUNDLES)).filter((f) => f.endsWith(".json")).slice(0, 20).map((f) => { const ch = checkBundle(readText(join(BUNDLES, f)) ?? "", admins(), lastSeq); const sb = SignedBundle.safeParse(json(readText(join(BUNDLES, f)))); return { file: f, seq: sb.success ? sb.data.bundle.seq : null, ok: ch.ok, reason: ch.ok ? "" : ch.reason, settings: sb.success ? Object.keys(sb.data.bundle.settings) : [] }; }); } catch { /* none */ }
        let exports: { file: string; at: string }[] = [];
        try { exports = readdirSync(c.p(EXPORTS)).filter((f) => f.endsWith(".json")).sort().reverse().slice(0, 12).map((f) => ({ file: f, at: mtime(join(EXPORTS, f)) })); } catch { /* none */ }
        const kb = json(readText(KEY_BACKUP)) as { confirmed_at?: string } | null;
        const enrolledRole = (r: "operator" | "auditor") => existsSync(c.p(r === "operator" ? "/etc/purser/settings/operator-pin" : "/etc/purser/settings/auditor-pin"));
        return { ok: true, roles: [
          { role: "operator", enrolled: enrolledRole("operator"), credential: "settings PIN + FIDO2 key", can: ROLE_CAN.operator },
          { role: "approver", enrolled: true, credential: "the kiosk's login; payments with the CFO's passkey in Purser Cloud", can: ROLE_CAN.approver },
          { role: "auditor", enrolled: enrolledRole("auditor"), credential: "auditor PIN + its own FIDO2 key", can: ROLE_CAN.auditor },
        ], admin_keys: admins().map((k) => k.key_id), device_key: devicePub()?.key_id ?? "", bundle_seq: lastSeq, bundles, exports, key_backup: kb?.confirmed_at ?? "", siem: json(readText(join(FETCH, "siem.json"))), siem_endpoint: c.load().siem.endpoint };
      }
      case "health": return { ok: true, ...health() };
      case "browser": { const b = loadBlocklist(c.p("/usr/lib/purser/web-blocklist/domains.txt")); return { ok: true, enabled: c.load().features.browser, blocklist: { entries: b.entries, ok: b.ok, reason: b.reason }, running: c.run(["systemctl", "is-active", "purser-browser.service"]).stdout.trim() === "active" }; }
    }
  }

  /** Disk, battery, key ages, certificates and the link, for the Home widgets. */
  function health() {
    const ps = (n: string) => (readText(join("/sys/class/power_supply/BAT0", n)) ?? "").trim();
    const full = Number(ps("energy_full") || ps("charge_full")), design = Number(ps("energy_full_design") || ps("charge_full_design"));
    const battery = ps("status") ? { status: ps("status"), capacity: Number(ps("capacity")), health: full && design ? Math.round((full / design) * 100) : null, cycles: ps("cycle_count") ? Number(ps("cycle_count")) : null } : null;
    const df = c.run(["df", "-B1", "--output=size,used", "/var"]).stdout.trim().split("\n")[1]?.trim().split(/\s+/).map(Number);
    const smart = json(c.run(["nvme", "smart-log", "-o", "json", "/dev/nvme0"]).stdout) as { percent_used?: number; critical_warning?: number; media_errors?: number } | null;
    const disk = { size: df?.[0] ?? null, used: df?.[1] ?? null, wear: smart?.percent_used ?? null, warning: smart?.critical_warning ?? null };
    const notary = (c.read("notary") as { key?: { sealed_at?: string } }).key;
    const days = (t: string) => (t ? Math.floor((c.now() - Date.parse(t)) / 86_400_000) : null);
    const keys = [
      { name: "N2 notary key (sealed)", since: notary?.sealed_at ?? "", age_days: days(notary?.sealed_at ?? ""), rotate_days: 365 },
      { name: "Operator's settings key (FIDO2)", since: mtime("/etc/purser/settings/operator-key.json"), age_days: days(mtime("/etc/purser/settings/operator-key.json")), rotate_days: null },
      { name: "Claude API key (sealed)", since: mtime(SECRETS.anthropic.path), age_days: days(mtime(SECRETS.anthropic.path)), rotate_days: 90 },
      { name: "GitHub token (sealed)", since: mtime(SECRETS.github.path), age_days: days(mtime(SECRETS.github.path)), rotate_days: 90 },
      { name: "Purser Cloud token (sealed)", since: mtime(SECRETS.cloud.path), age_days: days(mtime(SECRETS.cloud.path)), rotate_days: 90 },
    ].filter((k) => k.since);
    const certs = [json(readText(join(FETCH, "cloud.json"))) as { cert?: { host: string; valid_to: string } } | null].map((x) => x?.cert).filter((x): x is { host: string; valid_to: string } => !!x?.valid_to).map((x) => ({ host: x.host, valid_to: x.valid_to, days_left: Math.floor((Date.parse(x.valid_to) - c.now()) / 86_400_000) }));
    const link = json(readText("/run/purser-notary/link.json")) as { state?: string; since?: string; rtt_ms?: number } | null;
    return { battery, disk, keys, certs, link: link ? { state: link.state ?? "", up_since: link.since ?? "", rtt_ms: typeof link.rtt_ms === "number" ? link.rtt_ms : null } : null, key_backup: (json(readText(KEY_BACKUP)) as { confirmed_at?: string } | null)?.confirmed_at ?? "" };
  }

  return { action, read };
}
