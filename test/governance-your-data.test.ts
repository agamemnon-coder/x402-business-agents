// "Your data" (22 Dec 2026, governance; cloud/src/yourData.ts). The refusals first: a legal hold, which may name an
// order, is shown to an owner only, and another company's hold never; nothing here deletes or exports by itself. Then:
// who processes the data is the register the compliance documents use, how long it stays is the purge's own constants
// (never a second list), and what an erasure keeps says which and how long. No network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLOSE_DAYS } from "../cloud/src/pilotEnd.js";
import { ARCHIVE_YEARS, OFFBOARD_GRACE_DAYS, STATUTORY_TABLES } from "../cloud/src/privacy.js";
import { SECURITY_LOG_KEEP_DAYS } from "../cloud/src/securityLog.js";
import { IDEMPOTENCY_HOURS } from "../cloud/src/idempotency.js";
import { RECOVERY_APPROVED_KEEP_DAYS } from "../cloud/src/recovery.js";
import { erasureKeeps, processors, retention } from "../cloud/src/yourData.js";
import { ADMIN_TOKEN, addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
beforeEach(async () => { c = testCloud(); A = await c.tenant("data-co"); B = await c.tenant("other-data"); });
afterEach(() => c.close());
type Data = { processors: { name: string }[]; retention: { kind: string; how_long: string; then: string }[]; erasure_keeps: { what: string }[]; legal_hold?: { since: string; reason: string } | null };
const read = async (key: string, q = "") => (await c.req("GET", `/v1/records/data${q}`, { key })).json as Data;

describe("the refusals", () => {
  it("a legal hold is an owner's to read, this company's only; a viewer and a key without admin see none", async () => {
    const hold = await c.req("POST", `/v1/admin/tenants/${A.id}/legal-hold`, { key: ADMIN_TOKEN, body: { reason: "Request of the tax office, ref. 42" } });
    expect(hold.status, JSON.stringify(hold.json)).toBeLessThan(300);
    expect((await read(A.session)).legal_hold).toMatchObject({ reason: "Request of the tax office, ref. 42" });
    const v = await addPerson(c, "data-co", A.session, "viewer", "Vic Viewer");
    expect("legal_hold" in (await read(v.session))).toBe(false);
    const k = (await c.req("POST", "/v1/keys", { key: A.key, body: { name: "read", scopes: ["read"] } })).json.api_key as string;
    if (k) expect("legal_hold" in (await read(k))).toBe(false);
    expect((await read(B.session)).legal_hold).toBeNull();
    // Reads only: no route under it writes.
    expect((await c.req("POST", "/v1/records/data", { key: A.session, body: {} })).status).toBe(405);
  });
});

describe("the facts, from the code's own sources", () => {
  it("who processes it is the register, every provider in the product and none outside it", () => {
    const reg = JSON.parse(readFileSync("docs/compliance/third-parties.json", "utf8")) as { providers: { name: string; criticality: string }[] };
    expect(processors().map((p) => p.name)).toEqual(reg.providers.filter((p) => p.criticality !== "not-in-product").map((p) => p.name));
  });

  it("how long it stays is said with the purge's constants, in English and Dutch", async () => {
    const en = JSON.stringify(retention()), nl = JSON.stringify(retention(true));
    for (const s of [`${OFFBOARD_GRACE_DAYS} days`, `${ARCHIVE_YEARS} years`, `${CLOSE_DAYS} days after its end`, `${SECURITY_LOG_KEEP_DAYS} days`, `${RECOVERY_APPROVED_KEEP_DAYS} days`, `${IDEMPOTENCY_HOURS} hours`]) expect(en).toContain(s);
    for (const s of [`${OFFBOARD_GRACE_DAYS} dagen`, `${ARCHIVE_YEARS} jaar`, `${CLOSE_DAYS} dagen na het einde`]) expect(nl).toContain(s);
    expect(retention(true)).toHaveLength(retention().length);
    expect((await read(A.session, "?lang=nl")).retention[0]!.kind).toMatch(/^Boekhouding/);
  });

  it("an erasure keeps the signed terms, the hash chains and the bookkeeping, and says how long", () => {
    const k = erasureKeeps();
    expect(k.map((x) => x.what)).toEqual(["The terms a person signed and their signature", "The hash-chained audit log and ledger", `The bookkeeping (${STATUTORY_TABLES.length} kinds of record)`]);
    expect(k[2]!.how_long).toContain(`${ARCHIVE_YEARS} years`);
    expect(erasureKeeps(true)).toHaveLength(3);
  });
});
