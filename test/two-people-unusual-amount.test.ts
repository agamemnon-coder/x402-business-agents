// A second person for an unusual amount (30 Nov; open risk "no limit per invoice"). Invoice fraud and CEO fraud use a
// supplier on file and its bank details on file, and inflate only the amount; until now that waited for the CFO's
// signature alone unless the CFO had set a four-eyes threshold below it. Now a supplier payment more than the CFO's
// multiple (approval.two_people_multiple, default 3) of the median of its payee's last paid payments in the same
// currency, once enough were paid, needs two different people's passkeys, whatever the four-eyes threshold. The
// requirement and its numbers are written into the terms the passkeys sign (two_people), so the execution guard counts
// signatures from the signed terms and editing a row cannot drop it.
// Breaks if an inflated payment runs on one person's signature (at decide or at execution), if a usual one needs two,
// if the rule applies on a short history or across currencies or payees, if the requirement is not in the signed terms,
// if the policy stops being the CFO's to tighten only from the phone, or if the confirm screen stops saying why.
import { beforeAll, describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment, recordPasskey } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, beginExecution, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { fourEyes } from "../src/policy/fourEyes.js";
import { currentPolicy, loosens, policyValue, validateChange } from "../src/policy/rules.js";
import { approvalSignatureRefusal, WITHIN_LIMIT } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { payablesFacts, policyLoosens, whyYou } from "../src/approve/client.js";
import { phonePhrases } from "../src/ui/i18n.js";

const NOW = new Date("2026-11-30T10:00:00Z");
const KEY = "approval.two_people_multiple";
const RP = "purser.example";
const ORIGIN = `https://${RP}`;

const set = (db: DB, key: string, value: string) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());

