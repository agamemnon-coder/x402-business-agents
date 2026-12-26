// Copies the destination cannot overwrite, tried and not assumed (P15-024; src/ops/offsiteBackup.ts lockOf, retention
// headers; src/ops/backupFreshness.ts): of a destination that locks, one that does not and one that says it does and lies,
// only the first counts as locked; and an alarm once the last good copy is older than planned. No real network.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { run as cli } from "../src/cli/offsiteBackup.js";
import { generateRecipient, publicKeyFile } from "../src/crypto/pqenc/keys.js";
import { openDb } from "../src/db/open.js";
import { copyTooOld, noteCopy, statusFile } from "../src/ops/backupFreshness.js";
import { health } from "../src/ops/health.js";
import { BackupRefused, dirDestination, httpDestination, lockOf, retentionFrom, type Fetch } from "../src/ops/offsiteBackup.js";

const NOW = new Date("2026-12-26T03:00:00Z"), BASE = "https://backups.example.test/purser";
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "purser-lock-")); });
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

type Kind = "locks" | "versions" | "open" | "lies about replacing" | "lies about deleting" | "claims a version it does not keep";
/** A bucket of each kind: what it answers, and what it keeps. */
function bucket(kind: Kind) {
  const now = new Map<string, Buffer>(), versions = new Map<string, Buffer>(), seen: { method: string; headers: Headers; url: string }[] = [];
  let n = 0;
  const fetchFn: Fetch = async (url, init) => {
    const u = new URL(url), key = u.pathname, version = u.searchParams.get("versionId"), headers = new Headers(init.headers), locked = kind === "locks" || kind === "versions";
    seen.push({ method: String(init.method), headers, url });
    if (init.method === "PUT") {
      const body = Buffer.from(await (init.body as Blob).arrayBuffer());
      if (now.has(key)) {
        if (kind === "locks") return new Response("AccessDenied", { status: 403 });
        now.set(key, body);
        if (kind === "lies about replacing") return new Response("AccessDenied", { status: 403 });
      } else now.set(key, body);
      const v = `v${++n}`;
      if (kind === "versions") versions.set(`${key}?${v}`, body);
      return new Response(null, { status: 200, headers: kind === "versions" || kind === "claims a version it does not keep" ? { "x-amz-version-id": v } : {} });
    }
    if (init.method === "DELETE") {
      if (locked) return new Response("AccessDenied", { status: 403 });
      now.delete(key);
      return new Response(null, { status: kind === "lies about deleting" ? 403 : 204 });
    }
    const b = version && kind === "versions" ? versions.get(`${key}?${version}`) : now.get(key);
    return b ? new Response(new Uint8Array(b), { status: 200 }) : new Response("no", { status: 404 });
  };
  return { fetchFn, seen, now };
}

describe("whether the copies can be replaced", () => {
  it.each([["locks", true], ["versions", true], ["open", false], ["lies about replacing", false], ["lies about deleting", false], ["claims a version it does not keep", false]] as const)("a destination that %s: locked %s", async (kind, locked) => {
    const b = bucket(kind), s = await lockOf(httpDestination(BASE, "tk", b.fetchFn), "runner-ledger-1");
    expect(s).toMatchObject({ locked, words: expect.stringMatching(locked ? /is locked/ : /NOT locked/) });
    // Only its own small object was touched.
    expect(b.seen.every((x) => new URL(x.url).pathname === "/purser/runner-ledger-1.lock-test")).toBe(true);
  });
  it("one that cannot be tried is not locked, and says so; nor is a folder on this machine", async () => {
    expect(await lockOf(httpDestination(BASE, null, async () => new Response("no", { status: 500 })), "x-1")).toMatchObject({ locked: false, words: expect.stringMatching(/could not be tried/) });
    expect(await lockOf(dirDestination(join(dir, "disk")), "x-1")).toMatchObject({ locked: false, words: expect.stringMatching(/NOT locked/) });
    expect(readdirSync(join(dir, "disk"))).toEqual([]);
  });
  it("asks a bucket to hold each copy, with the day and a checksum of its bytes; without the setting nothing is asked", async () => {
    const b = bucket("locks"), dest = httpDestination(BASE, "tk", b.fetchFn, retentionFrom({ PURSER_BACKUP_LOCK_DAYS: "30" }, () => NOW)), bytes = new TextEncoder().encode("sealed");
    await dest.put("copy-1.data.pqenc", bytes);
    const h = b.seen[0]!.headers;
    expect([h.get("x-amz-object-lock-mode"), h.get("x-amz-object-lock-retain-until-date"), h.get("x-amz-checksum-sha256")]).toEqual(["COMPLIANCE", "2027-01-25T03:00:00.000Z", createHash("sha256").update(bytes).digest("base64")]);
    // The test object is held for a day, not for the month.
    await lockOf(dest, "copy-1");
    expect(b.seen.find((x) => x.url.endsWith("copy-1.lock-test"))!.headers.get("x-amz-object-lock-retain-until-date")).toBe("2026-12-27T03:00:00.000Z");
    const plain = bucket("open");
    await httpDestination(BASE, "tk", plain.fetchFn, retentionFrom({})).put("copy-1.data.pqenc", bytes);
    expect(plain.seen[0]!.headers.get("x-amz-object-lock-mode")).toBeNull();
    for (const v of ["0", "-1", "a", "99999"]) expect(() => retentionFrom({ PURSER_BACKUP_LOCK_DAYS: v })).toThrow(BackupRefused);
  });
});

