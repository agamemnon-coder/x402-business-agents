// Controls A8 (5 Dec 2026): which scoped Airwallex keys a runner holds is recorded in its audit log, per role (its own
// scoped key, the general key as a fallback, or none), when that changes; never a key's value.
// Breaks if a value (or any part of it) reaches the log, if a start with the same keys writes a row again, or if a
// change of keys is not recorded.
import { describe, expect, it } from "vitest";
import { recordRoleKeys, ROLE_KEYS_EVENT, roleKeyStates } from "../src/airwallex/roleKeysAudit.js";
import { verifyAuditChain } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";

const VALUE = `test-only-${"x".repeat(24)}`;
const rows = (db: ReturnType<typeof openDb>) => db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(ROLE_KEYS_EVENT) as { payload_json: string }[];

describe("the Airwallex role keys in the audit log (A8)", () => {
  it("records per role whether its own scoped key is set, the general key stands in, or none; never a value", () => {
    expect(roleKeyStates({ AIRWALLEX_API_KEY: VALUE, AIRWALLEX_API_KEY_PAYOUT: VALUE })).toEqual({ read: "general key (fallback)", payout: "own scoped key", issuing: "general key (fallback)", spend: "general key (fallback)" });
    expect(roleKeyStates({})).toEqual({ read: "none", payout: "none", issuing: "none", spend: "none" });
    const db = openDb(":memory:");
    expect(recordRoleKeys(db, { AIRWALLEX_API_KEY: VALUE, AIRWALLEX_API_KEY_PAYOUT: VALUE })).toBe(true);
    expect(recordRoleKeys(db, { AIRWALLEX_API_KEY: VALUE, AIRWALLEX_API_KEY_PAYOUT: VALUE })).toBe(false);
    const all = { AIRWALLEX_API_KEY_READ: VALUE, AIRWALLEX_API_KEY_PAYOUT: VALUE, AIRWALLEX_API_KEY_ISSUING: VALUE, AIRWALLEX_API_KEY_SPEND: VALUE };
    expect(recordRoleKeys(db, all)).toBe(true);
    const r = rows(db);
    expect(r).toHaveLength(2);
    expect(JSON.parse(r[1]!.payload_json)).toMatchObject({ all_scoped: true, roles: { read: "own scoped key", payout: "own scoped key", issuing: "own scoped key", spend: "own scoped key" } });
    const text = JSON.stringify(db.prepare("SELECT * FROM audit_log").all());
    expect(text).not.toContain(VALUE);
    expect(text).not.toContain(VALUE.slice(0, 12));
    expect(verifyAuditChain(db).ok).toBe(true);
  });
});
