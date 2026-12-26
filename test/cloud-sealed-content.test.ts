// The papers a company gives Purser Cloud (24 Dec 2026, scratch design of the seals, part C; cloud/src/sealedContent.ts):
// its KYB form with its owners' names (headless_kyb), the exact terms of an ask, a supplier's bank account among them
// (headless_asks), and Purser's own identity check of a pilot company (pilot_kyb) stand AES-256-GCM sealed in the
// database. Refused first: a value moved to another company's row, or altered, is never shown and an ask that does not
// open is never filed; with a sealing key that cannot be used nothing is stored readable. Then what must keep working:
// the company reads its form and its asks as before, both exports hold them in readable form, older plain rows are read
// and sealed by the daily job, a company's own key takes them over, and the identity check outlives the company's keys.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { askTermsSha256 } from "../src/headless/terms.js";
import { checkKyb, KYB_TABLE, kybOf, recordKyb } from "../cloud/src/pilotKyb.js";
import { stageExport } from "../cloud/src/exports.js";
import { exportTenant, purgeExpired, SECRET_COLUMNS } from "../cloud/src/privacy.js";
import { OWN_CONTENT, OWN_KEYS_ID, SEALED_CONTENT } from "../cloud/src/sealedContentColumns.js";
import { fieldKeyring, isSealed, resealAll, useFieldKey } from "../cloud/src/sealedFields.js";
import { sealedData } from "../cloud/src/yourData.js";
import { rotateTenantDek } from "../cloud/src/tenantDek.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { recordTestKyb, testKyb } from "./support/pilotKyb.js";

// Made-up names; the IBAN is the ECB's published example number.
const OWNER = "Zelda Quackenbush", LEGAL = "Quackenbush Tents B.V.", IBAN = "NL91ABNA0417164300";
const FORM = { company: { legal_name: LEGAL, registration_no: "87654321", country: "NL", address: "Kade 1, Rotterdam" }, ubos: [{ name: OWNER, ownership_pct: 60, country: "NL" }] };
const SUPPLIER = { name: "Vlinder Verf BV", iban: IBAN, country: "NL", reason: "the new paint supplier" };

let c: TestCloud, t: TestTenant, other: TestTenant, owner: string;
beforeEach(async () => { c = testCloud(); t = await c.tenant("papers-co"); other = await c.tenant("other-papers"); owner = t.session; });
afterEach(() => { useFieldKey(undefined); c.close(); });

const rows = (sql: string, p: string[]) => c.env.sql.all<Record<string, string>>(sql, p);
const kybRow = async (id = t.id) => (await rows("SELECT * FROM headless_kyb WHERE tenant_id = ?", [id]))[0]!;
const askRow = async (id: string) => (await rows("SELECT * FROM headless_asks WHERE id = ?", [id]))[0]!;
const pilotRow = async (id = t.id) => (await rows("SELECT * FROM pilot_kyb WHERE tenant_id = ?", [id]))[0]!;
const saveForm = () => c.req("POST", "/v1/headless/kyb", { key: owner, body: FORM });
const ask = async () => {
  const r = await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "supplier", terms: SUPPLIER } });
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return (r.json.ask as { id: string }).id;
};
const PII = [OWNER, LEGAL, "87654321", "Kade 1"];

