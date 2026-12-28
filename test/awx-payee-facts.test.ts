// npm run awx-payee-facts (src/airwallex/payeeFacts.ts): what the sandbox answers to the check of the payee at the bank,
// as facts in fixed words. Read only, nothing of an answer printed, no address but the sandbox's.
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { beforeEach, expect, it } from "vitest";
import { sandboxFacts, sandboxOnly } from "../src/airwallex/payeeFacts.js";
import { openDb } from "../src/db/open.js";
import { ibanSha } from "../src/lib/ibanSha.js";
import { FakeAirwallexGateway } from "./fakes/airwallexGateway.js";

const NAME = "Bergtex Textil GmbH", IBAN = "NL91ABNA0417164300";
const BANKS = {
  IBAN: { bank_country_code: "NL", account_currency: "EUR", iban: IBAN, swift_code: "ABNANL2A", account_name: NAME },
  US: { bank_country_code: "US", account_currency: "USD", account_number: "123456789", account_routing_type1: "aba", account_routing_value1: "021000021", account_name: NAME },
  GB: { bank_country_code: "GB", account_currency: "GBP", account_number: "31926819", account_routing_type1: "sort_code", account_routing_value1: "601613", account_name: NAME },
};
let gate: FakeAirwallexGateway;
beforeEach(() => { gate = new FakeAirwallexGateway(); });
/** GET through the fake gateway; `answer` changes what it gives, `more` answers what it does not know. */
const getOf = (answer: (path: string, json: unknown) => unknown = (_p, j) => j, more: Record<string, unknown> = {}) => (async (path: string, query?: Record<string, string>) => {
  const known = more[query?.request_id ? `${path}?request_id=${query.request_id}` : path];
  if (known) return known;
  const r = await gate.call({ method: "GET", path, ...(query ? { query } : {}) } as never);
  if (!r.ok) throw Object.assign(new Error(`Airwallex ${path} for ${NAME} ${IBAN}`), { status: r.status });
  return answer(path, structuredClone(r.json));
}) as never;
const file = async (bank: Record<string, string>, methods = ["LOCAL", "SWIFT"]) =>
  ((await gate.call({ method: "POST", path: "/beneficiaries/create", body: { transfer_methods: methods, beneficiary: { bank_details: bank } } } as never)) as unknown as { json: { id: string } }).json.id;
const ledger = (id: string, iban: string) => {
  const db = openDb(":memory:");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'ABNANL2A', 'EUR', 'SWIFT')").run(id, NAME, iban.slice(-4), ibanSha(iban));
  return db;
};
const quiet = (lines: string[], ids: string[]) => { for (const secret of [NAME, "Bergtex", IBAN, "4300", "123456789", "6789", "31926819", "021000021", "601613", "ABNANL2A", ...ids]) expect(lines.join("\n")).not.toContain(secret); };

it("a payee per kind of account: its fields, whole, its methods, and what the check would say; none on file is an answer", async () => {
  const ids = [await file(BANKS.IBAN), await file(BANKS.US), await file(BANKS.GB)];
  const made = gate.calls.length, lines = await sandboxFacts(getOf(), ledger(ids[0]!, IBAN));
  expect(lines).toContain("IBAN: fields that came back: account_currency, account_name, bank_country_code, iban, swift_code");
  for (const s of ["IBAN", "US", "GB"]) expect(lines).toEqual(expect.arrayContaining([`${s}: account number whole: yes`, `${s}: transfer_methods there: yes`]));
  expect(lines).toContain("IBAN: the check would say: same");
  expect(lines.find((l) => l.startsWith("US: the check"))).toMatch(/not known: this payee is not in the ledger here/);
  expect(lines).toContain("CN: none on file");
  quiet(lines, ids);
  for (const c of gate.calls.slice(made)) expect(c).toMatch(/^GET /);
});

it("another account than the one on file: different", async () => {
  const id = await file(BANKS.IBAN);
  expect(await sandboxFacts(getOf(), ledger(id, "DE89370400440532013000"))).toContain("IBAN: the check would say: different");
});

