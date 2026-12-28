// Purser OS Workstation: what the top-bar indicator and the companion show, from purser-desk's state file
// ($XDG_RUNTIME_DIR/purser/state.json). Pure functions, no GNOME imports: the extension (extension.js) draws what these
// return, and test/purser-os-workstation.test.ts holds them to the rules below.
//
// The rules (the same as the Purser OS shell's globe):
//   - nothing is green without a live answer: a state older than STALE_MS, or missing, is grey ("not checked");
//   - green only when the guard has no open incident AND the vault answers ready AND N2's link to N1 is authenticated;
//   - red on a guard incident, a vault that is down or degraded, a link that is down;
//   - amber for what waits on the person: approvals, a sealed vault, an update or a key rotation that is due;
//   - the uptime monitor (purser-uptime) and the integrity checks add a row only when they answered: a probe down, a
//     changed file or tamper seal is red; a notification when a probe goes down and when it recovers.
// Approvals are counted here; they are approved only in the vault, on its trusted prompt (never from this menu).

/** A state older than this is not shown as live. purser-desk rewrites it every 15 seconds. */
export const STALE_MS = 120_000;

const GUARD = ["ok", "incident", "unknown"];
const VAULT = ["ready", "sealed", "degraded", "down", "unknown"];
const LINK = ["authenticated", "connecting", "down", "not_configured", "unknown"];

const int = (v) => (Number.isInteger(v) && v >= 0 && v < 100000 ? v : null);
const pick = (v, list) => (list.includes(v) ? v : "unknown");

/** What is said about updates (src/updates.ts updateState): "None waiting" only after a check that found none. */
const UPDATE = ["staged", "waiting", "rolled_back", "current", "not_checked"];
const UPDATE_WORDS = { staged: "Ready for the next restart", waiting: "Ready to install", rolled_back: "None waiting", current: "None waiting", not_checked: "Not checked" };
const updateLevel = (state) => (state === "staged" || state === "waiting" ? "warn" : state === "not_checked" ? "off" : "ok");

/** Normalise whatever the file holds: anything unexpected becomes "unknown", never a guess. */
export function normalise(raw) {
  const r = raw && typeof raw === "object" ? raw : {};
  const g = r.guard && typeof r.guard === "object" ? r.guard : {};
  const v = r.vault && typeof r.vault === "object" ? r.vault : {};
  const a = r.approvals && typeof r.approvals === "object" ? r.approvals : {};
  const u = r.update && typeof r.update === "object" ? r.update : {};
  const k = r.keys && typeof r.keys === "object" ? r.keys : {};
  const at = typeof r.at === "string" ? Date.parse(r.at) : NaN;
  const up = r.uptime && typeof r.uptime === "object" ? r.uptime : {};
  const ig = r.integrity && typeof r.integrity === "object" ? r.integrity : {};
  const ld = r.lockdown && typeof r.lockdown === "object" ? r.lockdown : {};
  const ldSince = typeof ld.since === "string" ? Date.parse(ld.since) : NaN;
  // The Cockpit's counts from its last live read of Purser Cloud (src/cockpit.ts): null when not read.
  const ck = r.cockpit && typeof r.cockpit === "object" ? r.cockpit : {};
  // The boot health check's rollback (src/bootHealth.ts rollbackNotice): when, and the image it went back from.
  const rb = r.rollback && typeof r.rollback === "object" ? r.rollback : null;
  const rbAt = rb && typeof rb.at === "string" ? Date.parse(rb.at) : NaN;
  const down = Array.isArray(up.down) ? up.down.filter((d) => d && typeof d.id === "string" && /^[a-z0-9:-]{3,40}$/.test(d.id)).slice(0, 16).map((d) => ({ id: d.id, label: typeof d.label === "string" ? d.label.slice(0, 60) : d.id })) : null;
  return {
    at: Number.isFinite(at) ? at : null,
    guard: { state: pick(g.state, GUARD), incidents: int(g.incidents) ?? 0, proposals: int(g.proposals) ?? 0 },
    vault: { state: pick(v.state, VAULT), pending: int(v.pending) ?? 0 },
    n1: pick(r.n1, LINK),
    approvals: int(a.waiting),
    update: { state: UPDATE.includes(u.state) ? u.state : u.due === true ? "waiting" : "not_checked", due: UPDATE.includes(u.state) ? u.state === "staged" || u.state === "waiting" : u.due === true, version: typeof u.version === "string" ? u.version.slice(0, 32) : null },
    keys: { rotationDue: k.rotation_due === true },
    uptime: { down },
    integrity: pick(ig.state, ["ok", "changed", "unknown"]),
    // Purser Lockdown Mode (src/lockdown.ts): on only when the file says exactly true.
    lockdown: { on: ld.on === true, since: Number.isFinite(ldSince) ? ldSince : null },
    cockpit: { executed: int(ck.executed), bankChanges: int(ck.bank_changes) },
    rollback: rb && Number.isFinite(rbAt) && typeof rb.from === "string" && /^sha256:[0-9a-f]{64}$/.test(rb.from) ? { at: rbAt, from: rb.from, version: typeof rb.version === "string" ? rb.version.slice(0, 40) : null } : null,
  };
}

