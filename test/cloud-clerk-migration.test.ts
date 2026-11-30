// cloud/migrations/0016_ap_clerk.sql (30 Nov): a database made before the AP clerk takes the role 'clerk' (SQLite cannot
// widen a CHECK in place, so users is copied once into the wider table) and the clerk's work table, with every person
// kept as they were. On a new database (0001_init.sql already has both) it changes nothing.
import Database from "better-sqlite3";
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const MIGRATION = readFileSync("cloud/migrations/0016_ap_clerk.sql", "utf8");
const people = (db: Database.Database) => db.prepare("SELECT tenant_id, id, display_name, email, role, language, created_at, erased_at, session_gen FROM users ORDER BY id").all();

describe("the AP clerk's migration", () => {
  it("widens the role of a database made before it, keeping every person, and adds the work table", () => {
    const db = new Database(":memory:");
    db.exec(`CREATE TABLE tenants (id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, language TEXT NOT NULL DEFAULT 'nl', created_at TEXT NOT NULL, closed_at TEXT, purge_after TEXT);
      CREATE TABLE users (tenant_id TEXT NOT NULL REFERENCES tenants(id), id TEXT NOT NULL, display_name TEXT NOT NULL, email TEXT,
        role TEXT NOT NULL CHECK (role IN ('owner', 'cfo', 'accountant', 'viewer')), language TEXT CHECK (language IN ('nl', 'en')),
        created_at TEXT NOT NULL, erased_at TEXT, session_gen INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (tenant_id, id));
      PRAGMA foreign_keys = ON;`);
    db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_a', 'acme', 'Acme', '2026-11-01')").run();
    db.prepare("INSERT INTO users VALUES ('t_a', 'u_1', 'Olga Owner', 'o@example.com', 'owner', 'en', '2026-11-01', NULL, 3)").run();
    db.prepare("INSERT INTO users VALUES ('t_a', 'u_2', 'Carla CFO', NULL, 'cfo', NULL, '2026-11-02', '2026-11-20', 1)").run();
    expect(() => db.prepare("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES ('t_a', 'u_x', 'K', 'clerk', '2026-11-30')").run()).toThrow(/CHECK/);
    const before = people(db);

    db.exec(MIGRATION);
    expect(people(db)).toEqual(before);
    db.prepare("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES ('t_a', 'u_3', 'Kim Clerk', 'clerk', '2026-11-30')").run();
    expect(() => db.prepare("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES ('t_a', 'u_4', 'X', 'king', '2026-11-30')").run()).toThrow(/CHECK/);
    db.prepare("INSERT INTO invoice_work (tenant_id, id, invoice_id, kind, by_user, at, text) VALUES ('t_a', 'w_1', 'AP-0001', 'callback_confirmed', 'u_3', '2026-11-30', NULL)").run();
    expect(() => db.prepare("INSERT INTO invoice_work (tenant_id, id, invoice_id, kind, by_user, at) VALUES ('t_a', 'w_2', 'AP-0001', 'approved', 'u_3', '2026-11-30')").run()).toThrow(/CHECK/);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("runs after every earlier migration on a new database, and leaves its people as they were", () => {
    const db = new Database(":memory:");
    const files = readdirSync("cloud/migrations").sort();
    for (const f of files.filter((f) => f < "0016")) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    db.prepare("INSERT INTO tenants (id, slug, name, created_at) VALUES ('t_a', 'acme', 'Acme', '2026-11-01')").run();
    db.prepare("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES ('t_a', 'u_1', 'Olga Owner', 'owner', '2026-11-01')").run();
    const before = people(db);
    for (const f of files.filter((f) => f >= "0016")) db.exec(readFileSync(`cloud/migrations/${f}`, "utf8"));
    expect(people(db)).toEqual(before);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users_with_clerk'").all()).toEqual([]);
  });
});
