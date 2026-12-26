// What was ended on a company's own runner outlives the machine (P07-023; src/cloudsync/ended.ts, cloud/src/runnerEnded.ts):
// a new machine with an old copy of the ledger and no keys folder starts with the list kept in Purser Cloud, or does not
// start by itself. Through Purser Cloud's own routes, in a temporary folder, no network.
import Database from "better-sqlite3";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { bringEnded, EndedUnknown, sendEnded } from "../src/cloudsync/ended.js";
import type { CloudTarget } from "../src/cloudsync/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { ENDED_FILE, EndedKept, endedLedger } from "../src/ops/endedKept.js";
import { principal, revokePrincipal } from "../src/policy/principals.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const now = new Date("2026-12-26T10:00:00Z"), sha = "a".repeat(64);
let dir: string, c: TestCloud, t: TestTenant, away: boolean;
beforeEach(async () => { dir = mkdtempSync(join(tmpdir(), "ended-cloud-")); c = testCloud(); t = await c.tenant("northwind"); away = false; });
afterEach(() => { c.close(); rmSync(dir, { recursive: true, force: true }); });
const target = (tenant = t): CloudTarget => ({ url: "https://cloud.test", key: tenant.key, fetch: async (u, i) => {
  if (away) throw new Error("no route");
  const { pathname, search } = new URL(u);
  return (await c.req(i!.method!, pathname + search, { key: tenant.key, ...(i?.body ? { raw: String(i.body), headers: { "content-type": "application/json" } } : {}) })).res;
} });
const copyOf = (db: DB): DB => new Database((db as unknown as { serialize(): Buffer }).serialize()) as unknown as DB;
const value = (db: DB, sql: string) => (db.prepare(sql).get() as { v: string }).v;
const machine = (n: number) => join(dir, `m${n}-${ENDED_FILE}`);

/** A runner with a passkey, an agent and a signed payment; then a backup; then all three end, and the list goes up. */
async function before(send = true) {
  const db = openDb(":memory:");
  audit(db, "system", "test.first", null, { note: "one" }, now);
  db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, rp_id, origin, label, registration_json, enrolled_at, status) VALUES ('pk-1', 'pk', 0, 'rp', 'https://rp', 'pk-1', '{}', 'now', 'ACTIVE')").run();
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0001', 'supplier_payment', '{}', ?, 'x', 'APPROVED', 'x', 'x')").run(sha);
  db.prepare("INSERT INTO approvals (proposal_id, decision, approver, approved_sha256, method, typed_prefix, created_at) VALUES ('P-0001', 'APPROVED', 'u', ?, 'passkey', '', 'x')").run(sha);
  const kept = new EndedKept(db, machine(1));
  kept.open(now);
  if (send) await sendEnded(db, machine(1), target(), now);
  const backup = copyOf(db);
  db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
  revokePrincipal(db, "support", "lost", "max", now);
  db.prepare("UPDATE proposals SET status = 'NEEDS_REAPPROVAL'").run();
  kept.keep(now);
  if (send) expect(await sendEnded(db, machine(1), target(), now)).toBeGreaterThanOrEqual(3);
  return { db, backup };
}
const rows = () => c.env.sql.all<{ tenant_id: string; n: number; kind: string }>("SELECT tenant_id, n, kind FROM runner_ended ORDER BY tenant_id, n");

