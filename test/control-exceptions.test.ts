// P01-021: the control-exception register is well-formed, and no exception is past its expiry.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const Ex = z.object({ control: z.string().min(1), reason: z.string().min(10), accepted_by: z.string().min(1), expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const Reg = z.object({ format: z.literal("purser-control-exceptions/v1"), note: z.string(), exceptions: z.array(Ex) }).strict();

const expired = (r: z.infer<typeof Reg>, today: string) => r.exceptions.filter((e) => e.expires < today).map((e) => e.control);

describe("control exceptions", () => {
  // The register may be empty, so the check itself is shown to find one that is past its day.
  it("the check names an exception past its expiry, and only that one", () => {
    const e = (control: string, expires: string) => ({ control, reason: "a reason long enough", accepted_by: "a person", expires });
    const r = Reg.parse({ format: "purser-control-exceptions/v1", note: "", exceptions: [e("past", "2026-12-23"), e("today", "2026-12-24"), e("later", "2026-12-25")] });
    expect(expired(r, "2026-12-24")).toEqual(["past"]);
  });

  it("parse strictly and none is expired", () => {
    const r = Reg.parse(JSON.parse(readFileSync("docs/security/exceptions/register.json", "utf8")));
    expect(expired(r, new Date().toISOString().slice(0, 10))).toEqual([]);
  });
});