describe("what the database holds", () => {
  it("the KYB form and its owners' names are sealed; the status and the dates stay readable", async () => {
    expect((await saveForm()).status).toBe(200);
    const r = await kybRow();
    for (const s of PII) expect(JSON.stringify(r)).not.toContain(s);
    expect(isSealed(r.company_json!)).toBe(true);
    expect(isSealed(r.ubos_json!)).toBe(true);
    expect(r.status).toBe("sandbox_complete");
    // The company reads it as before.
    expect((await c.req("GET", "/v1/headless/kyb", { key: owner })).json).toMatchObject({ company: FORM.company, ubos: FORM.ubos, status: "sandbox_complete" });
  });

  it("an ask's terms, a supplier's bank account among them, are sealed; the ask is read and listed as before", async () => {
    const id = await ask();
    const r = await askRow(id);
    expect(JSON.stringify(r)).not.toContain(IBAN);
    expect(JSON.stringify(r)).not.toContain("Vlinder");
    expect(isSealed(r.terms_json!)).toBe(true);
    const one = (await c.req("GET", `/v1/headless/asks/${id}`, { key: owner })).json.ask as { terms: unknown };
    expect(one.terms).toMatchObject(SUPPLIER);
    const list = (await c.req("GET", "/v1/headless/asks", { key: owner })).json.asks as { id: string; terms: unknown }[];
    expect(list.find((a) => a.id === id)!.terms).toMatchObject(SUPPLIER);
  });

  it("no plain SHA-256 of an ask's terms stands in its row: an account number cannot be guessed back from it", async () => {
    const r = await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "payment", terms: { extracted: { supplier_name: "Vlinder Verf BV", iban: IBAN, amount_cents: 125_000, currency: "EUR", invoice_no: "V-77" } } } });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    const made = r.json.ask as { id: string; terms: Record<string, unknown>; terms_sha256: string };
    // The one who asked, a reader and an auditor all get the hash, to compute again from the terms.
    expect(made.terms_sha256).toBe(askTermsSha256("payment", made.terms));
    const stored = JSON.stringify(await askRow(made.id));
    expect(stored).not.toContain(made.terms_sha256);
    expect(stored).not.toMatch(/[0-9a-f]{64}/);
    expect((await c.req("GET", `/v1/headless/asks/${made.id}`, { key: owner })).json.ask).toMatchObject({ terms_sha256: made.terms_sha256 });
    const link = await c.req("POST", "/v1/headless/auditor-links", { key: owner, headers: await stepUpHeaders(c, owner, t.ownerPasskey), body: { days: 1, label: "Audit" } });
    const seen = (await c.req("GET", new URL(link.json.url as string).pathname)).json.asks as { canonical_terms: string; terms_sha256: string }[];
    expect(seen).toHaveLength(1);
    expect(createHash("sha256").update(seen[0]!.canonical_terms).digest("hex")).toBe(made.terms_sha256);
    expect(seen[0]!.terms_sha256).toBe(made.terms_sha256);
  });

  it("the identity check of a pilot company: names, number and screening are sealed, the check reads as recorded", async () => {
    await recordTestKyb(c.env.sql, t.id, c.clock.now);
    const r = await pilotRow();
    for (const s of ["Test Signatory", "12345678", "pilot.example", "test company"]) expect(JSON.stringify(r)).not.toContain(s);
    // Under Purser's own data key, not the company's.
    expect(await rows("SELECT tenant_id FROM tenant_deks WHERE id = ?", [r.signatory_name!.split(".")[1]!])).toEqual([{ tenant_id: OWN_KEYS_ID }]);
    expect(isSealed(r.screening_json!)).toBe(true);
    // What the daily job needs to delete it in time, and what the check decided, stay readable.
    expect(r.keep_until).toMatch(/^\d{4}-12-31$/);
    expect(await kybOf(c.env.sql, t.id)).toMatchObject({ signatory_name: "Test Signatory", registration_number: "12345678", country: "NL", domain_match: true });
  });
});

