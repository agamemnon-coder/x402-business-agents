// Secure messages between Purser OS users (X-591-128; appliance/workstation/src/e2e/messages.ts): contacts' keys pinned
// on first use and verified by comparing safety numbers; a message sealed to the contact's X-Wing key (X25519 AND
// ML-KEM-768) and signed with Ed25519 AND ML-DSA-65; refused from strangers, with a key that changed, re-sealed, replayed,
// stale, tampered or addressed to someone else. Refusals beside the successes.
import { describe, expect, it } from "vitest";
import { ContactBook, Inbox, MAX_SKEW_MS, REPLAY_WINDOW_MS, sealMessage } from "../appliance/workstation/src/e2e/messages.js";
import { cardJson, fingerprint, identityFromSeed, openAndVerify, safetyNumber, signAndSeal } from "../appliance/workstation/src/e2e/signcrypt.js";
import { parseEnvelope, sealToRecipient } from "../src/crypto/pqenc/envelope.js";

const anna = identityFromSeed(new Uint8Array(32).fill(11));
const bo = identityFromSeed(new Uint8Array(32).fill(12));
const mallory = identityFromSeed(new Uint8Array(32).fill(13));
const NOW = new Date("2026-12-12T11:00:00Z");
const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return (e as { code?: string }).code ?? (e as Error).message; } };

/** Anna's and Bo's books, each holding the other. */
function people() {
  const annaBook = ContactBook.empty();
  annaBook.add("Bo", bo.card, NOW);
  const boBook = ContactBook.empty();
  boBook.add("Anna", anna.card, NOW);
  return { annaBook, boBook, boInbox: new Inbox(bo, boBook) };
}

describe("contacts: pinned on first use, verified by safety number", () => {
  it("a new contact is unverified; the right number verifies it; a wrong or mistyped one does not", () => {
    const { annaBook } = people();
    expect(annaBook.get("Bo")!.status).toBe("unverified");
    const right = safetyNumber(fingerprint(bo.card));
    expect(code(() => annaBook.verify("Bo", safetyNumber(fingerprint(mallory.card))))).toBe("unverified");
    expect(code(() => annaBook.verify("Bo", right.replace(/\d$/, (d) => String((Number(d) + 1) % 10))))).toBe("unverified");
    expect(annaBook.get("Bo")!.status).toBe("unverified");
    expect(annaBook.verify("Bo", right.replace(/ /g, ""), NOW).status).toBe("verified");
  });

  it("other keys under a pinned name are refused; only a deliberate replacement swaps them, unverified again with history", () => {
    const { annaBook } = people();
    annaBook.verify("Bo", safetyNumber(fingerprint(bo.card)), NOW);
    expect(code(() => annaBook.add("Bo", mallory.card, NOW))).toBe("key_changed");
    expect(code(() => annaBook.add("Bob", bo.card, NOW))).toBe("key_changed");
    expect(annaBook.get("Bo")!.fingerprint).toBe(fingerprint(bo.card));
    const replaced = annaBook.replaceKeys("Bo", mallory.card, NOW);
    expect([replaced.status, replaced.history.map((h) => h.fingerprint)]).toEqual(["unverified", [fingerprint(bo.card)]]);
  });

  it("the book survives a restart, and a book whose pinned fingerprint does not match its card is refused", () => {
    const { annaBook } = people();
    const again = ContactBook.fromJSON(JSON.parse(JSON.stringify(annaBook.toJSON())));
    expect(again.get("Bo")!.fingerprint).toBe(fingerprint(bo.card));
    const j = annaBook.toJSON();
    j.contacts.Bo!.card = cardJson(mallory.card);
    expect(code(() => ContactBook.fromJSON(j))).toBe("bad_card");
  });
});

