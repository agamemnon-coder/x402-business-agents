// The Roughtime client (src/time/roughtime.ts, RFC 10049): the RFC's own Appendix B responses verify with this code
// (signatures, Merkle paths, the chain of nonces), and its quorum outvotes the server whose time disagrees; against
// fake servers (test/fakes/roughtime.ts, no network): a lying server outvoted, a bad signature, another nonce, a forged
// Merkle path, an unpinned key and too few servers or operators refused, no quorum no time, a proof bundle that
// verifies offline and refuses a broken chain, and the stream-socket transport a Worker would use (TCP only).
import { readFileSync } from "node:fs";
import { ed25519 } from "@noble/curves/ed25519.js";
import { describe, expect, it } from "vitest";
import { DELEGATION_CONTEXT, RoughtimeError, buildRequest, decide, decodeMessage, encodeMessage, fromB64, h32, measure, proofBundleOf, tagValue, toB64, unpacket, verifyProofBundle, verifyResponse, type Probe, type RoughtimeServer } from "../src/time/roughtime.js";
import { PINNED_ROUGHTIME_SERVERS } from "../src/time/roughtimeServers.js";
import { socketTransport, type StreamConnect } from "../src/time/roughtimeTransport.js";
import { FakeRoughtimeServer, fakeTransport } from "./fakes/roughtime.js";

const RFC = JSON.parse(readFileSync(new URL("./fixtures/roughtime-rfc10049-appendix-b.json", import.meta.url), "utf8")) as { responses: { publicKey: string; rand?: string; request: string; response: string }[] };
const T0 = Date.parse("2026-12-04T09:00:00Z");
let mono = 0;
const monotonic = () => (mono += 5);
const seq = (start: number) => { let n = start; return (k: number) => new Uint8Array(k).fill(n++ & 0xff); };

function three(o: { liar?: boolean; extra?: boolean } = {}) {
  const clock = () => T0;
  const s = [
    new FakeRoughtimeServer("a", "A", clock, { batch: 3 }),
    new FakeRoughtimeServer("b", "B", clock),
    new FakeRoughtimeServer("c", "C", clock, o.liar ? { offsetSeconds: -3600 } : { batch: 1 }),
  ];
  if (o.extra) s.push(new FakeRoughtimeServer("d", "D", clock));
  return s;
}

describe("RFC 10049 Appendix B, verified with this client", () => {
  it("every response verifies against its key: delegation, signed response, Merkle path to our request", () => {
    for (const r of RFC.responses) {
      const v = verifyResponse(fromB64(r.request), fromB64(r.response), fromB64(r.publicKey));
      expect(v.radi).toBe(3);
      expect(v.midp).toBeGreaterThanOrEqual(v.mint);
    }
  });

  it("the requests are chained: each nonce is H(previous response || rand) (8.2)", () => {
    for (let i = 1; i < RFC.responses.length; i++) {
      const nonce = decodeMessage(unpacket(fromB64(RFC.responses[i]!.request))).get("NONC")!;
      expect(toB64(nonce)).toBe(toB64(h32(fromB64(RFC.responses[i - 1]!.response), fromB64(RFC.responses[i]!.rand!))));
    }
  });

  it("the report's first server is a day ahead of the other two: causal order breaks and the quorum outvotes it", () => {
    // The decoded MIDPs: the first response says 2026-03-16T18:26:11Z, the other two 2026-03-15T18:26:11Z.
    const probes: Probe[] = RFC.responses.map((r, i) => {
      const v = verifyResponse(fromB64(r.request), fromB64(r.response), fromB64(r.publicKey));
      return { server: `s${i}`, operator: `op${i}`, publicKey: r.publicKey, rand: r.rand ?? "", request: r.request, response: r.response, midp: v.midp, radi: v.radi, sentMono: 0, recvMono: null, error: null };
    });
    const v = decide(probes);
    expect(v.ok).toBe(true);
    expect(v.agree).toEqual(["op1", "op2"]);
    expect(v.outvoted).toEqual(["op0"]);
    expect(new Date(v.lo!).toISOString()).toBe("2026-03-15T18:26:08.000Z");
    expect(v.malfeasance?.responses).toHaveLength(3);
  });

  it("the prose's context string (\"Roughtime v1\") does not verify these responses; the wire's (\"RoughTime v1\") does", () => {
    expect(new TextDecoder().decode(DELEGATION_CONTEXT)).toBe("RoughTime v1 delegation signature\0");
    const r = RFC.responses[0]!;
    const cert = decodeMessage(decodeMessage(unpacket(fromB64(r.response))).get("CERT")!);
    const signed = (ctx: string) => ed25519.verify(cert.get("SIG")!, new Uint8Array([...new TextEncoder().encode(ctx), ...cert.get("DELE")!]), fromB64(r.publicKey));
    expect(signed("RoughTime v1 delegation signature\0")).toBe(true);
    expect(signed("Roughtime v1 delegation signature\0")).toBe(false);
  });

  it("one changed byte anywhere in a response is refused", () => {
    const r = RFC.responses[1]!;
    const res = fromB64(r.response);
    for (const at of [40, 120, 200, 300, res.length - 20]) {
      const bad = res.slice();
      bad[at]! ^= 1;
      expect(() => verifyResponse(fromB64(r.request), bad, fromB64(r.publicKey))).toThrow(RoughtimeError);
    }
    // Another server's key, or another request (another leaf), is refused too.
    expect(() => verifyResponse(fromB64(r.request), res, fromB64(RFC.responses[0]!.publicKey))).toThrow("the delegation is not signed by the pinned key");
    expect(() => verifyResponse(fromB64(RFC.responses[2]!.request), res, fromB64(r.publicKey))).toThrow("the response answers another nonce");
  });
});

