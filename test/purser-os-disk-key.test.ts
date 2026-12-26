// P05-006: a withdrawn signed system can no longer open the disk (appliance/mkosi.extra/usr/libexec/purser/purser-disk-key).
// A release that raises the security version has a new PCR key; the disk gets a slot for it, that slot is proven, and
// only then the old one goes. Refusals first, on a disk header played by a JSON file; the power is cut after every
// write there. Then the same with systemd's own systemd-cryptenroll, libcryptsetup and a software TPM, where those are
// installed: a policy signed under the old key opens before and not after, the new one opens.
import { execFileSync, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const SCRIPT = "appliance/mkosi.extra/usr/libexec/purser/purser-disk-key";
const has = (c: string) => spawnSync("sh", ["-c", `command -v ${c}`]).status === 0;
const dirs: string[] = [];
const temp = (p: string) => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const program = (path: string, body: string) => { writeFileSync(path, `#!/bin/bash\n${body}\n`); chmodSync(path, 0o755); };
const pem = () => generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }) as string;
const [OLD, NEW, OTHER] = [pem(), pem(), pem()];

interface Token { type: string; keyslots: string[]; "tpm2-pin"?: boolean; tpm2_pubkey?: string }
const tpm = (key: string | null, slot: string, pin = true): Token => ({ type: "systemd-tpm2", keyslots: [slot], "tpm2-pin": pin, ...(key ? { tpm2_pubkey: Buffer.from(key).toString("base64") } : {}) });

/** A disk header in a JSON file. `cut`: the power goes after that many writes. `opens`: tokens whose slot opens now. */
function disk(o: { tokens?: Record<string, Token>; own?: string; next?: string | null; held?: number | null; recovery?: boolean; opens?: string[]; cut?: number; addFails?: boolean } = {}) {
  const dir = temp("disk-key-"), bin = join(dir, "bin"), header = join(dir, "header.json"), log = join(dir, "log");
  mkdirSync(bin);
  writeFileSync(header, JSON.stringify({ tokens: { 0: { type: "systemd-recovery", keyslots: ["1"] }, ...(o.tokens ?? { 1: tpm(OLD, "2") }) } }));
  writeFileSync(log, ""); writeFileSync(join(dir, "writes"), "0");
  writeFileSync(join(dir, "own.pem"), o.own ?? OLD);
  if (o.next !== null) writeFileSync(join(dir, "next.pem"), o.next ?? NEW);
  writeFileSync(join(dir, "mode"), "dedicated\n"); writeFileSync(join(dir, "os"), "SECURITY_VERSION=2\n");
  // One write to the header, whole, as LUKS2 does it; then the power may go (the script and its parent die).
  const write = `w() { jq "$@" ${header} > ${header}.n && mv ${header}.n ${header}; n=$(( $(cat ${dir}/writes) + 1 )); echo $n > ${dir}/writes; [ "$n" = "${o.cut ?? -1}" ] && kill -9 $PPID; :; }`;
  program(join(bin, "cryptsetup"), `echo "cryptsetup $*" >> ${log}\n${write}
case "$1" in luksDump) cat ${header};; open) while [ $# -gt 0 ]; do [ "$1" = --token-id ] && t=$2; shift; done; case " ${(o.opens ?? ["1", "2"]).join(" ")} " in *" $t "*) exit 0;; *) exit 1;; esac;;
token) w --arg t "$4" 'del(.tokens[$t])';; *) exit 2;; esac`);
  program(join(bin, "systemd-cryptenroll"), `echo "cryptenroll $*" >> ${log}\n${write}
key=; wipe=; for a in "$@"; do case "$a" in --tpm2-public-key=*) key=\${a#*=};; --wipe-slot=*) wipe=\${a#*=};; esac; done
if [ -n "$key" ]; then ${o.addFails ? "exit 1" : ":"}; w --arg k "$(base64 -w0 < "$key")" '.tokens["9"] = {type: "systemd-tpm2", keyslots: ["9"], "tpm2-pin": true, tpm2_pubkey: $k}'
elif [ -n "$wipe" ]; then w --arg s "$wipe" '(.tokens[] | select(.keyslots == [$s]) | .keyslots) = []'; w '.tokens |= with_entries(select(.value.keyslots != []))'
else echo "SLOT TYPE"; ${o.recovery === false ? "" : 'echo "   1 recovery"'}; fi`);
  program(join(bin, "svn"), o.held === null ? "exit 3" : `echo ${o.held ?? 2}`);
  const env = { PATH: `${bin}:${process.env.PATH!}`, PURSER_DISK: "/dev/none", PURSER_DISK_OWN_KEY: join(dir, "own.pem"), PURSER_DISK_NEXT_KEY: join(dir, "next.pem"), PURSER_INSTALL_MODE: join(dir, "mode"), PURSER_SVN: join(bin, "svn"), PURSER_OS_RELEASE: join(dir, "os") };
  return {
    run: (...a: string[]) => spawnSync("bash", [SCRIPT, ...a], { env, encoding: "utf8" }),
    keys: () => Object.values((JSON.parse(readFileSync(header, "utf8")) as { tokens: Record<string, Token> }).tokens).filter((t) => t.type === "systemd-tpm2" && t.keyslots.length).map((t) => { const k = Buffer.from(t.tpm2_pubkey ?? "", "base64").toString(); return k === OLD ? "old" : k === NEW ? "new" : "other"; }).sort(),
    log: () => readFileSync(log, "utf8"), noted: () => existsSync(join(dir, "next.pem")),
  };
}
const both = { 1: tpm(OLD, "2"), 2: tpm(NEW, "3") };

