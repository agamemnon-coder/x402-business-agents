// What a visitor who leaves may not take down (21 December 2026, production; the rule and the source test:
// test/cloud-once-per-isolate.test.ts). A Worker's promise belongs to the request that made it: when that request ends
// first, the promise never settles, and whoever shares it waits for nothing. Each test starts a request that never
// finishes, then a second one, which must get its answer.
import { deflateSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PDF_MAX_DECODED_BYTES, PDF_MAX_MS, PDF_READS_AT_ONCE, pdfText, setPurserOsCheck, usePdfReader } from "../src/ap/pdfText.js";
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
  /** A PDF whose one stream decodes to this many bytes. */
  const decodesTo = (n: number) => Buffer.concat([Buffer.from("%PDF-1.4\n1 0 obj << /Filter /FlateDecode >>\nstream\n"), deflateSync(Buffer.alloc(n)), Buffer.from("\nendstream endobj\n")]);

  it("several companies at once: at most PDF_READS_AT_ONCE, and together never more decoded bytes than one PDF may have", async () => {
    let now = 0, most = 0, bytes = 0, mostBytes = 0;
    const size = new Map<Uint8Array, number>();
    usePdfReader(async (b) => {
      most = Math.max(most, ++now); mostBytes = Math.max(mostBytes, bytes += size.get(b)!);
      await new Promise((r) => setTimeout(r, 30));
      now--; bytes -= size.get(b)!;
      return { text: "read", pages: 1 };
    });
    const read = (n: number) => { const pdf = decodesTo(n); size.set(pdf, n); return pdfText(pdf, { ledger: {} }); };
    await Promise.all(Array.from({ length: 10 }, () => read(1000)));
    expect(most).toBe(PDF_READS_AT_ONCE);
    most = mostBytes = 0;
    await Promise.all(Array.from({ length: 3 }, () => read(PDF_MAX_DECODED_BYTES - 1000)));
    expect(most).toBe(1);
    expect(mostBytes).toBeLessThanOrEqual(PDF_MAX_DECODED_BYTES);
  }, 30_000);

  it("stuck PDFs in every place stop another company for at most PDF_MAX_MS, and their own readers are told", async () => {
    const pdf = await pdfOf(EN);
    vi.useFakeTimers();
    let n = 0;
    usePdfReader(() => (n++ < PDF_READS_AT_ONCE ? never() : Promise.resolve({ text: "read", pages: 1 })));
    const stuck = Promise.allSettled(Array.from({ length: PDF_READS_AT_ONCE }, () => pdfText(pdf, { ledger: {} })));
    let got: unknown = null;
    void pdfText(pdf, { ledger: {} }).then((r) => { got = r; });
    await vi.advanceTimersByTimeAsync(PDF_MAX_MS - 500);
    expect(got, "it waits for a place").toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(got).toEqual({ text: "read", pages: 1 });
    for (const r of await stuck) expect(String((r as PromiseRejectedResult).reason)).toMatch(/took longer than 10 s/);
  });

  it("two companies that send slow PDFs without end keep no honest one out: the places go round by who used them least, and then by who came first", async () => {
    vi.useFakeTimers();
    const pdf = await pdfOf(EN), slow = [{}, {}], started: string[] = [], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
    const names = new Map<number, string>();
    // What is read says whose it is by its length: one byte more behind the file for each.
    const mark = (n: number, name: string) => { names.set(pdf.length + n, name); return Buffer.concat([pdf, Buffer.alloc(n, 10)]); };
    usePdfReader(async (b) => { const who = names.get(b.length)!; started.push(who); await sleep(who.startsWith("slow") ? PDF_MAX_MS - 100 : 200); return { text: who, pages: 1 }; }, PDF_MAX_MS, { atOnce: 2 });
    for (let i = 0; i < 20; i++) for (const k of [0, 1]) void pdfText(mark(k + 1, `slow ${k}`), { ledger: slow[k]! }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(50);
    const honest = Array.from({ length: 12 }, (_, i) => pdfText(mark(10 + i, `honest ${i}`), { ledger: {} }).then((r) => r.text, (e: Error) => e.message));
    await vi.advanceTimersByTimeAsync(3 * PDF_MAX_MS + 1_000);
    expect(await Promise.all(honest)).toEqual(Array.from({ length: 12 }, (_, i) => `honest ${i}`));
    expect(started.filter((x) => x.startsWith("honest"))).toEqual(Array.from({ length: 12 }, (_, i) => `honest ${i}`));
    // And the slow ones are still read, each in its turn.
    expect(started.filter((x) => x.startsWith("slow")).length).toBeGreaterThan(3);
  });

  it("one that stood in front and whose request ended holds nobody up", async () => {
    vi.useFakeTimers();
    const pdf = await pdfOf(EN);
    let n = 0;
    usePdfReader(() => (n++ ? Promise.resolve({ text: "read", pages: 1 }) : never()), PDF_MAX_MS, { atOnce: 1 });
    void pdfText(pdf, { ledger: {} }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(10);
    void pdfText(pdf, { ledger: {} }).catch(() => undefined); // in front of the line, and then its timers are gone
    await vi.advanceTimersByTimeAsync(10);
    vi.clearAllTimers();
    const next = pdfText(pdf, { ledger: {} }).then((r) => r.text, (e: Error) => e.message);
    await vi.advanceTimersByTimeAsync(PDF_MAX_MS + 3_000);
    expect(await next).toBe("read");
  });

  it("a request that ended takes its timers with it: its place is free again after PDF_MAX_MS all the same", async () => {
    const pdf = await pdfOf(EN);
    vi.useFakeTimers();
    let n = 0;
    usePdfReader(() => (n++ < PDF_READS_AT_ONCE ? never() : Promise.resolve({ text: "read", pages: 1 })));
    for (let i = 0; i < PDF_READS_AT_ONCE; i++) void pdfText(pdf, { ledger: {} }).catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(n).toBe(PDF_READS_AT_ONCE);
    vi.clearAllTimers();
    let got: unknown = null;
    void pdfText(pdf, { ledger: {} }).then((r) => { got = r; });
    await vi.advanceTimersByTimeAsync(PDF_MAX_MS + 1_000);
    expect(got).toEqual({ text: "read", pages: 1 });
  });
});
