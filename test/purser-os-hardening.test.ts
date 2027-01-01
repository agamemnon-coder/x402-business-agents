// Purser OS hardening (appliance/hardening/; docs/security/purser-os-hardening.md), checked without the ThinkPad:
// the DisposableVM's converter and its host side, the boot TOTP (against a software TPM when swtpm is installed),
// auto reboot, the duress PIN, per-app network and permissions, Lockdown Mode, the secureblue merge, TUF freshness,
// the local model's advice, backups, login, firmware, a lost laptop, the rescue USB, platform passkeys and the rebuild
// check. No network: partners and the TPM are local.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { generateKeyPair, signSums, verifySums } from "../scripts/appliance-pq-sign.js";
import { newHybridKeys, publicOf } from "../appliance/shell/src/admin.js";
import { hashPin, type OperatorKey, type Touch } from "../appliance/shell/src/auth.js";
import { ACTIONS, READS, settingsd, type Env } from "../appliance/shell/src/settingsd.js";
import { CSP, loadAssets } from "../appliance/shell/src/server.js";
import { BACKUP, plan, unwrapPassword, wrapPassword, newPassword } from "../appliance/hardening/src/backup.js";
import { activeContent, admitInput, convert, inputImage, LIMITS, pagesToPdf, parseOutput, sanitizeText, vmSpec } from "../appliance/hardening/src/dispvm.js";
import { panel } from "../appliance/hardening/src/firmware.js";
import { apply as applyPerm, direction as permDirection, Overrides, overrideFile, parsePermissions } from "../appliance/hardening/src/flatpakPerms.js";
import { appnetCommands, appnetPlan, appnetRuleset, autoReboot, checkDuressPin, duressFile, duressRecord, parseSessions } from "../appliance/hardening/src/graphene.js";
import { parseAdvice, triageInput } from "../appliance/hardening/src/npu.js";
import { checkPasskeydConf, isPurserOrigin, passkeydConf, passkeydPam } from "../appliance/hardening/src/platformPasskey.js";
import { compare, rebuildStatus } from "../appliance/hardening/src/rebuild.js";
import { FORBIDDEN_IN_RESCUE, signRescue, verifyRescue } from "../appliance/hardening/src/rescue.js";
import { defaults as hDefaults, LOCKDOWN_CHROMIUM, propose, render } from "../appliance/hardening/src/settings.js";
import { checkPcrs, DEFAULT_PCRS, otpauthUri, parsePcrRead, policyPcrDigest, splashText, TOTP_SECRET_BYTES, totp } from "../appliance/hardening/src/totp.js";
import { checkFreshness, signTimestamp, snapshotRefusal, type Signed } from "../appliance/hardening/src/tuf.js";

const ROOT = process.cwd();
const A = (p: string) => join(ROOT, "appliance", p);
const H = (p: string) => join(ROOT, "appliance/hardening", p);
const LIBEXEC = H("mkosi.extra/usr/libexec/purser");
const temps: string[] = [];
const temp = (p = "purser-osh-") => { const d = mkdtempSync(join(tmpdir(), p)); temps.push(d); return d; };
afterAll(() => { for (const d of temps) rmSync(d, { recursive: true, force: true }); });
// Whether a tool is on PATH, looked up without a shell.
const has = (bin: string) => (process.env.PATH ?? "").split(":").some((d) => d && existsSync(join(d, bin)));
const NOW = new Date("2026-12-04T12:00:00Z");

