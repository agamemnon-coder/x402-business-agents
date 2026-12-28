// The post-quantum approval channel to Purser's app (src/approve/pqchannel/; docs/security/app-enclave.md): X-Wing HPKE
// opens it, an X-Wing ratchet renews its keys at every round trip and every few messages. Breaks if a changed, replayed,
// reordered or misdirected message opens; if a refused message changes the state; if keys stolen from the app still
// open messages after one round trip (post-compromise security) or open earlier ones (forward secrecy); if the channel
// keeps working with its suite switched off; if an opening is accepted without the bound leg's signature; or if a
// message arriving through the channel makes an approval valid on its own.
import { afterEach, describe, expect, it } from "vitest";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { CRYPTO_DISABLE_ENV, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { openDb, type DB } from "../src/db/open.js";
import { secureRandomBytes } from "../src/crypto/random.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { PqChannelClient } from "../src/approve/pqchannel/client.js";
import type { ApprovalRequest } from "../src/approve/pqchannel/messages.js";
import { CHANNEL_SUITE, ChannelError, channelServerKey, keyIdOf, open, parseWire, REKEY_EVERY, stateFromJson, stateToJson } from "../src/approve/pqchannel/ratchet.js";
import { acceptChannel, closeChannel, openFromApp, sealToApp } from "../src/approve/pqchannel/server.js";
import { finishAppEnclaveLeg } from "../src/passkey/appEnclave.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { checkPqLeg, pqBindHash, recordPqAssertion, startPqLeg } from "../src/passkey/pqLeg.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ML_DSA } from "../pq-authenticator/src/core/webauthn.js";
import { createHash } from "node:crypto";
import { SoftAppEnclave, TestAppAttestCa } from "./support/appEnclaveRig.js";

const RP = "kit11.example.workers.dev";
const C = { origin: `https://${RP}`, rpId: RP };
const t0 = new Date("2026-12-04T10:00:00Z");
const APP_ID = "ABCDE12345.com.purser.approve";
const ca = new TestAppAttestCa();
const server = channelServerKey(secureRandomBytes(32));
afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_DISABLE_ENV]; });

