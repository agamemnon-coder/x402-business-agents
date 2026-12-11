// P13-045 and P13-051: every difference the reconciliation finds becomes an exception in a queue, once, until a person
// signs it off. A person takes it (its owner); another person signs it off with a note (two people: the one who looked
// into it is not the one who closes it). An exception nobody took for a day is a warning on /health. The daily close
// of a day holds only when that day was reconciled and no exception from it or before is open.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";
import { reconcile } from "../src/finance/reconcile.js";
import { assignException, closeDay, ExceptionRefused, openExceptions, recordExceptions, resolveException } from "../src/finance/exceptions.js";
import { health } from "../src/ops/health.js";

const now = new Date("2026-12-11T10:00:00Z");
const later = (h: number) => new Date(now.getTime() + h * 3_600_000);
const D = { area: "card" as const, ref: "ct-1", ledger: "approved 19.99", outside: "approved 20.99" };

describe("reconciliation exceptions (P13-045)", () => {
  it("a difference becomes one open exception; seen again it is counted, not added", () => {
    const db = openDb(":memory:");
    recordExceptions(db, [D], now);
    recordExceptions(db, [D], later(1));
    const open = openExceptions(db);
    expect(open).toHaveLength(1);
    expect(open[0]).toMatchObject({ area: "card", ref: "ct-1", status: "OPEN", owner: null, times_seen: 2, first_seen: now.toISOString(), last_seen: later(1).toISOString() });
  });

  it("a person takes it, another signs it off with a note; the owner alone, the system or an empty note cannot", () => {
    const db = openDb(":memory:");
    recordExceptions(db, [D], now);
    const id = openExceptions(db)[0]!.id;
    expect(() => assignException(db, id, { owner: "system", by: "system" }, now)).toThrow(ExceptionRefused);
    assignException(db, id, { owner: "anna", by: "max" }, now);
    expect(() => resolveException(db, id, { by: "anna", note: "Airwallex charged a fee" }, now)).toThrow(/another person/);
    expect(() => resolveException(db, id, { by: "max", note: "  " }, now)).toThrow(/note/);
    resolveException(db, id, { by: "max", note: "Airwallex charged a 1.00 fee; booked to 6100" }, later(2));
    expect(openExceptions(db)).toEqual([]);
    expect(() => resolveException(db, id, { by: "max", note: "again" }, later(3))).toThrow(/not open/);
    expect(db.prepare("SELECT event FROM audit_log WHERE event LIKE 'recon.exception%' ORDER BY seq").all().map((r) => (r as { event: string }).event))
      .toEqual(["recon.exception_opened", "recon.exception_assigned", "recon.exception_resolved"]);
    // The same difference found again after the sign-off is a new exception, not the closed one reopened silently.
    recordExceptions(db, [D], later(4));
    expect(openExceptions(db)).toHaveLength(1);
  });

  it("the reconciliation itself records what it finds", async () => {
    const db = openDb(":memory:");
    await reconcile(db, {}, now);
    expect(openExceptions(db)).toEqual([]);
  });

  it("an exception nobody took for a day is a warning on /health", () => {
    const db = openDb(":memory:");
    recordExceptions(db, [D], now);
    expect(health(db, later(23)).alerts.some((a) => a.code === "recon_exception_unowned")).toBe(false);
    expect(health(db, later(25)).alerts.find((a) => a.code === "recon_exception_unowned")).toMatchObject({ severity: "warning" });
  });
});

describe("the daily close (P13-051)", () => {
  it("holds only when the day was reconciled and nothing from it or before is open", () => {
    const db = openDb(":memory:");
    expect(() => closeDay(db, "2026-12-11", "max", later(14))).toThrow(/no reconciliation ran on 2026-12-11/);
    audit(db, "system", "reconcile.done", null, { checked: 3, differences: 1 }, now);
    recordExceptions(db, [D], now);
    expect(() => closeDay(db, "2026-12-11", "max", later(14))).toThrow(/1 exception\(s\) still open/);
    const id = openExceptions(db)[0]!.id;
    assignException(db, id, { owner: "anna", by: "anna" }, now);
    resolveException(db, id, { by: "max", note: "fee booked" }, later(2));
    expect(closeDay(db, "2026-12-11", "max", later(14))).toMatchObject({ day: "2026-12-11", by: "max", reconciliations: 1, resolved: 1 });
    expect(() => closeDay(db, "2026-12-11", "max", later(15))).toThrow(/already closed/);
    expect(() => closeDay(db, "2026-12-12", "max", later(15))).toThrow(/not over/);
  });
});
