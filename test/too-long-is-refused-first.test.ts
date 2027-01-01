// A text that is longer than its field allows is refused for that, before anything else reads it (1 Jan 2027): zod asks the refines after a length that failed too,
// unless the length ends it. Every field whose words come from outside and that has such a question ends there (`abort`).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MoneyLoopSnapshot } from "../cloud/src/moneyLoop.js";
import { UntrustedText } from "../src/headless/terms.js";

describe("a text that is too long", () => {
  it("is refused for its length alone", () => {
    const r = UntrustedText(20).safeParse(`${"a".repeat(30)}\u0007`); expect(r.success).toBe(false); expect(r.error!.issues.map((i) => i.code)).toEqual(["too_big"]);
    expect(UntrustedText(20).safeParse("a\u0007").error!.issues.map((i) => i.code)).toEqual(["custom"]); expect(UntrustedText(20).safeParse("fine").success).toBe(true);
  });
  it("also a payment's reference in a company's snapshot, in no time", () => {
    const review = MoneyLoopSnapshot.shape.receivables.shape.review.element, row = { payment_id: "p1", currency: "EUR", amount_cents: 1, reference: "NW-10", reason: "no invoice named and no open invoice is open for exactly this amount", created_at: "2027-01-01T00:00:00Z" };
    expect(review.safeParse(row).success).toBe(true); expect(review.safeParse({ ...row, reference: "pay NL44 RABO 0123 4567 89" }).error!.issues.map((i) => i.code)).toEqual(["custom"]);
    for (const k of ["reference", "reason"]) { const a = process.cpuUsage(), r = review.safeParse({ ...row, [k]: "NL44RABO0123456789 a@b.co ".repeat(20_000) }), u = process.cpuUsage(a); expect(r.error!.issues.map((i) => [i.code, i.path[0]])).toEqual([["too_big", k]]); expect((u.user + u.system) / 1000).toBeLessThan(1_000); }
  });
  it("wherever a question of our own follows a length", () => {
    const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? files(join(d, f.name)) : f.name.endsWith(".ts") && !f.name.endsWith(".gen.ts") ? [join(d, f.name)] : []));
    // A string's length, then further rules on the same line of calls, then a refine: the length says abort.
    const open = ["src", "cloud/src", "worker/src"].flatMap(files).flatMap((f) => [...readFileSync(f, "utf8").matchAll(/z\.string\(\)(?:\.(?:trim|min|url|email|toLowerCase)\([^()]*\))*\.max\(\w+\)(?:\.(?:min|url|email|trim)\([^()]*\)|\.regex\(\/(?:\\.|[^/\\\n])+\/\w*(?:, "[^"]*")?\))*\.refine\(/g)].map((m) => `${f}: ${m[0]}`));
    expect(open).toEqual([]);
  });
});
