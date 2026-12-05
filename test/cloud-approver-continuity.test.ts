// Approver continuity in Purser Cloud (docs/security/approver-continuity.md, 2 Dec 2026), through the cloud's routes.
//  - A person holds more than one approval key: POST /v1/engine/passkey/start { add: true } adds one beside theirs (a
//    security key for the company safe, a second device); GET /v1/engine shows each (my_passkeys).
//  - The continuity check (GET /v1/engine continuity): can approvals survive the loss of one passkey and of one person?
//    It warns with plain advice; it never blocks an approval.
//  - The veto: while a new or recovered key cools off, another owner (or an approver whose own key is past its
//    cooling-off) stops it with a fresh passkey assertion, never its own person; every owner and the webhook are told.
//  - A recovery request (open, or approved and not yet redeemed) is cancelled the same way.
import { PRIVACY_NOTICE } from "../cloud/src/privacy.js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { continuityOf, vetoRefusal, type VetoCaller } from "../cloud/src/continuity.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { signInChallengeFor } from "../src/passkey/storedSignature.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { addPerson, issueRecovery, ORIGIN, RP, stepUpHeaders, testCloud, twoRecoveryAdmins, type TestCloud } from "./support/cloud.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

const counters = new Map<string, number>();
function sign(k: FakeAuthenticator, challenge: string) {
  const n = (counters.get(k.credentialId) ?? 0) + 1;
  counters.set(k.credentialId, n);
  return k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n });
}

/** One approval key for a session; `add`: beside the person's own; `by`: the active key that vouches for it. */
async function enrol(c: TestCloud, session: string, k: FakeAuthenticator, o: { add?: boolean; by?: FakeAuthenticator } = {}) {
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: session, ...(o.add ? { body: { add: true } } : {}) });
  if (s.status !== 200) return s;
  const credential = k.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP });
  const first = await c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential } });
  if (first.status !== 409 || !o.by) return first;
  const endorse = first.json.endorse as { challenge: string };
  return c.req("POST", "/v1/engine/passkey/finish", { key: session, body: { code: s.json.code, credential, endorsement: sign(o.by, endorse.challenge) } });
}
const engine = async (c: TestCloud, session: string) => (await c.req("GET", "/v1/engine", { key: session })).json as Record<string, unknown> & {
  my_passkey: { credential_id: string } | null; my_passkeys: { credential_id: string; label: string; cooling_until: string | null }[];
  continuity: { ready: boolean; blocks: boolean; checks: Record<string, boolean>; warnings: { code: string; person?: string; message: string }[] } };
const events = async (c: TestCloud, session: string) => (await c.req("GET", "/v1/security/events", { key: session })).json.items as { kind: string; actor: string; detail: Record<string, unknown> }[];
function hooks(c: TestCloud): string[] {
  const types: string[] = [];
  c.env.outbound = async (_url, init) => { types.push((JSON.parse(String(init.body)) as { type: string }).type); return new Response("ok", { status: 200 }); };
  c.env.retryDelayMs = 0;
  return types;
}

describe("more than one approval key per person", () => {
  it("a second key is added beside the first and both are shown as the person's; the first keeps approving", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("acme");
      const phone = new FakeAuthenticator(), safe = new FakeAuthenticator("cross-platform");
      expect((await enrol(c, t.session, phone)).status).toBe(200);
      const added = await enrol(c, t.session, safe, { add: true, by: phone });
      expect(added.status, JSON.stringify(added.json)).toBe(200);
      expect(added.json).toMatchObject({ how: "endorsed", cooling_until: expect.any(String) as string });
      const st = await engine(c, t.session);
      expect(st.my_passkeys.map((k) => k.credential_id)).toEqual([phone.credentialId, safe.credentialId]);
      expect(st.my_passkeys.map((k) => k.label)).toEqual(["Owner", "Owner (key 2)"]);
      // The key the console signs with first: one past its cooling-off.
      expect(st.my_passkey).toMatchObject({ credential_id: phone.credentialId });
      // Every owner is told of the added key.
      expect((await events(c, t.session)).some((e) => e.kind === "approval_key.added" && e.detail.how === "endorsed" && e.detail.credential === safe.credentialId.slice(0, 12))).toBe(true);
      // Not past the cap of three: the fourth is refused before any ceremony.
      expect((await enrol(c, t.session, new FakeAuthenticator(), { add: true, by: phone })).status).toBe(200);
      const fourth = await c.req("POST", "/v1/engine/passkey/start", { key: t.session, body: { add: true } });
      expect(fourth.status).toBe(409);
      expect(fourth.json.error).toMatch(/already holds 3 approval keys/);
    } finally { c.close(); }
  });
});

