// The disk commands of "Your key" (appliance/workstation/src/key/tools.ts, run.ts) with the real cryptsetup and
// systemd-cryptenroll, on a LUKS2 image that is an ordinary file in a temporary directory: never a device. Skipped
// where the two programs are not there. No key takes part: that needs hardware (YOUR-KEY.md, the check list).
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { hostRunner } from "../appliance/workstation/src/key/run.js";
import { keyTools } from "../appliance/workstation/src/key/tools.js";

const has = (c: string) => spawnSync(c, ["--version"]).status === 0;
const dir = mkdtempSync(join(tmpdir(), "purser-key-disk-")), img = join(dir, "disk.img"), pw = "the long disk password";
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const ready = has("cryptsetup") && has("systemd-cryptenroll") && (() => {
  writeFileSync(img, Buffer.alloc(20 << 20)); writeFileSync(join(dir, "pw"), pw);
  return spawnSync("cryptsetup", ["luksFormat", "-q", "--type", "luks2", "--pbkdf", "pbkdf2", "--pbkdf-force-iterations", "1000", img, join(dir, "pw")]).status === 0;
})();

describe.skipIf(!ready)("a real LUKS2 image in a file", () => {
  const t = keyTools(hostRunner(join(dir, "run")));
  it("a wrong password makes no paper key and changes no slot", async () => {
    expect(await t.slots(img)).toEqual([{ slot: 0, type: "password" }]);
    expect(await t.opens(img, null, "wrong")).toBe(false); expect(await t.addPaper(img, "wrong")).toBeNull(); expect(await t.slots(img)).toHaveLength(1);
  });
  it("a paper key opens its own slot only, the password is not taken for one, and nothing secret is left behind", async () => {
    const paper = await t.addPaper(img, pw); expect(paper).toMatch(/^([cbdefghijklnrtuv]{8}-){7}[cbdefghijklnrtuv]{8}$/);
    expect(await t.slots(img)).toEqual([{ slot: 0, type: "password" }, { slot: 1, type: "recovery" }]);
    expect([await t.opens(img, 1, paper!), await t.opens(img, 1, pw), await t.opens(img, 0, pw), await t.opens(img, 0, paper!)]).toEqual([true, false, true, false]);
    expect(readdirSync(join(dir, "run"))).toEqual([]);
    expect(await t.diskCreds(img)).toEqual([]);
  });
  it("taking one slot off leaves the other", async () => { expect(await t.wipe(img, 1)).toBe(true); expect(await t.slots(img)).toEqual([{ slot: 0, type: "password" }]); });
});
describe("the runner", () => {
  const run = hostRunner(join(dir, "run"));
  it("kills a program that asks a second time after a refusal, before it can send anything again", async () => {
    const r = await run(["sh", "-c", "read a; echo 'PIN incorrect, please try again.' >&2; read b; echo second"], { stdin: "1\n", killOn: /PIN incorrect/ });
    expect(r.out).toBe(""); expect(r.code).not.toBe(0);
  });
  it("gives no terminal and no environment of its own; a program that is not there is a refusal", async () => {
    process.env.PURSER_TEST_LEAK = "x"; const r = await run(["sh", "-c", "env; (: </dev/tty) 2>/dev/null && echo tty"]); delete process.env.PURSER_TEST_LEAK;
    expect(r.out).not.toMatch(/PURSER_TEST_LEAK|^tty$/m); expect((await run(["purser-no-such-program"])).code).toBe(127);
  });
});
