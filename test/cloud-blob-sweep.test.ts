// Purser Cloud's object store swept for personal data and secrets (cloud/src/blobSweep.ts, P15-010), beside the log
// tables. Breaks if a key in any object goes unreported, if an object outside a company's own places, of a company that
// is gone or of an export past its day goes unreported, if an account or address where a company's documents are
// expected is reported as a finding instead of counted, if the report carries a value or a vault key (which spells a
// supplier's name), or if the daily window leaves an object unread for good. Made-up data, no network.
import { describe, expect, it } from "vitest";
import { placeOf, sweepCloudBlobs } from "../cloud/src/blobSweep.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { Blobs } from "../cloud/src/store.js";

const KEY = ["sk", "ant", "api03", "Qw".repeat(12)].join("-");
const IBAN = "NL91ABNA0417164300";
const NOW = new Date("2026-12-12T03:00:00Z");
const enc = (s: string) => new TextEncoder().encode(s);

function memBlobs(objects: Record<string, string>): Blobs {
  const m = new Map<string, Uint8Array>(Object.entries(objects).map(([k, v]) => [k, enc(v)]));
  return {
    put: async (k, b) => { m.set(k, b); },
    get: async (k) => m.get(k) ?? null,
    delete: async (k) => { m.delete(k); },
    list: async (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix)).sort(),
  };
}

async function db() {
  const sql = sqliteSql(":memory:");
  await sql.exec("CREATE TABLE tenants (id TEXT PRIMARY KEY)");
  await sql.exec("CREATE TABLE exports (tenant_id TEXT, id TEXT, status TEXT, expires_at TEXT)");
  await sql.run("INSERT INTO tenants (id) VALUES (?)", ["t_north"]);
  await sql.run("INSERT INTO exports VALUES (?, ?, ?, ?)", ["t_north", "x_live", "ready", "2026-12-13T00:00:00Z"]);
  await sql.run("INSERT INTO exports VALUES (?, ?, ?, ?)", ["t_north", "x_old", "expired", "2026-12-10T00:00:00Z"]);
  return sql;
}

describe("Purser Cloud's object store sweep", () => {
  it("places each key and its company", () => {
    expect(placeOf("t/t_north/docs/abc")).toEqual({ place: "docs", tenant: "t_north" });
    expect(placeOf("t/t_north/vault/Northwind/2026/x.pdf")).toEqual({ place: "vault", tenant: "t_north" });
    expect(placeOf("exports/t_north/x_live/payees-0.json")).toEqual({ place: "exports", tenant: "t_north", exportId: "x_live" });
    expect(placeOf("health/ping")).toEqual({ place: "other", tenant: null });
    expect(placeOf("t/t_north/other/x")).toEqual({ place: "other", tenant: null });
  });

  it("counts accounts and addresses where a company's documents hold them, and reports keys, strays and leftovers", async () => {
    const sql = await db();
    const blobs = memBlobs({
      "t/t_north/docs/aaa": `Rechnung, IBAN ${IBAN}, billing@bergtex.example.com`,
      "t/t_north/mail/bbb.eml": `From: anna@supplier.example.com\r\n\r\nplease pay ${IBAN}`,
      "t/t_north/vault/Bergtex_20Textil/2026/index.json": '{"files":[]}',
      "exports/t_north/x_live/payees-0.json": `[{"iban":"${IBAN}"}]`,
      "exports/t_north/x_live/settings-0.json": `[{"token":"${KEY}"}]`,
      "exports/t_north/x_old/manifest.json": "{}",
      "t/t_gone/docs/ccc": "an invoice",
      "health/ping": `contact ops@purser.example.com`,
    });
    const r = await sweepCloudBlobs(sql, blobs, NOW);
    expect(r).toMatchObject({ objects: 8, read: 8, partial: 0, window: { from: 0, count: 8 } });
    expect(r.holding).toEqual({ docs: { account: 1, address: 1 }, mail: { account: 1, address: 1 }, vault: { account: 0, address: 0 }, exports: { account: 1, address: 0 } });
    const by = Object.fromEntries(r.findings.map((f) => [`${f.place}:${f.tenant}`, f.problems]));
    expect(r.findings).toHaveLength(4);
    expect(r.findings.filter((f) => f.place === "exports").map((f) => f.problems).sort()).toEqual([["export_expired"], ["secret"]]);
    expect(by["docs:t_gone"]).toEqual(["company_gone"]);
    expect(by["other:null"]).toEqual(["unexpected_place", "address"]);
    const text = JSON.stringify(r);
    expect(text).not.toContain("0417164300");
    expect(text).not.toContain(KEY.slice(8));
    expect(text).not.toContain("Bergtex");
    expect(text).not.toContain("@");
    for (const f of r.findings) expect(f.object).toMatch(/^[0-9a-f]{16}$/);
  });

  it("reads only the start of a long object and says so", async () => {
    const sql = await db();
    const r = await sweepCloudBlobs(sql, memBlobs({ "t/t_north/docs/big": `${"x".repeat(100)} ${KEY}` }), NOW, { maxBytes: 50 });
    expect(r.partial).toBe(1);
    expect(r.findings).toEqual([]);
  });

  it("moves its window each day, so a large store is read whole within ceil(objects / perDay) days", async () => {
    const sql = await db();
    const objects: Record<string, string> = {};
    for (let i = 0; i < 7; i++) objects[`t/t_north/docs/${i}`] = i === 5 ? `key ${KEY}` : "fine";
    const blobs = memBlobs(objects);
    const seen = new Set<number>();
    let found = 0;
    for (let d = 0; d < 3; d++) {
      const r = await sweepCloudBlobs(sql, blobs, new Date(NOW.getTime() + d * 86_400_000), { perDay: 3 });
      expect(r.window.count).toBe(3);
      for (let i = 0; i < 3; i++) seen.add((r.window.from + i) % 7);
      found += r.findings.length;
    }
    expect(seen.size).toBe(7);
    expect(found).toBeGreaterThanOrEqual(1);
  });
});
