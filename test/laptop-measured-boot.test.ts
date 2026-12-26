// What a Purser OS laptop started, proved to the company's engine (src/notary/deviceFeed.ts): the boot event log replayed
// against the quote (P05-009), a release its key signed and one an owner took back (P05-033), and every reset or repair
// outside the checks, told by the laptop's own TPM (P07-009). The same evidence is judged again by a program that shares
// no code with the engine (scripts/verify-laptop-evidence.py), and with swtpm installed the laptop's own scripts run
// against a live software TPM, from the credential of a re-enrolment to the first quote. The refusals are in each part.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { biosEvidenceText, biosQuoteNonce } from "../src/attest/biosEvidence.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { EV } from "../src/attest/eventLog.js";
import { recoveryEvidenceText, recoveryQuoteNonce } from "../src/attest/recoveryEvidence.js";
import { releaseDigest, releaseProof } from "../src/attest/releaseKey.js";
import { parsePublic, TPM_ALG } from "../src/attest/tpm2.js";
import { openDb } from "../src/db/open.js";
import { deviceLostRefusal, recordNotaryRevocations } from "../src/notary/guard.js";
import { attestationNonce, confirmReenrolment, deviceAttestationView, feedAttestation, keptEvidence, proveReenrolment, registerNotaryDevice, requestReenrolment, withdrawMeasurement } from "../src/notary/deviceFeed.js";
import { stepUpHeaders, testCloud } from "./support/cloud.js";
import { softEk, softTpm } from "./support/softTpm.js";

const NOW = new Date("2026-12-25T12:00:00Z"), DEVICE = "purser-n2-thinkpad", ZERO = Buffer.alloc(32);
const tmp: string[] = [];
const dir = () => { const d = mkdtempSync(join(tmpdir(), "measured-")); tmp.push(d); return d; };
afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });
const sha = (d: string | Buffer) => createHash("sha256").update(d).digest(), hex = (d: string | Buffer) => sha(d).toString("hex");

// --- A boot: its events, the log a firmware writes of them (TCG PFP 10) and the PCRs a TPM then holds ------------------
const le = (n: number, size: 2 | 4) => { const b = Buffer.alloc(size); if (size === 4) b.writeUInt32LE(n >>> 0); else b.writeUInt16LE(n); return b; };
interface Step { pcr: number; type: number; m: string; data?: Buffer }
const SHIM = "shimx64.efi", UKI = "purser-46.efi", OLD_UKI = "purser-44.efi, with a known hole";
const boot = (uki = UKI): Step[] => [{ pcr: 0, type: EV.S_CRTM_VERSION, m: "firmware" }, { pcr: 7, type: EV.EFI_VARIABLE_DRIVER_CONFIG, m: "SecureBoot=1" }, { pcr: 4, type: EV.EFI_BOOT_SERVICES_APPLICATION, m: SHIM }, { pcr: 4, type: EV.EFI_BOOT_SERVICES_APPLICATION, m: uki }, ...[0, 4, 7].map((pcr) => ({ pcr, type: EV.SEPARATOR, m: "sep" }))];
function logOf(steps: Step[]): string {
  const spec = Buffer.concat([Buffer.from("Spec ID Event03\0", "latin1"), le(0, 4), Buffer.from([0, 2, 0, 2]), le(1, 4), le(TPM_ALG.SHA256, 2), le(32, 2), Buffer.from([0])]);
  const first = Buffer.concat([le(0, 4), le(EV.NO_ACTION, 4), Buffer.alloc(20), le(spec.length, 4), spec]);
  return Buffer.concat([first, ...steps.map((s) => Buffer.concat([le(s.pcr, 4), le(s.type, 4), le(1, 4), le(TPM_ALG.SHA256, 2), sha(s.m), le((s.data ?? Buffer.from("data")).length, 4), s.data ?? Buffer.from("data")]))]).toString("base64");
}
function pcrsOf(steps: Step[], pcr11: Buffer = ZERO): Record<number, Buffer> {
  const out: Record<number, Buffer> = { 0: ZERO, 4: ZERO, 7: ZERO };
  for (const s of steps) out[s.pcr] = sha(Buffer.concat([out[s.pcr] ?? ZERO, sha(s.m)]));
  return { ...out, 11: pcr11 };
}