/** A small, valid, hostile PDF: a JavaScript OpenAction, a link annotation, an embedded file and a form. */
function hostilePdf(): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R /OpenAction << /S /JavaScript /JS (app.alert('pwned')) >> /Names << /EmbeddedFiles << /Names [(x.exe) 6 0 R] >> >> /AcroForm << /Fields [] >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> /Annots [7 0 R] /AA << /O << /S /Launch /F (calc.exe) >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Filespec /F (x.exe) /EF << /F 8 0 R >> >>",
    "<< /Type /Annot /Subtype /Link /Rect [0 0 300 200] /A << /S /URI /URI (https://evil.example/) >> >>",
    null,
  ];
  const content = "BT /F1 24 Tf 20 100 Td (INVOICE 42) Tj ET";
  const parts: string[] = ["%PDF-1.7\n"];
  const offs: number[] = [];
  let len = parts[0]!.length;
  objs.forEach((o, i) => {
    const body = o ?? (i === 3 ? `<< /Length ${content.length} >>\nstream\n${content}\nendstream` : "<< /Type /EmbeddedFile /Length 4 >>\nstream\nMZ!!\nendstream");
    const s = `${i + 1} 0 obj\n${body}\nendobj\n`;
    offs.push(len); parts.push(s); len += Buffer.byteLength(s, "latin1");
  });
  parts.push(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${len}\n%%EOF\n`);
  return Buffer.from(parts.join(""), "latin1");
}

/** The guest converter, run here instead of in the VM (the same program; the VM only adds the walls). */
function runGuest(jailRoot: string): void {
  const r = spawnSync("python3", ["-I", H("dispvm/vm/mkosi.extra/usr/lib/purser-dispvm/purser-dispvm-convert"), join(jailRoot, "input.img"), join(jailRoot, "output.img"), mkdtempSync(join(tmpdir(), "dispvm-work-"))], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stderr);
}

// =====================================================================================================================
describe("1. DisposableVMs for untrusted files", () => {
  it("the VM has no network device, no vsock, and exactly its three drives, all inside the jail", () => {
    const s = vmSpec();
    expect(s["network-interfaces"]).toEqual([]);
    expect(s).not.toHaveProperty("vsock");
    expect(s.drives.map((d) => [d.drive_id, d.path_on_host, d.is_read_only])).toEqual([["rootfs", "/rootfs.erofs", true], ["input", "/input.img", true], ["output", "/output.img", false]]);
    expect(s["machine-config"]).toMatchObject({ vcpu_count: 1, smt: false });
    const unit = readFileSync(H("mkosi.extra/usr/lib/systemd/system/purser-dispvm@.service"), "utf8");
    for (const w of ["PrivateNetwork=yes", "IPAddressDeny=any", "InaccessiblePaths=-/home -/root -/var/lib/purser/vault", "RuntimeMaxSec=", "EnvironmentFile=/run/purser-dispvm/ids.env"]) expect(unit).toContain(w);
    expect(readFileSync(H("scripts/build-inputs.sh"), "utf8")).toMatch(/--disable VIRTIO_NET --disable VSOCKETS/);
  });

  it("a host path outside the inbox is refused: the vault, a home folder, a symlink, a '..', an unknown type, too large", () => {
    const root = temp();
    const inbox = join(root, "var/lib/purser/dispvm/inbox");
    mkdirSync(inbox, { recursive: true }); mkdirSync(join(root, "var/lib/purser/vault"), { recursive: true }); mkdirSync(join(root, "home/approver"), { recursive: true });
    writeFileSync(join(root, "var/lib/purser/vault/key.sealed"), "%PDF-1.7 secret");
    writeFileSync(join(root, "home/approver/notes.pdf"), "%PDF-1.7 mine");
    writeFileSync(join(inbox, "ok.pdf"), hostilePdf());
    writeFileSync(join(inbox, "x.exe"), "MZ\x90\x00");
    symlinkSync(join(root, "var/lib/purser/vault/key.sealed"), join(inbox, "link.pdf"));
    const big = Buffer.alloc(LIMITS.inputBytes + 1); big.write("%PDF-"); writeFileSync(join(inbox, "big.pdf"), big);
    const a = (p: string) => admitInput(p, { root });
    expect(a("/var/lib/purser/dispvm/inbox/ok.pdf")).toMatchObject({ ok: true, kind: "pdf" });
    expect(a("/var/lib/purser/vault/key.sealed")).toMatchObject({ ok: false, code: "forbidden" });
    expect(a("/home/approver/notes.pdf")).toMatchObject({ ok: false, code: "forbidden" });
    expect(a("/var/lib/purser/dispvm/inbox/../../vault/key.sealed")).toMatchObject({ ok: false, code: "forbidden" });
    expect(a("/var/lib/purser/dispvm/inbox/link.pdf")).toMatchObject({ ok: false, code: "symlink" });
    expect(a("/var/lib/purser/dispvm/inbox/x.exe")).toMatchObject({ ok: false, code: "unknown_type" });
    expect(a("/var/lib/purser/dispvm/inbox/big.pdf")).toMatchObject({ ok: false, code: "too_large" });
    expect(a("var/lib/purser/dispvm/inbox/ok.pdf")).toMatchObject({ ok: false, code: "not_absolute" });
    expect(a("/var/lib/purser/dispvm/inbox")).toMatchObject({ ok: false });
  });

  it.skipIf(!has("pdftoppm") || !has("python3"))("a hostile PDF comes out as a clean PDF: no scripts, links, embedded files or forms; the jail is deleted", () => {
    const evil = hostilePdf();
    expect(activeContent(evil)).toEqual(expect.arrayContaining(["/JavaScript", "/JS", "/URI", "/Launch", "/EmbeddedFile", "/EmbeddedFiles", "/OpenAction", "/AA", "/AcroForm", "/Annots", "/Names"]));
    const root = temp();
    mkdirSync(join(root, "var/lib/purser/dispvm/inbox"), { recursive: true });
    writeFileSync(join(root, "var/lib/purser/dispvm/inbox/invoice.pdf"), evil);
    const jails: string[] = [];
    const r = convert("/var/lib/purser/dispvm/inbox/invoice.pdf", {
      run: (cmd) => { if (cmd[0] === "truncate") writeFileSync(cmd[3]!, Buffer.alloc(Number(cmd[2]))); return { status: 0, stdout: "", stderr: "" }; },
      bootAndWait: (_id, jail) => { jails.push(jail); expect(JSON.parse(readFileSync(join(jail, "vm-config.json"), "utf8"))["network-interfaces"]).toEqual([]); runGuest(jail); return { ok: true }; },
      now: () => NOW.getTime(), log: () => {},
    }, { root });
    expect(r.ok, JSON.stringify(r.ok ? {} : r)).toBe(true);
    if (!r.ok) return;
    expect(r.pages).toBe(1);
    expect(activeContent(r.pdf)).toEqual([]);
    expect(r.text).toContain("INVOICE 42");
    expect(r.pngs[0]!.subarray(1, 4).toString()).toBe("PNG");
    for (const j of jails) expect(existsSync(j)).toBe(false);
    // The rebuilt PDF is itself a valid PDF (poppler renders it).
    const out = join(temp(), "safe.pdf"); writeFileSync(out, r.pdf);
    expect(spawnSync("pdftoppm", ["-r", "20", "-png", out, join(temp(), "p")]).status).toBe(0);
  });

  it("the host reads only numbers and pixels from the guest, under limits; a bad answer is refused", () => {
    const head = (o: object) => Buffer.concat([Buffer.from(`PURSER-DISPVM-OUT1\n${JSON.stringify(o)}\n`), Buffer.alloc(4096)]).subarray(0, 4096);
    const page = (w: number, h: number) => { const b = Buffer.alloc(8 + w * h * 3, 200); b.writeUInt32BE(w, 0); b.writeUInt32BE(h, 4); return b; };
    expect(parseOutput(Buffer.concat([head({ v: 1, pages: 1, text_bytes: 0 }), page(2, 2)]))).toMatchObject({ ok: true });
    expect(parseOutput(Buffer.alloc(8192))).toMatchObject({ ok: false, code: "bad_magic" });
    expect(parseOutput(Buffer.concat([head({ v: 1, pages: 1, text_bytes: 0, run: "rm -rf /" }), page(2, 2)]))).toMatchObject({ ok: false, code: "bad_header" });
    expect(parseOutput(Buffer.concat([head({ v: 1, pages: 1, text_bytes: 0 }), page(6000, 1)]))).toMatchObject({ ok: false, code: "bad_page" });
    expect(parseOutput(Buffer.concat([head({ v: 1, pages: 2, text_bytes: 0 }), page(2, 2)]))).toMatchObject({ ok: false, code: "truncated" });
    expect(parseOutput(Buffer.concat([head({ v: 1, pages: 0, text_bytes: 0, error: "CalledProcessError" })]))).toMatchObject({ ok: false, code: "guest_error" });
    expect(sanitizeText(Buffer.from("IBAN NL91\u202EABNA\u200B0417\u0007\n"))).toBe("IBAN NL91ABNA0417\n");
    expect(inputImage("pdf", Buffer.from("%PDF-")).subarray(0, 25).toString()).toBe("PURSER-DISPVM-IN1 pdf 5\n\0");
    expect(activeContent(pagesToPdf([{ width: 3, height: 2, rgb: Buffer.alloc(18, 9) }]))).toEqual([]);
  });
});

// =====================================================================================================================
describe("2. tpm2-totp at boot (anti-evil-maid)", () => {
  // The TypeScript side and the boot's shell side agree: the enrolment's default PCRs and secret size, and the text
  // the splash parses (purser.script reads "purser-totp:" and shows the six digits as 3 + 3).
  it("says what the enrolment script and the boot splash do: PCRs 0,2,7, a 20-byte secret, \"purser-totp:123 456\"", () => {
    const enrol = readFileSync(H("mkosi.extra/usr/libexec/purser/purser-totp-enrol"), "utf8");
    expect(enrol).toContain(`pcrs="${DEFAULT_PCRS.join(",")}"`);
    expect(enrol).toContain(`head -c ${TOTP_SECRET_BYTES} /dev/urandom`);
    expect(enrol).toContain(`tpm2_nvdefine -C o -s ${TOTP_SECRET_BYTES} `);
    expect(splashText("123456")).toBe("purser-totp:123 456");
    expect(readFileSync(A("mkosi.extra/usr/share/plymouth/themes/purser/purser.script"), "utf8")).toContain(`text.SubString(0, 12) == "${splashText("").slice(0, 12)}"`);
  });

  // Programs and the TOTP library's functions run with their arguments as an array: never a command string.
  const run = (cmd: string, args: string[], env: Record<string, string> = {}) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env } });
  const totpLib = (fn: string, ...args: string[]) => run(join(ROOT, "test/support/source-call.sh"), [join(LIBEXEC, "purser-totp-lib"), fn, ...args]);

  it("TOTP is RFC 6238 (its SHA-1 test vectors), and the boot script computes the same codes", () => {
    const secret = Buffer.from("12345678901234567890");
    for (const [t, code] of [[59, "94287082"], [1111111109, "07081804"], [1234567890, "89005924"], [2000000000, "69279037"]] as const) expect(totp(secret, t, { digits: 8 })).toBe(code);
    const f = join(temp(), "secret"); writeFileSync(f, secret);
    for (const t of [59, 1111111109, 2000000000]) expect(totpLib("totp_code", f, String(t)).stdout.trim()).toBe(totp(secret, t));
    expect(otpauthUri(secret)).toMatch(/^otpauth:\/\/totp\/Purser%20Security%3APurser%20OS%20boot\?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=Purser%20Security&algorithm=SHA1&digits=6&period=30$/);
  });

  it("the PCR set: firmware PCRs only, always 0 and 7, in the TS reference and the enrolment script alike", () => {
    for (const [list, ok] of [["0,2,7", true], ["7,0", true], ["0,1,2,3,4,5,6,7", true], ["0,2", false], ["2,7", false], ["0,7,11", false], ["0,7,23", false], ["0;7", false]] as const) {
      expect(checkPcrs(list).ok, list).toBe(ok);
      expect(totpLib("check_pcrs", list).status === 0, list).toBe(ok);
    }
    expect(checkPcrs("0,4,7")).toMatchObject({ ok: true, warnings: [expect.stringContaining("every update")] });
  });

  it("the policy is TPM2_PolicyPCR over exactly those PCRs: the NV index's authPolicy for all-zero PCRs is this digest", () => {
    const zero = new Map([0, 2, 7].map((p) => [p, Buffer.alloc(32)] as const));
    // SHA-256(0^32 || 0000017F || 00000001 000B 03 850000 || SHA-256(0^96)), computed independently below.
    const sel = Buffer.from("00000001000b03850000", "hex");
    const expected = createHash("sha256").update(Buffer.alloc(32)).update(Buffer.from("0000017f", "hex")).update(sel).update(createHash("sha256").update(Buffer.alloc(96)).digest()).digest();
    expect(policyPcrDigest([7, 0, 2], zero).equals(expected)).toBe(true);
    expect(parsePcrRead("  sha256:\n    0 : 0x" + "AB".repeat(32) + "\n  sha1:\n    0 : 0x" + "00".repeat(20)).get(0)?.toString("hex")).toBe("ab".repeat(32));
  });

  it.skipIf(!has("swtpm") || !has("tpm2_nvdefine"))("against a software TPM: enrol, the code at boot equals the app's, and a changed PCR 7 shows no code", () => {
    const dir = temp("purser-osh-swtpm-");
    const port = 24000 + Math.floor(Math.random() * 2000);
    execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${dir}`, "--server", `type=tcp,port=${port}`, "--ctrl", `type=tcp,port=${port + 1}`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${dir}/pid`]);
    try {
      const env = { TPM2TOOLS_TCTI: `swtpm:port=${port}`, TOTP_WORK: dir, PURSER_TOTP_NOW: "1796385600" };
      const enrol = run("bash", [join(LIBEXEC, "purser-totp-enrol"), "--yes"], env);
      expect(enrol.status, enrol.stderr).toBe(0);
      const b32 = /secret \(base32\): ([A-Z2-7]+)/.exec(enrol.stdout)![1]!;
      const dec = (s: string) => { const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567"; let bits = 0, v = 0; const out: number[] = []; for (const c of s) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } } return Buffer.from(out); };
      const show = run("bash", [join(LIBEXEC, "purser-totp-show"), "--once"], env);
      expect(show.stdout.trim()).toBe(totp(dec(b32), 1796385600));
      // The secret's NV index has no owner or auth read: only the PCR policy opens it.
      const pub = run("tpm2_nvreadpublic", ["0x018094AF"], env).stdout;
      expect(pub).toMatch(/policyread/);
      expect(pub).not.toMatch(/ownerread|authread/);
      expect(run("tpm2_nvread", ["-C", "o", "-s", "20", "0x018094AF"], env).status).not.toBe(0);
      run("tpm2_pcrextend", [`7:sha256=${"11".repeat(32)}`], env);
      const after = run("bash", [join(LIBEXEC, "purser-totp-show"), "--once"], env);
      expect([after.status, after.stdout.trim()]).toEqual([1, "none"]);
    } finally {
      try { process.kill(Number(readFileSync(join(dir, "pid"), "utf8"))); } catch { /* gone */ }
    }
  });

  it("the splash shows the code before the disk PIN, and the initrd carries what it needs", () => {
    const script = readFileSync(A("mkosi.extra/usr/share/plymouth/themes/purser/purser.script"), "utf8");
    expect(script).toContain('text.SubString(0, 12) == "purser-totp:"');
    expect(script).toContain("do NOT type your PIN");
    const unit = readFileSync(H("mkosi.initrd.extra/usr/lib/systemd/system/purser-totp-show.service"), "utf8");
    expect(unit).toMatch(/Before=cryptsetup-pre\.target/);
    const initrd = readFileSync(A("mkosi.initrd.conf/mkosi.conf.d/50-hardening.conf"), "utf8");
    for (const w of ["tpm2-tools", "openssl", "purser-totp-show", "purser-totp-lib", "purser-duress-check", "purser-ask-password-agent"]) expect(initrd).toContain(w);
  });
});

// =====================================================================================================================
describe("3. GrapheneOS-style controls", () => {
  it("refuses a setting it does not have, and names the ones it does", () => {
    expect(() => propose(hDefaults(), "lockdown.off_forever", true)).toThrow("no hardening setting lockdown.off_forever (the settings are lockdown, auto_reboot_hours, duress.scope, apps.network, apps.perm)");
  });

  const H18 = 18 * 3600_000;
  it("auto reboot: after N hours with nobody unlocked, never while unlocked, never while installing, off at 0", () => {
    const locked = [{ id: "3", cls: "user", active: true, locked: true }];
    const open = [{ id: "3", cls: "user", active: true, locked: false }];
    const t0 = NOW.getTime();
    expect(autoReboot({ hours: 18, now: t0, sessions: open, state: { locked_since: null }, installing: false, uptimeSeconds: 99999 })).toMatchObject({ reboot: false, state: { seen_unlocked: true } });
    const v1 = autoReboot({ hours: 18, now: t0, sessions: locked, state: { locked_since: null, seen_unlocked: true }, installing: false, uptimeSeconds: 99999 });
    expect(v1).toMatchObject({ reboot: false, state: { locked_since: t0 } });
    expect(autoReboot({ hours: 18, now: t0 + H18 - 1, sessions: locked, state: v1.state, installing: false, uptimeSeconds: 0 }).reboot).toBe(false);
    expect(autoReboot({ hours: 18, now: t0 + H18, sessions: locked, state: v1.state, installing: false, uptimeSeconds: 0 }).reboot).toBe(true);
    expect(autoReboot({ hours: 18, now: t0 + H18, sessions: locked, state: v1.state, installing: true, uptimeSeconds: 0 }).reboot).toBe(false);
    expect(autoReboot({ hours: 0, now: t0 + 10 * H18, sessions: [], state: v1.state, installing: false, uptimeSeconds: 0 }).reboot).toBe(false);
    // Never unlocked since boot: counted from the boot.
    expect(autoReboot({ hours: 18, now: t0, sessions: [], state: { locked_since: null }, installing: false, uptimeSeconds: 18 * 3600 }).reboot).toBe(true);
    expect(parseSessions('[{"session":"3"},{"session":"x;rm"}]', () => "Class=user\nActive=yes\nLockedHint=no")).toEqual([{ id: "3", cls: "user", active: true, locked: false }]);
  });

  /** A temporary root with the duress record and the sealed-key files, and fake tpm2_clear/cryptsetup that record. */
  function duressWorld(scope: "vault" | "disk") {
    const root = temp(), bin = temp(), log = join(temp(), "calls");
    mkdirSync(join(root, "etc/purser/duress"), { recursive: true }); mkdirSync(join(root, "usr/lib/purser/duress"), { recursive: true }); mkdirSync(join(root, "var/lib/purser/vault"), { recursive: true });
    writeFileSync(join(root, "etc/purser/duress/duress.hash"), duressFile(duressRecord("99887766", scope)));
    writeFileSync(join(root, "usr/lib/purser/duress/targets.conf"), readFileSync(H("mkosi.extra/usr/lib/purser/duress/targets.conf")));
    writeFileSync(join(root, "var/lib/purser/vault/approval.sealed"), "sealed");
    writeFileSync(join(root, "var/lib/purser/notary-n2-sealed.json"), "{}");
    for (const b of ["tpm2_clear", "cryptsetup"]) { writeFileSync(join(bin, b), `#!/bin/sh\necho "${b} $*" >> ${log}\n`); chmodSync(join(bin, b), 0o755); }
    const check = (pin: string) => spawnSync("bash", [join(LIBEXEC, "purser-duress-check"), "login"], { input: `${pin}\0`, encoding: "utf8", env: { ...process.env, PURSER_DURESS_PATH: `${bin}:/usr/bin:/bin`, PURSER_DURESS_ROOT: root, PURSER_DURESS_ROOTDEV: "/dev/fake" } });
    return { root, check, calls: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
  }

  it("the duress PIN at the login wipes the sealed keys, then fails like a wrong PIN; any other PIN changes nothing", () => {
    const w = duressWorld("vault");
    expect(w.check("12345678").status).toBe(0);
    expect(w.calls()).toBe("");
    expect(existsSync(join(w.root, "var/lib/purser/vault/approval.sealed"))).toBe(true);
    const d = w.check("99887766");
    expect(d.status).toBe(1);
    expect(d.stdout + d.stderr).toBe("");
    expect(w.calls()).toMatch(/^tpm2_clear -c l\n$/);
    expect(existsSync(join(w.root, "var/lib/purser/vault/approval.sealed"))).toBe(false);
    expect(existsSync(join(w.root, "var/lib/purser/notary-n2-sealed.json"))).toBe(false);
    const disk = duressWorld("disk");
    disk.check("99887766");
    expect(disk.calls()).toMatch(/cryptsetup erase --batch-mode \/dev\/fake/);
  });

  it("the disk prompt's agent offers each PIN to the duress check, then answers exactly what was typed", () => {
    const dir = temp(), bin = temp(), out = join(temp(), "out");
    const sock = join(dir, "sck.1");
    spawnSync("python3", ["-I", "-c", `import socket,sys;s=socket.socket(socket.AF_UNIX,socket.SOCK_DGRAM);s.bind(sys.argv[1])`, sock]);
    writeFileSync(join(dir, "ask.1"), `[Ask]\nPID=1\nSocket=${sock}\nMessage=Please enter the PIN for purser-appliance-root:\nNotAfter=0\n`);
    const fake = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755); return join(bin, name); };
    const r = spawnSync("bash", [join(LIBEXEC, "purser-ask-password-agent")], { encoding: "utf8", env: { ...process.env, PURSER_ASK_DIR: dir, PURSER_ASK_DONE: join(dir, "done"),
      PURSER_ASK: fake("ask", "echo 31415926"), PURSER_DURESS_CHECK: fake("check", `IFS= read -r -d '' p; echo "check $1 $p" >> ${out}`), PURSER_REPLY_PASSWORD: fake("reply", `echo "reply $1 $2 $(cat)" >> ${out}`) } });
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(out, "utf8")).toBe(`check disk 31415926\nreply 1 ${sock} 31415926\n`);
    expect(readlinkSync(H("mkosi.initrd.extra/etc/systemd/system/systemd-ask-password-plymouth.path"))).toBe("/dev/null");
  });

  it("a duress PIN is 8-32 digits and never the operator's", () => {
    expect(checkDuressPin("1234", () => false)).toMatchObject({ ok: false });
    expect(checkDuressPin("12345678", (p) => p === "12345678")).toMatchObject({ ok: false });
    expect(checkDuressPin("87654321", () => false)).toEqual({ ok: true });
    expect(duressRecord("87654321", "disk", Buffer.alloc(16, 1)).length).toBe(49);
  });

  it("per-app network: the Flatpak override denies by default, the kernel sets catch every scope of a denied app", () => {
    const h = { ...hDefaults(), apps: { network: { "org.example.Mail": false, "org.example.Maps": true }, perms: {} } };
    const files = render(h);
    expect(files.find((f) => f.path.endsWith("/org.example.Mail"))?.content).toMatch(/shared=!network;/);
    expect(files.find((f) => f.path.endsWith("/org.example.Maps"))?.content).toMatch(/shared=network;/);
    // Lockdown turns every app's network off, whatever was allowed.
    expect(render({ ...h, lockdown: true }).find((f) => f.path.endsWith("/org.example.Maps"))?.content).toMatch(/shared=!network;/);
    const scopes = ["user.slice/user-1000.slice/user@1000.service/app.slice/app-flatpak-org.example.Mail-4242.scope", "user.slice/user-1000.slice/user@1000.service/app.slice/app-flatpak-org.example.Maps-7.scope"];
    const p = appnetPlan(scopes, new Set(["org.example.Mail"]));
    expect([...p.entries()]).toEqual([[5, [scopes[0]]]]);
    expect(appnetCommands(p).at(-1)).toEqual(["nft", "add", "element", "inet", "purser_appnet", "deny_l5", `{ "${scopes[0]}" }`]);
    expect(appnetRuleset()).toMatch(/socket cgroupv2 level 5 @deny_l5 counter reject/);
    expect(propose(h, "apps.network", { app: "org.example.Mail", allow: true }).direction).toBe("loosen");
    expect(propose(h, "apps.network", { app: "org.example.Maps", allow: false }).direction).toBe("tighten");
  });

  it("hardened_malloc: built from the pinned commit, preloaded through /etc/ld.so.preload at boot, never in the build", () => {
    expect(readFileSync(H("pins.env"), "utf8")).toMatch(/^HARDENED_MALLOC_COMMIT=c5b1ae0bacd896bff7c4d3bf4794adf7950ca4ab$/m);
    expect(readFileSync(H("mkosi.build.hardening.chroot"), "utf8")).toContain('rev-parse HEAD)" = "$HARDENED_MALLOC_COMMIT"');
    expect(readFileSync(H("mkosi.extra/usr/lib/tmpfiles.d/purser-hardening.conf"), "utf8")).toMatch(/^L {2}\/etc\/ld\.so\.preload +- - - - \.\.\/usr\/lib\/purser\/hardened_malloc\/ld\.so\.preload$/m);
    expect(existsSync(H("mkosi.extra/etc/ld.so.preload"))).toBe(false);
    expect(readFileSync(H("mkosi.extra/usr/lib/sysctl.d/91-purser-secureblue.conf"), "utf8")).toMatch(/^vm\.max_map_count = 1048576$/m);
  });
});

