// MTA-STS for purseragent.com (src/lib/mtaSts.ts): the policy the Worker serves on mta-sts.purseragent.com passes the
// repository's own domain check (src/domainCheck/checks.ts), and that host serves nothing else.
import { describe, expect, it } from "vitest";
import { MTA_STS_HOST, MTA_STS_MX, MTA_STS_PATH, MTA_STS_POLICY, mtaStsResponse } from "../src/lib/mtaSts.js";

describe("MTA-STS on purseragent.com", () => {
  it("serves the policy in enforce mode, as text, naming Cloudflare's and Google's MX hosts", async () => {
    const res = mtaStsResponse(new Request(`https://${MTA_STS_HOST}${MTA_STS_PATH}`))!;
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("version: STSv1\r\nmode: enforce\r\nmx: route1.mx.cloudflare.net\r\nmx: route2.mx.cloudflare.net\r\nmx: route3.mx.cloudflare.net\r\nmx: smtp.google.com\r\nmax_age: 604800\r\n");
    expect(MTA_STS_POLICY).not.toMatch(/\*/);
    expect([...MTA_STS_MX]).toEqual(["route1.mx.cloudflare.net", "route2.mx.cloudflare.net", "route3.mx.cloudflare.net", "smtp.google.com"]);
    // Every host the domain's MX records may name during the move to Google Workspace is allowed; no wildcard.
    for (const mx of MTA_STS_MX) expect(MTA_STS_POLICY).toContain(`mx: ${mx}\r\n`);
  });

  it("answers nothing else on that host, and nothing at all on any other", async () => {
    expect(mtaStsResponse(new Request(`https://${MTA_STS_HOST}/`))!.status).toBe(404);
    expect(mtaStsResponse(new Request(`https://${MTA_STS_HOST}/inbox`))!.status).toBe(404);
    expect(mtaStsResponse(new Request(`https://${MTA_STS_HOST}${MTA_STS_PATH}`, { method: "POST" }))!.status).toBe(404);
    expect(mtaStsResponse(new Request(`https://purseragent.com${MTA_STS_PATH}`))).toBeNull();
    expect(mtaStsResponse(new Request(`https://kit11.max-31b.workers.dev${MTA_STS_PATH}`))).toBeNull();
  });
});
