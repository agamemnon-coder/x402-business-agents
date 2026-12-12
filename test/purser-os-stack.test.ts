// Purser Stack: GitHub, Cloudflare (Workers, D1) and the database's schema in the OS; real answers, parsed first.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseMigrations } from "../appliance/workstation/src/stack/schema.js";
import { readGithub } from "../appliance/workstation/src/stack/github.js";
import { readCloudflare, AccountId } from "../appliance/workstation/src/stack/cloudflare.js";

const dir = join(import.meta.dirname, "../cloud/migrations");
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort().map((name) => ({ name, sql: readFileSync(join(dir, name), "utf8") }));

describe("the database's schema, from the migrations", () => {
  it("reads every table of Purser Cloud's own migrations, its columns, keys and references", () => {
    const s = parseMigrations(files);
    expect(s.migrations).toBe(files.length);
    const t = Object.fromEntries(s.tables.map((x) => [x.name, x]));
    expect(t.tenants!.columns.map((c) => c.name)).toEqual(expect.arrayContaining(["id", "slug", "name", "language", "created_at"]));
    expect(t.users!.tenant).toBe(true);
    expect(t.users!.columns.find((c) => c.name === "role")!.notNull).toBe(true);
    expect(t.users!.refs).toContainEqual({ column: "tenant_id", table: "tenants" });
    expect(t.users!.pk).toEqual(["tenant_id", "id"]);
    expect(s.tables.length).toBeGreaterThan(10);
  });
  it("follows ALTER TABLE ADD COLUMN, DROP TABLE and indexes; ignores comments", () => {
    const s = parseMigrations([{ name: "1.sql", sql: "-- a ( comment, with commas\nCREATE TABLE IF NOT EXISTS a (tenant_id TEXT NOT NULL, id TEXT, note TEXT DEFAULT 'x, y', PRIMARY KEY (tenant_id, id), CHECK (id <> ''));\nCREATE TABLE b (id INTEGER PRIMARY KEY);\nCREATE INDEX IF NOT EXISTS a_by_note ON a(note);" }, { name: "2.sql", sql: "ALTER TABLE a ADD COLUMN extra INTEGER NOT NULL DEFAULT 0;\nDROP TABLE IF EXISTS b;" }]);
    expect(s.tables.map((t) => t.name)).toEqual(["a"]);
    expect(s.tables[0]!.columns.map((c) => c.name)).toEqual(["tenant_id", "id", "note", "extra"]);
    expect(s.tables[0]!.indexes).toEqual(["a_by_note"]);
    expect(s.tables[0]!.added).toEqual({ extra: "2.sql" });
  });
});

type Req = { method: string; url: string; headers: Record<string, string> };
const fake = (routes: Record<string, unknown>, seen: Req[] = []) => async (r: Req) => { seen.push(r); const k = Object.keys(routes).find((p) => r.url.includes(p)); return k ? { status: 200, body: JSON.stringify(routes[k]) } : { status: 404, body: "{}" }; };

describe("GitHub", () => {
  it("reads the repository, open pull requests, CI runs and commits, with the read token, GET only", async () => {
    const seen: Req[] = [];
    const v = await readGithub(fake({ "/pulls?": [{ number: 639, title: "Purser OS", draft: true, user: { login: "claude" }, updated_at: "2026-12-12T10:00:00Z", head: { ref: "claude/x" }, html_url: "https://github.com/o/r/pull/639" }], "/actions/runs?": { workflow_runs: [{ id: 1, name: "CI", head_branch: "claude/x", event: "pull_request", status: "completed", conclusion: "success", created_at: "2026-12-12T10:00:00Z", updated_at: "2026-12-12T10:09:00Z", html_url: "https://github.com/o/r/actions/runs/1" }] }, "/commits?": [{ sha: "a".repeat(40), commit: { message: "First line\n\nbody", author: { name: "M", date: "2026-12-12T09:00:00Z" } } }], "/repos/o/r": { default_branch: "main", pushed_at: "2026-12-12T10:00:00Z", open_issues_count: 3, visibility: "public" } }, seen), "o/r", "tok");
    expect(v.pulls[0]).toMatchObject({ number: 639, title: "Purser OS", draft: true, author: "claude", branch: "claude/x" });
    expect(v.runs[0]).toMatchObject({ name: "CI", conclusion: "success", seconds: 540 });
    expect(v.commits[0]).toMatchObject({ sha: "aaaaaaa", message: "First line" });
    expect(seen.every((r) => r.method === "GET" && r.url.startsWith("https://api.github.com/") && r.headers.authorization === "Bearer tok")).toBe(true);
  });
  it("an error names the status, never the token", async () => {
    await expect(readGithub(async () => ({ status: 401, body: "bad credentials tok" }), "o/r", "tok")).rejects.toThrow(/401/);
    await expect(readGithub(async () => ({ status: 401, body: "bad credentials tok" }), "o/r", "tok")).rejects.not.toThrow(/tok\b/);
  });
});

describe("Cloudflare", () => {
  const A = "0123456789abcdef0123456789abcdef";
  it("reads Workers scripts, their deployments and the D1 databases, GET only, with the token as a bearer", async () => {
    const seen: Req[] = [];
    const v = await readCloudflare(fake({ "/workers/scripts/kit11/deployments": { success: true, result: { deployments: [{ id: "d1", created_on: "2026-12-11T08:00:00Z", source: "wrangler", author_email: "someone@example.com", versions: [{ version_id: "v1", percentage: 100 }] }] } }, "/workers/scripts": { success: true, result: [{ id: "kit11", modified_on: "2026-12-11T08:00:00Z", created_on: "2026-11-01T08:00:00Z" }] }, "/d1/database": { success: true, result: [{ uuid: "ce4c4308-ec9b-485b-87de-c76e86d11dbc", name: "purser-cloud", created_at: "2026-12-10T00:00:00Z", version: "production", num_tables: 31, file_size: 1048576 }] } }, seen), A, "cft");
    expect(v.scripts[0]).toMatchObject({ name: "kit11", deployments: [{ id: "d1", source: "wrangler", versions: [{ id: "v1", percent: 100 }] }] });
    expect(JSON.stringify(v)).not.toContain("someone@example.com");
    expect(v.d1[0]).toMatchObject({ name: "purser-cloud", tables: 31, bytes: 1048576 });
    expect(seen.every((r) => r.method === "GET" && r.url.startsWith(`https://api.cloudflare.com/client/v4/accounts/${A}/`) && r.headers.authorization === "Bearer cft")).toBe(true);
  });
  it("refuses an account id that is not one, and a Cloudflare error says its status only", async () => {
    expect(AccountId.safeParse("../../zones").success).toBe(false);
    await expect(readCloudflare(async () => ({ status: 403, body: '{"success":false,"errors":[{"message":"cft is not valid"}]}' }), A, "cft")).rejects.toThrow(/403/);
    await expect(readCloudflare(async () => ({ status: 403, body: '{"success":false}' }), A, "cft")).rejects.not.toThrow(/cft/);
  });
});