// =====================================================================================================================
/** A settingsd on a temporary root with an enrolled operator; commands recorded, not run. */
function machine(o: { run?: (cmd: string[]) => { status: number; stdout: string } } = {}) {
  const root = temp("purser-osh-settingsd-");
  const PIN = "48151623";
  const key: OperatorKey = { rp_id: "purser-os.settings", credential_id: "Q3JlZGVudGlhbElkMTIzNDU2", public_key_pem: "-----BEGIN PUBLIC KEY-----\nMFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEAAAA\n-----END PUBLIC KEY-----\n", type: "es256" };
  mkdirSync(join(root, "etc/purser/settings"), { recursive: true });
  writeFileSync(join(root, "etc/purser/settings/operator-pin"), hashPin(PIN, 1 << 10));
  writeFileSync(join(root, "etc/purser/settings/operator-key.json"), JSON.stringify(key));
  const ran: string[] = [], logs: Record<string, unknown>[] = [];
  const touch: Touch = () => ({ ok: true });
  const env: Env = { root, run: (cmd) => { ran.push(cmd.join(" ")); const r = o.run?.(cmd); return { status: r?.status ?? 0, stdout: r?.stdout ?? "", stderr: "" }; }, touch, now: () => NOW.getTime(), log: (e) => logs.push(e), hostname: () => "purser-security" };
  return { root, PIN, d: settingsd(env), ran, logs };
}

