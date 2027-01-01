// What the cloud has of a ledger, by the push itself: the batches a runner or an engine sends (src/cloudsync/client.ts), through POST /v1/sync,
// into a company of its own. And what it then says of an invoice's payment.
import { unsettledOf } from "../../cloud/src/billState.js";
import { standsOf } from "../../cloud/src/stands.js";
import { TenantDb } from "../../cloud/src/tenant.js";
import { batchesFor } from "../../src/cloudsync/client.js";
import type { DB } from "../../src/db/open.js";
import type { TestCloud, TestTenant } from "./cloud.js";

let n = 0;
/** What may be out of this invoice by the company's own copy, and where the first screen says that it stands. */
export async function lookAt(db: TenantDb, id: string): Promise<{ status: string; open: string[]; stand: string | null }> {
  const i = (await db.one<{ id: string; status: string; body_json: string }>("invoices", { id }))!, one = { id, status: i.status, proposal_id: (JSON.parse(i.body_json) as { proposal_id?: string | null }).proposal_id ?? null };
  return { status: i.status, open: (await unsettledOf(db, [one])).get(id)!.map((u) => u.why), stand: (await standsOf(db, [one])).get(id)?.stand ?? null };
}
export interface Pushed { tenant: TestTenant; db: TenantDb; /** Each payout by its request id, as it came in. */ payouts: Map<string, string>; of(id: string): ReturnType<typeof lookAt>; again(ledger: DB): Promise<Pushed> }
/** `into`: the company that has an earlier push already, whose rows stay where this one does not name them. */
export async function push(c: TestCloud, ledger: DB, into?: TestTenant): Promise<Pushed> {
  const tenant = into ?? await c.tenant(`pushed-${++n}`), state = into ? (await c.req("GET", "/v1/sync/state", { key: tenant.key })).json : { audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] };
  for (const b of batchesFor(ledger, state as never)) { const r = await c.req("POST", "/v1/sync", { key: tenant.key, body: b }); if (r.status !== 200) throw new Error(`the push: ${r.status} ${JSON.stringify(r.json)}`); }
  const db = new TenantDb(c.env.sql, tenant.id);
  return {
    tenant, db, payouts: new Map((await db.select<{ id: string; status: string }>("payments", {})).map((p) => [p.id, p.status])), again: (l) => push(c, l, tenant),
    of: (id) => lookAt(db, id),
  };
}
