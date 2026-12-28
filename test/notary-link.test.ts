// The post-quantum link between Purser and the approval notaries (src/notary/link.ts, notary/src/link.ts). Breaks if a
// recorded request or answer shows the terms; if a changed byte, a replayed request or answer, a message sealed to
// another notary, one signed by an unpinned key or one far from the clock is taken; if the kill switch is off and
// anything still goes to a linked notary (in plaintext or otherwise); if a notary that requires the link answers in
// plaintext; if Purser's side and the notary's side stop agreeing on the bytes. The notaries run in-process; no network.
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { setCryptoOverride } from "../src/config/cryptoAgility.js";
import { execute } from "../src/executors/index.js";
import { askNotaries, useNotaryTransport, type NotaryTransport } from "../src/notary/client.js";
import { LINK_PATH, LINK_SCHEME, LinkError, linkIdentityFromSeed, linkTransport, openResponse, pinOf as linkPin, sealRequest, type LinkIdentity, type LinkPin } from "../src/notary/link.js";
import { handler, type Answer } from "../notary/src/http.js";
import { linkKemFromSeed, openLinkRequest, parsePurserPin, sealLinkResponse, type LinkKem } from "../notary/src/link.js";
import { notaryWorld, pinOf, URLS, type InProcessNotary, type NotaryName } from "./support/notaryWorld.js";

afterEach(() => setCryptoOverride(null));

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const purserIdentity = () => linkIdentityFromSeed(new Uint8Array(randomBytes(32)));
const purserPinForNotary = (p: LinkIdentity) => ({ ed25519: linkPin(p).ed25519, ml_dsa_65: linkPin(p).ml_dsa_65, key_id: p.keyId });

/** A notary of the world, with a link key and Purser's link keys pinned; `required`: it answers over the link only. */
function linked(n: InProcessNotary, purser: LinkIdentity, required = true) {
  const kem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
  const logs: Record<string, unknown>[] = [];
  const handle = handler(n.deps, { log: (l) => logs.push(l), link: { kem, purser: purserPinForNotary(purser), required } });
  const pin: LinkPin = { ...pinOf(n.keys), kem_public_key: b64u(kem.publicKey) };
  const wires: string[] = [];
  const transport: NotaryTransport = async (url, body) => {
    wires.push(body);
    const a: Answer = handle("POST", new URL(url).pathname, body, "purser-test");
    const text = JSON.stringify(a.body);
    wires.push(text);
    return { status: a.status, text };
  };
  return { kem, handle, pin, transport, wires, logs };
}

async function linkedWorld(o: { required?: boolean } = {}) {
  const w = await notaryWorld();
  const purser = purserIdentity();
  const ln = { N1: linked(w.notaries.N1, purser, o.required ?? true), N2: linked(w.notaries.N2, purser, o.required ?? true), N3: linked(w.notaries.N3, purser, o.required ?? true) };
  const name = (url: string) => (Object.keys(URLS) as NotaryName[]).find((n) => url.startsWith(URLS[n]))!;
  const routedLink: NotaryTransport = async (url, body) => ln[name(url)].transport(url, body);
  const pins = (base: string): LinkPin | null => { const n = (Object.keys(URLS) as NotaryName[]).find((k) => URLS[k] === base); return n ? ln[n].pin : null; };
  return { w, purser, ln, routedLink, pins };
}

const hub = { fetch: () => { throw new Error("no network in tests"); }, log: () => {}, env: {} } as unknown as Parameters<typeof execute>[3];
const status = (w: Awaited<ReturnType<typeof notaryWorld>>) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(w.proposalId) as { status: string }).status;