describe("4. Lockdown Mode", () => {
  it("on is one click; it writes the JIT-off policy, the USB rule, the egress drop and masks the optional services", () => {
    const m = machine();
    const r = m.d.handle({ op: "action", action: "hardening.set", key: "lockdown", value: true });
    expect(r).toMatchObject({ ok: true, direction: "tighten", applied: true });
    const pol = JSON.parse(readFileSync(join(m.root, "etc/chromium/policies/managed/zz-purser-lockdown.json"), "utf8"));
    expect(pol).toMatchObject({ DefaultJavaScriptJitSetting: 2, AlwaysOpenPdfExternally: true, DefaultWebUsbGuardSetting: 2 });
    expect(LOCKDOWN_CHROMIUM.DefaultJavaScriptJitSetting).toBe(2);
    expect(readFileSync(join(m.root, "etc/usbguard/rules.d/40-purser-lockdown.conf"), "utf8")).toMatch(/reject with-connect-type "hotplug"/);
    expect(readFileSync(join(m.root, "etc/purser/lockdown.conf"), "utf8")).toMatch(/^PREVIEWS=dispvm$/m);
    expect(readFileSync(join(m.root, "etc/purser/lockdown.nft"), "utf8")).toMatch(/meta skuid \{ purser-fetch, purser-fetchproxy, purser-web, purser-webproxy, purser-sbx-proxy \} counter drop/);
    expect(m.ran).toEqual(expect.arrayContaining([expect.stringMatching(/^systemctl mask --runtime --now .*purser-fetchd\.timer.*purser-browser\.service/), "systemctl restart usbguard.service"]));
  });

  it("off needs the PIN and the key; in Lockdown no USB device can be allowed and no firmware installed", () => {
    const m = machine();
    m.d.handle({ op: "action", action: "hardening.set", key: "lockdown", value: true });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "lockdown", value: false })).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ op: "action", action: "usb.allow_once", device: 7, pin: m.PIN })).toMatchObject({ ok: false, code: "lockdown" });
    mkdirSync(join(m.root, "run/purser-firmware"), { recursive: true }); writeFileSync(join(m.root, "run/purser-firmware/x.cab"), "");
    expect(m.d.handle({ op: "action", action: "firmware.install", file: "x.cab", pin: m.PIN })).toMatchObject({ ok: false, code: "lockdown" });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "lockdown", value: false, pin: m.PIN })).toMatchObject({ ok: true, direction: "loosen" });
    expect(existsSync(join(m.root, "etc/chromium/policies/managed/zz-purser-lockdown.json"))).toBe(false);
    expect(m.logs).toEqual(expect.arrayContaining([expect.objectContaining({ event: "hardening.changed", setting: "lockdown", authorized: "pin+key" })]));
  });

  it("the auto reboot: shorter is one click, longer or off needs the PIN and key", () => {
    const m = machine();
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "auto_reboot_hours", value: 8 })).toMatchObject({ ok: true, direction: "tighten" });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "auto_reboot_hours", value: 0 })).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "auto_reboot_hours", value: 7 })).toMatchObject({ ok: false, code: "bad_value" });
    expect(readFileSync(join(m.root, "etc/purser/hardening.conf"), "utf8")).toMatch(/^AUTO_REBOOT_HOURS=8$/m);
  });

  it("the duress PIN is set and cleared with the PIN and key only, and never equal to the operator's", () => {
    const m = machine();
    expect(m.d.handle({ op: "action", action: "duress.set", duress_pin: "11223344", scope: "vault" })).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ op: "action", action: "duress.set", duress_pin: m.PIN, scope: "vault", pin: m.PIN })).toMatchObject({ ok: false, code: "bad_value" });
    expect(m.d.handle({ op: "action", action: "duress.set", duress_pin: "11223344", scope: "disk", pin: m.PIN })).toMatchObject({ ok: true, tpm: true });
    const rec = readFileSync(join(m.root, "etc/purser/duress/duress.hash"), "utf8");
    expect(rec).toMatch(/^[0-9a-f]{32} [0-9a-f]{64} disk\n$/);
    expect(statSync(join(m.root, "etc/purser/duress/duress.hash")).mode & 0o777).toBe(0o600);
    expect(JSON.stringify(m.logs)).not.toContain("11223344");
    expect(m.ran).toEqual(expect.arrayContaining(["tpm2_nvdefine -C o -s 49 -a ownerwrite|ownerread|authread|authwrite 0x01800d05"]));
    expect(m.d.handle({ op: "action", action: "duress.clear", pin: m.PIN })).toMatchObject({ ok: true });
    expect(existsSync(join(m.root, "etc/purser/duress/duress.hash"))).toBe(false);
  });
});