function payment(db: DB, amount: string, o: { payee?: string; currency?: string; kind?: string } = {}): string {
  const payee = o.payee ?? "Bergtex Textil GmbH";
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: o.kind ?? "invoice_payment", proposal_id: id, expires_at: "2026-11-30T11:00:00Z", amount, currency: o.currency ?? "EUR", vendor: payee, beneficiary_name: payee, beneficiary_id: `ben_${payee.replace(/\W/g, "")}`, invoice_no: `INV-${id}` } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return id;
}
/** A payment already paid to the payee: its history. */
function paid(db: DB, amount: string, o: { payee?: string; currency?: string } = {}): void {
  db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(payment(db, amount, o));
}
const row = (db: DB, id: string) => db.prepare("SELECT kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string; status: string };
const termsOf = (db: DB, id: string) => JSON.parse(row(db, id).terms_json) as Record<string, unknown>;
const message = (f: () => unknown) => { try { f(); return null; } catch (e) { return (e as Error).message; } };
/** Four paid invoices of EUR 1,000.00 to Bergtex: its usual amount. */
function history(db: DB): void {
  for (const a of ["900.00", "1000.00", "1000.00", "1100.00"]) paid(db, a);
}

describe("a second person for an unusual amount: the rule", () => {
  it("is CFO policy, on by default at 3 times; off or higher loosens (Face ID on the runner), lower tightens, on the phone too", () => {
    const db = openDb(":memory:");
    expect(policyValue(db, KEY)).toBe("3");
    expect(policyValue(db, "approval.four_eyes_eur")).toBe(""); // four eyes' own threshold stays off
    const entry = currentPolicy(db).find((e) => e.key === KEY)!;
    expect(entry).toMatchObject({ value: "3", kind: "choice" });
    expect(entry.label).toMatch(/two people/i);
    expect(validateChange(db, { key: KEY, from: "3", to: "2" })).toBeNull();
    expect(validateChange(db, { key: KEY, from: "3", to: "7" })).toMatch(/must be one of/);
    for (const [from, to, looser] of [["3", "off", true], ["3", "5", true], ["3", "2", false], ["off", "3", false], ["2", "3", true]] as const) {
      expect(loosens({ key: KEY, from, to })).toBe(looser);
      expect(policyLoosens({ key: KEY, from, to })).toBe(looser);
    }
  });

  it("writes the requirement and its numbers into the signed terms above 3 times the payee's median paid amount; not at 3 times", () => {
    const db = openDb(":memory:");
    history(db);
    const big = payment(db, "3000.01");
    expect(termsOf(db, big).two_people).toEqual({ rule: "unusual_amount", usual: "1000.00", currency: "EUR", multiple: "3", median_of: "4" });
    // The hash covers it: the stored hash is the hash of the terms with the requirement in them.
    expect(termsHash(termsOf(db, big) as Terms)).toBe(row(db, big).terms_sha256);
    expect(fourEyes(db, row(db, big))).toBe(true);
    const usual = payment(db, "3000.00");
    expect(termsOf(db, usual).two_people).toBeUndefined();
    expect(fourEyes(db, row(db, usual))).toBe(false);
    // A supplier payment (any currency, its own route) the same.
    expect(termsOf(db, payment(db, "3500.00", { kind: "supplier_payment" })).two_people).toMatchObject({ usual: "1000.00" });
  });

  it("needs enough history, in the same currency, to the same payee; only the last six paid count", () => {
    const db = openDb(":memory:");
    for (const a of ["100.00", "100.00", "100.00"]) paid(db, a);
    expect(termsOf(db, payment(db, "5000.00")).two_people).toBeUndefined(); // three paid: too few to say what is usual
    for (const a of ["100.00", "100.00", "100.00"]) paid(db, a, { currency: "USD" });
    expect(termsOf(db, payment(db, "5000.00")).two_people).toBeUndefined(); // the USD ones are another currency's history
    expect(termsOf(db, payment(db, "5000.00", { payee: "Alpenwolle AG" })).two_people).toBeUndefined(); // another payee
    paid(db, "100.00");
    expect(termsOf(db, payment(db, "300.01")).two_people).toMatchObject({ usual: "100.00", median_of: "4" });
    // Six later large ones push the small ones out of the last six.
    const db2 = openDb(":memory:");
    for (const a of ["10.00", "10.00", "10.00", "10.00", "2000.00", "2000.00", "2000.00", "2000.00", "2000.00", "2000.00"]) paid(db2, a);
    expect(termsOf(db2, payment(db2, "5000.00")).two_people).toBeUndefined();
    expect(termsOf(db2, payment(db2, "6000.01")).two_people).toMatchObject({ usual: "2000.00", median_of: "6" });
  });

  it("follows the CFO's tighter multiple, also for a payment filed before it; switched off, nothing new is marked", () => {
    const db = openDb(":memory:");
    history(db);
    const filed = payment(db, "2500.00");
    expect(fourEyes(db, row(db, filed))).toBe(false);
    set(db, KEY, "2");
    expect(fourEyes(db, row(db, filed))).toBe(true); // read live as well: the tighter policy applies at once
    expect(termsOf(db, payment(db, "2500.00")).two_people).toMatchObject({ multiple: "2" });
    set(db, KEY, "off");
    expect(termsOf(db, payment(db, "9000.00")).two_people).toBeUndefined();
  });
});

describe("a second person for an unusual amount: approving it", () => {
  function people(db: DB): void {
    for (const [label, id, add] of [["max", "cred-max", false], ["anna", "cred-anna", true]] as const) {
      const { window } = openEnrolment(db, { rpId: "kit11.example.workers.dev", origin: "https://kit11.example.workers.dev", ...(add ? { addPerson: label } : { replace: true }) }, NOW);
      recordPasskey(db, { window, credentialId: id, publicKey: "pk", counter: 0, transports: null, aaguid: null, registrationJson: "{}", label }, NOW);
    }
  }
  const sign = (db: DB, id: string, who: string, cred: string) => {
    const p = row(db, id);
    return decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: `${who} (passkey ${cred.padEnd(8, "x").slice(0, 8)})`, method: "passkey", signedSha256: p.terms_sha256, passkey: { credentialId: cred, assertionSha256: `a-${cred}-${id}` } }, NOW);
  };

  it("one person's Face ID keeps it waiting; the same person again is refused; a second person approves it", () => {
    const db = openDb(":memory:");
    people(db);
    history(db);
    const id = payment(db, "9000.00");
    expect(sign(db, id, "max", "cred-max")).toBe("PENDING_APPROVAL");
    expect(message(() => sign(db, id, "max", "cred-max"))).toMatch(/already approved .* a second person must approve it/);
    expect(sign(db, id, "anna", "cred-anna")).toBe("APPROVED");
    // A usual amount still needs one person.
    expect(sign(db, payment(db, "1200.00"), "max", "cred-max")).toBe("APPROVED");
  });

  it("is never approved by code within the limit to pay alone", () => {
    const db = openDb(":memory:");
    setSystemDefaultAloneLimit(db, "5000.00", NOW);
    history(db);
    const id = payment(db, "4000.00");
    expect(approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: "5000.00" }, rule: "within the limit", agent: "payer" }, NOW))
      .toMatchObject({ ok: false, reason: expect.stringMatching(/two people.*EUR 4,000\.00 is more than 3 times Bergtex Textil GmbH's usual EUR 1,000\.00/) });
  });
});