describe.skipIf(!has("jq"))("one disk key per security version: what is refused (P05-006)", () => {
  it.each<[string, Parameters<typeof disk>[0], RegExp]>([
    ["the new system's slot did not open the disk", { tokens: both, own: NEW, opens: ["1"] }, /did not open the disk; nothing was taken away/],
    ["the new version is still on trial", { tokens: both, own: NEW, held: 1 }, /not kept yet/],
    ["the TPM does not answer", { tokens: both, own: NEW, held: null }, /TPM did not answer/],
    ["no recovery key is enrolled", { tokens: both, own: NEW, recovery: false }, /no recovery key/],
    ["this system's key has no slot", { own: NEW }, /no slot with a PIN for this system's key/],
    ["this system's slot asks no PIN", { tokens: { 1: tpm(OLD, "2"), 2: tpm(NEW, "3", false) }, own: NEW }, /no slot with a PIN/],
  ])("retire takes nothing away when %s", (_, o, why) => {
    const d = disk(o), before = d.keys(), r = d.run("retire");
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(why);
    expect(d.keys()).toEqual(before);
    expect(d.log()).not.toMatch(/--wipe-slot|token remove/);
  });

  it("add: something that is no RSA public key, no new key at all, or no recovery key makes no slot, and the note stays", () => {
    for (const [o, why] of [[{ next: "not a key" }, /not an RSA public key/], [{ next: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }) as string }, /not an RSA public key/], [{ recovery: false }, /no recovery key/], [{ addFails: true }, /opens as before/]] as const) {
      const d = disk(o), r = d.run("add");
      expect(r.status).toBe(1); expect(r.stderr).toMatch(why);
      expect(d.keys()).toEqual(["old"]); expect(d.noted()).toBe(true);
    }
    expect(disk({ next: null }).run("add")).toMatchObject({ status: 1, stderr: expect.stringMatching(/no new disk key/) as string });
  });
});