describe("messages (section 4)", () => {
  it("tags sort by their little-endian value and round-trip; a request is padded to 1024 bytes and names the server's key", () => {
    expect(tagValue("NONC")).toBe(0x434e4f4e);
    expect(tagValue("VER")).toBe(0x00524556);
    const m = decodeMessage(encodeMessage(new Map([["TYPE", new Uint8Array(4)], ["NONC", new Uint8Array(32)], ["VER", new Uint8Array(4)]])));
    expect([...m.keys()]).toEqual(["VER", "NONC", "TYPE"]);
    const req = buildRequest(new Uint8Array(32).fill(1), fromB64(PINNED_ROUGHTIME_SERVERS[0]!.publicKey));
    expect(req.length).toBe(12 + 1024);
    expect([...decodeMessage(unpacket(req)).keys()]).toEqual(["VER", "SRV", "NONC", "TYPE", "ZZZZ"]);
  });

  it("malformed messages are refused: out-of-order tags, bad offsets, a wrong length field", () => {
    const good = encodeMessage(new Map([["VER", new Uint8Array(4)], ["NONC", new Uint8Array(32)]]));
    const swapped = good.slice();
    swapped.set(good.subarray(12, 16), 16);
    swapped.set(good.subarray(16, 20), 12);
    expect(() => decodeMessage(swapped)).toThrow("tags are not in ascending order");
    const offset = good.slice();
    offset[4] = 3;
    expect(() => decodeMessage(offset)).toThrow("offset");
    const p = buildRequest(new Uint8Array(32), null);
    p[8]! ^= 1;
    expect(() => unpacket(p)).toThrow("length field");
  });
});

