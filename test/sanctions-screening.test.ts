// Sanctions screening against an official list (regulatory perimeter row 5, 21 Dec 2026; src/compliance/sanctions/).
// A fixture list, never the network. Breaks if: an exact hit is ever filed, approved alone or executed; a close match is
// paid alone or runs on code's approval; a clean payee is held; a stale or missing list stops holding a payment above the
// limit to pay alone, or holds one within it; the update refuses no malformed file; the committed dataset stops
// matching its record; or a change that makes screening weaker is not a loosening the CFO signs.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { approveWithinLimit, beginExecution, createProposal, ProposalRefused } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { reserveSpend } from "../src/policy/holds.js";
import { loosens } from "../src/policy/loosens.js";
import { health } from "../src/ops/health.js";
import { buildDataset, datasetText, parseEu, parseOfac, parseUn, readDataset, recordOf, SANCTIONS_SCHEMA, SanctionsIngestRefused, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { jaroWinkler } from "../src/compliance/sanctions/match.js";
import { normaliseName } from "../src/compliance/sanctions/normalise.js";
import { listState, screenName, useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { SANCTIONS_HELD, SANCTIONS_REFUSED, SANCTIONS_STALE_HELD, screenPayees } from "../src/compliance/sanctions/gate.js";
import { SANCTIONS_DATASET_FILE, SANCTIONS_RECORD_FILE, installCommittedSanctionsList } from "../src/compliance/sanctions/committed.js";
import { screenPayee } from "../src/compliance/screening.js";
import { approveSigned } from "./support/signedApproval.js";
import { withTestDefaults } from "./support/testDefaults.js";

const NOW = new Date("2026-12-21T10:00:00Z");
const EXPIRES = "2026-12-21T11:00:00.000Z";
const LIMIT = "500.00";

/** A made-up list in the dataset's own shape: names that are on no real list. */
function fixtureList(builtAt = "2026-12-20T09:00:00.000Z"): SanctionsDataset {
  return {
    schema: SANCTIONS_SCHEMA, version: "EU 2026-12-20 fixture", built_at: builtAt,
    sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: "2026-12-20T08:00:00.000Z", fetched_at: builtAt, sha256: "0".repeat(64), bytes: 1, entries: 3 }],
    entries: [
      { id: "EU.9001.01", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries LLC", "ООО «Зарновия»"], countries: ["XA"] },
      { id: "EU.9002.02", list: "EU", type: "person", names: ["Quorvin Talbeck"], countries: [] },
      { id: "OFAC-SDN-1", list: "OFAC", type: "entity", names: ["Velmora Shipping"], countries: [], addresses: ["0x00000000000000000000000000000000000000ba"] },
    ],
  };
}

afterEach(() => { useSanctionsList(null); });

const world = (): DB => { const db = withTestDefaults(openDb(":memory:")); setSystemDefaultAloneLimit(db, LIMIT, NOW); return db; };
const terms = (id: string, vendor: string, amount = "120.00"): Terms => ({ schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: EXPIRES, amount, currency: "EUR", vendor } as Terms);
const file = (db: DB, id: string, vendor: string, amount?: string) => createProposal(db, { terms: terms(id, vendor, amount), createdBy: "treasury", explanation: "invoice INV-1" }, NOW);
const alone = (db: DB, id: string) => approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: LIMIT }, rule: "within the limit", agent: "payer" }, NOW);
const events = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string; payload_json: string }[];
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string } | undefined)?.status;

describe("names as screening reads them", () => {
  it("drops case, accents, punctuation and legal forms; transliterates Cyrillic", () => {
    expect(normaliseName("Société Générale S.A.")).toBe("societe generale");
    expect(normaliseName("ACME B.V.")).toBe(normaliseName("Acme Ltd"));
    expect(normaliseName("Роснефть")).toBe("rosneft");
    expect(normaliseName("Müller & Söhne GmbH")).toBe("muller and sohne");
    expect(normaliseName("βιομηχανικό Amin")).toBe("");
  });
  it("Jaro-Winkler: 1 for equal, high for a typo, low for another word", () => {
    expect(jaroWinkler("zarnovia", "zarnovia")).toBe(1);
    expect(jaroWinkler("zarnovia", "zarnovai")).toBeGreaterThan(0.9);
    expect(jaroWinkler("zarnovia", "packwise")).toBeLessThan(0.6);
  });
});

