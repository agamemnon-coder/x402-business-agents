// purser-gated: the system service that holds what the desktop user must not (user purser-gate, socket
// /run/purser-gate/gate.sock, group purser-desktop, 0660):
//   - the operator's PIN record and its lockout, and the operator key's public data (root-owned, read-only to it);
//   - the outward tokens, sealed with systemd-creds to host+TPM (the GitHub dispatch token, the LinkedIn token);
//   - the audit log's hybrid signing key, and the log itself (/var/lib/purser-gate/audit.jsonl, append only).
// The desktop asks; gated shows the exact action on the secure screen (VT 9, prompt.ts OutwardPrompt), where the
// operator types the PIN and touches the key, checks both (gate.ts), issues a one-time grant bound to that action, and
// executes the action itself with its own token when the grant is redeemed. Code running as the desktop user can ask,
// but cannot confirm, cannot read a token, and cannot rewrite or sign the audit.
import { z } from "zod";
import { type AuditLog } from "./audit.js";
import { type GateState, gate, outwardChallenge, createGrants } from "./gate.js";
import { CATALOGUE, Task, type TaskKind } from "./hub.js";
import { credentialIdB64u, type OutwardPrompt, OutwardAnswer, verifyTouch } from "./prompt.js";
import type { Lockout, Touch } from "../../shell/src/auth.js";
import { ROLES } from "./config.js";
import { RadioTarget } from "./radios.js";
import { lockdownRefusal, type LockdownState } from "./lockdown.js";
import { ControlState, onlyTightens } from "./agentControl.js";
import { planSigninRemoval, removalParams, SigninHelperResult, type SigninRemoval } from "./signin.js";
import { DotHost, GATEWAY_DOT_IPS, maskHost } from "./filteredDns.js";
import { FirewallId, OneAddress } from "./vpsFirewall.js";

const GATED_KINDS = (Object.keys(CATALOGUE) as TaskKind[]).filter((k) => CATALOGUE[k].gate === "pin+key");

