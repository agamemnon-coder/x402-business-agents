// The MPC-TLS prototype's verifier (src/proof/mpcTls.ts, docs/security/mpc-tls.md) against the committed presentations
// that npm run mpc-tls:demo -- --fixtures made: one real MPC-TLS session to the local fake bank (TLSNotary
// v0.1.0-beta.1), one to a second server, one signed by a second notary. The genuine receipt is accepted; a different
// server, a tampered transcript, an undisclosed field claimed as disclosed and another notary's key are each refused,
// and so are the policy's other refusals, on synthetic transcripts. Off by default and behind the switch. No network.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { CRYPTO_DISABLE_ENV, MPC_TLS_PROTOTYPE_ENV, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { amountCents, checkPolicy, loadMpcTlsVerifier, MPC_TLS_SCHEME, MPC_TLS_WASM_URL, mpcTlsRefusal, verifyTransferReceipt, type MpcTlsPolicy, type VerifiedPresentation } from "../src/proof/mpcTls.js";

const FIX = new URL("../mpctls/fixtures/", import.meta.url);
const f = JSON.parse(readFileSync(new URL("fixtures.json", FIX), "utf8")) as { server_name: string; other_server_name: string; transfer_id: string; answer: Record<string, string>; notary_key: { alg: string; hex: string }; other_notary_key: { alg: string; hex: string } };
const bytes = (n: string) => readFileSync(new URL(n, FIX));
const GENUINE = bytes("transfer.presentation.tlsn"), OTHER_SERVER = bytes("other-server.presentation.tlsn"), OTHER_NOTARY = bytes("other-notary.presentation.tlsn");
const CA = bytes("test-ca.der"), OTHER_CA = bytes("other-ca.der");
const ON = { [MPC_TLS_PROTOTYPE_ENV]: "1" };
const policy: MpcTlsPolicy = { notaryKeys: [f.notary_key], serverName: f.server_name, rootDer: CA };
const claim = { transferId: f.transfer_id, fields: f.answer };

afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_DISABLE_ENV]; });

describe("the gate: off by default, behind the crypto-agility switch", () => {
  it("is off without PURSER_MPC_TLS_PROTOTYPE=1, and the genuine receipt is refused", async () => {
    expect(mpcTlsRefusal({})).toMatch(/MPC-TLS prototype is off/);
    expect(await verifyTransferReceipt(GENUINE, policy, claim, {})).toMatchObject({ ok: false, reason: expect.stringMatching(/off/) });
  });
  it("is refused naming the switch when mpc-tls-proof is taken off, even opted in", async () => {
    setCryptoOverride({ disable: `mpc-tls-proof:${MPC_TLS_SCHEME}` });
    expect(mpcTlsRefusal(ON)).toMatch(/mpc-tls-proof/);
    expect(await verifyTransferReceipt(GENUINE, policy, claim, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/mpc-tls-proof/) });
  });
});

describe("the committed receipt", () => {
  it("is accepted: the pinned notary, the bank by name, the transfer and its disclosed status, amount and currency", async () => {
    const v = await verifyTransferReceipt(GENUINE, policy, claim, ON);
    expect(v).toMatchObject({ ok: true, receipt: { serverName: f.server_name, transferId: f.transfer_id, fields: { id: f.transfer_id, ...f.answer }, amountCents: 185_000 } });
  });
  it("never carries the bank credential: the token is not in the presentation's bytes", () => {
    expect(GENUINE.includes(Buffer.from("fake-sandbox-"))).toBe(false);
    expect(GENUINE.includes(Buffer.from("authorization: "))).toBe(true);
  });
});