describe("the continuity check", () => {
  it("warns about one approver with one key, in plain advice, and never blocks an approval", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("solo");
      let st = await engine(c, t.session);
      expect(st.continuity).toMatchObject({ ready: false, blocks: false });
      expect(st.continuity.warnings.map((w) => w.code)).toEqual(["no_approver", "no_key"]);
      const phone = new FakeAuthenticator();
      expect((await enrol(c, t.session, phone)).status).toBe(200);
      st = await engine(c, t.session);
      expect(st.continuity.checks).toEqual({ two_approvers: false, two_keys_each: false, no_cooling_only: true });
      const codes = st.continuity.warnings.map((w) => w.code);
      expect(codes).toEqual(["one_approver", "one_key"]);
      expect(st.continuity.warnings.find((w) => w.code === "one_key")!.message).toMatch(/security key .* company safe/);
      expect(st.continuity.warnings.find((w) => w.code === "one_approver")!.message).toMatch(/deputy approver/);
      // It warns; approving works as before.
      const up = await c.req("POST", "/v1/engine/samples/clean", { key: t.session });
      const p = (await c.req("POST", `/v1/engine/invoices/${(up.json.invoice as { id: string }).id}/pay`, { key: t.session })).json.proposal as { id: string; terms_sha256: string; challenge: string };
      const a = await c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: sign(phone, p.challenge) } });
      expect(a.json.status).toBe("approved");
    } finally { c.close(); }
  });

  it("names a person whose only approval key is still in its cooling-off", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("pair");
      const b = await addPerson(c, "pair", t.session, "owner", "Bea Owner");
      const a1 = new FakeAuthenticator(), b1 = new FakeAuthenticator();
      expect((await enrol(c, t.session, a1)).status).toBe(200);
      // Bea's first key, vouched for by the owner's: it cools off, and it is her only one.
      expect((await enrol(c, b.session, b1, { by: a1 })).status).toBe(200);
      const st = await engine(c, t.session);
      expect(st.continuity.warnings).toEqual(expect.arrayContaining([expect.objectContaining({ code: "cooling_only", person: b.id, message: expect.stringMatching(/Bea Owner's only approval key is in its cooling-off until/) as string })]));
      expect(st.continuity.checks).toEqual({ two_approvers: false, two_keys_each: false, no_cooling_only: false });
    } finally { c.close(); }
  });

  it("is ready with two approvers who each hold two keys past their cooling-off", async () => {
    const c = testCloud({ engine: true });
    try {
      // (No cooling-off here: the check reads the keys as they stand.)
      c.env.approvalKeyCoolingHours = 0;
      const t = await c.tenant("pair2");
      const b = await addPerson(c, "pair2", t.session, "owner", "Bea Owner");
      const [a1, a2, b1, b2] = [new FakeAuthenticator(), new FakeAuthenticator(), new FakeAuthenticator(), new FakeAuthenticator()];
      expect((await enrol(c, t.session, a1)).status).toBe(200);
      expect((await enrol(c, b.session, b1, { by: a1 })).status).toBe(200);
      expect((await enrol(c, t.session, a2, { add: true, by: a1 })).status).toBe(200);
      expect((await enrol(c, b.session, b2, { add: true, by: b1 })).status).toBe(200);
      const st = await engine(c, t.session);
      expect(st.continuity).toMatchObject({ ready: true, blocks: false, checks: { two_approvers: true, two_keys_each: true, no_cooling_only: true }, warnings: [] });
    } finally { c.close(); }
  });
});

describe("the continuity check's rules (continuityOf, vetoRefusal)", () => {
  const key = (person: string, n: number, cooling: string | null = null) => ({ credential_id: `${person}-${n}`, label: person, person, cooling_until: cooling });
  it("in a company with a CFO the CFOs are the approvers: an owner's keys do not make it ready", () => {
    const people = [{ id: "o", display_name: "Olga", role: "owner" }, { id: "c", display_name: "Carla", role: "cfo" }, { id: "v", display_name: "Vera", role: "viewer" }];
    const one = continuityOf(people, [key("o", 1), key("o", 2), key("c", 1), key("c", 2)], { hasCfo: true });
    expect(one.approvers.map((a) => a.person)).toEqual(["c"]);
    expect(one.checks).toEqual({ two_approvers: false, two_keys_each: true, no_cooling_only: true });
    expect(one.warnings.map((w) => w.code)).toEqual(["one_approver"]);
    expect(one.warnings[0]!.message).toMatch(/a second CFO/);
    // Without a CFO who can sign in, the owners approve.
    expect(continuityOf(people, [key("o", 1), key("o", 2)], { hasCfo: false }).warnings.map((w) => w.code)).toEqual(["one_approver"]);
  });
  it("a key in its cooling-off does not count as a key that can approve, and the warning says until when", () => {
    const people = [{ id: "a", display_name: "Ann", role: "owner" }, { id: "b", display_name: "Ben", role: "owner" }];
    const out = continuityOf(people, [key("a", 1), key("a", 2), key("b", 1, "2026-12-05T10:00:00.000Z")], { hasCfo: false });
    expect(out.ready).toBe(false);
    expect(out.warnings).toEqual([
      expect.objectContaining({ code: "one_approver", person: "a" }),
      expect.objectContaining({ code: "cooling_only", person: "b", until: "2026-12-05T10:00:00.000Z", message: expect.stringContaining("until 2026-12-05 10:00 UTC") as string }),
    ]);
  });
  it("who may stop another person's key or a recovery: an owner, or an approver whose own key is past its cooling-off; never a key or a Google sign-in", () => {
    const keys = [key("c", 1), key("d", 1, "2026-12-05T10:00:00.000Z")];
    const s = (o: Partial<VetoCaller>): VetoCaller => ({ kind: "session", user: "x", scopes: new Set(["read"]), ...o });
    expect(vetoRefusal(s({ role: "owner", scopes: new Set(["read", "admin"]) }), keys)).toBeNull();
    expect(vetoRefusal(s({ user: "c", role: "cfo", scopes: new Set(["read", "approve"]) }), keys)).toBeNull();
    // A CFO whose only key still cools off (a sock puppet, say) cannot veto the real approver.
    expect(vetoRefusal(s({ user: "d", role: "cfo", scopes: new Set(["read", "approve"]) }), keys)).toMatch(/past its cooling-off/);
    expect(vetoRefusal(s({ role: "viewer" }), keys)).not.toBeNull();
    expect(vetoRefusal(s({ role: "owner", via: "oidc" }), keys)).not.toBeNull();
    expect(vetoRefusal({ kind: "key", user: "x", role: "owner", scopes: new Set(["admin"]) }, keys)).not.toBeNull();
  });
});

describe("the veto during a key's cooling-off", () => {
  it("another owner stops a new key with a fresh passkey assertion; never its own person; every owner and the webhook are told", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("veto");
      await c.req("POST", "/v1/webhook", { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey), body: { url: "https://hooks.example.com/purser" } });
      const sent = hooks(c);
      const b = await addPerson(c, "veto", t.session, "owner", "Bea Owner");
      const viewer = await addPerson(c, "veto", t.session, "viewer", "Vera");
      const a1 = new FakeAuthenticator(), b1 = new FakeAuthenticator();
      expect((await enrol(c, t.session, a1)).status).toBe(200);
      expect((await enrol(c, b.session, b1, { by: a1 })).status).toBe(200);
      const url = `/v1/engine/passkeys/${encodeURIComponent(b1.credentialId)}/revoke`;
      // A session alone is not enough: a fresh passkey assertion (a stolen session cannot veto).
      const bare = await c.req("POST", url, { key: t.session });
      expect(bare.status).toBe(403);
      expect(bare.json.code).toBe("step_up_required");
      // Never its own person; never someone who may neither manage nor approve.
      expect((await c.req("POST", url, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) })).status).toBe(409);
      expect((await c.req("POST", url, { key: viewer.session, headers: await stepUpHeaders(c, viewer.session, viewer.passkey) })).status).toBe(403);
      // The owner's own key is not in a cooling-off: nobody vetoes it.
      expect((await c.req("POST", `/v1/engine/passkeys/${encodeURIComponent(a1.credentialId)}/revoke`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) })).status).toBe(409);
      const ok = await c.req("POST", url, { key: t.session, headers: await stepUpHeaders(c, t.session, t.ownerPasskey) });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ revoked: b1.credentialId, person: b.id, mode: "veto" });
      expect((await engine(c, b.session)).my_passkeys).toEqual([]);
      const ev = (await events(c, t.session)).find((e) => e.kind === "approval_key.vetoed");
      expect(ev).toMatchObject({ actor: t.owner, detail: { person: b.id, credential: b1.credentialId.slice(0, 12) } });
      expect(sent).toContain("security.approval_key_vetoed");
    } finally { c.close(); }
  });

  it("a person drops their own lost key while keeping a trusted one (a fresh passkey assertion)", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("lost");
      c.env.approvalKeyCoolingHours = 0;
      const phone = new FakeAuthenticator(), safe = new FakeAuthenticator();
      expect((await enrol(c, t.session, phone)).status).toBe(200);
      const h = await stepUpHeaders(c, t.session, t.ownerPasskey);
      // The last one is never dropped.
      expect((await c.req("POST", `/v1/engine/passkeys/${encodeURIComponent(phone.credentialId)}/revoke`, { key: t.session, headers: h })).status).toBe(409);
      expect((await enrol(c, t.session, safe, { add: true, by: phone })).status).toBe(200);
      const ok = await c.req("POST", `/v1/engine/passkeys/${encodeURIComponent(phone.credentialId)}/revoke`, { key: t.session, headers: h });
      expect(ok.status, JSON.stringify(ok.json)).toBe(200);
      expect(ok.json).toMatchObject({ mode: "own" });
      expect((await engine(c, t.session)).my_passkeys.map((k) => k.credential_id)).toEqual([safe.credentialId]);
      expect((await events(c, t.session)).some((e) => e.kind === "approval_key.removed" && e.detail.reason === "removed by its own person")).toBe(true);
    } finally { c.close(); }
  });

  // 2 Dec (money-path review, refused finding): the lost phone had given the Face ID half of a high-risk payment.
  it("the lost key had given the first key of a high-risk payment: the payment goes back (voided), and her security key afterwards pays nothing", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("halfsigned");
      c.env.approvalKeyCoolingHours = 0;
      expect((await c.req("POST", "/v1/company", { key: t.session, body: { language: "en" } })).status).toBe(200);
      const phone = new FakeAuthenticator(), safe = new FakeAuthenticator(), yubi = new FakeAuthenticator("cross-platform");
      expect((await enrol(c, t.session, phone)).status).toBe(200);
      expect((await enrol(c, t.session, safe, { add: true, by: phone })).status).toBe(200);
      const s = await c.req("POST", "/v1/engine/security-key/start", { key: t.session });
      expect((await c.req("POST", "/v1/engine/security-key/finish", { key: t.session, body: { credential: yubi.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).json).toEqual({ credential_id: yubi.credentialId });
      type P = { id: string; status: string; terms_sha256: string; challenge: string };
      const approve = (p: P, k: FakeAuthenticator) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: sign(k, p.challenge) } });
      const statusOf = async (id: string) => ((await c.req("GET", `/v1/engine/proposals/${id}`, { key: t.session })).json.proposal as P).status;
      const rule = (await c.req("POST", "/v1/engine/policy/second-key", { key: t.session, body: { changes: [{ key: "approval.second_key_eur", to: "1000.00" }] } })).json.proposal as P;
      expect((await approve(rule, phone)).json).toMatchObject({ status: "approved" });
      expect((await c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename: "bergtex.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } })).status).toBe(200);
      const p = (await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: t.session })).json.proposal as P;
      expect((await approve(p, phone)).json).toMatchObject({ status: "second_key" });
      const h = await stepUpHeaders(c, t.session, t.ownerPasskey);
      const out = await c.req("POST", `/v1/engine/passkeys/${encodeURIComponent(phone.credentialId)}/revoke`, { key: t.session, headers: h });
      expect(out.status, JSON.stringify(out.json)).toBe(200);
      expect(out.json).toMatchObject({ mode: "own", voided: [p.id] });
      expect(await statusOf(p.id)).toBe("NEEDS_REAPPROVAL");
      expect((await approve(p, yubi)).json.status).not.toBe("approved");
      expect(await statusOf(p.id)).toBe("NEEDS_REAPPROVAL");
    } finally { c.close(); }
  });
});

