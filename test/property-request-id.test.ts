// P19-012: the request-id derivation (src/payouts/requestId.ts) as properties over every input fast-check can think of,
// not only the examples in test/payout-request-id.test.ts. The derivation is what makes a payout idempotent at the bank
// (invariant 3): the same bill in the same company always gives the same id (a restored ledger re-plans it under the
// one Airwallex already holds), another bill or another company never shares one, and each closed attempt moves the
// bill to a new id that none of its earlier attempts used. formal/dafny models the id abstractly; these properties hold
// the TypeScript itself to it. Each names the production change that would make it fail.
import { createHash } from "node:crypto";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { DB } from "../src/db/open.js";
import { invoiceKeyLoose } from "../src/lib/invoiceKey.js";
import { skeleton } from "../src/policy/fraudCore.js";
import { companyKey, payoutRequestId, replacementRequestId, type PayoutBill } from "../src/payouts/requestId.js";

const RUNS = { numRuns: 300 };
const UUID5 = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/**
 * A ledger as payoutRequestId reads it: the company key, and `closed` CANCELLED payouts of the bill being planned (no
 * invoices rows and no negotiation, so every closed payout counts as this bill's, as sameBill errs on refusing).
 */
function ledger(key: string, closed = 0, of = ""): DB {
  return {
    prepare: (sql: string) => ({
      get: () => (/FROM company_key/.test(sql) ? { key } : undefined),
      all: () => (/FROM transfers WHERE status = 'CANCELLED'/.test(sql) ? Array.from({ length: closed }, () => ({ invoice_no: of })) : []),
    }),
  } as unknown as DB;
}

const companyKeyArb = fc.uint8Array({ minLength: 32, maxLength: 32 }).map((b) => Buffer.from(b).toString("hex"));
/** An invoice number as suppliers write them: letters and digit groups with separators. */
const invoiceNo = fc.array(fc.oneof(fc.stringMatching(/^[A-Z]{1,4}$/), fc.stringMatching(/^[1-9]\d{0,5}$/)), { minLength: 1, maxLength: 4 }).map((parts) => parts.join("-"));
const vendor = fc.stringMatching(/^[A-Z][a-z]{2,9}( [A-Z][a-z]{1,8})?( (GmbH|BV|Ltd|SA))?$/);
const bill = fc.record({ invoice_no: invoiceNo, vendor }) as fc.Arbitrary<PayoutBill>;

describe("the request id of a bill's payout", () => {
  it("is always a version-5 UUID (Airwallex's request_id form), for every key, bill and attempt", () => {
    fc.assert(fc.property(companyKeyArb, bill, fc.nat({ max: 12 }), (key, b, k) => {
      expect(payoutRequestId(ledger(key, k, b.invoice_no), b)).toMatch(UUID5);
    }), RUNS);
  });

  it("is a function of the company key and the bill alone: two ledgers with that key plan it under one id (a restore re-plans it under the id Airwallex holds)", () => {
    fc.assert(fc.property(companyKeyArb, bill, (key, b) => {
      expect(payoutRequestId(ledger(key), b)).toBe(payoutRequestId(ledger(key), { ...b }));
    }), RUNS);
  });

  it("is the same however the invoice number is punctuated or zero-padded and the supplier's name cased or spaced", () => {
    const sep = fc.constantFrom("-", "/", " ", ".", "", "_");
    fc.assert(fc.property(companyKeyArb, bill, sep, fc.boolean(), (key, b, s, upper) => {
      const respelled = { invoice_no: b.invoice_no.split("-").map((g) => (/^\d+$/.test(g) ? `0${g}` : g.toLowerCase())).join(s), vendor: ` ${upper ? b.vendor.toUpperCase() : b.vendor.toLowerCase()} ` };
      // Only where the guard reads them as one bill (no separator can merge two letter groups into another bill).
      fc.pre(invoiceKeyLoose(respelled.invoice_no) === invoiceKeyLoose(b.invoice_no) && skeleton(respelled.vendor) === skeleton(b.vendor));
      expect(payoutRequestId(ledger(key), respelled)).toBe(payoutRequestId(ledger(key), b));
    }), RUNS);
  });

  it("differs for another bill: another invoice number or another supplier, as the duplicate guard reads them", () => {
    fc.assert(fc.property(companyKeyArb, bill, bill, (key, a, b) => {
      fc.pre(invoiceKeyLoose(a.invoice_no) !== invoiceKeyLoose(b.invoice_no) || skeleton(a.vendor) !== skeleton(b.vendor));
      expect(payoutRequestId(ledger(key), a)).not.toBe(payoutRequestId(ledger(key), b));
    }), RUNS);
  });

  it("differs for another company: two ledgers' keys never share a bill's id", () => {
    fc.assert(fc.property(companyKeyArb, companyKeyArb, bill, (k1, k2, b) => {
      fc.pre(k1 !== k2);
      expect(payoutRequestId(ledger(k1), b)).not.toBe(payoutRequestId(ledger(k2), b));
    }), RUNS);
  });

  it("after k closed attempts is the k-th replacement of the first id, and no attempt reuses an earlier attempt's id", () => {
    fc.assert(fc.property(companyKeyArb, bill, (key, b) => {
      const ids = Array.from({ length: 16 }, (_, k) => payoutRequestId(ledger(key, k, b.invoice_no), b));
      ids.forEach((id, k) => { if (k > 0) expect(id).toBe(replacementRequestId(ids[k - 1]!)); });
      expect(new Set(ids).size).toBe(ids.length);
    }), { numRuns: 60 });
  });

  it("is SHA-256 of the domain tag, the key and the bill as the guard reads it, in UUID form: the derivation written out", () => {
    fc.assert(fc.property(companyKeyArb, bill, (key, b) => {
      const h = createHash("sha256").update(`purser:payout:1:${key}\n${skeleton(b.vendor)}\n${invoiceKeyLoose(b.invoice_no)}`).digest("hex");
      const want = `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
      expect(payoutRequestId(ledger(key), b)).toBe(want);
    }), RUNS);
  });

  it("is refused, never drawn at random, when the ledger has no well-formed company key", () => {
    for (const bad of ["", "00", "x".repeat(64), "A".repeat(64)]) {
      expect(() => companyKey(ledger(bad))).toThrow("the ledger has no company key; no payout is planned without one (open the ledger with openDb)");
      expect(() => payoutRequestId(ledger(bad), { invoice_no: "INV-1", vendor: "Acme" })).toThrow(/no company key/);
    }
  });
});