describe("the merchant of an agent's purchase (22 Dec)", () => {
  it("is screened by its name inside the terms too; what was screened before still is", () => {
    useSanctionsList(fixtureList());
    const db = world(), LISTED = "Zarnovia Heavy Industries";
    expect(screenPayees(db, { terms: { kind: "airi_purchase", merchant: { name: LISTED, url: "https://shop.example", country: "NL" } } }, NOW)).toMatchObject({ result: "exact", names: [{}] });
    for (const t of [{ vendor: LISTED }, { beneficiary_name: LISTED }, { payee: LISTED }, { merchant: LISTED }, { supplier_name: LISTED }, { creditor: { name: LISTED } }]) expect(screenPayees(db, { terms: t }, NOW)?.result, JSON.stringify(t)).toBe("exact");
    expect(screenPayees(db, { terms: { vendor: LISTED, merchant: { name: "Acme Supplies GmbH" } } }, NOW)?.result).toBe("exact");
  });
});

describe("screening one name", () => {
  it("exact whatever the case, legal form, word order or script; potential for a typo or a longer name; clear otherwise", () => {
    useSanctionsList(fixtureList());
    expect(screenName("ZARNOVIA HEAVY INDUSTRIES B.V.", 0.88, NOW).result).toBe("exact");
    expect(screenName("Talbeck Quorvin", 0.88, NOW).result).toBe("exact");
    expect(screenName("Зарновия", 0.88, NOW).result).toBe("exact");
    expect(screenName("Zarnovia Heavy Industrie", 0.88, NOW)).toMatchObject({ result: "potential", hits: [expect.objectContaining({ id: "EU.9001.01", kind: "potential" })] });
    expect(screenName("Velmora Shipping Europe BV", 0.88, NOW).result).toBe("potential");
    expect(screenName("Acme Supplies GmbH", 0.88, NOW)).toMatchObject({ result: "clear", hits: [] });
    // A higher threshold holds fewer: the same name, just above its score, is clear.
    const score = screenName("Zarnovia Hevy Industrie", 0.88, NOW).hits[0]!.score;
    expect(score).toBeLessThan(1);
    expect(screenName("Zarnovia Hevy Industrie", score + 0.001, NOW).result).toBe("clear");
  });
  it("says no_list when no list is installed: nothing was screened", () => {
    expect(screenName("Zarnovia Heavy Industries", 0.88, NOW).result).toBe("no_list");
  });
  it("finds a listed EVM address in the Alta screening", () => {
    const lists = { approved: ["0x00000000000000000000000000000000000000ba" as const], sanctioned: [], version: "cfo" };
    expect(screenPayee("0x00000000000000000000000000000000000000ba", lists, 1n).cleared).toBe(true);
    useSanctionsList(fixtureList());
    const s = screenPayee("0x00000000000000000000000000000000000000BA", lists, 1n);
    expect(s.cleared).toBe(false);
    expect(s.reasons.join()).toMatch(/official sanctions list.*Velmora Shipping/);
  });
});

