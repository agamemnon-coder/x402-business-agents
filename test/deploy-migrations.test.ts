// A deploy never puts new code on an old database, nor takes the old code's database away (review of the joined work,
// 22 Dec 2026, findings 20 and 26: purser-try's new Worker went out with no migration, so its uploads and its account
// sign-in would have failed). Three things:
// - every Worker with a D1 database has its pending migrations applied first, and one that fails stops its deploy;
// - the migrations bring a database as it is live now (test/fixtures/d1-schema-97ed0785.sql) to all that the new code
//   expects (cloud/migrations/0001_init.sql, the schema of a new database), with its rows kept;
// - after each of them, so also where a run stopped half way, the version that is live now still works: that is what a
//   a deploy that stops half way leaves live, and no rollback undoes a migration.
import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { canaryUploadSteps, deploySteps, runSteps, TARGETS, type Step } from "../scripts/deploy.js";
import { stripJsonComments } from "./support/wranglerConfig.js";

const NODE = "/usr/bin/node";
const config = (t: { config: string }) => JSON.parse(stripJsonComments(readFileSync(t.config, "utf8"))) as { d1_databases?: { database_name: string; migrations_dir?: string }[] };
const words = (s: Step) => s.args.slice(1, 4).join(" ");

describe("the deploy applies a Worker's migrations before its code", () => {
  it("for every target whose configuration has a D1 database, by that database's name; for no other", () => {
    for (const t of TARGETS) expect({ target: t.name, d1: t.d1 }).toEqual({ target: t.name, d1: config(t).d1_databases?.[0]?.database_name });
    expect(TARGETS.filter((t) => t.d1).map((t) => t.name)).toEqual(["purser-try", "purser-cloud"]);
  });

  it("first, on the live database, with no question asked: a no to wrangler's own prompt ends well, and the deploy would go on", () => {
    for (const t of TARGETS.filter((x) => x.d1)) {
      const steps = deploySteps(t, "/b", [], undefined, NODE);
      expect(steps.map(words)).toEqual(["d1 time-travel info", "d1 migrations apply", `deploy /b/${t.name}/worker/entry.js --no-bundle`]);
      expect(steps[1]!.args.slice(4)).toEqual([t.d1, "--remote", "--force", "-c", t.config]);
    }
  });

  it("also in a gradual rollout: before the new version is uploaded", () => {
    for (const t of TARGETS.filter((x) => x.d1)) expect(canaryUploadSteps(t, "/b", [], NODE).map(words)).toEqual(["d1 time-travel info", "d1 migrations apply", `versions upload /b/${t.name}/worker/entry.js`]);
  });
});

describe("a migration that fails", () => {
  const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "deploy-migrations-"));
  afterEach(() => { vi.restoreAllMocks(); rmSync(dir, { recursive: true, force: true }); });

  it("stops the run before the Worker is deployed, and says that nothing went live", () => {
    const [, migrate, deploy] = deploySteps(TARGETS.find((t) => t.name === "purser-try")!, "/b", [], undefined, process.execPath);
    const went = join(dir, "deployed");
    vi.spyOn(process, "exit").mockImplementation((code) => { throw new Error(`exit ${code}`); });
    const said: string[] = [];
    vi.spyOn(console, "error").mockImplementation((s: unknown) => { said.push(String(s)); });
    expect(() => runSteps([{ ...migrate!, args: ["-e", "process.exit(1)"] }, { ...deploy!, args: ["-e", `require("fs").writeFileSync(${JSON.stringify(went)}, "")`] }])).toThrow("exit 1");
    expect(existsSync(went)).toBe(false);
    expect(said.join("\n")).toMatch(/nothing of purser-try was deployed/);
  });
});

const LIVE = readFileSync("test/fixtures/d1-schema-97ed0785.sql", "utf8");
/** The migrations the live version does not have: what this deploy, and each later one, applies on top. */
const PENDING = readdirSync("cloud/migrations").sort().filter((f) => f > "0039_agent_delegations.sql");
const read = (f: string) => readFileSync(`cloud/migrations/${f}`, "utf8");
interface Col { name: string; notnull: number; dflt_value: string | null; pk: number }
const tables = (db: Database.Database) => new Map((db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => [t.name, db.prepare(`PRAGMA table_info(${t.name})`).all() as Col[]]));

/** The live database with a row in each table a migration builds again. */
function live(): Database.Database {
  const db = new Database(":memory:");
  db.exec(LIVE);
  db.exec(`
    INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, linked_at) VALUES ('t_a', 'google', 'https://accounts.google.com', 'sub-1', 'u_1', 'ada@northwind.example', '2026-12-01');
    INSERT INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms) VALUES ('t_a', 'doc-1', 'claude', NULL, '2026-12-01', 900);
    INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) VALUES ('t_a', 'dek1', 'fields', 1, 'wrapped-made-up', 'kek1', 'active', '2026-12-01', NULL);
  `);
  return db;
}
/** The live version's own statements on the tables a migration builds again, word for word (git show 97ed0785:cloud/src/oidc.ts, pilotReads.ts). */
const LIVE_STATEMENTS = [
  "INSERT INTO oidc_states (state_sha256, purpose, tenant_id, user_id, provider, nonce, verifier, browser_sha256, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  "SELECT purpose, tenant_id, user_id, provider, nonce, verifier, browser_sha256, expires_at FROM oidc_states WHERE state_sha256 = ?",
  "INSERT OR IGNORE INTO claude_reads (tenant_id, doc, reader, reason, started_at, ms) VALUES (?, ?, 'parser', ?, ?, NULL)",
  "UPDATE claude_reads SET ms = ? WHERE tenant_id = ? AND doc = ? AND reader = 'claude'",
];

