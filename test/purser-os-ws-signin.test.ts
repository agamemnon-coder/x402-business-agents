// Purser OS Workstation, Settings, Sign-in (appliance/workstation/src/signin.ts): what the page reads (fingers by name,
// login keys by short id, the gate's PIN and key as enrolled or not), and the gate's one sign-in op, which only removes:
// anything that would add a key or loosen sign-in is refused and audited, and the last login key is never removed
// while the PIN-plus-key rule is on. The root helper (purser-signin-remove) runs here against fakes in a temp dir.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { newHybridKeys } from "../appliance/shell/src/admin.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { createGated, type GatedDeps } from "../appliance/workstation/src/gated.js";
import { CALL_IDS, actionById } from "../appliance/workstation/src/actions.js";
import { CONTROLS, PAGES, planSet, readPage, type SystemDeps } from "../appliance/workstation/src/systemSettings.js";
import { desktopOwner, planSigninRemoval, SIGNIN_PATHS, SIGNIN_RULE, SigninHelperResult, signinKeys, signinOperator } from "../appliance/workstation/src/signin.js";
import { sampleSystem } from "../appliance/workstation/branding/sampleSystem.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const WS = join(import.meta.dirname, "../appliance/workstation");
const HELPER = join(WS, "rootfs/usr/libexec/purser/purser-signin-remove");
const RF_ON = JSON.stringify({ rfkilldevices: [{ type: "wlan", soft: "unblocked", hard: "unblocked" }] });
const NOW = Date.parse("2026-12-04T14:08:00Z");
// Made-up pam_u2f lines (not keys): two credentials for "owner", one for "other".
const KH1 = "c2lnbmluLXRlc3QtaGFuZGxlLW9uZQ", KH2 = "c2lnbmluLXRlc3QtaGFuZGxlLXR3bw", KH3 = "c2lnbmluLXRlc3QtaGFuZGxlLXRocmVl";
const cred = (kh: string, opts = "+presence") => `${kh},c2lnbmluLXRlc3QtcHVibGljLWtleQ,es256,${opts}`;
const MAP = `owner:${cred(KH1)}:${cred(KH2, "+presence+pin")}\nother:${cred(KH3)}\n`;
const ids = (text: string, user = "owner") => signinKeys(text, user)!.keys.map((k) => k.id);
const ctx = (mappings: string | null, o: { owner?: string | null; role?: string } = {}) => ({ mappings, owner: o.owner === undefined ? "owner" : o.owner, role: o.role ?? "operator" });