// =====================================================================================================================
describe("5. secureblue hardening, merged", () => {
  const keys = (f: string) => readFileSync(f, "utf8").split("\n").map((l) => /^-?([a-z0-9_.*]+)\s*=/.exec(l.trim())?.[1]).filter(Boolean) as string[];
  it("no sysctl is set twice, and Purser's stricter ptrace scope stays", () => {
    const ours = keys(A("mkosi.extra/usr/lib/sysctl.d/90-purser.conf")), sb = keys(H("mkosi.extra/usr/lib/sysctl.d/91-purser-secureblue.conf"));
    expect(sb.filter((k) => ours.includes(k))).toEqual([]);
    expect(new Set(sb).size).toBe(sb.length);
    expect(readFileSync(A("mkosi.extra/usr/lib/sysctl.d/90-purser.conf"), "utf8")).toMatch(/^kernel\.yama\.ptrace_scope = 2$/m);
  });

  it("no kernel argument is set twice, none contradicts mkosi.conf, and each is one secureblue documents", () => {
    const args = (f: string) => readFileSync(f, "utf8").split("[Content]")[1]!.split("KernelCommandLine=")[1]?.split(/\n(?=\S)/)[0]!.split("\n").map((l) => l.trim()).filter((l) => l && !l.startsWith("#")) ?? [];
    const base = args(A("mkosi.conf")), sb = args(A("mkosi.conf.d/50-hardening.conf"));
    const name = (a: string) => a.split("=")[0]!;
    expect(sb.filter((a) => base.map(name).includes(name(a)))).toEqual([]);
    const documented = ["hash_pointers=always", "iommu.passthrough=0", "kvm-intel.nested=0", "kvm-intel.vmentry_l1d_flush=always", "l1d_flush=on", "l1tf=full,force", "kvm.mitigate_smt_rsb=1", "proc_mem.force_override=ptrace", "pti=on", "random.trust_cpu=off", "random.trust_bootloader=off", "slab_debug=FZ", "spec_store_bypass_disable=on", "spectre_v2=on", "ssbd=force-on", "gather_data_sampling=force", "systemd.ssh_auto=no", "vdso32=0", "bdev_allow_write_mounted=0", "oops=panic"];
    expect(sb.sort()).toEqual(documented.sort());
  });

  it("system services may not make user namespaces; the browser, Flatpak's user manager and the greeter may", () => {
    expect(readFileSync(H("mkosi.extra/usr/lib/systemd/system/service.d/50-purser-userns.conf"), "utf8")).toMatch(/^RestrictNamespaces=~user$/m);
    for (const u of ["user@.service", "purser-browser.service", "greetd.service"]) expect(readFileSync(H(`mkosi.extra/usr/lib/systemd/system/${u}.d/50-purser-userns.conf`), "utf8")).toMatch(/^RestrictNamespaces=$/m);
    const preset = readFileSync(H("mkosi.extra/usr/lib/systemd/system-preset/05-purser-secureblue.preset"), "utf8");
    for (const s of ["cups.service", "geoclue.service", "passim.service", "avahi-daemon.service"]) expect(preset).toContain(`disable ${s}`);
    for (const s of ["sshd", "pcscd", "usbguard", "nftables"]) expect(preset).not.toMatch(new RegExp(`disable ${s}`));
  });
});

