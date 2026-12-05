// Sealed off-site backups, their restore, D1 point-in-time restore and the restart plan's checks (src/ops/offsiteBackup.ts,
// src/cli/offsiteBackup.ts, cloud/scripts/d1TimeTravel.ts, src/ops/restartCheck.ts; controls B2 and B3). Refusals first:
// no second location, a destination in the repository or not https, a backup that does not open as itself, a database
// whose chain breaks, a restore over a file, a production D1 restored without its name repeated. Then the round trips.
import Database from "better-sqlite3";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { bookmarkOf, checkPoint, drill, restore, TimeTravelRefused, type Exec } from "../cloud/scripts/d1TimeTravel.js";
import { audit } from "../src/audit/log.js";
import { run as cli } from "../src/cli/offsiteBackup.js";
import { generateRecipient, publicKeyFile, secretKeyFile } from "../src/crypto/pqenc/keys.js";
import { openDb } from "../src/db/open.js";
import { BackupRefused, compareFacts, destinationFrom, dirDestination, fetchBackup, httpDestination, loadSql, makeBackup, openBackup, pushBackup, restoreInto, sqlDump } from "../src/ops/offsiteBackup.js";
import { restartCheck } from "../src/ops/restartCheck.js";

const dir = mkdtempSync(join(tmpdir(), "offsite-backup-test-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const owner = generateRecipient();
const other = generateRecipient();
const NOW = new Date("2026-12-05T09:00:00Z");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

function ledgerBytes(rows = 4): Uint8Array {
  const db = openDb(":memory:");
  for (let i = 0; i < rows; i++) audit(db, "system", "reconcile.done", null, { n: String(i) }, NOW);
  const b = new Uint8Array(db.serialize());
  db.close();
  return b;
}

describe("refused", () => {
  it("no second location, or one in the repository, not https, or with a password in it", () => {
    expect(() => destinationFrom(undefined, {}, fetch)).toThrow(/no second location/);
    expect(() => dirDestination(join(process.cwd(), "docs"))).toThrow(/inside a git working tree/);
    expect(() => destinationFrom("http://backups.example.test/x", {}, fetch)).toThrow(/not https/);
    expect(() => httpDestination("https://u:p@backups.example.test/x", null, fetch)).toThrow(/user name or password/);
  });

  it("a ledger whose audit chain breaks is not backed up as if whole", async () => {
    const db = openDb(":memory:");
    audit(db, "system", "reconcile.done", null, { n: "1" }, NOW);
    audit(db, "system", "reconcile.done", null, { n: "2" }, NOW);
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET payload_json = ? WHERE seq = 1").run(JSON.stringify({ n: "9" }));
    const bytes = new Uint8Array(db.serialize());
    db.close();
    await expect(makeBackup("runner-ledger", "runner", bytes, owner, NOW)).rejects.toThrow(/audit chain breaks at row 1/);
  });

  it("SQL that reaches outside the database, or is not a Purser Cloud database", async () => {
    expect(() => loadSql("ATTACH DATABASE '/tmp/x' AS x;")).toThrow(BackupRefused);
    expect(() => loadSql("CREATE TABLE t (a);\nVACUUM INTO '/tmp/y';")).toThrow(BackupRefused);
    await expect(makeBackup("d1", "purser-drill", new TextEncoder().encode("CREATE TABLE t (a);"), owner, NOW)).rejects.toThrow(/not a Purser Cloud database/);
  });

  it("a backup that does not open as itself: a changed byte (even re-indexed), another key, kind or source", async () => {
    const { backup: b } = await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, NOW);
    const index = new TextEncoder().encode(JSON.stringify(b.index));
    const files = { index, data: b.data, manifest: b.manifest };
    const flipped = new Uint8Array(b.data); flipped[flipped.length - 3]! ^= 1;
    expect(() => openBackup({ ...files, data: flipped }, owner, { kind: "runner-ledger", source: "runner" })).toThrow(/SHA-256 is not the index's/);
    // The index rewritten to match the changed bytes: the envelope's own authentication refuses it.
    const reindexed = new TextEncoder().encode(JSON.stringify({ ...b.index, data_sha256: sha(flipped) }));
    expect(() => openBackup({ index: reindexed, data: flipped, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner" })).toThrow(/does not open as this backup/);
    expect(() => openBackup(files, other, { kind: "runner-ledger", source: "runner" })).toThrow(/another key/);
    expect(() => openBackup(files, owner, { kind: "d1", source: "runner" })).toThrow(/runner-ledger backup, not d1/);
    // The kid of the other key in the index: then the envelope itself refuses.
    const otherKid = new TextEncoder().encode(JSON.stringify({ ...b.index, recipient_kid: other.kid }));
    expect(() => openBackup({ ...files, index: otherKid }, other, { kind: "runner-ledger", source: "runner" })).toThrow(/does not open as this backup/);
  });

  it("restored rows or chains that are not the manifest's, and a restore over a file that exists", async () => {
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(3), owner, NOW);
    const facts = { tables: { ...manifest.tables, audit_log: 2 }, chains: manifest.chains };
    expect(compareFacts(manifest, facts)).toMatch(/table audit_log: 2 rows restored, the manifest says 3/);
    expect(compareFacts(manifest, { ...manifest, tables: { ...manifest.tables, extra: 0 } })).toMatch(/not in the manifest/);
    const taken = join(dir, "taken.sqlite");
    writeFileSync(taken, "x");
    const { plaintext } = openBackup({ index: new TextEncoder().encode(JSON.stringify(b.index)), data: b.data, manifest: b.manifest }, owner, { kind: "runner-ledger", source: "runner" });
    await expect(restoreInto("runner-ledger", plaintext, manifest, taken)).rejects.toThrow(/never writes over/);
  });

  it("a destination that gives back other bytes: the push does not count", async () => {
    const store = new Map<string, Uint8Array>();
    const lying = httpDestination("https://backups.example.test/purser", "tk", async (url, init) => {
      if (init.method === "PUT") { store.set(url, new Uint8Array(await (init.body as Blob).arrayBuffer())); return new Response(null, { status: 201 }); }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200 });
    });
    const { backup: b } = await makeBackup("runner-ledger", "runner", ledgerBytes(), owner, NOW);
    await expect(pushBackup(lying, b)).rejects.toThrow(/read back .* is not what was sent/);
  });
});

describe("round trips", () => {
  it("an https destination: PUT with the token and If-None-Match, GET back; the runner's ledger restored and checked", async () => {
    const store = new Map<string, Uint8Array>();
    const seen: { method: string; auth: string | null; inm: string | null }[] = [];
    const dest = httpDestination("https://backups.example.test/purser/", "tk_dest", async (url, init) => {
      const h = new Headers(init.headers);
      seen.push({ method: String(init.method), auth: h.get("authorization"), inm: h.get("if-none-match") });
      if (init.method === "PUT") { store.set(url, new Uint8Array(await (init.body as Blob).arrayBuffer())); return new Response(null, { status: 201 }); }
      const b = store.get(url);
      return b ? new Response(new Uint8Array(b), { status: 200 }) : new Response("no", { status: 404 });
    });
    const { backup: b, manifest } = await makeBackup("runner-ledger", "runner", ledgerBytes(5), owner, NOW);
    await pushBackup(dest, b);
    expect([...store.keys()].every((k) => k.startsWith("https://backups.example.test/purser/runner-ledger-runner-"))).toBe(true);
    expect(seen.filter((s) => s.method === "PUT").every((s) => s.auth === "Bearer tk_dest" && s.inm === "*")).toBe(true);
    const { plaintext } = openBackup(await fetchBackup(dest, b.name), owner, { kind: "runner-ledger", source: "runner" });
    const facts = await restoreInto("runner-ledger", plaintext, manifest, join(dir, "restored-ledger.sqlite"));
    expect(facts.tables.audit_log).toBe(5);
    // The index, which the destination can read, names no table or count.
    const index = new TextDecoder().decode(store.get([...store.keys()].find((k) => k.endsWith(".index.json"))!)!);
    expect(index).not.toMatch(/audit_log|tables|chains/);
  });

  it("the CLI: refuses without a second location (1), then backs up and restores a ledger through a directory (0)", async () => {
    const out: string[] = [], err: string[] = [];
    const keys = join(dir, "keys");
    (await import("node:fs")).mkdirSync(keys, { recursive: true, mode: 0o700 });
    writeFileSync(join(keys, "owner.pub"), publicKeyFile(owner));
    writeFileSync(join(keys, "owner.key"), secretKeyFile(owner), { mode: 0o600 });
    const ledger = join(dir, "cli-ledger.sqlite");
    const db = openDb(ledger); audit(db, "system", "reconcile.done", null, { n: "1" }, NOW); db.close();
    expect(await cli([], out.push.bind(out), err.push.bind(err), {})).toBe(2);
    expect(await cli(["ledger", "--to", join(keys, "owner.pub"), "--db", ledger], out.push.bind(out), err.push.bind(err), {})).toBe(1);
    expect(err.at(-1)).toContain("no second location");
    const dest = `dir:${join(dir, "offsite")}`;
    expect(await cli(["ledger", "--to", join(keys, "owner.pub"), "--db", ledger, "--dest", dest], out.push.bind(out), err.push.bind(err), {})).toBe(0);
    const name = out.at(-1)!.split(/\s+/)[0]!;
    expect(await cli(["restore", "--kind", "ledger", "--name", name, "--key", join(keys, "owner.key"), "--scratch", join(dir, "cli-restored.sqlite"), "--dest", dest], out.push.bind(out), err.push.bind(err), {})).toBe(0);
    expect(out.at(-1)).toContain("every hash chain as the manifest says");
  });

  it("a D1 export: two companies' chains survive the dump, the seal and the restore", async () => {
    const db = new Database(":memory:");
    db.exec(readFileSync("cloud/migrations/0001_init.sql", "utf8"));
    const { runBackupDrill } = await import("../src/ops/backupDrill.js");
    expect(sqlDump(db)).toMatch(/^PRAGMA defer_foreign_keys=TRUE;\nCREATE TABLE/);
    db.close();
    const res = await runBackupDrill();
    expect(res.steps.filter((s) => !s.pass)).toEqual([]);
    expect(res.steps.map((s) => s.id)).toEqual(expect.arrayContaining(["d1.restored", "ledger.restored", "ledger.restart_check", "refuse.broken_chain"]));
  });
});

describe("the restart plan's checks (B2)", () => {
  it("not ready when the chain breaks; ready and naming the last step and the interrupted steps otherwise", () => {
    const db = openDb(":memory:");
    audit(db, "system", "reconcile.done", null, { n: "1" }, NOW);
    db.prepare("INSERT INTO money_steps (action_id, n, step, key, status, detail_json, updated_at) VALUES ('a1', 1, 'payout', 'k1', 'STARTED', NULL, ?)").run(NOW.toISOString());
    const ok = restartCheck(db, NOW);
    expect(ok).toMatchObject({ ready: true, last_step: { seq: 1, event: "reconcile.done" }, interrupted: [{ action_id: "a1", step: "payout", key: "k1" }] });
    db.exec("DROP TRIGGER audit_log_no_update");
    db.prepare("UPDATE audit_log SET event = 'x' WHERE seq = 1").run();
    const bad = restartCheck(db, NOW);
    expect(bad.ready).toBe(false);
    expect(bad.problems[0]).toMatch(/audit chain breaks at row 1/);
  });
});

describe("D1 point-in-time restore (Time Travel)", () => {
  const BM = "00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683";
  const fakeExec = (log: string[][]): Exec => async (args) => { log.push([...args]); return { code: 0, stdout: args[2] === "info" ? JSON.stringify({ bookmark: BM }) : args.includes("SELECT") || args.some((a) => a.startsWith("SELECT")) ? '[{"results":[{"n":1}]}]' : "{}", stderr: "" }; };

  it("refuses a time in the future, outside the window, both or neither of a time and a bookmark, a malformed bookmark", () => {
    expect(() => checkPoint({ timestamp: "2026-12-06T00:00:00Z" }, NOW)).toThrow(/future/);
    expect(() => checkPoint({ timestamp: "2026-11-01T00:00:00Z" }, NOW)).toThrow(/30-day/);
    expect(() => checkPoint({ timestamp: "2026-11-20T00:00:00Z" }, NOW, 7)).toThrow(/7-day/);
    expect(() => checkPoint({}, NOW)).toThrow(/exactly one/);
    expect(() => checkPoint({ timestamp: "2026-12-05T08:00:00Z", bookmark: BM }, NOW)).toThrow(/exactly one/);
    expect(() => checkPoint({ bookmark: "x; rm -rf" }, NOW)).toThrow(/not a D1 bookmark/);
    expect(checkPoint({ timestamp: "2026-12-05T08:30:00Z" }, NOW)).toEqual({ flag: "--timestamp", value: "2026-12-05T08:30:00.000Z" });
  });

  it("refuses a production database without its name repeated, before wrangler runs", async () => {
    const log: string[][] = [];
    for (const db of ["purser-cloud", "purser-try"]) {
      await expect(restore(fakeExec(log), { database: db, timestamp: "2026-12-05T08:30:00Z", now: NOW })).rejects.toThrow(TimeTravelRefused);
      await expect(restore(fakeExec(log), { database: db, timestamp: "2026-12-05T08:30:00Z", confirm: "purser-drill", now: NOW })).rejects.toThrow(/--confirm/);
    }
    expect(log).toEqual([]);
    await expect(drill(fakeExec(log), "purser-cloud")).rejects.toThrow(/scratch database only/);
    await expect(restore(fakeExec(log), { database: "Bad Name", bookmark: BM, now: NOW })).rejects.toThrow(/--database/);
    expect(log).toEqual([]);
  });

  it("reads the undo bookmark first, then restores; the drill writes a marker, restores and finds it gone", async () => {
    const log: string[][] = [];
    const r = await restore(fakeExec(log), { database: "purser-try", timestamp: "2026-12-05T08:30:00Z", confirm: "purser-try", now: NOW });
    expect(r.undo_bookmark).toBe(BM);
    expect(log.map((a) => a.slice(0, 3).join(" "))).toEqual(["d1 time-travel info", "d1 time-travel restore"]);
    expect(log[1]).toEqual(["d1", "time-travel", "restore", "purser-try", "--timestamp", "2026-12-05T08:30:00.000Z", "--json", "-c", "cloud/wrangler.try.jsonc"]);
    let n = 0;
    const exec: Exec = async (args) => {
      if (args[2] === "info") return { code: 0, stdout: JSON.stringify({ bookmark: BM }), stderr: "" };
      if (args.some((a) => a.startsWith("SELECT"))) return { code: 0, stdout: `[{"results":[{"n":${n++ === 0 ? 1 : 0}}]}]`, stderr: "" };
      return { code: 0, stdout: "{}", stderr: "" };
    };
    const d = await drill(exec, "purser-drill", () => NOW);
    expect(d).toMatchObject({ database: "purser-drill", bookmark_before: BM, marker_seen_after_write: true, marker_gone_after_restore: true, pass: true });
    expect(bookmarkOf(`Current bookmark is ${BM}`)).toBe(BM);
    expect(() => bookmarkOf("nothing here")).toThrow(/no bookmark/);
  });
});

describe("the record", () => {
  it("docs/evidence/backup-drill.json: every step passed, on test data, with what it did not cover", () => {
    const r = JSON.parse(readFileSync("docs/evidence/backup-drill.json", "utf8")) as { format: string; pass: boolean; steps: { id: string; pass: boolean }[]; not_in_this_drill: string[] };
    expect(r.format).toBe("purser-backup-drill/v1");
    expect(r.pass).toBe(true);
    expect(r.steps.length).toBeGreaterThanOrEqual(15);
    expect(r.steps.every((s) => s.pass)).toBe(true);
    expect(r.not_in_this_drill.join(" ")).toContain("D1 Time Travel");
    expect(readFileSync("docs/evidence/backup-drill.md", "utf8")).toContain(`**PASS: ${r.steps.length} of ${r.steps.length} steps passed.**`);
  });
});