describe("what the Sign-in page reads", () => {
  it("fingers by name, keys by a short id (never the handle or the public key), the gate's key and PIN as enrolled or not", async () => {
    const r = await readPage("signin", sampleSystem(() => RF_ON));
    expect(r).toMatchObject({ page: "signin", user: "owner", fingerprints: { reader: "Synaptics Sensors", fingers: ["right-index-finger"] }, keys: { count: 2, required: true, otherUsers: 0 }, operator: { key: true, pin: true } });
    const k = r.keys as { keys: { id: string }[] };
    for (const x of k.keys) expect(x.id).toMatch(/^[0-9a-f]{16}$/);
    const text = JSON.stringify(r);
    expect(text).not.toMatch(/c2FtcGxl/); // no handle, no public key, no credential id of the sample's
    const keys = signinKeys(MAP, "owner")!;
    expect(keys).toMatchObject({ count: 2, required: true, otherUsers: 1 });
    expect(keys.keys.map((x) => x.pinOrUv)).toEqual([false, true]);
    expect(JSON.stringify(keys)).not.toContain(KH1);
    expect(JSON.stringify(keys)).not.toContain("c2lnbmluLXRlc3QtcHVibGljLWtleQ");
  });
  it("a missing mappings file is no key (the password alone signs in); an unreadable one, or no way to tell, is 'not known'", async () => {
    const base = sampleSystem(() => RF_ON);
    const none: SystemDeps = { ...base, exists: (p) => p !== SIGNIN_PATHS.u2fKeys && base.exists!(p) };
    expect((await readPage("signin", none)).keys).toEqual({ count: 0, required: false, otherUsers: 0, keys: [] });
    const unreadable: SystemDeps = { ...base, readText: (p) => (p === SIGNIN_PATHS.u2fKeys ? null : base.readText(p)) };
    expect((await readPage("signin", unreadable)).keys).toBeNull();
    const blind: SystemDeps = { run: () => ({ status: 1, stdout: "", stderr: "no" }), readText: () => null, user: "owner" };
    expect(await readPage("signin", blind)).toEqual({ page: "signin", user: "owner", fingerprints: null, keys: null, operator: null });
    expect(signinKeys(MAP, "Robert'); --")).toBeNull();
  });
  it("the operator: the key's record must have its shape; the PIN record is only checked to be there, never read", async () => {
    expect(signinOperator(JSON.stringify({ rp_id: "purser-os.settings", credential_id: "c2lnbmluLW9wZXJhdG9yLWlk", type: "es256" }), true, true)).toEqual({ key: true, pin: true });
    expect(signinOperator("{not json", true, true)).toEqual({ key: false, pin: true });
    expect(signinOperator(null, false, false)).toEqual({ key: false, pin: false });
    const reads: string[] = [];
    const base = sampleSystem(() => RF_ON);
    await readPage("signin", { ...base, readText: (p) => { reads.push(p); return base.readText(p); } });
    expect(reads).not.toContain(SIGNIN_PATHS.operatorPin);
  });
});

