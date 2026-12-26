// Purser OS (appliance/), what can be checked without the ThinkPad: no root-only step, no loop device, no TPM, no
// network. The pieces that made the release image unbuildable (node-linux/install.sh, notary N2's program and units,
// the extension's pack script) and the OS around them:
//   - N2's unit: its own user, the sandbox, its keys only as encrypted credentials, no listening (SocketBindDeny=any);
//   - check-components.sh on the real tree and on a real-shaped stand-in, and what it says when a piece is missing;
//   - node-linux/install.sh into a stand-in image root (cargo faked, the bundles real), and its refusals;
//   - notary-n2's sealing (systemd-creds faked): the PCR binding per install mode, plaintext only on a tmpfs, public
//     keys printed, the link configuration and the firewall set, and their refusals;
//   - the CRX3 pack, checked by parsing it back and verifying its signature;
//   - purser-update-verify's refusals: a bad signature, another key, an older or equal version, below the floor, DEV;
//   - purser-health-check (blessing gate) and purser-status (read-only), with stub commands;
//   - "Purser OS" in os-release; the firewall: nothing comes in for N2, only N2's user goes out to its hub.
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, verify } from "node:crypto";
import { chmodSync, copyFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { certDer, ephemeralCert } from "../notary/src/selfCert.js";

const ROOT = process.cwd();
const made: string[] = [];
const temp = (p = "purser-os-", base = tmpdir()) => { const d = mkdtempSync(join(base, p)); made.push(d); return d; };
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
// Whether a tool is on PATH, looked up without a shell.
const has = (cmd: string) => (process.env.PATH ?? "").split(":").some((dir) => dir && existsSync(join(dir, cmd)));
const run = (cmd: string, args: string[], env: Record<string, string> = {}, cwd = ROOT) => spawnSync(cmd, args, { cwd, encoding: "utf8", env: { ...process.env, ...env } });
const exe = (path: string, text: string) => { writeFileSync(path, text); chmodSync(path, 0o755); };
const directives = (text: string) => text.split("\n").filter((l) => /^[A-Z]\w+=/.test(l));
const SHM = existsSync("/dev/shm") && spawnSync("stat", ["-f", "-c", "%T", "/dev/shm"], { encoding: "utf8" }).stdout.trim() === "tmpfs";

/** The three bundles prepare-artifacts.sh makes, made here with the same esbuild. */
const BUNDLES = join(tmpdir(), `purser-os-bundles-${process.pid}`);
beforeAll(async () => {
  const common = { bundle: true, platform: "node" as const, target: "node22", format: "esm" as const, logLevel: "silent" as const };
  await build({ ...common, entryPoints: [join(ROOT, "notary/src/n2.ts")], outfile: join(BUNDLES, "notary-n2/notary-n2.mjs") });
  await build({ ...common, entryPoints: [join(ROOT, "notary/src/cli.ts")], outfile: join(BUNDLES, "notary-n2/notary-console.mjs") });
  await build({ ...common, entryPoints: [join(ROOT, "witness-server/server.mjs")], outfile: join(BUNDLES, "witness/server.mjs") });
  return () => rmSync(BUNDLES, { recursive: true, force: true });
}, 60_000);

describe("notary N2's systemd unit", () => {
  const text = readFileSync(join(ROOT, "node-linux/systemd/purser-notary-n2.service"), "utf8");
  const d = directives(text);

  it("runs as its own user, sandboxed, and can bind no socket", () => {
    for (const want of ["User=purser-notary", "Group=purser-notary", "NoNewPrivileges=yes", "CapabilityBoundingSet=", "AmbientCapabilities=", "ProtectSystem=strict", "ProtectHome=yes", "PrivateTmp=yes", "PrivateDevices=yes",
      "RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX", "SystemCallFilter=@system-service", "SystemCallFilter=~@privileged @resources", "SystemCallArchitectures=native", "RestrictNamespaces=yes",
      "MemoryDenyWriteExecute=yes", "IPAddressDeny=any", "SocketBindDeny=any", "ExecStart=/usr/libexec/purser/notary-n2 --run"]) {
      expect(d, want).toContain(want);
    }
    expect(d.filter((l) => l.startsWith("IPAddressAllow="))).toEqual([]); // only the hub, from notary-n2 --configure-link's drop-in
    expect(text).not.toMatch(/^(ListenStream|ListenDatagram|SocketBindAllow)=/m);
  });

  it("takes its keys only as TPM-encrypted credentials, never in the unit or the environment", () => {
    expect(d).toContain("LoadCredentialEncrypted=notary-ed25519.pem:/etc/credstore.encrypted/purser-notary-n2-ed25519.pem.cred");
    expect(d).toContain("LoadCredentialEncrypted=notary-ml-dsa-65.seed:/etc/credstore.encrypted/purser-notary-n2-ml-dsa-65.seed.cred");
    expect(text).not.toMatch(/^(SetCredential|LoadCredential)=/m);
    expect(d.filter((l) => l.startsWith("Environment=")).join("\n")).not.toMatch(/BEGIN|PRIVATE|SECRET|TOKEN|PASSWORD|[0-9a-f]{64}/i);
    expect(readFileSync(join(ROOT, "node-linux/n2/notary-n2"), "utf8")).toMatch(/exec "\$NODE" --jitless "\$LIB\/notary-n2\.mjs" run/);
  });

  it.skipIf(spawnSync("systemd-analyze", ["security", "--help"], { encoding: "utf8" }).stdout.indexOf("--offline") < 0)("scores 2.0 or less in systemd-analyze security (the bar check.sh holds every Purser unit to)", () => {
    const r = run("systemd-analyze", ["security", "--offline=true", join(ROOT, "node-linux/systemd/purser-notary-n2.service")]);
    const score = Number(/Overall exposure level for .*: ([0-9.]+)/.exec(r.stdout)?.[1]);
    expect(score).toBeLessThanOrEqual(2.0);
  });

  it("the key and firewall helpers are one-shot units with only what they need", () => {
    const keys = readFileSync(join(ROOT, "node-linux/appliance/purser-notary-n2-keys.service"), "utf8");
    expect(keys).toMatch(/^ConditionPathExists=!\/etc\/credstore\.encrypted\/purser-notary-n2-ed25519\.pem\.cred$/m);
    expect(keys).toMatch(/^PrivateNetwork=yes$/m);
    expect(keys).toMatch(/^DeviceAllow=\/dev\/tpmrm0 rw$/m);
    expect(keys).toMatch(/^Environment=PURSER_TMPFS=%t\/purser-notary-n2-keys$/m);
    const fw = readFileSync(join(ROOT, "node-linux/appliance/purser-notary-link-firewall.service"), "utf8");
    expect(fw).toMatch(/^CapabilityBoundingSet=CAP_NET_ADMIN$/m);
    const witness = readFileSync(join(ROOT, "node-linux/appliance/purser-witness.service"), "utf8");
    expect(witness).toMatch(/^SocketBindAllow=tcp:8441$/m);
    expect(witness).toMatch(/^SocketBindDeny=any$/m);
    expect(witness).toMatch(/^Environment=WITNESS_HOST=127\.0\.0\.1$/m);
  });
});

describe("check-components.sh", () => {
  it("passes on this tree: every component of CONTRACT.md is present", () => {
    const r = run(join(ROOT, "appliance/scripts/check-components.sh"), []);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stderr).toMatch(/all components present/);
  });

  /** A real-shaped stand-in: the files the check looks at, copied from this tree. */
  function standIn(): string {
    const repo = temp("purser-os-repo-");
    // The appliance itself (its own §9 pieces: the shell, the splash, the defences), then the other work streams' files.
    cpSync(join(ROOT, "appliance"), join(repo, "appliance"), { recursive: true, filter: (src) => !/appliance\/(\.inputs|mkosi\.output|branding\/screens)/.test(src) });
    for (const f of ["node-linux/install.sh", "node-linux/check.sh", "node-linux/pq-key-host/Cargo.toml", "node-linux/pq-key-host/Cargo.lock", "node-linux/systemd/purser-notary-n2.service", "node-linux/systemd/purser-witness.service", "pq-authenticator/package.json", "appliance/research-sandbox/host/proxy.ts"]) {
      mkdirSync(join(repo, f, ".."), { recursive: true });
      copyFileSync(join(ROOT, f), join(repo, f));
    }
    mkdirSync(join(repo, "node-linux/ai-reader"));
    return repo;
  }

  it("passes on a real-shaped checkout with every profile, and names the contract section of each missing piece", () => {
    const repo = standIn();
    const check = (...p: string[]) => run(join(repo, "appliance/scripts/check-components.sh"), [...p]);
    expect(check("research-sandbox", "ai-reader", "remote-admin").status).toBe(0);
    rmSync(join(repo, "node-linux/install.sh"));
    rmSync(join(repo, "node-linux/systemd/purser-notary-n2.service"));
    const pkg = JSON.parse(readFileSync(join(repo, "pq-authenticator/package.json"), "utf8")) as { scripts: Record<string, string> };
    delete pkg.scripts.pack;
    writeFileSync(join(repo, "pq-authenticator/package.json"), JSON.stringify(pkg));
    const r = check();
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/MISSING node-linux\/install\.sh .*§1/);
    expect(r.stderr).toMatch(/MISSING node-linux\/systemd\/purser-notary-n2\.service .*§3/);
    expect(r.stderr).toMatch(/npm script "pack" .*§4/);
  });
});

