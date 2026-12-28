// P14-002: the company is a hashed field of new audit rows (src/lib/ledgerTag.ts). A row moved from one company's log
// into another's is refused even when the mover chains it in with right hashes; logs written before verify as they did.
import { afterEach, describe, expect, it } from "vitest";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { auditChainRefusal } from "../src/audit/intact.js";
import { tenantTag, useLedgerTenant } from "../src/audit/ledgerTenant.js";
import { audit, GENESIS, verifyAuditChain, verifyAuditRows, verifyAuditRowsFrom, type AuditRowStored } from "../src/audit/log.js";
import { foreignRow, LEDGER_TENANT, rowTag } from "../src/lib/ledgerTag.js";
import { auditRowHash } from "../cloud/src/chains.js";
import { verifyChains } from "../cloud/src/restore.js";
import { sha256Hex } from "../src/lib/terms.js";
import { openDb, type DB } from "../src/db/open.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const T = new Date("2026-12-25T09:00:00Z");
const rowsOf = (db: DB) => db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[];
const ledger = (tenant: string | null, events: string[]) => {
  const db = openDb(":memory:");
  if (tenant) useLedgerTenant(db, tenant);
  for (const e of events) audit(db, "system", e, "s", { e }, T);
  return db;
};
const hashed = (r: AuditRowStored): AuditRowStored => ({ ...r, row_hash: sha256Hex(r.prev_hash + jcs({ seq: r.seq, ts: r.ts, actor: r.actor, event: r.event, subject: r.subject, payload: JSON.parse(r.payload_json) as Json })) });
/** What someone who can write the database does: takes the row over, gives it the next place and a right hash. */
const chainIn = (db: DB, row: AuditRowStored): AuditRowStored => {
  const last = rowsOf(db).at(-1);
  const moved = hashed({ ...row, seq: (last?.seq ?? 0) + 1, prev_hash: last?.row_hash ?? GENESIS });
  db.prepare("INSERT INTO audit_log (seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (@seq, @ts, @actor, @event, @subject, @payload_json, @prev_hash, @row_hash)").run(moved);
  return moved;
};

