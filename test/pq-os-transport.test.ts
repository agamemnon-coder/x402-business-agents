// Purser OS Workstation: post-quantum key exchange in the system's own configuration, read from the shipped files.
// SSH (client and server, system-wide): only mlkem768x25519-sha256 and sntrup761x25519-sha512, so a classical-only peer
// is refused. TLS: the system crypto policy carries the PURSER-PQ subpolicy, which puts the ML-KEM hybrid groups first
// in every library that follows it, keeping classical groups after them; Firefox offers ML-KEM by policy.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkSshConfig, PQ_KEX, SSH_CONFIGS } from "../ops/go-live/sshPq.js";

const WS = join(process.cwd(), "appliance/workstation");
const R = (p: string) => readFileSync(join(WS, "rootfs", p), "utf8");
const CLIENT = "etc/ssh/ssh_config.d/05-purser-pq.conf", SERVER = "etc/ssh/sshd_config.d/05-purser-pq.conf";
/** The Containerfile's RUN steps, continuation lines joined (comments outside RUN are not commands). */
const runSteps = () => readFileSync(join(WS, "Containerfile"), "utf8").replace(/\\\n/g, " ").split("\n").filter((l) => l.startsWith("RUN "));

describe("SSH, system-wide: post-quantum hybrid key exchange only", () => {
  it("the client and the server offer only ML-KEM-768+X25519 then sntrup761+X25519, ML-KEM first; the server takes keys only", () => {
    const c = checkSshConfig(R(CLIENT), "client"), s = checkSshConfig(R(SERVER), "server");
    expect(c.problems).toEqual([]);
    expect(s.problems).toEqual([]);
    for (const k of [c.kex, s.kex]) { expect(k[0]).toBe("mlkem768x25519-sha256"); expect(k.every((x) => (PQ_KEX as readonly string[]).includes(x))).toBe(true); }
    expect(R(SERVER)).toMatch(/^PermitRootLogin no$/m);
    expect(R(SERVER)).toMatch(/^KbdInteractiveAuthentication no$/m);
  });
  it("a classical-only peer would be refused: the files name no classical exchange and do not edit the default list", () => {
    for (const f of [CLIENT, SERVER]) {
      const kexLine = R(f).split("\n").find((l) => l.startsWith("KexAlgorithms "))!;
      expect(kexLine).not.toMatch(/curve25519|ecdh-sha2|diffie-hellman|KexAlgorithms [+^-]/);
    }
    expect(checkSshConfig(`${R(CLIENT)}KexAlgorithms curve25519-sha256\n`, "client").problems[0]).toMatch(/classical key exchange offered: curve25519-sha256/);
  });
  it("they win over Fedora's crypto-policy drop-ins (first value read wins; ours sort first) and apply to every host", () => {
    for (const f of [CLIENT, SERVER]) {
      const name = f.split("/").at(-1)!;
      for (const fedora of ["40-redhat-crypto-policies.conf", "50-redhat.conf"]) expect([name, fedora].sort()[0]).toBe(name);
      expect(R(f)).not.toMatch(/^\s*(Host|Match)\s/m);
    }
  });
  it("go-live:status checks them with the other committed SSH configurations; the image does not turn sshd on", () => {
    const files = SSH_CONFIGS.map((c) => c.file);
    expect(files).toContain(`appliance/workstation/rootfs/${CLIENT}`);
    expect(files).toContain(`appliance/workstation/rootfs/${SERVER}`);
    expect(runSteps().join("\n")).not.toMatch(/systemctl enable[^;]*\bsshd\b/);
  });
});