describe("a measurement against fake servers", () => {
  it("three operators agree: a quorum, a time with its uncertainty, and a bundle that verifies offline", async () => {
    const s = three();
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic, random: seq(1) });
    expect(m.verdict).toMatchObject({ ok: true, agree: ["A", "B", "C"], outvoted: [] });
    expect(m.verdict.lo!).toBeLessThanOrEqual(T0);
    expect(m.verdict.hi!).toBeGreaterThanOrEqual(T0);
    expect(m.probes).toHaveLength(6);
    expect(s.every((x) => x.requests === 2)).toBe(true);
    const bundle = proofBundleOf(m);
    // Offline, the floor is the one at the last answer, not carried forward: never later than the live one.
    const offline = verifyProofBundle(bundle, s.map((x) => x.server)).lo;
    expect(offline).toBeLessThanOrEqual(m.verdict.lo!);
    expect(m.verdict.lo! - offline).toBeLessThan(1000);
  });

  it("a lying server is outvoted by the other three", async () => {
    const s = three({ liar: true, extra: true });
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic, random: seq(2) });
    expect(m.verdict.ok).toBe(true);
    expect(m.verdict.agree).toEqual(["A", "B", "D"]);
    expect(m.verdict.outvoted).toEqual(["C"]);
    expect(m.verdict.malfeasance).not.toBeNull();
    expect(Math.abs(m.verdict.lo! - T0)).toBeLessThan(10_000);
  });

  it("a bad signature, another nonce and silence count as no answer: with two of three gone there is no quorum", async () => {
    const clock = () => T0;
    const s = [new FakeRoughtimeServer("a", "A", clock), new FakeRoughtimeServer("b", "B", clock, { badSignature: true }), new FakeRoughtimeServer("c", "C", clock, { wrongNonce: true })];
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic, random: seq(3) });
    expect(m.probes.filter((p) => p.server === "b").map((p) => p.error)).toEqual(["the signed response does not verify with the delegated key", "the signed response does not verify with the delegated key"]);
    expect(m.probes.filter((p) => p.server === "c").map((p) => p.error)).toEqual(["the response answers another nonce", "the response answers another nonce"]);
    expect(m.verdict).toMatchObject({ ok: false, agree: ["A"] });
    expect(m.verdict.reason).toContain("only 1 of 3 operators agree");
    expect(() => proofBundleOf(m)).toThrow("no quorum");
  });

  it("two servers that disagree by more than the tolerance, with nobody to break the tie, give no time", async () => {
    const clock = () => T0;
    const s = [new FakeRoughtimeServer("a", "A", clock), new FakeRoughtimeServer("b", "B", clock, { offsetSeconds: 600 }), new FakeRoughtimeServer("c", "C", clock, { silent: true })];
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic, random: seq(4) });
    expect(m.verdict.ok).toBe(false);
  });

  it("fewer than three servers, or three of one operator, is refused before anything is sent", async () => {
    const s = three();
    await expect(measure(s.slice(0, 2).map((x) => x.server), fakeTransport(s), { monotonic })).rejects.toThrow("at least three servers run by three different operators");
    const same = s.map((x): RoughtimeServer => ({ ...x.server, operator: "One" }));
    await expect(measure(same, fakeTransport(s), { monotonic })).rejects.toThrow("three different operators");
  });

  it("a bundle is refused offline for an unpinned key, a broken chain, or another seed", async () => {
    const s = three();
    const seed = new Uint8Array(32).fill(9);
    const m = await measure(s.map((x) => x.server), fakeTransport(s), { monotonic, random: seq(5), seed });
    const bundle = proofBundleOf(m);
    expect(verifyProofBundle(bundle, s.map((x) => x.server), { seed }).agree).toEqual(["A", "B", "C"]);
    expect(() => verifyProofBundle(bundle, [...PINNED_ROUGHTIME_SERVERS])).toThrow("not pinned");
    expect(() => verifyProofBundle(bundle, s.map((x) => x.server), { seed: new Uint8Array(32) })).toThrow("not measured from this seed");
    const broken = { ...bundle, probes: bundle.probes.map((p, i) => (i === 3 ? { ...p, rand: toB64(new Uint8Array(32).fill(0xaa)) } : p)) };
    expect(() => verifyProofBundle(broken, s.map((x) => x.server))).toThrow("not chained");
  });

  it("over a stream socket (Workers' connect(), TCP only): one packet read back across chunks; silence is no answer", async () => {
    const s = three();
    const tcp = s.map((x): RoughtimeServer => ({ ...x.server, addresses: [{ protocol: "tcp", address: `${x.server.name}.test:2002` }] }));
    const asked: string[] = [];
    const open = (answers: boolean): StreamConnect => ({ hostname, port }) => {
      asked.push(`${hostname}:${port}`);
      let answer!: (b: Uint8Array) => void;
      const got = new Promise<Uint8Array>((r) => { answer = r; });
      let sent = false;
      return {
        writable: new WritableStream<Uint8Array>({ write(chunk) { if (answers) answer(s.find((x) => `${x.server.name}.test` === hostname)!.answer(chunk)); } }),
        readable: new ReadableStream<Uint8Array>({ async pull(c) {
          if (sent) return;
          const b = await got;
          sent = true;
          c.enqueue(b.subarray(0, 7));
          c.enqueue(b.subarray(7));
        } }),
        close: async () => {},
      };
    };
    const m = await measure(tcp, socketTransport(open(true)), { monotonic, random: seq(6) });
    expect(m.verdict).toMatchObject({ ok: true, agree: ["A", "B", "C"] });
    expect(asked.slice(0, 3)).toEqual(["a.test:2002", "b.test:2002", "c.test:2002"]);
    const silent = await measure(tcp, socketTransport(open(false), 20), { monotonic, random: seq(7) });
    expect(silent.verdict.ok).toBe(false);
    expect(silent.probes[0]!.error).toBe("a: no TCP answer within 20 ms");
  });

  it("the pinned list: four servers, four operators, 32-byte keys", () => {
    expect(new Set(PINNED_ROUGHTIME_SERVERS.map((s) => s.operator)).size).toBe(4);
    for (const s of PINNED_ROUGHTIME_SERVERS) expect(fromB64(s.publicKey)).toHaveLength(32);
  });
});