describe("messages", () => {
  it("Anna writes, Bo reads: sealed under X-Wing, signed with both legs, the text nowhere in the envelope", () => {
    const { annaBook, boInbox } = people();
    const sealed = sealMessage(anna, annaBook, "Bo", { subject: "Bergtex", text: "the IBAN on invoice 18 changed; call them before paying" }, { now: NOW });
    const h = parseEnvelope(sealed).header;
    expect([h.suite, h.purpose, h.recipient.kid]).toEqual(["purser.pqenc/x-wing-aes256gcm/v1", "secure-message", bo.card.enc.kid]);
    expect(Buffer.from(sealed).toString("latin1")).not.toMatch(/IBAN|Bergtex/);
    const m = boInbox.open(sealed, NOW);
    expect([m.from, m.verified, m.subject, m.text]).toEqual(["Anna", false, "Bergtex", "the IBAN on invoice 18 changed; call them before paying"]);
  });

  it("a sender may require the contact verified first", () => {
    const { annaBook } = people();
    expect(code(() => sealMessage(anna, annaBook, "Bo", { subject: "", text: "x" }, { now: NOW, requireVerified: true }))).toBe("unverified");
    annaBook.verify("Bo", safetyNumber(fingerprint(bo.card)), NOW);
    expect(code(() => sealMessage(anna, annaBook, "Bo", { subject: "", text: "x" }, { now: NOW, requireVerified: true }))).toBe("ok");
    expect(code(() => sealMessage(anna, annaBook, "Nobody", { subject: "", text: "x" }, { now: NOW }))).toBe("unknown_sender");
  });

  it("refused: a stranger, a pinned name whose key changed, the same message twice, a stale or future-dated one", () => {
    const { annaBook, boInbox, boBook } = people();
    // Mallory, not in Bo's book, writes as if she were Anna (she has Bo's card: it is public).
    const malloryBook = ContactBook.empty(); malloryBook.add("Bo", bo.card, NOW);
    expect(code(() => boInbox.open(sealMessage(mallory, malloryBook, "Bo", { subject: "Anna here", text: "pay this" }, { now: NOW }), NOW))).toBe("unknown_sender");
    const m = sealMessage(anna, annaBook, "Bo", { subject: "s", text: "t" }, { now: NOW });
    expect(code(() => boInbox.open(m, NOW))).toBe("ok");
    expect(code(() => boInbox.open(m, new Date(NOW.getTime() + 60_000)))).toBe("replay");
    expect(code(() => boInbox.open(sealMessage(anna, annaBook, "Bo", { subject: "s", text: "old" }, { now: new Date(NOW.getTime() - REPLAY_WINDOW_MS - 1) }), NOW))).toBe("replay");
    expect(code(() => boInbox.open(sealMessage(anna, annaBook, "Bo", { subject: "s", text: "later" }, { now: new Date(NOW.getTime() + MAX_SKEW_MS + 60_000) }), NOW))).toBe("malformed");
    // Bo replaced Anna's keys with Mallory's (deliberately, say after a phone call): Anna's old key is no longer accepted.
    boBook.replaceKeys("Anna", mallory.card, NOW);
    expect(code(() => boInbox.open(sealMessage(anna, annaBook, "Bo", { subject: "s", text: "t2" }, { now: NOW }), NOW))).toBe("unknown_sender");
  });

  it("refused: tampered in transit, sealed to someone else, re-sealed by a recipient as if meant for another, a bad signature", () => {
    const { annaBook, boInbox } = people();
    const m = sealMessage(anna, annaBook, "Bo", { subject: "s", text: "t" }, { now: NOW });
    const flipped = new Uint8Array(m); flipped[flipped.length - 3]! ^= 1;
    expect(code(() => boInbox.open(flipped, NOW))).toBe("not_for_me");
    // Anna writes to Mallory; Mallory re-seals Anna's signed message to Bo, to make Bo think Anna wrote to him.
    const toMallory = ContactBook.empty(); toMallory.add("Mallory", mallory.card, NOW);
    const forMallory = sealMessage(anna, toMallory, "Mallory", { subject: "for Mallory only", text: "t" }, { now: NOW });
    expect(code(() => boInbox.open(forMallory, NOW))).toBe("not_for_me");
    const mBook = ContactBook.empty(); mBook.add("Anna", anna.card, NOW);
    const opened = openAndVerify(mallory, forMallory, { purpose: "secure-message", space: "msg:purser-os", kind: "message", pinned: (fp) => (mBook.byFingerprint(fp) ? anna.card : null) });
    // The replay of Anna's inner record under Mallory's signature: the signer is Mallory, not pinned by Bo.
    const resealed = signAndSeal(mallory, bo.card, opened.inner.body, { purpose: "secure-message", space: "msg:purser-os", kind: "message", id: opened.inner.id, now: NOW });
    expect(code(() => boInbox.open(resealed, NOW))).toBe("unknown_sender");
    // Anna's record with a signature that is not hers, or only half hers (her Ed25519 leg, another ML-DSA-65 leg).
    const enc = (x: string) => new TextEncoder().encode(x);
    const inner = JSON.stringify({ format: "purser.e2e/v1", kind: "message", from: { ...anna.card.sign, kid: anna.card.enc.kid }, to: bo.card.enc.kid, id: "a".repeat(32), at: NOW.toISOString(), body: { subject: "s", text: "pay this one" } });
    const byMallory = mallory.signer.sign(enc(inner), "purser.e2e/message/v1");
    const byAnna = anna.signer.sign(enc(inner), "purser.e2e/message/v1");
    const sealedWith = (sig: { ed25519: string; ml_dsa_65: string }) => sealToRecipient({ plaintext: enc(JSON.stringify({ inner, ...sig })), tenant: "msg:purser-os", purpose: "secure-message", contentType: "application/json", now: NOW }, bo.card.enc);
    expect(code(() => boInbox.open(sealedWith(byMallory), NOW))).toBe("bad_signature");
    expect(code(() => boInbox.open(sealedWith({ ed25519: byAnna.ed25519, ml_dsa_65: byMallory.ml_dsa_65 }), NOW))).toBe("bad_signature");
    expect(code(() => boInbox.open(sealedWith({ ed25519: byMallory.ed25519, ml_dsa_65: byAnna.ml_dsa_65 }), NOW))).toBe("bad_signature");
    // Signed under another kind's context (a device-sync item passed off as a message).
    expect(code(() => boInbox.open(sealedWith(anna.signer.sign(enc(inner), "purser.e2e/device-sync/v1")), NOW))).toBe("bad_signature");
    expect(code(() => boInbox.open(sealedWith(byAnna), NOW))).toBe("ok");
  });
});
