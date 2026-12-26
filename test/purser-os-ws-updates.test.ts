// The Updates center of Purser OS Workstation (appliance/workstation/src/updates.ts), checked without root, bootc, a
// registry or the network: bootc 1.x's `bootc status --json` parsed with zod and refused when malformed; an image is
// "verified" only when bootc enforced containers-policy for it, the policy requires the owner's key for Purser's
// repository and that key is the owner's; an unsigned or unknown staged image is never restarted into; a lower security
// version is refused and a downgrade warned; staging and restarting wait for AC power or a charged battery and never run
// during a call; rolling back goes through purser-gated only (PIN and key), bound to the exact previous image; and a red
// purser doctor after an update offers the rollback.
import { spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign as cryptoSign, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hashPin, type OperatorKey, SETTINGS_RP } from "../appliance/shell/src/auth.js";
import { newHybridKeys } from "../appliance/shell/src/admin.js";
import { createAudit } from "../appliance/workstation/src/audit.js";
import { createGated, describe as describeOutward, Outward } from "../appliance/workstation/src/gated.js";
import {
  assessStaged, tpmFloorOf, BATTERY_MIN, callVerdict, compareVersions, createUpdates, deploymentImage, dropBelowFloor, imageTrust, keyFingerprint, OWNER_KEY, parseBootc, parseNotes, policyVerdict,
  powerVerdict, readPowerSupplies, repositoryOf, securityVersion, updateState, type PowerSupply, type UpdateDeps,
} from "../appliance/workstation/src/updates.js";
import { SAMPLE_CHECKSUMS, SAMPLE_DIGESTS, SAMPLE_OWNER_KEY, SAMPLE_POLICY, sampleBootcStatus, sampleFiles, sampleUpdates } from "../appliance/workstation/branding/sampleUpdates.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";

const WS = join(process.cwd(), "appliance/workstation");
const NOW = Date.parse("2026-12-20T10:00:00Z");
const tmp: string[] = [];
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });

/** A machine whose every effect is recorded: units started, restarts, gate requests. */
function machine(o: { tpmFloor?: number | null; status?: string | null; files?: Record<string, string>; power?: PowerSupply[] | null; call?: { meeting: boolean; camera: string[] } | null; gate?: UpdateDeps["gate"]; doctorBad?: boolean; record?: string | null; seen?: string | null; rolledBack?: { digest: string; at: string }[]; available?: ReturnType<NonNullable<UpdateDeps["available"]>> } = {}) {
  const started: string[] = [], reboots: number[] = [], gateAsks: unknown[] = [], written: string[] = [];
  let record = o.record === undefined ? SAMPLE_DIGESTS.booted : o.record;
  let seen = o.seen ?? null;
  const files = o.files ?? sampleFiles();
  const u = createUpdates({
    status: () => (o.status === undefined ? sampleBootcStatus() : o.status),
    readText: (p) => files[p] ?? null,
    power: () => (o.power === undefined ? [{ name: "AC", type: "Mains", online: true, capacity: null, scope: null }] : o.power),
    call: () => (o.call === undefined ? { meeting: false, camera: [] } : o.call),
    start: (unit) => { started.push(unit); return true; },
    reboot: () => { reboots.push(1); return true; },
    gate: async (a) => { gateAsks.push(a); return o.gate ? o.gate(a) : { ok: true }; },
    doctor: async () => ({ checks: [{ id: "apps.healthz", level: o.doctorBad ? "bad" : "ok", label: "purser-desk answers", detail: o.doctorBad ? "Failed." : "Running." }] }),
    record: { read: () => record, write: (d) => { written.push(d); record = d; } },
    notesSeen: { read: () => seen, write: (d) => { seen = d; } },
    rolledBack: () => o.rolledBack ?? [], available: () => o.available ?? null, tpmFloor: () => o.tpmFloor ?? null,
  });
  return { u, started, reboots, gateAsks, written };
}
const battery = (capacity: number | null, scope: string | null = "System"): PowerSupply => ({ name: "BAT0", type: "Battery", online: null, capacity, scope });
const unplugged: PowerSupply = { name: "AC", type: "Mains", online: false, capacity: null, scope: null };