describe.skipIf(!has("jq"))("one disk key per security version: the two steps", () => {
  it("add puts the new key beside the old one, with a PIN and the PCRs of this kind of install, and clears the note; again: nothing", () => {
    const d = disk();
    expect(d.run("add")).toMatchObject({ status: 0 });
    expect(d.keys()).toEqual(["new", "old"]);
    expect(d.log()).toMatch(/cryptenroll \S+ --unlock-tpm2-device=auto --tpm2-device=auto --tpm2-with-pin=yes --tpm2-public-key=\S+next\.pem --tpm2-public-key-pcrs=11 --tpm2-pcrs=7$/m);
    expect(d.log()).not.toMatch(/--wipe-slot/);
    expect(d.noted()).toBe(false);
    const again = disk({ tokens: both });
    expect(again.run("add")).toMatchObject({ status: 0, stdout: expect.stringMatching(/already/) as string });
    expect(again.keys()).toEqual(["new", "old"]); expect(again.noted()).toBe(false);
  });

  it("retire proves this system's own slot first, then takes every other key away, also a slot with no key named", () => {
    const d = disk({ tokens: { ...both, 3: tpm(OTHER, "4"), 4: tpm(null, "5") }, own: NEW }), r = d.run("retire");
    expect(r.status, r.stderr).toBe(0);
    expect(d.keys()).toEqual(["new"]);
    const l = d.log();
    expect(l).toMatch(/cryptsetup open --test-passphrase --token-only --token-id 2 /);
    expect(l.indexOf("open --test-passphrase")).toBeLessThan(l.indexOf("--wipe-slot"));
    expect(l).not.toMatch(/--wipe-slot=(1|3)\b/);
    expect(d.run("retire")).toMatchObject({ status: 0, stdout: expect.stringMatching(/nothing to take away/) as string });
  });

  it("the power cut after any write leaves a slot that opens the disk, and the next run finishes", () => {
    const added = disk({ cut: 1 });
    added.run("add");
    expect(added.keys()).toEqual(["new", "old"]); expect(added.noted()).toBe(true);
    expect(added.run("add").status).toBe(0); expect(added.noted()).toBe(false);
    let cuts = 0;
    for (let cut = 1; cut <= 5; cut++) {
      const d = disk({ tokens: { ...both, 3: tpm(OTHER, "4") }, own: NEW, cut }), r = d.run("retire");
      expect(d.keys(), `retire ${cut}`).toContain("new");
      if (r.status !== 0) { cuts++; expect(d.run("retire").status, `after ${cut}`).toBe(0); }
      expect(d.keys(), `retire ${cut}`).toEqual(["new"]);
    }
    expect(cuts).toBe(4);
  }, 60_000);

  it("purser-update leaves the note before the slot is written, and none when the key is the same or not a key", () => {
    const s = readFileSync("appliance/mkosi.extra/usr/libexec/purser/purser-update", "utf8");
    const step = /# P05-006:[\s\S]*?\n(next=[\s\S]*?\nfi\n)/.exec(s)![1]!;
    expect(s.indexOf("next-disk-key.pem")).toBeLessThan(s.indexOf("systemd-sysupdate --definitions"));
    const go = (key: string | undefined, n2 = false) => {
      const dir = temp("note-"), next = join(dir, "purser/next-disk-key.pem");
      mkdirSync(join(dir, "purser")); writeFileSync(next, OTHER); writeFileSync(join(dir, "own.pem"), OLD);
      writeFileSync(join(dir, "purser-appliance_9.image.json"), JSON.stringify({ ...(key === undefined ? {} : { pcr_public_key: key }) }));
      if (n2) writeFileSync(join(dir, "purser-notary-n2-ed25519.pem.cred"), "sealed");
      const r = spawnSync("bash", ["-euo", "pipefail", "-c", `die() { echo "$*" >&2; exit 1; }; stage=${dir}; new=9\n${step.replace("/var/lib/purser", join(dir, "purser")).replace("/usr/lib/purser/tpm2-pcr-public-key.pem", join(dir, "own.pem"))}`], { encoding: "utf8", env: { PATH: process.env.PATH!, PURSER_CREDSTORE: dir } });
      return { ...(n2 ? { why: r.stderr } : {}), status: r.status, note: existsSync(next) ? readFileSync(next, "utf8").trim() : null };
    };
    expect(go(NEW)).toEqual({ status: 0, note: NEW.trim() });
    expect(go(OLD)).toEqual({ status: 0, note: null });
    expect(go(undefined)).toEqual({ status: 0, note: null });
    expect(go("rubbish").status).toBe(1);
    // N2's key and the approver's passkey are sealed to the old key and do not move with the disk: refused before anything
    // is written, or the new version would fail its health check three times and go back.
    expect(go(NEW, true)).toMatchObject({ status: 1, note: OTHER.trim(), why: expect.stringMatching(/notary N2's key and the approver's passkey/) as string });
    expect(go(OLD, true)).toMatchObject({ status: 0, note: null });
    expect(readFileSync("appliance/scripts/build.sh", "utf8")).toMatch(/pcr_public_key: \$pcr_key/);
  });
});

