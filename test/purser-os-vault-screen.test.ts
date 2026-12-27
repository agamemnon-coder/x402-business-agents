// The vault's trusted screen (27 Dec 2026): the payment as a person reads it, and nothing of the terms lost on the way. The
// screen's own script (gjs) and src/prompt.ts carry the same function; here both are run.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { promptRows } from "../appliance/workstation/src/prompt.js";

type Rows = typeof promptRows;
const gjs = readFileSync(join(import.meta.dirname, "../appliance/workstation/rootfs/usr/libexec/purser/purser-vault-prompt"), "utf8");
const own = /^function promptRows\([\s\S]*?^\}$/m.exec(gjs)![0];
const screen = ((...a: Parameters<Rows>) => JSON.parse(runInNewContext(`${own}; JSON.stringify(promptRows(...JSON.parse(${JSON.stringify(JSON.stringify(a))})))`) as string) as [string, string][]) as Rows;
const T = "2026-12-04T14:55:00Z", FIELDS: [string, string][] = [["amount", "12400.00"], ["currency", "EUR"], ["iban_last4", "4417"], ["invoice", "AP-1188"], ["memo", "Tents"], ["payee", "Demo Supplier GmbH"]];

describe.each([["src/prompt.ts", promptRows], ["purser-vault-prompt", screen]] as const)("the rows of the trusted screen: %s", (_n, rows) => {
  it("who and how much come first, in plain names", () => {
    expect(rows("P-1", FIELDS, T)).toEqual([["To", "Demo Supplier GmbH"], ["Amount", "12,400.00"], ["Currency", "EUR"], ["Account ending", "4417"], ["Invoice", "AP-1188"], ["For", "Tents"], ["Payment", "P-1"], ["Sign before", "4 Dec 2026, 14:55 UTC"]]);
  });
  it("an amount or a time in any other form stands exactly as it came", () => {
    for (const v of ["12400", "12400.5", "012400.00", "12,400.00", "1e5", "-12400.00", "12400.00 EUR", "999.99", "0.01", " 12400.00"]) expect(rows("P-1", [["amount", v]], T)[0], v).toEqual(["Amount", v]);
    for (const v of ["2026-12-04T14:55:30Z", "2026-13-04T14:55:00Z", "2026-12-04T14:55:00+01:00", "tomorrow", ""]) expect(rows("P-1", [], v).at(-1), v).toEqual(["Sign before", v]);
  });
  it("one cent, one digit more or another place for the point is another line", () => {
    const seen = ["12400.00", "12400.01", "124000.00", "1240000.00", "12040.00"].map((v) => rows("P-1", [["amount", v]], T)[0]![1]);
    expect(seen).toEqual(["12,400.00", "12,400.01", "124,000.00", "1,240,000.00", "12,040.00"]);
  });
  it("a field without a name here is shown under its own, never under one of ours", () => {
    expect(rows("P-1", [["expires", "9999-01-01T00:00:00Z"], ["proposal", "P-2"], ["to", "Somebody"], ["constructor", "x"]], T)).toEqual([["expires", "9999-01-01T00:00:00Z"], ["proposal", "P-2"], ["to", "Somebody"], ["constructor", "x"], ["Payment", "P-1"], ["Sign before", "4 Dec 2026, 14:55 UTC"]]);
  });
});

it("nothing is lost, added or changed, whatever the terms hold, and both give the same", () => {
  const field = fc.tuple(fc.oneof(fc.constantFrom("amount", "payee", "currency", "iban_last4", "memo", "invoice", "expires"), fc.stringMatching(/^[a-z][a-z0-9_.]{0,20}$/)), fc.oneof(fc.string({ maxLength: 40 }), fc.bigInt({ min: 0n, max: 10n ** 14n }).map((n) => `${n}.00`)));
  fc.assert(fc.property(fc.array(field, { maxLength: 14 }), (fields) => {
    const got = promptRows("P-9", fields, T);
    expect(got).toHaveLength(fields.length + 2);
    const digits = (s: string) => s.replace(/,/g, "");
    expect(got.slice(0, -2).map(([, v]) => digits(v)).sort()).toEqual(fields.map(([, v]) => digits(v)).sort());
    expect(screen("P-9", fields, T)).toEqual(got);
  }), { numRuns: 200 });
});
