// The bank gateway's own rules (checklist P13-029; worker/src/awxProof.ts 5 and 6): whose key counts, and the most that
// leaves in a day, signed or not. The engine makes a company's keys known with the signature that let each one in
// (cloud/src/engine/proofForGateway.ts tellKeys); the gateway checks that signature itself, and what it has not known
// for long enough waits.
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { NUMBERS } from "../cloud/src/try/switches.js";
import { tellKeys, gatewayWithRecord } from "../cloud/src/engine/proofForGateway.js";
import type { GatewayPort } from "../src/airwallex/gateway.js";
import { GATEWAY_ALL_DAY, GATEWAY_COMPANY_DAY, KEY_WAIT_MS, type CompanyKey } from "../src/airwallex/gatewayProof.js";
import { openDb } from "../src/db/open.js";
import { APPROVAL_KEY_COOLING_OFF_MS, endorsementHash, PASSKEY_VOUCHES } from "../src/engine/host.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { spkiSha256OfCose } from "../src/passkey/ledger.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { hundredths, learnKeys, ProofLedger, proofRefusal, spkiOf, withOld } from "../worker/src/awxProof.js";
import { AwxGatewayDesk } from "../worker/src/awxGateway.js";
import { PqAuthenticator } from "./support/pqAuthenticator.js";
import { cosePublicKeyOf, TEST_ORIGIN, TEST_RP } from "./support/signedApproval.js";
import { bill, COMPANY, signedProof, sqlOf, transfer } from "./support/gatewayProof.js";

const T0 = Date.parse("2026-12-25T10:00:00Z"), HOUR = 3_600_000, hosts = [TEST_RP];
const key = (a: FakeAuthenticator, vouch?: CompanyKey["vouch"]): CompanyKey => ({ credential_id: a.credentialId, public_key: cosePublicKeyOf(a), ...(vouch ? { vouch } : {}) });
/** `by` signs for `next`, as the console asks it to. */
function vouchFor(next: FakeAuthenticator, by: FakeAuthenticator, about = next): CompanyKey["vouch"] {
  const { authenticatorData, clientDataJSON, signature } = by.sign({ challenge: challengeFor(endorsementHash(about.credentialId, spkiSha256OfCose(cosePublicKeyOf(about)))), origin: TEST_ORIGIN, rpId: TEST_RP, counter: 2 }).response;
  return { by: by.credentialId, rp_id: TEST_RP, origin: TEST_ORIGIN, assertion: { authenticatorData, clientDataJSON, signature } };
}
/** The gateway's memory, a way to make keys known to it and a way to pay a bill signed by a key, each at an hour of its own. */
function gateway(company = COMPANY) {
  const memory = withOld(new ProofLedger(sqlOf()), undefined);
  let n = 0;
  return {
    memory,
    learn: (hour: number, ...keys: CompanyKey[]) => learnKeys({ company, keys }, { memory, now: new Date(T0 + hour * HOUR), hosts }),
    pay: (hour: number, by: FakeAuthenticator, over: Record<string, unknown> = {}, as = company) => {
      const t = bill(over.n as number ?? ++n, { amount: "10.00", ...over, n: undefined });
      return proofRefusal(transfer(t), signedProof(t, by, as), { memory, now: new Date(T0 + hour * HOUR), hosts, batchAtBank: async () => ({ items: [] }) });
    },
  };
}