const tpm = softTpm(), chip = softEk();
const policy = (over: Partial<DevicePolicy> = {}, steps = boot()): DevicePolicy => {
  const p = pcrsOf(steps);
  return { schema: "purser.device-attestation-policy/v1", device: DEVICE, ak_name: tpm.akName, ek_name: chip.ekName, pcrs: { 0: [p[0]!.toString("hex")], 4: [p[4]!.toString("hex")], 7: [p[7]!.toString("hex")] }, pcr11_policies: [releaseDigest(ZERO)], boot_log: { required: true, applications: [hex(SHIM), hex(UKI)], refused_types: [EV.EFI_BOOT_SERVICES_DRIVER] }, max_age_seconds: 900, ...over };
};
/** An engine's ledger with one laptop pinned; `attest` asks its nonce and quotes over exactly it. */
function engine(p: DevicePolicy = policy()) {
  const db = openDb(":memory:");
  registerNotaryDevice(db, { key_id: "ab".repeat(8), policy: p }, NOW);
  const nonce = (now = NOW) => attestationNonce(db, DEVICE, now);
  const attest = (o: { steps?: Step[]; log?: string | null; pcr11?: Buffer; recovery?: string; bios?: string; release?: { key: string; sig: string }; edit?: (e: Record<string, unknown>) => void; now?: Date } = {}) => {
    const n = nonce(o.now), steps = o.steps ?? boot();
    let q: Uint8Array = Buffer.from(n.nonce, "base64url");
    if (o.bios) q = biosQuoteNonce(q, o.bios);
    if (o.recovery) q = recoveryQuoteNonce(q, o.recovery);
    const evidence: Record<string, unknown> = { ...tpm.quote(q, pcrsOf(steps, o.pcr11)), ...(o.log === null ? {} : { boot_log: o.log ?? logOf(steps) }), ...(o.bios ? { bios: o.bios } : {}), ...(o.recovery ? { recovery: o.recovery } : {}), ...(o.release ? { pcr11_signature: o.release } : {}) };
    o.edit?.(evidence);
    return { v: feedAttestation(db, DEVICE, { nonce: n.nonce, evidence }, o.now ?? NOW), nonce: n.nonce, evidence };
  };
  return { db, nonce, attest, view: (now = NOW) => deviceAttestationView(db, now)[0]! };
}
/** The other program, on what the engine kept: its exit code and its line. */
function secondOpinion(db: ReturnType<typeof openDb>, o: { edit?: (k: Record<string, unknown>) => void; mine?: unknown } = {}) {
  const d = dir(), f = join(d, "evidence.json"), kept = JSON.parse(JSON.stringify(keptEvidence(db, DEVICE))) as Record<string, unknown>;
  o.edit?.(kept);
  writeFileSync(f, JSON.stringify(kept));
  if (o.mine !== undefined) writeFileSync(join(d, "mine.json"), JSON.stringify(o.mine));
  const r = spawnSync("python3", ["-I", "scripts/verify-laptop-evidence.py", f, ...(o.mine === undefined ? [] : ["--policy", join(d, "mine.json")])], { encoding: "utf8" });
  return { code: r.status, says: `${r.stdout}${r.stderr}` };
}

describe("the boot event log, replayed against the quote in the engine's own feed (P05-009)", () => {
  it("the nonce says what to send: the PCRs of this laptop's policy, the log, the record; the log that replays to the quote passes, and a second program agrees", () => {
    const e = engine();
    expect(e.nonce()).toMatchObject({ pcrs: "0,4,7,11", boot_log: true, recovery: true, bios: true, release: false });
    expect(e.attest().v).toMatchObject({ ok: true, device: DEVICE });
    expect(e.view()).toMatchObject({ counts_now: true });
    expect(secondOpinion(e.db)).toMatchObject({ code: 0, says: expect.stringMatching(/^HOLDS/) });
  });

  it.each([
    ["no log", { log: null }, "boot_log_missing", /boot log is required/],
    ["a log of another boot than the TPM quoted", { log: logOf(boot("something else")) }, "boot_log_mismatch", /does not describe this boot/],
    ["one event left out of the log", { log: logOf(boot().slice(1)) }, "boot_log_mismatch", /does not describe this boot/],
    ["another boot, its log honest: the PCRs are not the pinned ones", { steps: boot(OLD_UKI) }, "pcr_not_allowed", /PCR 4 is not an allowed value/],
    ["a log that is no log", { log: "AAAA" }, "boot_log_mismatch", /cut short/],
  ] as const)("refuses %s; the second program refuses the same", (_what, o, code, says) => {
    const e = engine(), r = e.attest(o as Parameters<typeof e.attest>[0]);
    expect(r.v).toMatchObject({ ok: false, code });
    expect(e.view().counts_now).toBe(false);
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(says) });
  });

  it("refuses a boot application the policy does not know even where its PCR 4 was pinned, and an option ROM's driver", () => {
    const odd = boot(OLD_UKI), e = engine(policy({}, odd));
    expect(e.attest({ steps: odd }).v).toMatchObject({ ok: false, code: "boot_log_not_allowed" });
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/boot application the policy does not allow/) });
    const rom = [...boot(), { pcr: 0, type: EV.EFI_BOOT_SERVICES_DRIVER, m: "a card's own driver" }], f = engine(policy({}, rom));
    expect(f.attest({ steps: rom }).v).toMatchObject({ ok: false, code: "boot_log_not_allowed" });
    expect(secondOpinion(f.db).code).toBe(1);
  });

  it("refuses a replayed quote, an old nonce, another laptop's TPM and one changed byte; and the second program sees the same", () => {
    const e = engine(), first = e.attest();
    expect(first.v.ok).toBe(true);
    // The recorded answer again, over its own nonce: spent. Over a new nonce: the TPM signed another one.
    expect(() => feedAttestation(e.db, DEVICE, { nonce: first.nonce, evidence: first.evidence }, NOW)).toThrow(/no open nonce/);
    const n = e.nonce();
    expect(feedAttestation(e.db, DEVICE, { nonce: n.nonce, evidence: first.evidence }, NOW)).toMatchObject({ ok: false, code: "quote", reason: expect.stringMatching(/not for this nonce/) });
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/answers another nonce/) });
    // Six minutes old: refused before anything is read.
    const old = e.nonce();
    expect(() => feedAttestation(e.db, DEVICE, { nonce: old.nonce, evidence: { ...tpm.quote(Buffer.from(old.nonce, "base64url"), pcrsOf(boot())), boot_log: logOf(boot()) } }, new Date(NOW.getTime() + 360_000))).toThrow(/no open nonce/);
    // Another TPM, quoting the same PCRs over the right nonce.
    const thief = softTpm(), m = e.nonce();
    expect(feedAttestation(e.db, DEVICE, { nonce: m.nonce, evidence: { ...thief.quote(Buffer.from(m.nonce, "base64url"), pcrsOf(boot())), boot_log: logOf(boot()) } }, NOW)).toMatchObject({ ok: false, code: "unknown_ak" });
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/did not enrol/) });
    // One byte of a PCR value; one byte of the signature.
    for (const edit of [(x: Record<string, unknown>) => { (x.pcrs as Record<string, string>)["4"] = "00".repeat(32); }, (x: Record<string, unknown>) => { const s = Buffer.from(x.signature as string, "base64"); s[40]! ^= 1; x.signature = s.toString("base64"); }]) {
      expect(e.attest({ edit }).v).toMatchObject({ ok: false, code: "quote" });
      expect(secondOpinion(e.db).code).toBe(1);
    }
  });

  it("the second program does not take the engine's word: a verdict turned round, a policy that is not the one you kept, a malformed file", () => {
    const e = engine();
    e.attest();
    expect(secondOpinion(e.db, { edit: (k) => { k.verdict = { ok: false, reason: "x" }; } })).toMatchObject({ code: 3, says: expect.stringMatching(/OTHER VERDICT/) });
    expect(secondOpinion(e.db, { mine: policy() }).code).toBe(0);
    expect(secondOpinion(e.db, { mine: policy({ max_age_seconds: 86_400 }) })).toMatchObject({ code: 3, says: expect.stringMatching(/OTHER POLICY/) });
    expect(secondOpinion(e.db, { edit: (k) => { k.schema = "something else"; } }).code).toBe(2);
    expect(secondOpinion(e.db, { edit: (k) => { k.evidence = { ak_public: 7 }; } }).code).toBe(3);
    // It shares no code with Purser and calls nobody.
    const src = readFileSync("scripts/verify-laptop-evidence.py", "utf8");
    expect([...src.matchAll(/^(?:import|from) (\w+)/gm)].map((m) => m[1])).toEqual(["base64", "hashlib", "json", "re", "struct", "sys"]);
  });
});

