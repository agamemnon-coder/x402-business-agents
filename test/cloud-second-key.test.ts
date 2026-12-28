// A second key for high-risk payments in Purser Cloud's engine (cloud/src/engine/routes.ts, src/policy/secondKey.ts),
// end to end through the cloud's routes, with two software authenticators: the CFO's platform passkey (Face ID) and a
// cross-platform security key. Test money, the stand-in bank; nothing reaches the network.
// It holds: the security key is registered beside the passkey (a platform credential is refused as one); the CFO's
// rule is a policy change the CFO approves with Face ID, and nothing changes before that; a high-risk invoice payment
// then shows why it is high-risk, waits on Face ID alone with the page's sentence, and pays once the security key
// signs the same terms; a security key alone approves nothing.
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { APPROVAL_ANSWER_JS } from "../cloud/src/approvalAnswer.js";
import { TIMING_JS } from "../cloud/src/consoleSignCard.js";
import { KEY_STEP_JS } from "../cloud/src/keyStep.js";
import type { DB } from "../src/db/open.js";
import { setSetting } from "../src/world/settings.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, signIn, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; kind: string; status: string; terms_sha256: string; challenge: string; second_key?: { reasons: string[]; message: string; security_keys: string[]; signed: { passkey: boolean; security_key: boolean }; people?: { passkey: string | null; security_key: boolean }[] } }
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const yubi = new FakeAuthenticator("cross-platform");
const signed = (a: FakeAuthenticator, p: Proposal) => a.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter });
const approve = (p: Proposal, a: FakeAuthenticator) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: signed(a, p) } });
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;

/** One press as both pages do it: read again (the pages' own text), and only when nothing changed the prompt. `drawn`: what the page shows. */
async function press<T>(lang: "en" | "nl", drawn: Proposal, read: () => Promise<Proposal>, prompt: () => Promise<T>): Promise<{ said: string } | { signed: T }> {
  class Expired extends Error {}
  const m = MESSAGES[lang] as Record<string, string>;
  const { timingChanged, changedWords } = new Function("t", "Expired", `${TIMING_JS}return {timingChanged,changedWords}`)((k: string, v: { n?: string } = {}) => m[k]!.replace("{n}", v.n ?? ""), Expired) as { timingChanged(p: Proposal, read: () => Promise<Proposal>): Promise<Proposal | null>; changedWords(p: Proposal, q: Proposal, eng: object): string };
  try { const q = await timingChanged(drawn, read); if (q) return { said: changedWords(drawn, q, {}) }; } catch (e) { return { said: (e as Error).message }; }
  return { signed: await prompt() };
}
const noAnswer = async (): Promise<never> => { throw new TypeError("Failed to fetch"); };

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  expect((await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } })).status).toBe(200);
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterAll(() => c.close());