describe("cancelling a recovery from inside the company", () => {
  it("an open request: another owner cancels it with a fresh passkey assertion; the second admin can no longer approve it", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("rec");
      const b = await addPerson(c, "rec", t.session, "owner", "Bea Owner");
      const admins = await twoRecoveryAdmins(c);
      const asked = await c.req("POST", `/v1/admin/tenants/${t.id}/recovery`, { key: admins.first, body: { owner_id: t.owner, check: "phone_callback" } });
      expect(asked.status).toBe(202);
      const id = asked.json.request_id as string;
      // Owners and approvers see it.
      const list = await c.req("GET", "/v1/recovery", { key: b.session });
      expect(list.status).toBe(200);
      expect(list.json.items).toEqual([expect.objectContaining({ id, owner_id: t.owner, status: "awaiting_second_admin", check: "phone_callback" })]);
      expect((await c.req("POST", `/v1/recovery/${id}/cancel`, { key: b.session })).json.code).toBe("step_up_required");
      const done = await c.req("POST", `/v1/recovery/${id}/cancel`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) });
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json).toMatchObject({ cancelled: id, was: "awaiting_second_admin" });
      expect((await c.req("POST", `/v1/admin/tenants/${t.id}/recovery/${id}/approve`, { key: admins.second })).status).toBe(409);
      expect((await c.req("GET", "/v1/recovery", { key: b.session })).json.items).toEqual([]);
      expect((await events(c, t.session)).find((e) => e.kind === "recovery.cancelled")).toMatchObject({ actor: b.id, detail: { request: id, owner: t.owner } });
      // Again: nothing to cancel.
      expect((await c.req("POST", `/v1/recovery/${id}/cancel`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) })).status).toBe(409);
    } finally { c.close(); }
  });

  it("an approved request whose key was not redeemed yet: cancelled, its recovery key stops working", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("rec2");
      const b = await addPerson(c, "rec2", t.session, "owner", "Bea Owner");
      const r = await issueRecovery(c, t.id, t.owner);
      expect(r.status).toBe(201);
      const items = (await c.req("GET", "/v1/recovery", { key: b.session })).json.items as { id: string; status: string }[];
      expect(items).toEqual([expect.objectContaining({ status: "issued_not_redeemed" })]);
      const done = await c.req("POST", `/v1/recovery/${items[0]!.id}/cancel`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) });
      expect(done.status, JSON.stringify(done.json)).toBe(200);
      expect(done.json).toMatchObject({ was: "issued_not_redeemed", recovery_key_revoked: true });
      expect((await c.req("POST", `/v1/users/${t.owner}/enrolment`, { key: r.json.recovery_key as string })).status).toBe(401);
    } finally { c.close(); }
  });
});

