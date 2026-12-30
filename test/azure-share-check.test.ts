// The check that decides whether ledgers may lie on Azure's file share (infra/azure/setup/shareCheck.ts), run here on this
// machine's own disk: as two processes that find each other through the folder, as its two containers do; and on a disk that
// loses commits or locks, which it has to refuse. What it says about the real share only the real share can show.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { giveFolder } from "../infra/azure/setup/serverFolder.js";

const root = mkdtempSync(join(tmpdir(), "purser-share-check-"));
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
let n = 0;
const share = (): string => { const d = join(root, `s${++n}`); mkdirSync(d); return d; };
type Line = { event: string; part: string; ok?: boolean; passed?: boolean; why?: string; machines?: number };
function run(args: string[], env: Record<string, string> = {}): Promise<{ code: number | null; lines: Line[] }> {
  const p = spawn(process.execPath, ["--import", "tsx", "--import", "./cloud/node-host/register.ts", "--require", resolve("test/support/shareCheckFaults.cjs"), "infra/azure/setup/shareCheck.ts", ...args],
    { env: { ...process.env, CHECK_ROUNDS: "2", CHECK_FROZEN: "2", CHECK_LEASE_MS: "2000", CHECK_PATIENCE_MS: "90000", ...env }, stdio: ["ignore", "pipe", "inherit"] });
  let out = "";
  p.stdout.on("data", (b: Buffer) => { out += b.toString(); });
  return new Promise((ok) => { p.on("close", (code) => { ok({ code, lines: out.split("\n").filter((l) => l.includes("\"share_check\"")).map((l) => JSON.parse(l) as Line) }); }); });
}

