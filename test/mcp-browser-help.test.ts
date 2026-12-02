// A browser that opens /mcp (site audit, 2 Dec: it downloaded api.json, a 405 sent as an attachment) gets a short help
// page: what /mcp is, how to connect, a link to /connect-ai. An MCP client or a program (no text/html in Accept) keeps
// the JSON 405 with its Allow header, as the MCP transport expects for GET on a server that streams no events.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ORIGIN, testCloud, type TestCloud } from "./support/cloud.js";

const BROWSER_ACCEPT = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

describe("GET /mcp in a browser", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud(); });
  afterAll(() => c.dir && undefined);

  it("answers a browser with a help page, not a download", async () => {
    const r = await c.fetch(`${ORIGIN}/mcp`, { headers: { accept: BROWSER_ACCEPT } });
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/^text\/html/);
    expect(r.headers.get("content-disposition")).toBeNull();
    expect(r.headers.get("content-security-policy")).toMatch(/default-src 'none'/);
    const html = await r.text();
    expect(html).toContain("<h1>");
    expect(html).toContain(`${ORIGIN}/mcp`);
    expect(html).toContain('href="/connect-ai"');
    expect(html).toMatch(/Model Context Protocol/);
    // Honest: it reads, never approves or pays; the demo company is made-up data.
    expect(html).toMatch(/never approves or pays/i);
    expect(html).toMatch(/made-up data/);
  });

  it("the same for /mcp/airwallex", async () => {
    const r = await c.fetch(`${ORIGIN}/mcp/airwallex`, { headers: { accept: BROWSER_ACCEPT } });
    expect(r.status).toBe(200);
    expect(await r.text()).toContain(`${ORIGIN}/mcp/airwallex`);
  });

  it("keeps the JSON 405 with Allow: POST for an MCP client or a program", async () => {
    for (const accept of [undefined, "application/json, text/event-stream", "text/event-stream", "*/*"]) {
      const r = await c.fetch(`${ORIGIN}/mcp`, { headers: accept ? { accept } : {} });
      expect(r.status).toBe(405);
      expect(r.headers.get("allow")).toBe("POST");
      expect(r.headers.get("content-type")).toMatch(/application\/json/);
    }
    // Another method still answers 405, whatever it accepts.
    expect((await c.fetch(`${ORIGIN}/mcp`, { method: "DELETE", headers: { accept: BROWSER_ACCEPT } })).status).toBe(405);
  });
});