const unknownState = () => normalise({});

/** The indicator: its level (the icon's dot), the badge (approvals waiting), and the menu's rows. */
export function indicatorView(raw, nowMs) {
  let s = normalise(raw);
  const stale = s.at === null || nowMs - s.at > STALE_MS || s.at - nowMs > 60_000;
  if (stale) s = unknownState();
  const rows = [
    { id: "guard", label: "Guard", value: s.guard.state === "ok" ? "No open incident" : s.guard.state === "incident" ? `${s.guard.incidents} open incident${s.guard.incidents === 1 ? "" : "s"}` : "Not checked", level: s.guard.state === "ok" ? "ok" : s.guard.state === "incident" ? "bad" : "off" },
    { id: "vault", label: "Vault", value: { ready: "Ready, measured", sealed: "Sealed", degraded: "Degraded", down: "Not running", unknown: "Not checked" }[s.vault.state], level: { ready: "ok", sealed: "warn", degraded: "bad", down: "bad", unknown: "off" }[s.vault.state] },
    { id: "n1", label: "N1 link", value: { authenticated: "Authenticated", connecting: "Connecting", down: "Down", not_configured: "Not set up", unknown: "Not checked" }[s.n1], level: { authenticated: "ok", connecting: "warn", down: "bad", not_configured: "off", unknown: "off" }[s.n1] },
    { id: "approvals", label: "Approvals waiting", value: s.approvals === null ? "Not checked" : String(s.approvals), level: s.approvals === null ? "off" : s.approvals > 0 ? "warn" : "ok" },
  ];
  if (s.update.due) rows.push({ id: "update", label: "Update", value: `${s.update.version ? `${s.update.version}: ` : ""}${s.update.version ? UPDATE_WORDS[s.update.state].toLowerCase() : UPDATE_WORDS[s.update.state]}`, level: "warn" });
  if (s.keys.rotationDue) rows.push({ id: "keys", label: "Keys", value: "Rotation due", level: "warn" });
  if (s.uptime.down !== null) rows.push({ id: "uptime", label: "Uptime", value: s.uptime.down.length ? `${s.uptime.down.length} down: ${s.uptime.down.map((d) => d.label).join(", ").slice(0, 60)}` : "All up", level: s.uptime.down.length ? "bad" : "ok" });
  if (s.lockdown.on) rows.push({ id: "lockdown", label: "Lockdown Mode", value: s.lockdown.since ? `On since ${new Date(s.lockdown.since).toISOString().slice(11, 16)}` : "On", level: "ok" });
  if (s.integrity === "changed") rows.push({ id: "integrity", label: "Integrity", value: "A file or the seal changed", level: "bad" });
  const alert = s.guard.state === "incident" || s.vault.state === "degraded" || s.vault.state === "down" || s.n1 === "down" || (s.uptime.down?.length ?? 0) > 0 || s.integrity === "changed";
  const green = s.guard.state === "ok" && s.vault.state === "ready" && s.n1 === "authenticated";
  const attention = (s.approvals ?? 0) > 0 || s.vault.state === "sealed" || s.update.due || s.keys.rotationDue || s.n1 === "connecting" || s.n1 === "not_configured";
  const level = stale ? "unknown" : alert ? "alert" : attention ? "attention" : green ? "ok" : "unknown";
  const badge = !stale && s.approvals && s.approvals > 0 ? (s.approvals > 99 ? "99+" : String(s.approvals)) : "";
  const tooltip = { ok: "Purser: all checks hold", attention: "Purser: something waits for you", alert: "Purser: needs attention now", unknown: "Purser: no live answer" }[level];
  return { level, badge, rows, tooltip, stale };
}

