// A laptop reported lost stays lost when the company's engine is brought back to an earlier point (P19-005): Purser Cloud
// keeps the owner's report in D1, and the engine records it in its ledger again each time it opens, before it acts
// (cloud/src/keylog/revocations.ts). Breaks if a restored ledger counts the lost laptop's notary key again, if
// one company's report touches another's ledger, or if an engine opens when the reports cannot be read.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { cosign } from "../notary/src/cosign.js";
import { DEVICE_REVOCATIONS } from "../cloud/src/deviceLost.js";
import { reapplyKeptRevocations } from "../cloud/src/keylog/revocations.js";
import { sqliteSql } from "../cloud/src/node.js";
import type { Sql } from "../cloud/src/store.js";
import type { DB } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { cosignatureSha256, deviceLostRefusal, NOTARY_TABLES, notaryRefusal, notaryRequirement, recordNotaryRevocations } from "../src/notary/guard.js";
import { genesisPins, useNotaryGenesis } from "../src/notary/policyChain.js";
import { testCloud } from "./support/cloud.js";
import { notaryWorld } from "./support/notaryWorld.js";

const TENANT = "t_north", DEVICE = "laptop-1";

/** The engine's open on `db`, with the parts of its host that take revocations: EngineHost.notaryRevoke records and audits. */
const open = (db: DB, sql: Sql, tenantId = TENANT) => reapplyKeptRevocations({ db, sql, tenantId, otherLedger: null, host: {
  reapplyRevocations: () => Promise.resolve({ revoked: [], voided: [] }),
  notaryRevoke: (r) => EngineHost.prototype.notaryRevoke.call({ act: (f: () => Promise<unknown>) => f(), deps: { db }, now: () => new Date() } as unknown as EngineHost, r),
} });

/** A payment above the CFO's limit co-signed by N2 alone (tier B needs one), and D1 with N2's laptop reported lost. */
async function world() {
  const w = await notaryWorld();
  w.db.exec(NOTARY_TABLES);
  const terms = w.terms as unknown as Terms & { transfer_request_id: string };
  const at = new Date(Date.now() - 60_000).toISOString();
  const cos = cosign(w.notaries.N2.keys, termsHash(terms), notaryRequirement(w.db)!.policySha256, terms.transfer_request_id, at), json = JSON.stringify(cos);
  w.db.prepare("INSERT INTO notary_cosignatures VALUES (?, ?, ?, ?, ?, ?, ?)").run(cosignatureSha256(json), w.proposalId, cos.terms_sha256, terms.transfer_request_id, cos.key_id, json, at);
  const sql = sqliteSql(":memory:");
  await sql.exec(DEVICE_REVOCATIONS);
  const report = { device: DEVICE, revoked_at: at, report_sha256: "e".repeat(64) };
  for (const [key, kind] of [[cos.key_id, "notary"], [`device:${DEVICE}`, "device"]] as const) {
    await sql.run("INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) VALUES (?, ?, ?, ?, ?, ?, 'u_owner')", [TENANT, key, kind, DEVICE, at, report.report_sha256]);
  }
  return { ...w, sql, key: cos.key_id, report };
}