describe("the refusals", () => {
  it("a paper moved to another company's row, or altered, does not open: not shown, reported, and the form can be filled in again", async () => {
    await saveForm();
    const mine = await kybRow();
    expect((await c.req("POST", "/v1/headless/kyb", { key: other.session, body: { ...FORM, ubos: [] } })).status).toBe(200);
    await c.env.sql.run("UPDATE headless_kyb SET ubos_json = ? WHERE tenant_id = ?", [mine.ubos_json!, other.id]);
    const seen = await c.req("GET", "/v1/headless/kyb", { key: other.session });
    expect(seen.status).toBe(409);
    expect(seen.json.code).toBe("kyb_does_not_open");
    expect(JSON.stringify(seen.json)).not.toContain(OWNER);
    expect(await rows("SELECT kind FROM security_events WHERE tenant_id = ? AND kind = 'sealed.unopenable'", [other.id])).toHaveLength(1);
    // The company's own two papers are not interchangeable either: each is bound to its column.
    await c.env.sql.run("UPDATE headless_kyb SET company_json = ubos_json WHERE tenant_id = ?", [t.id]);
    expect((await c.req("GET", "/v1/headless/kyb", { key: owner })).status).toBe(409);
    expect((await saveForm()).status).toBe(200);
    expect((await c.req("GET", "/v1/headless/kyb", { key: owner })).json.ubos).toEqual(FORM.ubos);
  });

  it("an ask whose terms do not open, or are not the terms asked, is never filed; it is listed as such and can be rejected", async () => {
    const [a, b] = [await ask(), await ask()];
    const cfo = await addPerson(c, "papers-co", t.session, "cfo", "Casey CFO");
    await c.env.sql.run("UPDATE headless_asks SET terms_json = ? WHERE id = ?", [(await askRow(b)).terms_json!, a]);
    // Someone who writes the database puts readable terms of their own in the place of the sealed ones.
    await c.env.sql.run("UPDATE headless_asks SET kind = 'pause_agent', terms_json = ? WHERE id = ?", [JSON.stringify({ agent: "all" }), b]);
    c.env.engine = (() => ({ emergencyStop: async () => { throw new Error("the engine was asked"); } })) as never;
    expect((await c.req("POST", `/v1/headless/asks/${a}/file`, { key: cfo.session, body: {} })).json).toMatchObject({ code: "ask_does_not_open" });
    expect((await c.req("POST", `/v1/headless/asks/${b}/file`, { key: cfo.session, body: {} })).json).toMatchObject({ code: "ask_altered" });
    expect((await c.req("GET", `/v1/headless/asks/${a}`, { key: owner })).status).toBe(409);
    const list = (await c.req("GET", "/v1/headless/asks", { key: owner })).json.asks as { id: string; terms: unknown; does_not_open?: boolean }[];
    expect(list.find((x) => x.id === a)).toMatchObject({ terms: null, does_not_open: true });
    expect((await c.req("POST", `/v1/headless/asks/${a}/reject`, { key: cfo.session, body: {} })).json.ask).toMatchObject({ status: "rejected", terms: null });
  });

  it("a run writes so many papers and no more, says how many are left, and the next one finishes", async () => {
    useFieldKey(null);
    for (let i = 0; i < 3; i++) await ask();
    useFieldKey(undefined);
    const now = c.clock.now;
    expect(await resealAll(c.env.sql, now, 4)).toMatchObject({ content: 4, left: 2, unopenable: 0 });
    expect(await resealAll(c.env.sql, now, 4)).toMatchObject({ content: 2, left: 0, unopenable: 0 });
    expect(await resealAll(c.env.sql, now, 4)).toMatchObject({ content: 0, left: 0 });
    expect(((await c.req("GET", "/v1/headless/asks", { key: t.key })).json.asks as { terms: unknown }[]).map((x) => x.terms)).toEqual([SUPPLIER, SUPPLIER, SUPPLIER]);
  });

  it("an ask whose hash does not open, or is another ask's, is never filed", async () => {
    const [a, b, d] = [await ask(), await ask(), await ask()];
    const cfo = await addPerson(c, "papers-co", t.session, "cfo", "Casey CFO");
    await c.env.sql.run("UPDATE headless_asks SET terms_sha256 = ? WHERE id = ?", [(await askRow(b)).terms_sha256!, a]);
    await c.env.sql.run("UPDATE headless_asks SET terms_sha256 = ? WHERE id = ?", ["ab".repeat(32), b]);
    // The terms' own sealed value in the hash's place: each is bound to its column.
    await c.env.sql.run("UPDATE headless_asks SET terms_sha256 = terms_json WHERE id = ?", [d]);
    for (const [id, code] of [[a, "ask_does_not_open"], [b, "ask_altered"], [d, "ask_does_not_open"]] as const) {
      c.env.engine = (() => ({})) as never;
      expect((await c.req("POST", `/v1/headless/asks/${id}/file`, { key: cfo.session, body: {} })).json, id).toMatchObject({ code });
    }
    const list = (await c.req("GET", "/v1/headless/asks", { key: owner })).json.asks as { id: string; terms: unknown; terms_sha256: unknown }[];
    expect(list.find((x) => x.id === a)).toMatchObject({ terms: null, terms_sha256: null, does_not_open: true });
  });

  it("a cloud whose sealing key is away, or is no key, stores nothing readable; one that never had a key keeps them readable and seals them later", async () => {
    // Never had one: no data key in the database.
    useFieldKey(null);
    expect((await saveForm()).status).toBe(200);
    expect(await kybRow()).toMatchObject({ ubos_json: JSON.stringify(FORM.ubos) });
    useFieldKey(undefined);
    expect((await resealAll(c.env.sql, c.clock.now)).content).toBe(2);
    expect(isSealed((await kybRow()).ubos_json!)).toBe(true);
    const before = await kybRow();
    for (const key of [null, "not-a-key"]) {
      useFieldKey(key);
      const r = await c.req("POST", "/v1/headless/kyb", { key: owner, body: { ...FORM, ubos: [] } });
      expect(r.status, String(key)).toBe(409);
      expect(r.json.error).toMatch(/nothing was stored/);
      expect((await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "supplier", terms: SUPPLIER } })).status).toBe(409);
      await expect(recordTestKyb(c.env.sql, t.id, c.clock.now)).rejects.toThrow(/nothing was stored/);
    }
    useFieldKey(undefined);
    expect(await kybRow()).toEqual(before);
    expect(await rows("SELECT id FROM headless_asks WHERE tenant_id = ?", [t.id])).toEqual([]);
  });

  it("an identity check that does not open is refused, never read as none or as done", async () => {
    await recordTestKyb(c.env.sql, t.id, c.clock.now);
    await recordTestKyb(c.env.sql, other.id, c.clock.now);
    await c.env.sql.run("UPDATE pilot_kyb SET signatory_name = ? WHERE tenant_id = ?", [(await pilotRow(other.id)).signatory_name!, t.id]);
    await expect(kybOf(c.env.sql, t.id)).rejects.toMatchObject({ code: "kyb_does_not_open" });
  });
});