let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `pqc-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: t0.toISOString() });
const terms = (id: string, total = "0.60"): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-12-04T10:10:00Z", total });
const request = (t: Terms): ApprovalRequest => ({ kind: "approval_request", proposal_id: String(t.proposal_id), terms_sha256: termsHash(t), terms: t, rp_id: RP, expires_at: "2026-12-04T10:10:00.000Z" });
const code = (f: () => unknown): string => { try { f(); } catch (e) { return e instanceof ChannelError ? e.code : `not a ChannelError: ${String(e)}`; } return "opened"; };

/** A company with a hardware passkey and an app-enclave leg bound to it, and the app's channel open. */
async function world() {
  const db = openDb(":memory:");
  const hw = new FakeAuthenticator();
  const { window, code: enrol } = openEnrolment(db, C, t0);
  await processRegistration(db, item("registration", { code: enrol, credential: hw.register({ challenge: window.challenge, ...C }) }), { label: "max" }, t0);
  confirmPasskey(db, fingerprintOf(hw.spkiSha256), t0);
  const app = new SoftAppEnclave(ca, APP_ID);
  const w = startPqLeg(db, { partner: hw.credentialId, ...C }, t0);
  const spki = createHash("sha256").update(Buffer.concat([ML_DSA[-49].spkiHead, app.publicKey])).digest("hex");
  const ch = challengeFor(pqBindHash(hw.credentialId, app.id, spki));
  let hwCounter = 0;
  const bound = await finishAppEnclaveLeg(db, { partner: hw.credentialId, app: app.bindRequest({ challenge: w.challenge, rpId: RP, partner: hw.credentialId }), partner_binding: hw.sign({ challenge: ch, ...C, counter: ++hwCounter }), pq_binding: app.signBinding({ challenge: ch, rpId: RP }) },
    { appIds: [APP_ID], environment: "production", roots: [ca.rootPem] }, t0);
  expect(bound).toMatchObject({ ok: true });
  const { client, wire } = PqChannelClient.open(server.publicKey, app.id, (challenge) => app.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
  const { sid } = acceptChannel(db, server, wire, t0);
  return { db, hw, app, client, sid, hwSign: (challenge: string) => hw.sign({ challenge, ...C, counter: ++hwCounter }) };
}
const stored = (db: DB, sid: string) => (db.prepare("SELECT state_json FROM pq_channels WHERE sid = ?").get(sid) as { state_json: string }).state_json;

describe("opening the channel: X-Wing HPKE to Purser's key, the bound leg's signature over the opening", () => {
  it("opens for an active leg's signature, and carries a request and an approval both ways", async () => {
    const { db, client, sid, app } = await world();
    const t = terms("P-0001");
    const got = client.receive(sealToApp(db, sid, request(t), t0));
    expect(got).toEqual(request(t));
    const back = openFromApp(db, sid, client.approve(got, app.sign({ challenge: challengeFor(got.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>), t0);
    expect(back).toMatchObject({ kind: "approval", proposal_id: "P-0001", terms_sha256: termsHash(t) });
  });

  it("refuses an opening not signed by the leg it names, signed over another opening, or for another of Purser's keys", async () => {
    const { db, app } = await world();
    const stranger = new SoftAppEnclave(ca, APP_ID);
    const forged = PqChannelClient.open(server.publicKey, app.id, (challenge) => stranger.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    expect(code(() => acceptChannel(db, server, forged.wire, t0))).toBe("not_authenticated");
    const otherOpening = PqChannelClient.open(server.publicKey, app.id, () => app.sign({ challenge: challengeFor("ab".repeat(32)), rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    expect(code(() => acceptChannel(db, server, otherOpening.wire, t0))).toBe("not_authenticated");
    const unknownLeg = PqChannelClient.open(server.publicKey, stranger.id, (challenge) => stranger.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    expect(code(() => acceptChannel(db, server, unknownLeg.wire, t0))).toBe("not_authenticated");
    const elsewhere = channelServerKey(secureRandomBytes(32));
    const toOther = PqChannelClient.open(elsewhere.publicKey, app.id, (challenge) => app.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    expect(code(() => acceptChannel(db, server, toOther.wire, t0))).toBe("wrong_recipient");
    const good = PqChannelClient.open(server.publicKey, app.id, (challenge) => app.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    acceptChannel(db, server, good.wire, t0);
    expect(code(() => acceptChannel(db, server, good.wire, t0))).toBe("replay");
  });

  it("closes with its leg: a revoked leg's channel, or a closed one, carries nothing", async () => {
    const { db, sid } = await world();
    db.prepare("UPDATE pq_legs SET status = 'REVOKED'").run();
    expect(code(() => sealToApp(db, sid, request(terms("P-0002")), t0))).toBe("closed");
    db.prepare("UPDATE pq_legs SET status = 'ACTIVE'").run();
    closeChannel(db, sid, t0);
    expect(code(() => sealToApp(db, sid, request(terms("P-0002")), t0))).toBe("closed");
  });
});

describe("the ratchet renews its keys: every round trip, and every few messages one way", () => {
  it("makes a fresh X-Wing encapsulation at each round trip, to the key the peer just published", async () => {
    const { db, client, sid, app } = await world();
    let last: string | null = null;
    for (let i = 0; i < 4; i++) {
      const w = sealToApp(db, sid, request(terms(`P-01${i}`)), t0);
      const h = parseWire(w).header;
      expect(h.kem, `purser message ${i}`).toBeDefined();
      expect(h.kem!.to).not.toBe(last);
      last = h.kem!.to;
      const req = client.receive(w);
      const back = client.approve(req, app.sign({ challenge: challengeFor(req.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>);
      expect(parseWire(back).header.kem, `app message ${i}`).toBeDefined();
      openFromApp(db, sid, back, t0);
    }
  });

  it(`one way, without an answer: a new encapsulation every ${REKEY_EVERY} messages, all opening in order`, async () => {
    const { db, client, sid } = await world();
    const kems: number[] = [];
    for (let i = 0; i < 2 * REKEY_EVERY + 1; i++) {
      const w = sealToApp(db, sid, request(terms(`P-02${i}`)), t0);
      if (parseWire(w).header.kem) kems.push(i);
      client.receive(w);
    }
    expect(kems).toEqual([0, REKEY_EVERY, 2 * REKEY_EVERY]);
  });
});

describe("refusals change nothing: changed, replayed, reordered, misdirected", () => {
  it("refuses a changed ciphertext, header or encapsulation, and the genuine message still opens after", async () => {
    const { db, client, sid } = await world();
    const w = sealToApp(db, sid, request(terms("P-0301")), t0);
    const { h, c } = JSON.parse(w) as { h: string; c: string };
    const flip = (s: string, at: number) => { const b = Buffer.from(s, "base64url"); b[at] = b[at]! ^ 1; return b.toString("base64url"); };
    const before = client.exportState();
    expect(code(() => client.receive(JSON.stringify({ h, c: flip(c, 3) })))).toBe("decrypt_failed");
    // The header: one byte of the KEM ciphertext, and the sequence number, each with the same body.
    const header = JSON.parse(Buffer.from(h, "base64url").toString()) as { kem: { ct: string }; seq: number };
    const kemFlipped = { ...header, kem: { ...header.kem, ct: flip(header.kem.ct, 10) } };
    expect(code(() => client.receive(JSON.stringify({ h: Buffer.from(JSON.stringify(kemFlipped)).toString("base64url"), c })))).toBe("decrypt_failed");
    const reworded = Buffer.from(Buffer.from(h, "base64url").toString().replace('"v":', ' "v":')).toString("base64url");
    expect(code(() => client.receive(JSON.stringify({ h: reworded, c })))).toBe("decrypt_failed");
    expect(code(() => client.receive("{not json"))).toBe("malformed");
    expect(client.exportState()).toBe(before);
    expect(client.receive(w).proposal_id).toBe("P-0301");
  });

  it("refuses an encapsulation X-Wing does not take as malformed, in an opening and in a message; the message's refusal is in the audit log", async () => {
    const { db, client, sid, app } = await world();
    /** The message with the X25519 part (the last 32 bytes) of the encapsulation at `at` set to zeros. */
    const zeroed = (wire: string, at: (h: { kem?: { ct: string }; init?: { enc: string } }, f: (s: string) => string) => void) => {
      const { h, c } = JSON.parse(wire) as { h: string; c: string };
      const header = JSON.parse(Buffer.from(h, "base64url").toString()) as { kem?: { ct: string }; init?: { enc: string } };
      at(header, (s) => { const b = Buffer.from(s, "base64url"); b.fill(0, b.length - 32); return b.toString("base64url"); });
      return JSON.stringify({ h: Buffer.from(JSON.stringify(header)).toString("base64url"), c });
    };
    const opening = PqChannelClient.open(server.publicKey, app.id, (challenge) => app.sign({ challenge, rpId: RP }, { appAttest: false, counter: 0 }) as unknown as Record<string, unknown>);
    expect(code(() => acceptChannel(db, server, zeroed(opening.wire, (h, f) => { h.init!.enc = f(h.init!.enc); }), t0))).toBe("malformed");
    acceptChannel(db, server, opening.wire, t0); // the genuine one still opens

    const t = terms("P-0302");
    const got = client.receive(sealToApp(db, sid, request(t), t0));
    const back = client.approve(got, app.sign({ challenge: challengeFor(got.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>);
    const before = stored(db, sid);
    expect(code(() => openFromApp(db, sid, zeroed(back, (h, f) => { h.kem!.ct = f(h.kem!.ct); }), t0))).toBe("malformed");
    expect(stored(db, sid)).toBe(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'pq_channel.refused' AND payload_json LIKE '%malformed%'").get()).toEqual({ n: 1 });
    expect(openFromApp(db, sid, back, t0)).toMatchObject({ kind: "approval", proposal_id: "P-0302" });
  });

  it("refuses a replay and a reordered message on both sides; in order, both open", async () => {
    const { db, client, sid, app } = await world();
    const w1 = sealToApp(db, sid, request(terms("P-0401")), t0);
    const w2 = sealToApp(db, sid, request(terms("P-0402")), t0);
    expect(code(() => client.receive(w2))).toBe("out_of_order");
    const r1 = client.receive(w1);
    expect(code(() => client.receive(w1))).toBe("replay");
    client.receive(w2);
    const a1 = client.approve(r1, app.sign({ challenge: challengeFor(r1.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>);
    const a2 = client.decline(r1);
    const kept = stored(db, sid);
    expect(code(() => openFromApp(db, sid, a2, t0))).toBe("out_of_order");
    expect(stored(db, sid)).toBe(kept);
    openFromApp(db, sid, a1, t0);
    expect(code(() => openFromApp(db, sid, a1, t0))).toBe("replay");
    expect(openFromApp(db, sid, a2, t0)).toMatchObject({ kind: "decline" });
  });

  it("refuses a message for another channel, and one sent back to its own sender", async () => {
    const one = await world();
    const two = await world();
    const w = sealToApp(one.db, one.sid, request(terms("P-0501")), t0);
    expect(code(() => two.client.receive(w))).toBe("wrong_session");
    // A Purser message fed back to Purser as if from the app.
    expect(code(() => openFromApp(one.db, one.sid, w, t0))).toBe("wrong_recipient");
    // The same session id on another app's state (a forged header): the keys are not that channel's.
    const forged = stateFromJson(two.client.exportState().replaceAll(two.sid, one.sid));
    expect(code(() => open(forged, w))).toMatch(/^(decrypt_failed|unknown_key)$/);
  });
});

describe("a stolen key heals: post-compromise security and forward secrecy", () => {
  it("keys copied from the app stop opening messages after one round trip", async () => {
    const { db, client, sid, app } = await world();
    let thief = stateFromJson(client.exportState());
    // The compromise is real: the copy opens the next message, as the app does.
    const w1 = sealToApp(db, sid, request(terms("P-0601")), t0);
    thief = open(thief, w1).state;
    const r1 = client.receive(w1);
    // The app answers: a fresh encapsulation to Purser's newest key (made after the theft), and a new key of its own.
    const a1 = client.approve(r1, app.sign({ challenge: challengeFor(r1.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>);
    expect(code(() => { thief = open({ ...thief, role: "purser", recv: thief.send }, a1).state; })).not.toBe("opened");
    openFromApp(db, sid, a1, t0);
    // Purser's next message is encapsulated to the app's new key: the copy cannot open it.
    const w2 = sealToApp(db, sid, request(terms("P-0602")), t0);
    expect(parseWire(w2).header.kem!.to).not.toBe(thief.own[0]!.id);
    expect(code(() => open(thief, w2))).toMatch(/^(decrypt_failed|unknown_key)$/);
    expect(client.receive(w2).proposal_id).toBe("P-0602");
    // And every later one.
    const w3 = sealToApp(db, sid, request(terms("P-0603")), t0);
    expect(code(() => open(thief, w3))).not.toBe("opened");
  });

  it("today's keys do not open yesterday's messages (even with the counter wound back)", async () => {
    const { db, client, sid } = await world();
    const old = sealToApp(db, sid, request(terms("P-0701")), t0);
    client.receive(old);
    for (let i = 0; i < 3; i++) client.receive(sealToApp(db, sid, request(terms(`P-070${i + 2}`)), t0));
    const now = stateFromJson(client.exportState());
    expect(code(() => open({ ...now, recv: { ...now.recv, seq: 0 } }, old))).toMatch(/^(decrypt_failed|unknown_key)$/);
  });
});

describe("the kill switch fails closed", () => {
  it("with the suite off nothing is sealed or opened, the state is untouched; back on, the channel goes on", async () => {
    const { db, client, sid } = await world();
    const w = sealToApp(db, sid, request(terms("P-0801")), t0);
    const kept = { app: client.exportState(), purser: stored(db, sid) };
    setCryptoOverride({ disable: `pq-channel-suite:${CHANNEL_SUITE}` });
    expect(code(() => client.receive(w))).toBe("suite_disabled");
    expect(code(() => sealToApp(db, sid, request(terms("P-0802")), t0))).toBe("suite_disabled");
    expect(code(() => PqChannelClient.open(server.publicKey, "leg", () => ({})))).toBe("suite_disabled");
    expect({ app: client.exportState(), purser: stored(db, sid) }).toEqual(kept);
    setCryptoOverride(null);
    process.env[CRYPTO_DISABLE_ENV] = "pq-channel-suite:not-a-suite";
    expect(code(() => client.receive(w))).toBe("suite_disabled");
    delete process.env[CRYPTO_DISABLE_ENV];
    expect(client.receive(w).proposal_id).toBe("P-0801");
  });
});

describe("the channel carries approvals; it never makes one valid", () => {
  it("an approval through the channel approves only when its signatures are over the exact terms", async () => {
    const { db, client, sid, app, hwSign } = await world();
    const t = terms("P-0901");
    createProposal(db, { terms: t, createdBy: "support" }, t0);
    const req = client.receive(sealToApp(db, sid, request(t), t0));
    // The app's leg signs other terms; the channel delivers it faithfully; the approval path refuses it.
    const wrong = openFromApp(db, sid, client.approve(req, app.sign({ challenge: challengeFor(termsHash(terms("P-0901", "9999.00"))), rpId: RP }) as unknown as Record<string, unknown>), t0);
    expect(wrong.kind).toBe("approval");
    const refused = await checkPqLeg(db, { keyId: null, termsSha256: req.terms_sha256, pq: (wrong as { pq: unknown }).pq });
    expect(refused).toMatchObject({ ok: false });
    const hw = hwSign(challengeFor(req.terms_sha256));
    expect(await checkPqLeg(db, { keyId: hw.id, termsSha256: req.terms_sha256, pq: (wrong as { pq: unknown }).pq })).toMatchObject({ ok: false, reason: expect.stringMatching(/does not verify over these terms/) });
    // Over the exact terms, with the passkey's own signature, it approves: the signatures did it, not the channel.
    const right = openFromApp(db, sid, client.approve(req, app.sign({ challenge: challengeFor(req.terms_sha256), rpId: RP }) as unknown as Record<string, unknown>), t0) as { pq: unknown };
    const leg = await checkPqLeg(db, { keyId: hw.id, termsSha256: req.terms_sha256, pq: right.pq });
    expect(leg).toMatchObject({ ok: true });
    const out = await processAssertion(db, item("assertion", { proposal_id: "P-0901", terms_sha256: req.terms_sha256, credential: hw as AuthenticationResponseJSON }, "P-0901"), t0);
    expect(out).toMatchObject({ status: "approved" });
    if (leg.ok && leg.leg) recordPqAssertion(db, { proposalId: "P-0901", termsSha256: req.terms_sha256, leg: leg.leg, pq: right.pq, counter: leg.counter }, t0);
  });

  it("the app refuses a request whose terms do not hash to the hash it would sign", async () => {
    const { db, client, sid } = await world();
    const t = terms("P-1001");
    const lie = { ...request(t), terms: terms("P-1001", "9999.00") };
    expect(code(() => client.receive(sealToApp(db, sid, lie, t0)))).toBe("malformed");
  });

  it("keeps its state as JSON with nothing lost, and Purser's ratchet key ids are what they say", async () => {
    const { db, client, sid } = await world();
    const again = PqChannelClient.fromState(client.exportState());
    expect(again.exportState()).toBe(client.exportState());
    const s = stateFromJson(stored(db, sid));
    expect(stateToJson(s)).toBe(stored(db, sid));
    expect(s.own.every((k) => keyIdOf(k.publicKey) === k.id)).toBe(true);
  });
});