/**
 * The top bar's security indicator: Purser Lockdown Mode, on or off, from the state file's `lockdown` (src/lockdown.ts
 * writes it; purser-desk copies it). On only when a live state says exactly true; a stale or missing state is
 * "unknown", never "off" (an indicator that cannot see the state does not claim the machine is open).
 */
export function lockdownView(raw, nowMs) {
  const v = indicatorView(raw, nowMs);
  if (v.stale) return { state: "unknown", label: "", accessible: "Lockdown Mode: not checked (no live answer)" };
  const s = normalise(raw);
  if (!s.lockdown.on) return { state: "off", label: "", accessible: "Lockdown Mode is off" };
  const since = s.lockdown.since ? ` since ${new Date(s.lockdown.since).toISOString().slice(11, 16)} UTC` : "";
  return { state: "on", label: "Lockdown", accessible: `Lockdown Mode is on${since}` };
}

/**
 * The lock screen's status line: the guard, the vault and updates, in words, from the same state file. Whoever stands
 * at a locked laptop sees only these three states and Lockdown Mode: no approvals, no counts, no names, no amounts, no
 * version (the notifications rule: dconf show-in-lock-screen=false, lockView.ts). Nothing on it can be clicked.
 */
export function lockStatus(raw, nowMs) {
  const v = indicatorView(raw, nowMs);
  const s = v.stale ? unknownState() : normalise(raw);
  const live = !v.stale;
  const items = [
    { id: "guard", label: "Guard", value: !live || s.guard.state === "unknown" ? "Not checked" : s.guard.state === "ok" ? "OK" : "Needs attention", level: !live || s.guard.state === "unknown" ? "off" : s.guard.state === "ok" ? "ok" : "bad" },
    { id: "vault", label: "Vault", value: { ready: "Ready", sealed: "Sealed", degraded: "Not ready", down: "Not ready", unknown: "Not checked" }[s.vault.state], level: { ready: "ok", sealed: "warn", degraded: "bad", down: "bad", unknown: "off" }[s.vault.state] },
    { id: "updates", label: "Updates", value: !live ? "Not checked" : UPDATE_WORDS[s.update.state], level: !live ? "off" : updateLevel(s.update.state) },
  ];
  const lockdown = live && s.lockdown.on;
  const text = [...items.map((i) => `${i.label}: ${i.value}`), ...(lockdown ? ["Lockdown Mode on"] : [])].join("  ·  ");
  return { items, lockdown, live, text };
}

/** Desktop notifications to raise when the state changes from `prevRaw` to `nextRaw` (none on the first read). */
export function notifications(prevRaw, nextRaw, nowMs) {
  if (!prevRaw) return [];
  const a = indicatorView(prevRaw, nowMs), b = indicatorView(nextRaw, nowMs);
  if (b.stale) return [];
  const p = normalise(prevRaw), n = normalise(nextRaw);
  const out = [];
  if (n.guard.state === "incident" && (p.guard.state !== "incident" || n.guard.incidents > p.guard.incidents)) out.push({ id: "guard", title: "Guard incident", body: `${n.guard.incidents} open: open the Security Center to see it.`, urgency: "critical", open: "security" });
  if ((n.approvals ?? 0) > (a.stale ? 0 : p.approvals ?? 0)) out.push({ id: "approvals", title: "Approval waiting", body: `${n.approvals} waiting for the CFO's Face ID in Purser Cloud. Open Approvals to see the exact terms.`, urgency: "normal", open: "approvals" });
  if ((n.vault.state === "down" || n.vault.state === "degraded") && p.vault.state !== n.vault.state) out.push({ id: "vault", title: "The vault is not ready", body: "Approvals cannot be signed until it is. Open the Security Center.", urgency: "critical", open: "security" });
  // The uptime monitor: one notification per probe that went down, and one when it recovers (only between two live
  // answers: a monitor that stopped answering is not a recovery).
  if (n.uptime.down !== null && p.uptime.down !== null && !a.stale) {
    const was = new Set(p.uptime.down.map((d) => d.id)), now = new Set(n.uptime.down.map((d) => d.id));
    for (const d of n.uptime.down) if (!was.has(d.id)) out.push({ id: `uptime-down:${d.id}`, title: `${d.label} is down`, body: "Seen from this laptop (purser-uptime). Open Status for its history.", urgency: "critical", open: "status" });
    for (const d of p.uptime.down) if (!now.has(d.id)) out.push({ id: `uptime-up:${d.id}`, title: `${d.label} recovered`, body: "It answers again (purser-uptime).", urgency: "normal", open: "status" });
  }
  // The Cockpit (src/cockpit.ts): a supplier payment executed, and an invoice held because its bank details changed;
  // only between two live reads for payments (a first read is not a payment), and only when the count grows.
  if (n.cockpit.executed !== null && p.cockpit.executed !== null && n.cockpit.executed > p.cockpit.executed) { const d = n.cockpit.executed - p.cockpit.executed; out.push({ id: "payment-executed", title: d === 1 ? "Payment executed" : `${d} payments executed`, body: "As Purser Cloud's records show. Open the Cockpit to see this week's money out.", urgency: "normal", open: "cockpit" }); }
  if (n.cockpit.bankChanges !== null && n.cockpit.bankChanges > (p.cockpit.bankChanges ?? 0)) out.push({ id: "bank-change", title: "Bank details changed", body: `${n.cockpit.bankChanges} invoice${n.cockpit.bankChanges === 1 ? "" : "s"} held. Confirm with the supplier on a number already on file; nothing is paid until then.`, urgency: "critical", open: "cockpit" });
  // The boot health check rolled back the new image: once per rollback (a new time), never on the first read.
  if (n.rollback && (!p.rollback || p.rollback.at !== n.rollback.at)) out.push({ id: "rollback", title: "Back to the previous version", body: `The update${n.rollback.version ? ` ${n.rollback.version}` : ""} failed its health check after it started, so the previous version starts at the next restart. Nothing else changed and it will not be installed again by itself. Open Updates for what failed.`, urgency: "normal", open: "security" });
  if (n.integrity === "changed" && p.integrity !== "changed") out.push({ id: "integrity", title: "A file or the tamper seal changed", body: "Open Status, Security: see what changed before you type a PIN.", urgency: "critical", open: "status" });
  return out;
}

