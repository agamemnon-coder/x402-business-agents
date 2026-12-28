// P07-023 in Purser Cloud (cloud/src/keylog/revocations.ts): every revocation the engine holds is mirrored into D1 by
// tenant id from the engine's own rows, with the key log on or off; an action that revoked a key does not answer
// success until the D1 row exists (when D1 refuses, it answers a RevocationMirrorError: fail closed, said); when the
// engine opens, the kept revocations are applied again, with the key log off too, and a D1 that cannot be read fails
// the open. One company's revocations are never another's. Test values only; no network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { mirrorRevocations, reapplyKeptRevocations, revocationMirroring, RevocationMirrorError, revocationsKeptOutside } from "../cloud/src/keylog/revocations.js";
import type { Sql } from "../cloud/src/store.js";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { ensureLegRecoveryTables } from "../src/passkey/pqLegRecovery.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud } from "./support/cloud.js";

const keyRow = (db: DB, id: string, status: "ACTIVE" | "REVOKED", label = id) =>
  db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES (?, 'pk', 0, NULL, ?, ?, ?, NULL, '{}', ?, ?)")
    .run(id, RP, ORIGIN, label, new Date().toISOString(), status);
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(id) as { status: string } | undefined)?.status;
/** A D1 that refuses every read or write (an outage). */
const brokenSql = (): Sql => { const no = () => Promise.reject(new Error("D1 is unavailable")); return { all: no, first: no, run: no, batch: no, exec: no }; };

