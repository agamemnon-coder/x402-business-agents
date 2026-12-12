// A sealed key's age and rotation from its credential file's time; never "in date" when the time cannot be read.
import { describe, expect, it } from "vitest";
import { keyAge, ROTATE_DAYS } from "../appliance/workstation/src/keyAge.js";

const now = Date.parse("2026-12-12T12:00:00Z"), day = 86_400_000;
describe("keyAge", () => {
  it("in date, then due after ROTATE_DAYS", () => {
    expect(keyAge(now - 10 * day, now, true)).toMatchObject({ sealed: true, days: 10, due: false });
    expect(keyAge(now - (ROTATE_DAYS + 1) * day, now, true)).toMatchObject({ due: true, label: expect.stringMatching(/rotate/) });
  });
  it("not sealed: no age, never due; sealed but unreadable time: unknown, never 'in date'", () => {
    expect(keyAge(null, now, false)).toEqual({ sealed: false, days: null, due: false, label: "Not set" });
    expect(keyAge(null, now, true)).toMatchObject({ sealed: true, days: null, label: "Sealed, age unknown" });
  });
});