describe("the check of the file share", { timeout: 240_000 }, () => {
  it("two processes pass every part together, and on one machine that is not enough: exit 3, and the server gets no folder", async () => {
    const dir = share(), both = await Promise.all([run([dir]), run([dir])]);
    const parts = both.flatMap((b) => b.lines).filter((l) => l.ok).map((l) => l.part).sort();
    expect(parts, JSON.stringify(both)).toEqual(["commits", "copy_call", "copy_call", "lease", "lock", "mount", "payment", "sent"]);
    expect(both.map((b) => [b.code, b.lines.at(-1)])).toEqual(both.map(() => [3, expect.objectContaining({ part: "verdict", passed: true, machines: 1 })]));
    expect(existsSync(join(dir, "purser"))).toBe(false);
  });

  it.each([["lost", "commits are gone after a kill"], ["unsent", "nothing of a ledger had left the machine that wrote it"], ["no-lock", "the ledger was not refused as held by another: it opened"]])("a share with the fault %s is refused, and says at what", async (fault, why) => {
    const dir = share(), { code, lines } = await run([dir, "--alone"], { SHARE_FAULT: fault });
    expect(code).toBe(1);
    const said = lines.filter((l) => l.part === "verdict");
    expect(said.map((l) => l.passed)).toEqual([false, false]);
    expect(said.map((l) => l.why).join()).toContain(why);
    expect(readdirSync(dir)).toEqual(["run-alone"]);
  });

  it("a ledger the other machine reads only in part is refused, with what is wrong in its bytes and whether that passes", async () => {
    const { code, lines } = await run([share(), "--alone"], { SHARE_FAULT: "short" });
    expect(code).toBe(1);
    const read = lines.find((l) => l.part === "read") as unknown as Record<string, unknown>;
    expect(read).toMatchObject({ ok: false, at: "before", code: "SQLITE_CORRUPT", bytes: 1_048_576, why: expect.stringContaining("it is damaged") });
    expect(Number(read.bytes_on_share)).toBeGreaterThan(1_048_576); expect(read.bytes_by_header).toBe(read.bytes_on_share);
    expect(lines.filter((l) => l.part === "read_again").map((l) => l.ok)).toEqual([false, false]);
    expect(lines.filter((l) => l.part === "verdict").map((l) => l.passed)).toEqual([false, false]); expect(lines.map((l) => l.part)).not.toContain("payment");
  });

  it("a fault of the system's call that copies a folder is told, and is not the share's: the server never copies a ledger so", async () => {
    const { code, lines } = await run([share(), "--alone"], { SHARE_FAULT: "short-call" });
    expect([code, lines.filter((l) => l.part === "copy_call").map((l) => l.ok), lines.some((l) => l.part === "payment" && l.ok)]).toEqual([0, [false, false], true]);
  });

  it("a kill alone would not have found a commit that never left the machine: that part passes, and the frozen one does not", async () => {
    const { code, lines } = await run([share(), "--alone"], { SHARE_FAULT: "unsent" });
    expect([code, lines.filter((l) => l.ok).map((l) => l.part)]).toEqual([1, ["mount", "commits"]]);
  });

  it("the server's folder: made when it is not there, given to the server when the platform made it empty, and left alone when it holds anything", () => {
    const dir = share(), me = process.getuid!(), given: string[] = [], server = { uid: me + 1, gid: 7 };
    const own = (path: string, uid: number, gid: number) => { given.push(`${path.slice(dir.length)} ${uid - me} ${gid}`); };
    giveFolder(join(dir, "new"), server, own);
    mkdirSync(join(dir, "platform"), { mode: 0o755 });
    giveFolder(join(dir, "platform"), server, own);
    expect(given).toEqual(["/new 1 7", "/platform 1 7"]);
    expect(statSync(join(dir, "platform")).mode & 0o777).toBe(0o700);
    mkdirSync(join(dir, "data/ledgers"), { recursive: true });
    giveFolder(join(dir, "data"), server, own);
    giveFolder(join(dir, "new"), { uid: me, gid: 7 }, own);
    expect(given).toHaveLength(2);
  });

  it("a folder that is not on the share is refused before anything else", async () => {
    const { code, lines } = await run([share(), "--alone"], { CHECK_EXPECTS_NFS: "yes" });
    expect([code, lines.filter((l) => l.ok)]).toEqual([1, []]);
    expect(lines.map((l) => l.why).join()).toMatch(/it is mounted as \w+, not as nfs4/);
  });

  it("a share that gives up on a write, or keeps its locks to one machine, is refused, and it says how it was mounted", async () => {
    const at = share(), mounts = join(at, "..", `mounts-${process.pid}`);
    for (const [options, why] of [["rw,vers=4.1,soft,addr=10.0.1.4", "it is mounted soft: a write that is not answered in time is given up (rw,vers=4.1,soft)"], ["rw,softerr", "is given up (rw,softerr)"], ["rw,hard,local_lock=all", "its locks are kept on this machine only (rw,hard,local_lock=all)"]] as const) {
      writeFileSync(mounts, `overlay / overlay rw 0 0\nacct.file.invalid:/x ${at} nfs4 ${options} 0 0\n`);
      const { code, lines } = await run([at, "--alone"], { CHECK_EXPECTS_NFS: "yes", CHECK_MOUNTS: mounts });
      expect([options, code, lines.some((l) => String(l.why).includes(why)), lines.filter((l) => l.ok)]).toEqual([options, 1, true, []]);
      expect(JSON.stringify(lines)).not.toMatch(/10\.0\.1\.4|acct/);
    }
    // One mounted as it is asked for goes on to the next part.
    writeFileSync(mounts, `acct.file.invalid:/x ${at} nfs4 rw,vers=4.1,hard,noresvport,local_lock=none 0 0\n`);
    expect((await run([at, "--alone"], { CHECK_EXPECTS_NFS: "yes", CHECK_MOUNTS: mounts })).lines.find((l) => l.part === "mount")).toMatchObject({ ok: true, type: "nfs4" });
  }, 120_000);

  it("the server and every job ask Azure for the same mount: one that waits", () => {
    const shared = readFileSync("infra/azure/shared.bicep", "utf8"), of = (f: string) => readFileSync(`infra/azure/${f}.bicep`, "utf8");
    expect(/var ledgerVolumes = (.*)/.exec(shared)![1]).toBe("[{ name: 'ledgers', storageType: 'NfsAzureFile', storageName: 'ledgers', mountOptions: 'vers=4.1,hard,noresvport' }]");
    for (const f of ["app", "jobs"]) { expect([f, of(f).includes("NfsAzureFile"), (of(f).match(/^ +volumes: (?!ledgerVolumes$)/gm) ?? []).length]).toEqual([f, false, 0]); expect(of(f)).toContain("volumes: ledgerVolumes"); }
  });
});