// Fedora's DEFAULT policy as of 12 Dec 2026 (gitlab.com/redhat-crypto/fedora-crypto-policies, policies/DEFAULT.pol).
const FEDORA_DEFAULT = {
  group: ["MLKEM768-X25519", "P256-MLKEM768", "P384-MLKEM1024", "MLKEM1024-X448", "X25519", "SECP256R1", "X448", "SECP521R1", "SECP384R1", "FFDHE-2048", "FFDHE-3072", "FFDHE-4096", "FFDHE-6144", "FFDHE-8192"],
  key_exchange: ["KEM-ECDH", "ECDHE", "RSA", "DHE", "DHE-RSA", "PSK", "DHE-PSK", "ECDHE-PSK", "RSA-PSK", "ECDHE-GSS", "DHE-GSS"],
};
/** crypto-policies(7) for a module: "+x" prepends, "x+" appends, "-x" removes, a plain list replaces. */
function applyModule(text: string, base: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, [...v]]));
  for (const raw of text.split("\n")) {
    const line = raw.replace(/#.*/, "").trim();
    if (!line) continue;
    const m = /^([a-z_@{},]+)\s*=\s*(.*)$/.exec(line);
    if (!m) throw new Error(`not a directive: ${line}`);
    const [, key, value] = m as unknown as [string, string, string];
    const vals = value.split(/\s+/).filter(Boolean);
    if (vals.every((v) => !/^[+-]|\+$/.test(v))) { out[key] = vals; continue; }
    for (const v of vals) {
      const list = (out[key] ??= []);
      if (v.startsWith("-")) out[key] = list.filter((x) => x !== v.slice(1));
      else if (v.startsWith("+")) out[key] = [v.slice(1), ...list.filter((x) => x !== v.slice(1))];
      else out[key] = [...list.filter((x) => x !== v.slice(0, -1)), v.slice(0, -1)];
    }
  }
  return out;
}

describe("TLS: the system crypto policy prefers the ML-KEM hybrids", () => {
  const PMOD = R("etc/crypto-policies/policies/modules/PURSER-PQ.pmod");
  it("PURSER-PQ puts X25519+ML-KEM-768 first, then the other hybrids, and keeps every classical group after them", () => {
    const p = applyModule(PMOD, FEDORA_DEFAULT);
    expect(p.group!.slice(0, 4)).toEqual(["MLKEM768-X25519", "P256-MLKEM768", "P384-MLKEM1024", "MLKEM1024-X448"]);
    expect([...p.group!].sort()).toEqual([...FEDORA_DEFAULT.group].sort());
    expect(p.key_exchange!.slice(0, 2)).toEqual(["KEM-ECDH", "SNTRUP"]);
    expect(p.key_exchange).toEqual(expect.arrayContaining(FEDORA_DEFAULT.key_exchange));
  });
  it("it changes order (and adds SNTRUP) only, and holds whatever order the base policy lists the groups in", () => {
    expect(new Set(PMOD.split("\n").map((l) => l.replace(/#.*/, "").trim()).filter(Boolean).map((l) => l.split("=")[0]!.trim()))).toEqual(new Set(["group", "key_exchange"]));
    const shuffled = { ...FEDORA_DEFAULT, group: ["X25519", "SECP256R1", "FFDHE-2048", "MLKEM1024-X448", "P384-MLKEM1024", "MLKEM768-X25519", "P256-MLKEM768"] };
    expect(applyModule(PMOD, shuffled).group!.slice(0, 4)).toEqual(["MLKEM768-X25519", "P256-MLKEM768", "P384-MLKEM1024", "MLKEM1024-X448"]);
    const noHybrids = { ...FEDORA_DEFAULT, group: ["X25519", "SECP256R1"] };
    expect(applyModule(PMOD, noHybrids).group![0]).toBe("MLKEM768-X25519");
  });
  it("the image sets DEFAULT:PURSER-PQ in a RUN step and checks it took; the module's name is upper case, as update-crypto-policies needs", () => {
    const run = runSteps().join("\n");
    expect(run).toMatch(/update-crypto-policies --no-reload --set DEFAULT:PURSER-PQ;/);
    expect(run).toMatch(/grep -qx "DEFAULT:PURSER-PQ" \/etc\/crypto-policies\/config;/);
    expect(run).toMatch(/common="[^"]*\bcrypto-policies-scripts\b/);
    // No comment line inside a RUN continuation (it would end the RUN early).
    const lines = readFileSync(join(WS, "Containerfile"), "utf8").split("\n");
    lines.forEach((l, i) => { if (i > 0 && lines[i - 1]!.endsWith("\\")) expect(l.trimStart().startsWith("#"), `line ${i + 1}`).toBe(false); });
  });
  it("Purser Browser offers ML-KEM (PostQuantumKeyAgreementEnabled) and no managed policy, nor the Cloud profile's, turns it off", () => {
    const pol = JSON.parse(R("etc/chromium/policies/managed/purser.json")) as Record<string, unknown>;
    expect(pol.PostQuantumKeyAgreementEnabled).toBe(true);
    expect(R("usr/lib/purser/cloud-browser/zz-purser-cloud-profile.json")).not.toMatch(/PostQuantumKeyAgreementEnabled/);
    expect(R("etc/chromium/policies/managed/zz-purser-cloud-profile.json")).not.toMatch(/PostQuantumKeyAgreementEnabled"\s*:\s*false/);
  });
});