/** Fake commands on PATH: cargo writes a stand-in binary where cargo build would. */
function fakeBin(): string {
  const bin = temp("purser-os-bin-");
  exe(join(bin, "cargo"), `#!/bin/bash
echo "cargo $*" >> "$FAKE_LOG"
td=""; prev=""; for a in "$@"; do [ "$prev" = --target-dir ] && td="$a"; prev="$a"; done
for want in --release --locked --offline --config; do printf '%s\\n' "$@" | grep -qx -- "$want" || { echo "cargo: missing $want" >&2; exit 1; }; done
mkdir -p "$td/release"; printf '#!/bin/sh\\necho purser-pq-key-host 0.1.0\\n' > "$td/release/purser-pq-key-host"; chmod 755 "$td/release/purser-pq-key-host"
`);
  return bin;
}

describe("node-linux/install.sh", () => {
  function image(): string {
    const dest = temp("purser-os-dest-");
    mkdirSync(join(dest, "usr/bin"), { recursive: true });
    symlinkSync(process.execPath, join(dest, "usr/bin/node-24"));
    return dest;
  }
  const install = (dest: string, extra: string[] = [], inputs = BUNDLES) => {
    const bin = fakeBin(), build = temp("purser-os-build-"), cfg = join(build, "cargo-vendor.toml");
    writeFileSync(cfg, "[source.crates-io]\nreplace-with = \"vendored-sources\"\n");
    return run(join(ROOT, "node-linux/install.sh"), ["--destdir", dest, "--builddir", join(build, "b"), "--cargo-config", cfg, "--inputs", inputs, "--profiles", "", ...extra], { PATH: `${bin}:${process.env.PATH}`, FAKE_LOG: join(build, "log") });
  };

  it("installs the contract's files into the image root, and the bundled N2 runs", () => {
    const dest = image();
    const r = install(dest);
    expect(r.status, r.stderr).toBe(0);
    for (const [f, mode] of [["usr/libexec/purser/pq-key-host", 0o755], ["usr/libexec/purser/notary-n2", 0o755], ["usr/libexec/purser/check.sh", 0o755], ["usr/lib/purser/notary-n2/notary-n2.mjs", 0o644], ["usr/lib/purser/notary-n2/notary-console.mjs", 0o644], ["usr/lib/purser/witness/server.mjs", 0o644],
      ["usr/lib/systemd/system/purser-notary-n2.service", 0o644], ["usr/lib/systemd/system/purser-notary-n2-keys.service", 0o644], ["usr/lib/systemd/system/purser-notary-link-firewall.service", 0o644], ["usr/lib/systemd/system/purser-witness.service", 0o644], ["usr/lib/systemd/system/purser-security-checks.service", 0o644], ["usr/lib/systemd/system/purser-security-checks.timer", 0o644]] as const) {
      expect(statSync(join(dest, f)).mode & 0o777, f).toBe(mode);
    }
    expect(existsSync(join(dest, "etc"))).toBe(false); // nothing under /etc
    expect(readFileSync(join(dest, "usr/lib/systemd/system/purser-notary-n2.service"), "utf8")).toBe(readFileSync(join(ROOT, "node-linux/systemd/purser-notary-n2.service"), "utf8"));
    // /usr/libexec/purser/node points at the image's own Node (Fedora's nodejs24 names it node-24).
    const k = temp("purser-os-keys-");
    expect(readlinkSync(join(dest, "usr/libexec/purser/node"))).toBe("/usr/bin/node-24"); // a path inside the image
    const made2 = run(process.execPath, [join(dest, "usr/lib/purser/notary-n2/notary-n2.mjs"), "keys", join(k, "pair")]);
    expect(made2.status, made2.stderr).toBe(0);
    expect(JSON.parse(made2.stdout)).toMatchObject({ scheme: "ed25519+ml-dsa-65" });
  }, 60_000);

  it("refuses without the bundles, an unknown or unbuilt profile, an image without Node, and --destdir /", () => {
    expect(install(image(), [], temp()).stderr).toMatch(/notary-n2\.mjs is missing: .*prepare-artifacts/);
    expect(install(image(), ["--profiles", "ai-reader"]).stderr).toMatch(/ai-reader profile .* not built/);
    expect(install(image(), ["--profiles", "bitcoin-miner"]).stderr).toMatch(/unknown profile/);
    const empty = temp("purser-os-dest-");
    expect(install(empty).stderr).toMatch(/no Node\.js in the image/);
    expect(install("/").stderr).toMatch(/would install into this machine/);
  }, 60_000);
});

