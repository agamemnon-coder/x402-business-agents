// The runbook review of main (December 2026), fixed in code: N2 on the appliance answers the post-quantum link, holds a
// bank-key share and attests to N1 (notary/src/n2.ts); N1 prints its link certificate at install and N2 loads it from a
// file; one command configures the witness; the hardening's owner programs are on PATH; a first boot run twice never
// enrols a second recovery key. Each with its refusal. No network, no root, no TPM: commands are faked on PATH.
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttp } from "node:http";
import { createServer as createUnix, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { main as pqCa } from "../scripts/pq-ca.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { handler } from "../notary/src/http.js";
import { linkAttestationFrom } from "../notary/src/linkAttestConfig.js";
import { loadOrCreateKeys } from "../notary/src/keys.js";
import { attestViaSocket, n2Features, parseLinkConf } from "../notary/src/n2.js";
import { certDer, certPem, ephemeralCert, linkCert } from "../notary/src/selfCert.js";
import { NotaryStore } from "../notary/src/store.js";
import { linkIdentityFromSeed, pinOf } from "../src/notary/link.js";

const ROOT = process.cwd();
const dirs: string[] = [];
const temp = (p = "purser-runbook-") => { const d = mkdtempSync(join(tmpdir(), p)); dirs.push(d); return d; };
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const exe = (f: string, body: string) => { writeFileSync(f, body); chmodSync(f, 0o755); };
const run = (cmd: string, args: string[], env: Record<string, string> = {}, input?: string) => spawnSync(cmd, args, { encoding: "utf8", env: { ...process.env, ...env }, input });

const purser = linkIdentityFromSeed(new Uint8Array(32).fill(3));
const PIN = JSON.stringify({ ed25519: pinOf(purser).ed25519, ml_dsa_65: pinOf(purser).ml_dsa_65, key_id: purser.keyId });
const HUB_CERT = certDer(ephemeralCert().cert).toString("base64");
const CONF = (extra: string) => `HUB_ADDRESS=203.0.113.10\nHUB_PORT=7443\nHUB_KEY_SHA256=${"ab".repeat(32)}\n${extra}\n`;

let BUNDLES = "";
beforeAll(async () => {
  BUNDLES = temp("purser-runbook-bundles-");
  const common = { bundle: true, platform: "node" as const, target: "node22", format: "esm" as const, logLevel: "silent" as const };
  await build({ ...common, entryPoints: [join(ROOT, "notary/src/n2.ts")], outfile: join(BUNDLES, "notary-n2/notary-n2.mjs") });
  await build({ ...common, entryPoints: [join(ROOT, "notary/src/cli.ts")], outfile: join(BUNDLES, "notary-n2/notary-console.mjs") });
}, 60_000);

// ---------------------------------------------------------------------------------------------------------------------
describe("1. N2 on the appliance: the post-quantum link, a bank-key share and attestation, as N1 has them", () => {
  it("answers GET /v1/link-key and holds a bank-key key when its environment says so, as N1's main.ts does", () => {
    const dir = temp();
    const { keys } = loadOrCreateKeys(join(dir, "keys"));
    const f = n2Features({ NOTARY_LINK_PURSER_KEYS: PIN, NOTARY_LINK_REQUIRED: "1", NOTARY_BANK_KEY: "1" }, dir);
    expect(f.link?.purser.key_id).toBe(purser.keyId);
    expect(f.link?.required).toBe(true);
    expect(f.bankKey?.kem.kid).toMatch(/^[0-9a-f]{64}$/);
    const h = handler({ keys, store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 0 }, { log: () => undefined, link: f.link!, bankKey: f.bankKey! });
    const lk = h("GET", "/v1/link-key", null, "n1");
    expect(lk.status).toBe(200);
    expect(lk.body).toMatchObject({ ok: true, key_id: keys.keyId, kem: "x-wing" });
    expect(h("GET", "/v1/bank-key/key", null, "n1").status).toBe(200);
    // Required: a plaintext notarize is refused; only the sealed link is answered.
    expect(h("POST", "/v1/notarize", "{}", "n1").body).toMatchObject({ code: "link_required" });
    // The same files at the next start: the link key and the bank-key key are made once.
    expect(n2Features({ NOTARY_LINK_PURSER_KEYS: PIN, NOTARY_BANK_KEY: "1" }, dir).bankKey?.kem.kid).toBe(f.bankKey?.kem.kid);
  });

  it("without the variables N2 answers neither (404), and a malformed value stops it at start (fail closed)", () => {
    const dir = temp();
    const { keys } = loadOrCreateKeys(join(dir, "keys"));
    const f = n2Features({}, dir);
    expect(f).toEqual({});
    const h = handler({ keys, store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 0 }, { log: () => undefined });
    expect(h("GET", "/v1/link-key", null, "n1").status).toBe(404);
    expect(() => n2Features({ NOTARY_LINK_REQUIRED: "1" }, dir)).toThrow(/without Purser's link keys/);
    expect(() => n2Features({ NOTARY_LINK_PURSER_KEYS: JSON.stringify({ ...JSON.parse(PIN), key_id: "0".repeat(16) }) }, dir)).toThrow(/key id/);
    expect(() => n2Features({ NOTARY_LINK_PURSER_KEYS: PIN, NOTARY_LINK_PURSER_KEYS_FILE: "/x" }, dir)).toThrow(/both set/);
    expect(() => n2Features({ NOTARY_BANK_KEY: "yes" }, dir)).toThrow(/1 or 0/);
    expect(() => n2Features({ NOTARY_ATTEST_SOCKET: "relative.sock" }, dir)).toThrow(/absolute/);
    const pinFile = join(dir, "pin.json");
    writeFileSync(pinFile, PIN);
    expect(n2Features({ NOTARY_LINK_PURSER_KEYS_FILE: pinFile }, dir).link?.purser.key_id).toBe(purser.keyId);
  });

  it("attests through root's quote socket: the nonce in hex, one JSON object back; anything else is no evidence", async () => {
    const dir = temp();
    const sock = join(dir, "quote.sock");
    const seen: string[] = [];
    let answer = '{"quote":"AAAA","pcrs":{}}';
    const srv = createUnix((c) => { c.setEncoding("utf8"); let b = ""; c.on("data", (d: string) => { b += d; if (b.includes("\n")) { seen.push(b.trim()); c.end(answer); } }); });
    await new Promise<void>((r) => srv.listen(sock, r));
    const attest = n2Features({ NOTARY_ATTEST_SOCKET: sock }, dir).attest!;
    const nonce = Buffer.alloc(32, 7);
    expect(await attest(nonce)).toEqual({ quote: "AAAA", pcrs: {} });
    expect(seen).toEqual([nonce.toString("hex")]);
    answer = "[1,2]"; expect(await attest(nonce)).toBeNull();
    answer = "not json"; expect(await attest(nonce)).toBeNull();
    expect(await attest(Buffer.alloc(16))).toBeNull(); // only N1's 32-byte nonce is passed on
    expect(seen).toHaveLength(3);
    srv.close();
    expect(await attestViaSocket(join(dir, "gone.sock"))(nonce)).toBeNull();
    const slow = createUnix(() => undefined);
    await new Promise<void>((r) => slow.listen(join(dir, "slow.sock"), r));
    expect(await attestViaSocket(join(dir, "slow.sock"), 100)(nonce)).toBeNull();
    slow.close();
  });

  it("the unit points N2 at the quote socket and reads the features file; the socket is N2's group's, the quote root's", () => {
    const unit = readFileSync(join(ROOT, "node-linux/systemd/purser-notary-n2.service"), "utf8");
    expect(unit).toMatch(/^Environment=NOTARY_ATTEST_SOCKET=\/run\/purser-attest\/quote\.sock$/m);
    expect(unit).toMatch(/^EnvironmentFile=-\/etc\/purser\/notary-n2\.env$/m);
    expect(unit).toMatch(/^SocketBindDeny=any$/m); // still listens nowhere
    const H = (f: string) => readFileSync(join(ROOT, "appliance/hardening/mkosi.extra", f), "utf8");
    const s = H("usr/lib/systemd/system/purser-attest-quote.socket");
    expect(s).toMatch(/^ListenStream=\/run\/purser-attest\/quote\.sock$/m);
    expect(s).toMatch(/^SocketGroup=purser-notary$/m);
    expect(s).toMatch(/^SocketMode=0660$/m);
    expect(s).toMatch(/^Accept=yes$/m);
    const q = H("usr/lib/systemd/system/purser-attest-quote@.service");
    expect(q).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-attest quote-stdin$/m);
    expect(q).toMatch(/^PrivateNetwork=yes$/m);
    expect(q).toMatch(/^DeviceAllow=\/dev\/tpmrm0 rw$/m);
    expect(H("usr/lib/systemd/system-preset/05-purser-secureblue.preset")).toMatch(/^enable purser-attest-quote\.socket$/m);
    // quote-stdin checks the nonce exactly as quote does, before the TPM is touched.
    const bad = run("bash", [join(ROOT, "appliance/hardening/mkosi.extra/usr/libexec/purser/purser-attest"), "quote-stdin"], {}, "not-a-nonce\n");
    expect(bad.status).toBe(2);
    expect(bad.stderr).toMatch(/32 bytes, hex/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("2. N1's link certificate: printed at install, loaded by N2 from a file", () => {
  it("cli.js hub-cert prints the hub's certificate and writes it to a file, the same one the hub serves", () => {
    const data = temp();
    loadOrCreateKeys(data);
    const out = join(data, "hub_cert.b64");
    const r = run(process.execPath, [join(BUNDLES, "notary-n2/notary-console.mjs"), "hub-cert", "--out", out], { NOTARY_DATA_DIR: data });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    const j = JSON.parse(r.stdout) as { hub_cert: string; cert_sha256: string };
    expect(j.hub_cert).toBe(certDer(linkCert(data).cert).toString("base64")); // the hub reuses the file it made
    expect(readFileSync(out, "utf8").trim()).toBe(j.hub_cert);
    expect(j.cert_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(existsSync(join(data, "link-tls-key.pem"))).toBe(true);
    expect(r.stdout).not.toMatch(/PRIVATE KEY/);
    const noKeys = run(process.execPath, [join(BUNDLES, "notary-n2/notary-console.mjs"), "hub-cert"], { NOTARY_DATA_DIR: temp() });
    expect(noKeys.stdout).toMatch(/no key pair/);
  });

  it("notary-link.conf takes HUB_CERT_FILE (base64 or PEM, absolute path); both lines, a relative path or junk are refused", () => {
    const d = temp();
    writeFileSync(join(d, "c.b64"), `${HUB_CERT}\n`);
    writeFileSync(join(d, "c.pem"), certPem(Buffer.from(HUB_CERT, "base64")));
    writeFileSync(join(d, "junk"), "hello");
    const direct = parseLinkConf(CONF(`HUB_CERT=${HUB_CERT}`));
    expect(parseLinkConf(CONF(`HUB_CERT_FILE=${join(d, "c.b64")}`)).cert).toBe(direct.cert);
    expect(parseLinkConf(CONF(`HUB_CERT_FILE=${join(d, "c.pem")}`)).cert).toBe(direct.cert);
    expect(() => parseLinkConf(CONF(`HUB_CERT=${HUB_CERT}\nHUB_CERT_FILE=${join(d, "c.b64")}`))).toThrow(/both set/);
    expect(() => parseLinkConf(CONF("HUB_CERT_FILE=c.b64"))).toThrow(/absolute/);
    expect(() => parseLinkConf(CONF(`HUB_CERT_FILE=${join(d, "junk")}`))).toThrow(/HUB_CERT must be/);
    expect(() => parseLinkConf(CONF(`HUB_CERT_FILE=${join(d, "missing")}`))).toThrow(/cannot be read/);
  });

  it("N1's installer sets the link-attestation variables together, and prints and writes hub_cert", () => {
    const ps = readFileSync(join(ROOT, "notary/deploy/windows/install.ps1"), "utf8");
    for (const v of ["NOTARY_DIALOUT_DEVICE_PEERS", "NOTARY_DIALOUT_DEVICE_POLICIES", "NOTARY_ATTEST_VERIFIER", "NOTARY_COMPANY", "NOTARY_REVOCATIONS_FILE", "NOTARY_LOST_NOTICES_DIR"]) expect(ps, v).toContain(`<env name=""${v}""`);
    expect(ps).toMatch(/-LinkDevicePolicy, -AttestVerifier, -AttestVerifierSha256 and -Company go together/);
    expect(ps).toMatch(/-LinkPeerN2 needs the link's attestation .* or -AllowUnattestedLink/);
    expect(ps).toMatch(/if \(\$hash -ne \$pin\) \{ throw /);
    expect(ps).toContain('<env name=""NOTARY_ATTEST_VERIFIER_SHA256"" value=""$pin"" />');
    // The verifier and the policy live under the install folder, read-only for the notary; only the data stays writable.
    expect(ps).toMatch(/\$LinkCodeDir = Join-Path \$InstallDir "link"/);
    expect(ps).toMatch(/Set-PrivateAcl \$LinkCodeDir \$NotaryAccount "RX"/);
    expect(ps).toMatch(/Join-Path \$LinkCodeDir 'link-attestation\.mjs'/);
    expect(ps).not.toMatch(/Join-Path \$LinkDir 'link-attestation\.mjs'|Join-Path \$LinkDir "device-policies\.json"/);
    expect(ps).toMatch(/purser\.device-attestation-policy\/v1/);
    expect(ps).toMatch(/hub-cert --out \$hubCertFile/);
    expect(ps).toMatch(/Write-Warning "N2's link is NOT attested/);
    const n1 = readFileSync(join(ROOT, "ops/go-live/n1-windows.ps1"), "utf8");
    for (const p of ["LinkDevicePolicy", "AttestVerifier", "AttestVerifierSha256", "Company"]) expect(n1).toContain(`$args4.${p} = $${p}`);
    expect(n1).toMatch(/\$args4\.AllowUnattestedLink = \$true/);
  });

  it("the notary refuses a verifier module whose SHA-256 is not the pinned one, before loading it", async () => {
    const d = temp();
    writeFileSync(join(d, "verifier.mjs"), "export const linkAttestation = () => ({});\n");
    writeFileSync(join(d, "policies.json"), JSON.stringify({ n2: { schema: "purser.device-attestation-policy/v1", device: "thinkpad" } }));
    writeFileSync(join(d, "revocations.json"), "[]");
    const env = { NOTARY_DIALOUT_DEVICE_PEERS: "n2", NOTARY_DIALOUT_DEVICE_POLICIES: join(d, "policies.json"), NOTARY_ATTEST_VERIFIER: join(d, "verifier.mjs"), NOTARY_COMPANY: "acme", NOTARY_REVOCATIONS_FILE: join(d, "revocations.json") };
    let loaded = 0;
    const load = async () => { loaded++; return { linkAttestation: () => ({ required: () => true }) }; };
    await expect(linkAttestationFrom({ ...env, NOTARY_ATTEST_VERIFIER_SHA256: "0".repeat(64) }, { n2: "ab".repeat(32) }, () => undefined, load)).rejects.toThrow(/not the pinned/);
    expect(loaded).toBe(0);
    const good = createHash("sha256").update(readFileSync(join(d, "verifier.mjs"))).digest("hex");
    await linkAttestationFrom({ ...env, NOTARY_ATTEST_VERIFIER_SHA256: good }, { n2: "ab".repeat(32) }, () => undefined, load);
    expect(loaded).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("N2's wrapper: the certificate from a file, the optional features", () => {
  function machine() {
    const root = temp("purser-runbook-n2-");
    const bin = join(root, "bin"), log = join(root, "calls.log");
    mkdirSync(bin);
    exe(join(bin, "systemctl"), `#!/bin/bash\necho "systemctl $*" >> "${log}"\n`);
    for (const d of ["etc", "dropin"]) mkdirSync(join(root, d));
    const env = { PATH: `${bin}:${process.env.PATH}`, PURSER_N2_LIB: join(BUNDLES, "notary-n2"), PURSER_NODE: process.execPath, PURSER_ETC: join(root, "etc"), PURSER_N2_DROPIN_DIR: join(root, "dropin") };
    return { root, n2: (...a: string[]) => run(join(ROOT, "node-linux/n2/notary-n2"), a, env) };
  }
  it("--configure-link <...> @hub_cert.b64 pins the certificate in the file; a missing file is refused", () => {
    const m = machine();
    writeFileSync(join(m.root, "hub_cert.b64"), `${HUB_CERT}\n`);
    const r = m.n2("--configure-link", "203.0.113.10", "7443", "ab".repeat(32), `@${join(m.root, "hub_cert.b64")}`);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(m.root, "etc/notary-link.conf"), "utf8")).toContain(`HUB_CERT=${HUB_CERT}\n`);
    expect(m.n2("--configure-link", "203.0.113.10", "7443", "ab".repeat(32), `@${join(m.root, "none")}`).stderr).toMatch(/not a readable certificate file/);
  });
  it("--configure-link <...> --ca <roots.pem> pins the private CA; a file that is no CA root is refused and nothing is written", () => {
    const m = machine(), ca = join(m.root, "ca"), args = ["--configure-link", "203.0.113.10", "7443", "ab".repeat(32), "--ca"];
    pqCa(["init", "--dir", ca]);
    writeFileSync(join(m.root, "junk.pem"), certPem(Buffer.from(HUB_CERT, "base64")));
    expect(m.n2(...args, join(m.root, "junk.pem")).stderr).toMatch(/not one to three roots/);
    expect(m.n2(...args).stderr).toMatch(/--ca needs/);
    expect(existsSync(join(m.root, "etc/notary-link.conf"))).toBe(false);
    const r = m.n2(...args, join(ca, "roots.pem"));
    expect(r.status, r.stderr).toBe(0);
    const conf = readFileSync(join(m.root, "etc/notary-link.conf"), "utf8");
    expect(conf).not.toContain("HUB_CERT");
    expect(parseLinkConf(conf)).toMatchObject({ caFile: join(m.root, "etc/notary-link-ca.pem"), hubName: "n1-hub" });
  });
  it("--configure-features writes the env file N2's unit reads; Purser's keys are checked by the notary's own parser", () => {
    const m = machine();
    const pin = join(m.root, "purser-link.json");
    writeFileSync(pin, PIN);
    const r = m.n2("--configure-features", "--purser-link", pin, "--link-required", "--bank-key");
    expect(r.status, r.stderr).toBe(0);
    const env = readFileSync(join(m.root, "etc/notary-n2.env"), "utf8");
    expect(env).toContain(`NOTARY_LINK_PURSER_KEYS_FILE=${join(m.root, "etc/notary-n2-purser-link.json")}\n`);
    expect(env).toContain("NOTARY_LINK_REQUIRED=1\n");
    expect(env).toContain("NOTARY_BANK_KEY=1\n");
    // The env file, as systemd hands it to N2, turns the features on.
    const vars = Object.fromEntries(env.split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => l.split("=", 2) as [string, string]));
    expect(n2Features(vars, temp()).link?.required).toBe(true);
    writeFileSync(pin, PIN.replace(purser.keyId, "0".repeat(16)));
    expect(m.n2("--configure-features", "--purser-link", pin).stderr).toMatch(/not Purser's link keys/);
    const fresh = machine();
    expect(fresh.n2("--configure-features", "--link-required").stderr).toMatch(/needs Purser's link keys/);
    expect(fresh.n2("--configure-features", "--yes-please").stderr).toMatch(/unknown option/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("3. One command configures the witness on the appliance", () => {
  const VKEY = `purser.example/head-log+0a1b2c3d+${Buffer.concat([Buffer.from([1]), Buffer.alloc(32, 5)]).toString("base64")}`;
  async function setup(args: string[], answer: string | null) {
    const root = temp("purser-runbook-witness-");
    const bin = join(root, "bin"), log = join(root, "calls.log");
    mkdirSync(bin);
    exe(join(bin, "systemctl"), `#!/bin/bash\necho "systemctl $*" >> "${log}"\n`);
    const srv = createHttp((req, res) => { if (answer && req.url === "/vkey") { res.end(`${answer}\n`); } else { res.statusCode = 503; res.end(); } });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    // Asynchronously: the fake witness answers from this same process while the script waits for it.
    const r = await new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
      const c = spawn(join(ROOT, "node-linux/appliance/purser-witness-setup"), args, { env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, PURSER_ETC: join(root, "etc"), PURSER_NODE: process.execPath, PURSER_WITNESS_URL: url, PURSER_WITNESS_WAIT: "2" } });
      let stdout = "", stderr = "";
      c.stdout.on("data", (b: Buffer) => (stdout += b.toString()));
      c.stderr.on("data", (b: Buffer) => (stderr += b.toString()));
      c.on("close", (status) => resolve({ status, stdout, stderr }));
    });
    srv.close();
    return { r, root, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
  }
  it("writes /etc/purser/witness.env, starts the witness and prints the vkey the running witness gives", async () => {
    const witness = "purser-witness+deadbeef+AAAA";
    const { r, root, calls } = await setup(["--name", "witness.example.fr/purser", "--log-vkey", VKEY], witness);
    expect(r.status, r.stderr).toBe(0);
    expect(readFileSync(join(root, "etc/witness.env"), "utf8")).toMatch(new RegExp(`^WITNESS_NAME=witness\\.example\\.fr/purser\\nWITNESS_LOG_VKEYS=${VKEY.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}$`, "m"));
    expect(calls).toMatch(/systemctl restart purser-witness\.service/);
    expect(r.stdout.trim().split("\n").at(-1)).toBe(witness);
  });
  it("refuses a name with a scheme, a malformed vkey, and says so when the witness does not answer", async () => {
    expect((await setup(["--name", "https://witness.example.fr", "--log-vkey", VKEY], null)).r.stderr).toMatch(/schema-less/);
    const bad = await setup(["--name", "witness.example.fr", "--log-vkey", "nope"], null);
    expect(bad.r.stderr).toMatch(/not a log vkey/);
    expect(existsSync(join(bad.root, "etc/witness.env"))).toBe(false);
    expect((await setup(["--name", "witness.example.fr"], null)).r.status).toBe(2);
    expect((await setup(["--name", "witness.example.fr", "--log-vkey", VKEY], null)).r.stderr).toMatch(/did not answer/);
  });
  it("node-linux/install.sh installs it, on PATH", () => {
    const sh = readFileSync(join(ROOT, "node-linux/install.sh"), "utf8");
    expect(sh).toMatch(/install -m 0755 "\$here\/appliance\/purser-witness-setup" "\$libexec\/purser-witness-setup"/);
    expect(sh).toMatch(/ln -sfn \.\.\/libexec\/purser\/purser-witness-setup "\$destdir\/usr\/bin\/purser-witness-setup"/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("4. The owner's programs the docs name are on PATH", () => {
  it("purser-totp-enrol, purser-u2f-enrol and purser-update are /usr/bin links to their /usr/libexec/purser programs", () => {
    for (const [tree, name] of [["appliance/hardening/mkosi.extra", "purser-totp-enrol"], ["appliance/hardening/mkosi.extra", "purser-u2f-enrol"], ["appliance/mkosi.extra", "purser-update"]] as const) {
      const link = join(ROOT, tree, "usr/bin", name);
      expect(lstatSync(link).isSymbolicLink(), name).toBe(true);
      expect(readlinkSync(link)).toBe(`../libexec/purser/${name}`);
      expect(lstatSync(realpathSync(link)).mode & 0o111, name).not.toBe(0);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe("6. A first boot run twice enrols no second recovery key", () => {
  const LIB = join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-firstboot-slots");
  function disk(slots: string[]) {
    const d = temp("purser-runbook-slots-");
    mkdirSync(join(d, "bin"));
    const log = join(d, "calls.log");
    exe(join(d, "bin/systemd-cryptenroll"), `#!/bin/bash
echo "cryptenroll $*" >> "${log}"
if [ $# -eq 1 ]; then echo "SLOT TYPE"; i=0; for t in ${slots.join(" ")}; do printf '%4d %s\\n' $i $t; i=$((i+1)); done; fi
`);
    const call = (fn: string, input = "") => { const r = run(join(ROOT, "test/support/source-call.sh"), [LIB, fn, "/dev/mapper/root"], { PATH: `${d}/bin:${process.env.PATH}` }, input); return { ...r, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n") : [] }; };
    return { call };
  }
  it("with a recovery slot already there: nothing is enrolled or shown, and it says how to replace a lost one", () => {
    const r = disk(["password", "tpm2", "recovery"]).call("enrol_recovery_once");
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/already enrolled/);
    expect(r.calls).toEqual(["cryptenroll /dev/mapper/root"]);
  });
  it("without one: it is enrolled once, after the owner says yes; a no stops first boot", () => {
    const r = disk(["password", "tpm2"]).call("enrol_recovery_once", "yes\nyes\n");
    expect(r.status, r.stderr).toBe(0);
    expect(r.calls).toEqual(["cryptenroll /dev/mapper/root", "cryptenroll /dev/mapper/root --unlock-tpm2-device=auto --recovery-key"]);
    const no = disk(["password"]).call("enrol_recovery_once", "no\n");
    expect(no.status).toBe(1);
    expect(no.stderr).toMatch(/recovery key was not enrolled/);
    expect(no.calls).toHaveLength(1);
  });
  it("slot_present reads the type column only; purser-firstboot uses it for the recovery key and the FIDO2 key", () => {
    expect(disk(["password", "fido2"]).call("slot_present").status).not.toBe(0); // no type asked: nothing matches
    const fb = readFileSync(join(ROOT, "appliance/mkosi.extra/usr/libexec/purser/purser-firstboot"), "utf8");
    expect(fb).toMatch(/^enrol_recovery_once "\$root_dev"$/m);
    expect(fb).toMatch(/if slot_present "\$root_dev" fido2; then/);
    expect(fb.match(/--recovery-key/g)).toBeNull(); // the only enrolment is the library's, behind its check
  });
});
