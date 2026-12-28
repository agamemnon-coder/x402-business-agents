// The notary console's `keys` command (notary/src/cli.ts) and the scripts and guides that use it. Breaks if the command
// a Linux node or the recovery notary is told to run makes no key pair, if making one can ever touch a pair that is
// there, or if the installer prints the public keys as another user than the one the key files belong to.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const FILES = ["notary-ed25519.pem", "notary-ml-dsa-65.seed"];
const read = (f: string) => readFileSync(f, "utf8");
/** The one line of a file that runs the console's keys command: what follows cli.js, as words. */
const keysArgs = (file: string) => {
  const m = [...read(file).matchAll(/cli\.js"? (keys[a-z -]*)/g)].map((x) => x[1]!.trim().split(" ")).filter((w) => w.length > 0);
  expect(m.length, file).toBeGreaterThan(0);
  return m.at(-1)!;
};

let dir = "";
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "notary-keys-")); });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); });
const cli = (...args: string[]) => spawnSync(process.execPath, ["--import", "tsx", "notary/src/cli.ts", ...args], { encoding: "utf8", env: { ...process.env, NOTARY_DATA_DIR: dir, NOTARY_KEYS_DIR: undefined } });

describe("the notary's keys command", () => {
  it("makes a pair only when asked to, once, and never touches one that is there", () => {
    expect(cli("keys").status).toBe(1);
    expect(readdirSync(dir)).toEqual([]);
    const made = cli("keys", "--create");
    expect(made).toMatchObject({ status: 0 });
    expect(readdirSync(dir).sort()).toEqual(FILES);
    for (const f of FILES) expect(statSync(join(dir, f)).mode & 0o777, f).toBe(0o600);
    const before = FILES.map((f) => read(join(dir, f)));
    const again = cli("keys", "--create");
    expect(again.status).toBe(1);
    expect(again.stdout).toMatch(/already/);
    expect(FILES.map((f) => read(join(dir, f)))).toEqual(before);
    expect(cli("keys").stdout).toBe(made.stdout);
    rmSync(join(dir, FILES[0]!));
    expect(cli("keys", "--create").status).toBe(1);
    expect(readdirSync(dir)).toEqual([FILES[1]]);
    expect(cli("keys", "--creat").status).toBe(2);
  }, 90_000);

  it.each(["node-linux/provision/notary-keys.sh", "node-linux/provision/recovery-notary-key.md"])("%s: its command makes the pair in an empty folder", (file) => {
    expect(cli(...keysArgs(file)).status).toBe(0);
    expect(readdirSync(dir).sort()).toEqual(FILES);
  }, 90_000);

  it("the installer and the guide print the keys as the service's own user, the only one the key files open for", () => {
    const user = /^User=(\S+)$/m.exec(read("notary/deploy/linux/purser-notary.service"))![1];
    for (const f of ["notary/deploy/linux/install.sh", "docs/security/approval-notary.md"]) {
      expect(read(f), f).toMatch(new RegExp(`runuser -u ${user} -- env NOTARY_DATA_DIR=/var/lib/purser-notary \\S+node"? \\S+cli\\.js"? keys\\b`));
    }
    for (const f of ["notary/deploy/linux/install.sh", "node-linux/provision/notary-keys.sh"]) execFileSync("bash", ["-n", f]);
  });
});
