// Approval resilience, open item B (docs/security/approval-resilience.md, case 2): when the answer to an approval is lost,
// Purser Cloud's console never says that nothing happened. It says the answer did not arrive, reads the proposal again a
// few times (bounded) and says where the payment stands; a second tap's "already" answer is a calm status, not a red
// refusal. One implementation serves the console and this test (cloud/src/approvalAnswer.ts, as ./offboardingView.ts):
// the same text runs here against the real cloud and engine (test money, the stand-in bank, a software passkey), with the
// network failure stood in for by a send that throws as fetch() does when no answer comes.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { APPROVAL_ANSWER_JS } from "../cloud/src/approvalAnswer.js";
import { consolePage } from "../cloud/src/console.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

interface Proposal { id: string; status: string; terms_sha256: string; challenge: string }
interface Where { why?: "lost" | "already"; answer?: Record<string, unknown>; state?: string; proposal?: Proposal | null; message?: string }
interface Acts { send: () => Promise<unknown>; read: () => Promise<unknown>; wait: (ms: number) => Promise<void>; quiet: (e: unknown) => boolean; checking: (why: string) => void }
const H = new Function(`${APPROVAL_ANSWER_JS}\nreturn { answerLost, approvalState, whereNow, whereWords, sendApproval };`)() as {
  answerLost: (e: unknown) => boolean;
  approvalState: (p: unknown) => string;
  whereNow: (read: () => Promise<unknown>, wait: (ms: number) => Promise<void>, tries: number, quiet: (e: unknown) => boolean) => Promise<{ state: string; proposal: unknown }>;
  whereWords: (x: Where, t: (k: string, v?: Record<string, unknown>) => string) => { text: string; tone: string; settled: boolean };
  sendApproval: (a: Acts) => Promise<Where>;
};
const tr = (lang: "en" | "nl") => (k: string, v: Record<string, unknown> = {}) => {
  const m = MESSAGES[lang] as Record<string, string>;
  if (!(k in m)) throw new Error(`no ${lang} words for ${k}`);
  return m[k]!.replace(/\{(\w+)\}/g, (_, x: string) => String(v[x] ?? `{${x}}`));
};
const en = tr("en");
/** What fetch() throws when no answer comes (Chrome's words; Safari says "Load failed", Firefox "NetworkError …"). */
const noAnswer = () => new TypeError("Failed to fetch");

let c: TestCloud, A: TestTenant, counter = 0;
const phone = new FakeAuthenticator("platform");
const approve = (p: Proposal) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: A.session, body: { terms_sha256: p.terms_sha256, credential: phone.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: ++counter }) } });
const proposal = async (id: string) => (await c.req("GET", `/v1/engine/proposals/${id}`, { key: A.session })).json.proposal as Proposal;
async function invoiceToPay(): Promise<Proposal> {
  const up = await c.req("POST", "/v1/engine/samples/clean", { key: A.session });
  const p = await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: A.session });
  expect(p.status, JSON.stringify(p.json)).toBe(200);
  return p.json.proposal as Proposal;
}
/** The console's own actions, over the real cloud: send is the approve request, read the proposal as the engine has it. */
function acts(p: Proposal, send: () => Promise<unknown>) {
  const waited: number[] = [], told: string[] = [];
  let reads = 0;
  const a: Acts = {
    send, read: async () => { reads++; return proposal(p.id); }, wait: async (ms) => { waited.push(ms); }, quiet: () => false, checking: (why) => { told.push(why); },
  };
  return { a, waited, told, reads: () => reads };
}
const answerOf = async (r: Promise<{ status: number; json: Record<string, unknown> }>) => {
  const x = await r;
  if (x.status >= 400) throw Object.assign(new Error(String(x.json.error)), { status: x.status });
  return x.json;
};