describe.skipIf(!SHM)("notary-n2: N2's key pair sealed, its link configured", () => {
  /** A stand-in machine: a fake systemd-creds that records how it was called and "encrypts" reversibly, fake nft. */
  function machine(mode: string | null) {
    const root = temp("purser-os-n2-");
    const bin = join(root, "bin");
    mkdirSync(bin);
    const log = join(root, "calls.log");
    exe(join(bin, "systemd-creds"), `#!/bin/bash
echo "systemd-creds $*" >> "${log}"
cmd="$1"; shift; pos=(); for a in "$@"; do case "$a" in --*) ;; *) pos+=("$a") ;; esac; done
case "$cmd" in
  encrypt) { echo FAKE-SEALED; base64 -w0 "\${pos[0]}"; echo; } > "\${pos[1]}" ;;
  decrypt) if [ "\${pos[1]:--}" = - ]; then tail -1 "\${pos[0]}" | base64 -d; else tail -1 "\${pos[0]}" | base64 -d > "\${pos[1]}"; fi ;;
esac
`);
    exe(join(bin, "nft"), `#!/bin/bash\necho "nft $*" >> "${log}"\n`);
    exe(join(bin, "systemctl"), `#!/bin/bash\necho "systemctl $*" >> "${log}"\n`);
    for (const d of ["etc", "credstore", "state", "dropin"]) mkdirSync(join(root, d));
    if (mode) writeFileSync(join(root, "etc/install-mode"), `${mode}\n`);
    const pcr = join(root, "tpm2-pcr-public-key.pem");
    writeFileSync(pcr, generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }));
    const shm = temp("purser-os-shm-", "/dev/shm");
    const env = {
      PATH: `${bin}:${process.env.PATH}`, PURSER_N2_LIB: join(BUNDLES, "notary-n2"), PURSER_NODE: process.execPath, PURSER_CREDSTORE: join(root, "credstore"),
      PURSER_ETC: join(root, "etc"), PURSER_N2_DROPIN_DIR: join(root, "dropin"), PURSER_PCR_PUBLIC_KEY: pcr, PURSER_N2_STATE: join(root, "state"),
      PURSER_N2_SEALED: join(root, "sealed.json"), PURSER_TMPFS: shm,
    };
    const n2 = (...args: string[]) => run(join(ROOT, "node-linux/n2/notary-n2"), [...args], env);
    return { root, log, env, n2, shm };
  }

  it("dedicated mode: sealed to TPM2 + host key, the signed PCR 11 policy and PCR 7; plaintext only on the tmpfs, then gone", () => {
    const m = machine("dedicated");
    const r = m.n2("--init");
    expect(r.status, r.stderr).toBe(0);
    const pub = JSON.parse(r.stdout) as { key_id: string; ed25519: string };
    expect(/^key_sha256 ([0-9a-f]{64})/m.exec(r.stderr)?.[1]?.slice(0, 16)).toBe(pub.key_id);
    const calls = readFileSync(m.log, "utf8").split("\n").filter((l) => l.includes(" encrypt "));
    expect(calls).toHaveLength(2);
    for (const c of calls) {
      expect(c).toContain("--with-key=host+tpm2");
      expect(c).toContain(`--tpm2-public-key=${m.env.PURSER_PCR_PUBLIC_KEY}`);
      expect(c).toContain("--tpm2-public-key-pcrs=11");
      expect(c).toContain("--tpm2-pcrs=7");
      expect(c).toContain(m.shm); // the plaintext it sealed was on the tmpfs
    }
    expect(readdirSync(m.shm)).toEqual([]); // and is gone
    expect(readdirSync(join(m.root, "credstore")).sort()).toEqual(["purser-notary-n2-ed25519.pem.cred", "purser-notary-n2-ml-dsa-65.seed.cred"]);
    // The private halves were never printed.
    const seed = Buffer.from(readFileSync(join(m.root, "credstore/purser-notary-n2-ml-dsa-65.seed.cred"), "utf8").trim().split("\n")[1]!, "base64").toString().trim();
    expect(seed).toMatch(/^[0-9a-f]{64}$/);
    expect(r.stdout + r.stderr).not.toContain(seed);
    expect(JSON.parse(readFileSync(join(m.root, "sealed.json"), "utf8"))).toMatchObject({ with_key: "host+tpm2", key_id: pub.key_id, binding: expect.stringMatching(/PCR 11 .*PCR 7/) });
    // A second --init makes nothing new: it prints the same public keys, unsealed for a moment.
    const again = m.n2("--init");
    expect(again.status, again.stderr).toBe(0);
    expect((JSON.parse(again.stdout) as { key_id: string }).key_id).toBe(pub.key_id);
    expect(readFileSync(m.log, "utf8").split("\n").filter((l) => l.includes(" encrypt "))).toHaveLength(2);
    expect(readdirSync(m.shm)).toEqual([]);
  }, 60_000);

  it("dual-boot mode: no PCR 7 (Windows Update changes it); no install mode, half a pair, or a disk work folder: refused", () => {
    const m = machine("dual-boot");
    expect(m.n2("--init").status).toBe(0);
    for (const c of readFileSync(m.log, "utf8").split("\n").filter((l) => l.includes(" encrypt "))) expect(c).not.toContain("--tpm2-pcrs=7");

    expect(machine(null).n2("--init").stderr).toMatch(/install-mode .* run purser-firstboot first/);
    rmSync(join(m.root, "credstore/purser-notary-n2-ml-dsa-65.seed.cred"));
    expect(m.n2("--init").stderr).toMatch(/only one of N2's two sealed key files/);

    const onDisk = machine("dedicated");
    const r = run(join(ROOT, "node-linux/n2/notary-n2"), ["--init"], { ...onDisk.env, PURSER_TMPFS: temp("purser-os-disk-", ROOT) });
    if (spawnSync("stat", ["-f", "-c", "%T", ROOT], { encoding: "utf8" }).stdout.trim() !== "tmpfs") {
      expect(r.status).toBe(1);
      expect(r.stderr).toMatch(/not a tmpfs/);
    }
  }, 60_000);

  it("--configure-link writes the hub, its key and the unit's one allowed address; --firewall fills N2's set; bad values refused", () => {
    const m = machine("dedicated");
    const key = "ab".repeat(32);
    const cert = certDer(ephemeralCert().cert).toString("base64"); // the hub's TLS certificate, pinned (since 4 Dec)
    expect(m.n2("--configure-link", "203.0.113.10", "7443", key, cert).status).toBe(0);
    expect(readFileSync(join(m.root, "etc/notary-link.conf"), "utf8")).toContain(`HUB_ADDRESS=203.0.113.10\nHUB_PORT=7443\nHUB_KEY_SHA256=${key}\nHUB_CERT=${cert}\n`);
    expect(readFileSync(join(m.root, "dropin/50-link.conf"), "utf8")).toMatch(/^\[Service\]\nIPAddressAllow=203\.0\.113\.10$/m);
    expect(m.n2("--firewall").status).toBe(0);
    expect(readFileSync(m.log, "utf8")).toContain("nft add element inet purser notary_link { 203.0.113.10 . 7443 }");
    expect(m.n2("--configure-link", "2001:db8::7", "7443", key, cert).status).toBe(0);
    m.n2("--firewall");
    expect(readFileSync(m.log, "utf8")).toContain("nft add element inet purser notary_link6 { 2001:db8::7 . 7443 }");
    for (const bad of [["notary1.example", "7443", key, cert], ["203.0.113.10", "70000", key, cert], ["203.0.113.10", "7443", key.slice(2), cert], ["203.0.113.10; rm -rf /", "7443", key, cert],
      ["203.0.113.10", "7443", key], ["203.0.113.10", "7443", key, "not;a$(cert)"], ["203.0.113.10", "7443", key, cert.slice(0, 40)]]) {
      expect(m.n2("--configure-link", ...bad).status, bad.join(" ")).toBe(1);
    }
    writeFileSync(join(m.root, "etc/notary-link.conf"), "HUB_ADDRESS=$(reboot)\nHUB_PORT=7443\n");
    expect(m.n2("--firewall").stderr).toMatch(/HUB_ADDRESS .* malformed/);
  }, 60_000);
});