describe("revocations mirrored from the engine's own rows (P07-023)", () => {
  it("writes each revoked key to D1 once, by tenant id, without any key log", async () => {
    const c = testCloud();
    try {
      const acme = (await c.tenant("acme")).id, beta = (await c.tenant("beta")).id;
      const db = openDb(":memory:");
      keyRow(db, "key-active", "ACTIVE"); keyRow(db, "key-gone", "REVOKED");
      const known = new Set<string>();
      expect(await mirrorRevocations({ db, sql: c.env.sql, tenantId: acme, known, held: null, now: new Date() })).toEqual(["key-gone"]);
      expect(await mirrorRevocations({ db, sql: c.env.sql, tenantId: acme, known, held: null, now: new Date() })).toEqual([]);
      expect(await revocationsKeptOutside(c.env.sql, acme)).toEqual(["key-gone"]);
      expect(await revocationsKeptOutside(c.env.sql, beta)).toEqual([]);
    } finally { c.close(); }
  });

  it("an action that revoked a key answers only once D1 holds it; when D1 refuses, it fails closed, and says why", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id;
      const db = openDb(":memory:");
      keyRow(db, "phone", "ACTIVE");
      const api = { revoke: async () => { db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = 'phone'").run(); return { revoked: true }; }, read: async () => ({ ok: true }) };
      const good = revocationMirroring(api, { db: () => db, sql: c.env.sql, tenantId: t, known: () => new Set(), held: () => null });
      expect(await good.revoke()).toEqual({ revoked: true });
      expect(await revocationsKeptOutside(c.env.sql, t)).toEqual(["phone"]);
      // D1 down: the same revocation's answer is an error naming the missing safeguard (the key is revoked in the engine).
      const db2 = openDb(":memory:");
      keyRow(db2, "phone", "ACTIVE");
      const api2 = { revoke: async () => { db2.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = 'phone'").run(); return { revoked: true }; }, read: async () => ({ ok: true }) };
      const known = new Set<string>();
      const down = revocationMirroring(api2, { db: () => db2, sql: brokenSql(), tenantId: t, known: () => known, held: () => null });
      await expect(down.revoke()).rejects.toBeInstanceOf(RevocationMirrorError);
      await expect(down.read()).rejects.toThrow(/restore safeguard could not be written/);
      expect(status(db2, "phone")).toBe("REVOKED");
      // With nothing new to mirror, an outage of D1 does not stop the engine's other actions.
      const none = revocationMirroring(api2, { db: () => db2, sql: brokenSql(), tenantId: t, known: () => new Set(["phone"]), held: () => null });
      expect(await none.read()).toEqual({ ok: true });
      // An action that throws still mirrors what it revoked before throwing, then throws its own error.
      const db3 = openDb(":memory:");
      keyRow(db3, "lost", "ACTIVE");
      const half = revocationMirroring({ go: async () => { db3.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); throw new Error("later step failed"); } }, { db: () => db3, sql: c.env.sql, tenantId: t, known: () => new Set(), held: () => null });
      await expect(half.go()).rejects.toThrow("later step failed");
      expect(await revocationsKeptOutside(c.env.sql, t)).toContain("lost");
    } finally { c.close(); }
  });

  it("the open fails when D1 cannot be read: no engine acts without the kept list", async () => {
    const host = { reapplyRevocations: () => Promise.reject(new Error("not reached")) };
    await expect(reapplyKeptRevocations({ sql: brokenSql(), tenantId: "t_acme_123456", otherLedger: null, host })).rejects.toThrow(/D1 is unavailable/);
  });

  it("with the key log off, the restored engine revokes the kept key again when it opens; the owners are told", { timeout: 60_000 }, async () => {
    const phone = new FakeAuthenticator();
    let restoredCopy: DB | null = null;
    const c = testCloud({ engine: true, ledgerFor: () => restoredCopy });
    try {
      const t = await c.tenant("acme");
      // The "restored copy": a ledger where the phone is still an ACTIVE approval key.
      const db = openDb(":memory:");
      const docs = new Map<string, Buffer>();
      useDocStore(db, { put: (sha, bytes) => { docs.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (path) => docs.get(path)! });
      const bank = standInBank({ load: () => null, save: () => undefined });
      const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankToText(bank), rp: { rpId: RP, origin: ORIGIN }, company: { name: "Acme", lang: "en" }, vault: null, feed: null });
      const s = await host.passkeyStart();
      const fin = await host.passkeyFinish({ code: s.code, credential: phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: "Carla CFO", person: "u_carla" });
      expect(fin).toMatchObject({ ok: true });
      expect(status(db, phone.credentialId)).toBe("ACTIVE");
      restoredCopy = db;
      // D1 kept the phone's revocation from before the restore.
      await c.env.sql.exec("CREATE TABLE IF NOT EXISTS approval_key_revocations (tenant_id TEXT NOT NULL, credential_id TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('passkey', 'pq_leg')), revoked_at TEXT NOT NULL, PRIMARY KEY (tenant_id, credential_id))");
      await c.env.sql.run("INSERT INTO approval_key_revocations (tenant_id, credential_id, kind, revoked_at) VALUES (?, ?, 'passkey', ?)", [t.id, phone.credentialId, new Date().toISOString()]);
      // The engine opens (no key log secret in this test cloud): the phone is revoked before anything else runs.
      const r = await c.req("GET", "/v1/engine/invoices", { key: t.session });
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(status(db, phone.credentialId)).toBe("REVOKED");
      const told = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ?", [t.id]);
      expect(told.some((e) => e.kind === "keylog.alarm" && e.detail_json.includes("revocation_reapplied"))).toBe(true);
    } finally { c.close(); }
  });

  it("a wait for a lost post-quantum key that somebody stopped, or that was used, is kept outside too: the restored copy does not go on with it", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id, other = (await c.tenant("beta")).id;
      const ledger = (rows: Record<string, string>) => {
        const db = openDb(":memory:");
        ensureLegRecoveryTables(db);
        useDocStore(db, { put: () => "mem:none", get: () => Buffer.alloc(0) });
        for (const [id, status] of Object.entries(rows)) db.prepare("INSERT INTO pq_leg_recoveries (recovery_id, partner_credential_id, nonce, reason, requested_by, requested_at, confirm_by, not_before, use_until, status) VALUES (?, 'phone', '00', 'a new laptop', 'Carla', '2026-12-20T00:00:00Z', '2026-12-21T00:00:00Z', '2026-12-23T00:00:00Z', '2026-12-30T00:00:00Z', ?)").run(id, status);
        return db;
      };
      const now = ledger({ "R-stopped": "CANCELLED", "R-used": "USED", "R-runs": "COOLING" });
      const host = (db: DB) => { const bank = standInBank({ load: () => null, save: () => undefined }); return new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => bankToText(bank), rp: { rpId: RP, origin: ORIGIN }, company: { name: "Acme", lang: "en" }, vault: null, feed: null }); };
      await reapplyKeptRevocations({ db: now, sql: c.env.sql, tenantId: t, otherLedger: null, host: host(now) });
      expect((await revocationsKeptOutside(c.env.sql, t)).sort()).toEqual(["R-stopped", "R-used"]);
      const states = (db: DB) => Object.fromEntries((db.prepare("SELECT recovery_id, status FROM pq_leg_recoveries").all() as { recovery_id: string; status: string }[]).map((r) => [r.recovery_id, r.status]));
      for (const [tenantId, stopped, used] of [[t, "CANCELLED", "CANCELLED"], [other, "COOLING", "COOLING"]] as const) {
        const before = ledger({ "R-stopped": "COOLING", "R-used": "COOLING", "R-runs": "COOLING" });
        expect(await reapplyKeptRevocations({ db: before, sql: c.env.sql, tenantId, otherLedger: null, host: host(before) })).toMatchObject({ revoked: [] });
        expect(states(before)).toEqual({ "R-stopped": stopped, "R-used": used, "R-runs": "COOLING" });
      }
    } finally { c.close(); }
  });

  it("security keys switched off as the engine opened: every owner is told which, and what they signed that went back", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id;
      const host = { reapplyRevocations: () => Promise.reject(new Error("not reached")), stoppedAtOpen: { keys: ["usb-key-0123456789"], voided: ["P-0001"] } };
      await reapplyKeptRevocations({ sql: c.env.sql, tenantId: t, otherLedger: null, host });
      await reapplyKeptRevocations({ sql: c.env.sql, tenantId: t, otherLedger: null, host: { ...host, stoppedAtOpen: { keys: [], voided: [] } } });
      const told = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security_key.stopped'", [t]);
      expect(told.map((e) => JSON.parse(e.detail_json) as unknown)).toMatchObject([{ keys: "usb-key-0123", voided: "P-0001" }]);
    } finally { c.close(); }
  });

  it("that notice is not lost when D1 cannot be read, the mirror cannot be written or the owners' event is refused: it waits for the next open, and is told once", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id;
      let told = 0;
      const host = { reapplyRevocations: () => Promise.resolve({ revoked: [], voided: [] }), stoppedAtOpen: { keys: ["usb-key-0123456789"], voided: ["P-0001"] } as { keys: string[]; voided: string[] }, stoppedAtOpenTold: () => { told++; host.stoppedAtOpen = { keys: [], voided: [] }; } };
      const db = openDb(":memory:");
      keyRow(db, "key-gone", "REVOKED");
      const refusing = (what: string): Sql => ({ ...c.env.sql, run: (q, p) => (q.includes(what) ? Promise.reject(new Error("D1 is unavailable")) : c.env.sql.run(q, p)), batch: (s) => (s.some((x) => x.sql.includes(what)) ? Promise.reject(new Error("D1 is unavailable")) : c.env.sql.batch(s)) });
      await expect(reapplyKeptRevocations({ db, sql: brokenSql(), tenantId: t, otherLedger: null, host })).rejects.toThrow(/D1 is unavailable/);
      await expect(reapplyKeptRevocations({ db, sql: refusing("INTO approval_key_revocations"), tenantId: t, otherLedger: null, host })).rejects.toThrow(/D1 is unavailable/);
      // Telling never fails the open; what was not written stays to be told.
      await reapplyKeptRevocations({ db, sql: refusing("INTO security_events"), tenantId: t, otherLedger: null, host });
      expect(told).toBe(0);
      await reapplyKeptRevocations({ db, sql: c.env.sql, tenantId: t, otherLedger: null, host });
      await reapplyKeptRevocations({ db, sql: c.env.sql, tenantId: t, otherLedger: null, host });
      expect(told).toBe(1);
      const events = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'security_key.stopped'", [t]);
      expect(events.map((e) => JSON.parse(e.detail_json) as unknown)).toMatchObject([{ keys: "usb-key-0123", voided: "P-0001" }]);
    } finally { c.close(); }
  });

  it("an engine whose company key is not accepted: what it held revoked, and its switched off keys, wait; a key a person revokes in it is written; all is once the key is accepted", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id, sql = c.env.sql, db = openDb(":memory:"), key = { other: true };
      const otherLedger = async () => (key.other ? "another key" : null);
      const host = { reapplyRevocations: () => Promise.resolve({ revoked: [], voided: [] }), stoppedAtOpen: { keys: ["usb-key-0123456789"], voided: ["P-0001"] } };
      const told = async () => (await sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'security_key.stopped'", [t])).length;
      keyRow(db, "key-theirs", "REVOKED");
      const open = await reapplyKeptRevocations({ db, sql, tenantId: t, host, otherLedger });
      const api = revocationMirroring({ revoke: async () => { keyRow(db, "key-here", "REVOKED"); }, look: async () => null }, { db: () => db, sql, tenantId: t, known: () => open.known, held: () => open.held });
      expect([await revocationsKeptOutside(sql, t), await told()]).toEqual([[], 0]);
      await api.revoke();
      expect(await revocationsKeptOutside(sql, t)).toEqual(["key-here"]);
      key.other = false;
      await api.look();
      expect((await revocationsKeptOutside(sql, t)).sort()).toEqual(["key-here", "key-theirs"]);
      await reapplyKeptRevocations({ db, sql, tenantId: t, host, otherLedger });
      expect(await told()).toBe(1);
    } finally { c.close(); }
  });

  it("in such an engine a key a person revoked that D1 refused is written at the next open; what it held, and a key an open switched off, still are not", async () => {
    const c = testCloud();
    try {
      const t = (await c.tenant("acme")).id, db = openDb(":memory:"), d1 = { down: false };
      const sql: Sql = { ...c.env.sql, run: (q, p) => (d1.down && q.includes("INTO approval_key_revocations") ? Promise.reject(new Error("D1 is unavailable")) : c.env.sql.run(q, p)) };
      const host = { reapplyRevocations: () => Promise.resolve({ revoked: [], voided: [] }), stoppedAtOpen: { keys: [] as string[], voided: [] as string[] } };
      const start = () => reapplyKeptRevocations({ db, sql, tenantId: t, host, otherLedger: async () => "another key" });
      keyRow(db, "key-theirs", "REVOKED");
      const open = await start();
      const api = revocationMirroring({ revoke: async () => { keyRow(db, "key-here", "REVOKED"); } }, { db: () => db, sql, tenantId: t, known: () => open.known, held: () => open.held });
      d1.down = true;
      await expect(api.revoke()).rejects.toThrow(RevocationMirrorError);
      d1.down = false;
      keyRow(db, "usb-key-theirs", "REVOKED");
      host.stoppedAtOpen.keys.push("usb-key-theirs");
      await start();
      await start();
      expect(await revocationsKeptOutside(sql, t)).toEqual(["key-here"]);
    } finally { c.close(); }
  });

  it("the Durable Object's open applies the kept list whatever the key log, and mirrors after every action", () => {
    const src = readFileSync("cloud/src/engine/hostWorker.ts", "utf8");
    expect(src).toMatch(/\n {2}const keptRevocations = await reapplyKeptRevocations\(\{ db, sql, tenantId, host, notice, otherLedger \}\);/);
    expect(src).not.toMatch(/if \(keyLog[^)]*\)\s*(await )?reapplyKeptRevocations/);
    expect(src).toContain("revocationMirroring(stopMirroring(keyLogging(");
    const node = readFileSync("cloud/src/engine/node.ts", "utf8");
    expect(node).toMatch(/\n {2}const keptRevocations = await reapplyKeptRevocations\(/);
  });
});