describe("a new machine with an old copy of the ledger and no keys folder", () => {
  it("starts with the list from Purser Cloud: the removed passkey, the revoked agent and the taken-back payment stay over", async () => {
    const { db, backup } = await before();
    const n = await bringEnded(backup, machine(2), target(), { now });
    expect(n).toBe((await rows()).length);
    expect(statSync(machine(2)).mode & 0o777).toBe(0o600);
    expect(readFileSync(machine(2), "utf8")).toBe(readFileSync(machine(1), "utf8"));
    new EndedKept(backup, machine(2)).open(now);
    expect(value(backup, "SELECT status AS v FROM passkeys")).toBe("REVOKED");
    expect(principal(backup, "support", now)!.status).toBe("REVOKED");
    expect(value(backup, "SELECT status AS v FROM proposals")).toBe("NEEDS_REAPPROVAL");
    // Nothing more to bring, and nothing more to send; the first machine's list goes on from where it was.
    expect(await bringEnded(backup, machine(2), target(), { now })).toBe(0);
    expect(await sendEnded(db, machine(1), target(), now)).toBe(0);
  });
  it("no answer: it waits for a person, who can say they looked; that is in the audit log", async () => {
    const { backup } = await before();
    away = true;
    await expect(bringEnded(backup, machine(2), target(), { now })).rejects.toThrow(EndedUnknown);
    await expect(bringEnded(backup, machine(2), target(), { now, checked: "000000000000" })).rejects.toThrow(/start once with --ended-checked=/);
    expect(existsSync(machine(2))).toBe(false);
    expect(await bringEnded(backup, machine(2), target(), { now, checked: endedLedger(backup)!.slice(0, 12) })).toBe(0);
    expect(value(backup, "SELECT event AS v FROM audit_log ORDER BY seq DESC LIMIT 1")).toBe("ended_list.checked");
    // The machine that has its own list starts without the cloud.
    expect(await bringEnded(backup, machine(1), target(), { now })).toBe(0);
  });
  it("without its connection to Purser Cloud it waits too, when this ledger ever sent a list; a runner that never did starts as before", async () => {
    const one = openDb(":memory:");
    audit(one, "system", "test.first", null, { note: "alone" }, now);
    expect(await bringEnded(one, machine(3), null, { now })).toBe(0);
    away = true;
    expect(await bringEnded(one, machine(3), target(), { now })).toBe(0); // nothing was ever enrolled: nothing can be over
    away = false;
    const { db } = await before();
    await expect(bringEnded(copyOf(db), machine(2), null, { now })).rejects.toThrow(/are not set/);
  });
});

describe("the same machine, day after day", () => {
  it("a runner on which nothing was ever ended starts without the cloud too, once it asked", async () => {
    const db = openDb(":memory:");
    audit(db, "system", "test.first", null, { note: "one" }, now);
    db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, rp_id, origin, label, registration_json, enrolled_at, status) VALUES ('pk-1', 'pk', 0, 'rp', 'https://rp', 'pk-1', '{}', 'now', 'ACTIVE')").run();
    away = true;
    await expect(bringEnded(db, machine(5), target(), { now })).rejects.toThrow(EndedUnknown);
    away = false;
    expect(await bringEnded(db, machine(5), target(), { now })).toBe(0);
    away = true;
    expect(await bringEnded(db, machine(5), target(), { now })).toBe(0);
  });
  it("an older keys folder, whose list is shorter than what this ledger sent, waits as a missing one does", async () => {
    const { db } = await before(), later = copyOf(db), lines = readFileSync(machine(1), "utf8").split("\n").filter(Boolean);
    writeFileSync(machine(6), `${lines[0]}\n`, { mode: 0o600 });
    away = true;
    await expect(bringEnded(later, machine(6), target(), { now })).rejects.toThrow(EndedUnknown);
    await expect(bringEnded(later, machine(6), null, { now })).rejects.toThrow(EndedUnknown);
    away = false;
    expect(await bringEnded(later, machine(6), target(), { now })).toBe(lines.length - 1);
    expect(readFileSync(machine(6), "utf8")).toBe(readFileSync(machine(1), "utf8"));
  });
  it("started by a person while the cloud was away, and something ended since: both lists become one, there and here, and no start asks again", async () => {
    const { backup } = await before(), first = readFileSync(machine(1), "utf8"), checked = endedLedger(backup)!.slice(0, 12);
    away = true;
    await bringEnded(backup, machine(7), target(), { now, checked });
    // The person's word holds: the next start does not ask for it again.
    expect(await bringEnded(backup, machine(7), target(), { now })).toBe(0);
    const kept = new EndedKept(backup, machine(7));
    kept.open(now);
    revokePrincipal(backup, "treasury", "lost", "max", now);
    expect(kept.keep(now)).toBe(1);
    away = false;
    expect(await bringEnded(backup, machine(7), target(), { now })).toBeGreaterThanOrEqual(3);
    const both = readFileSync(machine(7), "utf8");
    expect(both.startsWith(first)).toBe(true);
    expect(both.slice(first.length)).toMatch(/^\{[^\n]*"kind":"agent","ref":"treasury"[^\n]*\}\n$/);
    expect(await sendEnded(backup, machine(7), target(), now)).toBe(1);
    expect(await bringEnded(backup, machine(7), target(), { now })).toBe(0);
    new EndedKept(backup, machine(7)).open(now);
    expect(value(backup, "SELECT status AS v FROM passkeys")).toBe("REVOKED");
  });
  it("the cloud's list put back to an earlier day: what it lacks is sent again", async () => {
    const { db } = await before(), all = (await rows()).length;
    await c.env.sql.exec("DELETE FROM runner_ended");
    expect(await bringEnded(db, machine(1), target(), { now })).toBe(0);
    expect(await sendEnded(db, machine(1), target(), now)).toBe(all);
    expect(await rows()).toHaveLength(all);
  });
});

