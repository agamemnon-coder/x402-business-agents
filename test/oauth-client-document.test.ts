// The document at an OAuth client's id (cloud/src/claude/oauth.ts cimdClient) is on a stranger's host, and /oauth/token
// fetches it before a code is looked at (24 Dec 2026, security review). It was read whole into memory before its 10 kB
// limit was checked: an endless or highly compressed answer could take the Worker down for everyone on it. Now it is
// read piece by piece and let go at the limit, and /oauth/token is held to the sign-in limit per address.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clientOf, exchange, type FetchDoc } from "../cloud/src/claude/oauth.js";
import type { Sql } from "../cloud/src/store.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const NOW = new Date("2026-12-24T10:00:00Z");
let n = 0;
const id = () => `https://client${++n}.example/oauth.json`;
/** A document given in pieces; `seen` counts what was pulled from the host and whether it was told to stop. */
function host(pieces: () => Uint8Array | null, init: ResponseInit = {}) {
  const seen = { bytes: 0, cancelled: false };
  const fetchDoc: FetchDoc = async () => new Response(new ReadableStream<Uint8Array>({
    pull(c) { const p = pieces(); if (!p) return c.close(); seen.bytes += p.length; c.enqueue(p); },
    cancel() { seen.cancelled = true; },
  }, { highWaterMark: 0 }), init);
  return { seen, fetchDoc };
}
/** A megabyte in 4 kB pieces: far more than is ever taken, and not endless, so a reader that takes it all fails instead of hanging. */
const megabyte = () => { let left = 256; return () => (left-- > 0 ? new Uint8Array(4096).fill(32) : null); };
const document_ = (client: string) => new TextEncoder().encode(JSON.stringify({ client_id: client, client_name: "Claude", redirect_uris: ["https://claude.ai/cb"], pad: "é".repeat(1500) }));
const inPieces = (b: Uint8Array, size: number) => { let at = 0; return () => { if (at >= b.length) return null; const p = b.slice(at, at + size); at += size; return p; }; };

describe("a client's metadata document", () => {
  it("is let go at 10 kB: of a megabyte no more than that is pulled, and the host is told to stop", async () => {
    const h = host(megabyte());
    await expect(clientOf("s", id(), h.fetchDoc, NOW)).rejects.toMatchObject({ code: "invalid_client", message: expect.stringMatching(/larger than 10 kB/) as string });
    expect(h.seen.bytes).toBeLessThanOrEqual(3 * 4096);
    expect(h.seen.cancelled).toBe(true);
  });

  it("is not read at all when it says it is larger, or when the host answers anything but 200", async () => {
    const big = host(megabyte(), { headers: { "content-length": "5000000" } });
    await expect(clientOf("s", id(), big.fetchDoc, NOW)).rejects.toThrow(/larger than 10 kB/);
    const gone = host(megabyte(), { status: 404 });
    await expect(clientOf("s", id(), gone.fetchDoc, NOW)).rejects.toThrow(/answered 404/);
    for (const h of [big, gone]) expect(h.seen).toEqual({ bytes: 0, cancelled: true });
  });

  it("that stops halfway is a refused client, not a failure of the server", async () => {
    let i = 0;
    const h = host(() => { if (i++) throw new Error("reset"); return new Uint8Array(10); });
    await expect(clientOf("s", id(), h.fetchDoc, NOW)).rejects.toMatchObject({ status: 401, code: "invalid_client" });
  });

  it("of a proper size is read whole, also in pieces that cut a letter in two", async () => {
    const client = id(), h = host(inPieces(document_(client), 7));
    expect(await clientOf("s", client, h.fetchDoc, NOW)).toMatchObject({ n: "Claude", r: ["https://claude.ai/cb"] });
  });

  it("is not fetched for a token request without a proper code_verifier", async () => {
    let asked = 0;
    const form = new URLSearchParams({ grant_type: "authorization_code", client_id: id(), code: "x", code_verifier: "short" });
    await expect(exchange({} as Sql, "s", "https://cloud.test", form, NOW, async () => { asked += 1; return new Response("{}"); })).rejects.toThrow(/code_verifier: 43 to 128/);
    expect(asked).toBe(0);
  });
});

describe("POST /oauth/token", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud({ rate: { perMinute: 600, signInPerMinute: 30 } }); });
  afterAll(() => c.close());
  it("is held to the sign-in limit per address: past it 429, and another address still gets its answer", async () => {
    const ask = async (ip: string) => (await c.fetch("https://cloud.test/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "cf-connecting-ip": ip }, body: "grant_type=authorization_code&code=x&client_id=nobody" })).status;
    const got: number[] = [];
    for (let i = 0; i < 31; i++) got.push(await ask("203.0.113.9"));
    expect(got.slice(0, 30).every((s) => s === 400 || s === 401)).toBe(true);
    expect(got[30]).toBe(429);
    expect([400, 401]).toContain(await ask("203.0.113.10"));
  });
});