describe("a payment's co-signature over the link, end to end", () => {
  it("pays: the request and the answer travel sealed and signed, and a recording of them shows none of the terms", async () => {
    const L = await linkedWorld();
    useNotaryTransport(L.w.db, linkTransport(L.routedLink, L.purser, L.pins));
    expect(await askNotaries(L.w.db, L.w.proposalId)).toMatchObject({ outcome: "cosigned" });
    await execute(L.w.db, L.w.proposalId, undefined, hub, { rail: L.w.rail, sim: L.w.rail });
    expect(status(L.w)).toBe("EXECUTED");
    const recorded = L.ln.N1.wires.join("\n");
    expect(L.ln.N1.wires.length).toBeGreaterThanOrEqual(2);
    for (const secret of [L.w.terms.transfer_request_id, L.w.terms.beneficiary_id, L.w.terms.amount, "ml_dsa_65", "cosignature"]) expect(recorded).not.toContain(secret);
    expect(JSON.parse(L.ln.N1.wires[0]!)).toMatchObject({ v: "purser.notary-link/v1", kind: "request", to: L.ln.N1.kem.kid });
    expect(L.ln.N1.logs.some((l) => l.route === LINK_PATH && l.outcome === "link" && l.inner_status === 200)).toBe(true);
  });

  it("a notary that requires the link refuses plaintext; with the link switched off nothing is sent at all, and the payment does not run", async () => {
    const L = await linkedWorld();
    const plain = L.ln.N1.handle("POST", "/v1/notarize", "{}", "x");
    expect(plain).toMatchObject({ status: 403, body: { code: "link_required" } });
    setCryptoOverride({ disable: `notary-link:${LINK_SCHEME}` });
    useNotaryTransport(L.w.db, linkTransport(L.routedLink, L.purser, L.pins));
    const r = await askNotaries(L.w.db, L.w.proposalId);
    expect(r.outcome).toBe("short");
    expect(r.detail).toMatch(/notary-link:purser\.notary-link\/x-wing\+ed25519\+ml-dsa-65\/v1 is disabled by the crypto-agility switch/);
    expect(L.ln.N1.wires).toEqual([]);
    expect(L.ln.N2.wires).toEqual([]);
    await expect(execute(L.w.db, L.w.proposalId, undefined, hub, { rail: L.w.rail, sim: L.w.rail })).rejects.toThrow(/must co-sign these exact terms .* and none did/);
    expect(status(L.w)).not.toBe("EXECUTED");
  });

  it("X-Wing taken off the switch stops the link too (it rests on it)", async () => {
    const L = await linkedWorld();
    setCryptoOverride({ disable: "pq-encryption-suite:purser.pqenc/x-wing-aes256gcm/v1" });
    expect(() => sealRequest(L.purser, L.ln.N1.pin, "/v1/notarize", "{}")).toThrow(/disabled/);
  });

  it("a notary URL with no link key pinned gets nothing, never plaintext", async () => {
    const L = await linkedWorld({ required: false });
    const t = linkTransport(L.routedLink, L.purser, () => null);
    await expect(t(`${URLS.N1}/v1/notarize`, "{}")).rejects.toThrow(/nothing is sent to it in plaintext/);
    expect(L.ln.N1.wires).toEqual([]);
  });
});