describe("on the money path", () => {
  it("an exact hit is refused at filing, recorded, and nothing is filed", () => {
    const db = world();
    useSanctionsList(fixtureList());
    expect(() => file(db, "P-0001", "Zarnovia Heavy Industries Ltd")).toThrow(ProposalRefused);
    expect(() => file(db, "P-0001", "Zarnovia Heavy Industries Ltd")).toThrow(/sanctions_hit: .*EU\.9001\.01/);
    expect(status(db, "P-0001")).toBeUndefined();
    expect(events(db, SANCTIONS_REFUSED)).toHaveLength(2);
    expect(JSON.parse(events(db, SANCTIONS_REFUSED)[0]!.payload_json)).toMatchObject({ where: "at filing", result: "exact", list_version: "EU 2026-12-20 fixture" });
  });

  it("an exact hit on the beneficiary's account holder name is refused too", () => {
    const db = world();
    useSanctionsList(fixtureList());
    db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('b1', 'Quorvin Talbeck', '0001', 'x', 'BIC', 'EUR', 'SWIFT')").run();
    expect(() => createProposal(db, { terms: { ...terms("P-0002", "Harmless Trading"), beneficiary_id: "b1" } as Terms, createdBy: "treasury" }, NOW)).toThrow(/sanctions_hit/);
  });

  it("a potential hit is filed for a person with the reason in its explanation, never paid alone, and never run on code's approval", () => {
    const db = world();
    useSanctionsList(fixtureList());
    file(db, "P-0003", "Zarnovia Heavy Industrie");
    expect(status(db, "P-0003")).toBe("PENDING_APPROVAL");
    const p = db.prepare("SELECT explanation FROM proposals WHERE proposal_id = 'P-0003'").get() as { explanation: string };
    expect(p.explanation).toMatch(/^Sanctions screening, a person decides: .*Zarnovia Heavy Industries LLC.*EU\.9001\.01/);
    expect(p.explanation).toMatch(/invoice INV-1$/);
    expect(events(db, SANCTIONS_HELD).map((e) => e.subject)).toEqual(["P-0003"]);
    expect(alone(db, "P-0003")).toMatchObject({ ok: false, code: "sanctions", reason: expect.stringMatching(/never paid alone, a person decides/) });
    expect(status(db, "P-0003")).toBe("PENDING_APPROVAL");
  });

  it("a potential hit a person approved with the passkey runs; one code approved before the list changed does not", () => {
    const db = world();
    file(db, "P-0004", "Zarnovia Heavy Industrie");
    file(db, "P-0005", "Zarnovia Heavy Industrie");
    expect(alone(db, "P-0005")).toEqual({ ok: true }); // no list yet: code paid it alone
    approveSigned(db, "P-0004", NOW);
    useSanctionsList(fixtureList());
    expect(() => beginExecution(db, "P-0004", () => {}, NOW)).not.toThrow();
    expect(() => beginExecution(db, "P-0005", () => {}, NOW)).toThrow(/sanctions_hold: .*approved by code alone/);
    expect(status(db, "P-0005")).toBe("APPROVED");
  });

  it("an exact hit approved before the list changed is refused before any transfer, and recorded", () => {
    const db = world();
    file(db, "P-0006", "Quorvin Talbeck", "900.00");
    approveSigned(db, "P-0006", NOW);
    useSanctionsList(fixtureList());
    let ran = false;
    expect(() => beginExecution(db, "P-0006", () => { ran = true; }, NOW)).toThrow(/sanctions_hit: .*before execution/);
    expect(ran).toBe(false);
    expect(status(db, "P-0006")).toBe("APPROVED");
    expect(events(db, SANCTIONS_REFUSED).map((e) => [e.subject, JSON.parse(e.payload_json).where])).toEqual([["P-0006", "before execution"]]);
  });

  it("no hit passes: filed, paid alone within the limit and run, with no sanctions event", () => {
    const db = world();
    useSanctionsList(fixtureList());
    file(db, "P-0007", "Acme Supplies GmbH");
    expect(alone(db, "P-0007")).toEqual({ ok: true });
    expect(() => beginExecution(db, "P-0007", () => {}, NOW)).not.toThrow();
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event LIKE 'sanctions.%'").get()).toEqual({ n: 0 });
  });

  it("a stale list warns on /health and holds a payment above the limit to pay alone, not one within it", () => {
    const db = world();
    // Filed and signed while the list was good: the execution guard still asks, with the list in force then.
    useSanctionsList(fixtureList());
    file(db, "P-0008", "Acme Supplies GmbH", "900.00");
    file(db, "P-0010", "Acme Supplies GmbH", "120.00");
    useSanctionsList(fixtureList("2026-12-01T09:00:00.000Z")); // 20 days old: past the default 7
    expect(listState(7, NOW).status).toBe("stale");
    expect(health(db, NOW).alerts).toEqual(expect.arrayContaining([expect.objectContaining({ code: "sanctions_list_stale", severity: "warning" })]));
    approveSigned(db, "P-0008", NOW);
    expect(() => beginExecution(db, "P-0008", () => {}, NOW)).toThrow(/sanctions_hold: the sanctions list was last updated 2026-12-01.*above the limit to pay alone/);
    expect(events(db, SANCTIONS_STALE_HELD).map((e) => e.subject)).toEqual(["P-0008"]);
    file(db, "P-0009", "Acme Supplies GmbH", "120.00");
    expect(alone(db, "P-0009")).toEqual({ ok: true });
    expect(() => beginExecution(db, "P-0009", () => {}, NOW)).not.toThrow();
    // The CFO's policy may hold every payment while the list is stale (sanctions.stale_hold "all").
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('sanctions.stale_hold', 'all', ?)").run(NOW.toISOString());
    expect(alone(db, "P-0010")).toMatchObject({ ok: false, code: "sanctions" });
    // Updated, it runs.
    useSanctionsList(fixtureList("2026-12-21T08:00:00.000Z"));
    expect(() => beginExecution(db, "P-0008", () => {}, NOW)).not.toThrow();
  });

  it("a list the runner could not load counts as missing: held as a stale one, never screened against nothing", async () => {
    const db = world();
    const { sanctionsListMissing } = await import("../src/compliance/sanctions/screen.js");
    useSanctionsList(fixtureList());
    file(db, "P-0011", "Acme Supplies GmbH", "900.00");
    sanctionsListMissing("test: no file");
    approveSigned(db, "P-0011", NOW);
    expect(() => beginExecution(db, "P-0011", () => {}, NOW)).toThrow(/sanctions_hold: no sanctions list could be loaded/);
  });

  it("terms a stale or missing list holds are not filed, in the hold's own words: nobody is asked to sign what the guard refuses", async () => {
    const db = world();
    const { sanctionsListMissing } = await import("../src/compliance/sanctions/screen.js");
    const old = () => useSanctionsList(fixtureList("2026-12-01T09:00:00.000Z")), nothing = () => expect(db.prepare("SELECT COUNT(*) AS n FROM proposals WHERE proposal_id <> 'P-0020'").get()).toEqual({ n: 0 });
    old();
    expect(() => file(db, "P-0021", "Acme Supplies GmbH", "900.00")).toThrow(ProposalRefused);
    expect(() => file(db, "P-0021", "Acme Supplies GmbH", "900.00")).toThrow(/sanctions_hold: the sanctions list was last updated 2026-12-01.*above the limit to pay alone waits until the list is updated.*nothing was filed/);
    nothing();
    sanctionsListMissing("test: no file");
    expect(() => file(db, "P-0021", "Acme Supplies GmbH", "900.00")).toThrow(/sanctions_hold: no sanctions list could be loaded/);
    nothing();
    // What the guard lets through is still filed: within the limit; terms that pay nobody (the CFO's own rules).
    file(db, "P-0020", "Acme Supplies GmbH", "120.00");
    expect(status(db, "P-0020")).toBe("PENDING_APPROVAL");
    // "all" holds that one too; "off" only warns.
    const set = (v: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('sanctions.stale_hold', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(v, NOW.toISOString());
    old();
    set("all");
    expect(() => file(db, "P-0022", "Acme Supplies GmbH", "120.00")).toThrow(/sanctions_hold: .*every payment waits/);
    nothing();
    set("off");
    file(db, "P-0022", "Acme Supplies GmbH", "900.00");
    expect(status(db, "P-0022")).toBe("PENDING_APPROVAL");
    // The list updated: the same terms are filed.
    set("above_limit");
    useSanctionsList(fixtureList());
    file(db, "P-0021", "Acme Supplies GmbH", "900.00");
    expect(status(db, "P-0021")).toBe("PENDING_APPROVAL");
  });

  it("an agent's own card or Alta payment: exact hit refused, potential held, clean reserved", () => {
    const db = world();
    useSanctionsList(fixtureList());
    expect(reserveSpend(db, { agent: "sourcing", rail: "card", cents: 500, ref: "c1", now: NOW, payee: "merchants", payeeName: "Velmora Shipping" })).toMatch(/^sanctions_hit:/);
    expect(reserveSpend(db, { agent: "sourcing", rail: "card", cents: 500, ref: "c2", now: NOW, payee: "merchants", payeeName: "Velmora Shiping Co" })).toMatch(/^sanctions_hold:/);
    expect(reserveSpend(db, { agent: "sourcing", rail: "metal", cents: 3, ref: "m1", now: NOW, payee: "supplier", payeeAddress: "0x00000000000000000000000000000000000000ba" })).toMatch(/^sanctions_hit:/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM holds").get()).toEqual({ n: 0 });
  });
});

describe("the CFO policy over the screening", () => {
  it("a higher threshold, an older list allowed or a stale list holding less is a loosening (Face ID)", () => {
    expect(loosens({ key: "sanctions.match_threshold", from: "0.88", to: "0.95" })).toBe(true);
    expect(loosens({ key: "sanctions.match_threshold", from: "0.88", to: "0.85" })).toBe(false);
    expect(loosens({ key: "sanctions.max_age_days", from: "7", to: "30" })).toBe(true);
    expect(loosens({ key: "sanctions.max_age_days", from: "7", to: "1" })).toBe(false);
    expect(loosens({ key: "sanctions.stale_hold", from: "above_limit", to: "off" })).toBe(true);
    expect(loosens({ key: "sanctions.stale_hold", from: "above_limit", to: "all" })).toBe(false);
    expect(loosens({ key: "sanctions.stale_hold", from: "all", to: "nonsense" })).toBe(true);
    // Unset (or empty) is the default in force (money-path review, 21 Dec): a looser value from it loosens; a stricter one does not.
    expect(loosens({ key: "sanctions.match_threshold", from: "", to: "0.95" })).toBe(true);
    expect(loosens({ key: "sanctions.max_age_days", from: "", to: "30" })).toBe(true);
    expect(loosens({ key: "sanctions.stale_hold", from: "", to: "off" })).toBe(true);
    expect(loosens({ key: "sanctions.match_threshold", from: "", to: "0.85" })).toBe(false);
    expect(loosens({ key: "sanctions.max_age_days", from: "", to: "3" })).toBe(false);
    expect(loosens({ key: "sanctions.stale_hold", from: "", to: "all" })).toBe(false);
  });
});

// ---- Ingestion: fixture files in the publishers' formats ----

const euXml = (entities: string, generated = "2026-12-20T09:00:00.000+01:00") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<export xmlns="http://eu.europa.ec/fpi/fsd/export" generationDate="${generated}" globalFileId="1">${entities}</export>`;
const euEntity = (ref: string, code: string, names: string[], country = "XA") =>
  `<sanctionEntity euReferenceNumber="${ref}" logicalId="1"><subjectType code="${code}" classificationCode="E"/>${names.map((n) => `<nameAlias wholeName="${n}" strong="true"/>`).join("")}<address countryIso2Code="${country}"/><birthdate birthdate="1970-01-01"/></sanctionEntity>`;
const EU_OK = euXml(euEntity("EU.1.1", "enterprise", ["Zarnovia Heavy Industries LLC", "Zarnovia HI"]) + euEntity("EU.2.2", "person", ["Quorvin Talbeck"], "00"));
const B = { minBytes: 10, minEntries: 2 };
const bytes = (s: string) => new TextEncoder().encode(s);

describe("npm run sanctions:update: what it accepts and refuses", () => {
  it("keeps names, ids, types and countries only, and records each file's SHA-256", () => {
    const d = buildDataset([{ list: "EU", url: "https://example.test/eu.xml", bytes: bytes(EU_OK), fetched_at: NOW.toISOString() }], NOW, B);
    expect(d.entries).toEqual([
      { id: "EU.1.1", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries LLC", "Zarnovia HI"], countries: ["XA"] },
      { id: "EU.2.2", list: "EU", type: "person", names: ["Quorvin Talbeck"], countries: [] },
    ]);
    expect(datasetText(d)).not.toMatch(/1970/);
    expect(d.sources[0]!.sha256).toBe(createHash("sha256").update(EU_OK).digest("hex"));
    const text = datasetText(d);
    const record = recordOf(d, text, "x.json");
    expect(readDataset(text, record).version).toBe(d.version);
    expect(() => readDataset(text.replace("Quorvin", "Quorvim"), record)).toThrow(/does not match its record/);
  });

  it("refuses malformed files, and writes nothing", () => {
    const refused = (f: () => unknown, code: string) => { try { f(); } catch (e) { expect(e).toBeInstanceOf(SanctionsIngestRefused); expect((e as SanctionsIngestRefused).code).toBe(code); return; } throw new Error("not refused"); };
    refused(() => parseEu(bytes("<export><unclosed></export>"), NOW, B), "format");
    refused(() => parseEu(bytes(`<!DOCTYPE x [<!ENTITY a "b">]>${EU_OK}`), NOW, B), "format");
    refused(() => parseEu(bytes(EU_OK.replace("http://eu.europa.ec/fpi/fsd/export", "urn:other")), NOW, B), "format");
    refused(() => parseEu(bytes(EU_OK.replace(/generationDate="[^"]+"/, "")), NOW, B), "format");
    refused(() => parseEu(bytes(euXml(euEntity("EU.1.1", "enterprise", ["A Name"]))), NOW, B), "count");
    refused(() => parseEu(bytes(euXml(euEntity("EU.1.1", "spaceship", ["Some Name"]) + euEntity("EU.2.2", "person", ["Quorvin Talbeck"]))), NOW, B), "schema");
    refused(() => parseEu(bytes(euXml(euEntity("EU.1.1", "enterprise", ["Some Name"]) + euEntity("EU.2.2", "person", ["Quorvin Talbeck"]), "2026-01-01T00:00:00Z")), NOW, B), "stale");
    refused(() => parseEu(bytes(EU_OK), NOW), "size"); // the real floor: the EU's file is megabytes
    refused(() => parseUn(bytes("<NOT_THE_LIST/>"), NOW, B), "format");
    refused(() => parseOfac(bytes('1,"NAME",-0- ,"CUBA"\n'), NOW, B), "format");
    refused(() => buildDataset([{ list: "UN", url: "https://example.test/un.xml", bytes: bytes("<x/>"), fetched_at: NOW.toISOString() }], NOW, B), "count");
  });

  it("reads the UN list and OFAC's CSV, OFAC's aliases and EVM addresses", () => {
    const un = `<?xml version="1.0"?><CONSOLIDATED_LIST dateGenerated="2026-12-20T00:00:00Z"><INDIVIDUALS><INDIVIDUAL><DATAID>1</DATAID><FIRST_NAME>QUORVIN</FIRST_NAME><SECOND_NAME>TALBECK</SECOND_NAME><REFERENCE_NUMBER>QDi.900</REFERENCE_NUMBER><INDIVIDUAL_ALIAS><ALIAS_NAME>Q. Talbek</ALIAS_NAME></INDIVIDUAL_ALIAS></INDIVIDUAL></INDIVIDUALS><ENTITIES><ENTITY><DATAID>2</DATAID><FIRST_NAME>ZARNOVIA HI</FIRST_NAME><REFERENCE_NUMBER>QDe.900</REFERENCE_NUMBER></ENTITY></ENTITIES></CONSOLIDATED_LIST>`;
    expect(parseUn(bytes(un), NOW, B).entries.map((e) => [e.id, e.type, e.names])).toEqual([["QDi.900", "person", ["QUORVIN TALBECK", "Q. Talbek"]], ["QDe.900", "entity", ["ZARNOVIA HI"]]]);
    const csv = `36,"VELMORA SHIPPING",-0- ,"SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,"a.k.a. 'VELMORA LINES'; Digital Currency Address - ETH 0x00000000000000000000000000000000000000BA."\r\n37,"TALBECK, Quorvin","individual","SDGT",-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- ,-0- \r\n\u001a`;
    expect(parseOfac(bytes(csv), NOW, B).entries).toEqual([
      { id: "SDN-36", list: "OFAC", type: "entity", names: ["VELMORA SHIPPING", "VELMORA LINES"], countries: [], addresses: ["0x00000000000000000000000000000000000000ba"] },
      { id: "SDN-37", list: "OFAC", type: "person", names: ["TALBECK Quorvin"], countries: [] },
    ]);
  });

  it("the committed dataset matches its record, holds the EU list, and nothing beyond names, ids, types and countries", () => {
    const record = JSON.parse(readFileSync(SANCTIONS_RECORD_FILE, "utf8"));
    const d = readDataset(readFileSync(SANCTIONS_DATASET_FILE, "utf8"), record);
    expect(d.sources.map((s) => s.list)).toContain("EU");
    expect(d.entries.length).toBeGreaterThan(1000);
    for (const e of d.entries.slice(0, 200)) expect(Object.keys(e).sort()).toEqual(expect.arrayContaining(["countries", "id", "list", "names", "type"]));
    expect(record.sources[0].url).toMatch(/^https:\/\/webgate\.ec\.europa\.eu\/fsd\/fsf\/public\/files\/xmlFullSanctionsList_1_1\//);
    expect(record.sources.map((x: { url: string }) => x.url).join(" "), "the address is kept without its query: a scan for secrets flags the EU's public token= in every new list").not.toContain("?");
    expect(installCommittedSanctionsList(".")?.sha256).toBe(record.dataset_sha256);
  });
});
