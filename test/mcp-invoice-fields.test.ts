// What a Claude connector reads of an invoice (cloud/src/claude/invoiceFields.ts): the named fields and no other, so a
// field somebody adds to an invoice's record tomorrow stays inside until it is judged and named.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { invoiceForClaude } from "../cloud/src/claude/invoiceFields.js";

describe("an invoice as a Claude connector reads it", () => {
  it("loses every field nobody named, at the top and inside its findings, versions and rationale", () => {
    const out = invoiceForClaude({
      id: "AP-0001", vendor: "Bergtex", total: "10.00", status: "paid", iban: "DE89370400440532013000", new_field: "x", reading: { vat_id: "DE1" }, bic: "X", review_by: "u_1",
      findings: [{ level: "warn", code: "c", message: "m", iban: "DE89370400440532013000" }], earlier_versions: [{ version: 1, replaced_at: "t", body_json: "{}" }],
      rationale: { outcome: "executed", funding: { account: "DE89370400440532013000" }, extra: 1 },
    });
    expect(out).toEqual({ id: "AP-0001", vendor: "Bergtex", total: "10.00", status: "paid", findings: [{ level: "warn", code: "c", message: "m" }], earlier_versions: [{ version: 1, replaced_at: "t" }], rationale: { outcome: "executed" } });
    expect(invoiceForClaude({ id: "a", rationale: null })).toEqual({ id: "a", rationale: null });
  });
  it("every place a connector gets an invoice's record goes through it", () => {
    for (const [file, n] of [["mcp", 2], ["resources", 1]] as const) {
      const src = readFileSync(`cloud/src/claude/${file}.ts`, "utf8");
      expect(src.match(/withStands\(c\.db/g)).toHaveLength(n);
      expect(src.match(/invoiceForClaude/g)).toHaveLength(n + 1);
    }
  });
});
