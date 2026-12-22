// The rollback drill (P17-034; docs/runbook.md "Rollback drill"). A rollback puts older code (wrangler rollback for a
// Worker, an older checkout for the runner) back on the same data; a restore puts older data back under the same code.
// Neither may bring back a revoked credential or pay a bill again. Here, with stand-ins only (no network):
//
//   1. an admin key removed from ADMIN_KEYS stays refused when the older configuration comes back (a Worker version
//      from before the removal, or an old copy of the secret), also when only the daily job saw the removal;
//   2. a company API key revoked, and the starter key the owner's passkey replaced, stay refused by a Worker started
//      fresh over the same database (a new isolate, the schema run again as on a version's first request);
//   3. a supplier payment paid before the runner is stopped and started again on the same ledger, older code or not,
//      is not sent again, and the restart's resume pays nothing; a ledger restored from before the payout plans it under
//      the same request id, which the bank refuses as a duplicate (as the sandbox did, 20 Nov).
//
// Breaks if any of those credentials works again after the rollback, or if a second transfer reaches the bank.
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { newAdminKey, observeAdminKeys } from "../cloud/src/adminKeys.js";
import { handle, type CloudEnv } from "../cloud/src/app.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { proposeInvoicePayment, seedTreasury } from "../src/agents/euroBill.js";
import { parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexError } from "../src/airwallex/client.js";
import type { NewTransfer, Transfer } from "../src/airwallex/port.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { resumeInterrupted } from "../src/policy/saga.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { ADMIN_TOKEN, ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";
import { approveSigned } from "./support/signedApproval.js";

let c: TestCloud | null = null;
const dirs: string[] = [];
afterEach(() => { c?.close(); c = null; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** The same Worker code started fresh over the same D1 and R2: no cache of the old isolate is carried over. */
async function freshWorker(env: CloudEnv, over: Partial<CloudEnv> = {}) {
  const again: CloudEnv = { ...env, ...over };
  await again.sql.exec(SCHEMA);
  return (method: string, path: string, key: string) => handle(new Request(`${ORIGIN}${path}`, { method, headers: { authorization: `Bearer ${key}`, ...(method === "GET" ? {} : { origin: ORIGIN }) } }), again);
}

describe("rollback drill: credentials", () => {
  it("an admin key removed from ADMIN_KEYS is refused when the configuration from before its removal comes back", async () => {
    c = testCloud();
    const cloud = c;
    const [old, kept] = await Promise.all([newAdminKey({ id: "max-old", scopes: ["read"], days: 30, now: cloud.clock.now }), newAdminKey({ id: "max-new", scopes: ["read"], days: 30, now: cloud.clock.now })]);
    // Each configuration names its revision (serial:<n>, raised on every change): only the newest may remove a key.
    const before = `serial:1\n${old.entry}\n${kept.entry}`;
    cloud.env.adminKeys = before;
    cloud.env.adminTokenSha256 = "";
    expect((await cloud.req("GET", "/v1/admin/companies", { key: old.key })).status).toBe(200);
    // The rotation: the old entry removed (a new Worker version, serial 2); one admin request sees it.
    cloud.env.adminKeys = `serial:2\n${kept.entry}`;
    expect((await cloud.req("GET", "/v1/admin/companies", { key: kept.key })).status).toBe(200);
    expect((await cloud.req("GET", "/v1/admin/companies", { key: old.key })).status).toBe(401);
    // The rollback: the version from before, with the old entry, on the same D1.
    const rolledBack = await freshWorker(cloud.env, { adminKeys: before });
    const r = await rolledBack("GET", "/v1/admin/companies", old.key);
    expect(r.status).toBe(401);
    expect(((await r.json()) as { error: string }).error).toMatch(/was removed from ADMIN_KEYS on 2026-11-08 and does not come back/);
    expect((await rolledBack("GET", "/v1/admin/companies", kept.key)).status).toBe(200);
  });

  it("the removal counts when only the daily job saw it, and the legacy token deleted stays deleted", async () => {
    c = testCloud();
    const cloud = c;
    const k = await newAdminKey({ id: "ops-q4", scopes: ["read"], days: 30, now: cloud.clock.now });
    const legacy = cloud.env.adminTokenSha256;
    const next = await newAdminKey({ id: "ops-q1", scopes: ["read"], days: 30, now: cloud.clock.now });
    await observeAdminKeys(cloud.env.sql, { adminKeys: `serial:1 ${k.entry}`, adminTokenSha256: legacy }, cloud.clock.now, true);
    // The key and the legacy token both leave (serial 2 lists the next key only); no admin request comes, the daily job runs.
    await observeAdminKeys(cloud.env.sql, { adminKeys: `serial:2 ${next.entry}`, adminTokenSha256: "" }, cloud.clock.now, true);
    const rolledBack = await freshWorker(cloud.env, { adminKeys: `serial:1 ${k.entry}`, adminTokenSha256: legacy });
    expect((await rolledBack("GET", "/v1/admin/companies", k.key)).status).toBe(401);
    expect((await rolledBack("GET", "/v1/admin/companies", ADMIN_TOKEN)).status).toBe(401);
  });

  it("a revoked company API key and the replaced starter key stay refused by a Worker started fresh on the same database", async () => {
    c = testCloud();
    const cloud = c;
    const t = await cloud.tenant("drill");
    const made = await cloud.req("POST", "/v1/keys", { key: t.session, body: { name: "accountant export", scopes: ["read"] } });
    const readKey = made.json.api_key as string;
    expect((await cloud.req("DELETE", `/v1/keys/${made.json.id as string}`, { key: t.key })).status).toBe(200);
    const rolledBack = await freshWorker(cloud.env);
    expect((await rolledBack("GET", "/v1/invoices", readKey)).status).toBe(401);
    expect((await rolledBack("GET", "/v1/invoices", t.starter)).status).toBe(401);
    expect((await rolledBack("GET", "/v1/invoices", t.key)).status).toBe(200);
  });
});

const text = readFileSync(new URL("../fixtures/stockline-licence-SLL-2026-11.txt", import.meta.url), "utf8");
const FAST = { delaysMs: [], sleep: async () => {} };

/** Airwallex as the sandbox answered a repeated create on 20 Nov: a request id it holds is a duplicate. */
class LiveLikeAirwallex extends FakeAirwallex {
  creates = 0;
  override async createTransfer(t: NewTransfer): Promise<Transfer> {
    this.creates++;
    const held = this.transfers.find((x) => x.requestId === t.requestId);
    if (held) throw new AirwallexError(400, "duplicate_request_id", { code: "duplicate_request_id", details: { id: held.id } }, "/transfers/create");
    return super.createTransfer(t);
  }
}

async function planAndApprove(db: DB, awx: FakeAirwallex) {
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(text), text);
  if (out.kind !== "proposed") throw new Error(out.reason);
  approveSigned(db, out.proposal.proposal_id, new Date(), "max");
  return out;
}

describe("rollback drill: payments", () => {
  it("a payment made before a restart on the same ledger is not sent again, by the executor or by the resume", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "rollback-drill-"));
    dirs.push(dir);
    const file = join(dir, "ledger.sqlite");
    const awx = new LiveLikeAirwallex();
    const db = openDb(file);
    await seedTreasury(db, awx, awx);
    const p = await planAndApprove(db, awx);
    await executeInvoicePayment(db, awx, awx, p.proposal.proposal_id, undefined, FAST);
    expect(awx.transfers.map((x) => x.status)).toEqual(["PAID"]);
    db.close();
    // The runner rolled back to an older checkout: the same ledger file, opened again.
    const again = openDb(file);
    await expect(executeInvoicePayment(again, awx, awx, p.proposal.proposal_id, undefined, FAST)).rejects.toThrow();
    const resumed = await resumeInterrupted(again, async (d, id) => { await executeInvoicePayment(d, awx, awx, id, undefined, FAST); }, new Date());
    expect(resumed).toEqual([]);
    expect(awx.creates).toBe(1);
    expect(awx.transfers).toHaveLength(1);
    again.close();
  });

  it("a ledger restored from before the payout plans it again under the same request id, and the bank refuses the second", async () => {
    const awx = new LiveLikeAirwallex();
    const db = permitTypedApprovals(openDb(":memory:"));
    await seedTreasury(db, awx, awx);
    const backup = db.serialize();
    const first = await planAndApprove(db, awx);
    await executeInvoicePayment(db, awx, awx, first.proposal.proposal_id, undefined, FAST);
    const restored = new Database(backup) as unknown as DB;
    const replay = await planAndApprove(restored, awx);
    expect(replay.terms.transfer_request_id).toBe(first.terms.transfer_request_id);
    await executeInvoicePayment(restored, awx, awx, replay.proposal.proposal_id, undefined, FAST).catch(() => undefined);
    expect(awx.creates).toBe(2);
    expect(awx.transfers).toHaveLength(1);
    expect(awx.transfers.map((x) => x.status)).toEqual(["PAID"]);
  });
});
