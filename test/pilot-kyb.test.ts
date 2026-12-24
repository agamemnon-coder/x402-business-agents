// The business identity check of a pilot customer (KYB-lite, 21 Dec 2026; docs/pilot/kyb.md, cloud/src/pilotKyb.ts).
// Breaks if a company becomes a pilot without a completed check; if a check is recorded for a company in RU or BY, with
// an exact sanctions hit, a potential hit nobody reviewed, a screening of other names or another list, a stale list or
// a screening older than a day, a signatory off the company's domain without a reason, or without the owner's checkbox;
// or if more than the e-mail's domain is kept.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkKyb, KybBody, KybRefused, kybOf, pruneKyb, recordKyb } from "../cloud/src/pilotKyb.js";
import { companyMode, PilotRefused, setCompanyMode } from "../cloud/src/pilot.js";
import { SCHEMA } from "../cloud/src/schema.js";
import { sqliteSql } from "../cloud/src/node.js";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";
import { recordTestKyb, testKyb, TEST_SANCTIONS_RECORD } from "./support/pilotKyb.js";
import { seedCommittedSanctionsList, seedFixtureSanctionsList } from "./support/sanctionsCloud.js";
import { cloudScreen } from "../cloud/src/sanctionsList.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";

const NOW = new Date("2026-11-08T12:00:00Z");
const LIST = TEST_SANCTIONS_RECORD;
const refusal = (f: () => unknown): string => { try { f(); } catch (e) { if (e instanceof KybRefused) return e.code; throw e; } return "recorded"; };
const hit = (kind: "exact" | "potential") => ({ of: "company" as const, kind, score: kind === "exact" ? 1 : 0.91, listed_name: "Zarnovia Heavy Industries LLC", list: "EU", id: "EU.9001.01" });

describe("the check, before anything is written (checkKyb)", () => {
  it("records company, registration number, country, signatory and the e-mail's domain only, kept seven years", () => {
    const row = checkKyb(testKyb("Acme Pilot B.V.", NOW), "platform:owner", NOW);
    expect(row).toMatchObject({ company_name: "Acme Pilot B.V.", registration_number: "12345678", country: "NL", signatory_name: "Test Signatory", signatory_email_domain: "pilot.example", domain_match: true, confirmed_by: "platform:owner", keep_until: "2033-12-31" });
    expect(JSON.stringify(row)).not.toContain("signatory@");
  });

  it("refuses a company established in Russia or Belarus", () => {
    expect(refusal(() => checkKyb(testKyb("Acme", NOW, { country: "RU" }), "o", NOW))).toBe("kyb_country");
    expect(refusal(() => checkKyb(testKyb("Acme", NOW, { country: "BY" }), "o", NOW))).toBe("kyb_country");
  });

  it("refuses a screening of other names, of another list, older than a day, or on a list older than seven days", () => {
    const k = testKyb("Acme", NOW);
    expect(refusal(() => checkKyb({ ...k, company_name: "Other Company" }, "o", NOW))).toBe("kyb_screening");
    expect(refusal(() => checkKyb({ ...k, signatory_name: "Someone Else" }, "o", NOW))).toBe("kyb_screening");
    expect(refusal(() => checkKyb({ ...k, screening: { ...k.screening, list_sha256: "f".repeat(64) } }, "o", NOW))).toBe("kyb_screening");
    expect(refusal(() => checkKyb(k, "o", new Date(NOW.getTime() + 25 * 3_600_000)))).toBe("kyb_screening");
    const late = new Date(Date.parse(LIST.built_at) + 8 * 86_400_000);
    expect(refusal(() => checkKyb(testKyb("Acme", late), "o", late))).toBe("kyb_screening");
  });

  it("refuses an exact sanctions hit outright, and a potential hit until a person says why it is not the listed party", () => {
    const k = testKyb("Acme", NOW);
    expect(refusal(() => checkKyb({ ...k, screening: { ...k.screening, result: "exact", hits: [hit("exact")] }, potential_hit_review: "x".repeat(40) }, "o", NOW))).toBe("kyb_sanctions_hit");
    const potential = { ...k, screening: { ...k.screening, result: "potential" as const, hits: [hit("potential")] } };
    expect(refusal(() => checkKyb(potential, "o", NOW))).toBe("kyb_review_missing");
    const row = checkKyb({ ...potential, potential_hit_review: "Different company: KvK 12345678, Dutch, founded 2019, no link to the listed entity." }, "o", NOW);
    expect(row.potential_hit_review).toMatch(/Different company/);
  });

  it("refuses a signatory off the company's domain (or on free mail) unless the owner says why", () => {
    expect(refusal(() => checkKyb(testKyb("Acme", NOW, { signatory_email: "ceo@gmail.com" }), "o", NOW))).toBe("kyb_domain_mismatch");
    expect(refusal(() => checkKyb(testKyb("Acme", NOW, { signatory_email: "ceo@other.example" }), "o", NOW))).toBe("kyb_domain_mismatch");
    expect(checkKyb(testKyb("Acme", NOW, { signatory_email: "ceo@mail.pilot.example" }), "o", NOW).domain_match).toBe(true);
    expect(checkKyb(testKyb("Acme", NOW, { signatory_email: "ceo@holding.example", domain_mismatch_reason: "the signatory works for the parent company, holding.example" }), "o", NOW)).toMatchObject({ domain_match: false, signatory_email_domain: "holding.example" });
  });

  it("refuses a body without the owner's checkbox, or with any field it does not know (zod, strict)", () => {
    const k = testKyb("Acme", NOW) as unknown as Record<string, unknown>;
    expect(KybBody.safeParse({ ...k, confirmed: false }).success).toBe(false);
    expect(KybBody.safeParse({ ...k, signatory_birthdate: "1970-01-01" }).success).toBe(false);
    expect(KybBody.safeParse(k).success).toBe(true);
  });
});