describe("whose key counts at the gateway", () => {
  it("the company's first key at once; a second one nobody signed for only after the wait, however it is shown", async () => {
    const g = gateway(), cfo = new FakeAuthenticator(), stranger = new FakeAuthenticator();
    expect(await g.learn(0, key(cfo))).toBeNull(); // as the engine does before its first signed call
    expect(await g.pay(0, cfo)).toBeNull();
    expect(await g.pay(1, stranger)).toMatch(/new to the gateway: it counts from 2026-12-28T/);
    // The wait runs from the first time the gateway saw it, and is no shorter for asking again.
    expect(await g.pay(70, stranger)).toMatch(/new to the gateway/);
    expect(await g.pay(1 + 72, stranger)).toBeNull();
    expect(await g.pay(73, cfo)).toBeNull();
  });
  it("one that a key of the company signed for: at once. A signature over another key, or by a key that waits itself: not", async () => {
    const g = gateway(), cfo = new FakeAuthenticator(), second = new FakeAuthenticator(), third = new FakeAuthenticator(), bad = new FakeAuthenticator();
    expect(await g.learn(0, key(cfo))).toBeNull();
    expect(await g.learn(1, key(second, vouchFor(second, cfo)))).toBeNull();
    expect(await g.pay(1, second)).toBeNull();
    expect(await g.learn(2, key(third, vouchFor(third, cfo, second)))).toBeNull(); // the CFO signed for another key
    expect(await g.pay(2, third)).toMatch(/new to the gateway/);
    expect(await g.learn(3, key(bad, vouchFor(bad, third)))).toBeNull(); // signed by one that waits itself
    expect(await g.pay(3, bad)).toMatch(/new to the gateway/);
    const forged = vouchFor(bad, bad)!; forged.by = cfo.credentialId;
    expect(await g.learn(4, key(bad, forged))).toBeNull();
    expect(await g.pay(4, bad)).toMatch(/new to the gateway/);
    // A vouch that comes later still brings the moment forward.
    expect(await g.learn(5, key(third, vouchFor(third, cfo)))).toBeNull();
    expect(await g.pay(5, third)).toBeNull();
  });
  // 27 December 2026: a new gateway beside an engine of the version before, which shows signatures and never sends a list.
  it("until the company's first list was taken, a second approver's key counts as it is first seen; from then on a stranger waits", async () => {
    const g = gateway(), cfo = new FakeAuthenticator(), second = new FakeAuthenticator(), stranger = new FakeAuthenticator();
    expect(await g.pay(0, cfo)).toBeNull();
    expect(await g.pay(1, second)).toBeNull();
    expect(await g.learn(2, key(cfo), key(second))).toBeNull();
    expect(await g.pay(3, stranger)).toMatch(/new to the gateway/);
  });
  it("a lost phone: the new key counts by the time the engine lets it approve, 72 hours after it was made", async () => {
    const g = gateway(), lost = new FakeAuthenticator(), next = new FakeAuthenticator();
    await g.learn(0, key(lost));
    await g.learn(100.5, key(next)); // told half an hour after it was made
    expect(await g.pay(101, next)).toMatch(/new to the gateway/);
    expect(await g.pay(100 + APPROVAL_KEY_COOLING_OFF_MS / HOUR, next)).toBeNull();
    expect(KEY_WAIT_MS).toBeLessThan(APPROVAL_KEY_COOLING_OFF_MS);
    expect(APPROVAL_KEY_COOLING_OFF_MS - KEY_WAIT_MS).toBeLessThanOrEqual(HOUR);
  });
  it("the first list of a company counts as it comes, once; another company's keys are no help, and an id keeps its public key", async () => {
    const g = gateway(), a = new FakeAuthenticator(), b = new FakeAuthenticator(), c = new FakeAuthenticator();
    expect(await g.pay(0, a)).toBeNull();
    expect(await g.learn(0, key(a), key(b))).toBeNull();
    expect(await g.pay(0, b)).toBeNull();
    expect(await g.learn(1, key(a), key(c))).toBeNull();
    expect(await g.pay(1, c)).toMatch(/new to the gateway/);
    // The other company has keys of its own; ours, and ours vouching, is a stranger there.
    const other = new FakeAuthenticator();
    expect(await learnKeys({ company: "t_other", keys: [key(other)] }, { memory: g.memory, now: new Date(T0 + HOUR), hosts })).toBeNull();
    expect(await g.pay(1, other, {}, "t_other")).toBeNull();
    expect(await g.pay(1, a, {}, "t_other")).toMatch(/new to the gateway/);
    expect(await g.learn(2, { ...key(c), credential_id: a.credentialId })).toMatch(/another public key/);
    expect(await g.learn(2)).toMatch(/not a company's list/);
  });
  it("the hash a vouch signs is the engine's own for every kind of key", async () => {
    // Many of the first kind and of RSA: a number that begins with a zero or with its highest bit set is written another way.
    const rsa = (bits: number, publicExponent: number): string => {
      const j = generateKeyPairSync("rsa", { modulusLength: bits, publicExponent }).publicKey.export({ format: "jwk" });
      return Buffer.from(isoCBOR.encode(new Map<number, string | number | Uint8Array>([[1, 3], [3, -257], [-1, new Uint8Array(Buffer.from(j.n!, "base64url"))], [-2, new Uint8Array(Buffer.from(j.e!, "base64url"))]]) as never)).toString("base64url");
    };
    for (const cose of [...Array.from({ length: 20 }, () => cosePublicKeyOf(new FakeAuthenticator())), rsa(1024, 3), rsa(2048, 65537), ...([-48, -49, -50] as const).map((alg) => Buffer.from(new PqAuthenticator(alg).coseKey()).toString("base64url"))]) expect(await spkiOf(cose)).toBe(spkiSha256OfCose(cose));
  });
});

describe("the most that leaves in a day, signed or not", () => {
  it("stops at the company's sum with a valid signature; the same request_id counts once; the next day starts anew", async () => {
    const g = gateway(), cfo = new FakeAuthenticator();
    const half = { amount: (GATEWAY_COMPANY_DAY / 200).toFixed(2) };
    for (const n of [1, 1, 2, 2, 1]) expect(await g.pay(0, cfo, { ...half, n })).toBeNull();
    expect(await g.pay(1, cfo, { amount: "0.01", n: 3 })).toMatch(/this company moves through the gateway in a day/);
    expect(await g.pay(1, new FakeAuthenticator(), { amount: "0.01", n: 4 }, "t_other")).toBeNull();
    expect(await g.pay(14, cfo, { amount: "0.01", n: 3 })).toBeNull(); // past midnight UTC
  });
  it("stops at the sum of all companies, whatever company a call names", async () => {
    const g = gateway(), full = (GATEWAY_COMPANY_DAY / 100).toFixed(2), last: (string | null)[] = [];
    for (let n = 1; n <= GATEWAY_ALL_DAY / GATEWAY_COMPANY_DAY + 1; n++) last.push(await g.pay(0, new FakeAuthenticator(), { amount: full, n }, `t_${n}`));
    expect(last.slice(0, -1).every((x) => x === null)).toBe(true);
    expect(last.at(-1)).toMatch(/the most the gateway moves in a day/);
  });
  it("over it nothing reaches the bank", async () => {
    const sent: string[] = [], memory = withOld(new ProofLedger(sqlOf()), undefined), t = bill(1, { amount: "20000.01" });
    const desk = new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: "id", AWX_ACT_API_KEY: "key", AWX_GATEWAY_WRITE: "on" }, { hosts, memory, now: () => T0, fetchImpl: (async (u: string) => { sent.push(u); return Response.json({ token: "t" }); }) as unknown as typeof fetch });
    expect(await desk.call({ ...transfer(t), proof: signedProof(t) })).toMatchObject({ ok: false, code: "gateway_unproven", refused: expect.stringMatching(/in a day is reached/) });
    expect(sent).toEqual([]);
  });
  it("is never under what the engine's own caps can be set to, so it stops nothing the engine may allow", () => {
    expect([NUMBERS.awx_act_company_cents_day!.ceiling, NUMBERS.awx_act_global_cents_day!.ceiling]).toEqual([GATEWAY_COMPANY_DAY, GATEWAY_ALL_DAY]);
    expect(hundredths("1.234", "EUR")).toBe(Infinity);
  });
});

