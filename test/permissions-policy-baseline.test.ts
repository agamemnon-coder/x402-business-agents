// P11-011: Permissions-Policy and Referrer-Policy on every answer of both Workers, JSON included.
import { describe, expect, it } from "vitest";
import { COMMON_HEADERS } from "../worker/src/core.js";
import { withBaseline } from "../cloud/src/baseHeaders.js";

describe("baseline headers", () => {
  it("the site Worker's every answer denies camera, microphone, geolocation, payment and USB, and sends no referrer", () => {
    expect(COMMON_HEADERS["permissions-policy"]).toMatch(/camera=\(\)/);
    for (const f of ["microphone=()", "geolocation=()", "payment=()", "usb=()"]) expect(COMMON_HEADERS["permissions-policy"]).toContain(f);
    expect(COMMON_HEADERS["referrer-policy"]).toBe("no-referrer");
  });
  it("Purser Cloud's baseline carries both too", () => {
    const r = withBaseline(new Response("{}", { headers: { "content-type": "application/json" } }));
    expect(r.headers.get("permissions-policy")).toMatch(/camera=\(\)/);
    expect(r.headers.get("referrer-policy")).toBe("no-referrer");
  });
});