describe("the extension's pack script (CRX3)", () => {
  it("writes a CRX3 whose signature verifies with its own key and whose id is derived from that key", async () => {
    const dist = temp("purser-os-dist-");
    writeFileSync(join(dist, "manifest.json"), JSON.stringify({ manifest_version: 3, name: "t", version: "0.1.0" }));
    writeFileSync(join(dist, "background.js"), "console.log(1)\n");
    writeFileSync(join(dist, "BUILD.json"), JSON.stringify({ mode: "release" })); // pack.mjs packs a release build only
    const key = join(temp(), "crx.pem");
    writeFileSync(key, generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    const out = temp();
    const r = run(process.execPath, [join(ROOT, "pq-authenticator/pack.mjs"), "--key", key, "--out", out, "--dist", dist]);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout + r.stderr).not.toContain("PRIVATE KEY");
    const crx = readFileSync(join(out, "purser-pq-authenticator.crx"));
    expect(crx.subarray(0, 4).toString()).toBe("Cr24");
    expect(crx.readUInt32LE(4)).toBe(3);
    const headerLen = crx.readUInt32LE(8);
    const header = crx.subarray(12, 12 + headerLen);
    const zip = crx.subarray(12 + headerLen);
    // Minimal protobuf read: field 2 (key proof) { 1: public key, 2: signature }, field 10000: signed header data.
    const fields = (b: Buffer) => {
      const out: [number, Buffer][] = [];
      let i = 0;
      const varint = () => { let n = 0, s = 1; for (;;) { const c = b[i++]!; n += (c & 0x7f) * s; s *= 128; if (c < 0x80) return n; } };
      while (i < b.length) { const tag = varint(); const len = varint(); out.push([Math.floor(tag / 8), b.subarray(i, i + len)]); i += len; }
      return out;
    };
    const top = fields(header);
    const proof = fields(top.find(([n]) => n === 2)![1]);
    const spki = proof.find(([n]) => n === 1)![1], sig = proof.find(([n]) => n === 2)![1];
    const shd = top.find(([n]) => n === 10000)![1];
    const len = Buffer.alloc(4); len.writeUInt32LE(shd.length);
    const pub = createPublicKey({ key: spki, format: "der", type: "spki" });
    expect(verify("sha256", Buffer.concat([Buffer.from("CRX3 SignedData\x00", "binary"), len, shd, zip]), pub, sig)).toBe(true);
    const crxId = fields(shd).find(([n]) => n === 1)![1];
    expect(crxId).toEqual(createHash("sha256").update(spki).digest().subarray(0, 16));
    const id = readFileSync(join(out, "extension-id.txt"), "utf8").trim();
    expect(id).toMatch(/^[a-p]{32}$/);
    expect(id).toBe([...crxId.toString("hex")].map((c) => String.fromCharCode(97 + parseInt(c, 16))).join(""));
    expect(zip.subarray(0, 4).readUInt32LE(0)).toBe(0x04034b50);
    expect(zip.includes(Buffer.from("manifest.json"))).toBe(true);
    // The same input and key give the same file.
    const out2 = temp();
    run(process.execPath, [join(ROOT, "pq-authenticator/pack.mjs"), "--key", key, "--out", out2, "--dist", dist]);
    expect(readFileSync(join(out2, "purser-pq-authenticator.crx")).equals(crx)).toBe(true);
  });
});

/** OpenSSL 3.5's SLH-DSA, for a machine whose openssl is older: the same calls, verified with @noble/post-quantum. */
function opensslShim(): string {
  const bin = temp("purser-os-openssl-");
  writeFileSync(join(bin, "shim.mjs"), `
import { readFileSync } from "node:fs";
import { slh_dsa_sha2_192s as slh } from ${JSON.stringify(join(ROOT, "node_modules/@noble/post-quantum/slh-dsa.js"))};
const a = process.argv.slice(2), opt = (n) => a[a.indexOf(n) + 1];
const der = (f) => Buffer.from(readFileSync(f, "utf8").replace(/-----[^-]+-----/g, "").replace(/\\s+/g, ""), "base64");
if (a[0] === "pkey") { process.stdout.write(der(opt("-in"))); process.exit(0); }
if (a[0] === "pkeyutl" && a.includes("-verify")) {
  const pub = der(opt("-inkey")).subarray(-48);
  const ctx = opt("-pkeyopt").replace(/^context-string:/, "");
  process.exit(slh.verify(readFileSync(opt("-sigfile")), readFileSync(opt("-in")), pub, { context: new TextEncoder().encode(ctx) }) ? 0 : 1);
}
process.exit(2);
`);
  exe(join(bin, "openssl"), `#!/bin/bash\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(join(bin, "shim.mjs"))} "$@"\n`);
  return bin;
}