describe("the plan: a removal and nothing else; never the last login key", () => {
  it("the gate decides the user (the desktop owner): another user, root, no owner, or a role that may not, is refused", () => {
    const [a] = ids(MAP);
    expect(planSigninRemoval({ kind: "fingerprints" }, ctx(null))).toMatchObject({ ok: true, removal: { user: "owner" }, line: "fingerprints owner\n" });
    expect(planSigninRemoval({ kind: "u2f", id: a }, ctx(MAP))).toMatchObject({ ok: true, removal: { user: "owner" } });
    for (const user of ["other", "root", "nobody", "../owner"]) {
      expect(planSigninRemoval({ kind: "fingerprints", user }, ctx(MAP)), user).toMatchObject({ ok: false, code: "not_owner" });
      expect(planSigninRemoval({ kind: "u2f", user, id: ids(MAP, "other")[0] }, ctx(MAP)), user).toMatchObject({ ok: false, code: "not_owner" });
    }
    for (const owner of [null, "root", "Bad User", ""]) expect(planSigninRemoval({ kind: "fingerprints" }, ctx(MAP, { owner })), String(owner)).toMatchObject({ ok: false, code: "no_owner" });
    for (const role of ["auditor", "system", ""]) expect(planSigninRemoval({ kind: "fingerprints" }, ctx(MAP, { role })), role).toMatchObject({ ok: false, code: "role" });
  });
  it("the desktop owner is purser-desktop's first member with a uid of 1000 or more; never root, never a system user", () => {
    const passwd = "root:x:0:0::/root:/bin/bash\nsvc:x:990:990::/:/sbin/nologin\nowner:x:1000:1000::/home/owner:/bin/bash\nother:x:1001:1001::/home/other:/bin/bash\n";
    expect(desktopOwner("wheel:x:10:owner\npurser-desktop:x:977:owner,other\n", passwd)).toBe("owner");
    expect(desktopOwner("purser-desktop:x:977:root,owner\n", passwd)).toBeNull();
    expect(desktopOwner("purser-desktop:x:977:svc\n", passwd)).toBeNull();
    expect(desktopOwner("purser-desktop:x:977:\n", passwd)).toBeNull();
    expect(desktopOwner("purser-desktop:x:977:ghost\n", passwd)).toBeNull();
    expect(desktopOwner(null, passwd)).toBeNull();
  });
  it("removes fingerprints, or one key that is not the last", () => {
    expect(planSigninRemoval({ kind: "fingerprints", user: "owner" }, ctx(null))).toMatchObject({ ok: true, line: "fingerprints owner\n" });
    const [a] = ids(MAP);
    expect(planSigninRemoval({ kind: "u2f", user: "owner", id: a }, ctx(MAP))).toMatchObject({ ok: true, line: `u2f owner ${a}\n`, left: 1 });
  });
  it("refuses anything that would add a key or a finger, or carries key material, as not a removal", () => {
    const [a] = ids(MAP);
    for (const bad of [
      { kind: "u2f.add", user: "owner", credential: cred(KH1) },
      { kind: "fingerprints.enrol", user: "owner" },
      { kind: "enrol", user: "owner" },
      { kind: "u2f", user: "owner", id: a, add: cred(KH3) },
      { kind: "u2f", user: "owner", id: a, publicKey: "c2lnbmluLXRlc3QtcHVibGljLWtleQ" },
      { kind: "u2f", user: "owner", id: KH1 },
      { kind: "rule.off", user: "owner" },
      { kind: "operator.replace" },
      null, "fingerprints owner",
    ]) expect(planSigninRemoval(bad, ctx(MAP)), JSON.stringify(bad)).toMatchObject({ ok: false, code: "not_removal" });
    // A user field that tries to smuggle another word into the helper's line is not the owner: refused before any line is made.
    for (const bad of [{ kind: "u2f", user: "owner;id", id: a }, { kind: "fingerprints", user: "owner\nu2f owner 0000000000000000" }]) expect(planSigninRemoval(bad, ctx(MAP)), JSON.stringify(bad)).toMatchObject({ ok: false, code: "not_owner" });
  });
  it("refuses the last login key while the PIN-plus-key rule is on, a key not enrolled, and an unreadable file", () => {
    const one = `owner:${cred(KH1)}\n`;
    expect(planSigninRemoval({ kind: "u2f", user: "owner", id: ids(one)[0] }, ctx(one))).toMatchObject({ ok: false, code: "last_key" });
    expect(planSigninRemoval({ kind: "u2f", user: "owner", id: "0123456789abcdef" }, ctx(MAP))).toMatchObject({ ok: false, code: "not_enrolled" });
    expect(planSigninRemoval({ kind: "u2f", user: "owner", id: ids(MAP, "other")[0] }, ctx(MAP))).toMatchObject({ ok: false, code: "not_enrolled" });
    expect(planSigninRemoval({ kind: "u2f", user: "owner", id: ids(MAP)[0] }, ctx(null))).toMatchObject({ ok: false, code: "not_known" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
type SigninDeps = NonNullable<GatedDeps["signin"]>;
const gateWith = (part: (Pick<SigninDeps, "mappings" | "remove"> & Partial<SigninDeps>) | undefined) => {
  const signin: SigninDeps | undefined = part ? { owner: () => "owner", role: () => "operator", ...part } : undefined;
  const audit = createAudit(newHybridKeys());
  let prompted = 0;
  const g = createGated({ state: () => ({ pinRecord: null, key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }), saveLockout: () => undefined, phrase: ["a", "b", "c"], audit, prompt: async () => { prompted++; return null; }, execute: async () => ({ summary: "x" }), ...(signin ? { signin } : {}) });
  const entries = () => audit.lines().map((l) => (JSON.parse(l) as { entry: { action: string; outcome: string; gate: string; detail: string } }).entry);
  return { g, entries, prompted: () => prompted, audit };
};
const ask = (g: ReturnType<typeof createGated>, what: unknown) => g.handle(JSON.stringify({ op: "signin.remove", what }));

describe("the gate's op signin.remove: only removes, each audited, no PIN asked", () => {
  it("a removal runs the helper with the checked line, and its answer is parsed; done is audited", async () => {
    const lines: string[] = [];
    let map = MAP;
    const { g, entries, prompted } = gateWith({ mappings: () => map, remove: (line) => { lines.push(line); if (line.startsWith("u2f")) { map = `owner:${cred(KH2)}\n`; return { v: 1, ok: true, kind: "u2f", left: 1 }; } return { v: 1, ok: true, kind: "fingerprints", left: 0 }; } });
    const [a] = ids(MAP);
    expect(await ask(g, { kind: "u2f", user: "owner", id: a })).toEqual({ ok: true, kind: "u2f", left: 1 });
    expect(await ask(g, { kind: "fingerprints", user: "owner" })).toEqual({ ok: true, kind: "fingerprints", left: 0 });
    expect(lines).toEqual([`u2f owner ${a}\n`, "fingerprints owner\n"]);
    expect(entries().map((e) => `${e.action}:${e.outcome}:${e.gate}`)).toEqual(["signin.remove:done:none", "signin.remove:done:none"]);
    expect(prompted()).toBe(0);
  });
  it("refuses (and audits) an add, extra key material, the last key; the helper is never started for them", async () => {
    let started = 0;
    const one = `owner:${cred(KH1)}\n`;
    const { g, entries } = gateWith({ mappings: () => one, remove: () => { started++; return { v: 1, ok: true, kind: "u2f", left: 0 }; } });
    expect(await ask(g, { kind: "u2f.add", user: "owner", credential: cred(KH3) })).toMatchObject({ ok: false, code: "not_removal" });
    expect(await ask(g, { kind: "u2f", user: "owner", id: ids(one)[0], add: cred(KH3) })).toMatchObject({ ok: false, code: "not_removal" });
    expect(await ask(g, { kind: "u2f", user: "owner", id: ids(one)[0] })).toMatchObject({ ok: false, code: "last_key" });
    expect(started).toBe(0);
    expect(entries().map((e) => `${e.action}:${e.outcome}`)).toEqual(["signin.remove:refused", "signin.remove:refused", "signin.remove:refused"]);
    expect(entries()[2]!.detail).toMatch(/password alone/);
    // No other op of the gate adds a sign-in method: an "add" or "enrol" op is not in its API at all.
    for (const op of ["signin.add", "signin.enrol", "u2f.add", "fingerprints.enrol", "signin.rule"]) expect(await g.handle(JSON.stringify({ op, what: { kind: "u2f", user: "owner" } })), op).toMatchObject({ ok: false, code: "not_in_api" });
    expect(await g.handle(JSON.stringify({ op: "signin.remove", what: { kind: "fingerprints", user: "owner" }, add: true }))).toMatchObject({ ok: false, code: "not_in_api" });
  });
  it("refuses (and audits) another user's, root's, with no owner, and for the auditor role; the helper is never started", async () => {
    let started = 0;
    const remove = () => { started++; return { v: 1, ok: true, kind: "fingerprints", left: 0 }; };
    const { g, entries } = gateWith({ mappings: () => MAP, remove });
    expect(await ask(g, { kind: "fingerprints", user: "other" })).toMatchObject({ ok: false, code: "not_owner" });
    expect(await ask(g, { kind: "fingerprints", user: "root" })).toMatchObject({ ok: false, code: "not_owner" });
    expect(await ask(g, { kind: "u2f", user: "other", id: ids(MAP, "other")[0] })).toMatchObject({ ok: false, code: "not_owner" });
    const aud = gateWith({ mappings: () => MAP, remove, role: () => "auditor" });
    expect(await ask(aud.g, { kind: "fingerprints" })).toMatchObject({ ok: false, code: "role" });
    const rootOwner = gateWith({ mappings: () => MAP, remove, owner: () => "root" });
    expect(await ask(rootOwner.g, { kind: "fingerprints" })).toMatchObject({ ok: false, code: "no_owner" });
    expect(started).toBe(0);
    expect([...entries(), ...aud.entries(), ...rootOwner.entries()].map((e) => e.outcome)).toEqual(["refused", "refused", "refused", "refused", "refused"]);
    // The removal the gate runs is always for the owner, whoever the desk says it is.
    const lines: string[] = [];
    const ok = gateWith({ mappings: () => MAP, remove: (line) => { lines.push(line); return { v: 1, ok: true, kind: "fingerprints", left: 0 }; } });
    expect(await ask(ok.g, { kind: "fingerprints", user: "owner" })).toMatchObject({ ok: true });
    expect(await ask(ok.g, { kind: "fingerprints" })).toMatchObject({ ok: true });
    expect(lines).toEqual(["fingerprints owner\n", "fingerprints owner\n"]);
  });
  it("a helper answer that is not one it gives, a helper refusal, a helper that throws: never reported done", async () => {
    for (const [answer, code, outcome] of [[{ v: 1, ok: true, kind: "u2f", left: 1, handle: KH1 }, "failed", "failed"], ["ok", "failed", "failed"], [null, "failed", "failed"], [{ v: 1, ok: false, code: "last_key" }, "last_key", "refused"]] as const) {
      const { g, entries } = gateWith({ mappings: () => MAP, remove: () => answer });
      expect(await ask(g, { kind: "u2f", user: "owner", id: ids(MAP)[0] }), JSON.stringify(answer)).toMatchObject({ ok: false, code });
      expect(entries().map((e) => e.outcome)).toEqual([outcome]);
    }
    const { g, entries } = gateWith({ mappings: () => MAP, remove: () => { throw new Error("systemctl failed"); } });
    expect(await ask(g, { kind: "fingerprints", user: "owner" })).toMatchObject({ ok: false, code: "failed" });
    expect(entries().map((e) => e.outcome)).toEqual(["failed"]);
    expect(await gateWith(undefined).g.handle(JSON.stringify({ op: "signin.remove", what: { kind: "fingerprints", user: "owner" } }))).toMatchObject({ ok: false, code: "unavailable" });
  });
  it("the helper's answer schema has room for a count and fixed words only", () => {
    expect(SigninHelperResult.safeParse({ v: 1, ok: true, kind: "u2f", left: 2 }).success).toBe(true);
    expect(SigninHelperResult.safeParse({ v: 1, ok: false, code: "last_key" }).success).toBe(true);
    expect(SigninHelperResult.safeParse({ v: 1, ok: false, code: "last_key", reason: KH1 }).success).toBe(false);
    expect(SigninHelperResult.safeParse({ v: 1, ok: true, kind: "u2f.add", left: 2 }).success).toBe(false);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the root helper purser-signin-remove (bash, against fakes)", () => {
  const dir = mkdtempSync(join(tmpdir(), "purser-signin-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, "bin"), map = join(dir, "purser-u2f-keys"), req = join(dir, "req"), out = join(dir, "out.json"), log = join(dir, "fprintd.log");
  spawnSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "getent"), [
    "#!/bin/bash",
    'if [[ "$1" == group ]]; then [[ "$2" == purser-desktop ]] && echo "purser-desktop:x:977:owner,other"; exit 0; fi',
    'case "$2" in owner) echo "owner:x:1000:1000::/home/owner:/bin/bash";; other) echo "other:x:1001:1001::/home/other:/bin/bash";; root) echo "root:x:0:0::/root:/bin/bash";; svc) echo "svc:x:990:990::/:/sbin/nologin";; *) exit 2;; esac',
    "",
  ].join("\n"));
  writeFileSync(join(bin, "fprintd-delete"), `#!/bin/bash\necho "$*" >>${JSON.stringify(log)}\n`);
  for (const f of ["getent", "fprintd-delete"]) chmodSync(join(bin, f), 0o755);
  const run = (line: string) => {
    writeFileSync(req, line); rmSync(out, { force: true });
    const r = spawnSync(HELPER, [], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_U2F_MAPPINGS: map, PURSER_SIGNIN_REQUEST: req, PURSER_SIGNIN_RESULT: out } });
    return { status: r.status, answer: existsSync(out) ? SigninHelperResult.parse(JSON.parse(readFileSync(out, "utf8"))) : null, stderr: r.stderr };
  };
  it("names a key by the same short id as the page, removes exactly that one, keeps the other users' lines", () => {
    writeFileSync(map, MAP);
    const [a, b] = ids(MAP);
    const r = run(`u2f owner ${a}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(r.answer).toEqual({ v: 1, ok: true, kind: "u2f", left: 1 });
    const after = readFileSync(map, "utf8");
    expect(ids(after)).toEqual([b]);
    expect(after).toContain(`other:${cred(KH3)}\n`);
    expect(after).not.toContain(KH1);
  });
  it("refuses the last key (the PIN-plus-key rule), an unknown id, an unknown user, and anything that is not a removal; the file is unchanged", () => {
    writeFileSync(map, `owner:${cred(KH2)}\nother:${cred(KH3)}\n`);
    const before = readFileSync(map, "utf8");
    const [only] = ids(before);
    for (const [line, code] of [
      [`u2f owner ${only}\n`, "last_key"],
      ["u2f owner 0123456789abcdef\n", "not_enrolled"],
      [`u2f nobody ${only}\n`, "no_user"],
      [`u2f other ${ids(before, "other")[0]}\n`, "not_owner"],
      [`u2f root ${only}\n`, "not_owner"],
      ["fingerprints root\n", "not_owner"],
      ["fingerprints other\n", "not_owner"],
      ["fingerprints svc\n", "not_owner"],
      [`u2f owner ${only} ${cred(KH1)}\n`, "not_removal"],
      [`add owner ${cred(KH1)}\n`, "not_removal"],
      [`u2f.add owner ${only}\n`, "not_removal"],
      ["enrol owner\n", "not_removal"],
      [`u2f owner ${KH1}\n`, "not_removal"],
      ["fingerprints owner extra\n", "not_removal"],
      ["fingerprints Owner;reboot\n", "not_removal"],
      ["", "not_removal"],
    ] as const) {
      const r = run(line);
      expect(r.status, line).toBe(3);
      expect(r.answer, line).toEqual({ v: 1, ok: false, code });
      expect(readFileSync(map, "utf8"), line).toBe(before);
    }
    expect(existsSync(log)).toBe(false);
  });
  it("never writes through a planted name: a symlinked answer or .part file is replaced, its target untouched; nothing is left behind", () => {
    const victim = join(dir, "victim"), aside = join(dir, "aside");
    spawnSync("mkdir", ["-p", aside]);
    writeFileSync(victim, "do not touch\n");
    writeFileSync(map, MAP);
    const before = readFileSync(map, "utf8");
    rmSync(`${out}.part`, { force: true });
    symlinkSync(victim, `${out}.part`);
    writeFileSync(req, "u2f owner 0123456789abcdef\n");
    rmSync(out, { force: true });
    symlinkSync(victim, out);
    const r = spawnSync(HELPER, [], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_U2F_MAPPINGS: map, PURSER_SIGNIN_REQUEST: req, PURSER_SIGNIN_RESULT: out } });
    expect(r.status).toBe(3);
    expect(readFileSync(victim, "utf8")).toBe("do not touch\n");
    expect(lstatSync(out).isSymbolicLink()).toBe(false);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ v: 1, ok: false, code: "not_enrolled" });
    expect(readFileSync(map, "utf8")).toBe(before);
    // The refusal left no temp file next to the mappings file or the answer.
    expect(readdirSync(dir).filter((f) => /\.[A-Za-z0-9]{6}$/.test(f))).toEqual([]);
    rmSync(`${out}.part`, { force: true });
  });
  it("a stale answer from an earlier run is gone before this run answers", () => {
    writeFileSync(map, MAP);
    writeFileSync(out, JSON.stringify({ v: 1, ok: true, kind: "u2f", left: 5 }));
    writeFileSync(req, "u2f owner 0123456789abcdef\n");
    const r = spawnSync(HELPER, [], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_U2F_MAPPINGS: map, PURSER_SIGNIN_REQUEST: req, PURSER_SIGNIN_RESULT: out } });
    expect(r.status).toBe(3);
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ v: 1, ok: false, code: "not_enrolled" });
  });
  it("keeps every line of the file: a second line of the same user stays, only the one key goes", () => {
    const dup = `owner:${cred(KH1)}\nother:${cred(KH3)}\nowner:${cred(KH2)}\n`;
    writeFileSync(map, dup);
    expect(signinKeys(dup, "owner")!.count).toBe(2);
    const [a, b] = ids(dup);
    const r = run(`u2f owner ${b}\n`);
    expect(r.status, r.stderr).toBe(0);
    expect(r.answer).toEqual({ v: 1, ok: true, kind: "u2f", left: 1 });
    expect(readFileSync(map, "utf8")).toBe(`owner:${cred(KH1)}\nother:${cred(KH3)}\n`);
    expect(ids(readFileSync(map, "utf8"))).toEqual([a]);
    expect(run(`u2f owner ${a}\n`).answer).toEqual({ v: 1, ok: false, code: "last_key" });
  });
  it("fingerprints: fprintd-delete for that user only", () => {
    const r = run("fingerprints owner\n");
    expect(r.status, r.stderr).toBe(0);
    expect(r.answer).toEqual({ v: 1, ok: true, kind: "fingerprints", left: 0 });
    expect(readFileSync(log, "utf8")).toBe("owner\n");
  });
  it("the gate end to end with the helper standing in for the root unit: request line in, zod-parsed answer out", async () => {
    writeFileSync(map, MAP);
    const [a] = ids(MAP);
    const { g, entries } = gateWith({ mappings: () => readFileSync(map, "utf8"), remove: (line) => run(line).answer });
    expect(await ask(g, { kind: "u2f", user: "owner", id: a })).toEqual({ ok: true, kind: "u2f", left: 1 });
    expect(await ask(g, { kind: "u2f", user: "owner", id: ids(readFileSync(map, "utf8"))[0] })).toMatchObject({ ok: false, code: "last_key" });
    expect(entries().map((e) => e.outcome)).toEqual(["done", "refused"]);
  });
  it("is started only by purser-gated, through its own oneshot unit", () => {
    const rules = readFileSync(join(WS, "rootfs/usr/share/polkit-1/rules.d/50-purser.rules"), "utf8");
    const line = rules.split("\n").find((l) => l.includes("purser-signin-remove.service"))!;
    expect(line).toContain('subject.user === "purser-gate" && verb === "start"');
    expect(rules.split("\n").filter((l) => l.includes("purser-signin-remove")).length).toBe(1);
    const unit = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/purser-signin-remove.service"), "utf8");
    expect(unit).toMatch(/^Type=oneshot$/m);
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-signin-remove$/m);
    expect(unit).toMatch(/^PrivateNetwork=yes$/m);
    // The answer lives in root's own directory, never in the gate's (which purser-gate could plant or swap a symlink in).
    expect(unit).toMatch(/^StateDirectory=purser-signin$/m);
    expect(unit).toMatch(/^StateDirectoryMode=0755$/m);
    expect(unit).toMatch(/^ReadWritePaths=\/etc\/security$/m);
    expect(unit).not.toMatch(/^ReadWritePaths=.*purser-gate/m);
    const helper = readFileSync(HELPER, "utf8");
    expect(helper).toContain('OUT="${PURSER_SIGNIN_RESULT:-/var/lib/purser-signin/signin-remove.json}"');
    expect(helper.indexOf('rm -f -- "$OUT"')).toBeLessThan(helper.indexOf("\nline="));
    const gated = readFileSync(join(WS, "bin/purser-gated.ts"), "utf8");
    expect(gated).toContain('readJson<unknown>("/var/lib/purser-signin/signin-remove.json", null)');
    expect(gated).not.toMatch(/signin-remove\.json`/);
    expect(readFileSync(join(WS, "bin/purser-gated.ts"), "utf8")).toContain('"purser-signin-remove.service"');
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("the page and the desk", () => {
  const js = readFileSync(join(WS, "ui/system.js"), "utf8");
  it("Sign-in is a Settings page; its controls are removals through the gate and fprintd-enroll in a terminal", () => {
    expect(PAGES).toContain("signin");
    const mine = CONTROLS.filter((c) => c.page === "signin");
    expect(mine.map((c) => `${c.id}=${c.action}`).sort()).toEqual(["signin.enrol_finger=call.terminal.open", "signin.fingerprints_remove=call.signin.remove", "signin.key_remove=call.signin.remove"]);
    for (const c of mine) expect(c.loosens).toBe(false);
    expect(CALL_IDS as readonly string[]).toContain("signin.remove");
    expect(actionById("call.signin.remove")!.roles).not.toContain("auditor");
    expect(js).toContain('k.call("terminal.open", { run: "fprintd-enroll" })');
    expect(readFileSync(join(WS, "src/live.ts"), "utf8")).toMatch(/run: z\.literal\("fprintd-enroll"\)\.optional\(\)/);
  });
  it("the Users page's own fingerprint removal names no user: always the desk's own, never one from the request", () => {
    expect(planSet({ control: "users.fingerprints_delete" }, {}, "owner")).toMatchObject({ ok: true, cmd: "fprintd-delete", args: ["owner"] });
    for (const bad of [{ control: "users.fingerprints_delete", user: "root" }, { control: "users.fingerprints_delete", user: "other" }]) expect(planSet(bad, {}, "owner"), JSON.stringify(bad)).toMatchObject({ ok: false, code: "bad_setting" });
    expect(planSet({ control: "users.fingerprints_delete" }, {}, "Bad User")).toMatchObject({ ok: false, code: "no_user" });
  });
  it("says the rule in words: the fingerprint unlocks the screen only, never money or the gate; no face unlock", () => {
    for (const t of SIGNIN_RULE) expect(js).toContain(t);
    expect(SIGNIN_RULE.join(" ")).toMatch(/never approves money/);
    expect(SIGNIN_RULE.join(" ")).toMatch(/no face unlock/);
    expect(js).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    // The page never asks the gate for anything but a removal.
    const asks = [...js.matchAll(/remove\(\{ kind: "([a-z0-9.]+)"/g)].map((m) => m[1]);
    expect([...new Set(asks)].sort()).toEqual(["fingerprints", "u2f"]);
  });
  it("through the sample backend: the page reads; a key is removed, the last one is refused; fingerprints go", async () => {
    const b = sampleBackend(NOW);
    const read = async () => (await b.calls["system.read"]({ page: "signin" }, { role: "operator" })) as { ok: boolean; data: { keys: { count: number; keys: { id: string }[] }; fingerprints: { fingers: string[] } } };
    const r0 = await read();
    expect(r0.ok).toBe(true);
    expect(r0.data.keys.count).toBe(2);
    expect((await b.calls["signin.remove"]({}, { role: "operator" })).ok).toBe(true);
    expect(await b.calls["signin.remove"]({ kind: "u2f.add", id: r0.data.keys.keys[0]!.id }, { role: "operator" })).toMatchObject({ ok: false, code: "not_removal" });
    expect(await b.calls["signin.remove"]({ kind: "u2f", id: r0.data.keys.keys[0]!.id }, { role: "operator" })).toMatchObject({ ok: true });
    const r1 = await read();
    expect(r1.data.keys.count).toBe(1);
    expect(await b.calls["signin.remove"]({ kind: "u2f", id: r1.data.keys.keys[0]!.id }, { role: "operator" })).toMatchObject({ ok: false, code: "last_key" });
    expect((await read()).data.keys.count).toBe(1);
    expect(await b.calls["signin.remove"]({ kind: "fingerprints" }, { role: "operator" })).toMatchObject({ ok: true });
    expect((await read()).data.fingerprints.fingers).toEqual([]);
  });
});
