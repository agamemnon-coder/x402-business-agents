// A world for shared fraud intelligence, offline (docs/security/fraud-intel.md): an evaluator and a store in this
// process, each company's own in-memory ledger, and a client per company whose calls reach the two services as that
// company's authenticated session, the way Purser Cloud would carry them. Every byte that crosses between a company
// and a service is kept in `wire`, so a test can read the whole transcript for an account number.
//
// Keys: thrown away with the world (fresh random seeds each time), never in code. Accounts: made here with Dutch bank
// code PSIX and UK bank code PSIX, which no bank has, and a US routing number with prefix 99, which the ABA does not
// assign (valid prefixes: 00-12, 21-32, 61-72, 80): test money only, no real account.
import { ibanSha } from "../../src/agents/invoice.js";
import { secureRandomBytes } from "../../src/crypto/random.js";
import { openDb, type DB } from "../../src/db/open.js";
import { FraudIntelClient } from "../../src/fraudintel/client.js";
import { FraudIntelEvaluator, type Limits, type Role } from "../../src/fraudintel/evaluator.js";
import { normaliseAccount } from "../../src/fraudintel/identifiers.js";
import { confirmFraud, ensureFraudIntelTables, ledgerBindings } from "../../src/fraudintel/ledger.js";
import { FRAUD_INTEL_KEY } from "../../src/fraudintel/rule.js";
import { FraudIntelStore, type StoreLimits } from "../../src/fraudintel/store.js";
import { TERMS_SCHEMA, type Terms } from "../../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../../src/policy/aloneLimit.js";
import { createProposal, nextProposalId } from "../../src/policy/approvals.js";
import { testCompanyDefaults } from "../support/testDefaults.js";

export const NOW = new Date("2026-12-04T10:00:00Z");
export const LIMIT = { currency: "EUR", amount: "5000.00" };

/** An IBAN with its ISO 13616 check digits computed: country, then the BBAN (bank code and account). */
export function makeIban(country: string, bban: string): string {
  const moved = `${bban}${country}00`.replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of moved) rest = (rest * 10 + Number(d)) % 97;
  return `${country}${String(98 - rest).padStart(2, "0")}${bban}`;
}
/** An ABA routing number with its checksum digit: eight digits, then the ninth. */
export function makeRouting(eight: string): string {
  const n = [...eight].map(Number);
  const partial = 3 * (n[0]! + n[3]! + n[6]!) + 7 * (n[1]! + n[4]! + n[7]!) + (n[2]! + n[5]!);
  return `${eight}${(10 - (partial % 10)) % 10}`;
}

/** The shared fraud account (an invoice-redirect mule), and two honest suppliers' accounts. */
export const FRAUD_IBAN = makeIban("NL", "PSIX0000000666");
export const HONEST_IBAN = makeIban("NL", "PSIX0000000101");
export const OTHER_IBAN = makeIban("NL", "PSIX0000000202");
export const THIRD_IBAN = makeIban("NL", "PSIX0000000303");
export const UK_IBAN = makeIban("GB", "PSIX40400112345678");
export const US_ROUTING = makeRouting("99000001");

export interface WorldOptions { limits?: Partial<Limits>; storeLimits?: Partial<StoreLimits>; participants?: Record<string, Role[]>; now?: () => Date }

export function fraudIntelWorld(o: WorldOptions = {}) {
  const now = o.now ?? (() => NOW);
  const ledgers = new Map<string, DB>();
  const wire: string[] = [];
  const participants = o.participants ?? { "acme-gmbh": ["checker", "contributor"], "brightwater-bv": ["checker", "contributor"], "corvid-ltd": ["checker", "contributor"] };
  const evaluator = new FraudIntelEvaluator({
    oprfSeed: secureRandomBytes(32), xwingSeed: secureRandomBytes(32),
    bindings: ledgerBindings((t) => ledgers.get(t) ?? null), participants, now,
    ...(o.limits ? { limits: o.limits } : {}),
  });
  const store = new FraudIntelStore({ evaluatorKid: evaluator.publicKeys().kid, participants, now, limits: { minEntries: 2, minContributors: 2, ...o.storeLimits } });

  /** A company's ledger: the limit to pay alone, the test company's own values, and the check on unless said. */
  function company(tenant: string, check: "on" | "off" = "on"): DB {
    const db = openDb(":memory:");
    setSystemDefaultAloneLimit(db, LIMIT.amount, NOW);
    testCompanyDefaults(db);
    ensureFraudIntelTables(db);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(FRAUD_INTEL_KEY, check, NOW.toISOString());
    ledgers.set(tenant, db);
    return db;
  }

  /**
   * A client for `tenant`. `session`: the tenant its calls are authenticated as (another tenant's, to test that the
   * services refuse a request sealed for someone else).
   */
  function client(tenant: string, session = tenant): FraudIntelClient {
    return new FraudIntelClient({
      tenant, evaluator: evaluator.publicKeys(), now,
      ports: {
        evaluate: async (w) => { wire.push(w); const a = evaluator.handle(session, w); wire.push(a); return a; },
        contribute: async (body) => { wire.push(JSON.stringify(body)); return store.contribute(session, body); },
        snapshot: async () => { const s = store.snapshot(session); wire.push(JSON.stringify(s)); return s; },
      },
    });
  }

  return { evaluator, store, ledgers, wire, company, client, now };
}

/** A payee on file in a ledger, kept as Purser keeps one: SHA-256 of its account key and the last four characters. */
export function addPayee(db: DB, id: string, name: string, account: Parameters<typeof normaliseAccount>[0]): void {
  const a = normaliseAccount(account);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, 'PSIXNL2A', 'EUR', 'SWIFT')").run(id, name, a.last4, ibanSha(a.accountKey!));
}

/** A supplier payment to a payee on file, filed and waiting for approval: its id and terms hash. */
export function pendingPayment(db: DB, beneficiaryId: string, vendor: string, amount = "900.00"): { id: string; sha: string } {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-20T11:00:00Z", amount, currency: "EUR", vendor, beneficiary_name: vendor, beneficiary_id: beneficiaryId } as Terms;
  const p = createProposal(db, { terms, createdBy: "treasury" }, NOW);
  return { id, sha: p.terms_sha256 };
}

/** A payment the CFO rejected, confirmed as fraud by a person: what a contribution is bound to. */
export function confirmedFraud(db: DB, beneficiaryId: string, vendor: string): { id: string; sha: string } {
  const p = pendingPayment(db, beneficiaryId, vendor, "4800.00");
  db.prepare("UPDATE proposals SET status = 'REJECTED' WHERE proposal_id = ?").run(p.id);
  confirmFraud(db, p.id, { actor: "human", name: "Dana Fischer" }, NOW);
  return p;
}