// 2 Dec (money-path review, note 10): the refusals of the recovery routes, each with its control.
describe("the recovery routes refuse", () => {
  const b64u = (u: Uint8Array) => Buffer.from(u).toString("base64url");
  /** The owner's new passkey enrolled through the recovery key's enrolment: the recovery is redeemed. */
  async function redeem(c: TestCloud, slug: string, e: { enrolment_id: string; token: string }) {
    const pk = softPasskey();
    const credential_id = b64u(crypto.getRandomValues(new Uint8Array(16)));
    const x = Buffer.from(pk.key.qx.slice(2), "hex").toString("base64url");
    const y = Buffer.from(pk.key.qy.slice(2), "hex").toString("base64url");
    const a = pk.assert("0x00", { challenge: signInChallengeFor(e.token), origin: ORIGIN, rpId: RP });
    return c.req("POST", "/v1/auth/enrol", { body: { privacy_notice: PRIVACY_NOTICE.version, tenant: slug, enrolment_id: e.enrolment_id, token: e.token, credential_id, x, y,
      assertion: { authenticatorData: b64u(a.authenticatorData), clientDataJSON: b64u(a.clientDataJSON), signature: b64u(a.signature) } } });
  }

  it("cancelRecovery after redemption: 409, nothing to stop (the recovered key cools off instead), and it is no longer listed", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("redeemed");
      const b = await addPerson(c, "redeemed", t.session, "owner", "Bea Owner");
      const r = await issueRecovery(c, t.id, t.owner);
      expect(r.status).toBe(201);
      const items = (await c.req("GET", "/v1/recovery", { key: b.session })).json.items as { id: string; status: string }[];
      expect(items).toEqual([expect.objectContaining({ status: "issued_not_redeemed" })]);
      const e = await c.req("POST", `/v1/users/${t.owner}/enrolment`, { key: r.json.recovery_key as string });
      expect(e.status).toBe(201);
      c.clock.now = new Date(c.clock.now.getTime() + 60_000);
      expect((await redeem(c, "redeemed", e.json as { enrolment_id: string; token: string })).status).toBe(201);
      expect((await c.req("GET", "/v1/recovery", { key: b.session })).json.items).toEqual([]);
      const late = await c.req("POST", `/v1/recovery/${items[0]!.id}/cancel`, { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) });
      expect(late.status).toBe(409);
      expect(String(late.json.error)).toMatch(/redeemed/);
      expect((await events(c, b.session)).some((x) => x.kind === "recovery.cancelled")).toBe(false);
    } finally { c.close(); }
  });

  it("GET /v1/recovery: a person who may not approve (an accountant), and an approver whose only key still cools off, are refused; an approver past it sees it", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("whosees");
      const owner = new FakeAuthenticator(), carla = new FakeAuthenticator();
      expect((await enrol(c, t.session, owner)).status).toBe(200);
      const acc = await addPerson(c, "whosees", t.session, "accountant", "Ada Accountant");
      const cfo = await addPerson(c, "whosees", t.session, "cfo", "Carla CFO");
      expect((await enrol(c, cfo.session, carla, { by: owner })).status).toBe(200);
      expect((await engine(c, cfo.session)).my_passkeys).toEqual([expect.objectContaining({ credential_id: carla.credentialId, cooling_until: expect.any(String) as string })]);
      expect((await issueRecovery(c, t.id, t.owner)).status).toBe(201);
      const no = await c.req("GET", "/v1/recovery", { key: acc.session });
      expect(no.status).toBe(403);
      expect(String(no.json.error)).toMatch(/owner, or an approver whose own approval key is past its cooling-off/);
      const cooling = await c.req("GET", "/v1/recovery", { key: cfo.session });
      expect(cooling.status).toBe(403);
      expect(String(cooling.json.error)).toMatch(/past its cooling-off/);
      // Neither may cancel it either.
      const id = ((await c.req("GET", "/v1/recovery", { key: t.session })).json.items as { id: string }[])[0]!.id;
      expect((await c.req("POST", `/v1/recovery/${id}/cancel`, { key: cfo.session, headers: await stepUpHeaders(c, cfo.session, cfo.passkey) })).status).toBe(403);
      // Control: an approver whose own key is past its cooling-off (none here) sees it, and the owner does.
      c.env.approvalKeyCoolingHours = 0;
      const dana = await addPerson(c, "whosees", t.session, "cfo", "Dana CFO");
      const danaKey = new FakeAuthenticator();
      expect((await enrol(c, dana.session, danaKey, { by: owner })).status).toBe(200);
      expect((await engine(c, dana.session)).my_passkeys).toEqual([expect.objectContaining({ credential_id: danaKey.credentialId, cooling_until: null })]);
      const sees = await c.req("GET", "/v1/recovery", { key: dana.session });
      expect(sees.status, JSON.stringify(sees.json)).toBe(200);
      expect(sees.json.items).toEqual([expect.objectContaining({ id, status: "issued_not_redeemed" })]);
      // Still not the accountant, nor Carla while her key cools off.
      expect((await c.req("GET", "/v1/recovery", { key: acc.session })).status).toBe(403);
      expect((await c.req("GET", "/v1/recovery", { key: cfo.session })).status).toBe(403);
    } finally { c.close(); }
  });
});
