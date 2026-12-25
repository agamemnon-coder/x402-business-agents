// P06-029: admin SSH with a security key and a certificate that ends by itself. The certificates here are real ones,
// signed by ssh-keygen over a security key's public key; only the CA is a software key, made for the test. Refusals
// first: a certificate without an end, one for more than eight hours, a plain key, another user, something that is not
// a certificate at all; and a signing script that will not make what the machine would refuse.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkSshConfig, SSH_CONFIGS } from "../ops/go-live/sshPq.js";

const A = join(import.meta.dirname, "../appliance"), PROFILE = join(A, "mkosi.profiles/remote-admin/mkosi.extra/usr");
const conf = readFileSync(join(PROFILE, "lib/ssh/sshd_config.d/10-purser.conf"), "utf8");
const setting = (k: string) => [...conf.matchAll(new RegExp(`^${k}\\s+(.+)$`, "gm"))].map((m) => m[1]!.trim());
const have = spawnSync("sh", ["-c", "command -v ssh-keygen"], { encoding: "utf8" }).status === 0;
const dir = mkdtempSync(join(tmpdir(), "ssh-cert-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A security key's public key, as ssh-keygen -t ed25519-sk writes one: type, 32 bytes, the application. */
const str = (b: Buffer) => Buffer.concat([Buffer.from([0, 0, b.length >> 8, b.length & 255]), b]);
const SK = "sk-ssh-ed25519@openssh.com", skPub = `${SK} ${Buffer.concat([str(Buffer.from(SK)), str(Buffer.alloc(32, 7)), str(Buffer.from("ssh:"))]).toString("base64")} operator\n`;

const principals = join(dir, "principals");
writeFileSync(principals, readFileSync(join(PROFILE, "libexec/purser/purser-ssh-principals"), "utf8").replace("PATH=/usr/bin", `PATH="$PATH"`));
const ask = (...args: string[]) => spawnSync("bash", [principals, ...args], { encoding: "utf8", input: "" });

describe("P06-029: what sshd is told", () => {
  it("only a certificate over a security key, from the owner's CA security key; no list of keys on the machine", () => {
    expect(setting("PubkeyAcceptedAlgorithms")).toEqual(["sk-ssh-ed25519-cert-v01@openssh.com"]);
    expect(setting("CASignatureAlgorithms")).toEqual(["sk-ssh-ed25519@openssh.com"]);
    expect(setting("TrustedUserCAKeys")).toEqual(["/etc/purser/ssh-user-ca.pub"]);
    expect(setting("AuthorizedKeysFile")).toEqual(["none"]);
    expect(setting("AuthorizedPrincipalsCommand")).toEqual(["/usr/libexec/purser/purser-ssh-principals %u %t %k"]);
    expect(setting("PubkeyAuthOptions")).toEqual(["touch-required verify-required"]);
    expect(checkSshConfig(conf, "server").problems).toEqual([]);
  });
  it("no committed server configuration joins those two options with a comma: sshd refuses the file and does not start", () => {
    for (const f of SSH_CONFIGS) for (const l of readFileSync(join(A, "..", f.file), "utf8").split("\n").filter((x) => /^\s*PubkeyAuthOptions/i.test(x))) expect(l, f.file).not.toContain(",");
  });
});

describe("P06-029: how long a certificate may last", () => {
  it("answers no one but the operator, and nothing that is not a security key's certificate", () => {
    const b = "A".repeat(200);
    for (const a of [["root", "sk-ssh-ed25519-cert-v01@openssh.com", b], ["operator", "ssh-ed25519-cert-v01@openssh.com", b], ["operator", "sk-ssh-ed25519-cert-v01@openssh.com", b], ["operator", "sk-ssh-ed25519-cert-v01@openssh.com", "$(id)"], ["operator"], []]) {
      const r = ask(...a); expect(r.status, a.join(" ")).not.toBe(0); expect(r.stdout).toBe("");
    }
  });
  it.skipIf(!have)("eight hours at most: a longer one, or one that never ends, is not let in", () => {
    const ca = join(dir, "ca"), pub = join(dir, "sk.pub");
    expect(spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", ca]).status).toBe(0);
    const cert = (validity: string[]) => {
      writeFileSync(pub, skPub);
      const r = spawnSync("ssh-keygen", ["-q", "-s", ca, "-I", "t", "-n", "operator", ...validity, pub], { encoding: "utf8" }); expect(r.status, r.stderr).toBe(0);
      const [type, body] = readFileSync(join(dir, "sk-cert.pub"), "utf8").split(" "); return ask("operator", type!, body!);
    };
    for (const v of ["-5m:+1h", "-5m:+8h", "-10m:+8h"]) { const r = cert(["-V", v]); expect(r.stdout, v + r.stderr).toBe("operator\n"); expect(r.status).toBe(0); }
    for (const v of [[], ["-V", "-5m:+9h"], ["-V", "-5m:+52w"], ["-V", "always:forever"], ["-V", "-5m:forever"], ["-V", "always:+1h"]]) { const r = cert(v); expect(r.stdout, v.join(" ")).toBe(""); expect(r.status).not.toBe(0); }
  });
});

describe("P06-029: the signing script", () => {
  const run = (...a: string[]) => spawnSync("bash", [join(A, "scripts/ssh-certificate.sh"), ...a], { encoding: "utf8", input: "" });
  it("refuses a plain key, a certificate in a key's place, and more than eight hours", () => {
    const ca = join(dir, "ca2"), pub = join(dir, "me.pub"), plain = join(dir, "plain.pub");
    writeFileSync(ca, "x"); writeFileSync(pub, skPub); writeFileSync(plain, "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA me\n"); writeFileSync(join(dir, "me-cert.pub"), skPub);
    for (const h of ["0", "9", "24", "1h", "-1"]) expect(run(ca, pub, h).stderr, h).toContain("one to eight hours");
    expect(run(ca, plain).stderr).toContain("not a security key's public key"); expect(run(ca, join(dir, "me-cert.pub")).stderr).toContain("not a certificate");
    expect(run(join(dir, "none"), pub).status).toBe(1); expect(run().status).toBe(1);
  });
  it.skipIf(!have)("makes one the machine lets in: a terminal only, the PIN at each login, gone within the hour", () => {
    const ca = join(dir, "ca3"), pub = join(dir, "op.pub"); writeFileSync(pub, skPub);
    expect(spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", ca]).status).toBe(0);
    const r = run(ca, pub); expect(r.status, r.stderr).toBe(0);
    const shown = spawnSync("ssh-keygen", ["-L", "-f", join(dir, "op-cert.pub")], { encoding: "utf8" }).stdout;
    expect(shown).toMatch(/Principals:\s+operator\s+Critical Options:\s+verify-required\s+Extensions:\s+permit-pty\s*$/);
    const [type, body] = readFileSync(join(dir, "op-cert.pub"), "utf8").split(" "); expect(ask("operator", type!, body!).stdout).toBe("operator\n");
  });
});
