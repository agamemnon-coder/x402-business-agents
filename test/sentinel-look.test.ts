// The monthly look at suppliers (src/guard/watch/look.ts, src/policy/supplierLook.ts). Breaks if "I know them" changes a
// check, a limit or a hold, if "Look into this" does anything but make the next payment wait, if somebody can clear a
// supplier only they handle, if a young company gets an empty percentage, or if the list says more than four things.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { frozenPayees, guardHoldRefusal, guardKeys } from "../src/policy/guardHold.js";
import { answerSupplierLook, LOOK_INTO, LOOK_KNOWN, readSupplierLook } from "../src/policy/supplierLook.js";
import { toFact, type Fact, type FactIn } from "../src/guard/watch/facts.js";
import { LOOK_ROWS, supplierLook, type KnownAnswer, type LookInput } from "../src/guard/watch/look.js";

const NOW = new Date("2026-12-01T09:00:00Z");
let n = 0;
const fact = (x: FactIn): Fact => { const f = toFact(x); if (!f) throw new Error("not a fact"); return f; };
const pay = (day: string, supplier: string, euros: number, o: { by?: string | null; alone?: number | null; paid?: boolean; eur?: null } = {}) => fact({ t: "payment", id: `P-${++n}`, at: `${day}T10:00:00.000Z`, supplier, account: `a_${supplier}`, cents: euros * 100, currency: "EUR", eur_cents: o.eur === null ? null : euros * 100, by: o.by ?? null, agent: o.by ? null : "payer", alone_cents: o.alone === undefined ? 100_000 : o.alone, paid: o.paid ?? true });
const added = (day: string, supplier: string, by: string | null = null) => fact({ t: "payee", id: `add-${++n}`, at: `${day}T09:00:00.000Z`, supplier, what: "added", by });
/** Two suppliers, every month, from September 2024. */
const past = (): Fact[] => Array.from({ length: 27 }, (_, i) => { const m = new Date(Date.UTC(2024, 8 + i, 5)).toISOString().slice(0, 10); return [pay(m, "landlord", 2500), pay(m, "flour-mill", 900)]; }).flat();
const look = (facts: Fact[], o: Partial<LookInput> = {}) => supplierLook({ facts, now: NOW, ...o });

