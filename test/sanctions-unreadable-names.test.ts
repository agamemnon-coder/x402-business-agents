// An outside reading, 24 Dec 2026: a payee name the sanctions check cannot read was answered "clear". It asks a person:
// held with the reason in plain words, never paid by code alone. Ordinary European names stay readable.
import { afterEach, describe, expect, it } from "vitest";
import { withTestDefaults } from "./support/testDefaults.js";
import { approveSigned } from "./support/signedApproval.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, beginExecution, createProposal } from "../src/policy/approvals.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { SANCTIONS_HELD, sanctionsSpendRefusal } from "../src/compliance/sanctions/gate.js";
import { screenName, useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { kybNamesSha256 } from "../src/compliance/kyb.js";

const NOW = new Date("2026-12-21T10:00:00Z");
const LIST: SanctionsDataset = {
  schema: SANCTIONS_SCHEMA, version: "EU 2026-12-20 fixture", built_at: "2026-12-20T09:00:00.000Z",
  sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: "2026-12-20T08:00:00.000Z", fetched_at: "2026-12-20T09:00:00.000Z", sha256: "0".repeat(64), bytes: 1, entries: 1 }],
  entries: [
    { id: "EU.9001.01", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries LLC"], countries: [] },
    { id: "EU.9002.01", list: "EU", type: "person", names: ["Igor Petrovich HATKA"], countries: [] },
    { id: "EU.9003.01", list: "EU", type: "entity", names: ["COCO Trading LLC", "HATKA"], countries: [] },
  ],
};
afterEach(() => { useSanctionsList(null); });

const world = (): DB => { const db = withTestDefaults(openDb(":memory:")); setSystemDefaultAloneLimit(db, "500.00", NOW); return db; };
const file = (db: DB, id: string, vendor: string) => createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: "2026-12-21T11:00:00.000Z", amount: "120.00", currency: "EUR", vendor } as Terms, createdBy: "treasury" }, NOW);
const alone = (db: DB, id: string) => approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: "500.00" }, rule: "within the limit", agent: "payer" }, NOW);

const UNREADABLE: [string, string][] = [
  ["Greek", "Βιομηχανία Ζαρνόβια"],
  ["Arabic", "شركة زارنوفيا"],
  ["Chinese", "扎尔诺维亚重工"],
  ["partly in another script", "扎尔诺维亚 Industries"],
  ["a Cyrillic letter this check has no reading of", "Зарновиј Јужни"],
  ["a Latin word with Cyrillic look-alikes in it", "Zаrnоviа Heаvy Industriеs".replace("Industriеs", "Induѕtries")],
  ["look-alikes that read as other letters", "Aсme Рrecision"],
  ["an invisible character inside a word", "Zar\u200bnovia Heavy Industries"],
  // Each of these looks like a listed name and read as another one, or as two words.
  ["a whole word in Cyrillic look-alikes beside Latin words", "Igor Petrovich НАТКА"],
  ["a look-alike word first", "СОСО Trading LLC"],
  ["ordinary Cyrillic beside a Latin word", "Щукин Trading"],
  ["a whole name of look-alikes", "НАТКА"],
  ["a whole name of look-alikes but its legal form", "ООО «НАТКА»"],
  ["a braille blank inside a word", "HAT\u2800KA"],
  ["a private-use character inside a word", "H\uE000ATKA"],
  ["a control character inside a word", "HAT\u0007KA"],
  ["a character no Unicode version names", "HAT\u0378KA"],
  ["a hair space inside a word", "HAT\u200AKA"],
  ["a symbol in place of a letter", "H\u2206TKA"],
  ["a sign in place of a letter", "HATK@"],
  ["a trade mark sign", "Hatka™"],
  ["nothing left but marks", "--- ***"],
  ["nothing left after reading", "ъь"],
];