describe("the company in the audit row's hash", () => {
  it("each new row names the ledger's company, whatever its payload says of itself; the id itself is not in it", () => {
    const db = ledger("t_acme", ["a"]);
    audit(db, "system", "b", null, null, T);
    audit(db, "system", "c", null, { [LEDGER_TENANT]: tenantTag("t_beta"), x: 1 }, T);
    audit(db, "system", "d", null, ["x"], T);
    const rows = rowsOf(db);
    expect(rows.map((r) => rowTag(r.payload_json))).toEqual(Array(4).fill(tenantTag("t_acme")));
    expect(rows.map((r) => JSON.parse(r.payload_json) as unknown)).toMatchObject([{ e: "a" }, {}, { x: 1 }, { value: ["x"] }]);
    expect(JSON.stringify(rows)).not.toContain("t_acme");
    expect(verifyAuditChain(db)).toMatchObject({ ok: true, rows: 4 });
    // Hashed: another company's tag under the old hash no longer gives it.
    const other = rows.map((r, i) => (i === 1 ? { ...r, payload_json: r.payload_json.replace(tenantTag("t_acme"), tenantTag("t_beta")) } : r));
    expect(verifyAuditRows(other)).toEqual({ ok: false, seq: 2, reason: "row_hash does not match the row" });
  });

  it("a log written before, one no host named, and one that goes on after an older version wrote to it all verify", async () => {
    const old = ledger(null, ["a", "b"]);
    expect(rowsOf(old).every((r) => !r.payload_json.includes(LEDGER_TENANT))).toBe(true);
    expect(verifyAuditChain(old).ok).toBe(true);
    useLedgerTenant(old, "t_acme");
    audit(old, "system", "c", null, { e: "c" }, T);
    chainIn(old, { ...rowsOf(old)[0]!, event: "older version", payload_json: "{}" });
    audit(old, "system", "e", null, { e: "e" }, T);
    expect(rowsOf(old).map((r) => rowTag(r.payload_json) !== null)).toEqual([false, false, true, false, true]);
    expect(verifyAuditChain(old)).toMatchObject({ ok: true, rows: 5 });
    expect(auditChainRefusal(old)).toBeNull();
    // The cloud's own formula gives the same hash: nothing that reads the rows needs to know of the field.
    for (const r of rowsOf(old)) expect(await auditRowHash(r)).toBe(r.row_hash);
  });

  it("a row of another company, chained in with a right hash, stops the money; so does a whole log of another company", () => {
    const acme = ledger("t_acme", ["a", "b"]), beta = ledger("t_beta", ["paid"]);
    expect(auditChainRefusal(acme)).toBeNull();
    const moved = chainIn(acme, rowsOf(beta)[0]!);
    expect(verifyAuditChain(acme)).toEqual({ ok: false, seq: 3, reason: "the row names another company" });
    expect(auditChainRefusal(acme)).toContain("does not verify at row 3 (the row names another company)");
    // Offline, over an export alone and with no company given: the rows disagree among themselves.
    expect(verifyAuditRows(rowsOf(acme))).toEqual({ ok: false, seq: 3, reason: "the row names another company than the rows before it" });
    expect(verifyAuditRowsFrom([moved], { seq: 2, head: moved.prev_hash, tenant: tenantTag("t_acme") }).ok).toBe(false);
    // Beta's log, whole, opened as Acme's.
    useLedgerTenant(beta, "t_acme");
    expect(verifyAuditChain(beta)).toEqual({ ok: false, seq: 1, reason: "the row names another company" });
  });

  it("a tag spelled in escapes, which hash the same, or one that is no tag, does not slip by", () => {
    const acme = ledger("t_acme", ["a"]), b = rowsOf(ledger("t_beta", ["paid"]))[0]!;
    chainIn(acme, { ...b, payload_json: b.payload_json.replace("ledger_tenant", "ledger\\u005ftenant") });
    expect(verifyAuditChain(acme)).toMatchObject({ ok: false, seq: 2 });
    for (const bad of ["null", "7", "\"t_acme\"", "[]"]) expect(foreignRow([{ seq: 1, payload_json: `{"ledger_tenant":${bad}}` }], tenantTag("t_acme"))).toMatchObject({ seq: 1 });
    // Only the row's own field counts, not one deeper in what it tells.
    expect(foreignRow([{ seq: 1, payload_json: "{\"x\":{\"ledger_tenant\":\"no\"}}" }], tenantTag("t_acme"))).toBeNull();
  });

  it("an export with rows of two companies is not restored", async () => {
    const acme = ledger("t_acme", ["a"]);
    expect(await verifyChains({ audit_rows: rowsOf(acme) })).toBeNull();
    chainIn(acme, rowsOf(ledger("t_beta", ["paid"]))[0]!);
    expect(await verifyChains({ audit_rows: rowsOf(acme) })).toBe("audit chain: number 2: the row names another company than the rows before it");
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud | undefined;
  afterEach(() => { c?.close(); c = undefined; });

  it("each company's engine names its own company in its rows; the read model takes them, and refuses another company's", { timeout: 60_000 }, async () => {
    const ledgers = new Map<string, DB>();
    c = testCloud({ engine: true, onLedger: (t, db) => { ledgers.set(t, db); } });
    const acme = await c.tenant("acme"), beta = await c.tenant("beta");
    for (const t of [acme, beta]) {
      expect((await c.req("POST", "/v1/engine/sync", { key: t.session })).status).toBe(200);
      audit(ledgers.get(t.id)!, "system", "note", null, { t: 1 });
      expect((await c.req("POST", "/v1/engine/sync", { key: t.session })).json).toMatchObject({ fed: true, error: null });
      const kept = await c.env.sql.all<AuditRowStored>("SELECT seq, payload_json FROM audit_rows WHERE tenant_id = ?", [t.id]);
      expect(kept.length).toBeGreaterThan(0);
      expect(new Set(kept.map((r) => rowTag(r.payload_json)))).toEqual(new Set([tenantTag(t.id)]));
    }
    // Beta's own row, chained in after Acme's last with a right hash: the engine's feed is refused, nothing is written.
    const before = await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [acme.id]);
    chainIn(ledgers.get(acme.id)!, rowsOf(ledgers.get(beta.id)!).at(-1)!);
    expect((await c.req("POST", "/v1/engine/sync", { key: acme.session })).json).toMatchObject({ fed: false, error: expect.stringContaining("names another company") as string });
    expect(await c.env.sql.first("SELECT COUNT(*) AS n FROM audit_rows WHERE tenant_id = ?", [acme.id])).toEqual(before);
  });

  it("a sync key cannot push a row that names another company, and can push its runner's, which name none", async () => {
    c = testCloud({});
    const t = await c.tenant("acme");
    const mk = (payload_json: string) => hashed({ seq: 1, ts: T.toISOString(), actor: "system", event: "note", subject: null, payload_json, prev_hash: GENESIS, row_hash: "" });
    const no = await c.req("POST", "/v1/sync", { key: t.key, body: { audit_rows: [mk(JSON.stringify({ [LEDGER_TENANT]: tenantTag("t_beta") }))] } });
    expect(no.status).toBe(409);
    expect(JSON.stringify(no.json)).toContain("names another company");
    expect((await c.req("POST", "/v1/sync", { key: t.key, body: { audit_rows: [mk("{}")] } })).status).toBe(200);
  });
});