it.each([["stars", "**************4300"], ["X", "NL91XXXXXXXXXX4300"], ["the last four only", "4300"]])("a sandbox that masks (%s): not whole, and unreadable instead of different", async (_how, shown) => {
  const id = await file(BANKS.IBAN);
  const lines = await sandboxFacts(getOf((p, j) => { if (p.endsWith(id)) (j as { beneficiary: { bank_details: { iban: string } } }).beneficiary.bank_details.iban = shown; return j; }), ledger(id, IBAN));
  expect(lines).toEqual(expect.arrayContaining(["IBAN: account number whole: no", "IBAN: the check would say: unreadable"]));
  quiet(lines, [id]);
});

it("no transfer methods, a payee that cannot be read, a list that cannot: each said, without a word of the error", async () => {
  const id = await file(BANKS.IBAN, []);
  expect(await sandboxFacts(getOf(), null)).toEqual(expect.arrayContaining(["IBAN: transfer_methods there: no", "IBAN: the check would say: unreadable"]));
  const refuse = (hit: (p: string) => boolean) => sandboxFacts(getOf((p, j) => { if (hit(p)) throw Object.assign(new Error(`${NAME} ${IBAN}`), { status: 403 }); return j; }), null);
  const one = await refuse((p) => p.endsWith(id)), all = await refuse((p) => p === "/beneficiaries");
  expect(one).toContain("IBAN: could not be read (Airwallex answered 403); the check would say: unreadable");
  expect(all).toContain("IBAN: not known: the payees could not be read (Airwallex answered 403)");
  quiet([...one, ...all], [id]);
});