describe("the engine makes its keys known", () => {
  const ledger = () => {
    const db = openDb(":memory:");
    const add = (a: FakeAuthenticator, n: number, by?: FakeAuthenticator) => {
      db.prepare("INSERT INTO passkeys (credential_id, public_key, counter, transports, rp_id, origin, label, aaguid, registration_json, enrolled_at, status) VALUES (?, ?, 0, NULL, ?, ?, ?, NULL, '{}', ?, 'ACTIVE')").run(a.credentialId, cosePublicKeyOf(a), TEST_RP, TEST_ORIGIN, `key ${n}`, `2026-12-2${n}T10:00:00.000Z`);
      if (by) { db.exec(PASSKEY_VOUCHES); db.prepare("INSERT INTO engine_passkey_vouches (credential_id, by, assertion_json) VALUES (?, ?, ?)").run(a.credentialId, by.credentialId, JSON.stringify(vouchFor(a, by)!.assertion)); }
    };
    return { db, add };
  };
  it("before a signed money call, each key once, with the signature that let it in: the gateway then takes that key at once", async () => {
    const { db, add } = ledger(), g = gateway(), cfo = new FakeAuthenticator(), second = new FakeAuthenticator(), heard: string[][] = [];
    const port: GatewayPort = { call: async () => ({ ok: true, status: 200, json: {} }), keys: async (a) => { heard.push(a.keys.map((k) => `${k.credential_id}${k.vouch ? " vouched" : ""}`)); return learnKeys(a, { memory: g.memory, now: new Date(T0), hosts }); } };
    const told = gatewayWithRecord(port, db, COMPANY)!, pay = () => told.call({ ...transfer(bill()), proof: signedProof(bill(), cfo) });
    add(cfo, 1);
    // Not before its first money call: a company that pays nothing through the gateway tells it nothing.
    await tellKeys(db, COMPANY, port, false);
    await told.call({ method: "GET", path: "/balances/current" });
    expect(heard).toEqual([]);
    await pay(); await pay();
    add(second, 2, cfo);
    await tellKeys(db, COMPANY, port, false);
    expect(heard).toEqual([[cfo.credentialId], [`${second.credentialId} vouched`]]);
    expect(await g.pay(0, second)).toBeNull();
  });
  it("a gateway that knows less than the engine's note says is told anew, once, and the payment goes on", async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, add } = ledger(), cfo = new FakeAuthenticator(), second = new FakeAuthenticator(), stranger = new FakeAuthenticator(), here = gateway(), back = gateway();
    add(cfo, 1); add(second, 2, cfo);
    const port = (g: typeof here): GatewayPort => ({ keys: (a) => learnKeys(a, { memory: g.memory, now: new Date(T0 + HOUR), hosts }), record: async () => null,
      call: async (r) => { const no = await proofRefusal(r, r.proof!, { memory: g.memory, now: new Date(T0 + HOUR), hosts, batchAtBank: async () => ({ items: [] }) }); return no ? { ok: false, status: 403, code: "gateway_unproven", trace_id: null, refused: no } : { ok: true, status: 200, json: {} }; } });
    const pay = (g: typeof here, by: FakeAuthenticator, n: number) => gatewayWithRecord(port(g), db, COMPANY)!.call({ ...transfer(bill(n)), proof: signedProof(bill(n), by) });
    expect(await pay(here, second, 1)).toMatchObject({ ok: true });
    // The one it moved back to heard of the CFO only; the engine's note says that both were told.
    expect(await back.learn(0, key(cfo))).toBeNull();
    expect(await pay(back, second, 2)).toMatchObject({ ok: true });
    // A key that is not this company's stays refused, however often it is told.
    expect(await pay(back, stranger, 3)).toMatchObject({ ok: false, refused: expect.stringMatching(/new to the gateway/) });
    vi.restoreAllMocks();
  });
  it("an engine put back to before its first call tells a new key at once when the gateway knows the company", async () => {
    const { db, add } = ledger(), next = new FakeAuthenticator(), heard: number[] = [];
    add(next, 1);
    const port = (kept: number | null): GatewayPort => ({ call: async () => ({ ok: true, status: 200, json: {} }), keys: async (a) => { heard.push(a.keys.length); return null; }, record: async () => kept });
    await tellKeys(db, COMPANY, port(null), false);
    expect(heard).toEqual([]);
    await tellKeys(db, COMPANY, port(12), false);
    expect(heard).toEqual([1]);
  });
  it("a gateway that does not answer, or refuses the list, stops no call and is told again the next time", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { db, add } = ledger(), cfo = new FakeAuthenticator();
    add(cfo, 1);
    let asked = 0, paid = 0;
    const port: GatewayPort = { call: async () => { paid++; return { ok: true, status: 200, json: {} }; }, keys: async () => { if (++asked === 1) throw new Error("no answer"); return asked === 2 ? "no" : null; } };
    const told = gatewayWithRecord(port, db, COMPANY)!;
    for (let i = 0; i < 4; i++) await told.call({ ...transfer(bill()), proof: signedProof(bill(), cfo) });
    expect([asked, paid]).toEqual([3, 4]);
    expect(gatewayWithRecord(null, db, COMPANY)).toBeNull();
    vi.restoreAllMocks();
  });
});