/** What gated will confirm and run: the catalogue's gated tasks, three outward settings calls and a radio turned on. Nothing else. */
export const Outward = z.union([
  Task.refine((t) => GATED_KINDS.includes(t.kind), "not a gated task"),
  z.strictObject({ kind: z.literal("settings.seal_secret"), name: z.enum(["purser-github-dispatch", "purser-github-read", "purser-linkedin", "purser-claude", "purser-cloud", "purser-contabo", "purser-cloudflare", "purser-grok", "purser-turnstone"]), value: z.string().min(8).max(512).regex(/^\S+$/) }),
  z.strictObject({ kind: z.literal("role.switch"), role: z.enum(ROLES) }),
  // The digest of the previous image the Updates page showed (updates.ts): the secure screen shows it and the gate rolls
  // back only while bootc still names that image as the rollback deployment.
  z.strictObject({ kind: z.literal("update.rollback"), to: z.string().regex(/^sha256:[0-9a-f]{64}$/).optional() }),
  z.strictObject({ kind: z.literal("radio.on"), radio: z.enum(["bluetooth", "wlan", "wwan", "all"]) }),
  // Lifting an agent stop (agentControl.ts, ROADMAP-AGENTS P0 30): one agent by id, or every agent. Pausing needs no gate.
  z.strictObject({ kind: z.literal("agents.resume"), agent: z.union([z.string().regex(/^agt_[0-9a-f]{12}$/), z.literal("all")]) }),
  // Turning a model or agent connector on (agentConnectors.ts, ROADMAP-AGENTS P3): one connector, by name. Off needs no gate.
  z.strictObject({ kind: z.literal("connectors.enable"), connector: z.enum(["claude", "grok", "turnstone"]) }),
  z.strictObject({ kind: z.literal("passwords.export"), entries: z.number().int().min(0).max(100_000) }),
  z.strictObject({ kind: z.literal("vpn.killswitch"), on: z.boolean(), endpoints: z.array(z.strictObject({ ip: z.string().max(45), port: z.number().int().min(1).max(65535) })).max(16) }),
  z.strictObject({ kind: z.literal("vpn.import"), name: z.string().regex(/^[A-Za-z0-9_-]{1,15}$/) }),
  z.strictObject({ kind: z.literal("llm.fetch"), model: z.enum(["qwen3-4b", "qwen3-8b", "qwen3-14b", "qwen3-30b-a3b"]) }),
  z.strictObject({ kind: z.literal("vps.power"), instance: z.number().int().positive().max(1e12), action: z.enum(["start", "stop", "restart", "shutdown"]) }),
  z.strictObject({ kind: z.literal("vps.snapshot"), instance: z.number().int().positive().max(1e12), name: z.string().trim().min(1).max(30).regex(/^[\w .-]+$/) }),
  // The remote desktop open to one address (vpsFirewall.ts): that firewall, with the rules the owner was shown (their hash).
  z.strictObject({ kind: z.literal("vps.rdp_only"), instance: z.number().int().positive().max(1e12), firewall: FirewallId, before: z.string().regex(/^[0-9a-f]{64}$/), address: OneAddress }),
  // Lockdown Mode off gives back what it took (lockdown.ts): the PIN and key, like every outward action.
  z.strictObject({ kind: z.literal("lockdown.off") }),
  // Lifting Lockdown Mode's (or root's) stop on Turnstone's sandbox (turnstone.ts): the gate removes the mark itself.
  // Stopping needs no gate.
  z.strictObject({ kind: z.literal("turnstone.resume") }),
  // Filtered DNS through Cloudflare Gateway (filteredDns.ts): on with the owner's DNS over TLS hostname, or off. Both
  // asked here: on sends every lookup to that account's resolver; off takes a filter away.
  z.strictObject({ kind: z.literal("dns.filter"), host: DotHost }),
  z.strictObject({ kind: z.literal("dns.unfilter") }),
]);
export type Outward = z.infer<typeof Outward>;

/** What an action carries that the operator must see: a post's exact text (social.publish). Bound into the challenge. */
export const Content = z.strictObject({ text: z.string().min(1).max(3000), visual: z.string().max(40).nullable() });
export type Content = z.infer<typeof Content>;

export const GatedRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("authorize"), action: z.unknown(), content: Content.optional() }),
  z.strictObject({ op: z.literal("execute"), action: z.unknown(), content: Content.optional(), grant: z.string().regex(/^[0-9a-f]{32}$/) }),
  z.strictObject({ op: z.literal("audit"), role: z.enum([...ROLES, "system"]), action: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/), params: z.unknown(), outcome: z.enum(["done", "refused", "failed", "started"]), detail: z.string().max(200) }),
  z.strictObject({ op: z.literal("audit.read") }),
  // X-591-134: turning a radio OFF only takes away, so the gate does it on request with no PIN; /dev/rfkill is the
  // gate's alone (no uaccess), so no program running as the owner can turn one on, or off, by itself.
  z.strictObject({ op: z.literal("radio.off"), radio: RadioTarget }),
  // Lockdown Mode ON only takes away: done on request, no PIN (lockdown.ts). Its state is the gate's file, so no
  // program running as the owner can turn it off by itself.
  z.strictObject({ op: z.literal("lockdown.on") }),
  z.strictObject({ op: z.literal("lockdown.status") }),
  // The agents' kill switch (agentControl.ts): a new state, written only when it keeps every stop the current one has.
  // Lifting a stop is "agents.resume", an outward action (PIN and key), which the gate writes itself.
  z.strictObject({ op: z.literal("agents.control"), state: z.unknown() }),
  // Sign-in (signin.ts): remove the owner's fingerprints, or one login key that is not the last. Only removes, so no
  // PIN, like a radio off; anything that is not exactly a removal is refused and audited. Enrolling is never done here.
  z.strictObject({ op: z.literal("signin.remove"), what: z.unknown() }),
]);

