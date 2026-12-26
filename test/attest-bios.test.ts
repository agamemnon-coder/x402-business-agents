// The BIOS settings inside the attestation quote (src/attest/biosEvidence.ts, deviceAttestation.ts): bound to the
// nonce the TPM signs, so they cannot be changed, dropped or taken from another quote; required only by a policy that
// says so, so no laptop enrolled before this is shut out. The laptop's side (purser-attest --bios) runs here with
// stand-in TPM tools; the real TPM and the real think-lmi are the ThinkPad's to confirm.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { biosSettings, THINK_LMI } from "../appliance/hardening/src/biosSettings.js";
import { BIOS_TEXT_MAX, biosEvidenceText, biosQuoteNonce } from "../src/attest/biosEvidence.js";
import { attestDevice, DevicePolicy, type DevicePolicy as Policy } from "../src/attest/deviceAttestation.js";
import { policyPcrDigest } from "../src/attest/tpm2.js";
import { softTpm } from "./support/softTpm.js";

const NOW = new Date("2026-12-24T09:00:00Z"), NONCE = Buffer.alloc(32, 5), ZERO = Buffer.alloc(32);
const PCRS = { 0: ZERO, 2: ZERO, 7: ZERO, 11: ZERO };
const tpm = softTpm();
const policy = (over: Partial<Policy> = {}): Policy => DevicePolicy.parse({ schema: "purser.device-attestation-policy/v1", device: "thinkpad-1", ak_name: tpm.akName, pcrs: { 0: [ZERO.toString("hex")], 2: [ZERO.toString("hex")], 7: [ZERO.toString("hex")] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, ZERO]])).toString("hex")], max_age_seconds: 900, ...over });
const lmi = (admin: string, attrs: Record<string, string>) => biosSettings((d) => (d === `${THINK_LMI}/attributes` ? Object.keys(attrs) : ["Admin"]), (p) => (p.endsWith("/is_enabled") ? admin : attrs[/\/attributes\/([^/]+)\//.exec(p)![1]!] ?? null));
const locked = lmi("1", { BootOrderLock: "Enable", SecureRollBackPrevention: "Enable", BottomCoverTamperDetected: "Enable" });
const open = lmi("0", { BootOrderLock: "Disable", SecureRollBackPrevention: "Enable" });
const bound = (text: string, nonce = NONCE) => ({ ...tpm.quote(biosQuoteNonce(nonce, text), PCRS), bios: text });
const must = { required: true, must_be_on: ["supervisor", "boot_order_lock"] as ("supervisor" | "boot_order_lock")[] };

describe("the engine's side", () => {
  it("takes the settings with the quote and says what they are", () => {
    const r = attestDevice(bound(biosEvidenceText(locked)), policy({ bios: must }), NONCE, NOW);
    expect(r).toMatchObject({ ok: true, bios: { level: "ok", rows: expect.arrayContaining([expect.objectContaining({ id: "supervisor", value: "Set" })]) } });
  });
  it("refuses settings that were changed, taken off, added, or belong to another nonce", () => {
    const good = bound(biosEvidenceText(open)), better = biosEvidenceText(locked);
    expect(attestDevice({ ...good, bios: better }, policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "quote" });
    const { bios: _gone, ...bare } = good;
    expect(attestDevice(bare, policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "quote" });
    expect(attestDevice({ ...tpm.quote(NONCE, PCRS), bios: better }, policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "quote" });
    expect(attestDevice(bound(better, Buffer.alloc(32, 6)), policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "quote" });
    // One space more is another text: the exact bytes are signed.
    expect(attestDevice({ ...good, bios: `${good.bios} ` }, policy(), NONCE, NOW)).toMatchObject({ ok: false, code: "quote" });
  });
  it("refuses a setting the policy wants on, and a quote without settings when the policy requires them", () => {
    expect(attestDevice(bound(biosEvidenceText(open)), policy({ bios: must }), NONCE, NOW)).toMatchObject({ ok: false, code: "bios_not_allowed", reason: expect.stringMatching(/^BIOS: supervisor password is not set \(turn it on in the BIOS/) });
    expect(attestDevice(tpm.quote(NONCE, PCRS), policy({ bios: must }), NONCE, NOW)).toMatchObject({ ok: false, code: "bios_missing" });
    expect(attestDevice(bound(biosEvidenceText(null)), policy({ bios: must }), NONCE, NOW)).toMatchObject({ ok: false, code: "bios_missing" });
  });
  it("shuts nobody out by itself: an older laptop's plain quote passes, and an open BIOS is only recorded, unless the policy asks", () => {
    expect(attestDevice(tpm.quote(NONCE, PCRS), policy(), NONCE, NOW)).toMatchObject({ ok: true });
    expect(attestDevice(tpm.quote(NONCE, PCRS), policy({ bios: { required: false, must_be_on: ["supervisor"] } }), NONCE, NOW)).toMatchObject({ ok: true });
    expect(attestDevice(bound(biosEvidenceText(open)), policy(), NONCE, NOW)).toMatchObject({ ok: true, bios: { level: "bad" } });
    expect(attestDevice(bound(biosEvidenceText(null)), policy(), NONCE, NOW)).toMatchObject({ ok: true, bios: null });
  });
  it("a refusal is always one the owner can put right: off is refused until it is on, 'not offered' never is", () => {
    const strict = policy({ bios: { required: true, must_be_on: ["supervisor", "boot_order_lock", "rollback_prevention", "tamper"] } });
    expect(attestDevice(bound(biosEvidenceText(lmi("1", { BootOrderLock: "Disable" }))), strict, NONCE, NOW)).toMatchObject({ ok: false, code: "bios_not_allowed" });
    // The way back: the setting turned on; the two this BIOS does not offer stay no reason to refuse.
    expect(attestDevice(bound(biosEvidenceText(lmi("1", { BootOrderLock: "Enable" }))), strict, NONCE, NOW)).toMatchObject({ ok: true });
  });
  it("reads the settings as data: another shape or an oversized text is refused before the quote", () => {
    for (const bad of ["", "{}", "[]", JSON.stringify({ schema: "purser.bios-evidence/v1", report: null, approve: true }), " ".repeat(BIOS_TEXT_MAX + 1)]) expect(attestDevice(bound(bad), policy(), NONCE, NOW), bad.slice(0, 20)).toMatchObject({ ok: false, code: "bad_evidence" });
  });
  it("a changed boot is still named as that, before any setting", () => {
    expect(attestDevice(bound(biosEvidenceText(open)), policy({ bios: must, pcrs: { 0: ["11".repeat(32)], 2: [ZERO.toString("hex")], 7: [ZERO.toString("hex")] } }), NONCE, NOW)).toMatchObject({ ok: false, code: "pcr_not_allowed" });
  });
});

describe("the laptop's side", () => {
  const tmp: string[] = [];
  afterAll(() => { for (const d of tmp) rmSync(d, { recursive: true, force: true }); });
  const SCRIPT = resolve("appliance/hardening/mkosi.extra/usr/libexec/purser/purser-attest");
  /** purser-attest with tpm2-tools and purser-hardening replaced by scripts that write down what they were asked. */
  function laptop(o: { biosFails?: boolean } = {}) {
    const d = mkdtempSync(join(tmpdir(), "attest-bios-")), bin = join(d, "bin"); tmp.push(d); mkdirSync(bin);
    const exe = (n: string, body: string) => { writeFileSync(join(bin, n), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, n), 0o755); };
    exe("tpm2_readpublic", "true"); exe("tpm2_quote", `printf '%s\\n' "$*" >>"${d}/quote"`);
    exe("hardening", `printf '%s\\n' "$*" >>"${d}/hardening"; case "$1" in attest-bios) ${o.biosFails ? "exit 1" : `echo ${"ab".repeat(32)}`} ;; attest-evidence) echo '{}' ;; esac`);
    const s = join(d, "purser-attest"); writeFileSync(s, readFileSync(SCRIPT, "utf8").replaceAll("/usr/libexec/purser/purser-hardening", join(bin, "hardening"))); chmodSync(s, 0o755);
    const run = (...a: string[]) => spawnSync("bash", [s, ...a], { encoding: "utf8", env: { PATH: `${bin}:/usr/bin:/bin` } });
    const read = (f: string) => (existsSync(join(d, f)) ? readFileSync(join(d, f), "utf8") : "");
    return { run, read };
  }
  const N = "07".repeat(32);
  it("quotes over the bound nonce and hands the settings on; without --bios everything is as before", () => {
    const l = laptop();
    expect(l.run("quote", N, "--bios").status).toBe(0);
    expect(l.read("quote")).toContain(`-q ${"ab".repeat(32)} `);
    expect(l.read("hardening")).toMatch(/attest-bios --nonce (07){32} --out bios\.json\nattest-evidence .*--bios bios\.json/);
    const plain = laptop();
    expect(plain.run("quote", N).status).toBe(0);
    expect(plain.read("quote")).toContain(`-q ${N} `);
    expect(plain.read("hardening")).not.toContain("bios");
  });
  it("settings that cannot be read never stop the laptop from attesting: a plain quote over the engine's own nonce", () => {
    const l = laptop({ biosFails: true }), r = l.run("quote", N, "--bios");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain("quoting without them");
    expect(l.read("quote")).toContain(`-q ${N} `);
  });
  it("the feed asks for the settings only when the engine said it takes them", () => {
    // Run, with each answer of the engine: test/purser-os-attest-triggers.test.ts ("what the engine asks for").
    const feed = readFileSync("appliance/hardening/mkosi.extra/usr/libexec/purser/purser-attest-feed", "utf8");
    expect(feed).toContain(`if asks bios; then ask+=(--bios); fi`);
  });
});