describe("the migrations on the database that is live now", () => {
  it("bring it to every table, column and index the new code expects, and keep its rows", () => {
    const db = live();
    for (const f of PENDING) db.exec(read(f));
    const fresh = new Database(":memory:");
    fresh.exec(read("0001_init.sql"));
    const have = tables(db);
    const missing = [...tables(fresh)].flatMap(([t, cols]) => cols.filter((c) => !have.get(t)?.some((h) => h.name === c.name)).map((c) => `${t}.${c.name}`));
    expect(missing).toEqual([]);
    const indexes = (d: Database.Database) => (d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((i) => i.name);
    expect(indexes(fresh).filter((i) => !indexes(db).includes(i))).toEqual([]);
    expect(db.prepare("SELECT user_id, email, account FROM identity_links").all()).toEqual([{ user_id: "u_1", email: "ada@northwind.example", account: null }]);
    expect(db.prepare("SELECT doc, reader, ms, practice FROM claude_reads").all()).toEqual([{ doc: "doc-1", reader: "claude", ms: 900, practice: 0 }]);
    expect(db.prepare("SELECT id, wrapped, state FROM tenant_deks").all()).toEqual([{ id: "dek1", wrapped: "wrapped-made-up", state: "active" }]);
    // The new Worker's first request makes what is missing (cloud/src/app.ts ensureSchema): nothing is, and nothing breaks.
    expect(() => db.exec(read("0001_init.sql"))).not.toThrow();
  });

  it("go in on a database that a Worker already gave the new tables on its first request, too", () => {
    const db = live();
    db.exec(read("0001_init.sql"));
    for (const f of PENDING) expect(() => db.transaction(() => db.exec(read(f)))(), f).not.toThrow();
    expect(db.prepare("SELECT practice FROM claude_reads").all()).toEqual([{ practice: 0 }]);
  });

  it("keep a signed agreement, and the texts a Worker already recorded with it", () => {
    const db = live();
    db.exec(read("0001_init.sql"));
    db.exec(`INSERT INTO pilot_agreement (tenant_id, version, signed_on, signatory_name, signatory_role, recorded_by, recorded_at, keep_until) VALUES ('t_a', '0.2', '2026-12-01', 'Test Signatory', 'Director', 'platform:x', '2026-12-02', '2033-12-31');
      INSERT INTO pilot_agreement_texts (tenant_id, version, recorded_at, language, texts_json) VALUES ('t_a', '0.2', '2026-12-02', 'nl', '[1]')`);
    db.exec(read("0085_agreement_texts.sql"));
    expect(db.prepare("SELECT version, signatory_name FROM pilot_agreement").all()).toEqual([{ version: "0.2", signatory_name: "Test Signatory" }]);
    expect(db.prepare("SELECT language, texts_json FROM pilot_agreement_texts").all()).toEqual([{ language: "nl", texts_json: "[1]" }]);
  });

  it("leave the live version working after each one: a run that stopped half way, and a rollback, are safe", () => {
    const db = live(), before = tables(db);
    for (const f of PENDING) {
      // As D1 applies it: the whole file, or nothing of it.
      db.transaction(() => db.exec(read(f)))();
      const now = tables(db);
      for (const [t, cols] of before) {
        const mine = now.get(t) ?? [];
        // Every table and column it reads is there; a new one never has to be filled in by code that does not know it.
        expect(cols.filter((c) => !mine.some((m) => m.name === c.name)).map((c) => `${f}: ${t}.${c.name} is gone`)).toEqual([]);
        expect(mine.filter((m) => !cols.some((c) => c.name === m.name) && m.notnull && m.dflt_value === null).map((m) => `${f}: ${t}.${m.name} has no default`)).toEqual([]);
      }
      for (const s of LIVE_STATEMENTS) expect(() => db.prepare(s), `${f}: ${s}`).not.toThrow();
      db.prepare(LIVE_STATEMENTS[0]!).run(`state-${f}`, "sign-in", "t_a", null, "google", "n", "v", "b", 1);
      expect(db.prepare(LIVE_STATEMENTS[1]!).get(`state-${f}`)).toMatchObject({ purpose: "sign-in", tenant_id: "t_a" });
      expect(db.prepare(LIVE_STATEMENTS[2]!).run("t_a", `doc-${f}`, "no key", "2026-12-23").changes).toBe(1);
    }
  });
});
