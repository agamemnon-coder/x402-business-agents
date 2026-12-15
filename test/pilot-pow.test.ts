// The pilot form's bot check (15 Dec 2026, the owner: "a bot shield on the form"): a proof of work, no third party
// (worker/src/pilotPow.ts). Each refusal is tested: no answer, a forged or changed challenge, an old one, too little
// work, one answer used twice; and a solved fresh challenge is the only way a request is stored.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { PILOT_CHALLENGE_PATH, PILOT_REQUEST_PATH, PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { CHALLENGE_MAX, POW_REFUSED, PilotDesk, isPilotPath } from "../worker/src/pilotDesk.js";
import { POW_MAX_BITS, POW_MIN_BITS, POW_TTL_MS, checkPow, makeChallenge, powBits, powKey, solvePow, zeroBits } from "../worker/src/pilotPow.js";

const BASE = "https://kit11.example.workers.dev";
const GOOD = { name: "Ada Jansen", email: "ada@northwind.example" };
let ip = 0;
const mk = (now: () => Date, botCheck = true) => new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token-for-tests", now, log: () => {}, botCheck });
const challenge = async (d: PilotDesk, from = "198.51.100.60") => (await d.fetch(new Request(`${BASE}${PILOT_CHALLENGE_PATH}`, { headers: { "cf-connecting-ip": from } }))).json() as Promise<{ challenge: string | null; bits: number }>;
const send = (d: PilotDesk, body: Record<string, unknown>) => d.fetch(new Request(`${BASE}${PILOT_REQUEST_PATH}`, { method: "POST", headers: { "content-type": "application/json", origin: BASE, "cf-connecting-ip": `198.51.100.${++ip}` }, body: JSON.stringify(body) }));
const stored = async (d: PilotDesk) => ((await (await d.fetch(new Request(`${BASE}${PILOT_REQUESTS_ADMIN_PATH}`, { headers: { "cf-connecting-ip": "192.0.2.9", authorization: "Bearer relay-token-for-tests" } }))).json()) as { requests: unknown[] }).requests.length;

describe("the pilot form's bot check", () => {
  it("stores a request with a solved, fresh challenge, and answers as before", async () => {
    const d = mk(() => new Date("2026-12-15T10:00:00Z"));
    const c = await challenge(d);
    expect(c.bits).toBe(POW_MIN_BITS);
    const res = await send(d, { ...GOOD, pow: await solvePow(c.challenge!, c.bits) });
    expect(res.status).toBe(201);
    expect(await stored(d)).toBe(1);
    expect(isPilotPath(PILOT_CHALLENGE_PATH)).toBe(true);
  });

  it("refuses a request with no answer, a forged challenge, too little work, and one answer used twice", async () => {
    const d = mk(() => new Date("2026-12-15T10:00:00Z"));
    const refused = async (pow: unknown) => {
      const r = await send(d, { ...GOOD, email: `a${++ip}@northwind.example`, ...(pow === undefined ? {} : { pow }) });
      expect(r.status).toBe(403);
      expect(await r.json()).toEqual({ error: POW_REFUSED, code: "botcheck" });
    };
    await refused(undefined);
    await refused("");
    await refused("pp1.123:4");
    // Signed with another key: a challenge only this desk can make.
    const other = await makeChallenge(await powKey("another-secret"), Date.parse("2026-12-15T10:00:00Z"), POW_MIN_BITS);
    await refused(await solvePow(other.challenge, other.bits));
    // A real challenge with its difficulty lowered in the text: the HMAC no longer matches.
    const c = await challenge(d);
    const lowered = c.challenge!.replace(/^pp1\.(\d{13})\.12\./, "pp1.$1.10.");
    await refused(await solvePow(lowered, 10));
    // The right challenge with a nonce that does not do the work.
    let lazy = `${c.challenge}:0`;
    for (let n = 0; zeroBits(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(lazy)))) >= c.bits; n++) lazy = `${c.challenge}:${n + 1}`;
    await refused(lazy);
    // Solved: once, and only once.
    const good = await solvePow(c.challenge!, c.bits);
    expect((await send(d, { ...GOOD, pow: good })).status).toBe(201);
    await refused(good);
    expect(await stored(d)).toBe(1);
  });

  it("refuses an answer older than its window, and one from the future", async () => {
    let now = new Date("2026-12-15T10:00:00Z");
    const d = mk(() => now);
    const c = await challenge(d);
    const answer = await solvePow(c.challenge!, c.bits);
    now = new Date(now.getTime() + POW_TTL_MS + 1000);
    expect((await send(d, { ...GOOD, pow: answer })).status).toBe(403);
    const key = await powKey("relay-token-for-tests");
    expect(await checkPow(key, await solvePow((await makeChallenge(key, Date.parse("2026-12-15T11:00:00Z"), 12)).challenge, 12), Date.parse("2026-12-15T10:00:00Z"))).toEqual({ ok: false, why: "expired" });
  });

  it("gets harder as requests come in faster, within its bounds; hands out challenges within an address's limit", async () => {
    expect([powBits(0), powBits(1), powBits(3), powBits(7), powBits(1e9)]).toEqual([12, 13, 14, 15, POW_MAX_BITS]);
    const d = mk(() => new Date("2026-12-15T10:00:00Z"));
    for (let i = 0; i < CHALLENGE_MAX; i++) expect((await challenge(d, "198.51.100.99")).challenge).toMatch(/^pp1\.\d{13}\.12\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}$/);
    const over = await d.fetch(new Request(`${BASE}${PILOT_CHALLENGE_PATH}`, { headers: { "cf-connecting-ip": "198.51.100.99" } }));
    expect(over.status).toBe(429);
  });

  it("is off unless the Worker turns it on: no challenge, and requests are stored as before", async () => {
    const d = mk(() => new Date("2026-12-15T10:00:00Z"), false);
    expect(await challenge(d)).toEqual({ challenge: null });
    expect((await send(d, GOOD)).status).toBe(201);
  });

  it("derives its own key from the relay's secret: the secret itself never signs a challenge", async () => {
    const key = await powKey("relay-token-for-tests");
    const raw = await crypto.subtle.importKey("raw", new TextEncoder().encode("relay-token-for-tests"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const c = await makeChallenge(key, Date.parse("2026-12-15T10:00:00Z"), 12, "AAAAAAAAAAAAAAAAAAAAAA");
    const body = c.challenge.slice(0, c.challenge.lastIndexOf("."));
    const direct = Buffer.from(await crypto.subtle.sign("HMAC", raw, new TextEncoder().encode(body))).toString("base64url");
    expect(c.challenge.endsWith(direct)).toBe(false);
  });
});
