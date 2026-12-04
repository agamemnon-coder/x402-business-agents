// The PQ key host (node-linux/pq-key-host, Rust) against a software TPM: create, sign, verify with the server's own
// ML-DSA verifier (src/passkey/mlDsa.ts), and the refusals: a wrong PIN (counted by the TPM's dictionary-attack
// lockout), a changed PCR 0/2/4/7/9 (literal policy), a changed PCR 11 without a signed policy for it and a policy
// signed by another key (signed policy), sealed blobs copied to another TPM, terms changed by one cent, a refused
// confirmation, a wrong caller, malformed messages. Every signature shows one confirmation window and asks one PIN.
//
// Needs swtpm, tpm2-tools and the built host; without them the tests are skipped, saying why (rigUnavailable).

import { createHash, generateKeyPairSync, sign as rsaSign } from "node:crypto";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvalChallengeOf } from "../src/lib/challengeDomain.js";
import { rejectionSha256, termsHash, TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import {
  CreateAnswer, encodeNativeMessage, ErrorAnswer, HelloAnswer, keyOfCreateAnswer, PQ_KEY_HOST_MAX_REQUEST, PQ_KEY_HOST_PROTOCOL, PqKeyHostAnswer, SignAnswer,
  verifyHostAssertion,
} from "../src/passkey/pqKeyHost.js";
import type { MlDsaKey } from "../src/passkey/mlDsa.js";
import { callHost, EXTENSION_ORIGIN, freePortPair, makeRig, ORIGIN, RP_ID, rigUnavailable, SoftTpm, type Rig } from "./support/pqKeyHostRig.js";

const why = rigUnavailable();
const PIN = "correct-horse-7";
const P = PQ_KEY_HOST_PROTOCOL;
let n = 0;
const nextId = () => `m${++n}`;

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
function terms(over: Record<string, unknown> = {}): Terms {
  return {
    schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: "P-0042", expires_at: iso(Date.now() + 3_600_000),
    amount: "1850.00", currency: "EUR", beneficiary_name: "Bergtex Textil GmbH", iban_last4: "3000", test_money: true, ...over,
  } as Terms;
}

async function clientData(decisionHex: string, origin = ORIGIN): Promise<string> {
  const cd = { type: "webauthn.get", challenge: await approvalChallengeOf(decisionHex), origin, crossOrigin: false };
  return Buffer.from(JSON.stringify(cd), "utf8").toString("base64url");
}

async function create(rig: Rig): Promise<{ id: string; key: MlDsaKey }> {
  rig.confirms(["yes"]);
  rig.pins([PIN, PIN]);
  const { answers } = await callHost(rig, [{ protocol: P, id: nextId(), op: "create", rpId: RP_ID, userName: "cfo@northwind.test" }]);
  const refused = ErrorAnswer.safeParse(answers[0]);
  if (refused.success) throw new Error(`create refused: ${refused.data.error.code}: ${refused.data.error.message}`);
  const a = CreateAnswer.parse(answers[0]);
  const key = keyOfCreateAnswer(a);
  if (key instanceof Error) throw key;
  return { id: a.credentialId, key };
}

async function signOnce(rig: Rig, credentialId: string, t: Terms, opts: { pin?: string; confirm?: "yes" | "no"; decision?: "approve" | "reject"; clientDataFor?: string } = {}) {
  const decision = opts.decision ?? "approve";
  const th = termsHash(t);
  const dh = decision === "approve" ? th : rejectionSha256(th);
  const cdj = await clientData(opts.clientDataFor ?? dh);
  rig.confirms([opts.confirm ?? "yes"]);
  rig.pins([opts.pin ?? PIN]);
  const { answers } = await callHost(rig, [{ protocol: P, id: nextId(), op: "sign", rpId: RP_ID, credentialId, decision, terms: t, clientDataJSON: cdj }]);
  return { answer: PqKeyHostAnswer.parse(answers[0]), th, dh, cdj };
}

describe.skipIf(why !== null)(`PQ key host on a software TPM${why ? ` (skipped: ${why})` : ""}`, () => {
  describe("literal PCR policy (PCR 0, 2, 4, 7, 9) and the PIN", () => {
    let rig: Rig;
    let cred: { id: string; key: MlDsaKey };
    beforeAll(async () => {
      rig = makeRig();
      cred = await create(rig);
    });
    afterAll(() => rig?.cleanup());

    it("creates an ML-DSA-65 passkey and stores only sealed blobs", async () => {
      expect(cred.key.params.name).toBe("ML-DSA-65");
      const { answers } = await callHost(rig, [{ protocol: P, id: nextId(), op: "hello" }]);
      const hello = HelloAnswer.parse(answers[0]);
      expect(hello.credentials.map((c) => c.credentialId)).toEqual([cred.id]);
      expect(hello.memoryLocked).toBe(true);
      const dir = join(rig.dataDir, "credentials", cred.id);
      const stored = JSON.parse(readFileSync(join(dir, "credential.json"), "utf8")) as Record<string, unknown>;
      expect(Object.keys(stored).sort()).toEqual(["alg", "createdAt", "credentialId", "format", "policy", "publicKey", "rpId", "secondFactor", "spkiSha256", "userName"]);
      expect(stored.policy).toEqual({ mode: "literal", pcrs: [0, 2, 4, 7, 9] });
      expect(readFileSync(join(dir, "sealed.priv")).length).toBeGreaterThan(32);
    });

    it("signs after one confirmation and one PIN, and the server's ML-DSA verifier accepts the signature", async () => {
      const shownBefore = rig.shown().length;
      const pinsBefore = rig.pinentryLog().filter((l) => l === "GETPIN").length;
      const t = terms();
      const { answer, th, dh, cdj } = await signOnce(rig, cred.id, t);
      const a = SignAnswer.parse(answer);
      expect(await verifyHostAssertion(a, cred.key, { rpId: RP_ID, termsSha256: th, decisionSha256: dh, clientDataJSON: cdj })).toBe(true);
      const shown = rig.shown().slice(shownBefore);
      expect(shown).toHaveLength(1);
      for (const s of ["Bergtex Textil GmbH", "1850.00 EUR", ORIGIN, "P-0042", th.match(/.{8}/g)!.join(" ")]) expect(shown[0]).toContain(s);
      expect(rig.pinentryLog().filter((l) => l === "GETPIN").length - pinsBefore).toBe(1);
    });

    it("signs a rejection over the rejection hash, never the terms hash", async () => {
      const { answer, th, dh, cdj } = await signOnce(rig, cred.id, terms(), { decision: "reject" });
      const a = SignAnswer.parse(answer);
      expect(dh).not.toBe(th);
      expect(await verifyHostAssertion(a, cred.key, { rpId: RP_ID, termsSha256: th, decisionSha256: dh, clientDataJSON: cdj })).toBe(true);
      expect(rig.shown().at(-1)).toContain("REJECT");
    });

    it("refuses terms changed by one cent after the challenge was made, before any dialog", async () => {
      const shownBefore = rig.shown().length;
      const t = terms();
      const { answer } = await signOnce(rig, cred.id, { ...t, amount: "1850.01" } as Terms, { clientDataFor: termsHash(t) });
      expect(ErrorAnswer.parse(answer).error.code).toBe("client_data_refused");
      expect(rig.shown().length).toBe(shownBefore);
    });

    it("refuses expired terms and terms carrying a JSON number", async () => {
      const expired = await signOnce(rig, cred.id, terms({ expires_at: iso(Date.now() - 1000) }));
      expect(ErrorAnswer.parse(expired.answer).error.code).toBe("terms_refused");
      rig.confirms(["yes"]);
      const t = terms();
      const { answers } = await callHost(rig, [{ protocol: P, id: nextId(), op: "sign", rpId: RP_ID, credentialId: cred.id, decision: "approve", terms: { ...t, amount: 1850 }, clientDataJSON: await clientData(termsHash(t)) }]);
      expect(ErrorAnswer.parse(answers[0]).error.code).toBe("bad_message");
    });

    it("signs nothing when the confirmation window is refused, and asks no PIN", async () => {
      const pinsBefore = rig.pinentryLog().filter((l) => l === "GETPIN").length;
      const { answer } = await signOnce(rig, cred.id, terms(), { confirm: "no" });
      expect(ErrorAnswer.parse(answer).error.code).toBe("user_refused");
      expect(rig.pinentryLog().filter((l) => l === "GETPIN").length).toBe(pinsBefore);
    });

    it("refuses a wrong PIN and the TPM's lockout counter goes up", async () => {
      const before = rig.tpm.lockoutCounter();
      const { answer } = await signOnce(rig, cred.id, terms(), { pin: "wrong-pin-123" });
      const e = ErrorAnswer.parse(answer).error;
      expect(e.code).toBe("pin_wrong");
      expect(rig.tpm.lockoutCounter()).toBe(before + 1);
      expect(e.lockout?.failedTries).toBe(before + 1);
    });

    for (const pcr of [7, 4, 9, 0, 2]) {
      it(`refuses to unseal after PCR ${pcr} changed (a different boot), and works again after a reboot into the sealed state`, async () => {
        rig.tpm.extend(pcr, createHash("sha256").update(`another boot component ${pcr}`).digest("hex"));
        const bad = await signOnce(rig, cred.id, terms());
        expect(ErrorAnswer.parse(bad.answer).error.code).toBe("boot_state_changed");
        rig.tpm.restart();
        const good = await signOnce(rig, cred.id, terms());
        expect(SignAnswer.safeParse(good.answer).success).toBe(true);
      });
    }

    it("refuses sealed blobs copied to another TPM", async () => {
      const other = new SoftTpm(join(rig.dir, "other-tpm"), freePortPair());
      other.start();
      try {
        const rig2 = makeRig(other);
        cpSync(join(rig.dataDir, "credentials"), join(rig2.dataDir, "credentials"), { recursive: true });
        const { answer } = await signOnce(rig2, cred.id, terms());
        expect(ErrorAnswer.parse(answer).error.code).toBe("not_this_tpm");
        rig2.cleanup();
      } finally {
        other.stop();
      }
    });
  });

  describe("signed PCR policy: PCR 11 signed by the owner's key (systemd-measure's JSON) and PCR 7 literal", () => {
    let rig: Rig;
    let cred: { id: string; key: MlDsaKey };
    const owner = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const stranger = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const pubDer = owner.publicKey.export({ type: "spki", format: "der" });
    const pkfp = createHash("sha256").update(pubDer).digest("hex");
    // TPM2_PolicyPCR's digest for PCR 11 (sha256): H(0^32 || TPM_CC_PolicyPCR || TPML_PCR_SELECTION || H(PCR 11)).
    const policyPcr11 = (value: Buffer) => createHash("sha256").update(Buffer.concat([
      Buffer.alloc(32), Buffer.from("0000017f", "hex"), Buffer.from("00000001000b03000800", "hex"), createHash("sha256").update(value).digest(),
    ])).digest();
    const entry = (value: Buffer, key = owner.privateKey) => {
      const pol = policyPcr11(value);
      return { pcrs: [11], pkfp, pol: pol.toString("hex"), sig: rsaSign("sha256", pol, key).toString("base64") };
    };
    let sigPath = "";
    const writeSigs = (...entries: object[]) => writeFileSync(sigPath, JSON.stringify({ sha256: entries }));
    // A UKI boot: systemd-stub and systemd-pcrphase extend PCR 11 with the kernel, initrd, command line and phases.
    const bootUki = (what: string) => {
      rig.tpm.restart();
      rig.tpm.extend(11, createHash("sha256").update(what).digest("hex"));
      return rig.tpm.pcr(11);
    };

    beforeAll(async () => {
      rig = makeRig();
      const pemPath = join(rig.dir, "tpm2-pcr-public-key.pem");
      sigPath = join(rig.dir, "tpm2-pcr-signature.json");
      writeFileSync(pemPath, owner.publicKey.export({ type: "spki", format: "pem" }));
      rig.writeConfig({ pcrPolicy: { mode: "signed", literalPcrs: [7], signedPcrs: [11], publicKeyPem: pemPath, signatureJson: sigPath } });
      writeSigs(entry(bootUki("uki 6.17.1 signed")));
      cred = await create(rig);
    });
    afterAll(() => rig?.cleanup());

    it("signs when this boot's PCR 11 is one the owner signed", async () => {
      const { answer, th, dh, cdj } = await signOnce(rig, cred.id, terms());
      expect(await verifyHostAssertion(SignAnswer.parse(answer), cred.key, { rpId: RP_ID, termsSha256: th, decisionSha256: dh, clientDataJSON: cdj })).toBe(true);
    });

    it("refuses a kernel, initrd or command line the owner did not sign (e.g. init=/bin/sh)", async () => {
      bootUki("uki 6.17.1 with init=/bin/sh");
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(ErrorAnswer.parse(answer).error.code).toBe("boot_state_changed");
    });

    it("keeps working after a signed OS update: a new PCR 11 value with the owner's signature", async () => {
      const updated = bootUki("uki 6.18.0 signed");
      writeSigs(entry(updated));
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(SignAnswer.safeParse(answer).success).toBe(true);
    });

    it("refuses a PCR 11 policy signed by another key", async () => {
      const value = bootUki("uki from someone else");
      writeSigs({ ...entry(value, stranger.privateKey), pkfp: undefined });
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(ErrorAnswer.parse(answer).error.code).toBe("boot_state_changed");
    });

    it("refuses when PCR 7 (Secure Boot state) changed, even with PCR 11 signed", async () => {
      const value = bootUki("uki 6.18.0 signed");
      writeSigs(entry(value));
      rig.tpm.extend(7, createHash("sha256").update("secure boot off").digest("hex"));
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(ErrorAnswer.parse(answer).error.code).toBe("boot_state_changed");
    });
  });

  describe("second factor (a YubiKey's hmac-secret, here a fake program): the PIN AND the key", () => {
    let rig: Rig;
    let cred: { id: string; key: MlDsaKey };
    let fake = "";
    const writeFake = (secretHex: string) => {
      const secret = Buffer.from(secretHex, "hex").toString("base64url");
      writeFileSync(fake, `#!/bin/bash\nread -r line\ncase "$line" in\n  *'"op":"enrol"'*) echo '{"handle":"eWstY3JlZA","secret":"${secret}"}';;\n  *) echo '{"secret":"${secret}"}';;\nesac\n`, { mode: 0o755 });
    };
    beforeAll(async () => {
      rig = makeRig();
      fake = join(rig.dir, "second-factor");
      writeFake("11".repeat(32));
      rig.writeConfig({ secondFactor: { program: fake } });
      cred = await create(rig);
    });
    afterAll(() => rig?.cleanup());

    it("signs with the PIN and the right key", async () => {
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(SignAnswer.safeParse(answer).success).toBe(true);
    });

    it("refuses the right PIN with another key's secret, and the TPM counts it", async () => {
      writeFake("22".repeat(32));
      const before = rig.tpm.lockoutCounter();
      const { answer } = await signOnce(rig, cred.id, terms());
      expect(ErrorAnswer.parse(answer).error.code).toBe("pin_wrong");
      expect(rig.tpm.lockoutCounter()).toBe(before + 1);
    });
  });

  describe("the channel: the caller, the framing and the messages", () => {
    let rig: Rig;
    beforeAll(() => { rig = makeRig(); });
    afterAll(() => rig?.cleanup());

    it("refuses any caller but the configured extension", async () => {
      const other = await callHost(rig, [{ protocol: P, id: "a", op: "hello" }], { origin: `chrome-extension://${"p".repeat(32)}/` });
      expect(ErrorAnswer.parse(other.answers[0]).error.code).toBe("caller_refused");
      const none = await callHost(rig, [{ protocol: P, id: "a", op: "hello" }], { args: [] });
      expect(ErrorAnswer.parse(none.answers[0]).error.code).toBe("caller_refused");
      const extra = await callHost(rig, [{ protocol: P, id: "a", op: "hello" }], { args: [EXTENSION_ORIGIN, "--parent-window=0"] });
      expect(ErrorAnswer.parse(extra.answers[0]).error.code).toBe("caller_refused");
    });

    it("refuses another protocol version, unknown members, unknown ops and non-JSON", async () => {
      const { answers } = await callHost(rig, [
        { protocol: "purser.pq-key-host/v2", id: "a", op: "hello" },
        { protocol: P, id: "b", op: "hello", extra: "x" },
        { protocol: P, id: "c", op: "export" },
        { protocol: P, id: "d", op: "hello", nested: { a: 1 } },
        Buffer.concat([Buffer.from([5, 0, 0, 0]), Buffer.from("{nope")]),
      ]);
      expect(answers.map((a) => ErrorAnswer.parse(a).error.code)).toEqual(["bad_protocol", "bad_message", "bad_message", "bad_message", "bad_message"]);
    });

    it("refuses a frame over 64 KiB and stops reading", async () => {
      const big = Buffer.alloc(4);
      big.writeUInt32LE(PQ_KEY_HOST_MAX_REQUEST + 1, 0);
      const { answers, code } = await callHost(rig, [big, encodeNativeMessage({ protocol: P, id: "z", op: "hello" })]);
      expect(answers).toHaveLength(1);
      expect(ErrorAnswer.parse(answers[0]).error.code).toBe("bad_message");
      expect(code).not.toBe(0);
    });

    it("refuses an unknown credential and an RP it is not configured for", async () => {
      const t = terms();
      const cdj = await clientData(termsHash(t));
      const { answers } = await callHost(rig, [
        { protocol: P, id: "a", op: "sign", rpId: RP_ID, credentialId: "A".repeat(22), decision: "approve", terms: t, clientDataJSON: cdj },
        { protocol: P, id: "b", op: "sign", rpId: "evil.test", credentialId: "A".repeat(22), decision: "approve", terms: t, clientDataJSON: cdj },
        { protocol: P, id: "c", op: "create", rpId: "evil.test", userName: "x" },
      ]);
      expect(answers.map((a) => ErrorAnswer.parse(a).error.code)).toEqual(["unknown_credential", "unknown_rp", "unknown_rp"]);
    });
  });
});
