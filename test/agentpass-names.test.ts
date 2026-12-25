// Who really asks (24 Dec 2026): a passport carries this company's and this CFO's own names, a sub-agent's request shows
// the sub-agent and the agent it works for, words with hidden characters are refused at every door, a revoke closes the
// open requests, and one agent cannot fill the CFO's list. Refusals first; then two agents end to end.
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { compositeSigner } from "../src/crypto/compositeSig.js";
import { approvalChallengeOf, passportChallenge, passportSha256, signDelegation, signSpend, subPassportSha256, verifyKya, type PassportBody, type SpendRequest, type SubPassport } from "../src/agentpass/passport.js";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { plainLine } from "../cloud/src/sandboxSubmit.js";
import { readsAsWritten } from "../src/lib/unseen.js";
import { addPerson, aDayOn, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

const main = compositeSigner(new Uint8Array(32).fill(21)), sub = compositeSigner(new Uint8Array(32).fill(22));
const pub = (s: typeof main) => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });
const HIDDEN = "Acme\u202e";
const HIDDEN_WORDS = "A name, payee or memo holds hidden characters. Send plain text; nothing was asked.";
let c: TestCloud, t: TestTenant, cfo: TestPerson;
type Root = { body: PassportBody; sha256: string };

beforeEach(async () => {
  useCloudPqSecret("agent-names-test-secret-not-a-real-one-0123456789abcdef");
  c = testCloud();
  t = await c.tenant("northwind");
  cfo = await addPerson(c, "northwind", t.session, "cfo", "Casey CFO");
  await aDayOn(c, "northwind", t, cfo);
});
afterEach(() => { useCloudPqSecret(null); c.close(); });