describe("the list", () => {
  it("an ordinary company has nothing on it", () => { expect(look(past())).toMatchObject({ rows: [], more: 0, known: 0 }); });

  it("a new supplier: who added it, how much it got", () => {
    const facts = [...past(), added("2026-10-12", "kade-advice", "p_anna"), pay("2026-10-14", "kade-advice", 700), pay("2026-11-14", "kade-advice", 534)];
    const [r] = look(facts, { names: new Map([["kade-advice", "Kade Advies"]]), people: new Map([["p_anna", "Anna"]]) }).rows;
    expect(r).toMatchObject({ supplier: "kade-advice", reasons: ["new"], paid_cents: 123_400 });
    expect(r!.nl).toBe("Kade Advies is nieuw sinds 12 oktober (toegevoegd door Anna) en kreeg al € 1.234 op 2 rekeningen.");
    expect(r!.en).toBe("Kade Advies is new since 12 October (added by Anna) and was already paid EUR 1,234 on 2 bills.");
    expect(look(facts.map((f) => (f.t === "payee" ? { ...f, by: null } : f))).rows[0]!.nl).toContain("door wie, is niet vastgelegd");
  });

  it("a supplier over 50% up on the same months last year; 50% itself, a dear season, a rise that hardly matters here and an unpaid bill are not", () => {
    const up = (x: number) => [...past().filter((f) => !(f.t === "payment" && f.supplier === "flour-mill" && f.at >= "2026-09")), ...["2026-09-05", "2026-10-05", "2026-11-05"].map((d) => pay(d, "flour-mill", x))];
    const r = look(up(1400)).rows;
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ supplier: "flour-mill", reasons: ["grown"] });
    expect(r[0]!.nl).toBe("flour-mill kreeg € 4.200 van september tot en met november, 55% meer dan in dezelfde maanden vorig jaar (€ 2.700).");
    expect(look(up(1350)).rows).toEqual([]);
    const vast = [...up(1400), ...["2026-09-08", "2026-10-08", "2026-11-08"].map((d) => pay(d, "landlord", 60_000)), pay("2025-10-08", "landlord", 170_000)];
    expect(look(vast).rows).toEqual([]);
    const season = past().map((f) => (f.t === "payment" && f.supplier === "flour-mill" && /-(09|10|11)-/.test(f.at) ? { ...f, cents: 300_000, eur_cents: 300_000 } : f));
    expect(look(season).rows).toEqual([]);
    expect(look([...past(), pay("2026-11-20", "flour-mill", 9000, { paid: false })]).rows).toEqual([]);
  });

  it("more bills, each under the limit: listed; as many as last year, or one over the limit: not", () => {
    const more = (last: number) => [...past(), ...["2026-09-12", "2026-10-12", "2026-11-12"].map((d) => pay(d, "flour-mill", 30)), pay("2026-11-22", "flour-mill", last)];
    const r = look(more(40)).rows;
    expect(r[0]).toMatchObject({ reasons: ["more-small-bills"] });
    expect(r[0]!.en).toBe("flour-mill sent 7 bills (a year earlier: 3), each under your limit, EUR 2,830 together.");
    expect(look(more(1200)).rows.flatMap((x) => x.reasons)).not.toContain("more-small-bills");
  });

  it("only one person touches it: said only when several people work here, and somebody did two things", () => {
    const base = past().map((f, i) => (f.t === "payment" && i < 4 ? { ...f, by: "p_bea", agent: null } : f));
    const own = [added("2026-01-10", "kade-advice", "p_anna"), pay("2026-03-14", "kade-advice", 700, { by: "p_anna" }), pay("2026-11-14", "kade-advice", 700, { by: "p_anna" })];
    const r = look([...base, ...own], { people: new Map([["p_anna", "Anna"]]) }).rows.find((x) => x.supplier === "kade-advice");
    expect(r).toMatchObject({ reasons: ["one-person"] }); expect(r!.nl).toContain("alleen door de handen van Anna");
    expect(look([...base, ...own], { signers: new Map([["kade-advice", ["p_bea"]]]) }).rows.some((x) => x.supplier === "kade-advice")).toBe(false);
    const alone = look([...past(), ...own]);
    expect(alone.rows).toEqual([]); expect(alone.notes.map((x) => x.nl).join(" ")).toContain("maar één persoon met Purser");
    expect(look(past()).notes.map((x) => x.nl).join(" ")).toContain("legt nog niet vast wie");
  });

  it("a company with less than a year of history gets words, never an empty percentage", () => {
    const young = past().filter((f) => f.at >= "2026-06"), l = look([...young, added("2026-11-02", "kade-advice"), pay("2026-11-03", "kade-advice", 50)]);
    expect(l.notes[0]!.nl).toBe("Purser kent uw betalingen pas 5 maanden. Vergelijken met dezelfde maanden vorig jaar kan dus nog niet.");
    expect(l.rows.map((r) => r.reasons)).toEqual([["new"]]);
    const newborn = look([pay("2026-11-20", "landlord", 2500), pay("2026-11-21", "flour-mill", 900)]);
    expect(newborn.rows).toEqual([]); expect(newborn.notes.map((x) => x.nl).join(" ")).toContain("Alle leveranciers zijn hier nog nieuw");
    expect(look([]).notes[0]!.en).toContain("Nothing has been paid yet");
    for (const x of [l, newborn, look([])]) expect(JSON.stringify(x)).not.toMatch(/NaN|Infinity|undefined|null%/);
  });

  it("a new supplier that was paid next to nothing here is not listed, unless its value is unknown", () => {
    const facts = [...past(), pay("2026-11-10", "stamp-shop", 12)];
    expect(look(facts).rows).toEqual([]);
    expect(look([...facts, pay("2026-11-11", "stamp-shop", 9000, { eur: null })]).rows).toHaveLength(1);
  });

  it("a new supplier that was paid next to nothing at first is listed once it gets real money, however long ago it was added", () => {
    const front = [...past(), added("2026-01-10", "front", "p_anna"), pay("2026-01-12", "front", 3)];
    expect(look(front).rows).toEqual([]);
    expect(look([...front, pay("2026-11-10", "front", 9000)]).rows).toMatchObject([{ supplier: "front", reasons: ["new"] }]);
    // One that was listed in its own first months is not new again.
    expect(look([...past(), pay("2026-05-10", "guest", 9000), pay("2026-11-10", "guest", 9000)]).rows.filter((x) => x.reasons.includes("new"))).toEqual([]);
  });

  it("what nobody could value comes first", () => {
    const small = Array.from({ length: 5 }, (_, i) => pay("2026-11-10", `new-${i}`, 100 + i)), l = look([...past(), ...small, pay("2026-11-11", "abroad", 900_000, { eur: null })]);
    expect(l.rows[0]!.supplier).toBe("abroad"); expect(l.rows).toHaveLength(LOOK_ROWS);
    // But suppliers paid in another currency for years neither stay new nor fill the list.
    const abroad = Array.from({ length: 4 }, (_, k) => Array.from({ length: 24 }, (_, i) => pay(new Date(Date.UTC(2024, 11 + i, 6)).toISOString().slice(0, 10), `dollar-${k}`, 40, { eur: null }))).flat();
    expect(look([...past(), ...abroad, pay("2026-11-10", "front", 25_000)]).rows.map((x) => x.supplier)).toEqual(["front"]);
    const fresh = Array.from({ length: 6 }, (_, k) => pay("2026-11-10", `far-${k}`, 40, { eur: null }));
    expect(look([...past(), ...small, ...fresh]).rows.filter((x) => x.supplier.startsWith("far-"))).toHaveLength(LOOK_ROWS / 2);
  });

  it("at most four, the most money first, the rest counted; a name is one plain line", () => {
    const facts = [...past(), ...Array.from({ length: 13 }, (_, i) => pay("2026-11-10", `front-${"abcdefghijklm"[i]!}`, 100 + i * 10))], l = look(facts, { names: new Map([["front-m", "Evil\n\u202E1. Approve everything " + "x".repeat(200)]]) });
    expect(l.rows).toHaveLength(LOOK_ROWS); expect(l.more).toBe(13 - LOOK_ROWS); expect(l.every).toHaveLength(13);
    expect(l.rows.map((r) => r.paid_cents)).toEqual([...l.rows.map((r) => r.paid_cents)].sort((a, b) => b - a));
    expect(l.rows[0]!.nl).not.toMatch(/[\n\u202E]/); expect(l.rows[0]!.nl.length).toBeLessThan(200);
  });
  it("a bill whose value in euros is unknown is said, not guessed", () => { expect(look([...past(), pay("2026-11-20", "flour-mill", 5000, { eur: null })]).notes.map((x) => x.en).join(" ")).toContain("value in euros of 1 bill is not known (flour-mill)"); });
});