describe("a second key for high-risk payments, in Purser Cloud's engine", () => {
  it("registers a security key beside the passkey, and refuses a platform credential as one", async () => {
    const s = await c.req("POST", "/v1/engine/security-key/start", { key: A.session });
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    expect(s.json.exclude).toEqual([phone.credentialId]);
    const wrong = await c.req("POST", "/v1/engine/security-key/finish", { key: A.session, body: { credential: new FakeAuthenticator("platform").register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect(wrong.status).toBe(409);
    expect(wrong.json.error).toMatch(/not a security key/);
    const ok = await c.req("POST", "/v1/engine/security-key/finish", { key: A.session, body: { credential: yubi.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
    expect(ok.json).toEqual({ credential_id: yubi.credentialId });
    // A key is not a person: it registers no security key.
    expect((await c.req("POST", "/v1/engine/security-key/start", { key: A.key })).status).toBe(403);
  });

  it("switches the rule on only with the CFO's Face ID on the policy change", async () => {
    // The form that changes the rule is drawn from the rule in force.
    const rule = async () => (await c.req("GET", "/v1/engine", { key: A.session })).json.second_key_rule;
    const OFF = { "approval.second_key_eur": "", "approval.second_key_new_payee": "off", "approval.second_key_bank_changed": "off", "approval.second_key_new_country": "off" };
    expect(await rule()).toEqual(OFF);
    // A caller that sends every trigger as it stands: only what changes is proposed.
    const r = await c.req("POST", "/v1/engine/policy/second-key", { key: A.session, body: { changes: [{ key: "approval.second_key_eur", to: "1000.00" }, { key: "approval.second_key_new_payee", to: "off" }, { key: "approval.second_key_bank_changed", to: "off" }, { key: "approval.second_key_new_country", to: "off" }] } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const change = r.json.proposal as Proposal;
    expect(change).toMatchObject({ kind: "policy_change", status: "PENDING_APPROVAL" });
    expect((await c.req("POST", "/v1/engine/policy/second-key", { key: A.session, body: { changes: [{ key: "approval.four_eyes_eur", to: "" }] } })).status).toBe(409);
    expect(await rule(), "proposed is not in force").toEqual(OFF);
    expect((await approve(change, phone)).json).toMatchObject({ status: "approved" });
    expect(await rule()).toEqual({ ...OFF, "approval.second_key_eur": "1000.00" });
    expect((await proposal(change.id)).status).toBe("EXECUTED");
  });

  it("holds a high-risk payment on Face ID alone, says why, and pays once the security key signs the same terms", async () => {
    expect((await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: b64(await pdfOf(EN)) } })).status).toBe(200);
    const p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session })).json.proposal as Proposal;
    expect(p.second_key).toEqual({ reasons: ["amount at or above EUR 1000.00"], message: "High-risk: amount at or above EUR 1000.00. It needs your Face ID and your security key.", security_keys: [yubi.credentialId], signed: { passkey: false, security_key: false } });
    const drawn = await proposal(p.id);
    const first = await approve(p, phone);
    expect(first.json).toMatchObject({ status: "second_key", message: "High-risk: amount at or above EUR 1000.00. Touch your security key.", settled: null });
    expect((await proposal(p.id)).status).toBe("PENDING_APPROVAL");
    expect((await proposal(p.id)).second_key!.signed).toEqual({ passkey: true, security_key: false });
    // Whose it is, by the passkey itself: the pages say "your security key" to that person only (cloud/src/consolePayment.ts keyStep).
    expect((await proposal(p.id)).second_key!.people).toEqual([{ passkey: phone.credentialId, security_key: false, passkeys: [phone.credentialId], message: "High-risk: amount at or above EUR 1000.00. Touch your security key." }]);
    // That answer never reached the page: it still shows the payment as before. Pressed again while it cannot be read, no
    // prompt opens, and the page speaks of this press only: her Face ID is stored, so "nothing is signed" would be untrue.
    const { sendApproval } = new Function(`${APPROVAL_ANSWER_JS}return {sendApproval}`)() as { sendApproval(a: object): Promise<{ why: string; state: string }> };
    expect(await sendApproval({ send: noAnswer, read: noAnswer, wait: async () => undefined, quiet: () => false, checking: () => undefined })).toMatchObject({ why: "lost", state: "unknown" });
    let prompts = 0; const key = () => { prompts++; return approve(p, yubi); };
    for (const [lang, words] of [["en", /^This press signed nothing\. .*try again\.$/], ["nl", /^Met deze druk is niets getekend\. .*probeer het opnieuw\.$/]] as const) {
      const r = await press(lang, drawn, noAnswer, key); expect(r).toEqual({ said: expect.stringMatching(words) });
      expect(JSON.stringify(r)).not.toMatch(/Nothing is signed|Er is (nog )?niets getekend/);
    }
    expect(prompts).toBe(0);
    // Read again, one key in is no change of what is signed: the security key gets its prompt.
    const pressed = await press("en", drawn, () => proposal(p.id), key); expect(prompts).toBe(1);
    const second = (pressed as { signed: Awaited<ReturnType<typeof approve>> }).signed;
    expect(second.json).toMatchObject({ status: "approved" });
    expect(["EXECUTED", "EXECUTING"]).toContain((await proposal(p.id)).status);
    expect(((await proposal(p.id)) as unknown as { signed_note?: unknown }).signed_note).toMatchObject({ signatures: ["passkey", "security_key"] });
    expect(challengeFor(p.terms_sha256)).toBe(p.challenge);
  });
});

describe("two people's keys on one high-risk payment: each reads what is left for themselves", () => {
  it("a security key first leaves Face ID; a colleague with both keys in leaves this person's own security key", async () => {
    let ledger: DB | null = null;
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    const c2 = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } });
    vi.setSystemTime(c2.clock.now);
    try {
      const t = await c2.tenant("two-signers"), anna = await addPerson(c2, "two-signers", t.session, "cfo", "Anna"), carla = await addPerson(c2, "two-signers", t.session, "cfo", "Carla");
      const a = { phone: new FakeAuthenticator("platform"), key: new FakeAuthenticator("cross-platform") }, b = { phone: new FakeAuthenticator("platform"), key: new FakeAuthenticator("cross-platform") };
      let sa = anna.session, sb = carla.session, n = 100;
      const by = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++n });
      const again = async () => { sa = await signIn(c2, "two-signers", anna.passkey); sb = await signIn(c2, "two-signers", carla.passkey); };
      const enrol = async (session: string, k: FakeAuthenticator, voucher?: FakeAuthenticator) => {
        const s = await c2.req("POST", "/v1/engine/passkey/start", { key: session }), credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
        const r = await c2.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
        return voucher ? c2.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: by(voucher, (r.json.endorse as { challenge: string }).challenge) } }) : r;
      };
      const own = await enrol(sa, a.phone);
      expect(own.status, JSON.stringify(own.json)).toBe(200);
      // With a second CFO there from the start, the first approval key waits too: that CFO is told and may say no.
      expect(own.json.cooling_until).toBeTruthy();
      c2.clock.now = new Date(c2.clock.now.getTime() + 73 * 3_600_000); vi.setSystemTime(c2.clock.now);
      await again();
      const second = await enrol(sb, b.phone, a.phone);
      expect(second.status, JSON.stringify(second.json)).toBe(200);
      c2.clock.now = new Date(c2.clock.now.getTime() + 73 * 3_600_000); vi.setSystemTime(c2.clock.now); // Carla's new key is past its cooling-off
      await again();
      for (const [s, k] of [[sa, a.key], [sb, b.key]] as const) {
        const x = await c2.req("POST", "/v1/engine/security-key/start", { key: s });
        expect((await c2.req("POST", "/v1/engine/security-key/finish", { key: s, body: { credential: k.register({ challenge: x.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
      }
      // The rules as the CFO's signed policy change leaves them: above EUR 1,000 two keys of each person, and two people.
      setSetting(ledger!, "human", "approval.second_key_eur", "1000.00", c2.clock.now); setSetting(ledger!, "human", "approval.four_eyes_eur", "1000.00", c2.clock.now);
      const owner = await signIn(c2, "two-signers", t.ownerPasskey);
      expect((await c2.req("POST", "/v1/engine/documents", { key: owner, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: b64(await pdfOf(EN)) } })).status).toBe(200);
      const paid = await c2.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: owner }), p = paid.json.proposal as Proposal;
      expect(p, JSON.stringify(paid.json)).toBeTruthy();
      // Said before the first signature (27 Dec 2026): a page can tell its reader that theirs alone is not enough.
      expect((p as { needs_two?: true }).needs_two).toBe(true);
      const sign2 = async (s: string, k: FakeAuthenticator) => (await c2.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.terms_sha256, credential: by(k, p.challenge) } })).json;
      const read = async () => ((await c2.req("GET", `/v1/engine/proposals/${p.id}`, { key: sa })).json.proposal as Proposal).second_key as unknown as { message: string; message_new: string; people: { message: string; passkeys: string[] }[] };
      const { keyWords } = runInNewContext(`${KEY_STEP_JS};({keyWords})`, {}) as { keyWords(p: object, ids: string[]): string };
      const words = async () => { const k = await read(); return [a, b].map((x) => keyWords({ second_key: k }, [x.phone.credentialId]).replace(/^High-risk: [^.]*\.00\. /, "")); };
      expect(await sign2(sa, a.key)).toMatchObject({ status: "second_key" });
      expect(await words()).toEqual(["Approve with Face ID too.", "It needs your Face ID and your security key."]);
      expect(await sign2(sb, b.phone)).toMatchObject({ status: "second_key" });
      // Both kinds are in, one from each: added up they are nobody's two keys, and nobody is told they are done.
      expect(await words()).toEqual(["Approve with Face ID too.", "Touch your security key."]);
      expect((await read()).message).toMatch(/It needs your Face ID and your security key\.$/);
      expect(await sign2(sa, a.phone)).toMatchObject({ status: "cosigned" });
      expect(await words()).toEqual(["Your Face ID and your security key are both in.", "Touch your security key."]);
      // Anna's signature is in, and Carla's page was drawn before any of it: Carla's own still gets its prompt.
      const full = async () => (await c2.req("GET", `/v1/engine/proposals/${p.id}`, { key: sb })).json.proposal as Proposal & { cosigned_by?: string[] };
      expect((await full()).cosigned_by).toEqual([a.phone.credentialId]);
      expect(await press("en", p, full, () => sign2(sb, b.key))).toMatchObject({ signed: { status: "approved" } });
      // Signed by both now: a page still open on it opens no prompt, and does not say that nothing is signed.
      expect(await press("en", p, full, noAnswer)).toEqual({ said: MESSAGES.en["cs.eng.changed_open"] });
    } finally { c2.close(); vi.useRealTimers(); }
  }, 60_000);
});
