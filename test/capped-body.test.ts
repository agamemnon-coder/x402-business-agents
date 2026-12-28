// A body without a content-length, on the site Worker's public POST routes (24 Dec 2026): the whole of it was read before
// its size was looked at. Now each reader stops at its limit (src/lib/cappedBody.ts), so what is pulled from the network
// is bounded; and /api/try and the webhook have an edge limit per address.
// Breaks if a route reads on past its limit, if a real webhook's signature is no longer checked over what was sent, or if
// an ordinary request is refused. No network.
import Database from "better-sqlite3";
import { createHmac } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cappedText } from "../src/lib/cappedBody.js";
import { PILOT_REQUEST_PATH } from "../src/business/pilotRequest.js";
import { Relay, type Sql } from "../worker/src/core.js";
import { bucketOf } from "../worker/src/edgeLimit.js";
import { PilotDesk } from "../worker/src/pilotDesk.js";
import { TryDesk } from "../worker/src/try.js";

const SITE = "https://purseragent.com";
const NOW = new Date("2026-12-24T10:00:00Z");
const CHUNK = 64 * 1024;
const sqlOver = (db: Database.Database): Sql => ({ exec(query, ...bindings) { const st = db.prepare(query); const rows = st.reader ? st.all(...bindings) : (st.run(...bindings), []); return { toArray: () => rows }; } });
const sql = () => sqlOver(new Database(":memory:"));
/** A body that never says its size: 50 MB of "a" in chunks, and how much of it was pulled. */
function flood(total = 50_000_000) {
  const seen = { pulled: 0, cancelled: false };
  const chunk = new Uint8Array(CHUNK).fill(97);
  const body = new ReadableStream<Uint8Array>({ pull(c) { if (seen.pulled >= total) return c.close(); seen.pulled += CHUNK; c.enqueue(chunk); }, cancel() { seen.cancelled = true; } }, { highWaterMark: 0 });
  return { seen, body };
}
const post = (path: string, body: BodyInit, headers: Record<string, string> = {}) => new Request(`${SITE}${path}`, { method: "POST", body, headers: { origin: SITE, "content-type": "application/json", ...headers }, duplex: "half" } as RequestInit);

describe("the shared reader", () => {
  it("stops at the limit, in bytes, and reads what fits exactly", async () => {
    const f = flood();
    expect(await cappedText(post("/x", f.body), 100_000)).toBeNull();
    expect(f.seen.pulled).toBeLessThanOrEqual(100_000 + 2 * CHUNK);
    expect(f.seen.cancelled).toBe(true);
    expect(await cappedText(post("/x", "é".repeat(50)), 100)).toBe("é".repeat(50));
    expect(await cappedText(post("/x", "é".repeat(50)), 99)).toBeNull();
    expect(await cappedText(new Request(`${SITE}/x`), 10)).toBe("");
    // A size it does say: refused before a byte is read.
    const g = flood();
    expect(await cappedText(post("/x", g.body, { "content-length": "200000" }), 100_000)).toBeNull();
    expect(g.seen.pulled).toBe(0);
  });
});

describe("the public POST routes pull no more than their limit", () => {
  it("Try Purser", async () => {
    const f = flood();
    expect((await new TryDesk(sql(), {}).fetch(post("/api/try", f.body))).status).toBe(413);
    expect(f.seen.pulled).toBeLessThanOrEqual(3 * CHUNK);
  });

  it("the pilot form and its counter", async () => {
    const desk = new PilotDesk(sql(), { adminToken: "x".repeat(40), now: () => NOW });
    const f = flood(), g = flood();
    expect((await desk.fetch(post(PILOT_REQUEST_PATH, f.body))).status).toBe(413);
    expect(f.seen.pulled).toBeLessThanOrEqual(3_000_000 + 2 * CHUNK);
    expect((await desk.fetch(post("/api/pilot-funnel", g.body))).status).toBe(413);
    expect(g.seen.pulled).toBeLessThanOrEqual(3 * CHUNK);
  });

  it("the webhook: a body without a size is refused at the limit, and a real event still passes its HMAC over what was sent", async () => {
    const secret = ["whsec", "test", "x".repeat(24)].join("_"), ts = String(NOW.getTime());
    const relay = new Relay(sql(), { relayToken: "t".repeat(64), webhookSecret: secret, now: () => NOW });
    const hook = (body: BodyInit, sig: string) => relay.fetch(post("/hooks/airwallex", body, { "x-timestamp": ts, "x-signature": sig }));
    const f = flood();
    expect((await hook(f.body, "0".repeat(64))).status).toBe(413);
    expect(f.seen.pulled).toBeLessThanOrEqual(1_000_000);
    const event = JSON.stringify({ id: "evt-1", name: "payout.transfer.paid", note: "Bäckerei €" });
    const sig = createHmac("sha256", secret).update(ts + event).digest("hex");
    expect((await hook(new Blob([event]).stream(), sig)).status).toBe(200);
    expect((await hook(event.replace("paid", "Paid"), sig)).status).toBe(401);
  });

  it("no route of the site Worker reads a whole request body any more", () => {
    for (const f of readdirSync("worker/src").filter((x) => x.endsWith(".ts") && x !== "pages.gen.ts")) {
      expect({ f, whole: /\breq(?:uest)?\.(?:text|json|arrayBuffer|formData|blob)\(\)/.test(readFileSync(`worker/src/${f}`, "utf8")) }).toEqual({ f, whole: false });
    }
    expect(readFileSync("cloud/src/try/engineRoutes.ts", "utf8")).not.toMatch(/c\.req\.text\(\)/);
  });
});

describe("the edge limits", () => {
  it("count Try Purser and the webhook, each in a bucket of its own", () => {
    expect([bucketOf(post("/api/try", "{}")), bucketOf(post("/hooks/airwallex", "{}"))]).toEqual(["try", "webhook"]);
  });
});