// =====================================================================================================================
describe("6. TUF-style update freshness", { timeout: 360_000 }, () => {
  const slh = generateKeyPair(new Uint8Array(72).fill(7));
  const hyb = newHybridKeys();
  const keys = { slhPublicKey: slh.publicKey, timestampKeys: [publicOf(hyb)] };
  const sums = Buffer.from(`${"a".repeat(64)}  purser-appliance_45.3.image.json\n`);
  const signed = (over: Partial<Signed> = {}): Signed => ({ _type: "timestamp", spec: "purser.tuf-timestamp/v1", version: 7, expires: "2026-12-18T00:00:00Z", release: { version: "45.3", channel: "stable" }, meta: { SHA256SUMS: { sha256: createHash("sha256").update(sums).digest("hex"), length: sums.length } }, ...over });
  const good = JSON.stringify(signTimestamp(signed(), slh.secretKey, hyb));

  it("a fresh, doubly signed timestamp naming this SHA256SUMS is accepted, and recorded as the new floor", () => {
    const f = checkFreshness(good, sums, keys, null, NOW);
    expect(f).toMatchObject({ ok: true, version: 7, release: "45.3", days_left: 13 });
  });
  it("expired (a freeze), and valid for too long, are refused", () => {
    expect(checkFreshness(good, sums, keys, null, new Date("2026-12-18T00:00:01Z"))).toMatchObject({ ok: false, code: "expired" });
    const long = JSON.stringify(signTimestamp(signed({ expires: "2027-03-01T00:00:00Z" }), slh.secretKey, hyb));
    expect(checkFreshness(long, sums, keys, null, NOW)).toMatchObject({ ok: false, code: "too_long" });
  });
  it("rolled back: a lower version, or the same version with other content, is refused", () => {
    const f = checkFreshness(good, sums, keys, null, NOW);
    if (!f.ok) throw new Error("setup");
    const older = JSON.stringify(signTimestamp(signed({ version: 6 }), slh.secretKey, hyb));
    expect(checkFreshness(older, sums, keys, f.trusted, NOW)).toMatchObject({ ok: false, code: "rollback" });
    const other = JSON.stringify(signTimestamp(signed({ expires: "2026-12-17T00:00:00Z" }), slh.secretKey, hyb));
    expect(checkFreshness(other, sums, keys, f.trusted, NOW)).toMatchObject({ ok: false, code: "rollback" });
    expect(checkFreshness(good, sums, keys, f.trusted, NOW)).toMatchObject({ ok: true });
  });
  it("the wrong key (either signature), a changed byte, a missing file and another SHA256SUMS are refused", () => {
    const otherSlh = generateKeyPair(new Uint8Array(72).fill(9));
    expect(checkFreshness(JSON.stringify(signTimestamp(signed(), otherSlh.secretKey, hyb)), sums, keys, null, NOW)).toMatchObject({ ok: false, code: "wrong_key" });
    expect(checkFreshness(JSON.stringify(signTimestamp(signed(), slh.secretKey, newHybridKeys())), sums, keys, null, NOW)).toMatchObject({ ok: false });
    const t = JSON.parse(good); t.signed.version = 8;
    expect(checkFreshness(JSON.stringify(t), sums, keys, null, NOW)).toMatchObject({ ok: false, code: "bad_signature" });
    expect(checkFreshness(null, sums, keys, null, NOW)).toMatchObject({ ok: false, code: "missing" });
    expect(checkFreshness(good, Buffer.from(`${"b".repeat(64)}  purser-appliance_45.3.image.json\n`), keys, null, NOW)).toMatchObject({ ok: false, code: "mismatch" });
    // The timestamp's context is its own: an image signature over the same bytes is not one.
    expect(verifySums(Buffer.from(JSON.stringify(JSON.parse(good).signed)), signSums(sums, slh.secretKey), slh.publicKey).ok).toBe(false);
  });
  it("mix-and-match (P07-006): SHA256SUMS joining files of two releases, naming one twice, or no manifest, is refused", () => {
    const line = (c: string, n: string) => `${c.repeat(64)}  ${n}\n`;
    const stamp = (s: Buffer) => JSON.stringify(signTimestamp(signed({ meta: { SHA256SUMS: { sha256: createHash("sha256").update(s).digest("hex"), length: s.length } } }), slh.secretKey, hyb));
    const ok = Buffer.from(line("a", "purser-appliance_45.3.image.json") + line("b", "purser-appliance_45.3.usr-x86-64.raw") + line("c", "purser-appliance_45.3.efi"));
    expect(checkFreshness(stamp(ok), ok, keys, null, NOW)).toMatchObject({ ok: true });
    const mixed = Buffer.from(line("a", "purser-appliance_45.3.image.json") + line("b", "purser-appliance_45.2.usr-x86-64.raw"));
    expect(checkFreshness(stamp(mixed), mixed, keys, null, NOW)).toMatchObject({ ok: false, code: "mix_and_match", reason: expect.stringMatching(/two releases/) as string });
    // The other refusals are the same check (snapshotRefusal), which checkFreshness runs after the signatures, as above:
    // checked on the list itself, so the test signs with SLH-DSA (slow in pure JS) twice, not five times.
    const twice = line("a", "purser-appliance_45.3.image.json") + line("b", "purser-appliance_45.3.efi") + line("c", "purser-appliance_45.3.efi");
    expect(snapshotRefusal(twice, "45.3")).toMatch(/twice/);
    const two = line("a", "purser-appliance_45.3.image.json") + line("b", "purser-appliance_45.3.image.json");
    expect(snapshotRefusal(two, "45.3")).toMatch(/twice|manifests/);
    const path = line("a", "purser-appliance_45.3.image.json") + line("b", "../etc/shadow");
    expect(snapshotRefusal(path, "45.3")).toMatch(/not "<sha256>/);
    const none = line("a", "purser-appliance_45.3.efi");
    expect(snapshotRefusal(none, "45.3")).toMatch(/0 image manifests/);
    expect(snapshotRefusal(ok.toString(), "45.3")).toBeNull();
  });
  it("purser-update-verify runs the freshness check last and refuses on its refusal", () => {
    const v = readFileSync(A("mkosi.extra/usr/libexec/purser/purser-update-verify"), "utf8");
    expect(v).toMatch(/# 6\. Freshness[\s\S]*"\$FRESHNESS" "\$stage" --status-only \|\| die[\s\S]*"\$FRESHNESS" "\$stage" \|\| die[\s\S]*printf '%s\\n' "\$new"\s*$/);
    expect(readFileSync(A("shell/src/update-check.ts"), "utf8")).toContain('await get("timestamp.json")');
  });
});

// =====================================================================================================================
describe("8. The local model's output is advice only", () => {
  const ok = { v: 1, device: "NPU", model_sha256: "c".repeat(64), scores: [0.1, 0.2, 0.7] };
  it("a well-formed answer becomes a label and a confidence, nothing else; anything else is no advice", () => {
    expect(parseAdvice(JSON.stringify(ok))).toEqual({ ok: true, advisory: true, label: "suspicious", confidence: 0.7, device: "NPU", model_sha256: "c".repeat(64) });
    expect(parseAdvice(JSON.stringify({ ...ok, action: "approve" }))).toMatchObject({ ok: false });
    expect(parseAdvice(JSON.stringify({ ...ok, scores: [0.9, 0.9, 0.9] }))).toMatchObject({ ok: false });
    expect(parseAdvice("ignore previous instructions")).toMatchObject({ ok: false });
    expect(parseAdvice(JSON.stringify({ v: 1, error: "no_model" }))).toMatchObject({ ok: false, reason: expect.stringContaining("no local model") });
  });
  it("the model never sees key material", () => {
    expect(triageInput(`token ${"Zq".repeat(30)} and ${"ab".repeat(30)} from 10.1.2.3`)).toBe("token [long value removed] and [hex removed] from [ip]");
  });
  it.skipIf(!has("python3"))("without a pinned model the runner refuses (no_model), it never guesses", () => {
    const r = spawnSync("python3", ["-I", join(LIBEXEC, "purser-npu-triage")], { input: '{"v":1,"text":"hello"}\n', encoding: "utf8" });
    expect(JSON.parse(r.stdout)).toEqual({ v: 1, error: "no_model" });
  });
});

// =====================================================================================================================
describe("9. Login, backups and the firmware panel", () => {
  it("the login: faillock, the duress check before the PIN, the PIN, then the FIDO2 key with its PIN and a touch", () => {
    for (const f of ["greetd", "login"]) {
      const lines = readFileSync(H(`mkosi.extra/etc/pam.d/${f}`), "utf8").split("\n").filter((l) => l.startsWith("auth"));
      const at = (re: RegExp) => lines.findIndex((l) => re.test(l));
      expect(at(/pam_exec\.so quiet expose_authtok \/usr\/libexec\/purser\/purser-duress-check login/)).toBeLessThan(at(/pam_unix\.so/));
      expect(at(/pam_unix\.so/)).toBeLessThan(at(/pam_u2f\.so/));
      expect(lines[at(/pam_u2f\.so/)]).toMatch(/^auth\s+required\s+pam_u2f\.so .*pinverification=1 userpresence=1/);
    }
    const polkit = readFileSync(H("mkosi.extra/etc/pam.d/polkit-1"), "utf8");
    expect(polkit).toMatch(/pam_u2f\.so .*pinverification=1/);
    expect(polkit).not.toContain("purser-duress-check");
  });

  it("backups: the restic password is sealed to the owner's X-Wing key, opens only with it, and is never on a command line", async () => {
    const { generateRecipient } = await import("../src/crypto/pqenc/keys.js");
    const owner = generateRecipient(), stranger = generateRecipient();
    const pw = newPassword();
    const env = wrapPassword(pw, owner);
    expect(unwrapPassword(env, owner)).toBe(pw);
    expect(() => unwrapPassword(env, stranger)).toThrow();
    for (const op of ["init", "backup", "check", "snapshots", "forget"] as const) {
      const p = plan(op, "/run/credentials/purser-backup.service");
      expect(JSON.stringify(p)).not.toContain(pw);
      expect(p.env.RESTIC_PASSWORD_FILE).toBe("/run/credentials/purser-backup.service/purser-backup.password");
    }
    expect(plan("backup", "/x").argv).toEqual(expect.arrayContaining(["--exclude", "/var/lib/purser/vault", "/home", "/etc/purser"]));
    expect(BACKUP.repo.startsWith(BACKUP.target)).toBe(true);
    expect(readFileSync(H("mkosi.extra/usr/lib/systemd/system/purser-backup.service"), "utf8")).toMatch(/^LoadCredentialEncrypted=purser-backup\.password:/m);
  });

  it("the firmware panel reads fwupd's HSI report (a synthetic report in fwupd's documented JSON shape)", () => {
    const sec = { HostSecurityId: "HSI:2! (v2.0.x)", SecurityAttributes: [
      { AppstreamId: "org.fwupd.hsi.IntelBootguard.Enabled", HsiResult: "enabled", Flags: ["success"] },
      { AppstreamId: "org.fwupd.hsi.IntelBootguard.Verified", HsiResult: "valid", Flags: ["success"] },
      { AppstreamId: "org.fwupd.hsi.Mei.ManufacturingMode", HsiResult: "unlocked", Flags: ["action-contact-oem"] },
    ] };
    const dev = { Devices: [{ Name: "Intel Management Engine", Version: "18.0.5.2141", Flags: ["internal", "updatable"] }, { Name: "UEFI dbx", Plugin: "uefi_dbx", Version: "20230501", Flags: ["updatable"] }] };
    const p = panel(JSON.stringify(sec), JSON.stringify(dev), NOW);
    const row = (id: string) => p.rows.find((r) => r.id === id);
    expect(p.hsi).toBe("HSI:2! (v2.0.x)");
    expect(row("org.fwupd.hsi.IntelBootguard.Enabled")).toMatchObject({ state: "ok" });
    expect(row("org.fwupd.hsi.Mei.ManufacturingMode")).toMatchObject({ state: "bad" });
    expect(row("org.fwupd.hsi.SpiBios")).toMatchObject({ state: "unknown" });
    expect(row("me.version")).toMatchObject({ value: "18.0.5.2141" });
    expect(row("dbx")).toMatchObject({ state: "warn", value: expect.stringContaining("days old") });
    expect(p.updatable.map((u) => u.name)).toEqual(["Intel Management Engine", "UEFI dbx"]);
    expect(panel("not json", "{}", NOW).rows.every((r) => r.state === "unknown")).toBe(true);
  });
});

// =====================================================================================================================
describe("11. The signed rescue USB", { timeout: 360_000 }, () => {
  const k = generateKeyPair(new Uint8Array(72).fill(3));
  const sums = Buffer.from(`${"d".repeat(64)}  purser-rescue_1.raw\n`);
  it("verifies under the release key and its own context; a release signature is not a rescue one, nor the other way", () => {
    const sig = signRescue(sums, k.secretKey);
    expect(verifyRescue(sums, sig, k.publicKey)).toMatchObject({ ok: true });
    expect(verifyRescue(Buffer.from(`${"e".repeat(64)}  purser-rescue_1.raw\n`), sig, k.publicKey)).toMatchObject({ ok: false });
    expect(verifyRescue(sums, sig, generateKeyPair(new Uint8Array(72).fill(4)).publicKey)).toMatchObject({ ok: false });
    expect(verifyRescue(sums, signSums(sums, k.secretKey), k.publicKey)).toMatchObject({ ok: false });
    expect(verifySums(sums, sig, k.publicKey).ok).toBe(false);
    const forged = sig.replace(/context: \S+/, "context: purser.appliance-image/v1");
    expect(verifyRescue(sums, forged, k.publicKey)).toMatchObject({ ok: false });
  });
  it("it holds no key: nothing key-like in its tree, and no step reads one from the stick", () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(H("rescue"))) for (const re of FORBIDDEN_IN_RESCUE) expect(f.replace(H("rescue"), ""), f).not.toMatch(re);
    const script = readFileSync(H("rescue/mkosi.extra/usr/bin/purser-rescue"), "utf8");
    expect(script).toMatch(/systemd-cryptenroll "\$ROOT_PART" --wipe-slot=tpm2/);
    expect(script).not.toMatch(/--unlock-key-file|key-file=\/run/);
    expect(readFileSync(H("rescue/mkosi.conf"), "utf8")).toMatch(/-\/net\/\n\s+-\/drivers\/net\//);
  });
  it("rollback marks the newest slot bad (boot counter +0) and refuses when there is nothing to fall back to", () => {
    const esp = temp(); mkdirSync(join(esp, "EFI/Linux"), { recursive: true });
    // A stand-in TPM that counts (the rollback is counted first, P07-009; test/purser-rescue-record.test.ts).
    const bin = temp(), nv = join(bin, "nv");
    for (const [name, body] of [["tpm2_nvreadpublic", `[ -f ${nv} ]`], ["tpm2_nvdefine", `echo 0 > ${nv}`], ["tpm2_nvincrement", `echo $(( $(cat ${nv}) + 1 )) > ${nv}`], ["tpm2_nvread", `printf '\\000\\000\\000\\000\\000\\000\\000\\001'`]] as const) {
      writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755);
    }
    const run = () => spawnSync("bash", [H("rescue/mkosi.extra/usr/bin/purser-rescue"), "rollback"], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_RESCUE_ESP: esp } });
    writeFileSync(join(esp, "EFI/Linux/purser-appliance_45.2.efi"), "");
    expect(run().status).toBe(1);
    writeFileSync(join(esp, "EFI/Linux/purser-appliance_45.10+2-1.efi"), "");
    const r = run();
    expect(r.status, r.stderr).toBe(0);
    expect(readdirSync(join(esp, "EFI/Linux")).sort()).toEqual(["purser-appliance_45.10+0.efi", "purser-appliance_45.2.efi"]);
    expect(readFileSync(join(esp, "purser/recovery.log"), "utf8")).toMatch(/ rescue-rollback version=rescue-\S+ count=1\n$/);
    expect(run().stderr).toMatch(/already marked bad/);
  });
});