/** What the secure screen shows for an action. A secret's value is never shown or logged: only its name. */
export function describe(a: Outward, content?: Content): { title: string; rows: [string, string][]; params: unknown } {
  if (a.kind === "social.publish" && content) return { title: "Publish this post", rows: [["draft", a.draft], ["text", content.text.replace(/\s+/g, " ").slice(0, 150)], ["length", `${content.text.length} characters`], ["visual", content.visual ?? "none"]], params: a };
  if (a.kind === "settings.seal_secret") return { title: "Seal a token to this machine's TPM", rows: [["name", a.name]], params: { kind: a.kind, name: a.name } };
  if (a.kind === "role.switch") return { title: `Switch to the ${a.role} role`, rows: [["role", a.role]], params: a };
  if (a.kind === "update.rollback") return { title: "Roll back to the previous image", rows: [["effect", "at the next restart"], ...(a.to ? [["image", `${a.to.slice(0, 23)}…`] as [string, string]] : [])], params: a };
  if (a.kind === "passwords.export") return { title: "Export every password as a CSV file", rows: [["entries", String(a.entries)], ["file", "unencrypted CSV, saved on this machine"]], params: a };
  if (a.kind === "vpn.killswitch") return { title: a.on ? "Turn the VPN kill switch on" : "Turn the VPN kill switch off", rows: a.on ? [["effect", "traffic leaves only through the VPN"], ...a.endpoints.map((e): [string, string] => ["VPN server", `${e.ip}:${e.port}`])] : [["effect", "traffic may leave without the VPN"]], params: a };
  if (a.kind === "vpn.import") return { title: "Add a WireGuard VPN connection", rows: [["name", a.name], ["effect", "a new route for traffic, through NetworkManager"]], params: a };
  if (a.kind === "llm.fetch") return { title: "Fetch a local model's weights from Hugging Face", rows: [["model", a.model], ["from", "huggingface.co, pinned commit and SHA-256"]], params: a };
  if (a.kind === "vps.power") return { title: `${a.action[0]!.toUpperCase()}${a.action.slice(1)} the server at Contabo`, rows: [["server", String(a.instance)], ["action", a.action]], params: a };
  if (a.kind === "vps.snapshot") return { title: "Take a snapshot of the server at Contabo", rows: [["server", String(a.instance)], ["name", a.name]], params: a };
  if (a.kind === "vps.rdp_only") return { title: "Open the remote desktop to one address only", rows: [["server", String(a.instance)], ["address", a.address], ["effect", "nobody else reaches port 3389; every other port stays as it is"], ["way back", "set a new address here, or in Contabo's Customer Control Panel, Firewall"]], params: a };
  if (a.kind === "lockdown.off") return { title: "Turn Lockdown Mode off", rows: [["effect", "new USB devices follow the policy again; outward actions may be confirmed; traffic leaves again"], ["radios", "stay off: each comes back only with your PIN and key"]], params: a };
  if (a.kind === "turnstone.resume") return { title: "Let Turnstone start again", rows: [["effect", "Lockdown Mode's (or root's) stop is lifted; Turnstone starts again only when you start it, in its sandbox"], ["reaches", "only the hosts on its allowlist and Purser's read tools"]], params: a };
  if (a.kind === "agents.resume") return { title: a.agent === "all" ? "Resume every agent" : "Resume one agent", rows: [["agent", a.agent], ["effect", "it may start runs again, within its registry entry and budget"]], params: a };
  if (a.kind === "connectors.enable") return { title: `Turn the ${a.connector === "grok" ? "Grok" : a.connector === "turnstone" ? "Turnstone" : "Claude"} connector on`, rows: [["connector", a.connector], ["scopes", "read only: it writes nothing, approves nothing, pays nothing"]], params: a };
  // The hostname is shown in full on the secure screen (the owner confirms what they pasted); the audit keeps it masked.
  if (a.kind === "dns.filter") return { title: "Filter DNS through Cloudflare Gateway", rows: [["DNS over TLS", a.host], ["servers", GATEWAY_DOT_IPS.join(", ")], ["effect", "every name this machine looks up goes to your Gateway location, over TLS; Cloudflare sees the names, and blocks what your rules block"]], params: { kind: a.kind, host: maskHost(a.host) } };
  if (a.kind === "dns.unfilter") return { title: "Stop filtering DNS", rows: [["effect", "lookups go back to the image's default resolver; Gateway's blocks no longer apply"]], params: a };
  if (a.kind === "radio.on") return { title: a.radio === "all" ? "Leave airplane mode: turn every radio on" : `Turn ${a.radio === "wlan" ? "Wi-Fi" : a.radio === "wwan" ? "mobile data" : "Bluetooth"} on`, rows: [["radio", a.radio], ["effect", "the machine is reachable over the air again"]], params: a };
  const c = CATALOGUE[a.kind];
  return { title: c.label, rows: [["does", c.does.slice(0, 150)], ...Object.entries(a).filter(([k]) => k !== "kind").map(([k, v]): [string, string] => [k, String(v).slice(0, 150)])], params: a };
}

