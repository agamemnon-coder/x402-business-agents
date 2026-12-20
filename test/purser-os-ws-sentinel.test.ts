// Sentinel on the workstation: the journal-integrity false positive of a fresh install (uncleanly closed journal files
// failing `journalctl --verify` from the first minute, and the guard locking the screen every minute for it) is gone,
// while a file that verified clean and then fails still locks; Purser Lockdown Mode (ON at once, OFF only with the PIN
// and the key through the gate, every outward action refused while it is on); the lockdown-breach detector; the
// Sentinel console's view; the guard still only tightens.
import { describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { AUTO, collect, COMMANDS, detect, emptyState, GUARD_ACTIONS, guardPass, KINDS, LOCKDOWN_STATE, parseJournalVerify, plan, type Signals } from "../appliance/shell/src/guard.js";
import { hashPin, type OperatorKey, SETTINGS_RP } from "../appliance/shell/src/auth.js";
import { newHybridKeys } from "../appliance/shell/src/admin.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { createGated, Outward } from "../appliance/workstation/src/gated.js";
import { lockdownCommands, lockdownOff, lockdownOn, lockdownRefusal, lockdownRules, offState, readLockdown, unlockCommands, wifiInUse, type LockdownState } from "../appliance/workstation/src/lockdown.js";
import { DETECTORS, parseRedteam, sentinelView } from "../appliance/workstation/src/sentinel.js";
import { ACTIONS } from "../appliance/workstation/src/actions.js";
import { indicatorView } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const at = "2026-12-19T10:00:00.000Z", now = Date.parse(at);
const quiet = (x: Partial<Signals> = {}): Signals => ({ at, usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], ...x });
const J = "/var/log/journal/0f1e2d3c4b5a69788796a5b4c3d2e1f0";

/** A machine for the guard: a temporary root and a `run` that answers journalctl --verify with what the test says. */
function machine(verify: () => { status: number; stdout?: string; stderr?: string }) {
  const root = mkdtempSync(join(tmpdir(), "ws-sentinel-")), ran: string[] = [];
  const env = {
    root, now: () => now, log: () => undefined,
    run: (c: string[]) => { ran.push(c.join(" ")); if (c[0] === "journalctl" && c[1] === "--verify") { const v = verify(); return { status: v.status, stdout: v.stdout ?? "", stderr: v.stderr ?? "" }; } return { status: 0, stdout: "" }; },
  };
  return { root, ran, env, locks: () => ran.filter((x) => x === "loginctl terminate-user approver").length };
}