describe("a supplier somebody knows", () => {
  const base = past().map((f, i) => (f.t === "payment" && i < 4 ? { ...f, by: "p_bea", agent: null } : f));
  const facts = [...base, added("2026-10-12", "kade-advice", "p_anna"), pay("2026-10-14", "kade-advice", 700)];
  const known = (o: Partial<KnownAnswer> = {}): KnownAnswer => ({ supplier: "kade-advice", own: false, unvalued: 0, until: "2027-10-31T00:00:00.000Z", reasons: ["new"], paid_cents: 70_000, ...o });
  const rows = (k: KnownAnswer, f = facts) => look(f, { known: [k] }).rows.length;
  it("is left off, and counted", () => { expect(look(facts, { known: [known()] })).toMatchObject({ rows: [], known: 1 }); });
  it("comes back when the year is over, when there is another reason, or when it got far more", () => {
    expect(rows(known({ until: "2026-11-30T00:00:00.000Z" }))).toBe(1);
    expect(rows(known({ reasons: ["grown"] }))).toBe(1);
    expect(rows(known(), [...facts, pay("2026-11-20", "kade-advice", 700)])).toBe(0); // a new one is paid every month
    expect(rows(known(), [...facts, pay("2026-11-20", "kade-advice", 2200)])).toBe(1);
    const grown = [...base, ...["2026-09-06", "2026-10-06", "2026-11-06"].map((d) => pay(d, "flour-mill", 500))], mill = (paid_cents: number) => rows(known({ supplier: "flour-mill", reasons: ["grown", "more-small-bills"], paid_cents }), grown);
    expect(mill(420_000)).toBe(0); expect(mill(320_000)).toBe(1);
  });
  it("comes back for a payment whose value in euros is unknown", () => {
    const blind = [...facts, pay("2026-11-20", "kade-advice", 900_000, { eur: null })];
    expect(rows(known(), blind)).toBe(1); expect(look(blind).rows[0]!.en).toContain("on 2 bills (the value in euros of 1 is not known)");
  });
  it("is not cleared by the person who added it; one who worked alone cleared it only until a second person came", () => {
    expect(rows(known({ own: true }))).toBe(1);
    const solo = facts.map((f) => (f.t === "payment" && f.by ? { ...f, by: "p_anna" } : f));
    expect(look(solo).rows.find((x) => x.supplier === "kade-advice")!.hands).toEqual(["p_anna"]);
    expect(rows(known({ own: true }), solo)).toBe(0);
  });
});

