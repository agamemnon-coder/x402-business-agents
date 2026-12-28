// What was ended on a runner stays ended when an older copy of its ledger is put back (P07-023, src/ops/endedKept.ts).
// Breaks if a removed passkey, a revoked agent, a replaced agent key, a revoked payment token or a payment that was
// taken back is live again after the runner started; if a file that does not read lets the runner start; or if
// one world's file ends anything in another's ledger. In a temporary folder, no network.
import Database from "better-sqlite3";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { ENDED_FILE, EndedKept } from "../src/ops/endedKept.js";
import { tokenTables } from "../src/policy/agentTokenStore.js";
import { keyMatches, principal, revokePrincipal, rotatePrincipalKey } from "../src/policy/principals.js";
import { refusedBefore } from "../src/policy/refusedBefore.js";
import { ensureSecondKeyTables } from "../src/policy/secondKey.js";

const now = new Date("2026-12-25T10:00:00Z");
let dir: string, file: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "ended-")); file = join(dir, ENDED_FILE); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const copyOf = (db: DB): DB => new Database((db as unknown as { serialize(): Buffer }).serialize()) as unknown as DB;
const sha = "a".repeat(64);
function ledger(note = "one"): DB {
  const db = openDb(":memory:");
  audit(db, "system", "test.first", null, { note }, now);
  for (const id of ["pk-1", "pk-2"]) db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, rp_id, origin, label, registration_json, enrolled_at, status) VALUES (?, 'pk', 0, 'rp', 'https://rp', ?, '{}', 'now', 'ACTIVE')").run(id, id);
  tokenTables(db);
  db.prepare("INSERT INTO agent_tokens (token_id, token_sha256, agent, card_id, card_last4, token_last4, mandate_json, mandate_sha256, status, issued_at, expires_at) VALUES ('tok-1', 's', 'support', 'c', '1', '2', '{}', 's', 'active', 'x', 'x')").run();
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0001', 'supplier_payment', '{}', ?, 'x', 'APPROVED', 'x', 'x')").run(sha);
  db.prepare("INSERT INTO approvals (proposal_id, decision, approver, approved_sha256, method, typed_prefix, created_at) VALUES ('P-0001', 'APPROVED', 'u', ?, 'passkey', '', 'x')").run(sha);
  return db;
}
const one = (db: DB, sql: string) => (db.prepare(sql).get() as { v: string }).v;

