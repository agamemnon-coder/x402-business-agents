// The check that decides whether ledgers may lie on Azure's file share (infra/azure/setup/shareCheck.ts), run here on this
// machine's own disk: as two processes that find each other through the folder, as its two containers do; and on a disk that
// loses commits or locks, which it has to refuse. What it says about the real share only the real share can show.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const root = mkdtempSync(join(tmpdir(), "purser-share-check-"));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
let n = 0;
const share = (): string => { const d = join(root, `s${++n}`); mkdirSync(d); return d; };
type Line = { event: string; part: string; ok?: boolean; passed?: boolean; why?: string; machines?: number };
function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; lines: Line[] }> {
  const p = spawn(process.execPath, ["--import", "tsx", "--import", "./cloud/node-host/register.ts", "--require", resolve("test/support/shareCheckFaults.cjs"), "infra/azure/setup/shareCheck.ts", ...args],
    { env: { ...process.env, CHECK_ROUNDS: "1", CHECK_LEASE_MS: "2000", CHECK_PATIENCE_MS: "90000", ...env }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  p.stdout.on("data", (b: Buffer) => { out += b.toString(); });
  return new Promise((ok) => { p.on("close", (code) => { ok({ code, lines: out.split("\n").filter((l) => l.includes("\"share_check\"")).map((l) => JSON.parse(l) as Line) }); }); });
}

describe("the check of the file share", { timeout: 240_000 }, () => {
  it("two processes pass every part together, and on one machine that is not enough: exit 3, and the server gets no folder", async () => {
    const dir = share(), both = await Promise.all([run([dir]), run([dir])]);
    const parts = both.flatMap((b) => b.lines).filter((l) => l.ok).map((l) => l.part).sort();
    expect(parts, JSON.stringify(both)).toEqual(["commits", "commits_read_by_the_other", "lease", "lock", "mount", "payment"]);
    expect(both.map((b) => [b.code, b.lines.at(-1)])).toEqual(both.map(() => [3, expect.objectContaining({ part: "verdict", passed: true, machines: 1 })]));
    expect(existsSync(join(dir, "purser"))).toBe(false);
  });

  it.each([["lost", "commits are gone after a kill"], ["no-lock", "the ledger was not refused as held by another: it opened"]])("a share with the fault %s is refused, and says at what", async (fault, why) => {
    const dir = share(), { code, lines } = await run([dir, "--alone"], { SHARE_FAULT: fault });
    expect(code).toBe(1);
    const said = lines.filter((l) => l.part === "verdict");
    expect(said.map((l) => l.passed)).toEqual([false, false]);
    expect(said.map((l) => l.why).join()).toContain(why);
    expect(readdirSync(dir)).toEqual(["run-alone"]);
  });

  it("a folder that is not on the share is refused before anything else", async () => {
    const { code, lines } = await run([share(), "--alone"], { CHECK_EXPECTS_NFS: "yes" });
    expect([code, lines.filter((l) => l.ok)]).toEqual([1, []]);
    expect(lines.map((l) => l.why).join()).toMatch(/it is mounted as \w+, not as nfs4/);
  });
});