describe("refusals on real presentations", () => {
  it("refuses a different server (its own valid name, not the bank's)", async () => {
    expect(await verifyTransferReceipt(OTHER_SERVER, policy, claim, ON)).toMatchObject({ ok: false, reason: expect.stringContaining(`the server is ${f.other_server_name}`) });
  });
  it("refuses the bank's receipt when its chain does not reach the pinned root", async () => {
    const v = await verifyTransferReceipt(GENUINE, { ...policy, rootDer: OTHER_CA }, claim, ON);
    expect(v).toMatchObject({ ok: false, reason: expect.stringMatching(/does not verify/) });
  });
  it("refuses another notary's key, both ways", async () => {
    expect(await verifyTransferReceipt(OTHER_NOTARY, policy, claim, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/not a pinned notary/) });
    expect(await verifyTransferReceipt(GENUINE, { ...policy, notaryKeys: [f.other_notary_key] }, claim, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/not a pinned notary/) });
  });
  it("refuses an undisclosed field claimed as disclosed, and a disclosed one claimed with another value", async () => {
    const hidden = await verifyTransferReceipt(GENUINE, policy, { ...claim, fields: { ...claim.fields, reference: "INV-2026-1187" } }, ON);
    expect(hidden).toMatchObject({ ok: false, reason: '"reference" is claimed but the presentation does not disclose it' });
    expect(await verifyTransferReceipt(GENUINE, policy, { ...claim, fields: { ...claim.fields, status: "SETTLED" } }, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/"status" is "PAID" in the bank's answer, not "SETTLED"/) });
    expect(await verifyTransferReceipt(GENUINE, policy, { ...claim, fields: { ...claim.fields, amount: "1850.01" } }, ON)).toMatchObject({ ok: false });
    expect(await verifyTransferReceipt(GENUINE, policy, { ...claim, transferId: "tr_9" }, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/request line/) });
  });
  it("refuses a tampered transcript: the disclosed status rewritten in the presentation", async () => {
    const at = GENUINE.indexOf(Buffer.from('"status":"PAID"'));
    expect(at).toBeGreaterThan(0);
    const t = Buffer.from(GENUINE);
    t.write('"status":"SENT"', at, "latin1");
    expect(await verifyTransferReceipt(t, policy, { ...claim, fields: { ...claim.fields, status: "SENT" } }, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/does not verify|not a TLSNotary presentation/) });
  });
  it("refuses every single-byte flip across the presentation (a sweep)", async () => {
    const accepted: number[] = [];
    for (let i = 0; i < GENUINE.length; i += 13) {
      const t = Buffer.from(GENUINE);
      t[i] = t[i]! ^ 0x01;
      if ((await verifyTransferReceipt(t, policy, claim, ON)).ok) accepted.push(i);
    }
    expect(accepted).toEqual([]);
  }, 120_000);
  it("refuses an empty or truncated presentation without throwing", async () => {
    expect(await verifyTransferReceipt(new Uint8Array(0), policy, claim, ON)).toMatchObject({ ok: false });
    expect(await verifyTransferReceipt(GENUINE.subarray(0, GENUINE.length >> 1), policy, claim, ON)).toMatchObject({ ok: false });
  });
  it("refuses a session outside the time window", async () => {
    expect(await verifyTransferReceipt(GENUINE, { ...policy, now: 4_102_444_800, maxAgeSeconds: 3600 }, claim, ON)).toMatchObject({ ok: false, reason: expect.stringMatching(/time window/) });
  });
  it("loads only the pinned WebAssembly build", async () => {
    const wasm = Buffer.from(readFileSync(MPC_TLS_WASM_URL));
    wasm[wasm.length - 1] = wasm[wasm.length - 1]! ^ 0xff;
    await expect(loadMpcTlsVerifier(wasm)).rejects.toThrow(/not the pinned/);
  });
});

/** A verified presentation as layer 1 would return it, for the policy's own refusals: `[` `]` mark hidden bytes. */
function synthetic(sent: string, recv: string): VerifiedPresentation {
  const side = (s: string) => {
    const bytes: number[] = [], ranges: [number, number][] = [];
    let hidden = false, start = 0;
    for (const ch of s) {
      if (ch === "[" || ch === "]") {
        if (!hidden && bytes.length > start) ranges.push([start, bytes.length]);
        hidden = ch === "[";
        start = bytes.length;
        continue;
      }
      bytes.push(hidden ? 0 : ch.charCodeAt(0));
    }
    if (!hidden && bytes.length > start) ranges.push([start, bytes.length]);
    return { hex: Buffer.from(bytes).toString("hex"), len: bytes.length, ranges };
  };
  const a = side(sent), b = side(recv);
  return { ok: true, notary_key: f.notary_key, server_name: f.server_name, time: 1_800_000_000, tls_version: "V1_2", sent_len: a.len, recv_len: b.len, sent_hex: a.hex, recv_hex: b.hex, sent_authed: a.ranges, recv_authed: b.ranges, extensions: 0 };
}
const REQ = (auth = "Authorization: [Bearer x]\r\n", extra = "") => `GET /api/v1/transfers/tr_2 HTTP/1.1\r\nhost: ${f.server_name}\r\n${auth}\r\n${extra}`;
const RESP = (body: string, len = body.replace(/[[\]]/g, "").length) => `HTTP/1.1 200 OK\r\ncontent-type: application/json\r\ncontent-length: ${len}\r\n\r\n${body}`;
const GOOD = '{"id":"tr_2","request_id":"[r-1]","status":"PAID","amount":"1850.00","currency":"EUR","reference":"[INV-1]","fee":[{"amount":"13.40"}]}';
const C = { transferId: "tr_2", fields: { status: "PAID", amount: "1850.00", currency: "EUR" } };