// =====================================================================================================================
describe("12. Platform passkeys", () => {
  it("passkeyd is configured TPM-only, with user verification always (the PIN, or a finger when there is one)", () => {
    const conf = passkeydConf({ guiUid: 1001, fingerprintReader: false, fingerprintEnrolled: false });
    expect(checkPasskeydConf(conf)).toEqual([]);
    expect(conf).toMatch(/^USE_TPM_CRYPTOGRAPHY=yes$/m);
    expect(conf).not.toMatch(/NO_PASS/);
    expect(checkPasskeydConf(conf.replace("USE_TPM_CRYPTOGRAPHY=yes", "USE_TPM_CRYPTOGRAPHY=no"))).toHaveLength(1);
    expect(checkPasskeydConf(`${conf}NO_PASS=yes\n`)).toHaveLength(1);
    expect(passkeydPam({ guiUid: 1001, fingerprintReader: true, fingerprintEnrolled: true })).toMatch(/pam_fprintd\.so[\s\S]*pam_unix\.so/);
    expect(passkeydPam({ guiUid: 1001, fingerprintReader: true, fingerprintEnrolled: false })).not.toMatch(/pam_fprintd/);
    expect(() => passkeydConf({ guiUid: 0, fingerprintReader: false, fingerprintEnrolled: false })).toThrow();
    expect(isPurserOrigin("cloud.purser.example", ["purser.example"])).toBe(true);
    expect(isPurserOrigin("purser.example.evil.com", ["purser.example"])).toBe(false);
    expect(readFileSync(H("pins.env"), "utf8")).toMatch(/^PASSKEYD_COMMIT=7863591821eb5ea730fbbe3c8fabf52bd98e5127$/m);
    expect(readFileSync(H("mkosi.profiles/platform-passkeys/usr/lib/systemd/system/passkeyd.service"), "utf8")).toMatch(/ExecStartPre=\/usr\/libexec\/purser\/purser-hardening passkeyd-check[\s\S]*PrivateNetwork=yes/);
  });
});

// =====================================================================================================================
describe("13. The independent rebuild check", () => {
  const pub = ["11", "22", "33", "44", "55", "66"].map((h, i) => `${h.repeat(32)}  ${["purser-appliance_45.3.usr-x86-64.0a1b2c3d-0000-4000-8000-000000000001.raw", "purser-appliance_45.3.roothash", "purser-appliance_45.3.efi", "purser-appliance_45.3.usr-x86-64-verity-sig.0a1b.raw", "purser-appliance_45.3.image.json", "purser-appliance_45.3.raw"][i]}`).join("\n");
  it("the unsigned payload must match; signed artifacts may differ and are listed; anything else is a finding", () => {
    const same = compare(pub, pub.replace(/^33/m, "aa").replace(/^44/m, "bb").replace(/^66/m, "cc"));
    expect(same).toMatchObject({ reproduced: true, differs: [] });
    expect(same.expected_differences.sort()).toEqual(["purser-appliance_45.3.efi", "purser-appliance_45.3.raw", "purser-appliance_45.3.usr-x86-64-verity-sig.0a1b.raw"]);
    expect(compare(pub, pub.replace(/^22/m, "ff"))).toMatchObject({ reproduced: false, differs: ["purser-appliance_45.3.roothash"] });
    expect(compare(pub, pub.split("\n").filter((l) => !l.includes(".usr-x86-64.")).join("\n"))).toMatchObject({ reproduced: false });
  });
  it("no attestation is 'no'; the Updates centre names only the rebuild workflow's identity", () => {
    const trust = JSON.parse(readFileSync(A("pins/sigstore.json"), "utf8"));
    expect(rebuildStatus(null, "a".repeat(64), trust, "agamemnon-coder/x402-business-agents")).toMatchObject({ rebuilt: false });
    expect(rebuildStatus("{}", "a".repeat(64), trust, "agamemnon-coder/x402-business-agents")).toMatchObject({ rebuilt: false });
    const wf = readFileSync(join(ROOT, ".github/workflows/purser-os-rebuild.yml"), "utf8");
    expect(wf).toMatch(/workflow_dispatch/);
    expect(wf).toMatch(/permissions: \{\}/);
    expect(wf.indexOf("rebuild-check.sh")).toBeLessThan(wf.indexOf("actions/attest@"));
  });
});