describe("an older copy of the runner's ledger", () => {
  it("holds the no to a bill it never heard of, by the bill's number however it is written; a bill nobody refused stays free", () => {
    const db = ledger(), kept = new EndedKept(db, file);
    kept.open(now);
    const backup = copyOf(db);
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0002', 'supplier_payment', ?, ?, 'x', 'REJECTED', 'x', 'x')").run(JSON.stringify({ invoice_no: "BTX-2026-021 · Bergtex Textil GmbH", vendor: "Bergtex Textil GmbH" }), "b".repeat(64));
    audit(db, "human", "proposal.rejected", "P-0002", {}, now);
    expect(kept.keep(now)).toBe(1);
    expect(readFileSync(file, "utf8")).not.toMatch(/BTX|Bergtex/);
    expect(refusedBefore(backup, { invoice_no: "BTX/2026/21", vendor: "Bergtex Textil GmbH" })).toBeNull();
    expect(new EndedKept(backup, file).open(now)).toEqual([{ kind: "bill", ref: expect.stringMatching(/^[0-9a-f]{64}$/) }]);
    expect(refusedBefore(backup, { invoice_no: "BTX/2026/21", vendor: "Bergtex Textil GmbH" })).toMatchObject({ status: "REFUSED" });
    expect(refusedBefore(backup, { invoice_no: "BTX-2026-22", vendor: "Bergtex Textil GmbH" })).toBeNull();
    expect(new EndedKept(backup, file).open(now)).toEqual([]);
  });

  it("brings back nothing that was ended since, and the rest is as it was", () => {
    const db = ledger(), leaked = rotatePrincipalKey(db, "sourcing", "max", now).key;
    const kept = new EndedKept(db, file);
    expect(kept.open(now)).toEqual([]);
    const backup = copyOf(db);
    // After the backup.
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE credential_id = 'pk-1'").run();
    revokePrincipal(db, "support", "lost", "max", now);
    const fresh = rotatePrincipalKey(db, "sourcing", "max", now).key;
    db.prepare("UPDATE proposals SET status = 'NEEDS_REAPPROVAL'").run();
    kept.keep(now);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(readFileSync(file, "utf8")).not.toContain(leaked);
    // Put back: the backup alone has all of it live. The start ends it again.
    expect(keyMatches(backup, "sourcing", leaked, now)).toBe(true);
    const again = new EndedKept(backup, file).open(now);
    expect(again.map((x) => x.kind).sort()).toEqual(["agent", "agent_key", "agent_token", "approval", "passkey"]);
    expect(one(backup, "SELECT status AS v FROM passkeys WHERE credential_id = 'pk-1'")).toBe("REVOKED");
    expect(one(backup, "SELECT status AS v FROM passkeys WHERE credential_id = 'pk-2'")).toBe("ACTIVE");
    expect(principal(backup, "support", now)!.status).toBe("REVOKED");
    expect(principal(backup, "treasury", now)!.status).toBe("ACTIVE");
    expect(one(backup, "SELECT status AS v FROM agent_tokens")).toBe("revoked");
    expect(one(backup, "SELECT status AS v FROM proposals")).toBe("NEEDS_REAPPROVAL");
    // The key that was replaced opens nothing, nor does no key at all; a new one does.
    for (const k of [leaked, fresh, undefined]) expect(keyMatches(backup, "sourcing", k, now)).toBe(false);
    expect(keyMatches(backup, "sourcing", rotatePrincipalKey(backup, "sourcing", "max", now).key, now)).toBe(true);
    // Started again: nothing more to end.
    expect(new EndedKept(backup, file).open(now)).toEqual([]);
  });

  it("the first of two signatures, of two people or of one person's two keys, does not wait for the second again; and code never pays that bill alone", () => {
    const terms = JSON.stringify({ kind: "supplier_payment", invoice_no: "INV-1", vendor: "Bergtex GmbH" });
    for (const table of ["cosignatures", "second_factors"] as const) {
      const db = ledger(table), at = join(dir, `${table}.jsonl`), kept = new EndedKept(db, at);
      ensureSecondKeyTables(db);
      db.prepare("DELETE FROM approvals").run();
      db.prepare("UPDATE proposals SET status = 'PENDING_APPROVAL', terms_json = ?").run(terms);
      const [col, v] = table === "cosignatures" ? ["approver", "Carla"] : ["factor", "passkey"];
      db.prepare(`INSERT INTO ${table} (proposal_id, credential_id, person, ${col}, terms_sha256, assertion_sha256, created_at) VALUES ('P-0001', 'pk-1', 'Carla', ?, ?, 's', 'x')`).run(v, sha);
      kept.open(now);
      const backup = copyOf(db);
      db.prepare("UPDATE proposals SET status = 'SUPERSEDED'").run();
      audit(db, "human", "test.no", null, {}, now);
      kept.keep(now);
      expect(refusedBefore(backup, JSON.parse(terms) as object)).toBeNull();
      expect(new EndedKept(backup, at).open(now), table).toEqual([{ kind: "approval", ref: sha }]);
      expect(one(backup, "SELECT status AS v FROM proposals")).toBe("NEEDS_REAPPROVAL");
      expect(refusedBefore(backup, JSON.parse(terms) as object)?.proposal_id).toBe("P-0001");
    }
  });

  it("a payment under the same number with other terms is another payment", () => {
    const db = ledger(), kept = new EndedKept(db, file);
    kept.open(now);
    const backup = copyOf(db);
    db.prepare("UPDATE proposals SET status = 'REJECTED'").run();
    audit(db, "human", "test.no", null, {}, now);
    kept.keep(now);
    backup.prepare("UPDATE proposals SET terms_sha256 = ?").run("b".repeat(64));
    expect(new EndedKept(backup, file).open(now)).toEqual([]);
    expect(one(backup, "SELECT status AS v FROM proposals")).toBe("APPROVED");
  });

  it("another world's ledger beside the same keys is left alone", () => {
    const a = ledger("one"), b = ledger("two"), kept = new EndedKept(a, file);
    kept.open(now);
    revokePrincipal(a, "sourcing", "gone", "max", now);
    kept.keep(now);
    expect(new EndedKept(b, file).open(now)).toEqual([]);
    expect(principal(b, "sourcing", now)!.status).toBe("ACTIVE");
  });
});

describe("the file", () => {
  it("one that does not read stops the start, and nothing in the ledger changes; a line cut off by a crash does not", () => {
    const db = ledger(), kept = new EndedKept(db, file);
    kept.open(now);
    revokePrincipal(db, "sourcing", "gone", "max", now);
    kept.keep(now);
    const whole = readFileSync(file, "utf8");
    writeFileSync(file, `not a line\n${whole}`);
    expect(() => new EndedKept(db, file).open(now)).toThrow(/does not read \(line 1\)/);
    writeFileSync(file, whole);
    appendFileSync(file, '{"v":1,"ledger":"');
    expect(() => new EndedKept(db, file).open(now)).not.toThrow();
    expect(readFileSync(file, "utf8")).toBe(whole);
  });

  it("each is written once, and a ledger that did not change is not read again", () => {
    const db = ledger(), kept = new EndedKept(db, file);
    kept.open(now);
    revokePrincipal(db, "sourcing", "gone", "max", now);
    expect(kept.keep(now)).toBe(1);
    expect(kept.keep(now)).toBe(0);
    audit(db, "system", "test.more", null, {}, now);
    expect(kept.keep(now)).toBe(0);
    expect(readFileSync(file, "utf8").trim().split("\n")).toHaveLength(1);
  });
});