describe("a new release without a new pin, and one taken back (P05-033)", () => {
  const key = () => { const k = generateKeyPairSync("rsa", { modulusLength: 2048 }), der = k.publicKey.export({ type: "spki", format: "der" }); return { der, pin: createHash("sha256").update(der).digest("hex"), pem: k.publicKey.export({ type: "spki", format: "pem" }).toString(), signs: (pcr11: Buffer) => sign("sha256", Buffer.from(releaseDigest(pcr11), "hex"), k.privateKey).toString("base64") }; };
  const owner = key(), other = key(), NEXT = Buffer.alloc(32, 7);
  const proof = (k: ReturnType<typeof key>, pcr11: Buffer) => ({ key: k.der.toString("base64"), sig: k.signs(pcr11) });

  it("takes a PCR 11 the pinned release key signed; the laptop finds that signature in systemd's own file", () => {
    const e = engine(policy({ pcr11_key: owner.pin }));
    expect(e.nonce().release).toBe(true);
    const file = JSON.stringify({ sha256: [{ pcrs: [11], pkfp: owner.pin, pol: releaseDigest(ZERO), sig: owner.signs(ZERO) }, { pcrs: [11], pkfp: owner.pin, pol: releaseDigest(NEXT), sig: owner.signs(NEXT) }] });
    const sent = releaseProof(NEXT, file, owner.pem)!;
    expect(e.attest({ pcr11: NEXT, release: sent }).v).toMatchObject({ ok: true });
    expect(secondOpinion(e.db).code).toBe(0);
    expect(releaseProof(Buffer.alloc(32, 8), file, owner.pem)).toBeNull();
    expect(releaseProof(NEXT, "not json", owner.pem)).toBeNull();
  });

  it("refuses: no signature, another key's, the signature of another release, and a policy that pins no key", () => {
    const e = engine(policy({ pcr11_key: owner.pin }));
    for (const release of [undefined, proof(other, NEXT), { key: owner.der.toString("base64"), sig: other.signs(NEXT) }, proof(owner, ZERO)]) {
      expect(e.attest({ pcr11: NEXT, ...(release ? { release } : {}) }).v).toMatchObject({ ok: false, code: "pcr11_not_blessed" });
      expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/not that of a release the owner signed/) });
    }
    expect(engine().attest({ pcr11: NEXT, release: proof(owner, NEXT) }).v).toMatchObject({ ok: false, code: "pcr11_not_blessed" });
  });

  it("a release taken back stops the laptop that runs it at once and for good, signed or pinned; one that does not run it goes on", () => {
    const e = engine(policy({ pcr11_key: owner.pin }));
    e.attest({ pcr11: NEXT, release: proof(owner, NEXT) });
    expect(e.view().counts_now).toBe(true);
    expect(withdrawMeasurement(e.db, { value: hex("nobody runs this"), reason: "a test" }, "u-ann", NOW)).toMatchObject({ stopped: [] });
    expect(e.view().counts_now).toBe(true);
    expect(withdrawMeasurement(e.db, { value: releaseDigest(NEXT), reason: "a hole was found" }, "u-ann", NOW)).toEqual({ value: releaseDigest(NEXT), stopped: [DEVICE] });
    expect(e.view()).toMatchObject({ counts_now: false, why_not: expect.stringMatching(/withdrew/) });
    expect(e.attest({ pcr11: NEXT, release: proof(owner, NEXT) }).v).toMatchObject({ ok: false, code: "withdrawn" });
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/an owner withdrew/) });
    // The release before it still passes; then one of its boot applications is taken back, by its digest.
    expect(e.attest().v).toMatchObject({ ok: true });
    expect(withdrawMeasurement(e.db, { value: hex(UKI), reason: "the same hole" }, "u-ann", NOW).stopped).toEqual([DEVICE]);
    expect(e.attest().v).toMatchObject({ ok: false, code: "withdrawn" });
    for (const bad of [{ value: "zz", reason: "abc" }, { value: hex("x"), reason: "" }, { value: hex("x"), reason: "abc", undo: true }]) expect(() => withdrawMeasurement(e.db, bad, "u-ann", NOW)).toThrow();
  });
});