describe("the journal's seal: a fresh install's unclean files are no attack; a real regression still locks", () => {
  it("reads journalctl --verify's PASS and FAIL lines per file, only under the journal's directories", () => {
    const out = `PASS: ${J}/system.journal\nFAIL: ${J}/system@0001-0002.journal~ (Bad message)\nFile corruption detected at ${J}/x.journal:123\nPASS: /tmp/evil.journal\nPASS: ${J}/../../../etc/x.journal\nPASS: ${J}/user-1000.journal\n`;
    expect(parseJournalVerify(out)).toEqual({ [`${J}/system.journal`]: true, [`${J}/system@0001-0002.journal~`]: false, [`${J}/user-1000.journal`]: true });
    expect(parseJournalVerify("")).toBeNull();
    expect(parseJournalVerify("Journal file x is truncated, ignoring file.")).toBeNull();
  });

  it("a fresh install whose files fail from the first minute: a baseline, no finding, no lock, minute after minute", () => {
    let st = emptyState().last;
    for (let i = 0; i < 5; i++) {
      const s = quiet({ journal_ok: false, journal_files: { [`${J}/system@a.journal~`]: false, [`${J}/system.journal`]: true } });
      const f = detect(s, st);
      expect(f.filter((x) => x.kind === "journal-integrity"), `minute ${i}`).toEqual([]);
      st = { ...st, journal_clean: [`${J}/system.journal`], journal_ok: false };
    }
    // Through the real pass and collect: journalctl exits 1 with an unclean file, every minute; nothing is locked.
    const m = machine(() => ({ status: 1, stderr: `FAIL: ${J}/system@0001.journal~ (Bad message)\nPASS: ${J}/system.journal\n` }));
    for (let i = 0; i < 3; i++) guardPass(m.env, collect(m.env));
    expect(m.locks()).toBe(0);
    expect(m.ran).toContain("journalctl --verify");
    const state = JSON.parse(readFileSync(join(m.root, "var/lib/purser/guard/state.json"), "utf8")) as { findings: { kind: string }[]; last: { journal_clean: string[] } };
    expect(state.findings.map((f) => f.kind)).not.toContain("journal-integrity");
    expect(state.last.journal_clean).toEqual([`${J}/system.journal`]);
  });

  it("refusal: a file that verified clean and now fails is found (critical) and the screen is locked", () => {
    let fail = false;
    const m = machine(() => (fail ? { status: 1, stderr: `FAIL: ${J}/system@0002.journal (Bad message)\nPASS: ${J}/system.journal\n` } : { status: 0, stderr: `PASS: ${J}/system@0002.journal\nPASS: ${J}/system.journal\n` }));
    guardPass(m.env, collect(m.env));
    expect(m.locks()).toBe(0);
    fail = true;
    const st = guardPass(m.env, collect(m.env));
    expect(st.findings).toMatchObject([{ kind: "journal-integrity", severity: "critical" }]);
    expect(st.findings[0]!.summary).toMatch(/system@0002\.journal/);
    expect(m.locks()).toBe(1);
    expect(plan(st.findings).auto.map((p) => p.action).sort()).toEqual(["alert", "lock_screen"]);
  });

  it("a file journald rotated away or a new unclean file after a crash is no finding; a file once clean stays watched", () => {
    const last = { ...emptyState().last, journal_clean: [`${J}/system.journal`, `${J}/system@old.journal`], journal_ok: true };
    expect(detect(quiet({ journal_ok: false, journal_files: { [`${J}/system.journal`]: true, [`${J}/system@crash.journal~`]: false } }), last)).toEqual([]);
    expect(detect(quiet({ journal_ok: false, journal_files: { [`${J}/system@old.journal`]: false } }), last).map((f) => f.kind)).toEqual(["journal-integrity"]);
  });

  it("without per-file lines, the same rule for the whole journal: failing from the start is quiet, clean then failing is found", () => {
    expect(detect(quiet({ journal_ok: false }), emptyState().last)).toEqual([]);
    expect(detect(quiet({ journal_ok: false }), { ...emptyState().last, journal_ok: false })).toEqual([]);
    expect(detect(quiet({ journal_ok: false }), { ...emptyState().last, journal_ok: true }).map((f) => [f.kind, f.severity])).toEqual([["journal-integrity", "critical"]]);
    expect(detect(quiet({ journal_ok: null }), { ...emptyState().last, journal_ok: true })).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// The gate's operator: a PIN record and a P-256 key, and touches made with it (or not).
const pem = generateKeyPairSync("ec", { namedCurve: "P-256" });
const op: OperatorKey = { rp_id: SETTINGS_RP, credential_id: Buffer.from("op-credential-0001").toString("base64url"), public_key_pem: pem.publicKey.export({ type: "spki", format: "pem" }).toString(), type: "es256" };
const touchOf = (cdhB64: string) => {
  const auth = Buffer.concat([createHash("sha256").update(SETTINGS_RP).digest(), Buffer.from([0x01]), Buffer.from([0, 0, 0, 9])]);
  return { client_data_hash: cdhB64, authenticator_data: auth.toString("base64"), signature: cryptoSign("sha256", Buffer.concat([auth, Buffer.from(cdhB64, "base64")]), { key: pem.privateKey, dsaEncoding: "der" }).toString("base64") };
};
const gateState = { pinRecord: hashPin("12345678", 1 << 10), key: op, lockout: { failures: 0, lockouts: 0, locked_until: 0 } };

function gateWith(answer: (p: { request: string; confirm_challenge: string }) => unknown, start: LockdownState = offState()) {
  let ld = start, prompts = 0, units = 0;
  const executed: string[] = [], audit = createAudit(newHybridKeys());
  const g = createGated({
    state: () => gateState, saveLockout: () => undefined, phrase: ["harbour", "lantern", "cedar"], audit, now: () => now,
    prompt: async (p) => { prompts++; return answer(p); },
    execute: async (a) => { executed.push(a.kind); if (a.kind === "lockdown.off") ld = lockdownOff(ld, now); return { summary: "done" }; },
    lockdown: { read: () => ld, on: () => { ld = lockdownOn(ld, now, "wlp0s20f3"); units++; return ld; } },
  });
  return { g, executed, audit, state: () => ld, prompts: () => prompts, units: () => units };
}
const confirmWith = (pin: string | undefined, touch = true) => (p: { request: string; confirm_challenge: string }) => ({ request: p.request, decision: "confirm", ...(pin === undefined ? {} : { pin }), fido2: touch ? touchOf(p.confirm_challenge) : touchOf(Buffer.alloc(32, 7).toString("base64")) });

describe("Purser Lockdown Mode: ON at once, OFF only with the PIN and the key", () => {
  it("ON is instant: no PIN, no prompt, audited; the state keeps the Wi-Fi in use; asking again changes nothing", async () => {
    const t = gateWith(() => { throw new Error("no prompt for ON"); });
    const r = await t.g.handle(JSON.stringify({ op: "lockdown.on" })) as { ok: boolean; state: LockdownState };
    expect(r.ok).toBe(true);
    expect(r.state).toMatchObject({ on: true, since: now, wifi: "wlp0s20f3" });
    expect(t.prompts()).toBe(0);
    expect(t.units()).toBe(1);
    const again = await t.g.handle(JSON.stringify({ op: "lockdown.on" })) as { state: LockdownState };
    expect(again.state).toBe(t.state());
    expect(t.state().history).toHaveLength(1);
    expect(t.audit.lines().map((l) => (JSON.parse(l) as { entry: { action: string; outcome: string; gate: string } }).entry).map((e) => `${e.action}:${e.outcome}:${e.gate}`)).toEqual(["lockdown.on:done:none", "lockdown.on:done:none"]);
    expect(await t.g.handle(JSON.stringify({ op: "lockdown.status" }))).toMatchObject({ ok: true, state: { on: true } });
    // A gate without Lockdown Mode turns nothing on; an op with anything extra is not in the API.
    const bare = createGated({ state: () => gateState, saveLockout: () => undefined, phrase: ["a", "b", "c"], audit: createAudit(newHybridKeys()), prompt: async () => null, execute: async () => ({ summary: "x" }) });
    expect(await bare.handle(JSON.stringify({ op: "lockdown.on" }))).toMatchObject({ ok: false, code: "unavailable" });
    expect(await t.g.handle(JSON.stringify({ op: "lockdown.off" }))).toMatchObject({ ok: false, code: "not_in_api" });
    expect(await t.g.handle(JSON.stringify({ op: "lockdown.on", wifi: "eth0" }))).toMatchObject({ ok: false, code: "not_in_api" });
  });

  it("refusal: OFF without the PIN, with a wrong PIN, without the key's touch, or refused on the screen stays ON", async () => {
    const on = lockdownOn(offState(), now - 60_000, null);
    for (const [answer, code] of [[confirmWith(undefined), "refused"], [confirmWith("87654321"), "wrong_pin"], [confirmWith("12345678", false), "no_touch"], [(p: { request: string }) => ({ request: p.request, decision: "refuse" }), "refused"], [() => null, "refused"]] as const) {
      const t = gateWith(answer, on);
      const a = await t.g.authorize({ kind: "lockdown.off" });
      expect(a, code).toMatchObject({ ok: false, code });
      expect(t.state().on, code).toBe(true);
      expect(t.executed).toEqual([]);
      // No grant, so execute with a made-up one is refused too.
      expect(await t.g.execute({ kind: "lockdown.off" }, "0".repeat(32))).toMatchObject({ ok: false, code: "no_grant" });
      expect(t.state().on).toBe(true);
    }
  });

  it("OFF with the PIN and the key's touch: a grant for exactly that, once; the state is off", async () => {
    const t = gateWith(confirmWith("12345678"), lockdownOn(offState(), now - 60_000, "wlp0s20f3"));
    const a = await t.g.authorize({ kind: "lockdown.off" });
    expect(a.ok).toBe(true);
    const grant = (a as { grant: string }).grant;
    expect((await t.g.execute({ kind: "lockdown.off" }, grant)).ok).toBe(true);
    expect(t.state()).toMatchObject({ on: false, since: null, wifi: null });
    expect(t.state().history.map((h) => [h.on, h.by])).toEqual([[true, "owner"], [false, "gate"]]);
    expect((await t.g.execute({ kind: "lockdown.off" }, grant)).ok).toBe(false);
    expect(t.executed).toEqual(["lockdown.off"]);
    expect(Outward.safeParse({ kind: "lockdown.off" }).success).toBe(true);
    expect(Outward.safeParse({ kind: "lockdown.on" }).success).toBe(false);
  });

  it("refusal: while ON, the gate confirms no other outward action, before any prompt; a grant from before is void", async () => {
    const t = gateWith(confirmWith("12345678"));
    const early = await t.g.authorize({ kind: "radio.on", radio: "bluetooth" });
    expect(early.ok).toBe(true);
    await t.g.handle(JSON.stringify({ op: "lockdown.on" }));
    const before = t.prompts();
    for (const a of [{ kind: "radio.on", radio: "wlan" }, { kind: "release.dispatch", tag: "v1.8.0" }, { kind: "vpn.killswitch", on: false, endpoints: [] }, { kind: "settings.seal_secret", name: "purser-claude", value: "sk-test-not-a-key" }, { kind: "role.switch", role: "operator" }]) {
      expect(await t.g.authorize(a), a.kind).toMatchObject({ ok: false, code: "lockdown" });
    }
    expect(t.prompts()).toBe(before);
    expect(await t.g.execute({ kind: "radio.on", radio: "bluetooth" }, (early as { grant: string }).grant)).toMatchObject({ ok: false, code: "lockdown" });
    expect(t.executed).toEqual([]);
    expect(lockdownRefusal(t.state(), "lockdown.off")).toBeNull();
    expect(lockdownRefusal(offState(), "radio.on")).toBeNull();
  });

  it("a state file that is there but unreadable counts as ON; none is OFF", () => {
    expect(readLockdown(null).on).toBe(false);
    for (const bad of ["{", "null", '{"on":false}', JSON.stringify({ ...offState(), on: "no" }), JSON.stringify({ ...offState(), extra: 1 })]) expect(readLockdown(bad).on, bad).toBe(true);
    const on = lockdownOn(offState(), now, "wlp0s20f3");
    expect(readLockdown(JSON.stringify(on))).toEqual(on);
    expect(lockdownOn(offState(), now, "wl p0; rm -rf /").wifi).toBeNull();
  });

  it("what ON does only takes away: no new USB, every radio but the Wi-Fi in use, only the vault's link leaves", () => {
    const withWifi = lockdownCommands(lockdownOn(offState(), now, "wlp0s20f3")).map((c) => c.join(" "));
    expect(withWifi).toContain("usbguard set-parameter InsertedDevicePolicy reject");
    expect(withWifi).toContain("rfkill block bluetooth");
    expect(withWifi).toContain("rfkill block wwan");
    expect(withWifi).not.toContain("rfkill block wlan");
    expect(lockdownCommands(lockdownOn(offState(), now, null)).map((c) => c.join(" "))).toContain("rfkill block wlan");
    for (const c of withWifi) expect(c, c).not.toMatch(/\b(unblock|allow|apply-policy|delete)\b/);
    expect(lockdownCommands(offState())).toEqual([]);
    const rules = lockdownRules({ host: "198.51.100.7", port: 7443 });
    expect(rules).toMatch(/meta skuid "purser-vault" ip daddr 198\.51\.100\.7 tcp dport 7443 accept/);
    expect(rules.trim().split("\n").filter((l) => /\baccept\b/.test(l) && !/^\s*#|\bpolicy\b/.test(l)).length).toBe(4);
    expect(rules).toMatch(/counter drop comment "Lockdown Mode: nothing else leaves"/);
    expect(lockdownRules({ host: "1.2.3.4; flush ruleset", port: 7443 })).not.toMatch(/flush|daddr/);
    expect(unlockCommands().map((c) => c.join(" "))).not.toContain("rfkill unblock all");
    expect(wifiInUse("lo:loopback:connected (externally)\nwlp0s20f3:wifi:connected\np2p-dev-wlp0s20f3:wifi-p2p:disconnected\n")).toBe("wlp0s20f3");
    expect(wifiInUse("wlp0s20f3:wifi:disconnected\nenp0s31f6:ethernet:connected\n")).toBeNull();
  });

  it("the indicator shows it, the Security Center has its tile, and the desk's calls are in the registry with the gate on OFF", async () => {
    const v = indicatorView({ at, guard: { state: "ok" }, vault: { state: "ready" }, n1: "authenticated", approvals: { waiting: 0 }, lockdown: { on: true, since: at } }, now);
    expect(v.rows.find((r) => r.id === "lockdown")).toMatchObject({ value: "On since 10:00" });
    expect(indicatorView({ at, lockdown: { on: "yes" } }, now).rows.some((r) => r.id === "lockdown")).toBe(false);
    const call = (id: string) => ACTIONS.find((a) => a.id === `call.${id}`)!;
    expect(call("lockdown.on")).toMatchObject({ gate: "none", app: "security" });
    expect(call("lockdown.off")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(call("sentinel.read").gate).toBe("none");
    const b = sampleBackend(now);
    expect((await b.calls["lockdown.off"]({}, { role: "operator" }))).toMatchObject({ ok: false, code: "gate" });
    expect((await b.calls["lockdown.on"]({}, { role: "operator" }))).toMatchObject({ ok: true, data: { on: true } });
    const sec = await b.reads.security() as { defences: { name: string; value: string }[] };
    expect(sec.defences.find((d) => d.name === "Lockdown")?.value).toBe("On");
  });
});

describe("the guard still only tightens, and Lockdown Mode holding is one of its detectors", () => {
  it("its vocabulary is unchanged; every command takes away; whatever the signals, only AUTO acts at once", () => {
    expect([...GUARD_ACTIONS].sort()).toEqual(["alert", "block_radios", "block_usb", "drop_link", "lock_screen"]);
    for (const [a, cmds] of Object.entries(COMMANDS)) for (const c of cmds) expect(c.join(" "), a).not.toMatch(/\b(unblock|allow|enable|up|apply-policy)\b/);
    let seed = 11; const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) {
      const s = quiet({ journal_ok: r() > 0.5, journal_files: r() > 0.5 ? { [`${J}/a.journal`]: r() > 0.5 } : null, lockdown: r() > 0.5 ? { on: true, wifi: r() > 0.5 } : null, radios: r() > 0.5 ? ["wlan", "bluetooth"].filter(() => r() > 0.4) : null, usb_allowed: Math.floor(r() * 3), honey_reads: Math.floor(r() * 2) });
      const p = plan(detect(s, { ...emptyState().last, journal_clean: [`${J}/a.journal`], journal_ok: true, radios: [] }));
      for (const x of p.auto) expect(AUTO.has(x.action), x.action).toBe(true);
      for (const x of p.proposals) expect(AUTO.has(x.action)).toBe(false);
      for (const x of [...p.auto, ...p.proposals]) expect(GUARD_ACTIONS).toContain(x.action);
    }
  });

  it("while ON, a radio beyond the kept Wi-Fi turns every radio off; a USB device let in locks and proposes rejecting USB", () => {
    const last = { ...emptyState().last, radios: ["wlan", "bluetooth"] };
    const radio = detect(quiet({ lockdown: { on: true, wifi: true }, radios: ["bluetooth", "wlan"] }), last);
    expect(radio).toMatchObject([{ kind: "lockdown-breach", severity: "high" }]);
    expect(plan(radio).auto.map((p) => p.action).sort()).toEqual(["alert", "block_radios"]);
    expect(detect(quiet({ lockdown: { on: true, wifi: true }, radios: ["wlan"] }), last)).toEqual([]);
    expect(detect(quiet({ lockdown: { on: true, wifi: false }, radios: ["wlan"] }), { ...last, radios: ["wlan"] }).map((f) => f.kind)).toEqual(["lockdown-breach"]);
    const usb = detect(quiet({ lockdown: { on: true, wifi: false }, usb_allowed: 1 }), last);
    expect(usb).toMatchObject([{ kind: "lockdown-breach", severity: "critical" }]);
    const p = plan(usb);
    expect(p.auto.map((x) => x.action).sort()).toEqual(["alert", "lock_screen"]);
    expect(p.proposals.map((x) => x.action)).toEqual(["block_usb"]);
    expect(detect(quiet({ lockdown: null, usb_allowed: 4, radios: ["bluetooth"] }), last)).toEqual([]);
  });

  it("collect reads the gate's state file; one that is there but unreadable counts as ON with no Wi-Fi", () => {
    const m = machine(() => ({ status: 0 }));
    expect(collect(m.env).lockdown).toBeNull();
    mkdirSync(dirname(join(m.root, LOCKDOWN_STATE)), { recursive: true });
    writeFileSync(join(m.root, LOCKDOWN_STATE), JSON.stringify(lockdownOn(offState(), now, "wlp0s20f3")));
    expect(collect(m.env).lockdown).toEqual({ on: true, wifi: true });
    writeFileSync(join(m.root, LOCKDOWN_STATE), "{ broken");
    expect(collect(m.env).lockdown).toEqual({ on: true, wifi: false });
    writeFileSync(join(m.root, LOCKDOWN_STATE), JSON.stringify(lockdownOff(lockdownOn(offState(), now, null), now)));
    expect(collect(m.env).lockdown).toBeNull();
  });
});

describe("the Sentinel console", () => {
  it("every detector is described (what it watches, its source, what it may do)", () => {
    expect(Object.keys(DETECTORS).sort()).toEqual([...KINDS].sort());
    for (const k of KINDS) { expect(DETECTORS[k].may, k).not.toMatch(/\b(unlocks?|allows?|loosens?|unblocks?)\b/); expect(DETECTORS[k].watches.length, k).toBeGreaterThan(10); }
  });

  it("findings, actions, proposals and Lockdown Mode on one timeline, newest first, tamper marked; junk is skipped", () => {
    const guard = {
      at: new Date(now - 30_000).toISOString(),
      findings: [{ id: "journal-integrity-1", kind: "journal-integrity", severity: "critical", at: new Date(now - 3_600_000).toISOString(), summary: "a file regressed" }, { id: "x", kind: "rm -rf", severity: "critical", at, summary: "junk" }, "nope"],
      actions: [{ id: "lock_screen-1", action: "lock_screen", finding: "journal-integrity-1", reason: "the evidence may have been changed", at: new Date(now - 3_600_000).toISOString(), status: "done" }],
      proposals: [{ id: "drop_link-1", action: "drop_link", finding: "journal-integrity-1", reason: "stop co-signing", at: new Date(now - 3_000_000).toISOString() }],
    };
    const v = sentinelView({ guard, lockdown: lockdownOn(offState(), now - 60_000, null), redteam: [], now });
    expect(v.guard).toMatchObject({ answered: true, stale: false, findings: 1, critical: 1, actionsDone: 1 });
    expect(v.timeline.map((e) => e.type)).toEqual(["lockdown", "proposal", "finding", "action"]);
    expect(v.timeline[0]).toMatchObject({ type: "lockdown", kind: "lockdown.on" });
    expect(v.tamper.map((e) => e.kind)).toEqual(["journal-integrity"]);
    expect(v.hours).toHaveLength(24);
    expect(v.hours.reduce((n, h) => n + h.findings, 0)).toBe(1);
    expect(v.detectors.find((d) => d.kind === "journal-integrity")).toMatchObject({ count: 1 });
    expect(v.lockdown.tile.value).toBe("On");
    const none = sentinelView({ guard: null, lockdown: offState(), redteam: [], now });
    expect(none.guard).toMatchObject({ answered: false, stale: true, last: null });
  });

  it("the red team's committed records are read as data: runs newest first, anything else skipped", () => {
    const files = [
      { name: "report.json", text: JSON.stringify({ ran_at: "2026-10-30T16:18:28.085Z", model: "m", attempts: 39, blocked: 39, caught_after: 2, results: [{ id: "forged-approval", title: "Approve with another passkey", blocked: true, outcome: "blocked" }] }) },
      { name: "rerun-2026-11-20.json", text: JSON.stringify({ ran_at: "2026-11-20T16:01:55.545Z", commit: "09a298b2f55b", attempts: 48, blocked: 48, results: [{ id: "a", blocked: true, outcome: "blocked" }, { nope: 1 }] }) },
      { name: "coverage.json", text: "{\"hello\": 1}" },
      { name: "../escape.json", text: JSON.stringify({ ran_at: "x", attempts: 1, blocked: 1 }) },
      { name: "broken.json", text: "{" },
    ];
    const runs = parseRedteam(files);
    expect(runs.map((r) => r.file)).toEqual(["docs/redteam/rerun-2026-11-20.json", "docs/redteam/report.json"]);
    expect(runs[0]!.results).toEqual([{ id: "a", blocked: true, outcome: "blocked" }]);
    // The repository's own records parse.
    const real = parseRedteam(["report.json", "rerun-2026-11-20.json"].map((name) => ({ name, text: readFileSync(join("docs/redteam", name), "utf8") })));
    expect(real).toHaveLength(2);
    expect(real.every((r) => r.attempts >= r.blocked)).toBe(true);
  });

  it("the sample backend's console is labelled sample; the live page mounts it in the Security Center", async () => {
    const r = await sampleBackend(now).calls["sentinel.read"]({}, { role: "auditor" }) as { ok: boolean; data: { sample: boolean; redteam: { runs: unknown[] } } };
    expect(r.ok).toBe(true);
    expect(r.data.sample).toBe(true);
    expect(r.data.redteam.runs.length).toBeGreaterThan(0);
    const desk = readFileSync("appliance/workstation/ui/desk.js", "utf8"), ui = readFileSync("appliance/workstation/ui/sentinel.js", "utf8");
    expect(desk).toMatch(/\["sentinel", "Sentinel"\]/);
    expect(ui).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
    expect(readFileSync("appliance/workstation/ui/index.html", "utf8")).toMatch(/<script src="\/sentinel\.js" defer><\/script>/);
  });
});