/**
 * The companion: a small Purser shield with a feather that lives in the top bar. Its mood follows the indicator:
 * alert (an incident, the vault or the link down) > note (approvals waiting) > nudge (an update, a key rotation, a
 * sealed vault, the link not set up) > calm (all green) > sleep (no live answer). Clicking it opens Ask Purser.
 * Low CPU: the extension animates with Clutter's implicit transitions at the period given here, and not at all when
 * `animation` is "none" (reduced motion, or asleep).
 */
export function petView(raw, nowMs, prefs) {
  const p = prefs && typeof prefs === "object" ? prefs : {};
  if (p.enabled === false) return { visible: false, mood: "off", animation: "none", periodMs: 0, says: "", open: "ask" };
  const v = indicatorView(raw, nowMs);
  const s = v.stale ? unknownState() : normalise(raw);
  let mood, says;
  if (v.level === "alert") { mood = "alert"; says = s.guard.state === "incident" ? "A guard incident needs you." : s.n1 === "down" ? "The link to N1 is down." : s.vault.state === "down" || s.vault.state === "degraded" ? "The vault is not ready." : s.integrity === "changed" ? "Something changed: look at Status." : "Something Purser runs is down."; }
  else if ((s.approvals ?? 0) > 0) { mood = "note"; says = `${s.approvals} approval${s.approvals === 1 ? "" : "s"} waiting.`; }
  else if (v.level === "attention") { mood = "nudge"; says = s.update.state === "staged" ? "An update is ready for the next restart." : s.update.due ? "An update is ready to install." : s.keys.rotationDue ? "A key rotation is due." : s.vault.state === "sealed" ? "The vault is sealed." : "N2's link is not up yet."; }
  else if (v.level === "ok") { mood = "calm"; says = "All checks hold."; }
  else { mood = "sleep"; says = "No live answer yet."; }
  const motion = { calm: ["breathe", 4000], alert: ["pulse", 900], note: ["bob", 1600], nudge: ["wave", 2400], sleep: ["none", 0] }[mood];
  const reduced = p.reducedMotion === true;
  return { visible: true, mood, animation: reduced ? "none" : motion[0], periodMs: reduced ? 0 : motion[1], says, open: "ask" };
}

/** The icon set that goes with the look: Purser-Day with the light one, Purser with the dark one (GNOME switches the
 *  colours by itself, never the icons). null when nothing is to change: it is right already, or the person chose another
 *  project's icons, which stay theirs. */
export function iconThemeFor(scheme, current) {
  if (current !== "Purser" && current !== "Purser-Day") return null;
  const want = scheme === "prefer-dark" ? "Purser" : "Purser-Day";
  return want === current ? null : want;
}