describe("no pilot without a completed check (setCompanyMode)", () => {
  it("refuses to make a company a pilot without one, and makes it one with one", async () => {
    const sql = sqliteSql(":memory:");
    await sql.exec(SCHEMA);
    await expect(setCompanyMode(sql, "t_kyb_none", { sandbox: true, pilot: true }, "platform:test", NOW)).rejects.toMatchObject({ code: "pilot_kyb" });
    await expect(setCompanyMode(sql, "t_kyb_none", { sandbox: true, pilot: true }, "platform:test", NOW)).rejects.toBeInstanceOf(PilotRefused);
    expect(await companyMode(sql, "t_kyb_none")).toBeNull();
    // A sandbox that is no pilot needs none.
    await setCompanyMode(sql, "t_kyb_sandbox", { sandbox: true, pilot: false }, "platform:test", NOW);
    await recordTestKyb(sql, "t_kyb_done", NOW);
    expect(await setCompanyMode(sql, "t_kyb_done", { sandbox: true, pilot: true }, "platform:test", NOW)).toMatchObject({ pilot: true });
  });

  it("deletes a check after 31 December of its seventh year, and not before", async () => {
    const sql = sqliteSql(":memory:");
    await sql.exec(SCHEMA);
    await recordKyb(sql, "t_kyb_old", checkKyb(testKyb("Acme", NOW), "o", NOW));
    expect(await pruneKyb(sql, new Date("2033-12-31T23:00:00Z"))).toBe(0);
    expect(await kybOf(sql, "t_kyb_old")).not.toBeNull();
    expect(await pruneKyb(sql, new Date("2034-01-01T00:00:00Z"))).toBe(1);
    expect(await kybOf(sql, "t_kyb_old")).toBeNull();
  });
});