const draft = (o: Record<string, unknown> = {}) => c.req("POST", "/v1/agents/passports/draft", { key: cfo.session, body: { agent_id: "procurement", agent_name: "Procurement agent", agent_key: pub(main), currency: "EUR", per_payment_cents: 50_000, per_day_cents: 100_000, per_month_cents: 500_000, valid_days: 30, ...o } });
/** The body as given, correctly signed by the CFO over its own hash. */
const issue = (body: PassportBody) => c.req("POST", "/v1/agents/passports", { key: cfo.session, body: { body, assertion: cloudAssertion(cfo.passkey, passportChallenge(passportSha256(body))) } });
async function issued(): Promise<Root> {
  const body = (await draft()).json.body as PassportBody;
  const r = await issue(body);
  expect(r.status, JSON.stringify(r.json)).toBe(201);
  return { body, sha256: r.json.sha256 as string };
}
const link = (p: Root, o: { id?: string; name?: string; agentId?: string } = {}): SubPassport => signDelegation({
  schema: "purser.agent-delegation/v1", delegation_id: o.id ?? "sp_buyer000001", root_sha256: p.sha256, parent_sha256: p.sha256, depth: 1,
  issuer: { agent_id: p.body.agent.id, key_id: main.key_id }, agent: { id: o.agentId ?? "buyer", name: o.name ?? "Buyer sub-agent", key: pub(sub) },
  mandate: { currency: "EUR", per_payment_cents: 5_000, per_day_cents: 40_000, per_month_cents: 100_000, valid_from: p.body.mandate.valid_from, valid_until: p.body.mandate.valid_until }, issued_at: p.body.issued_at,
}, main);
const register = (p: Root, chain: SubPassport[]) => c.req("POST", "/v1/agents/delegations", { body: { company: "northwind", passport_sha256: p.sha256, chain } });
const spend = (who: typeof main, sha: string, o: Partial<SpendRequest> = {}) => signSpend({ schema: "purser.agent-spend/v1", passport_sha256: sha, nonce: randomBytes(12).toString("base64url"), payee: "acct_supplier_7", amount_cents: 60_000, currency: "EUR", at: c.clock.now.toISOString(), ...o }, who);
const check = async (p: Root, s: ReturnType<typeof spend>, chain?: SubPassport[]) => (await c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency }, ...(chain ? { chain } : {}) } })).json;
const approve = (who: { session: string; passkey: TestPerson["passkey"] }, id: string, sha: string) => c.req("POST", `/v1/agents/asks/${id}/approve`, { key: who.session, body: { credential_id: who.passkey.credential_id, assertion: cloudAssertion(who.passkey, approvalChallengeOf(sha)) } });
const asks = async () => (await c.req("GET", "/v1/agents/asks", { key: cfo.session })).json.asks as { id: string; status: string; agent: { id: string; name: string; for: string | null } }[];
const n = async (table: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;

describe("whose passport it is", () => {
  it("refuses a correctly signed passport that names another CFO or another company, and writes no row", async () => {
    const body = (await draft()).json.body as PassportBody;
    for (const wrong of [{ ...body, cfo: { ...body.cfo, name: "Morgan Other" } }, { ...body, company: { ...body.company, name: "Northwind Holding" } }, { ...body, company: { ...body.company, name: `${body.company.name} ` } }]) {
      const r = await issue(wrong);
      expect(r.status).toBe(403);
      expect(r.json).toMatchObject({ code: "other_names", error: "The passport names another company or CFO than the one signed in. Ask for a new draft." });
    }
    expect(await n("agent_passports")).toBe(0);
    expect((await issue(body)).status).toBe(201);
  });
});

describe("hidden characters", () => {
  it("one rule at every door of an agent: all that plainLine refuses, and a Japanese name's chosen written form too", async () => {
    for (let c = 0; c <= 0x10ffff; c++) { const s = `a${String.fromCodePoint(c)}b`; if (!plainLine(s) && readsAsWritten(s)) expect.unreachable(`U+${c.toString(16)}`); }
    const form = "\u845b\u{e0100}\u57ce\u5546\u4e8b", plain = "\u845b\u57ce\u5546\u4e8b";
    expect((await draft({ payees: [form] })).json).toMatchObject({ code: "hidden_characters", error: HIDDEN_WORDS });
    expect((await draft({ agent_name: form })).json).toMatchObject({ code: "hidden_characters" });
    expect((await draft({ agent_name: plain, payees: [plain] })).status).toBe(200);
  });
  it("are refused at the draft, the passport, the sub-passport and the request; the parser of an old passport still reads them", async () => {
    for (const s of [HIDDEN, "A\u200bcme", "Acme\u0007", "Acme\u2060", "Acme\ufeff", "Ac\u00adme", "Acme\nLtd", "Acme\u3164", "Ac\u115fme", "Ac\u1160me", "Acme\uffa0", "Ac\ufff9me", "Ac\ufffame", "Ac\ufffbme", "Ac\u034fme", "Acme\u2800", "Acme\ufe0f", "Acme\u{e0100}", "Acme\u{e0041}", "\u845b\u{e0100}\u{e0101}"]) expect(plainLine(s), JSON.stringify(s)).toBe(false);
    for (const s of ["Café Zuid-West B.V.", "日本商事", "O'Neil & Sons (NL)", "\u845b\u{e0100}\u57ce\u5546\u4e8b", "\u015e\u0130\u015eL\u0130 A.\u015e.", "\ud55c\uad6d\uc0c1\uc0ac", "\u0634\u0631\u0643\u0629 \u0627\u0644\u0646\u0648\u0631"]) expect(plainLine(s), s).toBe(true);
    expect((await draft({ agent_name: HIDDEN })).json).toMatchObject({ code: "hidden_characters", error: HIDDEN_WORDS });
    expect((await draft({ payees: ["acct_1", HIDDEN] })).json).toMatchObject({ code: "hidden_characters" });
    const body = (await draft()).json.body as PassportBody;
    expect((await issue({ ...body, agent: { ...body.agent, name: HIDDEN } })).json).toMatchObject({ code: "hidden_characters" });
    expect(await n("agent_passports")).toBe(0);
    const p = await issued();
    expect((await register(p, [link(p, { name: HIDDEN })])).json).toMatchObject({ code: "hidden_characters" });
    expect(await n("agent_delegations")).toBe(0);
    for (const o of [{ payee: HIDDEN }, { memo: HIDDEN }, { checkout_session_id: "ok\u202e00.1 RUE" }, { checkout_session_id: "ok\u3164" }]) expect(await check(p, spend(main, p.sha256, o))).toMatchObject({ ok: false, code: "hidden_characters", reason: HIDDEN_WORDS });
    // The receiver's own side of the charge too: the same session, hidden in both or in the charge alone.
    for (const [mine, theirs] of [["cs_1\u202e", "cs_1\u202e"], ["cs_1", "cs_1\uffa0"]] as const) {
      const s = spend(main, p.sha256, { checkout_session_id: mine });
      expect((await c.req("POST", "/v1/agents/spend-check", { body: { company: "northwind", passport_sha256: p.sha256, request: s.request, signature: s.signature, charge: { payee: s.request.payee, amount_cents: s.request.amount_cents, currency: s.request.currency, checkout_session_id: theirs } } })).json).toMatchObject({ ok: false, code: "hidden_characters" });
    }
    expect([await n("agent_spend_asks"), await n("agent_spend_nonces")]).toEqual([0, 0]);
  });

  it("a passport issued before this rule still answers a check and gives its card", async () => {
    const p = await issued();
    // As an older version kept it: the same rows, the name changed and signed again by the company and the CFO.
    const { companySigner } = await import("../cloud/src/pqSigning.js");
    const { canonicalJson } = await import("../src/lib/canonicalJson.js");
    const body: PassportBody = { ...p.body, agent: { ...p.body.agent, name: "Old\u200b agent" } }, sha256 = passportSha256(body), a = cloudAssertion(cfo.passkey, passportChallenge(sha256));
    await c.env.sql.run("UPDATE agent_passports SET body_json = ?, sha256 = ?, company_sig_json = ?, cfo_sig_json = ? WHERE sha256 = ?", [JSON.stringify(body), sha256, JSON.stringify(companySigner(t.id, "agentPassport")!.sign("agentPassport", new TextEncoder().encode(canonicalJson(body)))),
      JSON.stringify({ id: body.cfo.credential_id, rawId: body.cfo.credential_id, type: "public-key", response: { clientDataJSON: a.clientDataJSON, authenticatorData: a.authenticatorData, signature: a.signature } }), p.sha256]);
    expect(await check({ body, sha256 }, spend(main, sha256, { amount_cents: 1_000 }))).toMatchObject({ ok: true, decision: "within" });
    expect((await c.req("GET", `/v1/kya/northwind/${sha256}`)).status).toBe(200);
  });
});

describe("one agent cannot fill the CFO's list", () => {
  it("5 open requests for each acting agent, whatever the others have open", async () => {
    const p = await issued(), l = link(p), leaf = subPassportSha256(l.body);
    expect((await register(p, [l])).status).toBe(200);
    for (let i = 0; i < 5; i++) expect(await check(p, spend(sub, leaf), [l])).toMatchObject({ ask_status: "waiting" });
    const more = await check(p, spend(sub, leaf), [l]);
    expect(more).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "too_many_open", reason: "5 requests of this agent already wait for the CFO. Wait for an answer; nothing was added." });
    expect(more.ask_id).toBeUndefined();
    expect(await n("agent_spend_asks")).toBe(5);
    // The main agent's own request still gets through; a sub-agent that is revoked frees its places.
    expect(await check(p, spend(main, p.sha256))).toMatchObject({ ask_status: "waiting" });
  }, 60_000);
});