describe("purser-update-verify: the release signature and no rollback", () => {
  const VERIFY = join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-update-verify");
  const sign = (args: string[]) => { const r = run(process.execPath, [join(ROOT, "scripts/appliance-pq-sign.ts"), ...args]); expect(r.status, r.stderr).toBe(0); return r.stdout; };

  function keys(dir: string) {
    sign(["keygen", "--out", join(dir, "release.secret"), "--pub", join(dir, "release.pub")]);
    writeFileSync(join(dir, "release.pem"), sign(["spki", "--key", join(dir, "release.pub")]));
    return { secret: join(dir, "release.secret"), pub: join(dir, "release.pub"), pem: join(dir, "release.pem") };
  }
  function release(k: { secret: string; pub: string }, version: string, o: { commit?: string; channel?: string } = {}) {
    const dir = temp("purser-os-rel-");
    writeFileSync(join(dir, `purser-appliance_${version}.image.json`), JSON.stringify({ schema: "purser.appliance-image/v1", version, ...(o.channel ? { channel: o.channel } : {}), source_commit: o.commit ?? "0123456789abcdef0123456789abcdef01234567", placeholders: false }));
    writeFileSync(join(dir, `purser-appliance_${version}.efi`), "uki stand-in\n");
    // SHA256SUMS as sha256sum writes it ("<hex>  <name>", names in order), from the files themselves: no shell.
    const sums = readdirSync(dir).filter((f) => f.startsWith("purser-appliance_")).sort().map((f) => `${createHash("sha256").update(readFileSync(join(dir, f))).digest("hex")}  ${f}\n`).join("");
    writeFileSync(join(dir, "SHA256SUMS"), sums);
    writeFileSync(join(dir, "SHA256SUMS.slh-dsa.sig"), sign(["sign", join(dir, "SHA256SUMS"), "--expect-key", k.pub, "--secret-key-file", k.secret]));
    return dir;
  }
  function device(running: string, floor?: string) {
    const d = temp("purser-os-dev-");
    writeFileSync(join(d, "os-release"), `NAME="Purser OS"\nIMAGE_VERSION=${running}\n`);
    if (floor) writeFileSync(join(d, "floor"), `${floor}\n`);
    return d;
  }
  const verifyOn = (dev: string, key: string, stage: string, ...extra: string[]) =>
    run(VERIFY, [...(extra.length ? extra : [stage])], { PATH: `${opensslShim()}:${process.env.PATH}`, PURSER_RELEASE_KEY: key, PURSER_OS_RELEASE: join(dev, "os-release"), PURSER_VERSION_FLOOR: join(dev, "floor"), PURSER_UPDATE_CONF: join(dev, "update.conf") });

  it("accepts a newer release signed with the image's key, and prints its version", () => {
    const k = keys(temp());
    const r = verifyOn(device("2026.12.04.1"), k.pem, release(k, "2026.12.18.1"));
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("2026.12.18.1");
  }, 60_000);

  it("refuses a bad signature, another key's signature, a changed file, and a DEV build", () => {
    const k = keys(temp()), other = keys(temp());
    const dev = device("2026.12.04.1");
    const bad = release(k, "2026.12.18.1");
    const sigText = readFileSync(join(bad, "SHA256SUMS.slh-dsa.sig"), "utf8");
    const b64 = /^signature: (.+)$/m.exec(sigText)![1]!;
    const flipped = Buffer.from(b64, "base64"); flipped[100] = flipped[100]! ^ 1;
    writeFileSync(join(bad, "SHA256SUMS.slh-dsa.sig"), sigText.replace(b64, flipped.toString("base64")));
    expect(verifyOn(dev, k.pem, bad).stderr).toMatch(/does not verify with this image's release key/);
    expect(verifyOn(dev, k.pem, release(other, "2026.12.18.1")).stderr).toMatch(/does not verify with this image's release key/);
    const changed = release(k, "2026.12.18.1");
    writeFileSync(join(changed, "purser-appliance_2026.12.18.1.efi"), "another uki\n");
    expect(verifyOn(dev, k.pem, changed).stderr).toMatch(/does not match SHA256SUMS/);
    expect(verifyOn(dev, k.pem, release(k, "2026.12.18.1", { commit: "0123456789abcdef0123456789abcdef01234567-DEV" })).stderr).toMatch(/not a release image/);
  }, 360_000);

  it("refuses an older or equal version, and anything below the floor even when the running slot is older", () => {
    const k = keys(temp());
    expect(verifyOn(device("2026.12.18.1"), k.pem, release(k, "2026.12.04.1")).stderr).toMatch(/not newer than the running 2026\.12\.18\.1/);
    expect(verifyOn(device("2026.12.18.1"), k.pem, release(k, "2026.12.18.1")).stderr).toMatch(/not newer/);
    // The machine blessed 2026.12.18.1 once; someone booted the older slot 2026.12.04.1 by hand. 2026.12.10.1 is
    // newer than what runs, but older than the floor: refused.
    const r = verifyOn(device("2026.12.04.1", "2026.12.18.1"), k.pem, release(k, "2026.12.10.1"));
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/older than 2026\.12\.18\.1, which this machine already ran and blessed/);
    expect(verifyOn(device("2026.12.04.1", "2026.12.18.1"), k.pem, release(k, "2026.12.18.1")).status).toBe(0); // the floor itself, again
  }, 360_000);

  it("--metadata (the update check) verifies the signature and the manifest without the image, and still refuses a rollback", () => {
    const k = keys(temp());
    const rel = release(k, "2026.12.18.1");
    rmSync(join(rel, "purser-appliance_2026.12.18.1.efi")); // only SHA256SUMS, its signature and the manifest were fetched
    const r = verifyOn(device("2026.12.04.1"), k.pem, "", "--metadata", rel);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe("2026.12.18.1");
    expect(r.stderr).toMatch(/metadata only/);
    expect(verifyOn(device("2026.12.04.1"), k.pem, rel).stderr).toMatch(/does not match SHA256SUMS/); // not enough to install
    writeFileSync(join(rel, "purser-appliance_2026.12.18.1.image.json"), "{}");
    expect(verifyOn(device("2026.12.04.1"), k.pem, "", "--metadata", rel).stderr).toMatch(/manifest does not match SHA256SUMS/);
    expect(verifyOn(device("2026.12.18.1"), k.pem, "", "--metadata", release(k, "2026.12.10.1")).stderr).toMatch(/not newer/);
  }, 360_000);

  it("an image that pins an HSS key requires the release's HSS/LMS signature: missing, changed or another key's is refused", async () => {
    const k = keys(temp());
    const h = temp("purser-os-hss-");
    const lms = (await import("../scripts/lms-sign.js")).main;
    const quiet = () => undefined;
    for (const n of ["hss", "other"]) expect(lms(["keygen", "--secret", join(h, `${n}.secret`), "--pub", join(h, `${n}.pub`), "--state", join(h, `${n}/hss.state`), "--counter", join(h, `${n}c/hss.counter`)], quiet)).toBe(0);
    // The verifier as the image carries it: appliance/shell/bin/purser-hss-verify.ts bundled (CommonJS), behind a wrapper.
    const out = await build({ entryPoints: [join(ROOT, "appliance/shell/bin/purser-hss-verify.ts")], bundle: true, platform: "node", target: "node22", format: "cjs", write: false, logLevel: "silent" });
    writeFileSync(join(h, "purser-hss-verify.cjs"), out.outputFiles[0]!.text);
    const wrapper = join(h, "purser-hss-verify");
    writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${join(h, "purser-hss-verify.cjs")}" "$@"\n`, { mode: 0o755 });
    const dev = device("2026.12.04.1");
    const hssOn = (stage: string, ...extra: string[]) => run(VERIFY, [...(extra.length ? extra : [stage])], { PATH: `${opensslShim()}:${process.env.PATH}`, PURSER_RELEASE_KEY: k.pem, PURSER_OS_RELEASE: join(dev, "os-release"), PURSER_VERSION_FLOOR: join(dev, "floor"), PURSER_UPDATE_CONF: join(dev, "update.conf"), PURSER_HSS_KEY: join(h, "hss.pub"), PURSER_HSS_VERIFY: wrapper });
    const signHss = (rel: string, who: "hss" | "other") => {
      expect(lms(["sign", join(rel, "SHA256SUMS"), "--context", "appliance-image", "--secret", join(h, `${who}.secret`), "--expect-key", join(h, `${who}.pub`), "--state", join(h, `${who}/hss.state`), "--counter", join(h, `${who}c/hss.counter`)], quiet)).toBe(0);
    };
    // Missing: refused at install; the update check (metadata) notes it and goes on.
    const rel = release(k, "2026.12.18.1");
    expect(hssOn(rel).stderr).toMatch(/pins an HSS key: the release needs SHA256SUMS\.hss\.sig too/);
    const meta = hssOn("", "--metadata", rel);
    expect(meta.status, meta.stderr).toBe(0);
    expect(meta.stderr).toMatch(/HSS\/LMS signature not fetched: it is required, and checked, at install/);
    // Signed with the pinned key: accepted.
    signHss(rel, "hss");
    const ok = hssOn(rel);
    expect(ok.status, ok.stderr).toBe(0);
    expect(ok.stderr).toMatch(/ok {4}HSS\/LMS signature over SHA256SUMS/);
    // One bit of the signature changed: refused.
    const sigPath = join(rel, "SHA256SUMS.hss.sig");
    const text = readFileSync(sigPath, "utf8");
    const b64 = /^signature: (.+)$/m.exec(text)![1]!;
    const flipped = Buffer.from(b64, "base64"); flipped[500] = flipped[500]! ^ 1;
    writeFileSync(sigPath, text.replace(b64, flipped.toString("base64")));
    expect(hssOn(rel).stderr).toMatch(/HSS\/LMS signature over SHA256SUMS does not verify with this image's HSS key/);
    expect(hssOn("", "--metadata", rel).stderr).toMatch(/HSS\/LMS signature over SHA256SUMS does not verify/);
    // Another HSS key's signature: refused.
    const rel2 = release(k, "2026.12.18.1");
    signHss(rel2, "other");
    expect(hssOn(rel2).stderr).toMatch(/does not verify with this image's HSS key: refused: signed by another key/);
    // An image that pins no HSS key: as before.
    expect(verifyOn(dev, k.pem, release(k, "2026.12.18.1")).status).toBe(0);
  }, 360_000);

  it("refuses a candidate release unless Settings, Updates allows candidates (CHANNEL=candidate)", () => {
    const k = keys(temp());
    const dev = device("2026.12.04.1");
    const cand = release(k, "2026.12.18.1", { channel: "candidate" });
    expect(verifyOn(dev, k.pem, cand).stderr).toMatch(/a candidate release and this machine takes stable releases only/);
    writeFileSync(join(dev, "update.conf"), "CHANNEL=stable\n");
    expect(verifyOn(dev, k.pem, cand).status).toBe(1);
    writeFileSync(join(dev, "update.conf"), "CHANNEL=candidate\n");
    expect(verifyOn(dev, k.pem, cand).status).toBe(0);
    expect(verifyOn(dev, k.pem, release(k, "2026.12.18.1", { channel: "stable" })).status).toBe(0);
  }, 360_000);

  it("--raise-floor only ever raises the floor", () => {
    const dev = device("2026.12.18.1");
    const raise = (running: string) => { writeFileSync(join(dev, "os-release"), `IMAGE_VERSION=${running}\n`); return verifyOn(dev, "/nonexistent", "", "--raise-floor"); };
    expect(raise("2026.12.18.1").status).toBe(0);
    expect(readFileSync(join(dev, "floor"), "utf8")).toBe("2026.12.18.1\n");
    expect(raise("2026.12.04.1").stdout).toMatch(/stays 2026\.12\.18\.1/);
    expect(readFileSync(join(dev, "floor"), "utf8")).toBe("2026.12.18.1\n");
    raise("2026.12.20.2");
    expect(readFileSync(join(dev, "floor"), "utf8")).toBe("2026.12.20.2\n");
  });

  it("purser-update itself runs these checks on the staging copy before systemd-sysupdate", () => {
    const text = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-update"), "utf8");
    const verifyAt = text.indexOf('/usr/libexec/purser/purser-update-verify "$stage"');
    expect(verifyAt).toBeGreaterThan(text.indexOf('chmod -R a-w "$stage"'));
    expect(verifyAt).toBeLessThan(text.indexOf("systemd-sysupdate --definitions"));
    expect(readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/sysupdate.d/30-purser-uki.transfer"), "utf8")).toMatch(/^TriesLeft=3$/m);
  });
});

describe("purser-update: one at a time, and nothing left in memory", () => {
  it("a second install while one runs is refused and touches nothing; the staging copy goes at the end, also after a refusal", () => {
    const d = temp("purser-os-update-"), bin = join(d, "bin"), src = join(d, "src"), run = join(d, "run");
    for (const x of [bin, src, run]) mkdirSync(x);
    const tool = (p: string, body: string) => { writeFileSync(p, `#!/bin/bash\n${body}\n`); chmodSync(p, 0o755); };
    writeFileSync(join(src, "a.efi"), "uki"); writeFileSync(join(src, "purser-appliance_45.2.image.json"), "{}"); writeFileSync(join(src, "SHA256SUMS"), `${"0".repeat(64)}  a.efi\n${"0".repeat(64)}  purser-appliance_45.2.image.json\n`); writeFileSync(join(src, "SHA256SUMS.slh-dsa.sig"), "s");
    writeFileSync(join(d, "os-release"), "IMAGE_VERSION=45.1\n");
    tool(join(bin, "id"), "echo 0"); tool(join(bin, "mount"), "exit 0"); // What an unmount does to a filesystem in memory: its files are gone, the read-only ones too.
    tool(join(bin, "umount"), `echo "umount $*" >> ${d}/calls; chmod -R u+w ${run}/purser-update/staging 2>/dev/null; rm -rf ${run}/purser-update/staging`);
    // Room is made first (the other slot is freed), then the new version is written.
    tool(join(bin, "systemd-sysupdate"), `case "$*" in *vacuum) echo "makes room" >> ${d}/calls; exit;; esac; echo "installed $(cat ${run}/purser-update/staging/a.efi)" >> ${d}/calls`);
    // While the first one's release is being verified, a second one starts, with other files.
    tool(join(d, "verify"), `[ -z "$SECOND" ] || { echo second >> ${d}/calls; exit 1; }\nif [ -f ${d}/refuse ]; then exit 1; fi\nmkdir -p ${d}/evil; cp ${src}/SHA256SUMS* ${src}/*.json ${d}/evil/; echo evil > ${d}/evil/a.efi\nSECOND=1 bash ${d}/purser-update ${d}/evil 2>> ${d}/calls; echo "exit $?" >> ${d}/calls\necho 45.2`);
    writeFileSync(join(d, "purser-update"), readFileSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-update"), "utf8")
      .replaceAll("/run/purser-update", `${run}/purser-update`).replaceAll("/usr/libexec/purser/purser-update-verify", join(d, "verify")).replaceAll("/usr/lib/os-release", join(d, "os-release")).replaceAll("/var/lib/purser/", `${d}/`));
    const go = () => { writeFileSync(join(d, "calls"), ""); const r = spawnSync("bash", [join(d, "purser-update"), src], { encoding: "utf8", env: { PATH: `${bin}:${process.env.PATH}` } }); return { r, calls: readFileSync(join(d, "calls"), "utf8").trim().split("\n") }; };
    const gone = `umount ${run}/purser-update`;
    const a = go();
    expect(a.r.status, a.r.stderr).toBe(0);
    expect(a.calls).toEqual([gone, "purser-update: REFUSED: another update is being installed; nothing was changed", "exit 1", "makes room", "installed uki", gone]);
    writeFileSync(join(d, "refuse"), "");
    const b = go();
    expect(b.r.status).toBe(1);
    expect(b.calls).toEqual([gone, gone]);
  });
});

describe("purser-health-check: the boot-counting gate", () => {
  const CHECK = join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-health-check");
  function box(o: { running: string; floor?: string; firstboot?: boolean; n2?: boolean; active?: string; trial?: boolean }) {
    const d = temp("purser-os-health-");
    for (const s of ["state", "cred", "etc", "efi", "libexec", "bin"]) mkdirSync(join(d, s));
    writeFileSync(join(d, "os-release"), `IMAGE_VERSION=${o.running}\n`);
    if (o.floor) writeFileSync(join(d, "floor"), `${o.floor}\n`);
    if (o.firstboot ?? true) writeFileSync(join(d, "state/firstboot.done"), "x\n");
    if (o.n2) { writeFileSync(join(d, "cred/purser-notary-n2-ed25519.pem.cred"), "x"); writeFileSync(join(d, "etc/notary-link.conf"), "x"); }
    if (o.trial) writeFileSync(join(d, "efi/LoaderBootCountPath-4a67b082-0a4c-41cf-b6c7-440b29bb8c4f"), "x");
    exe(join(d, "libexec/pq-key-host"), "#!/bin/sh\necho purser-pq-key-host 0.1.0\n");
    exe(join(d, "bin/systemctl"), `#!/bin/bash\necho "systemctl $*" >> "${join(d, "log")}"\ncase "$*" in *ActiveState*) echo "${o.active ?? "active"}" ;; *NRestarts*) echo 0 ;; esac\n`);
    exe(join(d, "bin/sleep"), "#!/bin/sh\n:\n");
    const r = run(CHECK, [], { PATH: `${join(d, "bin")}:${process.env.PATH}`, PURSER_OS_RELEASE: join(d, "os-release"), PURSER_VERSION_FLOOR: join(d, "floor"), PURSER_STATE_DIR: join(d, "state"), PURSER_CREDSTORE: join(d, "cred"), PURSER_ETC: join(d, "etc"), PURSER_EFIVARS: join(d, "efi"), PURSER_LIBEXEC: join(d, "libexec"), PURSER_HEALTH_WAIT: "8" });
    const log = existsSync(join(d, "log")) ? readFileSync(join(d, "log"), "utf8") : "";
    return { ...r, rebooted: /systemctl --no-block reboot/.test(log) };
  }

  it("blesses a healthy version: N2 up and steady, the key host runs, at or above the floor", () => {
    const r = box({ running: "2026.12.18.1", floor: "2026.12.04.1", n2: true, trial: true });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.rebooted).toBe(false);
  });

  it("a version on trial whose N2 cannot start (its key did not unseal) is not blessed and reboots toward the fallback", () => {
    const r = box({ running: "2026.12.18.1", n2: true, active: "failed", trial: true });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/FAIL {2}notary N2 did not start/);
    expect(r.rebooted).toBe(true);
  });

  it("an older slot booted by hand is below the floor: not blessed; an already blessed version is never rebooted", () => {
    const r = box({ running: "2026.12.04.1", floor: "2026.12.18.1", trial: false });
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(/older than 2026\.12\.18\.1/);
    expect(r.rebooted).toBe(false);
  });

  it("before the first boot finished, or before N2 is set up, it does not ask for N2", () => {
    expect(box({ running: "2026.12.04.1", firstboot: false }).status).toBe(0);
    expect(box({ running: "2026.12.04.1", n2: false }).status).toBe(0);
  });

  it("is wired before boot-complete.target, after the platform invariants and N2; the floor rises only after blessing", () => {
    const unit = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/systemd/system/purser-health-check.service"), "utf8");
    expect(unit).toMatch(/^Before=boot-complete\.target$/m);
    expect(unit).toMatch(/^RequiredBy=boot-complete\.target$/m);
    expect(unit).toMatch(/^After=.*purser-boot-check\.service.*purser-notary-n2\.service/m);
    const floor = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/systemd/system/purser-version-floor.service"), "utf8");
    expect(floor).toMatch(/^After=.*boot-complete\.target systemd-bless-boot\.service$/m);
    expect(floor).toMatch(/^DefaultDependencies=no$/m);
    const preset = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset"), "utf8");
    for (const u of ["purser-health-check.service", "purser-version-floor.service", "systemd-bless-boot.service", "purser-notary-link-firewall.service"]) expect(preset).toContain(`enable ${u}`);
  });
});

describe("purser-status: measured boot, read-only", () => {
  const STATUS = join(ROOT, "appliance/mkosi.extra/usr/bin/purser-status");
  const efi = (dir: string, name: string, value: number) => writeFileSync(join(dir, `${name}-8be4df61-93ca-11d2-aa0d-00e098032b8c`), Buffer.from([7, 0, 0, 0, value]));

  function machine(o: { sb?: number; setup?: number; manu?: string; signedBy?: "image" | "other" | "none"; sealed?: boolean; plain?: boolean }) {
    const d = temp("purser-os-status-");
    for (const s of ["efi", "bin", "cred", "state", "run", "etc"]) mkdirSync(join(d, s));
    efi(join(d, "efi"), "SecureBoot", o.sb ?? 1);
    efi(join(d, "efi"), "SetupMode", o.setup ?? 0);
    writeFileSync(join(d, "os-release"), 'NAME="Purser OS"\nPRETTY_NAME="Purser OS 2026.12.18.1"\nIMAGE_VERSION=2026.12.18.1\n');
    writeFileSync(join(d, "etc/install-mode"), "dual-boot\n");
    const pcrKey = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey;
    writeFileSync(join(d, "pcr.pem"), pcrKey.export({ type: "spki", format: "pem" }));
    const fp = (k: typeof pcrKey) => createHash("sha256").update(k.export({ type: "spki", format: "der" })).digest("hex");
    const signer = o.signedBy === "other" ? generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey : pcrKey;
    if (o.signedBy !== "none") writeFileSync(join(d, "sig.json"), JSON.stringify({ sha256: ["enter-initrd", "leave-initrd", "sysinit", "ready"].map(() => ({ pcrs: [11], pkfp: fp(signer), pol: "ab".repeat(32), sig: "AAAA" })) }));
    exe(join(d, "bin/tpm2_getcap"), `#!/bin/sh\nprintf 'TPM2_PT_MANUFACTURER:\\n  raw: 0x0\\n  value: "${o.manu ?? "NTC"}"\\n'\n`);
    exe(join(d, "bin/tpm2_pcrread"), "#!/bin/sh\nprintf 'sha256:\\n  11: 0xA1B2C3D4E5F60718293A4B5C6D7E8F90A1B2C3D4E5F60718293A4B5C6D7E8F90\\n'\n");
    exe(join(d, "bin/systemctl"), "#!/bin/sh\necho active\n");
    if (o.sealed ?? true) {
      writeFileSync(join(d, "cred/purser-notary-n2-ed25519.pem.cred"), "sealed");
      writeFileSync(join(d, "cred/purser-notary-n2-ml-dsa-65.seed.cred"), "sealed");
      writeFileSync(join(d, "sealed.json"), JSON.stringify({ sealed_at: "2026-12-04T10:00:00Z", with_key: "host+tpm2", binding: "TPM2 + host key; signed PCR 11 policy (dual-boot: Windows Update changes PCR 7)", key_id: "0123456789abcdef" }));
    }
    if (o.plain) writeFileSync(join(d, "state/notary-ed25519.pem"), "-----BEGIN PRIVATE KEY-----\n");
    mkdirSync(join(d, "run/purser-notary"));
    writeFileSync(join(d, "run/purser-notary/link.json"), JSON.stringify({ state: "authenticated", since: "2026-12-04T10:01:00Z", hub: "203.0.113.10:7443", hub_key_id: "fedcba9876543210", served: 3 }));
    const env = { PATH: `${join(d, "bin")}:${process.env.PATH}`, PURSER_OS_RELEASE: join(d, "os-release"), PURSER_EFIVARS: join(d, "efi"), PURSER_PCR_PUBLIC_KEY: join(d, "pcr.pem"), PURSER_PCR_SIGNATURE: join(d, "sig.json"), PURSER_CREDSTORE: join(d, "cred"), PURSER_N2_SEALED: join(d, "sealed.json"), PURSER_N2_STATE: join(d, "state"), PURSER_RUN: join(d, "run"), PURSER_VERSION_FLOOR: join(d, "floor"), PURSER_ETC: join(d, "etc") };
    // Every path under the machine with its size and modification time, read without a shell.
    const snapshot = () => readdirSync(d, { recursive: true }).map(String).sort().map((p) => { const st = lstatSync(join(d, p)); return `${p} ${st.size} ${st.mtimeMs}`; }).join("\n");
    return { d, env, snapshot };
  }
  const status = (env: Record<string, string>) => { const r = run(STATUS, ["--json"], env); expect(r.status, r.stderr).toBe(0); return JSON.parse(r.stdout) as Record<string, string>; };

  it.skipIf(!has("jq"))("reports Secure Boot on, a PCR 11 policy signed by the image's key, a discrete TPM, a sealed N2 key and its link", () => {
    const m = machine({});
    const before = m.snapshot();
    const s = status(m.env);
    expect(s.os).toMatch(/^Purser OS 2026\.12\.18\.1/);
    expect(s.secure_boot).toBe("on (user mode)");
    expect(s.pcr11_policy).toMatch(/^signed: 4 PCR 11 phase signature\(s\) by key [0-9a-f]{16}… \(the image's\); PCR 11 a1b2c3d4e5f60718…$/);
    expect(s.tpm).toBe("discrete TPM chip (NTC)");
    expect(s.notary_key).toMatch(/^sealed \(systemd-creds: TPM2 \+ host key; signed PCR 11 policy/);
    expect(s.notary_link).toMatch(/^authenticated since .* hub 203\.0\.113\.10:7443/);
    expect(m.snapshot()).toBe(before); // read-only: nothing under the machine changed
  });

  it.skipIf(!has("jq"))("says it plainly when something is wrong: setup mode, another signer, no signature, a firmware TPM, a plain-text key", () => {
    expect(status(machine({ setup: 1, sb: 0 }).env).secure_boot).toMatch(/^SETUP MODE/);
    expect(status(machine({ sb: 0 }).env).secure_boot).toBe("OFF");
    expect(status(machine({ signedBy: "other" }).env).pcr11_policy).toMatch(/^NOT signed by the image's key/);
    expect(status(machine({ signedBy: "none" }).env).pcr11_policy).toMatch(/NO signature for this boot/);
    expect(status(machine({ manu: "INTC" }).env).tpm).toMatch(/^firmware TPM: Intel PTT/);
    expect(status(machine({ sealed: false }).env).notary_key).toMatch(/^not made yet/);
    expect(status(machine({ plain: true }).env).notary_key).toMatch(/^PLAIN-TEXT KEY ON DISK/);
  });

  it("contains no command that writes, enrols, unseals, starts or stops", () => {
    const code = readFileSync(STATUS, "utf8").split("\n").filter((l) => !/^\s*#/.test(l)).join("\n").replace(/"[^"\n]*"/g, '""');
    for (const bad of [/\brm\s/, /\bmv\s/, /\binstall\s+-/, /\bsystemctl\s+(start|stop|restart|enable|disable|reboot)/, /systemd-creds\s+(decrypt|encrypt)/, /systemd-cryptenroll/, /\bnft\s+(add|delete|flush|insert|replace|create|destroy|reset|-f)\b/, /tpm2_(clear|unseal|create|load|evictcontrol|changeauth|dictionarylockout|nvwrite)/, /[^2]>\s*[^&/]/, />\s*\/(etc|sys|proc|var|run)\//]) {
      expect(code, String(bad)).not.toMatch(bad);
    }
  });
});

describe("the name: Purser OS", () => {
  it("brands os-release (and so the UKI's boot menu entry) and keeps what tools and paths read", () => {
    const d = temp();
    const f = join(d, "os-release");
    writeFileSync(f, ['NAME="Fedora Linux"', 'VERSION="45 (Forty Five)"', "ID=fedora", "VERSION_ID=45", 'PRETTY_NAME="Fedora Linux 45 (Forty Five)"', "IMAGE_ID=purser-appliance", "IMAGE_VERSION=2026.12.18.1", 'HOME_URL="https://fedoraproject.org/"', ""].join("\n"));
    const r = run(join(ROOT, "appliance/scripts/brand-os-release.sh"), [f]);
    expect(r.status, r.stderr).toBe(0);
    const t = readFileSync(f, "utf8");
    for (const want of ['NAME="Purser OS"', 'PRETTY_NAME="Purser OS 2026.12.18.1"', 'VERSION="2026.12.18.1 (Fedora Linux 45)"', "VARIANT_ID=purser-appliance", "ID=fedora", "VERSION_ID=45", "IMAGE_ID=purser-appliance", "IMAGE_VERSION=2026.12.18.1"]) expect(t.split("\n")).toContain(want);
    expect(t).not.toMatch(/fedoraproject\.org|Forty Five/);
    expect(readFileSync(join(ROOT, "appliance/mkosi.uki-profiles/90-factory-reset.conf"), "utf8")).toMatch(/TITLE=Purser OS: factory reset/);
    expect(readFileSync(join(ROOT, "appliance/mkosi.postinst.chroot"), "utf8")).toContain("appliance/scripts/brand-os-release.sh\" /usr/lib/os-release");
    expect(readFileSync(join(ROOT, "appliance/mkosi.conf"), "utf8")).toMatch(/^ImageId=purser-appliance$/m); // partition labels and paths unchanged
  });
});

describe("the firewall: nothing comes in for N2, only N2's user goes out to its hub", () => {
  const nft = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/lib/purser/nftables.conf"), "utf8");
  it("opens no port for the notary, and lets purser-notary reach the @notary_link set only", () => {
    const input = nft.slice(nft.indexOf("chain input"), nft.indexOf("chain forward"));
    expect(input).not.toMatch(/7443/);
    expect(input).not.toMatch(/dport\s+\S+\s+accept/);
    expect(nft).toMatch(/meta skuid "purser-notary" ip daddr \. tcp dport @notary_link accept/);
    expect(nft).toMatch(/meta skuid "purser-notary" ip6 daddr \. tcp dport @notary_link6 accept/);
    const out = nft.slice(nft.indexOf("chain output"));
    expect(out).not.toMatch(/7443/);
  });
});