describe("what the link refuses", () => {
  async function one() {
    const L = await linkedWorld();
    const sealed = sealRequest(L.purser, L.ln.N1.pin, "/v1/notarize", JSON.stringify({ company: "northwind-outdoor" }));
    return { L, ...sealed };
  }
  const flipIn = (wire: string, field: "ct" | "enc") => { const o = JSON.parse(wire) as Record<string, string>; const b = Buffer.from(o[field]!, "base64url"); b[20] = b[20]! ^ 0x01; o[field] = b.toString("base64url"); return JSON.stringify(o); };

  it("a request changed on the way (its ciphertext or its encapsulation) does not open", async () => {
    const { L, wire } = await one();
    expect(L.ln.N1.handle("POST", LINK_PATH, flipIn(wire, "ct"), "x")).toMatchObject({ status: 400, body: { code: "link_does_not_open" } });
    expect(L.ln.N1.handle("POST", LINK_PATH, flipIn(wire, "enc"), "x")).toMatchObject({ status: 400, body: { code: "link_does_not_open" } });
  });

  it("an answer changed on the way does not open at Purser", async () => {
    const { L, wire, pending } = await one();
    const a = L.ln.N1.handle("POST", LINK_PATH, wire, "x");
    expect(a.status).toBe(200);
    expect(() => openResponse(L.purser, L.ln.N1.pin, flipIn(JSON.stringify(a.body), "ct"), pending, new Map())).toThrow(/does_not_open/);
    expect(openResponse(L.purser, L.ln.N1.pin, JSON.stringify(a.body), pending, new Map())).toMatchObject({ status: expect.any(Number) });
  });

  it("a replayed request is refused; a replayed answer (to another request) is refused", async () => {
    const { L, wire, pending } = await one();
    const first = L.ln.N1.handle("POST", LINK_PATH, wire, "x");
    expect(first.status).toBe(200);
    expect(L.ln.N1.handle("POST", LINK_PATH, wire, "x")).toMatchObject({ status: 409, body: { code: "link_replay" } });
    const seen = new Map<string, number>();
    openResponse(L.purser, L.ln.N1.pin, JSON.stringify(first.body), pending, seen);
    expect(() => openResponse(L.purser, L.ln.N1.pin, JSON.stringify(first.body), pending, seen)).toThrow(/replay/);
    const next = sealRequest(L.purser, L.ln.N1.pin, "/v1/notarize", "{}");
    expect(() => openResponse(L.purser, L.ln.N1.pin, JSON.stringify(first.body), next.pending, new Map())).toThrow(/not_the_answer/);
  });

  it("a request sealed to N2's key and sent to N1 is refused (wrong recipient); an answer signed by N2 is not N1's", async () => {
    const { L } = await one();
    const toN2 = sealRequest(L.purser, L.ln.N2.pin, "/v1/notarize", "{}");
    expect(L.ln.N1.handle("POST", LINK_PATH, toN2.wire, "x")).toMatchObject({ status: 400, body: { code: "link_wrong_recipient" } });
    const a = L.ln.N2.handle("POST", LINK_PATH, toN2.wire, "x");
    expect(() => openResponse(L.purser, L.ln.N1.pin, JSON.stringify(a.body), toN2.pending, new Map())).toThrow(/unknown_sender/);
  });

  it("a request signed by a key the notary did not pin is refused, and so is one far from its clock", async () => {
    const { L } = await one();
    const stranger = purserIdentity();
    const forged = sealRequest(stranger, L.ln.N1.pin, "/v1/notarize", "{}");
    expect(L.ln.N1.handle("POST", LINK_PATH, forged.wire, "x")).toMatchObject({ status: 400, body: { code: "link_unknown_sender" } });
    const old = sealRequest(L.purser, L.ln.N1.pin, "/v1/notarize", "{}", new Date(Date.now() - 10 * 60_000));
    expect(L.ln.N1.handle("POST", LINK_PATH, old.wire, "x")).toMatchObject({ status: 409, body: { code: "link_stale" } });
  });

  it("Purser's link seed changes with an overlap: a notary that pins both answers either, one that pins one refuses the other", async () => {
    const L = await linkedWorld(), next = purserIdentity(), n = L.w.notaries.N1;
    const [a, b] = [purserPinForNotary(L.purser), purserPinForNotary(next)];
    const ask = (pin: string, me: LinkIdentity) => handler(n.deps, { log: () => undefined, link: { kem: L.ln.N1.kem, purser: parsePurserPin(pin), required: true } })("POST", LINK_PATH, sealRequest(me, L.ln.N1.pin, "/v1/notarize", "{}").wire, "x");
    for (const me of [L.purser, next]) expect(ask(JSON.stringify([a, b]), me).status).toBe(200);
    expect(ask(JSON.stringify([a, b]), purserIdentity())).toMatchObject({ status: 400, body: { code: "link_unknown_sender" } });
    expect(ask(JSON.stringify(b), L.purser)).toMatchObject({ status: 400, body: { code: "link_unknown_sender" } });
    for (const bad of [[a], [a, a], [a, { ...b, key_id: a.key_id }], [a, null], null]) expect(() => parsePurserPin(JSON.stringify(bad))).toThrow();
  });

  it("a notary's link key changes with an overlap: Purser asks the next pin only when the first is gone, and nothing goes in plaintext", async () => {
    const L = await linkedWorld(), old = L.ln.N1.pin, sent: string[] = [];
    const renewed = linked(L.w.notaries.N1, L.purser);
    const via = (n: ReturnType<typeof linked>, pin: LinkPin) => linkTransport(async (url, body) => { sent.push(url); return n.transport(url, body); }, L.purser, () => pin)(`${URLS.N1}/v1/notarize`, "{}");
    const both: LinkPin = { ...old, next: renewed.pin };
    expect((await via(L.ln.N1, both)).status).toBeGreaterThanOrEqual(400); // the notary's own answer to an empty ask, sealed
    expect(sent).toHaveLength(1);
    expect((await via(renewed, both)).status).toBeGreaterThanOrEqual(400);
    expect(sent).toHaveLength(3);
    expect(sent.every((u) => u.endsWith(LINK_PATH))).toBe(true);
    await expect(via(renewed, old)).rejects.toThrow(/HTTP 400/);
    await expect(via(linked(L.w.notaries.N1, L.purser), both)).rejects.toThrow(/HTTP 400/);
  });

  it("the link carries the notary's three routes only (notarize, enrol, the bank-key release), and a required link refuses each in plaintext", async () => {
    const { L } = await one();
    const other = sealRequest(L.purser, L.ln.N1.pin, "/v1/keys", "");
    expect(L.ln.N1.handle("POST", LINK_PATH, other.wire, "x")).toMatchObject({ status: 400, body: { code: "link_route" } });
    const nested = sealRequest(L.purser, L.ln.N1.pin, "/v1/bank-key/key", "");
    expect(L.ln.N1.handle("POST", LINK_PATH, nested.wire, "x")).toMatchObject({ status: 400, body: { code: "link_route" } });
    // The bank-key release is carried (this notary holds no share, so its own answer, sealed, is no_bank_key).
    const release = sealRequest(L.purser, L.ln.N1.pin, "/v1/bank-key/release", "{}");
    const a = L.ln.N1.handle("POST", LINK_PATH, release.wire, "x");
    expect(a.status).toBe(200);
    expect(openResponse(L.purser, L.ln.N1.pin, JSON.stringify(a.body), release.pending, new Map(), new Date())).toMatchObject({ status: 404, body: expect.stringContaining("no_bank_key") });
    for (const path of ["/v1/notarize", "/v1/enrol", "/v1/bank-key/release"]) expect(L.ln.N1.handle("POST", path, "{}", "x")).toMatchObject({ status: 403, body: { code: "link_required" } });
  });
});