describe("the platform owner's routes", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud(); });
  afterAll(() => c.close());
  const tenants = async () => ((await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM tenants"))!.n);

  it("makes no pilot company without kyb, nor with an exact hit: nothing is made", async () => {
    const none = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "kyb-none", name: "No Check", owner: { display_name: "Owner" }, pilot: true } });
    expect([none.status, none.json.code]).toEqual([409, "pilot_kyb"]);
    const before = await tenants();
    expect(await c.env.sql.first("SELECT 1 FROM tenants WHERE slug = 'kyb-none'")).toBeNull();
    const k = testKyb("Hit Company", c.clock.now);
    const exact = await c.req("POST", "/v1/admin/tenants", { key: ADMIN_TOKEN, body: { slug: "kyb-hit", name: "Hit Company", owner: { display_name: "Owner" }, pilot: true, kyb: { ...k, screening: { ...k.screening, result: "exact", hits: [hit("exact")] } } } });
    expect([exact.status, exact.json.code]).toEqual([403, "kyb_sanctions_hit"]);
    expect(await tenants()).toBe(before);
    expect(await c.env.sql.first("SELECT 1 FROM tenants WHERE slug = 'kyb-hit'")).toBeNull();
  });

  it("records the check for a sandbox company, then the pilot can be switched on; the read shows the domain, not the address", async () => {
    const S = await c.tenant("kyb-sandbox", { sandbox: true, bare: true });
    const off = await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, pilot: true } });
    expect([off.status, off.json.code]).toEqual([409, "pilot_kyb"]);
    // Refused while Purser Cloud holds no sanctions list: the check screens the names again itself (fail closed).
    const noList = await c.req("POST", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN, body: testKyb("KYB Sandbox B.V.", c.clock.now) });
    expect([noList.status, noList.json.code]).toEqual([409, "kyb_screening"]);
    expect(noList.json.error).toMatch(/holds no sanctions list.*POST \/v1\/admin\/sanctions/);
    await seedCommittedSanctionsList(c.env.sql);
    // Refused: a body that says "clear" for a signatory who is on the list (EU.1001.60 lists "Salim Yasin").
    const listed = await c.req("POST", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN, body: testKyb("KYB Sandbox B.V.", c.clock.now, { signatory_name: "Salim Yasin" }) });
    expect([listed.status, listed.json.code]).toEqual([403, "kyb_sanctions_hit"]);
    expect(listed.json.error).toMatch(/screened again here.*EU\.1001\.60/);
    expect((await c.req("GET", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN })).status).toBe(404);
    const rec = await c.req("POST", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN, body: testKyb("KYB Sandbox B.V.", c.clock.now) });
    expect(rec.status).toBe(201);
    const on = await c.req("POST", `/v1/admin/tenants/${S.id}/pilot`, { key: ADMIN_TOKEN, body: { sandbox: true, pilot: true } });
    expect(on.status).toBe(200);
    expect(on.json.mode).toMatchObject({ pilot: true });
    const read = await c.req("GET", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN });
    expect(read.json.kyb).toMatchObject({ company_name: "KYB Sandbox B.V.", signatory_email_domain: "pilot.example", screening: { result: "clear" } });
    expect(JSON.stringify(read.json)).not.toContain("signatory@");
    // Only the platform: a company's own key reads nothing here.
    expect((await c.req("GET", `/v1/admin/tenants/${S.id}/kyb`, { key: S.key })).status).toBe(401);
  });

  it("refuses a check for a company in Russia with 403, and records nothing", async () => {
    const S = await c.tenant("kyb-ru", { sandbox: true, bare: true });
    const r = await c.req("POST", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN, body: testKyb("KYB RU", c.clock.now, { country: "RU" }) });
    expect([r.status, r.json.code]).toEqual([403, "kyb_country"]);
    expect((await c.req("GET", `/v1/admin/tenants/${S.id}/kyb`, { key: ADMIN_TOKEN })).status).toBe(404);
  });
});