describe("every reset or repair outside the checks reaches the owners (P07-009)", () => {
  const line = (n: number, what: string) => `2026-12-1${n}T09:00:00Z ${what} version=2026.12.1${n}.1 count=${n}\n`;
  const RESET = line(1, "factory-reset"), BACK = line(2, "rescue-rollback");

  it("told once each by the laptop's own TPM, kept, and shown; one without its line shows as that", () => {
    const e = engine();
    expect(e.view().recovery).toEqual({ told: false, count: null, events: [] });
    expect(e.attest({ recovery: recoveryEvidenceText(0, "") }).v).toMatchObject({ ok: true, recoveries: [] });
    expect(e.view().recovery).toEqual({ told: true, count: 0, events: [] });
    expect(e.attest({ recovery: recoveryEvidenceText(1, RESET) }).v).toMatchObject({ ok: true, recoveries: [{ count: 1, reason: "factory-reset", at: "2026-12-11T09:00:00Z", version: "2026.12.11.1" }] });
    expect(e.attest({ recovery: recoveryEvidenceText(1, RESET) }).v).toMatchObject({ ok: true, recoveries: [] });
    // Three counted, the third without a line (the ESP can be written by anyone with the disk).
    expect(e.attest({ recovery: recoveryEvidenceText(3, `${RESET}${BACK}something else\n`) }).v).toMatchObject({ recoveries: [{ count: 2, reason: "rescue-rollback" }, { count: 3, reason: "no_line", at: null }] });
    expect(e.view().recovery).toMatchObject({ count: 3, events: [{ count: 3, reason: "no_line" }, { count: 2 }, { count: 1 }] });
    expect(secondOpinion(e.db).code).toBe(0);
    // A line the TPM never counted is nobody's: it is not taken over.
    const f = engine();
    expect(f.attest({ recovery: recoveryEvidenceText(0, RESET) }).v).toMatchObject({ ok: true, recoveries: [] });
  });

  it("refuses: a record changed, left out or taken from another quote, a count that went down, a record that is not one", () => {
    const e = engine(), honest = recoveryEvidenceText(2, RESET + BACK);
    e.attest({ recovery: honest });
    expect(e.attest({ recovery: honest, edit: (x) => { x.recovery = recoveryEvidenceText(0, ""); } }).v).toMatchObject({ ok: false, code: "quote" });
    expect(secondOpinion(e.db)).toMatchObject({ code: 1, says: expect.stringMatching(/bound into it was changed/) });
    expect(e.attest({ recovery: honest, edit: (x) => { delete x.recovery; } }).v).toMatchObject({ ok: false, code: "quote" });
    expect(e.attest({ edit: (x) => { x.recovery = honest; } }).v).toMatchObject({ ok: false, code: "quote" });
    expect(e.attest({ recovery: recoveryEvidenceText(1, RESET) }).v).toMatchObject({ ok: false, code: "recovery_went_back" });
    expect(e.view().counts_now).toBe(false);
    for (const bad of ["{}", JSON.stringify({ schema: "purser.recovery-evidence/v1", count: -1, events: [] })]) expect(e.attest({ recovery: bad }).v).toMatchObject({ ok: false, code: "bad_evidence" });
    expect(e.view().recovery.events).toHaveLength(2);
  });

  it("goes with the BIOS settings in one quote, and a TPM that does not answer is unknown, never none; an older laptop that sends none still attests", () => {
    const e = engine(), bios = biosEvidenceText(null);
    expect(e.attest({ bios, recovery: recoveryEvidenceText(1, RESET) }).v).toMatchObject({ ok: true });
    expect(secondOpinion(e.db).code).toBe(0);
    expect(e.attest({ recovery: recoveryEvidenceText(null, RESET) }).v).toMatchObject({ ok: true });
    expect(e.view().recovery).toMatchObject({ told: true, count: null, events: [{ count: 1 }] });
    expect(e.attest().v).toMatchObject({ ok: true });
    expect(e.view().recovery).toMatchObject({ told: false, events: [{ count: 1 }] });
  });

  it("while the TPM does not say what it counted, lines on the open ESP are nobody's: none is kept, none can lock the laptop out, and the next count tells the real ones", () => {
    const e = engine(), planted = "2026-12-24T09:00:00Z factory-reset version=x count=900000\n";
    expect(e.attest({ recovery: recoveryEvidenceText(null, planted + RESET) }).v).toMatchObject({ ok: true, recoveries: [] });
    expect(e.view().recovery).toEqual({ told: true, count: null, events: [] });
    expect(e.attest({ recovery: recoveryEvidenceText(1, planted + RESET) }).v).toMatchObject({ ok: true, recoveries: [{ count: 1, reason: "factory-reset" }] });
    expect(e.view().counts_now).toBe(true);
  });

  it("a verdict that could not be written keeps no recovery as told: the next quote tells it", () => {
    const e = engine();
    e.db.exec("CREATE TRIGGER stop BEFORE INSERT ON notary_attest_evidence BEGIN SELECT RAISE(ABORT, 'the disk is full'); END");
    expect(() => e.attest({ recovery: recoveryEvidenceText(1, RESET) })).toThrow(/disk is full/);
    e.db.exec("DROP TRIGGER stop");
    expect(e.attest({ recovery: recoveryEvidenceText(1, RESET) }).v).toMatchObject({ ok: true, recoveries: [{ count: 1, reason: "factory-reset" }] });
  });

  it("evidence too large for one row is judged and not kept, counted in bytes and not in letters", () => {
    const e = engine(), n = e.nonce();
    expect(feedAttestation(e.db, DEVICE, { nonce: n.nonce, evidence: { ima: "\u20ac".repeat(600_000) } }, NOW)).toMatchObject({ ok: false, code: "bad_evidence" });
    expect(keptEvidence(e.db, DEVICE)).toBeNull();
  });

  it("the routes: the owners are told of a reset once, read the evidence and take a release back; a key, a colleague and another company cannot", async () => {
    const c = testCloud({ engine: true });
    try {
      const north = await c.tenant("north"), south = await c.tenant("south");
      const up = async () => ({ key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey) });
      expect((await c.req("POST", "/v1/engine/notary/devices", { ...(await up()), body: { key_id: "ab".repeat(8), policy: policy() } })).status).toBe(200);
      const made = await c.req("POST", "/v1/security/device-attest-keys", { ...(await up()), body: { device: DEVICE, name: "timer" } });
      const own = made.json.api_key as string, at = `/v1/engine/notary/devices/${DEVICE}`;
      const quote = async () => {
        const n = (await c.req("POST", `${at}/nonce`, { key: own })).json as { nonce: string; pcrs: string; recovery: boolean };
        expect(n).toMatchObject({ pcrs: "0,4,7,11", recovery: true });
        const recovery = recoveryEvidenceText(1, RESET);
        return c.req("POST", `${at}/attest`, { key: own, body: { nonce: n.nonce, evidence: { ...tpm.quote(recoveryQuoteNonce(Buffer.from(n.nonce, "base64url"), recovery), pcrsOf(boot())), boot_log: logOf(boot()), recovery } } });
      };
      for (let i = 0; i < 2; i++) expect((await quote()).json, String(i)).toMatchObject({ ok: true });
      const told = ((await c.req("GET", "/v1/security/events?limit=50", { key: north.session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((x) => x.kind === "notary.device_recovered");
      expect(told.map((x) => x.detail)).toEqual([expect.objectContaining({ device: DEVICE, what: "factory-reset", happened_at: "2026-12-11T09:00:00Z" })]);
      const kept = await c.req("GET", `${at}/evidence`, { key: north.session });
      expect(kept.json).toMatchObject({ schema: "purser.laptop-evidence/v1", device: DEVICE, verdict: { ok: true } });
      expect((await c.req("GET", `${at}/evidence`, { key: south.session })).status).toBe(404);
      expect((await c.req("GET", `${at}/evidence`, { key: own })).status).toBe(403);
      const body = { value: releaseDigest(ZERO), reason: "a hole was found" }, w = "/v1/engine/notary/measurements/withdrawn";
      expect((await c.req("POST", w, { key: north.key, body })).status).toBe(403);
      expect((await c.req("POST", w, { key: south.session, headers: await stepUpHeaders(c, south.session, south.ownerPasskey), body })).json).toMatchObject({ stopped: [] });
      expect((await c.req("GET", "/v1/engine/notary/devices", { key: north.session })).json.devices).toMatchObject([{ counts_now: true, recovery: { count: 1, events: [{ reason: "factory-reset" }] } }]);
      expect((await c.req("POST", w, { ...(await up()), body })).json).toEqual({ value: body.value, stopped: [DEVICE] });
      expect((await quote()).json).toMatchObject({ ok: false, reason: expect.stringMatching(/withdrew/) });
    } finally { c.close(); }
  });

  it("the routes: a TPM whose counter did not begin at zero (a new one starts at the highest it ever held) is one message to the owners, not thirty", async () => {
    const c = testCloud({ engine: true });
    try {
      const north = await c.tenant("north"), up = async () => ({ key: north.session, headers: await stepUpHeaders(c, north.session, north.ownerPasskey) });
      expect((await c.req("POST", "/v1/engine/notary/devices", { ...(await up()), body: { key_id: "ab".repeat(8), policy: policy() } })).status).toBe(200);
      const own = (await c.req("POST", "/v1/security/device-attest-keys", { ...(await up()), body: { device: DEVICE, name: "timer" } })).json.api_key as string, at = `/v1/engine/notary/devices/${DEVICE}`;
      const n = (await c.req("POST", `${at}/nonce`, { key: own })).json as { nonce: string };
      const recovery = recoveryEvidenceText(214, "2026-12-11T09:00:00Z factory-reset version=x count=214\n");
      expect((await c.req("POST", `${at}/attest`, { key: own, body: { nonce: n.nonce, evidence: { ...tpm.quote(recoveryQuoteNonce(Buffer.from(n.nonce, "base64url"), recovery), pcrsOf(boot())), boot_log: logOf(boot()), recovery } } })).json).toMatchObject({ ok: true });
      const told = ((await c.req("GET", "/v1/security/events?limit=50", { key: north.session })).json.items as { kind: string; detail: Record<string, string> }[]).filter((x) => x.kind === "notary.device_recovered").map((x) => [x.detail.what, x.detail.count]);
      expect(told.sort()).toEqual([["factory-reset", "214"], ["no_line", "183 to 213"]]);
    } finally { c.close(); }
  });
});

describe("the laptop's side", () => {
  const LIB = resolve("appliance/hardening/mkosi.extra/usr/libexec/purser"), RECORD = resolve("appliance/mkosi.extra/usr/libexec/purser/purser-recovery-record");
  /** The laptop's scripts with their fixed paths turned to `bin`. */
  const put = (bin: string, name: string, from: string) => { const f = join(bin, name); writeFileSync(f, readFileSync(from, "utf8").replaceAll("/usr/libexec/purser/", `${bin}/`)); chmodSync(f, 0o755); return f; };
  const exe = (bin: string, name: string, body: string) => { const f = join(bin, name); writeFileSync(f, `#!/bin/bash\n${body}\n`); chmodSync(f, 0o755); };

  it("sends what the engine asked for and nothing else: its PCRs, the log, the record bound after the settings, the release", () => {
    const d = dir(), bin = join(d, "bin"), log = join(d, "calls"); mkdirSync(bin);
    exe(bin, "tpm2_readpublic", "true"); exe(bin, "tpm2_quote", `echo "quote $*" >>"${log}"`);
    exe(bin, "purser-recovery-record", "echo 2");
    exe(bin, "purser-hardening", `echo "$*" >>"${log}"; case "$1" in attest-bios) echo ${"ab".repeat(32)} ;; attest-recovery) echo ${"cd".repeat(32)} ;; attest-evidence) echo '{}' ;; esac`);
    const s = put(bin, "purser-attest", join(LIB, "purser-attest")), N = "07".repeat(32);
    writeFileSync(join(d, "boot"), "the log");
    const run = (...a: string[]) => { rmSync(log, { force: true }); const r = spawnSync("bash", [s, "quote", N, ...a], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_BOOT_LOG: join(d, "boot") } }); return { status: r.status, calls: existsSync(log) ? readFileSync(log, "utf8") : "" }; };
    const all = run("--bios", "--recovery", "--boot-log", "--release", "--pcrs", "0,4,7,11");
    expect(all.status).toBe(0);
    expect(all.calls).toContain(`attest-recovery --nonce ${"ab".repeat(32)} --count 2`);
    expect(all.calls).toMatch(new RegExp(`quote .*-l sha256:0,4,7,11 -q ${"cd".repeat(32)} `));
    expect(all.calls).toMatch(/attest-evidence .*--pcrs-list 0,4,7,11 .*--bios bios\.json --boot-log boot\.log --release --recovery recovery\.json/);
    const plain = run();
    expect(plain.calls).toMatch(new RegExp(`-q ${N} `));
    expect(plain.calls).not.toMatch(/recovery|boot-log|release|attest-bios/);
    for (const bad of [["--pcrs", "0;reboot"], ["--approve"], ["--pcrs"]]) expect(run(...bad), bad.join(" ")).toMatchObject({ status: 2, calls: "" });
  });

  const live = spawnSync("sh", ["-c", "command -v swtpm && command -v tpm2_activatecredential && command -v tpm2_nvincrement"]).status === 0;
  it.skipIf(!live)("against a live software TPM: a lost laptop answers the engine's credential, is let back in, and its first quote passes with the reset its TPM counted", () => {
    const d = dir(), bin = join(d, "bin"), esp = join(d, "esp"); mkdirSync(bin); mkdirSync(esp);
    const port = 28000 + Math.floor(Math.random() * 2000);
    execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${d}`, "--server", `type=tcp,port=${port}`, "--ctrl", `type=tcp,port=${port + 1}`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${d}/pid`]);
    try {
      // No resource manager here (the laptop has the kernel's): what a tool leaves loaded is flushed after it.
      for (const t of ["createek", "evictcontrol", "createak", "readpublic", "nvread", "nvreadpublic", "nvdefine", "nvincrement", "startauthsession", "policysecret", "activatecredential", "quote"]) exe(bin, `tpm2_${t}`, `/usr/bin/tpm2_${t} "$@"; r=$?; /usr/bin/tpm2_flushcontext -t >/dev/null 2>&1; exit $r`);
      const attest = put(bin, "purser-attest", join(LIB, "purser-attest")), record = put(bin, "purser-recovery-record", RECORD);
      exe(bin, "purser-hardening", `exec "${process.execPath}" --import "${pathToFileURL(createRequire(import.meta.url).resolve("tsx")).href}" "${resolve("appliance/hardening/bin/purser-hardening.ts")}" "$@"`);
      const env = { ...process.env, PATH: `${bin}:/usr/bin:/bin`, TPM2TOOLS_TCTI: `swtpm:port=${port}`, PURSER_ESP: esp, PURSER_RECOVERY_LOG: join(esp, "purser", "recovery.log"), PURSER_NOW: "2026-12-20T08:00:00Z", PURSER_OS_RELEASE: join(d, "os") };
      writeFileSync(join(d, "os"), 'IMAGE_VERSION="2026.12.20.1"\n');
      const run = (f: string, ...a: string[]) => { const r = spawnSync("bash", [f, ...a], { encoding: "utf8", env }); expect(r.status, `${a[0]}: ${r.stderr}`).toBe(0); return r.stdout; };
      type Keys = { ek_public: string; ak_public: string };
      const enrol = () => JSON.parse(run(attest, "enrol")) as Keys;
      const nameOf = (b64: string) => parsePublic(Buffer.from(b64, "base64")).name.toString("hex");
      const pinned = (device: string, k: Keys): DevicePolicy => ({ schema: "purser.device-attestation-policy/v1", device, ak_name: nameOf(k.ak_public), ek_name: nameOf(k.ek_public), pcrs: { 0: ["00".repeat(32)], 2: ["00".repeat(32)], 7: ["00".repeat(32)] }, pcr11_policies: [releaseDigest(ZERO)], max_age_seconds: 900 });
      const db = openDb(":memory:"), first = enrol(), ann = { person: "u-ann", name: "Ann" };
      registerNotaryDevice(db, { key_id: "ab".repeat(8), policy: pinned(DEVICE, first) }, NOW);
      recordNotaryRevocations(db, [], { device: DEVICE, revoked_at: NOW.toISOString(), report_sha256: "e".repeat(64) });
      expect(deviceLostRefusal(db, DEVICE)).toBeTruthy();
      // It comes back: reset (its TPM counts that), and a new AK on the same chip.
      run(record, "factory-reset");
      const again = enrol(), back = "purser-n6-thinkpad";
      expect([nameOf(again.ek_public) === nameOf(first.ek_public), nameOf(again.ak_public) === nameOf(first.ak_public)]).toEqual([true, false]);
      const asked = requestReenrolment(db, { key_id: "cd".repeat(8), policy: pinned(back, again), ek_public: again.ek_public, ak_public: again.ak_public }, ann, NOW);
      writeFileSync(join(d, "cred"), Buffer.from(asked.credential, "base64"));
      const answer = run(attest, "activate", join(d, "cred")).trim();
      expect(proveReenrolment(db, asked.reenrolment_id, answer, NOW)).toMatchObject({ lost_device: DEVICE });
      confirmReenrolment(db, asked.reenrolment_id, { person: "u-bob", name: "Bob" }, NOW, { owners: ["u-ann"] });
      const n = attestationNonce(db, back, NOW);
      const evidence: unknown = JSON.parse(run(attest, "quote", Buffer.from(n.nonce, "base64url").toString("hex"), "--recovery", "--pcrs", n.pcrs));
      expect(feedAttestation(db, back, { nonce: n.nonce, evidence }, NOW)).toMatchObject({ ok: true, recoveries: [{ count: 1, reason: "factory-reset", at: "2026-12-20T08:00:00Z", version: "2026.12.20.1" }] });
    } finally {
      try { process.kill(Number(readFileSync(join(d, "pid"), "utf8"))); } catch { /* gone */ }
    }
  }, 60_000);
});

