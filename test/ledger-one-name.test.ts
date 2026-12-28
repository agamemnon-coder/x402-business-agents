// Every tool that opens a ledger file by itself, not through openDb, refuses one with a second name (a hard link) too
// (src/db/fileId.ts oneNameOnly): it would not see what is in the other name's write-ahead file, or would lose it.
import { existsSync, mkdtempSync, linkSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { run as ledgerBackup } from "../src/cli/ledgerBackup.js";
import { run as offsiteBackup } from "../src/cli/offsiteBackup.js";
import { generateRecipient, publicKeyFile } from "../src/crypto/pqenc/keys.js";
import { stopWorld } from "../src/ops/stopWorld.js";
import { openRunLedger } from "../src/tokenize/ledger.js";
import { planRun } from "../src/tokenize/plan.js";

/** Opens of what is no ledger in use: in memory, or a file the same code just wrote. Each with how many it has. */
const REVIEWED: Record<string, [number, string]> = {
  "src/chaos/money.ts": [1, "an image in memory"],
  "src/cli/metalInspect.ts": [1, "in memory"],
  "src/cli/recordTryAgents.ts": [1, "in memory"],
  "src/ops/artifactSecrets.ts": [1, "a buffer in memory"],
  "src/ops/backupDrill.ts": [2, "in memory, and the drill's own test ledger"],
  "src/ops/offsiteBackup.ts": [3, "a buffer in memory, and scratch files it wrote"],
  "src/ops/restoreRehearsal.ts": [3, "in memory alone; its made-up ledger is opened by openDb in a folder it makes and removes"],
  "src/redteam/moreAttacks.ts": [1, "in memory"],
  "src/relay/awxLiveOffline.ts": [1, "in memory"],
  "src/relay/local.ts": [3, "in memory"],
};
const files = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && /\.ts$/.test(e.name)).map((e) => join(e.parentPath, e.name).replaceAll("\\", "/"));

describe("a ledger file with a second name", () => {
  it("is refused by every file that opens one, or the file is on the reviewed list", () => {
    const open: string[] = [];
    for (const f of [...files("src"), ...files("scripts")]) {
      const text = readFileSync(f, "utf8").replace(/^\s*(\/\/|\*).*$/gm, "");
      const n = text.match(/new Database\(/g)?.length ?? 0;
      if (n && REVIEWED[f]?.[0] !== n && !/oneNameOnly\(/.test(text)) open.push(`${f} (${n})`);
    }
    expect(open, "call oneNameOnly(path) before it opens the file, or review it here").toEqual([]);
  });

  it("the backups and the tokenization's ledgers refuse it, and a stop that finds no run says so: nothing is signalled or written", async () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-names-"));
    try {
      const path = join(dir, "l.sqlite");
      openDb(path).close();
      linkSync(path, join(dir, "second.sqlite"));
      const before = readdirSync(dir).sort();
      const why = /has 2 names \(hard links\)/;
      const signals: unknown[] = [];
      const r = await stopWorld(path, { table: { list: () => [], signalGroup: (...a: unknown[]) => { signals.push(a); } }, host: "box", ownPgid: 1 } as never);
      expect(r).toMatchObject({ ok: false, message: expect.stringMatching(why), signalled: [] });
      expect(signals).toEqual([]);
      const said: string[] = [];
      const say = (l: string) => { said.push(l); };
      const key = join(dir, "..", `${dir.split("/").pop()}-key`);
      try {
        expect(await ledgerBackup(["keygen", "--out", key], say, say, {})).toBe(0);
        expect(await ledgerBackup(["seal", "--db", path, "--out", join(dir, "x.sealed")], say, say, { PURSER_LEDGER_KEY_FILE: key })).toBe(1);
        expect(said.at(-1)).toMatch(why);
        expect(said.at(-1)).toMatch(/refused: no backup was made/);
        writeFileSync(`${key}-far.pub`, publicKeyFile(generateRecipient()));
        const far = join(dir, "..", `${dir.split("/").pop()}-far`);
        expect(await offsiteBackup(["ledger", "--to", `${key}-far.pub`, "--db", path, "--dest", `dir:${far}`], say, say, {}), said.at(-1)).toBe(1);
        expect(said.at(-1)).toMatch(why);
        expect(said.at(-1)).toMatch(/refused: no backup was made/);
        expect(existsSync(far)).toBe(false);
      } finally { for (const x of ["", "-far.pub"]) rmSync(`${key}${x}`, { force: true }); }
      expect(() => openRunLedger(path)).toThrow(why);
      expect(() => planRun({ sourceDb: path } as never)).toThrow(why);
      expect(readdirSync(dir).sort()).toEqual(before);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});