describe("what keeps working", () => {
  it("both exports hold the papers in readable form, and still none of the secrets", async () => {
    await saveForm();
    await ask();
    await recordTestKyb(c.env.sql, t.id, c.clock.now);
    const out = await exportTenant(c.env.sql, t.id) as Record<string, Record<string, string>[]>;
    expect(JSON.parse(out.headless_kyb![0]!.ubos_json!)).toEqual(FORM.ubos);
    expect(JSON.parse(out.headless_kyb![0]!.company_json!)).toEqual(FORM.company);
    expect(JSON.parse(out.headless_asks![0]!.terms_json!)).toMatchObject(SUPPLIER);
    expect(out.pilot_kyb![0]).toMatchObject({ signatory_name: "Test Signatory", registration_number: "12345678" });
    expect(JSON.stringify(out)).not.toMatch(/"v4\.[A-Za-z0-9_-]{8}\./);
    // The staged export, as files.
    await stageExport(c.env.sql, c.env.blobs, t.id, "u_test", c.clock.now);
    const parts = await c.env.blobs.list(`exports/${t.id}/`);
    const text = (await Promise.all(parts.map(async (k) => new TextDecoder().decode((await c.env.blobs.get(k))!)))).join("\n");
    for (const s of [OWNER, IBAN, "Test Signatory"]) expect(text).toContain(s);
    // One list for what never leaves, another for what does: a paper is never taken for a secret.
    for (const table of [...Object.keys(SEALED_CONTENT), ...Object.keys(OWN_CONTENT)]) expect(SECRET_COLUMNS[table]).toBeUndefined();
  });

  it("a paper that does not open leaves the export as null, named, and never as the sealed text", async () => {
    await saveForm();
    await c.env.sql.run("UPDATE headless_kyb SET ubos_json = company_json WHERE tenant_id = ?", [t.id]);
    const row = ((await exportTenant(c.env.sql, t.id)).headless_kyb as Record<string, unknown>[])[0]!;
    expect(row).toMatchObject({ ubos_json: null, does_not_open: ["ubos_json"] });
    expect(JSON.parse(row.company_json as string)).toEqual(FORM.company);
    // The staged export says it where it is read: in the signed manifest, the answer and the company's security event.
    const missing = { values: 1, columns: ["headless_kyb.ubos_json"] };
    expect((await exportTenant(c.env.sql, t.id)).does_not_open).toEqual(missing);
    const r = await c.req("POST", "/v1/export/staged", { key: t.key });
    expect(r.status, JSON.stringify(r.json)).toBe(201);
    expect(r.json.does_not_open).toEqual(missing);
    const manifest = JSON.parse(new TextDecoder().decode((await c.env.blobs.get((await c.env.blobs.list(`exports/${t.id}/`)).find((k) => k.includes("manifest"))!))!)) as Record<string, unknown>;
    expect(manifest.does_not_open).toEqual(missing);
    expect(JSON.parse((await rows("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'export.staged'", [t.id]))[0]!.detail_json!)).toMatchObject({ does_not_open: missing });
  });

  it("older readable rows are read as they are, and the daily job seals each without losing one", async () => {
    const id = await ask();
    const sha = askTermsSha256("supplier", SUPPLIER);
    await c.env.sql.run("UPDATE headless_asks SET terms_json = ?, terms_sha256 = ? WHERE id = ?", [JSON.stringify(SUPPLIER), sha, id]);
    await c.env.sql.run("INSERT INTO headless_kyb (tenant_id, id, company_json, ubos_json, status, updated_at, updated_by) VALUES (?, 'kyb', ?, ?, 'sandbox_complete', ?, 'u')", [t.id, JSON.stringify(FORM.company), JSON.stringify(FORM.ubos), c.clock.now.toISOString()]);
    await c.env.sql.exec(KYB_TABLE);
    await c.env.sql.run(`INSERT INTO pilot_kyb VALUES (?, 'Oud BV', '1', 'NL', 'Old Name', 'oud.example', 'oud.example', 1, NULL, ?, NULL, 'platform:x', ?, '2033-12-31')`, [t.id, JSON.stringify(testKyb("Oud BV", c.clock.now).screening), c.clock.now.toISOString()]);
    expect((await c.req("GET", "/v1/headless/kyb", { key: owner })).json.ubos).toEqual(FORM.ubos);
    expect(await kybOf(c.env.sql, t.id)).toMatchObject({ signatory_name: "Old Name" });
    const r = await resealAll(c.env.sql, c.clock.now);
    // One ask and its hash, two papers of the form, seven filled columns of the check.
    expect(r).toMatchObject({ content: 11, unopenable: 0, left: 0 });
    expect(JSON.stringify([await askRow(id), await kybRow(), await pilotRow()])).not.toMatch(new RegExp(`Quackenbush|Vlinder|Old Name|NL91|${sha}`));
    expect((await c.req("GET", `/v1/headless/asks/${id}`, { key: owner })).json.ask).toMatchObject({ terms: SUPPLIER, terms_sha256: sha });
    expect(await kybOf(c.env.sql, t.id)).toMatchObject({ company_name: "Oud BV", potential_hit_review: null });
    expect((await resealAll(c.env.sql, c.clock.now)).content).toBe(0);
  });

  it("a rotated data key is deleted only after every paper under it was sealed again, the company's and Purser's own", async () => {
    await saveForm();
    await recordTestKyb(c.env.sql, t.id, c.clock.now);
    const ring = (await fieldKeyring())!;
    await rotateTenantDek(c.env.sql, ring, t.id, "fields", c.clock.now);
    await rotateTenantDek(c.env.sql, ring, OWN_KEYS_ID, "fields", c.clock.now);
    // The value of a row that does not open now names the retired key: the key stays.
    const late = new Date(c.clock.now.getTime() + 3 * 86_400_000);
    expect(await resealAll(c.env.sql, late)).toMatchObject({ content: 9, destroyed: 2, unopenable: 0 });
    expect(await kybOf(c.env.sql, t.id)).toMatchObject({ signatory_name: "Test Signatory" });
    expect((await c.req("GET", "/v1/headless/kyb", { key: owner })).json.ubos).toEqual(FORM.ubos);
  });

  it("the identity check still opens after the company, its form and its keys are deleted", async () => {
    await saveForm();
    await recordTestKyb(c.env.sql, t.id, c.clock.now);
    await c.env.sql.run("UPDATE tenants SET closed_at = ?, purge_after = ? WHERE id = ?", [c.clock.now.toISOString(), c.clock.now.toISOString().slice(0, 10), t.id]);
    const later = new Date(c.clock.now.getTime() + 2 * 86_400_000);
    expect(await purgeExpired(c.env.sql, c.env.blobs, later)).toContain(t.id);
    expect(await rows("SELECT id FROM tenant_deks WHERE tenant_id = ?", [t.id])).toEqual([]);
    expect(await rows("SELECT id FROM headless_kyb WHERE tenant_id = ?", [t.id])).toEqual([]);
    expect(await kybOf(c.env.sql, t.id)).toMatchObject({ signatory_name: "Test Signatory" });
  });

  it("a check of its own database is sealed under that database's key", async () => {
    const { sqliteSql } = await import("../cloud/src/node.js");
    const sql = sqliteSql(":memory:");
    await sql.exec(SCHEMA);
    await recordKyb(sql, "t_ownDatabase", checkKyb(testKyb("Acme", c.clock.now, {}, c.clock.now.toISOString()), "platform:x", c.clock.now, { ...(await import("./support/pilotKyb.js")).TEST_SANCTIONS_RECORD, built_at: c.clock.now.toISOString() }));
    expect(await sql.all("SELECT tenant_id FROM tenant_deks")).toEqual([{ tenant_id: OWN_KEYS_ID }]);
    expect(await kybOf(sql, "t_ownDatabase")).toMatchObject({ company_name: "Acme" });
  });
});

describe("what the pages say of it", () => {
  const read = (f: string) => readFileSync(f, "utf8");
  it("each sealed table is named as encrypted in the data classification and the inventory, with its columns, and in Your data", () => {
    const classed = read("docs/security/data-classification.md").split("\n"), inventory = read("docs/privacy/data-inventory.md").split("## A company's data at rest")[1]!.split("\n");
    for (const [table, columns] of [...Object.entries(SEALED_CONTENT), ...Object.entries(OWN_CONTENT)]) {
      expect(classed.find((l) => l.startsWith("|") && l.includes(`\`${table}\``)), table).toMatch(/AES-256-GCM/);
      const row = inventory.find((l) => l.startsWith("|") && l.includes(`${table}`));
      expect(row, table).toMatch(/\| Yes, since 24 December/);
      if (table !== "pilot_kyb") for (const col of columns) expect(row, `${table}.${col}`).toContain(col);
    }
    for (const nl of [false, true]) expect(sealedData(nl).filter((r) => r.sealed && /headless_kyb.*headless_asks.*pilot_kyb/.test(r.where))).toHaveLength(1);
  });
});