describe("the check screens the names again against the list Purser Cloud holds (money-path review, 21 Dec 2026)", () => {
  const built = "2026-11-08T09:00:00.000Z";
  const fixture: SanctionsDataset = {
    schema: SANCTIONS_SCHEMA, version: "EU 2026-11-08 fixture", built_at: built,
    sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: built, fetched_at: built, sha256: "0".repeat(64), bytes: 1, entries: 1 }],
    entries: [{ id: "EU.9001.01", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries"], countries: [] }],
  };
  async function held() {
    const sql = sqliteSql(":memory:");
    const sha = await seedFixtureSanctionsList(sql, fixture);
    const list = { dataset_sha256: sha, version: fixture.version, built_at: built };
    const body = (company: string, over: Partial<KybBody> = {}) => { const k = testKyb(company, NOW, over, built); return { ...k, screening: { ...k.screening, list_sha256: sha, list_version: fixture.version } }; };
    return { cloud: await cloudScreen(sql), list, body };
  }

  it("refused: a body that says clear for a close match, or anything less than exact for an exact hit", async () => {
    const { cloud, list, body } = await held();
    expect(refusal(() => checkKyb(body("Zarnovia Heavy Industrie"), "o", NOW, list, cloud))).toBe("kyb_screening");
    expect(refusal(() => checkKyb(body("Zarnovia Heavy Industries B.V."), "o", NOW, list, cloud))).toBe("kyb_sanctions_hit");
    const p = body("Zarnovia Heavy Industrie");
    expect(refusal(() => checkKyb({ ...p, screening: { ...p.screening, result: "potential", hits: [hit("potential")] } }, "o", NOW, list, cloud))).toBe("kyb_review_missing");
  });

  it("refused: no list held here, or another list than the screening's; a clear name on the same list is recorded", async () => {
    const { cloud, list, body } = await held();
    expect(refusal(() => checkKyb(body("Acme Pilot B.V."), "o", NOW, list, null))).toBe("kyb_screening");
    expect(refusal(() => checkKyb(testKyb("Acme Pilot B.V.", NOW), "o", NOW, LIST, cloud))).toBe("kyb_screening");
    expect(refusal(() => checkKyb(body("Acme Pilot B.V."), "o", NOW, list, cloud))).toBe("recorded");
  });

  // Since 24 December 2026 Purser Cloud renews its list every day, so it is normally newer than the deployment's.
  describe("the cloud's own list is newer than the one the owner screened with", () => {
    const later = "2026-11-09T03:17:00.000Z";
    async function renewed(newBuilt = later) {
      const { list, body } = await held();
      const sql = sqliteSql(":memory:");
      const added = { id: "EU.9002.02", list: "EU" as const, type: "entity" as const, names: ["Belmarsk Marine Trading"], countries: [] };
      await seedFixtureSanctionsList(sql, { ...fixture, version: "EU 2026-11-09 fixture", built_at: newBuilt, entries: [...fixture.entries, added] });
      return { list, body, cloud: await cloudScreen(sql) };
    }

    it("a clear name on both lists is recorded; a name only the newer list has is refused", async () => {
      const { list, body, cloud } = await renewed();
      expect(refusal(() => checkKyb(body("Acme Pilot B.V."), "o", NOW, list, cloud))).toBe("recorded");
      expect(refusal(() => checkKyb(body("Belmarsk Marine Trading"), "o", NOW, list, cloud))).toBe("kyb_sanctions_hit");
      expect(refusal(() => checkKyb(body("Belmarsk Marine Tradin"), "o", NOW, list, cloud))).toBe("kyb_screening");
    });

    it("a review of one listed name does not cover another that only the newer list has", async () => {
      const { list, body, cloud } = await renewed();
      const why = "Different company: KvK 12345678, Dutch, founded 2019, no link to the listed entity.";
      const other = body("Belmarsk Marine Tradin");
      expect(refusal(() => checkKyb({ ...other, screening: { ...other.screening, result: "potential", hits: [hit("potential")] }, potential_hit_review: why }, "o", NOW, list, cloud))).toBe("kyb_screening");
      const same = body("Zarnovia Heavy Industrie");
      expect(refusal(() => checkKyb({ ...same, screening: { ...same.screening, result: "potential", hits: [hit("potential")] }, potential_hit_review: why }, "o", NOW, list, cloud))).toBe("recorded");
    });

    it("refused: another list here that is not newer (older, or of the same moment)", async () => {
      for (const at of ["2026-11-07T09:00:00.000Z", built]) {
        const { list, body, cloud } = await renewed(at);
        expect(refusal(() => checkKyb(body("Acme Pilot B.V."), "o", NOW, list, cloud))).toBe("kyb_screening");
      }
    });
  });
});

describe("retention", () => {
  it("docs/privacy/retention.md lists the check, its seven years and the daily deletion", () => {
    const doc = readFileSync("docs/privacy/retention.md", "utf8").replace(/\s+/g, " ");
    expect(doc).toMatch(/\| Pilot customers' business identity checks [^|]*\|[^|]*e-mail domain \(never the address\)[^|]*\| Until 31 December of the seventh year after the check \| Deleted by the daily job \(`pruneKyb`/);
  });
});