describe("a second person for an unusual amount: the execution guard", () => {
  let tickets = 0;
  let counter = 0;
  const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
    ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });
  async function enrol(db: DB, label: string, add: boolean): Promise<FakeAuthenticator> {
    const phone = new FakeAuthenticator();
    const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN, ...(add ? { addPerson: label } : {}) }, NOW);
    const r = await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label }, NOW);
    expect(r.status).toBe("pending");
    confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
    return phone;
  }
  const signWith = (phone: FakeAuthenticator, db: DB, id: string) => {
    const hash = row(db, id).terms_sha256;
    return item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id);
  };
  /** One person's genuine signature, with the approval row and status written as if one were enough. */
  function oneSignatureApproved(db: DB, id: string): void {
    const hash = row(db, id).terms_sha256;
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max (passkey forged00)', 'passkey', ?, ?)").run(id, hash, hash.slice(0, 8), NOW.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
  }

  it("refuses one person's signature over the signed requirement, even with the policy row switched off and the history rewritten", async () => {
    const db = openDb(":memory:");
    const max = await enrol(db, "max", false);
    await enrol(db, "anna", true);
    history(db);
    const id = payment(db, "9000.00");
    expect((await processAssertion(db, signWith(max, db, id), NOW)).status).not.toBe("approved"); // 1 of 2
    oneSignatureApproved(db, id);
    // Whoever edits rows cannot drop the requirement: the rule switched off, the payee's history gone.
    set(db, KEY, "off");
    db.prepare("DELETE FROM proposals WHERE status = 'EXECUTED'").run();
    expect(message(() => beginExecution(db, id, () => {}, NOW))).toMatch(/needs the passkey signatures of 2 different people, and 1 verifies/);
    expect(row(db, id).status).toBe("APPROVED");
  });

  it("runs once two different people signed the exact terms", async () => {
    const db = openDb(":memory:");
    const max = await enrol(db, "max", false);
    const anna = await enrol(db, "anna", true);
    history(db);
    const id = payment(db, "9000.00");
    await processAssertion(db, signWith(max, db, id), NOW);
    expect((await processAssertion(db, signWith(anna, db, id), NOW)).status).toBe("approved");
    expect(beginExecution<Terms & { amount: string }>(db, id, () => {}, NOW).amount).toBe("9000.00");
  });

  it("refuses an approval by code within the limit for terms that need two people", async () => {
    const db = openDb(":memory:");
    setSystemDefaultAloneLimit(db, "9999.00", NOW);
    history(db);
    const id = payment(db, "4000.00");
    const hash = row(db, id).terms_sha256;
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'Purser''s code', 'policy', ?, ?)").run(id, hash, hash.slice(0, 8), NOW.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(id);
    audit(db, "system", WITHIN_LIMIT, id, { terms_sha256: hash, agent: "payer" }, NOW);
    expect(approvalSignatureRefusal(db, id)).toMatch(/two people/);
  });
});

describe("a second person for an unusual amount: the confirm screen says why", () => {
  beforeAll(() => { (globalThis as { PURSER_PHRASES?: unknown }).PURSER_PHRASES = phonePhrases(); });
  const two = { rule: "unusual_amount", usual: "1000.00", currency: "EUR", multiple: "3", median_of: "4" };
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0009", amount: "9000.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", invoice_no: "BTX-9", two_people: two };

  it("names the usual amount, the multiple and the history, beside 'two people'", () => {
    const why = whyYou(terms, [], { approved_by: [] });
    expect(why).toMatch(/It needs two people: EUR 9,000\.00 is more than 3 times Bergtex Textil GmbH's usual EUR 1,000\.00 \(the median of its last 4 paid invoices\)\./);
    // Without the requirement in the terms, the plain four-eyes words.
    expect(whyYou({ ...terms, two_people: undefined }, [], { approved_by: [] })).toMatch(/It needs two people \(four eyes\)\./);
  });

  it("warns on a payables payment's first screen, in the company's language", () => {
    const inbox = { ...terms, source: "payables_inbox", document_total_line: "Total EUR 9,000.00", document_currency: "EUR" };
    expect(payablesFacts(inbox, "en").warnings.join(" ")).toMatch(/EUR 9,000\.00 is more than 3 times Bergtex Textil GmbH's usual EUR 1,000\.00/);
    expect(payablesFacts(inbox, "nl").warnings.join(" ")).toMatch(/meer dan 3 keer/);
    expect(payablesFacts({ ...inbox, two_people: undefined }, "en").warnings.join(" ")).not.toMatch(/usual/);
  });
});

// 30 Nov: the server's words are a copy of the confirm screen's (the phone page's script stays self-contained, and the
// relay Worker must not import it): the two say the same thing for every shape of the requirement.
describe("the two-people words, on the server and on the confirm screen", () => {
  it("are the same sentence", async () => {
    const { twoPeopleWords: server } = await import("../src/policy/twoPeopleWords.js");
    const { twoPeopleWords: screen } = await import("../src/approve/client.js");
    const cases: Record<string, unknown>[] = [
      { amount: "9000.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", two_people: { rule: "unusual_amount", usual: "1000.00", currency: "EUR", multiple: "3", median_of: "4" } },
      { amount: "12345678.90", currency: "USD", vendor: "Liffey Linen", two_people: { usual: "1234.5", multiple: "10", median_of: "6" } },
      { amount: "5.00", currency: "EUR", two_people: {} },
      { amount: "5.00", currency: "EUR", two_people: "x" },
      { amount: "5.00", currency: "EUR" },
      { amount: "5.00", currency: "EUR", two_people: null },
    ];
    for (const t of cases) expect(server(t)).toBe(screen(t));
  });
});
