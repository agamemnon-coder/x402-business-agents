// What a browser refused on a page of Purser Cloud (cloud/src/browserReports.ts; ASVS 5.0 V3.4.7): every page's policy says
// where to report, the report is counted by day and rule, and nothing else of it is kept: no page address (one can carry a
// key in its query), nothing of what was blocked. A flood is cut, per address and per day.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BROWSER_REPORTS_PATH } from "../cloud/src/baseHeaders.js";
import { BROWSER_REPORTS_KEEP_DAYS, BROWSER_REPORTS_SCHEMA, pruneBrowserReports, REPORT_MAX_BYTES, REPORTS_PER_DAY, REPORTS_PER_MINUTE, REPORTS_PER_POST } from "../cloud/src/browserReports.js";
import { ADMIN_TOKEN, ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

let c: TestCloud;
beforeEach(() => { c = testCloud(); });
afterEach(() => c.close());

const SECRET = "https://cloud.example/#/invite?token=very-secret-token-in-a-link";
const violation = (effectiveDirective: string) => ({ type: "csp-violation", age: 1, url: SECRET, user_agent: "Mozilla/5.0 (a person's browser)", body: { documentURL: SECRET, blockedURL: "https://evil.example/x.js", effectiveDirective, sample: "alert(1)" } });
const post = (body: unknown, o: { ip?: string; type?: string; origin?: string } = {}) => c.fetch(`${ORIGIN}${BROWSER_REPORTS_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
  headers: { "content-type": o.type ?? "application/reports+json", origin: o.origin ?? ORIGIN, "cf-connecting-ip": o.ip ?? "203.0.113.7" } });
const listed = async () => (await c.req("GET", "/v1/admin/browser-reports", { key: ADMIN_TOKEN })).json.items;

describe("browser reports", () => {
  it("every page says where to report, in the header and in its policy; an answer that is no page does not", async () => {
    for (const path of ["/", "/try", "/offline"]) {
      const res = await c.fetch(`${ORIGIN}${path}`);
      if (!(res.headers.get("content-type") ?? "").includes("text/html")) continue;
      expect(res.headers.get("reporting-endpoints"), path).toBe(`purser="${BROWSER_REPORTS_PATH}"`);
      expect(res.headers.get("content-security-policy"), path).toMatch(/; report-uri \/v1\/browser-reports; report-to purser$/);
    }
    const api = await c.fetch(`${ORIGIN}/v1/health`);
    expect([api.headers.get("reporting-endpoints"), api.headers.get("content-security-policy")]).toEqual([null, expect.not.stringContaining("report")]);
  });

  it("counts the rule in both forms browsers send, and keeps no address, no blocked thing and no word of the report", async () => {
    expect((await post([violation("script-src-elem"), violation("script-src-elem"), { type: "deprecation", body: {} }])).status).toBe(204);
    expect((await post({ "csp-report": { "document-uri": SECRET, "violated-directive": "img-src 'self' https://x", "blocked-uri": "https://evil.example" } }, { type: "application/csp-report" })).status).toBe(204);
    expect((await post([violation(`${SECRET} <b>`)])).status).toBe(204);
    expect(await listed()).toEqual([{ day: "2026-11-08", rule: "script-src-elem", n: 2 }, { day: "2026-11-08", rule: "img-src", n: 1 }, { day: "2026-11-08", rule: "other", n: 1 }]);
    const kept = JSON.stringify([await c.env.sql.all("SELECT * FROM browser_reports"), await c.env.sql.all("SELECT * FROM security_log")]);
    expect(kept).not.toMatch(/secret|evil|alert|Mozilla/);
  });

  it("refuses another kind of body, another site's page and one too large, and takes nonsense without keeping it", async () => {
    expect((await post("x", { type: "text/html" })).status).toBe(415);
    expect((await post([violation("img-src")], { origin: "https://evil.example" })).status).toBe(403);
    expect((await post(`"${"x".repeat(REPORT_MAX_BYTES)}"`)).status).toBe(400);
    for (const bad of ["{", "null", "[null, 1, {\"type\":\"csp-violation\"}]", "{\"csp-report\":\"x\"}"]) expect((await post(bad)).status, bad).toBe(204);
    // A csp-violation with no body names no rule: it counts, as other.
    expect(await listed()).toEqual([{ day: "2026-11-08", rule: "other", n: 1 }]);
  });

  it("cuts a flood per address, per post and per day", async () => {
    for (let i = 0; i < REPORTS_PER_MINUTE; i++) expect((await post([violation("img-src")])).status).toBe(204);
    expect((await post([violation("img-src")])).status).toBe(429);
    expect((await post(Array.from({ length: REPORTS_PER_POST * 2 }, () => violation("font-src")), { ip: "203.0.113.8" })).status).toBe(204);
    expect(await listed()).toEqual([{ day: "2026-11-08", rule: "font-src", n: REPORTS_PER_POST }, { day: "2026-11-08", rule: "img-src", n: REPORTS_PER_MINUTE }]);
    await c.env.sql.run("UPDATE rate_hits SET count = ? WHERE bucket = 'browser-reports'", [REPORTS_PER_DAY]);
    expect((await post([violation("img-src")], { ip: "203.0.113.9" })).status).toBe(429);
    c.clock.now = new Date("2026-11-09T00:00:01Z");
    expect((await post([violation("img-src")], { ip: "203.0.113.9" })).status).toBe(204);
  });

  it("only the platform reads the counts, they go after 90 days, and the migration has the same table", async () => {
    const t = await c.tenant("acme");
    for (const key of [t.key, t.session]) expect((await c.req("GET", "/v1/admin/browser-reports", { key })).status).toBe(401);
    await post([violation("img-src")]);
    const at = (d: number) => new Date(c.clock.now.getTime() + d * 86_400_000);
    expect(await pruneBrowserReports(c.env.sql, at(BROWSER_REPORTS_KEEP_DAYS - 1))).toBe(0);
    expect(await pruneBrowserReports(c.env.sql, at(BROWSER_REPORTS_KEEP_DAYS))).toBe(1);
    for (const f of ["0154_browser_reports", "0001_init"]) expect(readFileSync(`cloud/migrations/${f}.sql`, "utf8")).toContain(`${BROWSER_REPORTS_SCHEMA};`);
  });
});
