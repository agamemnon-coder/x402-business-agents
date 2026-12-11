// Purser Cloud's stored logs swept for personal data and secrets (cloud/src/storeSweep.ts, P15-010). Breaks if a key, a
// whole account number or an e-mail address in a log table goes unreported; if a table that is meant to hold accounts
// (a company's payees) is swept; or if the report carries the value it found.
import { describe, expect, it } from "vitest";
import { sweepCloudLogs } from "../cloud/src/storeSweep.js";
import { sqliteSql } from "../cloud/src/node.js";

const KEY = ["sk", "ant", "api03", "Qw".repeat(12)].join("-");
const IBAN = "NL91ABNA0417164300";

describe("Purser Cloud's log sweep", () => {
  it("reports where and which kind, for the newest rows of each log table, never the value", async () => {
    const sql = sqliteSql(":memory:");
    await sql.exec("CREATE TABLE security_log (id INTEGER PRIMARY KEY, tenant_id TEXT, detail TEXT, at TEXT)");
    await sql.exec("CREATE TABLE push_log (id INTEGER PRIMARY KEY, body TEXT)");
    await sql.exec("CREATE TABLE payees (id INTEGER PRIMARY KEY, iban TEXT)");
    await sql.run("INSERT INTO security_log (tenant_id, detail, at) VALUES (?, ?, ?)", ["t1", "login ok", "2026-12-11"]);
    await sql.run("INSERT INTO security_log (tenant_id, detail, at) VALUES (?, ?, ?)", ["t1", `upstream said ${KEY}`, "2026-12-11"]);
    await sql.run("INSERT INTO push_log (body) VALUES (?)", [`to ${IBAN}`]);
    await sql.run("INSERT INTO payees (iban) VALUES (?)", [IBAN]);
    const r = await sweepCloudLogs(sql);
    expect(r.tables).toEqual(["push_log", "security_log"]);
    expect(r.rows).toBe(3);
    expect(r.findings).toEqual([
      { where: "push_log.body", row: 1, kinds: ["account"] },
      { where: "security_log.detail", row: 2, kinds: ["secret"] },
    ]);
    expect(JSON.stringify(r)).not.toContain(KEY.slice(8));
    expect(JSON.stringify(r)).not.toContain("0417164300");
  });

  it("reads at most the newest rows it is given per table, and says so", async () => {
    const sql = sqliteSql(":memory:");
    await sql.exec("CREATE TABLE audit_rows (id INTEGER PRIMARY KEY, payload TEXT)");
    for (let i = 0; i < 5; i++) await sql.run("INSERT INTO audit_rows (payload) VALUES (?)", [i === 0 ? `old ${IBAN}` : "fine"]);
    const r = await sweepCloudLogs(sql, { perTable: 3 });
    expect(r.rows).toBe(3);
    expect(r.findings).toEqual([]);
    expect(r.capped).toEqual(["audit_rows"]);
  });
});