const REAL = ["swtpm", "systemd-cryptenroll", "tpm2_pcrextend", "python3", "jq"].every(has) && existsSync("/usr/lib/systemd/systemd-measure") && spawnSync("python3", ["-I", "-c", "import ctypes; ctypes.CDLL('libcryptsetup.so.12')"]).status === 0;
describe.skipIf(!REAL)("one disk key per security version, with systemd's own tools on a software TPM", () => {
  it("a policy signed under the old key opens the disk before the change and not after it; the new one does, and a wrong PIN never", () => {
    const dir = temp("disk-key-swtpm-"), tcti = `swtpm:path=${dir}/s`, img = join(dir, "disk.img"), bin = join(dir, "bin");
    mkdirSync(bin);
    execFileSync("swtpm", ["socket", "--tpm2", "--tpmstate", `dir=${dir}`, "--server", `type=unixio,path=${dir}/s`, "--ctrl", `type=unixio,path=${dir}/s.ctrl`, "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${dir}/pid`]);
    try {
      program(join(bin, "cryptsetup"), `exec python3 -I ${process.cwd()}/test/support/luks-file.py "$@"`);
      program(join(bin, "svn"), "echo 2");
      writeFileSync(join(dir, "os"), "SECURITY_VERSION=2\n"); writeFileSync(join(dir, "mode"), "dual-boot\n"); writeFileSync(join(dir, "linux"), "a kernel\n");
      const base = { PATH: `${bin}:${process.env.PATH!}`, TPM2TOOLS_TCTI: tcti, PURSER_TPM2_DEVICE: tcti, PURSER_DISK: img, PURSER_DISK_UNLOCK: "", PURSER_DISK_NEXT_KEY: join(dir, "new.pem"), PURSER_INSTALL_MODE: join(dir, "mode"), PURSER_SVN: join(bin, "svn"), PURSER_OS_RELEASE: join(dir, "os"), PASSWORD: "the first passphrase", NEWPIN: "314159", PIN: "314159" };
      const sh = (cmd: string, args: string[], env: Record<string, string> = {}) => spawnSync(cmd, args, { env: { ...base, ...env }, encoding: "utf8" });
      const ok = (cmd: string, args: string[], env: Record<string, string> = {}) => { const r = sh(cmd, args, env); expect(r.status, `${cmd} ${args.join(" ")}: ${r.stderr}`).toBe(0); return r.stdout; };
      // Two systems with the same measurements, each signed under its own key; the TPM's PCR 11 is what a boot measures.
      for (const k of ["old", "new"]) {
        const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
        writeFileSync(join(dir, `${k}.key`), pair.privateKey.export({ type: "pkcs8", format: "pem" })); writeFileSync(join(dir, `${k}.pem`), pair.publicKey.export({ type: "spki", format: "pem" }));
        writeFileSync(join(dir, `${k}.sig`), ok("/usr/lib/systemd/systemd-measure", ["sign", "--bank=sha256", `--linux=${dir}/linux`, "--phase=enter-initrd", `--private-key=${dir}/${k}.key`, `--public-key=${dir}/${k}.pem`, `--tpm2-device=${tcti}`]));
      }
      const sha = (s: string) => execFileSync("sha256sum", { input: s, encoding: "utf8" }).slice(0, 64);
      for (const m of [".linux\0", "a kernel\n", "enter-initrd"]) ok("tpm2_pcrextend", [`11:sha256=${sha(m)}`]);
      ok("truncate", ["-s", "20M", img]); ok("cryptsetup", ["format", img]); ok("systemd-cryptenroll", [img, "--recovery-key"]);
      ok("systemd-cryptenroll", [img, `--tpm2-device=${tcti}`, "--tpm2-with-pin=yes", "--tpm2-pcrs=", `--tpm2-public-key=${dir}/old.pem`, "--tpm2-public-key-pcrs=11"]);
      const opens = (sig: string, pin = "314159") => ["0", "1", "2", "3"].filter((t) => sh("cryptsetup", ["open", "--test-passphrase", "--token-only", "--token-id", t, img], { PCR_SIGNATURE: join(dir, `${sig}.sig`), PIN: pin }).status === 0).length > 0;
      expect([opens("old"), opens("new"), opens("old", "000000")]).toEqual([true, false, false]);
      const oldSystem = { PURSER_DISK_OWN_KEY: join(dir, "old.pem"), PCR_SIGNATURE: join(dir, "old.sig") }, newSystem = { PURSER_DISK_OWN_KEY: join(dir, "new.pem"), PCR_SIGNATURE: join(dir, "new.sig") };
      writeFileSync(join(dir, "note.pem"), readFileSync(join(dir, "new.pem")));
      ok("bash", [SCRIPT, "add"], { ...oldSystem, PURSER_DISK_NEXT_KEY: join(dir, "note.pem") });
      // Between the two steps both open: a power cut here loses nothing.
      expect([opens("old"), opens("new")]).toEqual([true, true]);
      // The proof is real: with a signature that is not the new system's, nothing goes.
      expect(sh("bash", [SCRIPT, "retire"], { ...newSystem, PCR_SIGNATURE: join(dir, "old.sig") }).status).toBe(1);
      expect(opens("old")).toBe(true);
      ok("bash", [SCRIPT, "retire"], newSystem);
      expect([opens("old"), opens("new"), opens("new", "000000")]).toEqual([false, true, false]);
      expect(ok("systemd-cryptenroll", [img])).toMatch(/recovery/);
    } finally { spawnSync("kill", [readFileSync(join(dir, "pid"), "utf8").trim()]); }
  }, 60_000);
});