beforeAll(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("northwind");
  const start = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  expect((await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: start.json.code, credential: phone.register({ challenge: start.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
});
afterAll(() => c.close());

describe("the console, when the answer to an approval is lost (case 2)", () => {
  it("the server approved and paid, the answer was lost: the console checks and says it went through and is paid, never 'Failed to fetch'", async () => {
    const p = await invoiceToPay();
    // The request reaches the cloud and is handled; the answer never comes back.
    const x = acts(p, async () => { await approve(p); throw noAnswer(); });
    const out = await H.sendApproval(x.a);
    expect(out).toMatchObject({ why: "lost", state: "paid" });
    expect(x.told).toEqual(["lost"]);
    expect(x.reads()).toBe(1); // paid is final: no further reads
    const w = H.whereWords(out, en);
    expect(w).toEqual({ text: `${en("cs.eng.lost_head")} ${en("cs.eng.where_paid")}`, tone: "ok", settled: true });
    expect(w.text).not.toMatch(/Failed to fetch|Nothing (was|is) approved/i);
    expect((await proposal(p.id)).status).toBe("EXECUTED");

    // A second tap: a new Face ID over the same terms. The engine answers "already"; the console says so calmly, with
    // where the payment stands, and nothing is paid again.
    const again = acts(p, () => answerOf(approve(p)));
    const second = await H.sendApproval(again.a);
    expect(second).toMatchObject({ why: "already", state: "paid" });
    expect(second.message).toMatch(/already EXECUTED/);
    const w2 = H.whereWords(second, en);
    expect(w2).toEqual({ text: `${en("cs.eng.already_head")} ${en("cs.eng.where_paid")}`, tone: "ok", settled: true });
    expect(w2.tone).not.toBe("bad");
    expect((await proposal(p.id)).status).toBe("EXECUTED");
  });

  it("a payment that failed here while the bank has it, or may have it: never that the bank did not pay, and not to pay it by hand", () => {
    const say = (again?: { state: string }) => H.whereWords({ why: "already", state: "failed", proposal: { status: "FAILED", ...(again ? { again } : {}) } } as never, en).text;
    expect(say({ state: "at_bank" })).toBe(`${en("cs.eng.already_head")} ${en("cs.eng.where_at_bank")}`);
    expect(say({ state: "unknown" })).toBe(`${en("cs.eng.already_head")} ${en("cs.eng.where_looking")}`);
    expect(say({ state: "mismatch" })).toBe(`${en("cs.eng.already_head")} ${en("cs.eng.where_check")}`);
    for (const state of ["at_bank", "unknown", "mismatch"]) expect(say({ state })).toMatch(/Do not pay it by hand/);
    expect(say()).toBe(`${en("cs.eng.already_head")} ${en("cs.eng.where_failed")}`);
  });

  it("the request never arrived: the console reads the proposal a bounded number of times, then says it still waits and that approving again is safe", async () => {
    const p = await invoiceToPay();
    const x = acts(p, async () => { throw noAnswer(); });
    const out = await H.sendApproval(x.a);
    expect(out).toMatchObject({ why: "lost", state: "waiting" });
    expect(x.reads()).toBe(4);
    expect(x.waited).toEqual([1000, 2000, 4000]);
    const w = H.whereWords(out, en);
    expect(w.settled).toBe(false); // the button comes back
    expect(w.tone).toBe("info");
    expect(w.text).toBe(`${en("cs.eng.lost_head")} ${en("cs.eng.where_waiting")}`);
    expect(w.text).toMatch(/approving again is safe/i);
    expect(w.text).toMatch(/nothing is paid twice/i);
    // Approving again works, once.
    const r = await answerOf(approve(p));
    expect(r.status).toBe("approved");
    expect((await proposal(p.id)).status).toBe("EXECUTED");
  });

  it("Purser cannot be reached to check either: it says the approval may have gone through, after a bounded number of tries", async () => {
    let reads = 0;
    const waited: number[] = [];
    const out = await H.sendApproval({ send: async () => { throw noAnswer(); }, read: async () => { reads++; throw noAnswer(); }, wait: async (ms) => { waited.push(ms); }, quiet: () => false, checking: () => undefined });
    expect(out).toMatchObject({ why: "lost", state: "unknown" });
    expect(reads).toBe(4);
    expect(waited).toEqual([1000, 2000, 4000]);
    const w = H.whereWords(out, en);
    expect(w).toMatchObject({ tone: "info", settled: false });
    expect(w.text).toMatch(/may have gone through/);
    expect(w.text).not.toMatch(/Failed to fetch/);
  });

  it("a gateway error (5xx) counts as a lost answer; a refusal, a 4xx or a session that ended does not", async () => {
    expect(H.answerLost(noAnswer())).toBe(true);
    expect(H.answerLost(Object.assign(new Error("Bad Gateway"), { status: 502 }))).toBe(true);
    expect(H.answerLost(Object.assign(new Error("no proposal"), { status: 404 }))).toBe(false);
    expect(H.answerLost(new Error("refused"))).toBe(false);
    expect(H.answerLost(null)).toBe(false);
    // A refusal answered by the engine is the engine's answer, passed on as it came.
    const refused = await H.sendApproval({ send: async () => ({ status: "refused", message: "This signature is over other terms than the ones on screen." }), read: async () => { throw new Error("not read"); }, wait: async () => undefined, quiet: () => false, checking: () => undefined });
    expect(refused).toEqual({ answer: { status: "refused", message: "This signature is over other terms than the ones on screen." } });
    // A session that ended while checking is thrown on, for the page's own handling (it signs out quietly).
    class Expired extends Error {}
    await expect(H.sendApproval({ send: async () => { throw noAnswer(); }, read: async () => { throw new Expired("signed out"); }, wait: async () => undefined, quiet: (e) => e instanceof Expired, checking: () => undefined })).rejects.toBeInstanceOf(Expired);
  });

  it("each state has its words in English and Dutch, and the console carries the helper and uses it for the approve button", () => {
    const states = ["waiting", "approved", "executing", "paid", "failed", "expired", "rejected", "closed", "unknown"];
    for (const lang of ["en", "nl"] as const) {
      for (const why of ["lost", "already"] as const) {
        for (const state of states) {
          const w = H.whereWords({ why, state, message: "P-0001 is already APPROVED", proposal: { id: "P-0001", status: "NEEDS_REAPPROVAL", terms_sha256: "", challenge: "" } }, tr(lang));
          expect(w.text).not.toMatch(/\{\w+\}|cs\.eng\./);
          expect(w.tone).not.toBe("bad");
        }
      }
    }
    expect(H.approvalState({ status: "EXECUTED" })).toBe("paid");
    expect(H.approvalState({ status: "NEEDS_REAPPROVAL" })).toBe("closed");
    expect(H.approvalState(null)).toBe("unknown");
    // Closed after it failed, or because something changed: said in words, never as a state's name (22 Dec 2026).
    for (const lang of ["en", "nl"] as const) expect(H.whereWords({ why: "lost", state: "closed", proposal: { id: "P-0001", status: "NEEDS_REAPPROVAL", terms_sha256: "", challenge: "" } }, tr(lang)).text).not.toMatch(/NEEDS_/);
    const html = consolePage("n0nce", { origin: ORIGIN, rpId: RP, mailDomain: "", engine: true });
    expect(html).toContain("async function sendApproval(");
    expect(html).toMatch(/sendApproval\(\{send:\(\)=>engineCall\('\/v1\/engine\/proposals\/'\+encodeURIComponent\(p\.id\)\+'\/approve'/);
  });
});
