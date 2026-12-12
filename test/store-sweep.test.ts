import Database from "better-sqlite3";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sweepDatabase, sweepDirectory } from "../src/security/storeSweep.js";
import { sweepText } from "../src/security/sweepText.js";

// Made at run time, so no scanner takes the test for a leak.
const KEY = ["sk", "ant", "api03", "Zq".repeat(12)].join("-");
const GH = "gh" + "p_" + "A1".repeat(14);
const IBAN = "NL91ABNA0417164300";

describe("store sweep: personal data and secrets at rest (P15-010)", () => {
  it("finds a key, a whole account and an address; not what was masked or redacted, a hash or an id", () => {
    expect(sweepText(`model said ${KEY}`)).toEqual(["secret"]);
    expect(sweepText(`paid to ${IBAN}`)).toEqual(["account"]);
    expect(sweepText("from ap@supplier.example")).toEqual(["address"]);
    expect(sweepText("Intel(R) Xeon(R) Processor @ 2.10GHz; npm i lighthouse@13.6.0 @axe-core/playwright@4.14.0")).toEqual([]);
    expect(sweepText('WWW-Authenticate: Bearer resource_metadata="https://x.example/.well-known/oauth-protected-resource"')).toEqual([]);
    expect(sweepText(JSON.stringify({ h: 'Bearer resource_metadata="https://x.example/r"' }))).toEqual([]);
    expect(sweepText("paid to …4300, key [redacted], from supplier.example")).toEqual([]);
    expect(sweepText("sha256 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08 id 0b6f2c1e-4a1d-4c55-9e7a-6a1f2b3c4d5e")).toEqual([]);
  });

  it("sweeps the log tables of a database and says where, never what", () => {
    const db = new Database(":memory:");
    db.exec("CREATE TABLE audit_log (id INTEGER PRIMARY KEY, payload_json TEXT, ts TEXT)");
    db.exec("CREATE TABLE agent_messages (id INTEGER PRIMARY KEY, body TEXT)");
    db.exec("CREATE TABLE payees (id INTEGER PRIMARY KEY, iban TEXT)");
    db.prepare("INSERT INTO audit_log (payload_json, ts) VALUES (?, ?)").run(JSON.stringify({ note: "fine", acct: "…4300" }), "2026-12-11");
    db.prepare("INSERT INTO audit_log (payload_json, ts) VALUES (?, ?)").run(JSON.stringify({ err: `401 for ${KEY}` }), "2026-12-11");
    db.prepare("INSERT INTO agent_messages (body) VALUES (?)").run(`pay ${IBAN} now`);
    db.prepare("INSERT INTO payees (iban) VALUES (?)").run(IBAN);
    const r = sweepDatabase(db);
    expect(r.tables).toEqual(["agent_messages", "audit_log"]);
    expect(r.rows).toBe(3);
    expect(r.findings).toEqual([
      { where: "agent_messages.body", row: 1, kinds: ["account"] },
      { where: "audit_log.payload_json", row: 2, kinds: ["secret"] },
    ]);
    expect(JSON.stringify(r)).not.toContain(KEY.slice(8));
    expect(JSON.stringify(r)).not.toContain("0417164300");
  });

  it("sweeps log and backup files line by line, and skips what it cannot read as text", () => {
    const dir = mkdtempSync(join(tmpdir(), "sweep-"));
    writeFileSync(join(dir, "runner.log"), `ok\nfetch failed Authorization: Bearer ${GH}\n`);
    writeFileSync(join(dir, "events.jsonl"), `{"a":1}\n{"from":"cfo@company.example"}\n`);
    writeFileSync(join(dir, "image.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]));
    const r = sweepDirectory(dir);
    expect(r.files).toBe(2);
    expect(r.findings).toEqual([
      { where: "events.jsonl", row: 2, kinds: ["address"] },
      { where: "runner.log", row: 2, kinds: ["secret"] },
    ]);
    expect(JSON.stringify(r)).not.toContain(GH);
  });
});
