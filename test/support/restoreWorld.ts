// A company's engine on both stand-in banks whose ledger can be put back to an earlier copy, for the restore tests: D1 and
// the banks keep what they have. "Airwallex" is the in-memory stand-in behind ids of Airwallex's shape; test money only.
import Database from "better-sqlite3";
import { nodeEngines } from "../../cloud/src/engine/node.js";
import type { Sql } from "../../cloud/src/store.js";
import { FakePayeeNames } from "../../src/airwallex/payeeName.js";
import type { Rails3 } from "../../src/airwallex/routedRail.js";
import type { DocStore } from "../../src/ap/docStore.js";
import type { DB } from "../../src/db/open.js";
import { FakeAirwallex } from "../../src/redteam/airwallex.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { expect } from "vitest";
import { ORIGIN, RP, setOwnAccount, TEST_CLOUD_DEFAULTS, testCloud, type TestCloud, type TestTenant } from "./cloud.js";

const OWN = { name: "Northwind Outdoor B.V.", iban: "BE68539007547034", bic: "GKCCBEBB" };

/** The stand-in with ids of Airwallex's shape; `down`: it answers nothing. */
export function asAirwallex(fake: FakeAirwallex, state: { down: boolean; asked: string[] }): Rails3 {
  const map = (re: RegExp, to: string) => { const f = (v: unknown): unknown => typeof v === "string" ? v.replace(re, to) : Array.isArray(v) ? v.map(f) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, f(x)])) : v; return f; };
  const out = map(/^([a-z]+)_(\d+)$/, "awx-$1-$2"), back = map(/^awx-([a-z]+)-(\d+)$/, "$1_$2");
  return new Proxy(fake, { get: (t, k) => {
    const f = (t as unknown as Record<string | symbol, unknown>)[k];
    if (typeof f !== "function") return f;
    return async (...a: unknown[]) => {
      if (k === "findTransferByRequestIdStrict") state.asked.push(String(a[0]));
      if (state.down) throw new Error("no answer");
      return out(await (f as (...x: unknown[]) => Promise<unknown>).apply(t, a.map(back)));
    };
  } }) as unknown as Rails3;
}

export interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string }
export interface World { c: TestCloud; t: TestTenant; db: () => DB; awx: FakeAirwallex; awxState: { down: boolean; asked: string[] }; d1: { silent: boolean }; phone: FakeAuthenticator; restore(copy: Buffer): void }
let open: TestCloud | null = null, counter = 0;
/** One count for every signature of the phone: a lower one than before is refused as a cloned key. */
export const nextCount = (): number => ++counter;
export const closeWorld = (): void => { open?.close(); open = null; };

/** A company with its engine on both banks, its own bank account set and its approval key made. */
export async function world(): Promise<World> {
  const c = testCloud({ tryIt: {} });
  open = c;
  const awx = new FakeAirwallex(), awxState = { down: false, asked: [] as string[] }, d1 = { silent: false };
  // The register's D1, which can go silent; everything else of the cloud keeps its database.
  const real = c.env.sql;
  const say = <T>(q: string, f: () => Promise<T>): Promise<T> => (d1.silent && /filed_payouts|awx_act_spend/.test(q) ? Promise.reject(new Error("D1 timed out")) : f());
  const sql: Sql = { ...real, run: (q, p) => say(q, () => real.run(q, p)), first: (q, p) => say(q, () => real.first(q, p)), all: (q, p) => say(q, () => real.all(q, p)), exec: (q) => say(q, () => real.exec(q)), batch: (s) => say(s.map((x) => x.sql).join(), () => real.batch(s)) };
  const ledgers = new Map<string, DB>();
  let copy: DB | null = null;
  // The documents outlive a restore here, as the ledger's copy names them.
  const kept = new Map<string, Buffer>();
  const docs: DocStore = { put: (sha, b) => { kept.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  const engines = () => nodeEngines({ sql, blobs: c.env.blobs, rpId: RP, origin: ORIGIN, now: () => c.clock.now, companyDefaults: TEST_CLOUD_DEFAULTS,
    awxStandIn: { rail: asAirwallex(awx, awxState), payees: Object.assign(new FakePayeeNames(), { confirmAll: true }) },
    onLedger: (id, l) => { ledgers.set(id, l); }, ledgerFor: () => copy, docsFor: () => docs });
  c.env.engine = engines();
  await real.exec("CREATE TABLE IF NOT EXISTS try_switches (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at TEXT)");
  for (const [k, v] of [["awx_act", "on"], ["awx_act_company_cents_day", "2000000"], ["awx_act_global_cents_day", "20000000"]] as const) await real.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, '')", [k, v]);
  const t = await c.tenant("northwind");
  const phone = new FakeAuthenticator("platform");
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
  const w: World = { c, t, db: () => ledgers.get(t.id)!, awx, awxState, d1, phone,
    restore: (b) => { copy = new Database(b) as unknown as DB; c.env.engine = engines(); } };
  await setAccount(w);
  return w;
}
const setAccount = async (w: World) => { const r = await setOwnAccount(w.c, w.t, OWN); expect(r.status, JSON.stringify(r.json)).toBe(200); };
export const snapshot = (w: World) => (w.db() as unknown as { serialize(): Buffer }).serialize();
export const pay = (w: World, id: string, own = true) => w.c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: w.t.session, ...(own ? { body: { from: "own_bank" } } : {}) });
export const sign = (w: World, p: Proposal) => w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.t.session, body: { terms_sha256: p.terms_sha256, credential: w.phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
export const files = (w: World) => (w.db().prepare("SELECT COUNT(*) AS n FROM bank_files").get() as { n: number }).n;
export const ridOf = (w: World, p: Proposal) => (w.db().prepare("SELECT json_extract(terms_json, '$.transfer_request_id') AS r FROM proposals WHERE proposal_id = ?").get(p.id) as { r: string }).r;

/** A bill of a supplier on file at the stand-in bank. */
export const plainBill = async (w: World) => ((await w.c.req("POST", "/v1/engine/samples/clean", { key: w.t.session })).json.invoice as { id: string }).id;
/** A bill of a supplier added at Airwallex, with the owner's passkey. */
export async function airwallexBill(w: World): Promise<string> {
  const id = ((await w.c.req("POST", "/v1/engine/samples/unknown", { key: w.t.session })).json.invoice as { id: string }).id;
  const added = await w.c.req("POST", `/v1/engine/invoices/${id}/supplier`, { key: w.t.session, body: { how: "Called their finance desk on the number in our contract file", street: "Havenweg 1", city: "Vlissingen", postcode: "4381 AA" } });
  expect(added.status, JSON.stringify(added.json)).toBeLessThan(300);
  expect((await sign(w, added.json.proposal as Proposal)).status).toBe(200);
  expect(w.awx.payoutBeneficiaries).toHaveLength(1);
  return id;
}