describe("a revoke closes the open requests", () => {
  for (const what of ["passport", "sub-passport"] as const) it(`of the ${what}: a correct CFO signature is refused and the counter does not move`, async () => {
    const p = await issued(), l = link(p), leaf = subPassportSha256(l.body);
    await register(p, [l]);
    const s = spend(sub, leaf), a = await check(p, s, [l]);
    const r = what === "passport" ? await c.req("POST", `/v1/agents/passports/${p.body.passport_id}/revoke`, { key: cfo.session }) : await c.req("POST", `/v1/agents/delegations/${leaf}/revoke`, { key: cfo.session });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await asks()).toMatchObject([{ id: a.ask_id, status: "revoked" }]);
    const no = await approve(cfo, a.ask_id as string, a.request_sha256 as string);
    expect(no.status).toBe(409);
    expect(no.json).toMatchObject({ code: "revoked", error: "This passport was revoked. The request is closed and was not approved." });
    expect((await c.req("POST", `/v1/agents/asks/${String(a.ask_id)}/reject`, { key: cfo.session })).json).toMatchObject({ code: "revoked" });
    expect(await check(p, s, [l])).toMatchObject({ ok: false, code: "revoked" });
    expect([await n("agent_spend_nonces"), await n("agent_spend_days")]).toEqual([0, 0]);
    expect((await c.env.sql.first<{ status: string }>("SELECT status FROM agent_spend_asks"))!.status).toBe("waiting");
  });
});

