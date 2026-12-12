// P07-023 in Purser Cloud: every approval-key revocation the company's key log holds is kept in D1 by tenant id
// (approval_key_revocations), outside the engine's own SQLite, so a restore of the engine cannot undo it. When the engine
// opens, the kept revocations are handed to it (reapplyKeptRevocations) and every owner is told of what it revoked
// again. One company's revocations are never another's. Test values only; no network.
import { describe, expect, it } from "vitest";
import { companyKeyLog, reapplyKeptRevocations, revocationsKeptOutside } from "../cloud/src/keylog/setup.js";
import { openDb } from "../src/db/open.js";
import { appendKeyEvent } from "../src/keylog/log.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { ORIGIN, RP, testCloud } from "./support/cloud.js";

/** A test value of the length the Worker's secret has: not a secret. */
const SECRET = "dGVzdC1vbmx5LWtleWxvZy1zZWNyZXQtbm90LXNlY3JldA==";
const cose = (k: FakeAuthenticator) => Buffer.from(isoCBOR.encode(new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(k.publicJwk.x, "base64url")], [-3, Buffer.from(k.publicJwk.y, "base64url")]]) as never)).toString("base64url");

describe("approval-key revocations kept outside the engine (P07-023)", () => {
  it("are written to D1 by tenant id as the log takes them, and handed to the engine when it opens", { timeout: 30_000 }, async () => {
    const c = testCloud();
    try {
      const acme = (await c.tenant("acme")).id, beta = (await c.tenant("beta")).id;
      const db = openDb(":memory:");
      const log = await companyKeyLog({ db, sql: c.env.sql, tenantId: acme, secret: SECRET });
      const a = new FakeAuthenticator(), b = new FakeAuthenticator();
      appendKeyEvent(db, { event: "enrol", credential_id: a.credentialId, key: { cose: cose(a), rp_id: RP, origin: ORIGIN }, authorised_by: { kind: "first_key" } }, new Date());
      appendKeyEvent(db, { event: "enrol", credential_id: b.credentialId, key: { cose: cose(b), rp_id: RP, origin: ORIGIN }, authorised_by: { kind: "operator", how: "cosigned" }, not_before: new Date().toISOString() }, new Date());
      await log.flush();
      expect(await revocationsKeptOutside(c.env.sql, acme)).toEqual([]);
      appendKeyEvent(db, { event: "revoke", credential_id: b.credentialId, authorised_by: { kind: "operator", how: "own" } }, new Date());
      await log.flush();
      await log.flush();
      expect(await revocationsKeptOutside(c.env.sql, acme)).toEqual([b.credentialId]);
      // Never another company's.
      expect(await revocationsKeptOutside(c.env.sql, beta)).toEqual([]);

      // The engine opens (after a restore): it is handed exactly these, and the owners are told what it revoked again.
      const asked: string[][] = [];
      const host = { reapplyRevocations: async (ids: readonly string[]) => { asked.push([...ids]); return { revoked: [...ids], voided: ["P-0001"] }; } };
      expect(await reapplyKeptRevocations({ sql: c.env.sql, tenantId: acme, host, notice: { retryDelayMs: 0 } })).toEqual({ revoked: [b.credentialId], voided: ["P-0001"] });
      expect(asked).toEqual([[b.credentialId]]);
      const told = await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_events WHERE tenant_id = ? ORDER BY at", [acme]);
      expect(told.some((e) => e.kind === "keylog.alarm" && e.detail_json.includes("revocation_reapplied"))).toBe(true);
      // Nothing kept for beta: its engine is not asked, nothing is told.
      const none = await reapplyKeptRevocations({ sql: c.env.sql, tenantId: beta, host: { reapplyRevocations: () => { throw new Error("asked"); } } });
      expect(none).toEqual({ revoked: [], voided: [] });
    } finally { c.close(); }
  });
});