it("a value used as a field name is counted, not printed", async () => {
  await file({ ...BANKS.IBAN, [IBAN]: "x", "Bergtex Textil GmbH": "y", bergtex: "z" });
  const lines = await sandboxFacts(getOf(), null);
  expect(lines.find((l) => l.startsWith("IBAN: fields"))).toMatch(/\(and 3 not on Purser's list\)$/);
  quiet(lines, []);
});

const BOOKED = "a transfer booked from a batch", DRAFT = "GET /transfers?request_id= lists a line of a batch still DRAFTING";
const batches = (over: Record<string, unknown> = {}) => ({
  "/batch_transfers": { items: [{ id: "btr-draft", status: "DRAFTING" }, { id: "btr-done", status: "BOOKED" }] },
  "/batch_transfers/btr-draft/items": { items: [{ request_id: "line-draft", transfer_id: null }] },
  "/batch_transfers/btr-done/items": { items: [{ request_id: "line-done", transfer_id: "tr-done" }] },
  "/transfers/tr-done": { id: "tr-done", request_id: "line-done", beneficiary_id: "ben-9", beneficiary: { bank_details: { account_name: NAME } } },
  ...over,
});
it("a batch: whether its transfer keeps the line's request_id and names its payee, and whether a drafted line is listed", async () => {
  const lines = await sandboxFacts(getOf(undefined, batches()), null);
  expect(lines).toEqual(expect.arrayContaining([`${BOOKED} keeps the line's own request_id: yes`, `${BOOKED} names its payee: beneficiary id yes, name yes`, `${DRAFT}: no`]));
  quiet(lines, ["btr-draft", "btr-done", "line-draft", "line-done", "tr-done", "ben-9"]);
  const other = await sandboxFacts(getOf(undefined, batches({ "/transfers/tr-done": { id: "tr-done", request_id: "its-own" }, "/transfers?request_id=line-draft": { items: [{ request_id: "line-draft" }] } })), null);
  expect(other).toEqual(expect.arrayContaining([`${BOOKED} keeps the line's own request_id: no`, `${BOOKED} names its payee: beneficiary id no, name no`, `${DRAFT}: yes`]));
  const unfiltered = await sandboxFacts(getOf(undefined, batches({ "/transfers?request_id=line-draft": { items: [{ request_id: "another" }] } })), null);
  expect(unfiltered).toContain(`${DRAFT}: not known: the list was not filtered by request_id`);
});
it("no batch: not known, and none is made", async () => {
  const lines = await sandboxFacts(getOf(undefined, { "/batch_transfers": { items: [] } }), null);
  expect(lines.filter((l) => l.endsWith("not known: no batch found"))).toHaveLength(3);
  expect(gate.calls.every((c) => c.startsWith("GET "))).toBe(true);
});

const FOUND = "GET /transfers?request_id= returns exactly the one transfer with that request_id", OURS = `${FOUND} (a transfer of this ledger)`;
it("an ordinary transfer: found alone under its request_id, or not; none there is an answer, and none is made", async () => {
  const db = ledger("ben-1", IBAN), mine = { id: "tr-ours", request_id: "rid-ours" };
  db.pragma("foreign_keys = OFF");
  const row = db.prepare("INSERT INTO transfers (request_id, transfer_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, ?, '1.00', 'EUR', 'SWIFT', '0.00', 'PAID', ?, ?)");
  row.run("rid-gone", "tr-gone", "X-1", "a".repeat(64), "2026-12-24T10:00:00Z"); // made at another sandbox or the simulated bank
  row.run("rid-ours", "tr-ours", "X-2", "b".repeat(64), "2026-12-23T10:00:00Z");
  const none = { "/batch_transfers": { items: [] } };
  const say = async (found: unknown, l: typeof db | null = db) => (await sandboxFacts(getOf(undefined, { ...none, "/transfers/tr-ours": mine, "/transfers": { items: [{ id: "tr-x", request_id: "rid-ours" }] }, "/transfers?request_id=rid-ours": found }), l)).at(-1)!;
  expect(await say({ items: [mine] })).toBe(`${OURS}: yes`);
  for (const items of [[], [mine, { id: "tr-2", request_id: "rid-ours" }], [{ id: "tr-2", request_id: "rid-2" }]]) expect(await say({ items })).toBe(`${OURS}: no`);
  expect(await say({ items: [mine], has_more: true })).toBe(`${OURS}: no`);
  expect(await say({ items: [{ id: "tr-x", request_id: "rid-ours" }] }, null)).toBe(`${FOUND} (a transfer the sandbox lists, not known to be Purser's): yes`);
  expect((await sandboxFacts(getOf(undefined, { ...none, "/transfers": { items: [] } }), db)).at(-1)).toBe(`${FOUND}: no such transfer in this sandbox`);
  quiet([await say({ items: [mine] })], ["tr-ours", "rid-ours", "tr-gone"]);
  expect(gate.calls.every((c) => c.startsWith("GET "))).toBe(true);
});

it("refuses tokens over OAuth: they would come from an address it does not know", () => {
  expect(() => sandboxOnly({ AIRWALLEX_OAUTH: "on", PURSER_CLOUD_URL: "https://cloud.example" })).toThrow(/AIRWALLEX_OAUTH is on.*nothing was read/);
  expect(() => sandboxOnly({ AIRWALLEX_OAUTH: "off" })).not.toThrow();
});

it("another account that comes back incomplete: different, not unreadable", async () => {
  const id = await file(BANKS.IBAN, []);
  expect(await sandboxFacts(getOf(), ledger(id, "DE89370400440532013000"))).toContain("IBAN: the check would say: different");
});

it("refuses a production address before anything is read", () => {
  for (const url of ["https://api.airwallex.com/api/v1", "http://api.sandbox.airwallex.com/api/v1", "https://api.sandbox.airwallex.com.evil.example/api/v1", "https://example.com"]) expect(() => sandboxOnly({ AIRWALLEX_BASE_URL: url })).toThrow(/not Airwallex's sandbox/);
  expect(() => sandboxOnly({ AIRWALLEX_BASE_URL: "https://api.sandbox.airwallex.com/api/v1" })).not.toThrow();
  expect(() => sandboxOnly({})).not.toThrow();
  expect(() => sandboxOnly({ AIRWALLEX_BASE_URL: "api.airwallex.com/api/v1" })).toThrow(/nothing was read/);
  const run = (env: Record<string, string>) => spawnSync(process.execPath, ["--import", "tsx", "src/cli/awxPayeeFacts.ts"], { cwd: resolve(import.meta.dirname, ".."), env: { PATH: process.env.PATH ?? "", ...env }, encoding: "utf8" });
  const live = run({ AIRWALLEX_BASE_URL: "https://api.airwallex.com/api/v1", AIRWALLEX_CLIENT_ID: "made-up-id", AIRWALLEX_API_KEY: "made-up-key" });
  expect([live.status, live.stdout]).toEqual([2, ""]);
  expect(live.stderr).toMatch(/not Airwallex's sandbox; nothing was read/);
  expect(run({})).toMatchObject({ status: 2, stdout: "", stderr: expect.stringMatching(/needs the Airwallex sandbox keys/) as string });
}, 60_000);
