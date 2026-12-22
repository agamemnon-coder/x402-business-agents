// What a visitor who leaves may not take down (21 December 2026, production; the rule and the source test:
// test/cloud-once-per-isolate.test.ts). A Worker's promise belongs to the request that made it: when that request ends
// first, the promise never settles, and whoever shares it waits for nothing. Each test starts a request that never
// finishes, then a second one, which must get its answer.
import { afterEach, describe, expect, it, vi } from "vitest";
import { pdfText, setPurserOsCheck, usePdfReader } from "../src/ap/pdfText.js";
import { agentCardsLive, READ_WAIT_MS, resetAgentCardsCache } from "../worker/src/agentCardsLive.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const never = <T>(): Promise<T> => new Promise<T>(() => {});
const soon = <T>(p: Promise<T>) => Promise.race([p, new Promise<"stuck">((r) => setTimeout(() => r("stuck"), 1000))]);
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); resetAgentCardsCache(); usePdfReader(null); setPurserOsCheck(null); });

/** The next call of one of WebCrypto's methods is never answered: its request ended. */
const cryptoHangsOnce = (m: "digest" | "importKey") => vi.spyOn(crypto.subtle as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>, m).mockImplementationOnce(() => never());

describe("the agents' live cards (worker/src/agentCardsLive.ts)", () => {
  const list = { ok: true as const, op: "list" as const, cards: [], cut: false };
  it("answers the next visitor when the one who was reading has left", async () => {
    vi.useFakeTimers();
    const ask = vi.fn().mockImplementationOnce(() => never()).mockResolvedValue(list);
    void agentCardsLive(ask as never);
    let got: unknown = null;
    void agentCardsLive(ask as never).then((a) => { got = a; });
    await vi.advanceTimersByTimeAsync(READ_WAIT_MS + 100);
    expect(got).toMatchObject({ source: "airwallex-sandbox" });
    expect(ask).toHaveBeenCalledTimes(2);
  });
  it("makes one visitor wait at most READ_WAIT_MS in all, however many before it left", async () => {
    vi.useFakeTimers();
    const ask = vi.fn().mockImplementation(() => never());
    for (let i = 0; i < 3; i++) { void agentCardsLive(ask as never); await vi.advanceTimersByTimeAsync(READ_WAIT_MS / 2); }
    ask.mockResolvedValue(list);
    let got: unknown = null;
    void agentCardsLive(ask as never).then((a) => { got = a; });
    await vi.advanceTimersByTimeAsync(READ_WAIT_MS + 100);
    expect(got).toMatchObject({ source: "airwallex-sandbox" });
  });
  it("a read that failed does not replace the answer another visitor read meanwhile", async () => {
    vi.useFakeTimers();
    let fail!: (v: unknown) => void;
    const ask = vi.fn().mockImplementationOnce(() => new Promise((r) => { fail = r; })).mockResolvedValue(list);
    const slow = agentCardsLive(ask as never);
    const second = agentCardsLive(ask as never);
    await vi.advanceTimersByTimeAsync(READ_WAIT_MS + 100);
    expect(await second).toMatchObject({ source: "airwallex-sandbox" });
    fail({ ok: false, code: "no_answer", reason: "too many card reads this minute; try again shortly" });
    expect(await slow).toMatchObject({ source: "airwallex-sandbox" });
    expect(await agentCardsLive(ask as never)).toMatchObject({ source: "airwallex-sandbox" });
  });
});

describe("keys and hashes an isolate keeps", () => {
  it("the error pages' CSP (worker/src/cfErrors.ts)", async () => {
    vi.resetModules();
    const { cfErrorCsp } = await import("../worker/src/cfErrors.js");
    const digest = cryptoHangsOnce("digest");
    void cfErrorCsp();
    const csp = await soon(cfErrorCsp());
    expect(csp).toMatch(/^default-src 'none'; style-src 'sha256-/);
    expect(await cfErrorCsp()).toBe(csp);
    expect(digest).toHaveBeenCalledTimes(2);
  });
  it("the rate limit's day key, on the sign-in's path (worker/src/edgeLimit.ts)", async () => {
    vi.resetModules();
    const { addressKey } = await import("../worker/src/edgeLimit.js");
    const importKey = cryptoHangsOnce("importKey"), at = Date.parse("2026-12-21T10:00:00Z");
    void addressKey("203.0.113.7", "a-made-up-secret", at);
    const key = await soon(addressKey("203.0.113.7", "a-made-up-secret", at));
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    const calls = importKey.mock.calls.length;
    expect(await addressKey("203.0.113.7", "a-made-up-secret", at)).toBe(key);
    expect(importKey.mock.calls.length, "the day key is kept").toBe(calls);
  });
  it("the key that signs the status checks (worker/src/webBotAuth.ts)", async () => {
    const { signedFetch } = await import("../worker/src/webBotAuth.js");
    const jwk = await crypto.subtle.exportKey("jwk", (await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]) as CryptoKeyPair).privateKey);
    const seen: Headers[] = [];
    const f = signedFetch(async (_url, init) => { seen.push(new Headers(init.headers)); return new Response("ok"); }, JSON.stringify({ kty: jwk.kty, crv: jwk.crv, d: jwk.d, x: jwk.x }));
    const importKey = cryptoHangsOnce("importKey");
    void f("https://a.example/", {});
    const res = await soon(f("https://a.example/", {}));
    expect(res).toBeInstanceOf(Response);
    await f("https://a.example/", {});
    expect(seen).toHaveLength(2);
    expect(seen.every((h) => h.has("signature"))).toBe(true);
    expect(importKey, "the key is kept once loaded").toHaveBeenCalledTimes(2);
  });
});

describe("reading PDFs in one isolate (src/ap/pdfText.ts)", () => {
  it("one company's stuck PDF does not stop another company's, or a read that names no company", async () => {
    const pdf = await pdfOf(EN), a = {}, b = {};
    let n = 0;
    usePdfReader(() => (n++ === 0 ? never() : Promise.resolve({ text: "read", pages: 1 })));
    void pdfText(pdf, { ledger: a });
    expect(await soon(pdfText(pdf, { ledger: b }))).toEqual({ text: "read", pages: 1 });
    expect(await soon(pdfText(pdf))).toEqual({ text: "read", pages: 1 });
  });
  it("one company's PDFs are still read one at a time, also after one that failed", async () => {
    const pdf = await pdfOf(EN), a = {};
    let now = 0, most = 0, n = 0;
    usePdfReader(async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 5));
      now--;
      if (n++ === 0) throw new Error("unreadable");
      return { text: "read", pages: 1 };
    });
    const all = await Promise.allSettled([1, 2, 3].map(() => pdfText(pdf, { ledger: a })));
    expect(all.map((x) => x.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
    expect(most).toBe(1);
  });
});