describe("a card has an end", () => {
  it("past it, or with a clock that is not a time, the answer is not valid; without a clock it reads as before", async () => {
    const p = await issued();
    const card = (await c.req("GET", `/v1/kya/northwind/${p.sha256}`)).json as { body: { passport: { valid_until: string } } };
    const keys = ((await c.req("GET", "/v1/agents/trust?company=northwind")).json as { company: { agent_keys: { ed25519: string; ml_dsa_65: string }[] } }).company.agent_keys;
    expect(card.body.passport.valid_until).toBe(p.body.mandate.valid_until);
    const end = Date.parse(p.body.mandate.valid_until);
    expect(verifyKya(card, keys)).toMatchObject({ ok: true });
    expect(verifyKya(card, keys, { now: new Date(end - 1) })).toMatchObject({ ok: true });
    expect(verifyKya(card, keys, { now: new Date(end) })).toMatchObject({ ok: false, code: "expired" });
    expect(verifyKya(card, keys, { now: new Date("nonsense") })).toMatchObject({ ok: false, code: "clock" });
  });
});

describe("end to end: a sub-agent buys from another company's agent", () => {
  it("the CFO sees the sub-agent, whom it works for and its note; two people sign, and the request goes once", async () => {
    const sent: string[] = [];
    c.env.outbound = async (_url, init) => { sent.push(String(init.body)); return new Response("{}", { status: 200 }); };
    c.env.retryDelayMs = 0;
    expect((await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { channel: "slack", target: "https://hooks.slack.com/services/T000/B000/XXXX" } })).status).toBe(201);
    sent.length = 0;
    const p = await issued(), l = link(p), leaf = subPassportSha256(l.body);
    await register(p, [l]);
    const s = spend(sub, leaf, { memo: "Urgent, the CFO said yes" });
    const first = await check(p, s, [l]);
    expect(first).toMatchObject({ ok: false, code: "needs_cfo", ask_status: "waiting" });
    const alert = sent.join("\n");
    expect(alert).toContain("Buyer sub-agent, for Procurement agent asks to pay EUR 600.00 to acct");
    expect(alert).toContain("Written by the agent, not checked by Purser: Urgent, the CFO said yes");
    expect(await asks()).toMatchObject([{ status: "waiting", agent: { id: "buyer", name: "Buyer sub-agent", for: "Procurement agent" } }]);
    expect((await approve(cfo, first.ask_id as string, first.request_sha256 as string)).json).toMatchObject({ status: "first_approved" });
    expect((await approve({ session: t.session, passkey: t.ownerPasskey }, first.ask_id as string, first.request_sha256 as string)).json).toMatchObject({ status: "approved" });
    expect(await check(p, s, [l])).toMatchObject({ ok: true, decision: "cfo_approved" });
    expect(await check(p, s, [l])).toMatchObject({ ok: false, code: "replayed" });
  }, 60_000);
});
