// Purser = T0 = Moneybird (master list 134): the three-way comparison, on the recorded sandbox checks. They agree only
// when the computed difference is 0; one cent off on either side is found and named. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { purserView, reconcile3, differenceLines } from "../src/accounting/reconcile3.js";
import { centsOf, moneybirdCheck, recordedChecks, t0Check, T0_READBACK_2026_11_10 } from "../src/accounting/recordedChecks.js";
import { vaultWorld } from "./fakes/vaultWorld.js";
import { ledgerRows } from "../src/ledger/core.js";

const record = JSON.parse(readFileSync(new URL("../docs/runs/2026-11-12-moneybird-sandbox.json", import.meta.url), "utf8")) as { reconciliation: { read_at: string; differences: number; rows: { number: string; role: string; purser: Record<string, string>; erp: Record<string, string> }[] } };

describe("reconcile3", () => {
  const docs = (gross: number) => new Map([["VE-889", { net: 200, vat: 42, gross }]]);

  it("agrees when all three hold the same amounts, and names each difference with every side's amount", () => {
    const same = reconcile3({ purser: { documents: docs(242), accounts: new Map([["6900", 200]]) }, t0: { accounts: new Map([["6900", 200]]) }, moneybird: { documents: docs(242) } });
    expect(same).toMatchObject({ agree: true, documents: 1, accounts: 1, differences: [], compared: ["T0", "Moneybird"] });
    const off = reconcile3({ purser: { documents: docs(242) }, moneybird: { documents: docs(243) } });
    expect(off.agree).toBe(false);
    expect(differenceLines(off)).toEqual(["Document VE-889, gross: Purser 2.42, Moneybird 2.43"]);
    const missing = reconcile3({ purser: { accounts: new Map([["1200", 1]]) }, t0: { accounts: new Map() } });
    expect(differenceLines(missing)).toEqual(["Account 1200, net: Purser 0.01, T0 not there"]);
  });

  it("never agrees on nothing compared", () => {
    expect(reconcile3({ purser: { documents: new Map() } }).agree).toBe(false);
    expect(reconcile3({ purser: { documents: new Map() }, moneybird: { documents: new Map() } }).agree).toBe(false);
  });

  it("reads Purser's own view from the ledger: net per account and currency, gross and paid per supplier document", async () => {
    const w = await vaultWorld();
    const v = purserView(ledgerRows(w.db));
    const total = [...v.accounts.values()].reduce((s, c) => s + c, 0);
    expect(total).toBe(0);
    const paid = [...v.documents.values()].find((d) => (d.paid ?? 0) > 0)!;
    expect(paid.paid).toBe(paid.gross);
  }, 60_000);
});

describe("the recorded sandbox checks", () => {
  it("holds the T0 rows to the table in the run record", () => {
    const page = readFileSync(new URL("../docs/runs/2026-11-10-t0-journal-sandbox.md", import.meta.url), "utf8");
    const section = page.slice(page.indexOf("Per T:0 account, ours and T:0's"));
    const rows = [...section.matchAll(/^\| (\d{5} \([^)]+\)) \| ([-\d,.]+) \| ([-\d,.]+) \|$/gm)].map((m) => ({ account: m[1]!, ours: m[2]!, t0: m[3]! }));
    expect(rows).toEqual(T0_READBACK_2026_11_10);
    expect(centsOf("-21,140,636.23")).toBe(-2_114_063_623);
  });

  it("recomputes 0 differences from both records, and the Moneybird count matches the record's own", () => {
    const [t0, mb] = recordedChecks();
    expect(t0!.result).toMatchObject({ agree: true, accounts: 9, differences: [] });
    expect(mb!.result).toMatchObject({ agree: true, documents: record.reconciliation.rows.length, differences: [] });
    expect(record.reconciliation.differences).toBe(0);
    expect(mb!.date).toBe(record.reconciliation.read_at.slice(0, 10));
  });

  it("finds the one cent that is off, on Purser's side or on the other side", () => {
    const t0Off = T0_READBACK_2026_11_10.map((r, i) => (i === 7 ? { ...r, t0: "50.32" } : r));
    const a = t0Check(t0Off).result;
    expect(a.agree).toBe(false);
    expect(differenceLines(a)).toEqual(["Account 63410 (6100), net: Purser 50.31, T0 50.32"]);

    const copy = structuredClone(record);
    copy.reconciliation.rows[0]!.purser.gross = "3.28";
    const b = moneybirdCheck(copy).result;
    expect(b.agree).toBe(false);
    expect(differenceLines(b)).toEqual([`Document ${copy.reconciliation.rows[0]!.number}, gross: Purser 3.28, Moneybird 3.27`]);
  });
});
