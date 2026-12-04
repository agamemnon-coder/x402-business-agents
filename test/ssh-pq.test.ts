// Admin SSH, post-quantum key exchange only (ops/go-live/sshPq.ts; docs/security/post-quantum.md, "Admin SSH"): every
// committed SSH configuration for Purser's machines offers only mlkem768x25519-sha256 and sntrup761x25519-sha512, takes
// keys only, and the appliance keeps sshd off by default; go-live:status says so, and says wrong when one regresses.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { APPLIANCE_PRESET, checkSshConfig, PQ_KEX, SSH_CONFIGS, sshPqFindings } from "../ops/go-live/sshPq.js";
import { goLiveStatus } from "../ops/go-live/status.js";

const ROOT = process.cwd();
const made: string[] = [];
afterEach(() => { for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const copyRoot = () => {
  const r = mkdtempSync(join(tmpdir(), "ssh-pq-"));
  made.push(r);
  for (const c of [...SSH_CONFIGS.map((x) => x.file), APPLIANCE_PRESET]) cpSync(join(ROOT, c), join(r, c), { recursive: true });
  return r;
};
const noNetwork = () => { throw new Error("the network was used"); };

describe("admin SSH: post-quantum key exchange only", () => {
  it("every committed configuration offers only the hybrid exchanges, keys only, and the appliance keeps sshd off", () => {
    const f = sshPqFindings(ROOT);
    for (const c of f.configs) expect({ file: c.file, problems: c.problems }).toEqual({ file: c.file, problems: [] });
    for (const c of f.configs) expect(c.kex[0]).toBe("mlkem768x25519-sha256");
    expect(f.applianceOffByDefault).toBe(true);
  });

  it("refuses a classical exchange, an edited default list, no KexAlgorithms at all, and passwords", () => {
    expect(checkSshConfig("KexAlgorithms mlkem768x25519-sha256,curve25519-sha256\nPasswordAuthentication no\nAuthenticationMethods publickey\n", "server").problems).toEqual(["classical key exchange offered: curve25519-sha256"]);
    expect(checkSshConfig("KexAlgorithms +mlkem768x25519-sha256\n", "client").problems[0]).toMatch(/edits the default list/);
    expect(checkSshConfig("Host x\n  HostName y\n", "client").problems[0]).toMatch(/no KexAlgorithms/);
    expect(checkSshConfig(`KexAlgorithms ${PQ_KEX[0]}\nPasswordAuthentication yes\nAuthenticationMethods publickey\n`, "server").problems).toEqual(["PasswordAuthentication is not no"]);
    // A comment that names a classical exchange is not an offer.
    expect(checkSshConfig(`# curve25519-sha256 is not offered\nKexAlgorithms ${PQ_KEX.join(",")}\n`, "client").problems).toEqual([]);
  });

  it("go-live:status: staged with the committed files, wrong when one regresses or the appliance turns sshd on", async () => {
    const r = copyRoot();
    const layer = async () => (await goLiveStatus({ root: r, offline: true, env: {}, fetch: noNetwork })).find((l) => l.id === "ssh-pq")!;
    expect((await layer()).state).toBe("staged");
    const n1 = join(r, "ops/go-live/ssh/n1-sshd_config");
    writeFileSync(n1, readFileSync(n1, "utf8").replace("KexAlgorithms mlkem768x25519-sha256,", "KexAlgorithms mlkem768x25519-sha256,curve25519-sha256,"));
    expect(await layer()).toMatchObject({ state: "wrong", detail: expect.stringMatching(/n1-sshd_config: classical key exchange offered: curve25519-sha256/) });
    cpSync(join(ROOT, "ops/go-live/ssh/n1-sshd_config"), n1);
    writeFileSync(join(r, APPLIANCE_PRESET), readFileSync(join(r, APPLIANCE_PRESET), "utf8").replace("disable sshd.service", "enable sshd.service"));
    expect((await layer()).state).toBe("wrong");
  });
});