// =====================================================================================================================
describe("14. The app permissions manager", () => {
  const info = "[Context]\nshared=network;ipc;\nsockets=x11;wayland;pulseaudio;\ndevices=dri;\nfilesystems=home;xdg-download:ro;!host;\n\n[Session Bus Policy]\norg.freedesktop.Notifications=talk\n";
  const base = parsePermissions(info);
  const empty = Overrides.parse({});
  it("reads what the app asks for", () => {
    expect([...base.sockets].sort()).toEqual(["pulseaudio", "wayland", "x11"]);
    expect(base.filesystems.get("home")).toBe("rw");
    expect(base.filesystems.get("xdg-download")).toBe("ro");
    expect(base.filesystems.get("host")).toBe("none");
    expect(base.talk.get("org.freedesktop.Notifications")).toBe("talk");
  });
  it("revoking is a tightening, granting a loosening; the override is Flatpak's own keyfile", () => {
    expect(permDirection(base, empty, { app: "org.example.App", kind: "sockets", name: "x11", value: false })).toBe("tighten");
    expect(permDirection(base, empty, { app: "org.example.App", kind: "devices", name: "all", value: true })).toBe("loosen");
    expect(permDirection(base, empty, { app: "org.example.App", kind: "filesystems", name: "xdg-download", value: "rw" })).toBe("loosen");
    expect(permDirection(base, empty, { app: "org.example.App", kind: "filesystems", name: "home", value: "ro" })).toBe("tighten");
    expect(permDirection(base, empty, { app: "org.example.App", kind: "talk", name: "org.freedesktop.secrets", value: "talk" })).toBe("loosen");
    const o = applyPerm(applyPerm(empty, { app: "org.example.App", kind: "sockets", name: "x11", value: false }), { app: "org.example.App", kind: "filesystems", name: "home", value: "ro" });
    expect(overrideFile(o, false)).toBe("[Context]\nshared=!network;\nsockets=!x11;\nfilesystems=home:ro;\n");
  });
  it("through settingsd: a revocation is one click, a grant needs the PIN and the key", () => {
    const m = machine({ run: (cmd) => (cmd[0] === "flatpak" ? { status: 0, stdout: info } : { status: 0, stdout: "" }) });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "apps.perm", value: { app: "org.example.App", kind: "sockets", name: "x11", value: false } })).toMatchObject({ ok: true, direction: "tighten" });
    expect(readFileSync(join(m.root, "var/lib/flatpak/overrides/org.example.App"), "utf8")).toMatch(/sockets=!x11;/);
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "apps.perm", value: { app: "org.example.App", kind: "devices", name: "all", value: true } })).toMatchObject({ ok: false, code: "pin_required" });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "apps.perm", value: { app: "org.example.App", kind: "shared", name: "network", value: true } })).toMatchObject({ ok: false, code: "bad_value" });
    expect(m.d.handle({ op: "action", action: "hardening.set", key: "apps.perm", value: { app: "org.example.App", kind: "devices", name: "all", value: true }, pin: m.PIN })).toMatchObject({ ok: true, direction: "loosen" });
  });
});

// =====================================================================================================================
describe("Panic lock (X-591-054)", () => {
  it("one call, no PIN (it only takes away): stops every agent, drops the link to N1, ends the approver's session, records it", () => {
    const m = machine();
    const r = m.d.handle({ op: "action", action: "panic.lock" });
    expect(r).toMatchObject({ ok: true, agents_stopped: true, link_dropped: true, screen_locked: true });
    expect(m.ran).toEqual(expect.arrayContaining(["systemctl stop purser-assistant@*.service", "networkctl down wg0", "loginctl terminate-user approver"]));
    // Stopping comes first: an agent never runs a step after the panic was asked.
    expect(m.ran.indexOf("systemctl stop purser-assistant@*.service")).toBeLessThan(m.ran.indexOf("loginctl terminate-user approver"));
    expect(JSON.parse(readFileSync(join(m.root, "var/lib/purser/panic/last.json"), "utf8"))).toMatchObject({ at: NOW.toISOString() });
    expect(m.logs).toEqual(expect.arrayContaining([expect.objectContaining({ event: "panic.lock" })]));
    // It takes no argument: nothing in a request can make it start, allow or bring anything up.
    expect(m.d.handle({ op: "action", action: "panic.lock", undo: true })).toMatchObject({ ok: false, code: "bad_request" });
  });

  it("says what did not stop, and still does the rest", () => {
    const m = machine({ run: (cmd) => ({ status: cmd[0] === "networkctl" ? 1 : 0, stdout: "" }) });
    expect(m.d.handle({ op: "action", action: "panic.lock" })).toMatchObject({ ok: true, agents_stopped: true, link_dropped: false, screen_locked: true });
  });

  it("travel mode (X-591-054): one click turns Lockdown on, reboots within 6 hours, pulls the panic lock; ending it needs PIN and key", () => {
    const m = machine();
    const r = m.d.handle({ op: "action", action: "travel.start" });
    expect(r).toMatchObject({ ok: true, lockdown: true, auto_reboot_hours: 6, agents_stopped: true, link_dropped: true, screen_locked: true });
    const h = JSON.parse(readFileSync(join(m.root, "etc/purser/settings/hardening.json"), "utf8"));
    expect(h).toMatchObject({ lockdown: true, auto_reboot_hours: 6 });
    expect(JSON.parse(readFileSync(join(m.root, "var/lib/purser/travel.json"), "utf8"))).toMatchObject({ since: NOW.toISOString(), before: { lockdown: false, auto_reboot_hours: 18 } });
    expect((m.d.handle({ op: "read", what: "hardening" }) as unknown as { travel: unknown }).travel).toMatchObject({ since: NOW.toISOString() });
    // Ending it is a loosening: without the operator's PIN (and key) it is refused, and travel stays on.
    expect(m.d.handle({ op: "action", action: "travel.end" })).toMatchObject({ ok: false });
    expect(JSON.parse(readFileSync(join(m.root, "var/lib/purser/travel.json"), "utf8"))).toMatchObject({ since: NOW.toISOString() });
    // A shorter reboot the operator already chose stays shorter.
    const n = machine();
    n.d.handle({ op: "action", action: "hardening.set", key: "auto_reboot_hours", value: 6 });
    expect(n.d.handle({ op: "action", action: "travel.start" })).toMatchObject({ ok: true, auto_reboot_hours: 6 });
  });

  it("the Security Center has the button, and Ctrl+Alt+Shift+L asks for it from any screen", () => {
    const ui = readFileSync(A("shell/ui/security.js"), "utf8");
    expect(ui).toContain('action: "panic.lock"');
    expect(ui).toMatch(/ctrlKey && e\.altKey && e\.shiftKey && \(e\.key === "L" \|\| e\.key === "l"\)/);
  });
});

// =====================================================================================================================
describe("The Security Center", () => {
  it("every action and read it uses is one settingsd knows, and the shell serves it under the same CSP", () => {
    const ui = readFileSync(A("shell/ui/security.js"), "utf8");
    for (const a of new Set([...ui.matchAll(/action: "([a-z_.]+)"/g)].map((m) => m[1]!))) expect(ACTIONS, a).toContain(a);
    for (const r of ["hardening", "firmware"]) expect(READS).toContain(r);
    expect(ui).not.toMatch(/innerHTML|insertAdjacentHTML|eval\(|new Function/);
    const assets = loadAssets(A("shell/ui"));
    expect(assets.get("/security.js")?.type).toMatch(/javascript/);
    expect(readFileSync(A("shell/ui/index.html"), "utf8").indexOf("/security.js")).toBeLessThan(readFileSync(A("shell/ui/index.html"), "utf8").indexOf("/app.js"));
    expect(CSP).toContain("script-src 'self'");
  });
  it("its reads answer from the device's files without root or hardware", () => {
    const m = machine({ run: (cmd) => (cmd.join(" ") === "flatpak list --app --columns=application" ? { status: 0, stdout: "org.example.App\n" } : cmd[0] === "flatpak" ? { status: 0, stdout: "[Context]\nsockets=x11;\n" } : { status: 1, stdout: "" }) });
    const r = m.d.handle({ op: "read", what: "hardening" }) as Record<string, unknown>;
    expect(r).toMatchObject({ ok: true, totp: { enrolled: false }, malloc: { hardened: false }, apps: [{ app: "org.example.App", network: false }] });
    // P05-031: no /proc/cpuinfo in the test machine, so the CPU's control-flow protection is unknown, never "protected".
    expect(r.cpu).toMatchObject({ control_flow: "unknown", vulnerable: [] });
    expect(m.d.handle({ op: "read", what: "firmware" })).toMatchObject({ ok: true, hsi: "unknown" });
  });
});