// P05-014: the firmware of extra cards (option ROMs) is named in the laptop's proof and compared with its first
// known-good state. The hash is the TPM's; where the card sits is what the firmware wrote beside it.
describe("P05-014: the firmware of extra cards in the laptop's proof", () => {
  const node = (dev: number, fn: number) => Buffer.from([1, 1, 6, 0, fn, dev]);
  const place = (...pci: [number, number][]) => { const path = Buffer.concat([Buffer.from([2, 1, 12, 0, 0xd0, 0x41, 3, 10, 0, 0, 0, 0]), ...pci.map(([d, f]) => node(d, f)), Buffer.from([0x7f, 0xff, 4, 0])]), head = Buffer.alloc(32); head.writeBigUInt64LE(BigInt(path.length), 24); return Buffer.concat([head, path]); };
  const rom = (m: string, at?: Buffer): Step => ({ pcr: 2, type: EV.EFI_BOOT_SERVICES_DRIVER, m, ...(at ? { data: at } : {}) });
  const NIC = rom("network card 1.0", place([0x1c, 0], [0, 0])), DOCK = rom("a dock nobody knows", place([0x1d, 4], [0, 0]));
  const withPcr2 = (...allowed: Step[][]) => { const p = policy({}, allowed[0]!); return { ...p, boot_log: { ...p.boot_log!, refused_types: [] }, pcrs: { ...p.pcrs, 2: allowed.map((s) => (pcrsOf(s)[2] ?? ZERO).toString("hex")) } }; };
  const quoting = (steps: Step[]) => steps.some((s) => s.pcr === 2) ? steps : [...steps, { pcr: 2, type: EV.SEPARATOR, m: "\0\0\0\0" }];

  it("none, and one that is known: nothing to say", () => {
    const none = quoting(boot()), e = engine(withPcr2(none));
    expect(e.view().cards).toBeNull();
    expect(e.attest({ steps: none }).v.ok).toBe(true);
    expect(e.view().cards).toEqual({ known: 0, new: [] });
    const one = [...boot(), NIC], f = engine(withPcr2(one));
    expect(f.attest({ steps: one }).v.ok).toBe(true);
    expect(f.attest({ steps: one }).v.ok).toBe(true);
    expect(f.view().cards).toEqual({ known: 1, new: [] });
  });

  it("a new one is refused with its hash and its place, and stays named after it is gone", () => {
    const one = [...boot(), NIC], two = [...one, DOCK], e = engine(withPcr2(one));
    e.attest({ steps: one });
    const later = new Date(NOW.getTime() + 60_000), { v } = e.attest({ steps: two, now: later });
    expect(v).toMatchObject({ ok: false, code: "pcr_not_allowed", reason: expect.stringMatching(new RegExp(`new since it was last good: the firmware of 1 card\\(s\\) \\(${sha(DOCK.m).toString("hex").slice(0, 12)} at pci 1d\\.4 > 00\\.0\\)$`)) as string });
    expect(e.view(later)).toMatchObject({ counts_now: false, cards: { known: 1, new: [{ sha256: sha(DOCK.m).toString("hex"), place: "pci 1d.4 > 00.0", first_at: later.toISOString() }] } });
    // Said as new once; the second time the refusal is the plain one, and the view still names it.
    expect((e.attest({ steps: two, now: later }).v as { reason: string }).reason).not.toMatch(/new since/);
    e.attest({ steps: one, now: later });
    expect(e.view(later).cards!.new).toHaveLength(1);
  });

  it("the owner who allows the new value makes it known; a first proof that fails makes nothing known", () => {
    const one = [...boot(), NIC], two = [...one, DOCK], e = engine(withPcr2(one, two));
    e.attest({ steps: one }); expect(e.attest({ steps: two }).v.ok).toBe(true);
    expect(e.view().cards).toEqual({ known: 2, new: [] });
    const f = engine(withPcr2(one));
    expect(f.attest({ steps: two }).v.ok).toBe(false);
    expect(f.view().cards).toBeNull();
  });

  it("a log that does not replay to the quoted PCR 2 is refused, and its list of cards is not believed", () => {
    const one = [...boot(), NIC], e = engine(withPcr2(one));
    e.attest({ steps: one });
    const { v } = e.attest({ steps: one, log: logOf([...one, DOCK]) });
    expect(v).toMatchObject({ ok: false, code: "boot_log_mismatch" });
    // The dock is there, and the log keeps quiet about it: refused for the PCR, and no card is named from that log.
    const hides = e.attest({ steps: [...one, DOCK], log: logOf(one) }).v as { ok: boolean; reason: string };
    expect(hides.ok).toBe(false); expect(hides.reason).not.toMatch(/new since/);
    // And a log that names another card in its place: that card is not named either.
    const other = e.attest({ steps: [...one, DOCK], log: logOf([...one, rom("a card that is not there")]) }).v as { ok: boolean; reason: string };
    expect(other.ok).toBe(false); expect(other.reason).not.toMatch(/new since/);
    expect(e.view().cards).toEqual({ known: 1, new: [] });
  });

  it("a place that is no device path is left out, never guessed", () => {
    for (const bad of [Buffer.from("data"), Buffer.alloc(40), place([1, 0]).subarray(0, 50), (() => { const b = place([1, 0]); b.writeUInt16LE(1, 46); return b; })()]) {
      const steps = [...boot(), rom("x", bad)], e = engine(withPcr2(boot().concat({ pcr: 2, type: EV.SEPARATOR, m: "s" }), steps));
      expect(e.attest({ steps }).v.ok).toBe(true);
      expect(e.db.prepare("SELECT place FROM notary_device_cards").all()).toEqual([{ place: null }]);
    }
  });
});