describe("a lost laptop's notary key after a restore of the engine", () => {
  it("counts for nothing again once the restored engine opened: the payment it alone co-signed is refused", async () => {
    const w = await world();
    const backup = (w.db as unknown as { serialize(): Buffer }).serialize();
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull();
    recordNotaryRevocations(w.db, [{ key_id: w.key, kind: "notary", ...w.report }]);
    expect(notaryRefusal(w.db, w.proposalId)).toMatch(/was revoked/);
    // The ledger as it was before the report: N2's co-signature counts there.
    const old = new Database(backup) as unknown as DB;
    useNotaryGenesis(old, genesisPins(w.db));
    expect(notaryRefusal(old, w.proposalId)).toBeNull();
    await open(old, w.sql);
    expect(notaryRefusal(old, w.proposalId)).toMatch(/N2's co-signature does not count: key [0-9a-f]{16} was revoked \(its device laptop-1 was reported lost\)/);
    expect(deviceLostRefusal(old, DEVICE)).toMatch(/was reported lost/);
    const rows = () => old.prepare("SELECT payload_json FROM audit_log WHERE event = 'notary.keys_revoked'").all() as { payload_json: string }[];
    expect(rows().map((r) => JSON.parse(r.payload_json) as unknown)).toMatchObject([{ keys: [w.key], report_sha256: w.report.report_sha256 }]);
    // The next open finds it there: nothing is recorded or audited twice.
    await open(old, w.sql);
    expect(rows()).toHaveLength(1);
  }, 60_000);

  it("a second report's key counts for nothing too, where the ledger held only the first report of the same laptop", async () => {
    const w = await world();
    recordNotaryRevocations(w.db, [], w.report);
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull(); // the key was never pinned to that laptop: only a report that names it stops it
    await open(w.db, w.sql);
    expect(notaryRefusal(w.db, w.proposalId)).toMatch(/was revoked/);
    expect(w.db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'notary.keys_revoked'").get()).toEqual({ n: 1 });
  }, 60_000);

  it("two laptops lost: each report is in the audit log as its own, with its own keys, and none again at the next open", async () => {
    const w = await world(), two = { device: "laptop-2", at: new Date().toISOString(), sha: "f".repeat(64), key: "ab".repeat(16) };
    for (const [key, kind] of [[two.key, "notary"], ["device:laptop-2", "device"]] as const) await w.sql.run("INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) VALUES (?, ?, ?, ?, ?, ?, 'u_owner')", [TENANT, key, kind, two.device, two.at, two.sha]);
    const rows = () => (w.db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = 'notary.keys_revoked' ORDER BY seq").all() as { subject: string; payload_json: string }[]).map((r) => ({ device: r.subject, ...(JSON.parse(r.payload_json) as { keys: string[]; report_sha256: string }) }));
    await open(w.db, w.sql);
    expect(rows()).toHaveLength(2);
    expect(rows()).toEqual(expect.arrayContaining([{ device: DEVICE, keys: [w.key], report_sha256: w.report.report_sha256 }, { device: two.device, keys: [two.key], report_sha256: two.sha }]));
    await open(w.db, w.sql);
    expect(rows()).toHaveLength(2);
  }, 60_000);

  it("another company's report changes nothing here, and an engine whose reports cannot be read does not open", async () => {
    const w = await world();
    await open(w.db, w.sql, "t_south");
    expect(notaryRefusal(w.db, w.proposalId)).toBeNull();
    const broken: Sql = { ...w.sql, all: (q, p) => (q.includes("device_revocations") ? Promise.reject(new Error("D1 is unavailable")) : w.sql.all(q, p)) };
    await expect(open(w.db, broken)).rejects.toThrow(/D1 is unavailable/);
  }, 60_000);

  it("Purser Cloud's own engine takes the reports as it opens, its own company's only, and does not open without them", async () => {
    const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, onLedger: (id, db) => { ledgers.set(id, db); } });
    try {
      const a = await c.tenant("lost-a"), b = await c.tenant("lost-b"), sql = c.env.sql, all = sql.all.bind(sql);
      await sql.exec(DEVICE_REVOCATIONS);
      for (const [key, kind] of [["ab".repeat(16), "notary"], [`device:${DEVICE}`, "device"]] as const) await sql.run("INSERT INTO device_revocations (tenant_id, key_id, kind, device, revoked_at, report_sha256, by_user) VALUES (?, ?, ?, ?, ?, ?, 'u_owner')", [a.id, key, kind, DEVICE, "2026-12-01T09:00:00.000Z", "e".repeat(64)]);
      let down = true;
      sql.all = ((q: string, p: unknown[]) => (down && q.includes("device_revocations") ? Promise.reject(new Error("D1 is unavailable")) : all(q, p as never))) as typeof sql.all;
      expect((await c.req("GET", "/v1/engine", { key: a.session })).status).toBeGreaterThanOrEqual(500);
      expect(ledgers.has(a.id)).toBe(false);
      down = false;
      for (const t of [a, b]) expect((await c.req("GET", "/v1/engine", { key: t.session })).status).toBe(200);
      expect(deviceLostRefusal(ledgers.get(a.id)!, DEVICE)).toMatch(/was reported lost/);
      expect(ledgers.get(a.id)!.prepare("SELECT key_id FROM notary_key_revocations").all()).toEqual([{ key_id: "ab".repeat(16) }]);
      expect(deviceLostRefusal(ledgers.get(b.id)!, DEVICE)).toBeNull();
    } finally { c.close(); }
  }, 60_000);
});
