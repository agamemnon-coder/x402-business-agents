import { describe, expect, it } from "vitest";
import { holdsNumber } from "./helpers/holdsNumber.js";

describe("does a text hold a number", () => {
  const phone = "+31 113 555 0142";
  it("sees it whole, spaced, joined or in part", () => {
    for (const t of ["call +31 113 555 0142", '{"value":"+311135550142"}', "31-113-555-0142", "ends in 0142", "…555 01…"]) expect(holdsNumber(t, phone), t).toBe(true);
    expect(holdsNumber('{"last4":"7788"}', "7788")).toBe(true);
    expect(holdsNumber("card 4111111111111111", "4111 1111 1111 1111")).toBe(true);
  });
  it("is not taken in by an id or a hash that has the same digits", () => {
    expect(holdsNumber('{"ledger_tenant":"6805653f4ea05559c1d85fc5dc47e5cd","value_sha256":"55106817c4061e46"}', phone)).toBe(false);
    expect(holdsNumber("sha 9a4111bc", "4111")).toBe(false);
  });
});
