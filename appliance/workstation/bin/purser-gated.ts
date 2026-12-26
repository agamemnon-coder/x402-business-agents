// purser-gated (system service, user purser-gate): the operator's gate for outward actions, the holder of the outward
// tokens and the signer of the audit log (gated.ts). Socket /run/purser-gate/gate.sock (group purser-desktop, 0660).
import { rfkillArgs } from "../src/radios.js";
import { appendFileSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { z } from "zod";
import { OperatorKey } from "../../shell/src/auth.js";
import { type HybridKeys, newHybridKeys } from "../../shell/src/admin.js";
import { createAudit } from "../src/audit.js";
import { readLine } from "../src/broker.js";
import { createGated, type Outward } from "../src/gated.js";
import { desktopOwner } from "../src/signin.js";
import { ROLES } from "../src/config.js";
import { parseBootc, SNAPSHOT } from "../src/updates.js";
import { askSocket, credential, proxiedHttp, readJson, writeAtomic } from "../src/io.js";
import { dispatch } from "../src/releases.js";
import { confirm, newDraft, publish } from "../src/socials.js";
import { spawnSync } from "node:child_process";
import { LOCKDOWN_FILE, lockdownOff, lockdownOn, readLockdown, wifiInUse } from "../src/lockdown.js";
import { AGENT_CONTROL_FILE, lift, loadControl } from "../src/agentControl.js";
import { CONNECTOR_STATE_FILE, loadConnectors, markOn } from "../src/agentConnectors.js";
import { TURNSTONE_STOP_MARK } from "../src/turnstone.js";
import { FILTERED_DNS_OFF_UNIT, FILTERED_DNS_STATE, FILTERED_DNS_UNIT } from "../src/filteredDns.js";

const ETC = "/etc/purser/workstation", VAR = "/var/lib/purser-gate";
if (process.argv.includes("--new-audit-key")) { process.stdout.write(JSON.stringify(newHybridKeys())); process.exit(0); }
const keys = JSON.parse(credential("purser-audit-key") ?? "null") as HybridKeys;
const logFile = `${VAR}/audit.jsonl`;
let start: string[];
try { start = readFileSync(logFile, "utf8").split("\n").filter(Boolean); } catch { start = []; }
const audit = createAudit(keys, { start, write: (l) => appendFileSync(logFile, `${l}\n`, { mode: 0o640 }), secrets: () => [credential("purser-github-dispatch") ?? "", credential("purser-linkedin") ?? ""] });
const words = readJson<{ phrase?: [string, string, string] }>(`${ETC}/phrase.json`, {}).phrase ?? ["purser", "vault", "phrase"];
const repo = readJson<{ github?: { repo?: string } }>(`${ETC}/repo.json`, {}).github?.repo ?? "agamemnon-coder/x402-business-agents";
const lockText = () => { try { return readFileSync(LOCKDOWN_FILE, "utf8"); } catch { return null; } };
const sys = (args: string[]) => { const r = spawnSync("systemctl", args, { encoding: "utf8", timeout: 60_000 }); if (r.status !== 0) throw new Error(`systemctl ${args[0]} failed`); };

const gated = createGated({
  state: () => ({ pinRecord: (() => { try { return readFileSync(`${ETC}/operator-pin`, "utf8"); } catch { return null; } })(), key: OperatorKey.safeParse(readJson(`${ETC}/operator-key.json`, null)).data ?? null, lockout: z.object({ failures: z.number(), lockouts: z.number(), locked_until: z.number() }).catch({ failures: 0, lockouts: 0, locked_until: 0 }).parse(readJson(`${VAR}/lockout.json`, null)) }),
  saveLockout: (l) => writeAtomic(`${VAR}/lockout.json`, JSON.stringify(l)),
  prompt: (p) => askSocket("/run/purser-vault-prompt/prompt.sock", p, 180_000),
  phrase: words,
  audit,
  // X-591-134: off only takes away, so no PIN; /dev/rfkill is the gate's alone (72-purser-rfkill.rules).
  radioOff: (radio) => { const r = spawnSync("rfkill", rfkillArgs(false, radio), { encoding: "utf8", timeout: 10_000 }); if (r.status !== 0) throw new Error("rfkill refused"); },
  // The agents' kill switch: the gate's file; tighten-only writes on request (gated.ts "agents.control").
  agents: { read: () => loadControl(AGENT_CONTROL_FILE), write: (st) => writeAtomic(AGENT_CONTROL_FILE, JSON.stringify(st), 0o644) },
  // Sign-in removals (signin.ts): the gate writes the checked request line; the root oneshot checks it again, removes
  // (fprintd-delete, or one key's entry in the mappings file) and writes its answer, which gated.ts parses with zod.
  signin: {
    mappings: () => { try { return readFileSync("/etc/security/purser-u2f-keys", "utf8").slice(0, 256 * 1024); } catch { return null; } },
    // The gate decides whose: the desktop owner (purser-desktop's first member, uid >= 1000), never what a request names.
    owner: () => { const t = (f: string) => { try { return readFileSync(f, "utf8").slice(0, 1024 * 1024); } catch { return null; } }; return desktopOwner(t("/etc/group"), t("/etc/passwd")); },
    role: () => z.object({ role: z.enum(ROLES) }).catch({ role: "auditor" }).parse(readJson(`${VAR}/role.json`, { role: "operator" })).role,
    remove: (line) => {
      writeAtomic(`${VAR}/signin-remove.req`, line, 0o640);
      // A refusal exits non-zero, so the unit's state is not the answer: the helper's own file is.
      spawnSync("systemctl", ["start", "purser-signin-remove.service"], { encoding: "utf8", timeout: 60_000 });
      // The answer is in root's own directory (the unit's StateDirectory), never in the gate's: the helper removes the old
      // one first and writes the new one there.
      return readJson<unknown>("/var/lib/purser-signin/signin-remove.json", null);
    },
  },
  // Lockdown Mode: on at once (the state first, so a unit that fails still leaves it on), off only through execute below.
  lockdown: {
    read: () => readLockdown(lockText()),
    on: () => {
      const prev = readLockdown(lockText());
      const next = lockdownOn(prev, Date.now(), wifiInUse(spawnSync("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE", "device"], { encoding: "utf8", timeout: 10_000 }).stdout ?? ""));
      if (next !== prev) writeAtomic(LOCKDOWN_FILE, JSON.stringify(next), 0o644);
      sys(["restart", "purser-lockdown.service"]);
      return next;
    },
  },
  execute: async (a: Outward, content) => {
    switch (a.kind) {
      case "lockdown.off": writeAtomic(LOCKDOWN_FILE, JSON.stringify(lockdownOff(readLockdown(lockText()), Date.now())), 0o644); sys(["start", "purser-lockdown-off.service"]); return { summary: "Lockdown Mode off" };
      case "release.dispatch": case "release.publish": case "release.publish_dry_run": {
        const t = credential("purser-github-dispatch"); if (!t) throw new Error("no dispatch token is sealed");
        return { summary: await dispatch(proxiedHttp, repo, t, a.kind, a.tag) };
      }
      case "social.publish": {
        if (!content) throw new Error("no post text");
        const r = await publish(confirm(newDraft(content.text, content.visual as never)), { http: proxiedHttp, token: credential("purser-linkedin"), author: readJson<{ author?: string }>(`${ETC}/linkedin.json`, {}).author ?? null });
        if (!r.ok) throw new Error(r.reason);
        return { summary: r.detail, data: { via: r.via, url: r.url } };
      }
      case "defense.scan": sys(["start", "--no-block", `purser-defense@${a.target}.service`]); return { summary: `Defense scan of ${a.target} started in the sandbox` };
      case "kb.sync": return { summary: "confirmed; purser-desk pushes the notes" };
      case "settings.seal_secret": {
        const r = spawnSync("systemd-creds", ["encrypt", "--with-key=host+tpm2", `--name=${a.name}`, "-", `/etc/credstore.encrypted/${a.name}.cred`], { input: a.value, encoding: "utf8", timeout: 30_000 });
        if (r.status !== 0) throw new Error("systemd-creds refused");
        return { summary: `${a.name} sealed to the TPM` };
      }
      case "role.switch": writeAtomic(`${VAR}/role.json`, JSON.stringify({ role: a.role }), 0o644); return { summary: `role ${a.role}` };
      case "update.rollback": {
        // The image the owner confirmed must still be bootc's rollback deployment (the root units' snapshot, updates.ts).
        if (a.to) { const p = parseBootc((() => { try { return readFileSync(SNAPSHOT, "utf8"); } catch { return null; } })()); if (!p.ok || p.host.status.rollback?.image?.imageDigest !== a.to) throw new Error("the previous image is not the one confirmed"); }
        sys(["start", "purser-update-rollback.service"]); return { summary: "rollback staged for the next restart" };
      }
      // The owner confirmed on this screen; purser-desk asks Contabo with its own sealed credentials (src/vps.ts).
      // The owner confirmed on this screen; purser-desk writes the CSV for the owner to save.
      case "passwords.export": return { summary: `confirmed; purser-desk hands over ${a.entries} entries as a CSV` };
      // The owner confirmed on this screen: purser-llm-fetch@ downloads the pinned weights and checks their SHA-256.
      // The owner confirmed on this screen; purser-desk hands the file to NetworkManager (its private key never comes here).
      // The owner confirmed on this screen: the endpoints for the root unit (it checks them again), then on or off.
      case "vpn.killswitch":
        if (a.on) { writeAtomic(`${VAR}/vpn-killswitch.json`, JSON.stringify({ endpoints: a.endpoints }), 0o640); sys(["restart", "purser-vpn-killswitch.service"]); return { summary: `kill switch on (${a.endpoints.length} VPN server(s) allowed)` }; }
        sys(["start", "purser-vpn-killswitch-off.service"]); return { summary: "kill switch off" };
      case "vpn.import": return { summary: `confirmed; purser-desk adds the WireGuard connection ${a.name}` };
      case "llm.fetch": sys(["start", "--no-block", `purser-llm-fetch@${a.model}.service`]); return { summary: `fetching ${a.model}: its SHA-256 is checked before it is kept` };
      // The owner confirmed on this screen: the gate lifts the stop in its own file (agentControl.ts); nothing else can.
      case "agents.resume": writeAtomic(AGENT_CONTROL_FILE, JSON.stringify(lift(loadControl(AGENT_CONTROL_FILE), a.agent)), 0o644); return { summary: `${a.agent === "all" ? "every agent" : a.agent} resumed` };
      // The owner confirmed on this screen: the gate turns the connector on in its own file (agentConnectors.ts).
      case "connectors.enable": writeAtomic(CONNECTOR_STATE_FILE, JSON.stringify(markOn(loadConnectors(CONNECTOR_STATE_FILE), a.connector, new Date())), 0o644); return { summary: `${a.connector} connector on (read only)` };
      // The owner confirmed on this screen: the gate removes Lockdown Mode's (or root's) stop mark (turnstone.ts).
      case "turnstone.resume": rmSync(TURNSTONE_STOP_MARK, { force: true }); return { summary: "Turnstone may start again (in its sandbox)" };
      // The owner confirmed on this screen: the checked hostname for the root unit (it checks it again and writes the
      // resolved drop-in), or off: the gate's record goes first, then the root unit removes the drop-in (filteredDns.ts).
      case "dns.filter": writeAtomic(FILTERED_DNS_STATE, JSON.stringify({ host: a.host }), 0o640); sys(["restart", FILTERED_DNS_UNIT]); return { summary: "filtered DNS on (Cloudflare Gateway, DNS over TLS)" };
      case "dns.unfilter": rmSync(FILTERED_DNS_STATE, { force: true }); sys(["start", FILTERED_DNS_OFF_UNIT]); return { summary: "filtered DNS off (the image's default resolver)" };
      case "vps.power": return { summary: `confirmed; purser-desk asks Contabo to ${a.action} server ${a.instance}` };
      case "vps.rdp_only": return { summary: `confirmed; purser-desk asks Contabo to open the remote desktop of server ${a.instance} to ${a.address} only` };
      case "vps.snapshot": return { summary: `confirmed; purser-desk asks Contabo for a snapshot of server ${a.instance}` };
      case "radio.on": {
        // The grant first: the guard (shell/src/guard.ts, X-591-134) turns off any radio that comes on without one.
        writeAtomic(`${VAR}/radio-grant.json`, JSON.stringify({ at: Date.now(), radio: a.radio }), 0o640);
        const r = spawnSync("rfkill", rfkillArgs(true, a.radio), { encoding: "utf8", timeout: 10_000 }); if (r.status !== 0) throw new Error("rfkill refused");
        return { summary: a.radio === "all" ? "airplane mode off" : `${a.radio} on` };
      }
      default: throw new Error(`${a.kind} is not an outward action`);
    }
  },
});
createServer((s) => { void readLine(s, 64 * 1024, 200_000).then(async (line) => s.end(`${JSON.stringify(line === null ? { ok: false, code: "too_large" } : await gated.handle(line))}\n`)); }).listen(process.env.LISTEN_FDS === "1" ? { fd: 3 } : "/run/purser-gate/gate.sock");