describe("a payee name the sanctions check cannot read", () => {
  it.each(UNREADABLE)("%s: never clear", (_, name) => {
    useSanctionsList(LIST);
    expect(screenName(name, 0.88, NOW)).toMatchObject({ result: "potential", unreadable: expect.stringMatching(/^[a-z]/) });
  });

  it("is held for a person with the reason, never paid alone, and runs only on the passkey", () => {
    useSanctionsList(LIST);
    const db = world();
    file(db, "P-0001", "扎尔诺维亚重工");
    const p = db.prepare("SELECT explanation, status FROM proposals WHERE proposal_id = 'P-0001'").get() as { explanation: string; status: string };
    expect(p).toMatchObject({ status: "PENDING_APPROVAL", explanation: expect.stringMatching(/a person decides: .*扎尔诺维亚重工.*could not be compared with the official sanctions list/) });
    expect(alone(db, "P-0001")).toMatchObject({ ok: false, code: "sanctions", reason: expect.stringMatching(/could not be compared.*never paid alone/) });
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = ?").get(SANCTIONS_HELD)).toEqual({ n: 2 }); // at filing, and within the limit
    approveSigned(db, "P-0001", NOW);
    expect(() => beginExecution(db, "P-0001", () => {}, NOW)).not.toThrow();
  });

  it("approved by code before the list was there does not run", () => {
    const db = world();
    file(db, "P-0002", "شركة زارنوفيا");
    expect(alone(db, "P-0002")).toEqual({ ok: true });
    useSanctionsList(LIST);
    expect(() => beginExecution(db, "P-0002", () => {}, NOW)).toThrow(/sanctions_hold: .*could not be compared/);
  });

  // The two routes an outside reading showed on 24 Dec 2026: the eye reads a listed name, the check read another.
  it.each([["a word in look-alikes", "Igor Petrovich НАТКА"], ["a name in look-alikes", "СОСО Trading LLC"], ["an invisible braille blank", "HAT\u2800KA"], ["a private-use character", "H\uE000ATKA"]])("%s: not approved by code, not begun on code's approval", (_, name) => {
    useSanctionsList(LIST);
    const db = world();
    file(db, "P-0003", name);
    expect(alone(db, "P-0003")).toMatchObject({ ok: false, code: "sanctions" });
    expect(() => beginExecution(db, "P-0003", () => {}, NOW)).toThrow();
    useSanctionsList(null);
    file(db, "P-0004", name);
    expect(alone(db, "P-0004")).toEqual({ ok: true });
    useSanctionsList(LIST);
    expect(() => beginExecution(db, "P-0004", () => {}, NOW)).toThrow(/sanctions_hold: .*could not be compared/);
  });

  it("an agent's own payment to it is held too", () => {
    useSanctionsList(LIST);
    expect(sanctionsSpendRefusal(world(), { agent: "payer", ref: "S-1", payeeName: "Βιομηχανία", cents: 100 }, NOW)).toMatch(/^sanctions_hold: .*could not be compared/);
  });

  it("look-alikes that read as a listed name are still that listed name: refused", () => {
    useSanctionsList(LIST);
    expect(screenName("Zаrnovia Heavy Industries", 0.88, NOW).result).toBe("exact");
  });

  it("a business identity check binds each unreadable name on its own: one is never another", () => {
    expect(kybNamesSha256("扎尔诺维亚", "Jan Jansen")).not.toBe(kybNamesSha256("重工", "Jan Jansen"));
  });
});

describe("ordinary European names stay clear", () => {
  it.each(["Société Générale S.A.", "Groß & Söhne GmbH", "Łódź Spółka Sp. z o.o.", "Ørsted A/S", "Đorđević d.o.o.", "Işık Şirketi A.Ş.", "İstanbul Çelik", "Þór Æðelstan ehf", "Dvořák s.r.o.", "Ħal Għaxaq Ltd", "O’Brien's B.V.", "Müller-Lüdenscheidt", "Роснефтьгаз Щукин", "Київ Їжа", "Sámi Eŋgá", "Əliyev MMC", "7Seas (NL) B.V.", "Coöperatie 't Hofje U.A.", "Decomposé Cafe\u0301",
    "ООО «Щукин и Ко»", "Ірина Шевченко", "АО Ромашка", "Smith, Jones & Co. (Holdings) Ltd", "“Alfa” – Beta/Gamma + Delta: No. 1", "Non\u00a0Breaking B.V.", "Jean\u2011Luc D‘Arc"])("%s", (name) => {
    useSanctionsList(LIST);
    expect(screenName(name, 0.88, NOW)).toMatchObject({ result: "clear", hits: [], unreadable: null });
  });
});