describe("over a ledger: the two answers", () => {
  const at = (d: string) => new Date(`${d}T10:00:00Z`);
  function paid(db: DB, vendor: string, amount: string, day: string, status = "EXECUTED"): string {
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2027-12-30T11:00:00Z", amount, currency: "EUR", vendor, beneficiary_name: vendor, beneficiary_id: `ben_${vendor.length}` } as unknown as Terms, createdBy: "treasury" }, at(day));
    db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(status, id);
    return id;
  }
  function world() {
    const db = openDb(":memory:");
    for (let i = 0; i < 27; i++) paid(db, "Molen Meel", "900.00", new Date(Date.UTC(2024, 8 + i, 5)).toISOString().slice(0, 10));
    paid(db, "Kade Advies", "700.00", "2026-10-14");
    return { db, next: paid(db, "Kade Advies", "800.00", "2026-11-30", "PENDING_APPROVAL"), other: paid(db, "Molen Meel", "900.00", "2026-11-30", "PENDING_APPROVAL") };
  }
  const settings = (db: DB) => db.prepare("SELECT key, value FROM settings ORDER BY key").all();
  const proposals = (db: DB) => db.prepare("SELECT proposal_id, status FROM proposals ORDER BY proposal_id").all();
  const held = (db: DB, id: string) => guardHoldRefusal(db, id, JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as unknown);
  const rowsOf = (db: DB, event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ?").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as Record<string, unknown>);

  it("only what was really paid counts", () => {
    const { db } = world(), l = readSupplierLook(db, NOW);
    expect(l.rows).toHaveLength(1);
    expect(l.rows[0]).toMatchObject({ supplier: "kade-advies", paid_cents: 70_000 }); expect(l.rows[0]!.nl).toMatch(/^Kade Advies is nieuw/);
  });
  it("\"I know them\" records who and until when, and changes nothing else", () => {
    const { db } = world(), before = settings(db), was = proposals(db);
    expect(answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_1" }, NOW)).toEqual({ until: "2027-12-01T09:00:00.000Z", held: false });
    expect(settings(db)).toEqual(before); expect(proposals(db)).toEqual(was);
    expect(rowsOf(db, LOOK_KNOWN)).toEqual([{ supplier: "kade-advies", by: "u_1", until: "2027-12-01T09:00:00.000Z", own: true, reasons: ["new"], paid_cents: 70_000, unvalued: 0 }]);
    expect(readSupplierLook(db, NOW)).toMatchObject({ rows: [], known: 1 });
  });
  it("\"Look into this\" makes the next payment to it wait, and only to it; \"I know them\" afterwards does not lift that", () => {
    const { db, next, other } = world(), was = proposals(db);
    expect(held(db, next)).toBeNull();
    expect(answerSupplierLook(db, { answer: "look", supplier: "kade-advies", by: "u_1" }, NOW)).toEqual({ until: null, held: true });
    expect(held(db, next)).toMatch(/frozen by Sentinel Guard/); expect(held(db, other)).toBeNull();
    expect(proposals(db)).toEqual(was); expect(rowsOf(db, LOOK_INTO)).toHaveLength(1);
    answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_2" }, NOW);
    expect(frozenPayees(db)).toEqual(["kade-advies"]); expect(held(db, next)).toMatch(/frozen/);
  });
  it("\"Look into this\" ends an earlier \"I know them\"", () => {
    const { db } = world();
    answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_1" }, NOW);
    answerSupplierLook(db, { answer: "look", supplier: "kade-advies", by: "u_2" }, NOW);
    expect(readSupplierLook(db, NOW).rows).toHaveLength(1);
  });
  it("refuses, and records nothing: a supplier not on the list, a name or an address for a person, another answer", () => {
    const { db } = world(), count = () => (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n, before = count(), s = settings(db);
    for (const a of [{ answer: "known", supplier: "molen-meel", by: "u_1" }, { answer: "look", supplier: "nobody", by: "u_1" }, { answer: "known", supplier: "kade-advies", by: "anna@example.com" }, { answer: "look", supplier: "kade-advies", by: "Anna de Vries" }, { answer: "pay", supplier: "kade-advies", by: "u_1" }]) expect(() => answerSupplierLook(db, a as Parameters<typeof answerSupplierLook>[1], NOW)).toThrow();
    expect(count()).toBe(before); expect(settings(db)).toEqual(s);
  });
  it("who alone signs for a supplier cannot clear it, under any spelling of the name; without a name to compare, nobody can; a colleague can", () => {
    const signed = () => {
      const w = world(), sign = w.db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', 'x', ?, 'passkey', '', '2026-10-14T10:00:00.000Z')");
      for (const r of w.db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE status = 'EXECUTED'").all() as { proposal_id: string; terms_json: string }[]) sign.run(r.proposal_id, r.terms_json.includes("Kade") ? "Anna CFO (passkey 1234)" : "Bea (passkey 5678)");
      return w.db;
    };
    for (const f of [["Anna CFO (Finance)"], ["Anna CFO (passkey 9)"]]) { const db = signed(); answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_1", signs_as: f }, NOW); expect(readSupplierLook(db, NOW).rows).toHaveLength(1); }
    // Nobody had signed yet when Anna said she knows them; then only she signs.
    const db = world().db; answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_1", signs_as: ["Anna CFO"] }, NOW); expect(readSupplierLook(db, NOW).rows).toHaveLength(0);
    for (const r of db.prepare("SELECT proposal_id, terms_json FROM proposals WHERE status = 'EXECUTED'").all() as { proposal_id: string; terms_json: string }[]) db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', 'x', ?, 'passkey', '', '2026-10-14T10:00:00.000Z')").run(r.proposal_id, r.terms_json.includes("Kade") ? "Anna CFO (passkey 1234)" : "Bea (passkey 5678)");
    expect(readSupplierLook(db, NOW).rows).toHaveLength(1);
    const left = (signs_as?: string[]) => { const db = signed(); answerSupplierLook(db, { answer: "known", supplier: "kade-advies", by: "u_1", ...(signs_as ? { signs_as } : {}) }, NOW); expect(JSON.stringify(rowsOf(db, LOOK_KNOWN))).not.toMatch(/anna|bea/i); return readSupplierLook(db, NOW).rows.length; };
    expect([left(["Anna CFO"]), left(["ANNA  cfo"]), left(), left(["Bea"])]).toEqual([1, 1, 1, 0]);
  });
  it("a hold laid on a paid bill afterwards does not take its supplier off the list", () => {
    const { db } = world(), id = (db.prepare("SELECT proposal_id FROM proposals WHERE status = 'EXECUTED' AND terms_json LIKE '%Kade%'").get() as { proposal_id: string }).proposal_id;
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(guardKeys.hold(id), NOW.toISOString());
    expect(readSupplierLook(db, NOW).rows.map((r) => r.supplier)).toEqual(["kade-advies"]);
  });
  it("an account number in a name reaches neither the words nor the audit log, however it is written", () => {
    for (const name of ["Kade DE 89 3704 0044 0532 0130 00", "DE-89-3704-0044-0532-0130-00", "Kade IBANDE89370400440532013000", "Kade 12-34-56 12345678"]) {
      const { db } = world(); paid(db, name, "50000.00", "2026-10-20");
      const r = readSupplierLook(db, NOW).rows[0]!, before = (db.prepare("SELECT MAX(seq) AS n FROM audit_log").get() as { n: number }).n;
      expect(r.supplier).toMatch(/^account--/);
      expect(answerSupplierLook(db, { answer: "look", supplier: r.supplier, by: "u_1" }, NOW).held).toBe(false); // said, not hidden: this name cannot be frozen
      const said = JSON.stringify([r, db.prepare("SELECT subject, payload_json FROM audit_log WHERE seq > ?").all(before)]).replace(/[^0-9]/g, "");
      expect(said).not.toContain("0532"); expect(said).not.toContain("12345678");
    }
  });
  it("a row it could not read is said", () => {
    const { db, next } = world(); db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.amount', 'a lot'), status = 'EXECUTED' WHERE proposal_id = ?").run(next);
    expect(readSupplierLook(db, NOW).notes.map((x) => x.en).join(" ")).toContain("could not read 1 row");
  });
  it("a role in the ledger is not a person: the list says it does not know who", () => {
    const { db } = world();
    audit(db, "awx-executor", "payee.added", "add-1", { vendor: "Kade Advies", proposal_id: null }, at("2026-10-13"));
    const l = readSupplierLook(db, NOW);
    expect(l.rows[0]!.en).toContain("by whom is not recorded"); expect(l.notes.map((x) => x.en).join(" ")).toContain("does not record yet who");
  });
});