// ---------------------------------------------------------------------------------------------------------------
describe("bootc status --json (bootc 1.x) is parsed with zod; malformed input is refused", () => {
  it("reads bootc 1.x's BootcHost: booted, staged and rollback, with digests, versions, signatures and ostree deployments", () => {
    const p = parseBootc(sampleBootcStatus());
    expect(p.ok).toBe(true);
    if (!p.ok) return;
    expect(p.host.status.booted.image?.imageDigest).toBe(SAMPLE_DIGESTS.booted);
    expect(p.host.status.staged?.image?.version).toBe("45.212");
    expect(p.host.status.rollback?.ostree?.checksum).toBe(SAMPLE_CHECKSUMS.rollback);
    expect(p.host.status.booted.image?.image.signature).toBe("containerPolicy");
    // bootc 0.1.x printed the same shape under v1alpha1; bootc adds fields over time (softRebootCapable): kept out, not refused.
    const older = JSON.parse(sampleBootcStatus()) as { apiVersion: string; status: { booted: Record<string, unknown> } };
    older.apiVersion = "org.containers.bootc/v1alpha1"; older.status.booted.softRebootCapable = false;
    expect(parseBootc(JSON.stringify(older)).ok).toBe(true);
    // No staged and no rollback (a fresh install): null, as bootc prints them.
    expect(parseBootc(sampleBootcStatus({ staged: false })).ok).toBe(true);
  });
  it("refuses what is not bootc's status: empty, not JSON, too large, another API or kind, a bad digest, no booted image, odd signatures", () => {
    const base = () => JSON.parse(sampleBootcStatus()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const cases: [string, string | null][] = [
      ["nothing", null], ["empty", "  "], ["not JSON", "{\"apiVersion\":"], ["an error text", "error: This command requires root privileges"],
      ["too large", JSON.stringify({ ...base(), pad: "x".repeat(300_000) })],
      ["another API", JSON.stringify({ ...base(), apiVersion: "org.containers.bootc/v2" })],
      ["another kind", JSON.stringify({ ...base(), kind: "Host" })],
      ["an array", "[]"],
      ["no booted", JSON.stringify({ ...base(), status: { ...base().status, booted: null } })],
    ];
    const mutate = (f: (b: Record<string, any>) => void) => { const b = base(); f(b); return JSON.stringify(b); }; // eslint-disable-line @typescript-eslint/no-explicit-any
    cases.push(["a short digest", mutate((b) => { b.status.booted.image.imageDigest = "sha256:abc"; })]);
    cases.push(["a md5 digest", mutate((b) => { b.status.staged.image.imageDigest = `md5:${"a".repeat(32)}`; })]);
    cases.push(["an unknown signature", mutate((b) => { b.status.staged.image.image.signature = "trustMe"; })]);
    cases.push(["a signature object with more", mutate((b) => { b.status.staged.image.image.signature = { ostreeRemote: "fedora", containerPolicy: true }; })]);
    cases.push(["a reference with spaces", mutate((b) => { b.status.booted.image.image.image = "ghcr.io/x y"; })]);
    cases.push(["a reference with a newline", mutate((b) => { b.status.booted.image.image.image = "ghcr.io/agamemnon-coder/purser-os-workstation\nrm -rf /"; })]);
    cases.push(["a version with control characters", mutate((b) => { b.status.staged.image.version = "45.212\u001b[2J"; })]);
    cases.push(["a timestamp that is not one", mutate((b) => { b.status.staged.image.timestamp = "yesterday"; })]);
    cases.push(["a checksum that is not hex", mutate((b) => { b.status.staged.ostree.checksum = "../../etc"; })]);
    cases.push(["a stateroot with a path", mutate((b) => { b.status.staged.ostree.stateroot = "../x"; })]);
    cases.push(["incompatible not a boolean", mutate((b) => { b.status.booted.incompatible = "no"; })]);
    for (const [name, text] of cases) {
      const r = parseBootc(text);
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.reason.length, name).toBeGreaterThan(5);
    }
    // The page says so and offers nothing that acts on an image.
    const m = machine({ status: "not json" });
    expect(m.u.view()).toMatchObject({ ok: false, code: "bootc" });
    expect(m.u.restart()).toMatchObject({ ok: false, code: "bootc" });
    expect(m.u.stage()).toMatchObject({ ok: false });
    expect(m.reboots).toEqual([]);
    expect(m.started).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("an image is verified only when it is signed by the owner's key; anything else is refused, and the page says why", () => {
  const files = sampleFiles();
  const read = (p: string) => files[p] ?? null;
  const img = (over: Record<string, unknown> = {}, sig: unknown = "containerPolicy") => ({ image: { image: "ghcr.io/agamemnon-coder/purser-os-workstation:latest", transport: "registry", signature: sig as never, ...over }, imageDigest: SAMPLE_DIGESTS.staged });
  it("the image's own policy and key verify the sample's images", () => {
    expect(policyVerdict(readFileSync(join(WS, "rootfs/etc/containers/policy.json"), "utf8"))).toMatchObject({ ok: true, keyPath: OWNER_KEY });
    expect(keyFingerprint(readFileSync(join(WS, "keys/image-signing.pub"), "utf8"))).toBe(keyFingerprint(SAMPLE_OWNER_KEY));
    const t = imageTrust(img(), policyVerdict(SAMPLE_POLICY), read);
    expect(t.verified).toBe(true);
    expect(t.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    const v = sampleUpdates().view();
    expect(v.ok && [v.data.booted.trust.verified, v.data.staged?.trust.verified, v.data.rollback?.trust.verified]).toEqual([true, true, true]);
  });
  it("unsigned, insecure, another remote, another repository, another transport: refused", () => {
    const pol = policyVerdict(SAMPLE_POLICY);
    expect(imageTrust(img({}, "insecure"), pol, read)).toMatchObject({ verified: false, why: expect.stringMatching(/without checking any signature/) });
    expect(imageTrust(img({}, null), pol, read)).toMatchObject({ verified: false, why: expect.stringMatching(/did not enforce the signature policy/) });
    expect(imageTrust(img({ signature: undefined }), pol, read).verified).toBe(false);
    expect(imageTrust(img({}, { ostreeRemote: "fedora" }), pol, read)).toMatchObject({ verified: false, why: expect.stringMatching(/ostree remote fedora/) });
    expect(imageTrust(img({ image: "ghcr.io/someone-else/purser-os-workstation:latest" }), pol, read)).toMatchObject({ verified: false, why: expect.stringMatching(/not Purser's repository/) });
    expect(imageTrust(img({ image: "ghcr.io/agamemnon-coder/purser-os-workstation-evil:latest" }), pol, read).verified).toBe(false);
    expect(imageTrust(img({ transport: "oci-archive" }), pol, read)).toMatchObject({ verified: false, why: expect.stringMatching(/transport oci-archive/) });
    expect(imageTrust(null, pol, read).verified).toBe(false);
    expect(repositoryOf("ghcr.io/agamemnon-coder/purser-os-workstation@sha256:" + "a".repeat(64))).toBe("ghcr.io/agamemnon-coder/purser-os-workstation");
    expect(repositoryOf("localhost:5000/purser")).toBe("localhost:5000/purser");
  });
  it("a policy that accepts anything for the repository, names another key, or lets a tag override it is refused", () => {
    const pol = (docker: Record<string, unknown>) => JSON.stringify({ default: [{ type: "reject" }], transports: { docker } });
    const R = "ghcr.io/agamemnon-coder/purser-os-workstation";
    const good = { type: "sigstoreSigned", keyPath: OWNER_KEY, signedIdentity: { type: "matchRepository" } };
    expect(policyVerdict(null).ok).toBe(false);
    expect(policyVerdict("{").ok).toBe(false);
    expect(policyVerdict(pol({})).why).toMatch(/no rule/);
    expect(policyVerdict(pol({ [R]: [{ type: "insecureAcceptAnything" }] })).why).toMatch(/insecureAcceptAnything/);
    expect(policyVerdict(pol({ [R]: [good, { type: "insecureAcceptAnything" }] })).ok).toBe(false);
    expect(policyVerdict(pol({ [R]: [{ ...good, keyPath: "/home/owner/other.pub" }] })).why).toMatch(/does not ship/);
    expect(policyVerdict(pol({ [R]: [{ ...good, signedIdentity: { type: "matchRepoDigestOrExact" } }] })).ok).toBe(false);
    expect(policyVerdict(pol({ [R]: [good], [`${R}:latest`]: [{ type: "insecureAcceptAnything" }] })).ok).toBe(false);
    expect(policyVerdict(pol({ [R]: [good], "ghcr.io": [{ type: "insecureAcceptAnything" }] })).ok).toBe(true);
    // W3's /etc copy of the key: verified only while it is the owner's key the image ships.
    const etc = "/etc/pki/containers/purser-ws.pub";
    const etcPolicy = policyVerdict(pol({ [R]: [{ ...good, keyPath: etc }] }));
    expect(etcPolicy.ok).toBe(true);
    expect(imageTrust(img(), etcPolicy, (p) => (p === etc ? SAMPLE_OWNER_KEY : read(p))).verified).toBe(true);
    const other = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(imageTrust(img(), etcPolicy, (p) => (p === etc ? other : read(p)))).toMatchObject({ verified: false, why: expect.stringMatching(/not the owner's key/) });
    expect(imageTrust(img(), policyVerdict(SAMPLE_POLICY), () => null)).toMatchObject({ verified: false, why: expect.stringMatching(/owner's key is missing/) });
    expect(keyFingerprint("not a key")).toBeNull();
  });
  it("restart to update is refused for an unsigned or unknown staged image; nothing restarts", () => {
    for (const sig of ["insecure", null, { ostreeRemote: "fedora" }]) {
      const m = machine({ status: sampleBootcStatus({ stagedSignature: sig }) });
      const v = m.u.view();
      expect(v.ok && v.data.staged?.trust.verified).toBe(false);
      expect(v.ok && v.data.can.restart.ok).toBe(false);
      expect(m.u.restart()).toMatchObject({ ok: false, code: "unsigned", reason: expect.stringMatching(/the staged image is refused/) });
      expect(m.reboots).toEqual([]);
    }
    const ok = machine();
    expect(ok.u.restart()).toMatchObject({ ok: true });
    expect(ok.reboots).toEqual([1]);
    expect(machine({ status: sampleBootcStatus({ staged: false }) }).u.restart()).toMatchObject({ ok: false, code: "nothing_staged" });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("downgrades: a lower security version is refused, a lower version or an older build warns", () => {
  it("compares versions and reads the security version from os-release", () => {
    expect(compareVersions("45.212", "45.208")).toBe(1);
    expect(compareVersions("v1.8.0", "1.8")).toBe(0);
    expect(compareVersions("45.9", "45.10")).toBe(-1);
    expect(compareVersions("dev", "45.1")).toBeNull();
    expect(securityVersion('NAME="x"\nSECURITY_VERSION=3\n')).toBe(3);
    expect(securityVersion("SECURITY_VERSION=\"0\"\n")).toBeNull();
    expect(securityVersion("SECURITY_VERSION=3; rm -rf /\n")).toBeNull();
    expect(securityVersion(null)).toBeNull();
    expect(readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-brand-os-release"), "utf8")).toMatch(/SECURITY_VERSION=\$svn/);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/COPY security-version \/usr\/share\/purser\/workstation\/security-version/);
  });
  it("assessStaged: refuse below the floor (the booted image or the TPM), refuse no security version against one, warn on a lower version", () => {
    const b = { version: "45.208", built: "2026-12-12T05:40:02Z", svn: 2 };
    expect(assessStaged(b, { version: "45.212", built: "2026-12-19T00:00:00Z", svn: 2 })).toEqual({ level: "ok", why: [] });
    expect(assessStaged(b, { version: "45.212", built: "2026-12-19T00:00:00Z", svn: 1 }).level).toBe("refuse");
    expect(assessStaged(b, { version: "45.212", built: "2026-12-19T00:00:00Z", svn: 2 }, 3).level).toBe("refuse");
    expect(assessStaged(b, { version: "45.212", built: null, svn: null }).level).toBe("refuse");
    const down = assessStaged(b, { version: "45.201", built: "2026-12-04T00:00:00Z", svn: 2 });
    expect(down.level).toBe("warn");
    expect(down.why.join(" ")).toMatch(/downgrade: 45\.201 is older than the booted 45\.208/);
    expect(assessStaged({ ...b, svn: null }, { version: "45.212", built: null, svn: null }).level).toBe("warn");
  });
  // 24 Dec 2026: only the page's own button was refused. A staged image starts at ANY restart (the power menu, a power cut
  // after a shutdown), so an older signed image with a known hole started all the same.
  it("right after staging, an image with a lower security version, or none, is dropped, so no restart can start it", () => {
    const drop = (staged: number | null, o: { status?: string | null; undone?: boolean } = {}) => {
      const files = sampleFiles({ booted: 2, staged }), calls: string[] = [];
      let there = true;
      const r = dropBelowFloor({ status: () => (o.status !== undefined ? o.status : sampleBootcStatus({ staged: there })), readText: (p) => files[p] ?? null, drop: () => { calls.push("drop"); if (o.undone !== false) there = false; } });
      return { ...r, calls };
    };
    for (const staged of [1, null]) expect(drop(staged), String(staged)).toMatchObject({ ok: true, dropped: true, calls: ["drop"] });
    expect(drop(1).why).toMatch(/security version 1 is below 2/);
    // The honest one stays, the same number and a higher one; so does a machine with nothing staged.
    for (const staged of [2, 3]) expect(drop(staged)).toMatchObject({ ok: true, dropped: false, calls: [] });
    expect(drop(1, { status: sampleBootcStatus({ staged: false }) })).toMatchObject({ ok: true, dropped: false, calls: [] });
    // Said to be dropped and still there, or bootc's answer unreadable: the unit fails, never "ok".
    expect(drop(1, { undone: false })).toMatchObject({ ok: false, dropped: false });
    expect(drop(1, { status: "not json" })).toMatchObject({ ok: false, calls: [] });
  });
  it("the TPM's number counts too: after a roll back, an image below the newest one that was healthy here is dropped (P07-008)", () => {
    const go = (tpmFloor: number | null) => {
      let there = true;
      const files = sampleFiles({ booted: 2, staged: 3 });
      return dropBelowFloor({ status: () => sampleBootcStatus({ staged: there }), readText: (p) => files[p] ?? null, drop: () => { there = false; }, tpmFloor });
    };
    expect(go(4)).toMatchObject({ ok: true, dropped: true, why: expect.stringMatching(/security version 3 is below 4/) as string });
    for (const at of [3, 1, null]) expect(go(at)).toMatchObject({ ok: true, dropped: false });
    const held = (status: number | null, stdout: string) => tpmFloorOf((cmd, args) => { expect([cmd, ...args]).toEqual(["/usr/libexec/purser/purser-svn", "held"]); return { status, stdout }; });
    expect(held(0, "4\n")).toBe(4);
    for (const [s, out] of [[3, ""], [0, "0\n"], [0, "65\n"], [0, "4\n5\n"], [null, "4\n"], [0, "four"]] as const) expect(held(s, out)).toBeNull();
    expect(readFileSync(join(WS, "bin/purser-update-floor.ts"), "utf8")).toContain("tpmFloor: tpmFloorOf(run)");
    const health = readFileSync(join(WS, "bin/purser-boot-health.ts"), "utf8");
    expect(health).toMatch(/state\.healthy \? spawnSync\("\/usr\/libexec\/purser\/purser-svn", \["raise"\]/);
    expect(readFileSync(join(WS, "Containerfile"), "utf8")).toMatch(/^COPY mkosi\.extra\/usr\/libexec\/purser\/purser-svn \/usr\/libexec\/purser\/purser-svn$/m);
  });
  it("the previous image is no way back when it is below what the TPM remembers: it would turn off before the disk opens (P07-008)", async () => {
    const at = async (tpmFloor: number | null) => {
      const m = machine({ tpmFloor });
      const v = await m.u.view();
      return { can: v.ok ? v.data.can.rollback : null, done: await m.u.rollback(), asked: m.gateAsks.length };
    };
    expect(await at(2)).toMatchObject({ can: { ok: false, why: expect.stringMatching(/security version 1, below 2/) as string }, done: { ok: false, code: "refused" }, asked: 0 });
    for (const floor of [1, null]) expect(await at(floor), String(floor)).toMatchObject({ can: { ok: true }, done: { ok: true }, asked: 1 });
    // The desk may not ask the TPM: the boot health check writes the number down, and a TPM that does not answer empties it.
    const health = readFileSync(join(WS, "bin/purser-boot-health.ts"), "utf8");
    expect(health).toMatch(/writeAtomic\(TPM_FLOOR_FILE, `\$\{tpmFloorOf\(/);
    expect(health.indexOf("TPM_FLOOR_FILE, `")).toBeGreaterThan(health.indexOf('["raise"]'));
  });
  it("the stage unit runs that check after every upgrade, also one that ended badly, and before the page's status is written", () => {
    const unit = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/purser-update-stage.service"), "utf8");
    const floor = unit.indexOf("\nExecStopPost=/usr/bin/node /usr/lib/purser/workstation/purser-update-floor.mjs\n");
    expect(floor).toBeGreaterThan(0);
    expect(floor).toBeLessThan(unit.indexOf("purser-bootc-status"));
    expect(readFileSync(join(WS, "bin/purser-update-floor.ts"), "utf8")).toContain("dropBelowFloor");
  });
  it("restart to update is refused for a staged image with a lower security version, or none; nothing restarts", () => {
    for (const staged of [1, null]) {
      const m = machine({ files: sampleFiles({ booted: 2, staged }) });
      expect(m.u.restart()).toMatchObject({ ok: false, code: "downgrade" });
      expect(m.reboots).toEqual([]);
    }
    const same = machine({ files: sampleFiles({ booted: 2, staged: 2 }) });
    expect(same.u.restart()).toMatchObject({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("power and calls: on AC power or a charged battery, never during a Meet call", () => {
  it("powerVerdict", () => {
    expect(powerVerdict([{ name: "AC", type: "Mains", online: true, capacity: null, scope: null }, battery(5)]).ok).toBe(true);
    expect(powerVerdict([{ name: "ucsi-source-psy-USBC000:001", type: "USB", online: true, capacity: null, scope: null }, battery(5)]).ok).toBe(true);
    expect(powerVerdict([unplugged, battery(BATTERY_MIN)]).ok).toBe(true);
    expect(powerVerdict([unplugged, battery(BATTERY_MIN - 1)])).toMatchObject({ ok: false, why: expect.stringMatching(/on battery at 49%/) });
    expect(powerVerdict([unplugged, battery(null)]).ok).toBe(false);
    expect(powerVerdict([unplugged, battery(90), { ...battery(10), name: "BAT1" }]).ok).toBe(false);
    // A wireless mouse's battery (scope Device) is not the laptop's.
    expect(powerVerdict([unplugged, battery(90), { ...battery(3, "Device"), name: "hidpp_battery_0" }]).ok).toBe(true);
    expect(powerVerdict([]).ok).toBe(true);
    expect(powerVerdict(null)).toMatchObject({ ok: false, why: expect.stringMatching(/could not be read/) });
  });
  it("reads /sys/class/power_supply", () => {
    const root = mkdtempSync(join(tmpdir(), "purser-ps-")); tmp.push(root);
    expect(readPowerSupplies(root)).toBeNull();
    const ps = join(root, "sys/class/power_supply");
    for (const [n, f] of Object.entries({ AC: { type: "Mains", online: "0" }, BAT0: { type: "Battery", capacity: "34", scope: "System" } })) {
      mkdirSync(join(ps, n), { recursive: true });
      for (const [k, v] of Object.entries(f)) writeFileSync(join(ps, n, k), `${v}\n`);
    }
    const r = readPowerSupplies(root);
    expect(r).toEqual([{ name: "AC", type: "Mains", online: false, capacity: null, scope: null }, { name: "BAT0", type: "Battery", online: null, capacity: 34, scope: "System" }]);
    expect(powerVerdict(r).ok).toBe(false);
  });
  it("stage and restart are refused on a low battery, in a call or with the camera in use; check still runs", () => {
    const low = machine({ power: [unplugged, battery(30)] });
    expect(low.u.stage()).toMatchObject({ ok: false, code: "not_now", reason: expect.stringMatching(/on battery at 30%/) });
    expect(low.u.restart()).toMatchObject({ ok: false, code: "not_now" });
    expect(low.u.check()).toMatchObject({ ok: true });
    expect(low.started).toEqual(["purser-update-check.service"]);
    expect(low.reboots).toEqual([]);
    const meet = machine({ call: { meeting: true, camera: [] } });
    expect(meet.u.restart()).toMatchObject({ ok: false, code: "not_now", reason: expect.stringMatching(/Purser Meet call/) });
    expect(meet.u.stage()).toMatchObject({ ok: false, code: "not_now" });
    const cam = machine({ call: { meeting: false, camera: ["firefox"] } });
    expect(cam.u.restart()).toMatchObject({ ok: false, reason: expect.stringMatching(/camera is in use \(firefox\)/) });
    expect(machine({ call: null }).u.restart()).toMatchObject({ ok: false });
    expect(callVerdict({ meeting: false, camera: [] }).ok).toBe(true);
    for (const m of [meet, cam]) { expect(m.reboots).toEqual([]); expect(m.started).toEqual([]); }
    const charged = machine({ power: [unplugged, battery(80)] });
    expect(charged.u.stage()).toMatchObject({ ok: true });
    expect(charged.started).toEqual(["purser-update-stage.service"]);
  });
  it("the stage unit keeps the same rules for the timer (purser-update-may as its ExecCondition)", () => {
    const unit = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/purser-update-stage.service"), "utf8");
    expect(unit).toMatch(/^ExecCondition=\/usr\/libexec\/purser\/purser-update-may$/m);
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-")); tmp.push(root);
    const ps = join(root, "sys/class/power_supply");
    const set = (n: string, f: Record<string, string>) => { mkdirSync(join(ps, n), { recursive: true }); for (const [k, v] of Object.entries(f)) writeFileSync(join(ps, n, k), `${v}\n`); };
    const runMay = () => spawnSync("bash", [may], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" });
    mkdirSync(join(root, "proc"), { recursive: true });
    expect(spawnSync("bash", [may], { env: { PATH: process.env.PATH, PURSER_SYSROOT: join(root, "none") }, encoding: "utf8" }).status).toBe(1);
    set("AC", { type: "Mains", online: "0" }); set("BAT0", { type: "Battery", capacity: "30", scope: "System" });
    const low = runMay();
    expect(low.status).toBe(1);
    expect(low.stdout).toMatch(/on battery at 30%/);
    set("BAT0", { type: "Battery", capacity: "77", scope: "System" });
    expect(runMay().status).toBe(0);
    set("AC", { type: "Mains", online: "1" }); set("BAT0", { type: "Battery", capacity: "4", scope: "System" });
    expect(runMay().status).toBe(0);
    mkdirSync(join(root, "proc/4242/fd"), { recursive: true });
    symlinkSync("/dev/video0", join(root, "proc/4242/fd/31"));
    const call = runMay();
    expect(call.status).toBe(1);
    expect(call.stdout).toMatch(/camera is in use/);
  });
  it("never stages again an image the boot health check rolled back, when the last check named its digest", () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-rb-")); tmp.push(root);
    mkdirSync(join(root, "sys/class/power_supply/AC"), { recursive: true });
    writeFileSync(join(root, "sys/class/power_supply/AC/type"), "Mains\n"); writeFileSync(join(root, "sys/class/power_supply/AC/online"), "1\n");
    mkdirSync(join(root, "proc"), { recursive: true });
    const lib = join(root, "var/lib/purser"); mkdirSync(lib, { recursive: true });
    const bad = `sha256:${"b".repeat(64)}`, good = `sha256:${"c".repeat(64)}`;
    const runMay = () => spawnSync("bash", [may], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" });
    // No record at all: stages as before.
    expect(runMay().status).toBe(0);
    writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [{ digest: bad, at: "2026-12-21T10:00:00Z" }], known_good: [good] })}\n`);
    writeFileSync(join(lib, "update-check.json"), `{"at":"2026-12-22T08:00:00Z","available":"45.20261222.0","digest":"${bad}"}\n`);
    const r = runMay();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/was rolled back on this machine after it failed its health check: not staging it again/);
    // Another image, or a check that named no digest: stages.
    writeFileSync(join(lib, "update-check.json"), `{"at":"2026-12-22T08:00:00Z","available":"45.20261223.0","digest":"${good}"}\n`);
    expect(runMay().status).toBe(0);
    writeFileSync(join(lib, "update-check.json"), '{"at":"2026-12-22T08:00:00Z","available":"45.20261223.0","digest":null}\n');
    expect(runMay().status).toBe(0);
    // A digest only in known_good, never in rolled_back, is not refused.
    writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [], known_good: [bad] })}\n`);
    writeFileSync(join(lib, "update-check.json"), `{"at":"2026-12-22T08:00:00Z","available":"45.20261222.0","digest":"${bad}"}\n`);
    expect(runMay().status).toBe(0);
    // With an image on record the registry is asked again first: an answer from hours ago does not decide.
    writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [{ digest: bad, at: "2026-12-21T10:00:00Z" }], known_good: [good] })}\n`);
    writeFileSync(join(lib, "update-check.json"), `{"at":"2026-12-20T08:00:00Z","available":"45.1","digest":"${good}"}\n`);
    const bin = join(root, "usr/libexec/purser"); mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "purser-update-check"), `#!/bin/bash\nprintf '{"at":"x","available":"45.2","digest":"${bad}"}\\n' >"${lib}/update-check.json"\n`, { mode: 0o755 });
    expect(runMay().status).toBe(1);
    // The check records the digest bootc names.
    const check = readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-update-check"), "utf8");
    expect(check).toContain(`"digest":%s`);
  });
  it("reads back what was really staged and takes a rolled-back image out again; every other image, and the owner's own bootc upgrade, stays", () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-staged-")); tmp.push(root);
    const lib = join(root, "var/lib/purser"), bin = join(root, "usr/bin"), log = join(root, "cleanup.log");
    mkdirSync(lib, { recursive: true }); mkdirSync(bin, { recursive: true });
    const bad = `sha256:${"b".repeat(64)}`, good = `sha256:${"c".repeat(64)}`;
    const staged = (digest: string | null, cleanup = 0) => {
      writeFileSync(join(bin, "bootc"), `#!/bin/bash\ncat <<'J'\n${JSON.stringify({ status: { staged: digest ? { image: { imageDigest: digest } } : null, booted: { image: { imageDigest: bad } } } }, null, 1)}\nJ\n`, { mode: 0o755 });
      writeFileSync(join(bin, "rpm-ostree"), `#!/bin/bash\necho "$@" >>"${log}"\nexit ${cleanup}\n`, { mode: 0o755 });
      rmSync(log, { force: true });
      const r = spawnSync("bash", [may, "--staged"], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" });
      return { status: r.status, out: r.stdout, ran: existsSync(log) ? readFileSync(log, "utf8").trim() : null };
    };
    expect(staged(bad)).toMatchObject({ status: 0, ran: null }); // no record of a rollback: nothing is touched
    writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [{ digest: bad, at: "2026-12-21T10:00:00Z" }], known_good: [good] })}\n`);
    expect(staged(bad)).toMatchObject({ status: 0, ran: "cleanup --pending", out: expect.stringContaining("taken out again") });
    expect(staged(good)).toMatchObject({ status: 0, ran: null });
    expect(staged(null)).toMatchObject({ status: 0, ran: null }); // the booted image is never taken for the staged one
    expect(staged(bad, 1)).toMatchObject({ status: 0, out: expect.stringContaining("the previous image stays the way back") });
    const unit = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/purser-update-stage.service"), "utf8");
    expect(unit).toMatch(/^ExecStartPost=-\/usr\/libexec\/purser\/purser-update-may --staged$/m);
    // The way back: only this unit asks the script. bootc itself is not wrapped, so the owner's own command works.
    expect(readFileSync(may, "utf8")).toContain("run0 bootc upgrade");
    expect(existsSync(join(WS, "rootfs/usr/bin/bootc"))).toBe(false);
  });
  it("a queued rollback goes first: nothing is staged over it, and after the restart updates go on", async () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-queued-")); tmp.push(root);
    mkdirSync(join(root, "sys/class/power_supply/AC"), { recursive: true });
    writeFileSync(join(root, "sys/class/power_supply/AC/type"), "Mains\n"); writeFileSync(join(root, "sys/class/power_supply/AC/online"), "1\n");
    mkdirSync(join(root, "proc"), { recursive: true }); mkdirSync(join(root, "usr/bin"), { recursive: true });
    const runMay = (answer: string) => { writeFileSync(join(root, "usr/bin/bootc"), `#!/bin/bash\ncat <<'J'\n${answer}\nJ\n`, { mode: 0o755 }); return spawnSync("bash", [may], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" }); };
    const queued = runMay(sampleBootcStatus({ staged: false }).replace('"rollbackQueued": false', '"rollbackQueued": true'));
    expect(queued.status).toBe(1);
    expect(queued.stdout).toMatch(/goes back to the previous version at the next restart.*updates go on after it/);
    // After the restart bootc no longer says it is queued; and an answer that cannot be read holds nothing back.
    expect(runMay(sampleBootcStatus({ staged: false })).status).toBe(0);
    for (const odd of ["", "not json", "[]", '{"status":{"rollbackQueued":"true"}}']) expect(runMay(odd).status, odd).toBe(0);
    // The Updates page says the same, and stages nothing.
    const m = machine({ status: sampleBootcStatus({ staged: false }).replace('"rollbackQueued": false', '"rollbackQueued": true') });
    expect(m.u.stage()).toMatchObject({ ok: false, code: "rollback_queued", reason: expect.stringMatching(/previous version.*next restart/) });
    expect(m.started).toEqual([]);
  });
  it("a rolled-back image the owner staged himself stays staged: the timer neither replaces it nor takes it out", () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-owner-")); tmp.push(root);
    const lib = join(root, "var/lib/purser"), bin = join(root, "usr/bin"), log = join(root, "cleanup.log");
    mkdirSync(join(root, "sys/class/power_supply/AC"), { recursive: true }); mkdirSync(join(root, "proc"), { recursive: true }); mkdirSync(lib, { recursive: true }); mkdirSync(bin, { recursive: true });
    writeFileSync(join(root, "sys/class/power_supply/AC/type"), "Mains\n"); writeFileSync(join(root, "sys/class/power_supply/AC/online"), "1\n");
    // `run0 bootc upgrade` staged the image this machine had rolled back; the last check named no digest.
    writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [{ digest: SAMPLE_DIGESTS.staged, at: "2026-12-21T10:00:00Z" }], known_good: [] })}\n`);
    writeFileSync(join(lib, "update-check.json"), '{"at":"2026-12-22T08:00:00Z","available":null,"digest":null}\n');
    writeFileSync(join(bin, "rpm-ostree"), `#!/bin/bash\necho "$@" >>"${log}"\n`, { mode: 0o755 });
    const bootc = (answer: string) => writeFileSync(join(bin, "bootc"), `#!/bin/bash\ncat <<'J'\n${answer}\nJ\n`, { mode: 0o755 });
    // The unit, as systemd runs it: the condition; only when it passes, the staging and then the look at what was staged.
    const timer = () => { const run = (...a: string[]) => spawnSync("bash", [may, ...a], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" }); const c = run(); if (c.status === 0) run("--staged"); return c; };
    bootc(sampleBootcStatus());
    const r = timer();
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/is staged again \(by hand.*it stays until the next restart/);
    expect(existsSync(log)).toBe(false);
    // And --staged itself never takes a queued rollback out (it is a pending deployment too).
    bootc(sampleBootcStatus().replace('"rollbackQueued": false', '"rollbackQueued": true'));
    expect(spawnSync("bash", [may, "--staged"], { env: { PATH: process.env.PATH, PURSER_SYSROOT: root }, encoding: "utf8" }).status).toBe(0);
    expect(existsSync(log)).toBe(false);
    // The page: the same answer, and the way it starts stays open.
    const m = machine({ rolledBack: [{ digest: SAMPLE_DIGESTS.staged, at: "2026-12-21T10:00:00Z" }] }), v = m.u.view();
    expect(m.u.stage()).toMatchObject({ ok: false, code: "owner_staged", reason: expect.stringMatching(/you staged 45\.212 yourself/i) });
    expect(v.ok && v.data.can.restart.ok).toBe(true);
  });
  it("the rolled-back image is still the newest and bootc says 'No changes in': the timer stages nothing, and a newer image goes on", () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const may = join(WS, "rootfs/usr/libexec/purser/purser-update-may");
    const root = mkdtempSync(join(tmpdir(), "purser-may-newest-")); tmp.push(root);
    const lib = join(root, "var/lib/purser"), bin = join(root, "usr/bin"), own = join(root, "usr/libexec/purser"), file = join(lib, "update-check.json");
    for (const d of [join(root, "sys/class/power_supply/AC"), join(root, "proc"), lib, bin, own]) mkdirSync(d, { recursive: true });
    writeFileSync(join(root, "sys/class/power_supply/AC/type"), "Mains\n"); writeFileSync(join(root, "sys/class/power_supply/AC/online"), "1\n");
    const health = (digest: string) => writeFileSync(join(lib, "boot-health.json"), `${JSON.stringify({ v: 1, rolled_back: [{ digest, at: "2026-12-21T10:00:00Z" }], known_good: [] })}\n`);
    writeFileSync(join(own, "purser-update-check"), readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-update-check"), "utf8").replaceAll("/var/lib/purser", lib), { mode: 0o755 });
    const run = (previous: string, check: string) => {
      writeFileSync(file, '{"at":"2026-12-20T08:00:00Z","available":null,"digest":null,"newer":false}\n');
      const st = JSON.parse(sampleBootcStatus({ staged: false })) as { status: { rollback: { image: { version: string } } } }; st.status.rollback.image.version = previous;
      writeFileSync(join(bin, "bootc"), `#!/bin/bash\nif [ "$1" = status ]; then cat <<'J'\n${JSON.stringify(st)}\nJ\nelse ${check}; fi\n`, { mode: 0o755 });
      return spawnSync("bash", [may], { env: { PATH: `${bin}:${process.env.PATH}`, PURSER_SYSROOT: root }, encoding: "utf8" });
    };
    const none = "echo 'No changes in: docker://example.com/x'";
    health(SAMPLE_DIGESTS.rollback);
    const r = run("45.212", none);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/the newest image was rolled back on this machine.*a newer one is staged as always/);
    // An older previous image, one that was not rolled back, a newer one announced: staged as always.
    expect(run("45.201", none).status).toBe(0);
    expect(run("45.212", `echo 'Update available for: x'; echo '  Digest: ${SAMPLE_DIGESTS.staged}'`).status).toBe(0);
    // No answer to the check now (or one that was not understood) never holds updates back on an old record.
    for (const odd of ["exit 1", "echo 'something nobody knows'"]) expect(run("45.212", odd).status, odd).toBe(0);
    health(SAMPLE_DIGESTS.staged);
    expect(run("45.212", none).status).toBe(0);
  });
  it("the Updates page refuses it with the reason, stages the next version, and Roll back still starts that very image", async () => {
    const at = "2026-12-21T10:00:00Z", bad = `sha256:${"e".repeat(64)}`;
    const m = machine({ rolledBack: [{ digest: bad, at }], available: { version: "45.300", digest: bad } });
    expect(m.u.stage()).toMatchObject({ ok: false, code: "rolled_back", reason: expect.stringMatching(/45\.300 failed its health check here on 2026-12-21/) });
    expect(m.started).toEqual([]);
    const next = machine({ rolledBack: [{ digest: bad, at }], available: { version: "45.301", digest: `sha256:${"f".repeat(64)}` } });
    expect(next.u.stage()).toMatchObject({ ok: true });
    const prev = machine({ rolledBack: [{ digest: SAMPLE_DIGESTS.rollback, at }] }), v = prev.u.view();
    expect(v.ok && v.data.rollback?.rolledBackAt).toBe(at);
    expect(v.ok && v.data.can.rollback).toMatchObject({ ok: true, why: expect.stringMatching(/^careful: this is the version that failed/) });
    expect(await prev.u.rollback()).toMatchObject({ ok: true });
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("roll back only through the gate: the PIN and key, bound to the exact previous image", () => {
  it("the module asks purser-gated with the rollback deployment's digest, and does nothing else", async () => {
    const m = machine();
    expect(await m.u.rollback()).toMatchObject({ ok: true });
    expect(m.gateAsks).toEqual([{ kind: "update.rollback", to: SAMPLE_DIGESTS.rollback }]);
    expect(m.started).toEqual([]);
    expect(m.reboots).toEqual([]);
    const refused = machine({ gate: async () => ({ ok: false, code: "refused", reason: "refused on the secure screen" }) });
    expect(await refused.u.rollback()).toEqual({ ok: false, code: "refused", reason: "refused on the secure screen" });
    const silent = machine({ gate: async () => { throw new Error("ECONNREFUSED"); } });
    expect(await silent.u.rollback()).toMatchObject({ ok: false, code: "gate" });
    // The page showed one image; another is there now: refused before the gate is asked.
    const moved = machine();
    expect(await moved.u.rollback(`sha256:${"9".repeat(64)}`)).toMatchObject({ ok: false, code: "changed" });
    expect(moved.gateAsks).toEqual([]);
    // No previous image, or one that is not verified: refused before the gate.
    const none = JSON.parse(sampleBootcStatus()) as { status: { rollback: unknown } }; none.status.rollback = null;
    const nr = machine({ status: JSON.stringify(none) });
    expect(await nr.u.rollback()).toMatchObject({ ok: false, reason: "there is no previous image" });
    const unsigned = JSON.parse(sampleBootcStatus()) as { status: { rollback: { image: { image: { signature: unknown } } } } }; unsigned.status.rollback.image.image.signature = "insecure";
    const ur = machine({ status: JSON.stringify(unsigned) });
    expect(await ur.u.rollback()).toMatchObject({ ok: false, reason: expect.stringMatching(/previous image is refused/) });
    expect([...nr.gateAsks, ...ur.gateAsks]).toEqual([]);
    // The only units the module can start are check and stage; the rollback unit is the gate's (polkit).
    const src = readFileSync(join(WS, "src/updates.ts"), "utf8");
    expect(src).toMatch(/start: \(unit: "purser-update-check\.service" \| "purser-update-stage\.service"\) => boolean/);
    expect(src).not.toMatch(/"purser-update-rollback\.service"|\["rollback"\]/);
    expect(readFileSync(join(WS, "rootfs/usr/share/polkit-1/rules.d/50-purser.rules"), "utf8")).toMatch(/subject\.user === "purser-gate" && \(unit === "purser-update-rollback\.service"/);
    const live = readFileSync(join(WS, "src/live.ts"), "utf8");
    expect(live).toMatch(/"update\.rollback": async \(b\) => upd\(await updates\.rollback\(/);
    expect(live).not.toMatch(/purser-update-rollback\.service/);
  });
  it("purser-gated shows the image on the secure screen; a refusal, a wrong PIN or a grant for another image rolls back nothing", async () => {
    const f = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const key: OperatorKey = { rp_id: SETTINGS_RP, credential_id: Buffer.from("test-credential-0001").toString("base64url"), public_key_pem: f.publicKey.export({ type: "spki", format: "pem" }).toString(), type: "es256" };
    const touch = (priv: KeyObject, cdhB64: string) => {
      const auth = Buffer.concat([createHash("sha256").update(SETTINGS_RP).digest(), Buffer.from([0x01]), Buffer.from([0, 0, 0, 7])]);
      return { client_data_hash: cdhB64, authenticator_data: auth.toString("base64"), signature: cryptoSign("sha256", Buffer.concat([auth, Buffer.from(cdhB64, "base64")]), { key: priv, dsaEncoding: "der" }).toString("base64") };
    };
    const state = { pinRecord: hashPin("12345678", 1 << 10), key, lockout: { failures: 0, lockouts: 0, locked_until: 0 } };
    const shown: unknown[] = [], executed: unknown[] = [];
    let n = 0, pin = "12345678", decision: "confirm" | "refuse" = "confirm";
    const g = createGated({
      state: () => state, saveLockout: () => undefined, phrase: ["harbour", "lantern", "cedar"], audit: createAudit(newHybridKeys()),
      prompt: async (p) => { shown.push(p.rows); return { request: p.request, decision, pin, fido2: touch(f.privateKey, p.confirm_challenge) }; },
      execute: async (a) => { executed.push(a); return { summary: "rollback staged for the next restart" }; },
      now: () => NOW, requestId: () => `g-0000000${n++}`,
    });
    const to = SAMPLE_DIGESTS.rollback, other = `sha256:${"9".repeat(64)}`;
    expect(Outward.safeParse({ kind: "update.rollback", to: "sha256:xyz" }).success).toBe(false);
    expect(Outward.safeParse({ kind: "update.rollback", to, also: 1 }).success).toBe(false);
    expect(describeOutward({ kind: "update.rollback", to }).rows).toContainEqual(["image", `${to.slice(0, 23)}…`]);
    // Refused on the secure screen.
    decision = "refuse";
    expect(await g.authorize({ kind: "update.rollback", to })).toMatchObject({ ok: false, code: "refused" });
    // A wrong PIN.
    decision = "confirm"; pin = "87654321";
    expect((await g.authorize({ kind: "update.rollback", to })).ok).toBe(false);
    // The PIN and the key: a grant for this image, which runs nothing for another image, and only once.
    pin = "12345678";
    const a = await g.authorize({ kind: "update.rollback", to });
    expect(a.ok).toBe(true);
    const grant = (a as { grant: string }).grant;
    expect((await g.execute({ kind: "update.rollback", to: other }, grant)).ok).toBe(false);
    const b = await g.authorize({ kind: "update.rollback", to });
    const grant2 = (b as { grant: string }).grant;
    expect((await g.execute({ kind: "update.rollback", to }, grant2)).ok).toBe(true);
    expect((await g.execute({ kind: "update.rollback", to }, grant2)).ok).toBe(false);
    expect(executed).toEqual([{ kind: "update.rollback", to }]);
    expect(shown.at(-1)).toContainEqual(["image", `${to.slice(0, 23)}…`]);
    // purser-gated rolls back only while bootc's snapshot still names that image.
    const bin = readFileSync(join(WS, "bin/purser-gated.ts"), "utf8");
    expect(bin).toMatch(/p\.host\.status\.rollback\?\.image\?\.imageDigest !== a\.to\) throw new Error\("the previous image is not the one confirmed"\)/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("release notes from the staged image's own files, and the health check after an update", () => {
  it("reads the notes from the staged deployment's /usr; malformed, oversized or bidi-laden notes are not shown", () => {
    const v = sampleUpdates().view();
    expect(v.ok && v.data.notes).toMatchObject({ ok: true, notes: { title: "Updates you can trust" } });
    expect(parseNotes(readFileSync(join(WS, "release-notes.json"), "utf8")).ok).toBe(true);
    expect(parseNotes(null)).toMatchObject({ ok: false, reason: "this image carries no release notes" });
    expect(parseNotes("{").ok).toBe(false);
    expect(parseNotes(JSON.stringify({ schema: "purser.ws-release-notes/v1", title: "x", notes: ["fine", "evil \u202e txt.exe"] })).ok).toBe(false);
    expect(parseNotes(JSON.stringify({ schema: "purser.ws-release-notes/v1", title: "x", notes: ["a"], run: "call.update.rollback" })).ok).toBe(false);
    expect(parseNotes(JSON.stringify({ schema: "purser.ws-release-notes/v1", title: "x", notes: ["a".repeat(301)] })).ok).toBe(false);
    expect(parseNotes("x".repeat(40_000)).ok).toBe(false);
  });
  it("after the first boot of a new image: a red purser doctor offers the rollback and keeps the offer; green records the image", async () => {
    const red = machine({ record: SAMPLE_DIGESTS.rollback, doctorBad: true });
    const r = await red.u.afterBoot();
    expect(r).toMatchObject({ ok: true, data: { updated: true, healthy: false, offerRollback: true, bad: ["purser-desk answers: Failed."] } });
    expect(red.written).toEqual([]);
    expect(red.gateAsks).toEqual([]);
    const green = machine({ record: SAMPLE_DIGESTS.rollback });
    expect(await green.u.afterBoot()).toMatchObject({ ok: true, data: { updated: true, healthy: true, offerRollback: false } });
    expect(green.written).toEqual([SAMPLE_DIGESTS.booted]);
    const same = machine();
    expect(await same.u.afterBoot()).toMatchObject({ ok: true, data: { updated: false } });
    const first = machine({ record: null });
    expect(await first.u.afterBoot()).toMatchObject({ ok: true, data: { updated: false } });
    expect(first.written).toEqual([SAMPLE_DIGESTS.booted]);
  });
  it("the desk's sample backend answers every update call, and the page uses them", async () => {
    const be = sampleBackend(NOW);
    for (const id of ["update.view", "update.health", "update.restart", "update.check", "update.stage"] as const) expect((await be.calls[id]({}, { role: "operator" })).ok, id).toBe(true);
    expect((await be.calls["update.rollback"]({}, { role: "operator" })).ok).toBe(false);
    const desk = readFileSync(join(WS, "ui/desk.js"), "utf8");
    for (const id of ["update.view", "update.health", "update.restart", "update.rollback"]) expect(desk).toContain(`"${id}"`);
    expect(desk).toMatch(/call\("update\.rollback", \{ to: v\.rollback\.digest \}/);
    for (const u of ["check", "stage", "rollback"]) expect(readFileSync(join(WS, `rootfs/usr/lib/systemd/system/purser-update-${u}.service`), "utf8")).toMatch(/ExecStopPost=-\/usr\/libexec\/purser\/purser-bootc-status/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
describe("what is new, once after an update", () => {
  const NOTES = "/usr/share/purser/workstation/release-notes.json", old = `sha256:${"1".repeat(64)}`;
  const files = () => ({ ...sampleFiles(), [NOTES]: JSON.stringify({ schema: "purser.ws-release-notes/v1", title: "A calmer start", notes: ["The start follows day and night."] }) });
  it("shows the running image's own notes until Got it, then never again for that image", () => {
    const m = machine({ record: old, files: files() });
    expect(m.u.whatsNew()).toMatchObject({ ok: true, data: { version: "45.208", title: "A calmer start", notes: ["The start follows day and night."] } });
    expect(m.u.whatsNew()).toMatchObject({ data: { title: "A calmer start" } }); // still there: only the press ends it
    expect(m.u.whatsNewSeen()).toMatchObject({ ok: true });
    expect(m.u.whatsNew()).toMatchObject({ ok: true, data: null });
  });
  it("shows nothing on a first install, after a rollback, with broken notes, or when bootc is silent", () => {
    expect(machine({ record: null, files: files() }).u.whatsNew()).toMatchObject({ ok: true, data: null });
    expect(machine({ record: old, files: files(), rolledBack: [{ digest: old, at: "2026-12-21T10:00:00Z" }] }).u.whatsNew()).toMatchObject({ ok: true, data: null });
    expect(machine({ record: old, files: { ...files(), [NOTES]: "{" } }).u.whatsNew()).toMatchObject({ ok: true, data: null });
    expect(machine({ record: old, files: files(), status: null }).u.whatsNew().ok).toBe(false);
  });
});

describe("what the status bar, the lock screen and the companion say about updates (updateState)", () => {
  const now = Date.parse("2026-12-24T08:00:00Z"), at = "2026-12-24T06:00:00Z", booted = { version: "45.208" };
  const say = (check: unknown, dep: Parameters<typeof updateState>[1] = { booted, staged: null }, rolled: { digest: string }[] = []) => updateState(check, dep, rolled, now);
  it("a staged one is ready for the next restart, also when the last check named nothing newer", () => {
    expect(say({ at, available: null, digest: null }, { booted, staged: { version: "45.212" } })).toEqual({ state: "staged", due: true, version: "45.212" });
    expect(say(null, { booted, staged: { version: "45.212" } }).state).toBe("staged");
  });
  it("'none waiting' only after a check that found none; no check, an old one or no answer is 'not checked'", () => {
    expect(say({ at, available: null })).toEqual({ state: "current", due: false, version: null });
    expect(say({ at, available: "45.208" }).state).toBe("current");
    for (const c of [null, {}, { available: null }, { at: "never", available: null }, { at: "2026-12-01T00:00:00Z", available: null }, { at: "2027-01-01T00:00:00Z", available: null }]) expect(say(c), JSON.stringify(c)).toEqual({ state: "not_checked", due: false, version: null });
    expect(say({ at, available: null }, { booted: null, staged: null }).state).toBe("not_checked");
  });
  it("a newer one waits, unless this laptop went back from exactly that image", () => {
    const digest = SAMPLE_DIGESTS.staged;
    expect(say({ at, available: "45.212", digest })).toEqual({ state: "waiting", due: true, version: "45.212" });
    expect(say({ at, available: "45.212", digest }, undefined, [{ digest }])).toEqual({ state: "rolled_back", due: false, version: "45.212" });
  });
  it("a digest, or 'an update is there', without a version is waiting (or rolled back), never current", () => {
    const digest = SAMPLE_DIGESTS.staged;
    expect(say({ at, available: null, digest })).toEqual({ state: "waiting", due: true, version: null });
    expect(say({ at, available: null, digest: null, newer: true })).toEqual({ state: "waiting", due: true, version: null });
    expect(say({ at, available: null, digest }, undefined, [{ digest }])).toEqual({ state: "rolled_back", due: false, version: null });
    // Once that very image runs (staged and restarted since the check), it waits no longer; another one still does.
    expect(say({ at, available: null, digest, newer: true }, { booted: { version: "45.212", image: digest }, staged: null }).state).toBe("current");
    expect(say({ at, available: "45.208", digest }, { booted: { version: "45.208", image: SAMPLE_DIGESTS.booted }, staged: null }).state).toBe("waiting");
  });
  it("after a rollback, 'No changes in' means the newest is the one rolled back: said so, not 'none waiting'", () => {
    const bad = SAMPLE_DIGESTS.staged, none = { at, available: null, digest: null, newer: false }, rolled = [{ digest: bad }];
    const dep = (version: string | null, image: string | null) => ({ booted, staged: null, rollback: { version, image } });
    expect(say(none, dep("45.212", bad), rolled)).toEqual({ state: "rolled_back", due: false, version: "45.212" });
    // Not an older one, not one that was never rolled back, not one whose version or digest is not known.
    for (const d of [dep("45.201", bad), dep("45.212", SAMPLE_DIGESTS.rollback), dep(null, bad), dep("45.212", null)]) expect(say(none, d, rolled).state).toBe("current");
    // A newer image than that one is offered as always.
    expect(say({ at, available: "45.300", digest: SAMPLE_DIGESTS.rollback }, dep("45.212", bad), rolled)).toMatchObject({ state: "waiting", version: "45.300" });
  });
  it("the page refuses it with the reason, also when the check named nothing; a newer image, or a check that is old or absent, does not hold it", () => {
    const status = JSON.parse(sampleBootcStatus({ staged: false })) as { status: { rollback: { image: { version: string } } } }; status.status.rollback.image.version = "45.212";
    const rolledBack = [{ digest: SAMPLE_DIGESTS.rollback, at: "2026-12-21T10:00:00Z" }], text = JSON.stringify(status), fresh = new Date().toISOString();
    const none = { at: fresh, version: null, digest: null, newer: false };
    const held = machine({ status: text, rolledBack, available: none });
    expect(held.u.stage()).toMatchObject({ ok: false, code: "rolled_back", reason: expect.stringMatching(/^45\.212 failed its health check here on 2026-12-21/) });
    expect(held.started).toEqual([]);
    for (const available of [null, { ...none, at: "2026-10-01T00:00:00Z" }, { ...none, digest: `sha256:${"f".repeat(64)}`, newer: true }, { ...none, newer: true }]) expect(machine({ status: text, rolledBack, available }).u.stage(), JSON.stringify(available)).toMatchObject({ ok: true });
    expect(machine({ status: text, available: none }).u.stage()).toMatchObject({ ok: true });
  });
  it("the image digest of a deployment: rpm-ostree's own field, else bootc's snapshot by the same ostree commit, else not known", () => {
    const snap = sampleBootcStatus();
    expect(deploymentImage({ checksum: SAMPLE_CHECKSUMS.rollback, "container-image-reference-digest": SAMPLE_DIGESTS.staged }, snap)).toBe(SAMPLE_DIGESTS.staged);
    expect(deploymentImage({ checksum: SAMPLE_CHECKSUMS.rollback }, snap)).toBe(SAMPLE_DIGESTS.rollback);
    for (const [d, t] of [[{ checksum: "9".repeat(64) }, snap], [{ checksum: SAMPLE_CHECKSUMS.rollback }, null], [{ checksum: SAMPLE_CHECKSUMS.rollback, "container-image-reference-digest": "x" }, "{"]] as const) expect(deploymentImage(d, t)).toBeNull();
  });
  it("the check itself: when bootc does not answer, the last answer and its time stay", () => {
    if (spawnSync("bash", ["--version"]).status !== 0) return;
    const root = mkdtempSync(join(tmpdir(), "purser-check-")); tmp.push(root);
    const script = join(root, "check"), file = join(root, "update-check.json");
    writeFileSync(script, readFileSync(join(WS, "rootfs/usr/libexec/purser/purser-update-check"), "utf8").replaceAll("/var/lib/purser", root));
    const run = (bootc: string) => { writeFileSync(join(root, "bootc"), `#!/bin/bash\n${bootc}\n`, { mode: 0o755 }); return spawnSync("bash", [script], { env: { PATH: `${root}:${process.env.PATH}` }, encoding: "utf8" }); };
    writeFileSync(file, "old");
    expect(run("echo 'error: no route to host' >&2; exit 1").status).toBe(0);
    expect(readFileSync(file, "utf8")).toBe("old");
    run("echo 'No changes in: docker://example.com/x'");
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ available: null, digest: null });
    const read = () => JSON.parse(readFileSync(file, "utf8")) as { at: string };
    expect(read()).toMatchObject({ newer: false });
    run(`echo 'No changes in: docker://example.com/x@${SAMPLE_DIGESTS.booted}'`);
    expect(read()).toMatchObject({ available: null, digest: null, newer: false });
    run(`echo 'Update available for: docker://example.com/x@${SAMPLE_DIGESTS.booted}'; echo '  Version: 45.212'; echo '  Digest: ${SAMPLE_DIGESTS.staged}'`);
    expect(read()).toMatchObject({ available: "45.212", digest: SAMPLE_DIGESTS.staged, newer: true });
    // Announced without a version, and without a digest either: one waits, its version not known.
    run(`echo 'Update available for: docker://example.com/x'; echo '  Digest: ${SAMPLE_DIGESTS.staged}'`);
    expect(read()).toMatchObject({ available: null, digest: SAMPLE_DIGESTS.staged, newer: true });
    expect(updateState(read(), { booted, staged: null }, [], Date.parse(read().at))).toMatchObject({ state: "waiting", version: null });
    run("echo 'Update available for: docker://example.com/x'");
    expect(read()).toMatchObject({ available: null, digest: null, newer: true });
    expect(updateState(read(), { booted, staged: null }, [], Date.parse(read().at)).state).toBe("waiting");
    // Anything else, also with exit 0, is no answer: the last one and its time stay, and the journal says so.
    writeFileSync(file, "old");
    for (const odd of ["echo 'something nobody knows'", "true", "echo 'No update available'"]) { const r = run(odd); expect(r.status, odd).toBe(0); expect(r.stderr, odd).toMatch(/not understood/); expect(readFileSync(file, "utf8"), odd).toBe("old"); }
  });
});