describe("Purser's side and the notary's side agree on the bytes", () => {
  it("src/notary/link.ts seals what notary/src/link.ts opens, and the other way round", () => {
    const purser = purserIdentity();
    const kem: LinkKem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
    const notary = { ed25519: "", ml_dsa_65: "", key_id: "", kem_public_key: b64u(kem.publicKey) };
    const { wire, pending } = sealRequest(purser, notary, "/v1/notarize", "{\"a\":\"é\"}");
    const seen = new Map<string, number>();
    const opened = openLinkRequest(wire, { kem, purser: purserPinForNotary(purser), seen, now: new Date() });
    expect(opened).toMatchObject({ ok: true, req: { path: "/v1/notarize", body: "{\"a\":\"é\"}", id: pending.id, sha256: pending.sha256 } });
  });

  it("an answer the notary's code seals opens with Purser's code", async () => {
    const L = await linkedWorld();
    const { wire, pending } = sealRequest(L.purser, L.ln.N1.pin, "/v1/notarize", "{}");
    const r = openLinkRequest(wire, { kem: L.ln.N1.kem, purser: purserPinForNotary(L.purser), seen: new Map(), now: new Date() });
    if (!r.ok) throw new Error(r.reason);
    const answer = sealLinkResponse(L.w.notaries.N1.keys, r.req, 418, "{\"teapot\":true}", new Date());
    expect(openResponse(L.purser, L.ln.N1.pin, answer, pending, new Map())).toEqual({ status: 418, body: "{\"teapot\":true}" });
    expect(() => openResponse(L.purser, L.ln.N1.pin, answer, pending, new Map(), new Date(Date.now() + 5 * 60_000))).toThrow(LinkError);
  });
});