export interface GatedDeps {
  state: () => GateState;
  saveLockout: (l: Lockout) => void;
  /** Show the outward prompt on VT 9 and wait for the operator's answer (parsed here). */
  prompt: (p: OutwardPrompt) => Promise<unknown>;
  phrase: [string, string, string];
  execute: (a: Outward, content?: Content) => Promise<{ summary: string; data?: unknown }>;
  audit: AuditLog;
  now?: () => number;
  requestId?: () => string;
  /** Turns a radio (or every radio) off: rfkill block, as the gate (X-591-134). Absent: refused. */
  radioOff?: (radio: string) => void;
  /** Lockdown Mode (lockdown.ts): its state, and turning it on (the state written, the root unit started). Absent: off. */
  lockdown?: { read: () => LockdownState; on: () => LockdownState };
  /** The agents' kill switch, in the gate's directory (agentControl.ts). Absent: refused. */
  agents?: { read: () => ControlState; write: (s: ControlState) => void };
  /** Sign-in removals (signin.ts): the login keys' mappings file now, and the root helper (its raw answer, parsed here). Absent: refused. */
  signin?: { mappings: () => string | null; owner: () => string | null; role: () => string; remove: (line: string, r: SigninRemoval) => unknown };
}

export function createGated(d: GatedDeps) {
  const now = d.now ?? Date.now;
  const grants = createGrants(now);
  let n = 0;
  const rid = d.requestId ?? (() => `g-${now().toString(36)}-${(n++).toString(36)}`.slice(0, 40));
  const role = (): "operator" => "operator";

  const bound = (a: Outward, content?: Content) => (content ? { action: a, content } : a);

  async function authorize(raw: unknown, content?: Content): Promise<{ ok: true; grant: string } | { ok: false; code: string; reason: string }> {
    const a = Outward.safeParse(raw);
    if (!a.success) { d.audit.append({ role: "system", action: "gate.refused", params: null, gate: "pin+key", outcome: "refused", detail: "not an outward action gated knows" }); return { ok: false, code: "not_outward", reason: "not an action the gate confirms" }; }
    if (a.data.kind === "social.publish" && !content) return { ok: false, code: "no_content", reason: "a post is confirmed with its exact text" };
    const locked = d.lockdown ? lockdownRefusal(d.lockdown.read(), a.data.kind) : null;
    if (locked) { d.audit.append({ role: role(), action: a.data.kind, params: describe(a.data, content).params, gate: "pin+key", outcome: "refused", detail: locked.reason }); return { ok: false, ...locked }; }
    const st = d.state();
    const view = describe(a.data, content);
    if (!st.key || !st.pinRecord) return { ok: false, code: "no_operator", reason: "no operator PIN and key are enrolled" };
    const challenge = outwardChallenge(bound(a.data, content));
    const request = rid();
    let credentialId: string;
    try { credentialId = credentialIdB64u(st.key.credential_id); } catch { return { ok: false, code: "no_operator", reason: "the operator key's credential id is neither base64 nor base64url" }; }
    const raw2 = await d.prompt({ request, mode: "outward", title: view.title, rows: view.rows, phrase: d.phrase, rp_id: st.key.rp_id, credential_id: credentialId, confirm_challenge: challenge.toString("base64") }).catch(() => null);
    const ans = OutwardAnswer.safeParse(raw2);
    if (!ans.success || ans.data.request !== request || ans.data.decision === "refuse") {
      d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "refused", detail: "refused on the secure screen" });
      return { ok: false, code: "refused", reason: "refused on the secure screen" };
    }
    const fido2 = ans.data.fido2;
    const touch: Touch = (c, key) => verifyTouch({ fido2 }, c, key);
    const g = gate(st, bound(a.data, content), ans.data.pin, touch, now());
    d.saveLockout(g.lockout);
    if (!g.result.ok) {
      d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "refused", detail: g.result.reason });
      return { ok: false, code: g.result.code, reason: g.result.reason };
    }
    return { ok: true, grant: grants.issue(bound(a.data, content)) };
  }

  async function execute(raw: unknown, grant: string, content?: Content): Promise<{ ok: true; summary: string; data?: unknown } | { ok: false; code: string; reason: string }> {
    const a = Outward.safeParse(raw);
    if (!a.success) return { ok: false, code: "not_outward", reason: "not an action the gate confirms" };
    const view = describe(a.data, content);
    // A grant given just before Lockdown Mode came on runs nothing either.
    const locked = d.lockdown ? lockdownRefusal(d.lockdown.read(), a.data.kind) : null;
    if (locked) { d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "refused", detail: locked.reason }); return { ok: false, ...locked }; }
    if (!grants.redeem(grant, bound(a.data, content))) {
      d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "refused", detail: "no valid grant for exactly this action" });
      return { ok: false, code: "no_grant", reason: "no valid grant for exactly this action (each is for one action, once, within a minute)" };
    }
    try {
      const r = await d.execute(a.data, content);
      d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "done", detail: r.summary });
      return { ok: true, ...r };
    } catch (e) {
      d.audit.append({ role: role(), action: a.data.kind, params: view.params, gate: "pin+key", outcome: "failed", detail: (e as Error).message });
      return { ok: false, code: "failed", reason: (e as Error).message.slice(0, 200) };
    }
  }

  async function handle(line: string): Promise<unknown> {
    let raw: unknown;
    try { raw = JSON.parse(line); } catch { return { ok: false, code: "not_json", reason: "not JSON" }; }
    const r = GatedRequest.safeParse(raw);
    if (!r.success) return { ok: false, code: "not_in_api", reason: "not an operation of the gate" };
    switch (r.data.op) {
      case "authorize": return authorize(r.data.action, r.data.content);
      case "execute": return execute(r.data.action, r.data.grant, r.data.content);
      case "audit": d.audit.append({ role: r.data.role, action: r.data.action, params: r.data.params ?? null, gate: "none", outcome: r.data.outcome, detail: r.data.detail }); return { ok: true };
      case "audit.read": return { ok: true, lines: d.audit.lines().slice(-500) };
      case "lockdown.status": return { ok: true, state: d.lockdown ? d.lockdown.read() : null };
      case "agents.control": {
        if (!d.agents) return { ok: false, code: "unavailable", reason: "this gate keeps no agent kill switch" };
        const next = ControlState.safeParse(r.data.state);
        if (!next.success) return { ok: false, code: "bad_state", reason: "not a kill switch state" };
        if (!onlyTightens(d.agents.read(), next.data)) {
          d.audit.append({ role: "operator", action: "agents.control", params: null, gate: "none", outcome: "refused", detail: "a state that lifts a stop: only agents.resume, with the PIN and key, does that" });
          return { ok: false, code: "loosens", reason: "lifting a stop needs your PIN and key (agents.resume)" };
        }
        d.agents.write(next.data);
        d.audit.append({ role: "operator", action: "agents.control", params: { global: !!next.data.global, paused: Object.keys(next.data.paused).length }, gate: "none", outcome: "done", detail: "kill switch tightened" });
        return { ok: true, state: next.data };
      }
      case "signin.remove": {
        if (!d.signin) return { ok: false, code: "unavailable", reason: "this gate removes no sign-in method" };
        // The user is the gate's to decide (the desktop owner), and so is the role: neither comes from the request.
        const plan = planSigninRemoval(r.data.what, { mappings: d.signin.mappings(), owner: d.signin.owner(), role: d.signin.role() });
        if (!plan.ok) { d.audit.append({ role: "operator", action: "signin.remove", params: null, gate: "none", outcome: "refused", detail: plan.reason.slice(0, 200) }); return { ok: false, code: plan.code, reason: plan.reason }; }
        const params = removalParams(plan.removal);
        let raw: unknown;
        try { raw = d.signin.remove(plan.line, plan.removal); } catch (e) {
          d.audit.append({ role: "operator", action: "signin.remove", params, gate: "none", outcome: "failed", detail: (e as Error).message.slice(0, 200) });
          return { ok: false, code: "failed", reason: (e as Error).message.slice(0, 200) };
        }
        const res = SigninHelperResult.safeParse(raw);
        if (!res.success) { d.audit.append({ role: "operator", action: "signin.remove", params, gate: "none", outcome: "failed", detail: "the helper's answer is not one it gives" }); return { ok: false, code: "failed", reason: "the sign-in helper did not answer as it does" }; }
        if (!res.data.ok) { d.audit.append({ role: "operator", action: "signin.remove", params, gate: "none", outcome: "refused", detail: `the helper refused: ${res.data.code}` }); return { ok: false, code: res.data.code, reason: `the sign-in helper refused (${res.data.code})` }; }
        d.audit.append({ role: "operator", action: "signin.remove", params, gate: "none", outcome: "done", detail: plan.removal.kind === "u2f" ? `one login key removed; ${res.data.left} left` : "fingerprints removed" });
        return { ok: true, kind: res.data.kind, left: res.data.left };
      }
      case "lockdown.on": {
        if (!d.lockdown) return { ok: false, code: "unavailable", reason: "this gate has no Lockdown Mode" };
        try {
          const st = d.lockdown.on();
          d.audit.append({ role: "operator", action: "lockdown.on", params: { wifi: st.wifi }, gate: "none", outcome: "done", detail: st.wifi ? `Lockdown Mode on; Wi-Fi ${st.wifi} kept` : "Lockdown Mode on; every radio off" });
          return { ok: true, state: st };
        } catch (e) {
          d.audit.append({ role: "operator", action: "lockdown.on", params: null, gate: "none", outcome: "failed", detail: (e as Error).message.slice(0, 200) });
          return { ok: false, code: "failed", reason: (e as Error).message.slice(0, 200) };
        }
      }
      case "radio.off": {
        if (!d.radioOff) return { ok: false, code: "unavailable", reason: "this gate turns no radio off" };
        try { d.radioOff(r.data.radio); } catch (e) {
          d.audit.append({ role: "operator", action: "radio.off", params: { radio: r.data.radio }, gate: "none", outcome: "failed", detail: (e as Error).message });
          return { ok: false, code: "failed", reason: (e as Error).message.slice(0, 200) };
        }
        d.audit.append({ role: "operator", action: "radio.off", params: { radio: r.data.radio }, gate: "none", outcome: "done", detail: r.data.radio === "all" ? "airplane mode on" : `${r.data.radio} off` });
        return { ok: true };
      }
    }
  }
  return { authorize, execute, handle };
}