describe("a list that is not the one this runner sent", () => {
  it("altered, with a line left out, or shorter than this ledger sent: refused, and nothing of it is taken", async () => {
    const { db } = await before(), later = copyOf(db);
    for (const [change, back] of [
      ["UPDATE runner_ended SET ref = 'pk-9' WHERE n = 1", null],
      ["DELETE FROM runner_ended WHERE n = 2", null],
      ["DELETE FROM runner_ended WHERE n = (SELECT MAX(n) FROM runner_ended)", null],
      ["DELETE FROM runner_ended", null],
    ] as const) {
      void back;
      const all = await c.env.sql.all<Record<string, unknown>>("SELECT * FROM runner_ended");
      await c.env.sql.exec(change);
      await expect(bringEnded(copyOf(later), machine(2), target(), { now }), change).rejects.toThrow(EndedUnknown);
      expect(existsSync(machine(2))).toBe(false);
      await c.env.sql.exec("DELETE FROM runner_ended");
      for (const r of all) await c.env.sql.run(`INSERT INTO runner_ended (${Object.keys(r).join(", ")}) VALUES (${Object.keys(r).map(() => "?").join(", ")})`, Object.values(r) as never);
    }
    expect(await bringEnded(copyOf(later), machine(2), target(), { now })).toBe((await rows()).length);
  });
  it("the cloud only adds: another line under a number it has, a gap, a broken hash and another company's key write nothing", async () => {
    await before();
    const held = await rows(), ledger = (await c.env.sql.first<{ ledger: string }>("SELECT ledger FROM runner_ended"))!.ledger;
    const [first, last] = [(await c.env.sql.all<Record<string, unknown>>("SELECT n, kind, ref, at, prev, hash FROM runner_ended ORDER BY n")).at(0)!, (await c.env.sql.all<Record<string, unknown>>("SELECT n, kind, ref, at, prev, hash FROM runner_ended ORDER BY n")).at(-1)!];
    const post = async (lines: unknown[], key = t.key) => (await c.req("POST", "/v1/runner/ended", { key, body: { ledger, lines } })).status;
    expect(await post([{ ...first, ref: "pk-2" }])).toBe(200); // the number and hash are the kept line's: it stays as it was
    expect(await post([{ ...first, hash: "b".repeat(64) }])).toBe(409);
    expect(await post([{ ...last, n: (last.n as number) + 2 }])).toBe(409);
    expect(await post([{ ...last, n: (last.n as number) + 1, prev: last.hash }])).toBe(409);
    expect(await post([{ ...first, kind: "company" }])).toBe(400);
    expect(await rows()).toEqual(held);
    // Another company's key reads nothing of it, with the right ledger id in hand, and no key reads nothing at all.
    const other = await c.tenant("other");
    expect((await c.req("GET", `/v1/runner/ended?ledger=${ledger}`, { key: other.key })).json).toEqual({ items: [], n: 0, hash: ledger });
    expect((await c.req("GET", `/v1/runner/ended?ledger=${ledger}`, { key: null })).status).toBe(401);
    expect((await c.req("GET", "/v1/runner/ended?ledger=x", { key: t.key })).status).toBe(400);
  });
  it("a send that did not arrive is sent again whole, in order", async () => {
    const { db } = await before(false);
    away = true;
    await expect(sendEnded(db, machine(1), target(), now)).rejects.toThrow(/no route/);
    away = false;
    const n = await sendEnded(db, machine(1), target(), now);
    expect((await rows()).map((r) => r.n)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
  });
});
