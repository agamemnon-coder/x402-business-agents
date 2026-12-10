// The payout request id's Dafny model (formal/dafny/RequestId.dfy, P19-012) is about the TypeScript: the same seed
// prefixes, the same separator and the same UUID layout. Breaks if src/payouts/requestId.ts changes a prefix or the
// layout without the model, or if a derived id stops having the shape the model proves.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Database from "better-sqlite3";
import { openDb } from "../src/db/open.js";
import { payoutRequestId, replacementRequestId } from "../src/payouts/requestId.js";

const ts = readFileSync("src/payouts/requestId.ts", "utf8");
const dfy = readFileSync("formal/dafny/RequestId.dfy", "utf8");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe("the request id model is the code", () => {
  it("uses the model's prefixes and separator", () => {
    expect(ts).toContain("uuidOf(`purser:payout:1:${companyKey(db)}\\n${billKey(b)}`)");
    expect(ts).toContain("uuidOf(`purser:replacement:1:${original}`)");
    expect(dfy).toContain('const PayoutPrefix: Str := "purser:payout:1:"');
    expect(dfy).toContain('const ReplacementPrefix: Str := "purser:replacement:1:"');
    expect(dfy).toContain('PayoutPrefix + companyKey + "\\n" + bill');
  });

  it("builds the UUID as the model's Uuid does", () => {
    expect(ts).toContain("`${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`");
    expect(dfy).toContain('h[0..8] + "-" + h[8..12] + "-" + "5" + h[13..16] + "-" + [Variant(h[16])] + h[17..20] + "-" + h[20..32]');
  });

  it("derives ids of the proven shape, the same on a second ledger with the same key, others with another key", () => {
    const a = openDb(":memory:");
    const b = new Database(a.serialize()) as unknown as typeof a; // the ledger restored from a backup: the same company key
    const bill = { invoice_no: "INV-1", vendor: "Bergtex Textil GmbH" };
    const id = payoutRequestId(a, bill);
    expect(id).toMatch(UUID);
    expect(replacementRequestId(id)).toMatch(UUID);
    expect(payoutRequestId(b, bill)).toBe(id);
    expect(payoutRequestId(openDb(":memory:"), bill)).not.toBe(id);
  });
});
