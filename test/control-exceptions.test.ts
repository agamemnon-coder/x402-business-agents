// P01-021: the control-exception register is well-formed, and no exception is past its expiry.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const Ex = z.object({ control: z.string().min(1), reason: z.string().min(10), accepted_by: z.string().min(1), expires: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict();
const Reg = z.object({ format: z.literal("purser-control-exceptions/v1"), note: z.string(), exceptions: z.array(Ex) }).strict();

describe("control exceptions", () => {
  it("parse strictly and none is expired", () => {
    const r = Reg.parse(JSON.parse(readFileSync("docs/security/exceptions/register.json", "utf8")));
    const today = new Date().toISOString().slice(0, 10);
    for (const e of r.exceptions) expect({ c: e.control, live: e.expires >= today }).toEqual({ c: e.control, live: true });
  });
});