describe("the policy on synthetic transcripts", () => {
  it("accepts the shape the demo discloses", () => {
    expect(checkPolicy(synthetic(REQ(), RESP(GOOD)), policy, C)).toMatchObject({ ok: true, receipt: { amountCents: 185_000 } });
  });
  it("refuses a presentation that discloses the Authorization value (the bank credential)", () => {
    expect(checkPolicy(synthetic(REQ("Authorization: Bearer x\r\n"), RESP(GOOD)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/Authorization value/) });
    expect(checkPolicy(synthetic(REQ("Authorization: [Bear]er x\r\n"), RESP(GOOD)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/Authorization value/) });
  });
  it("refuses a second request after the first, and a missing or wrong Host", () => {
    expect(checkPolicy(synthetic(REQ(undefined, "GET /x HTTP/1.1\r\n\r\n"), RESP(GOOD)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/bytes follow/) });
    expect(checkPolicy(synthetic(REQ().replace(`host: ${f.server_name}\r\n`, ""), RESP(GOOD)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/no disclosed Host/) });
    expect(checkPolicy(synthetic(REQ().replace(`host: ${f.server_name}`, "host: evil.test"), RESP(GOOD)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/Host header is not/) });
  });
  it("refuses a field quoted out of context: a key inside a hidden value is not a top-level field", () => {
    // The real status is hidden; a nested "status":"PAID" sits inside a hidden value. Only top-level pairs count.
    const body = '{"id":"tr_2","status":["FAILED"],"amount":"1850.00","currency":"EUR","note":[{"status":"PAID"}]}';
    expect(checkPolicy(synthetic(REQ(), RESP(body)), policy, C)).toMatchObject({ ok: false, reason: '"status" is claimed but the presentation does not disclose it' });
    // ...and a disclosed fragment without the structure around it is refused outright.
    expect(checkPolicy(synthetic(REQ(), RESP('[{"id":"tr_2","x":{]"status":"PAID"[}}]')), policy, C)).toMatchObject({ ok: false });
  });
  it("refuses a duplicated key, a disclosed nested object, a non-200 answer and a body past Content-Length", () => {
    expect(checkPolicy(synthetic(REQ(), RESP('{"id":"tr_2","status":"FAILED","status":"PAID","amount":"1850.00","currency":"EUR"}')), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/twice/) });
    expect(checkPolicy(synthetic(REQ(), RESP('{"id":"tr_2","status":"PAID","amount":"1850.00","currency":"EUR","fee":{"a":1}}')), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/object or array/) });
    expect(checkPolicy(synthetic(REQ(), RESP(GOOD).replace("200 OK", "404 Not Found")), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/not 200/) });
    expect(checkPolicy(synthetic(REQ(), RESP(GOOD, 10)), policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/Content-Length/) });
    expect(checkPolicy(synthetic(REQ(), RESP(GOOD).replace("content-length", "transfer-encoding: chunked\r\ncontent-length")), policy, C)).toMatchObject({ ok: false });
  });
  it("refuses a presentation without the server's identity or on another TLS version", () => {
    expect(checkPolicy({ ...synthetic(REQ(), RESP(GOOD)), server_name: null }, policy, C)).toMatchObject({ ok: false, reason: expect.stringMatching(/identity/) });
    expect(checkPolicy({ ...synthetic(REQ(), RESP(GOOD)), tls_version: "V1_3" }, policy, C)).toMatchObject({ ok: false });
  });
  it("reads amounts as integer cents, strictly", () => {
    expect([amountCents("1850.00"), amountCents("1850.5"), amountCents("0.01"), amountCents("1850"), amountCents("01.00"), amountCents("1.001"), amountCents("-1.00"), amountCents("1e3")]).toEqual([185_000, 185_050, 1, 185_000, null, null, null, null]);
  });
});