describe("npm run backup:offsite", () => {
  const owner = generateRecipient();
  const run = async (kind: Kind, over: Record<string, string> = {}) => {
    const keys = join(dir, "keys"), out: string[] = [], err: string[] = [], b = bucket(kind), ledger = join(dir, "l.sqlite");
    mkdirSync(keys, { recursive: true }); writeFileSync(join(keys, "owner.pub"), publicKeyFile(owner));
    if (!existsSync(ledger)) { const db = openDb(ledger); audit(db, "system", "reconcile.done", null, { n: "1" }, NOW); db.close(); }
    const env = { KIT11_KEYS_DIR: keys, PURSER_BACKUP_SIGNING_KEY: "11".repeat(16) + "22".repeat(16), PURSER_BACKUP_DEST: BASE, PURSER_BACKUP_DEST_TOKEN: "tk", ...over };
    const code = await cli(["ledger", "--to", join(keys, "owner.pub"), "--db", ledger], (l) => out.push(l), (l) => err.push(l), env, b.fetchFn);
    return { code, out: out.join("\n"), err: err.join("\n"), files: b.now.size, status: JSON.parse(readFileSync(statusFile(env), "utf8")) as { last: Record<string, { locked: boolean }> } };
  };
  it("says a locked copy is locked; one that is not is said loudly, and fails the run only where a lock is required", async () => {
    expect(await run("locks")).toMatchObject({ code: 0, err: "", out: expect.stringMatching(/is locked/), status: { last: { "runner-ledger": { locked: true } } } });
    expect(await run("open")).toMatchObject({ code: 0, err: expect.stringMatching(/NOT locked/), status: { last: { "runner-ledger": { locked: false } } } });
    // The copy itself is there all the same.
    expect(await run("lies about replacing", { PURSER_BACKUP_LOCK: "required" })).toMatchObject({ code: 1, err: expect.stringMatching(/counts as failed/), files: 3 });
    expect(await run("locks", { PURSER_BACKUP_LOCK: "required" })).toMatchObject({ code: 0 });
  });
});

describe("how old the last good copy is", () => {
  it("an alarm once it is older than planned, or never was; none where no second place is set", () => {
    const env = { KIT11_KEYS_DIR: dir, PURSER_BACKUP_DEST: BASE };
    expect(copyTooOld(NOW, { KIT11_KEYS_DIR: dir })).toBeNull();
    expect(copyTooOld(NOW, env)).toMatchObject({ since: null, words: expect.stringMatching(/No copy/) });
    noteCopy("runner-ledger", { at: "2026-12-24T04:00:00.000Z", name: "x", locked: true }, env);
    expect(copyTooOld(NOW, env)).toBeNull();
    expect(copyTooOld(new Date("2026-12-26T04:00:01Z"), env)).toMatchObject({ since: "2026-12-24T04:00:00.000Z", words: expect.stringMatching(/2026-12-24 04:00 UTC, more than 48 hours ago/) });
    expect(copyTooOld(NOW, { ...env, PURSER_BACKUP_MAX_AGE_HOURS: "24" })).not.toBeNull();
    noteCopy("d1:purser-cloud", { at: NOW.toISOString(), name: "y", locked: false }, env);
    expect(copyTooOld(NOW, env)).toBeNull(); // another copy does not make this one fresh, nor lose it
    expect(copyTooOld(new Date("2026-12-27T04:00:00Z"), env)).not.toBeNull();
    writeFileSync(statusFile(env), "not json");
    expect(copyTooOld(NOW, env)).toMatchObject({ since: null });
  });
  it("is in the runner's health, as a warning, by its code", () => {
    vi.stubEnv("KIT11_KEYS_DIR", dir); vi.stubEnv("PURSER_BACKUP_DEST", BASE);
    const db = openDb(":memory:"), alert = () => health(db, NOW).alerts.find((a) => a.code === "offsite_copy_old");
    expect(alert()).toMatchObject({ severity: "warning" });
    noteCopy("runner-ledger", { at: NOW.toISOString(), name: "x", locked: true });
    expect(alert()).toBeUndefined();
  });
});
