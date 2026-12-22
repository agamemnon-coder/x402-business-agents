// The access review with a recorded sign-off (22 Dec 2026, governance; cloud/src/accessReviewSign.ts). The refusals
// first: a key, a person who is not an owner, an owner without a fresh passkey assertion, and a list that changed since it
// was shown are each refused, and nothing is recorded. Then: the review lists people, keys and outside agents; a
// sign-off is a row of the company's audit trail with the fingerprint of what the owner saw; 90 days on every owner is
// reminded once; someone removed is out at once, their connector token too. No network.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { remindDueReviews, REVIEW_EVERY_DAYS } from "../cloud/src/accessReviewSign.js";
import { accessReviewChallengeOf, approvalChallengeOf, signInChallengeOf } from "../src/lib/challengeDomain.js";
import { addPerson, cloudAssertion, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant;
const SLUG = "review-co";
beforeEach(async () => { c = testCloud(); A = await c.tenant(SLUG); B = await c.tenant("other-co"); });
afterEach(() => c.close());

const up = (session: string, p: TestPerson["passkey"]) => stepUpHeaders(c, session, p);
type Review = { people: { id: string; role: string; status: string; passkeys: number }[]; keys: { id: string; name: string; last_used_at: string | null }[]; agents: { kind: string; name: string; can: string }[]; fingerprint: string; last_sign_off: { by: string; fingerprint: string } | null; due_at: string };
/** The review as an owner reads it: after a fresh passkey check (as the CSV). */
const review = async (key = A.session, pk?: Pk) => (await c.req("GET", "/v1/access-review", { key, headers: await stepUpHeaders(c, key, pk ?? (key === B.session ? B.ownerPasskey : A.ownerPasskey)) })).json as Review;
const signed = async (tenant = A.id) => c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'access_review.signed'", [tenant]);
const DAY = 86_400_000;
type Pk = TestPerson["passkey"];
/** An owner's sign-off as the page makes it: a challenge for the list shown, the passkey's signature over its statement. */
async function challengeFor(session: string, fingerprint: string) { return c.req("POST", "/v1/access-review/challenge", { key: session, body: { fingerprint } }); }
async function signOffAs(session: string, p: Pk, fingerprint: string) {
  const ch = await challengeFor(session, fingerprint);
  if (ch.status !== 200) return ch;
  const assertion = cloudAssertion(p, await accessReviewChallengeOf(ch.json.statement as string));
  return c.req("POST", "/v1/access-review/sign-off", { key: session, body: { challenge_id: ch.json.challenge_id, credential_id: p.credential_id, assertion } });
}

describe("the refusals", () => {
  it("a key, a CFO, a bad or stale fingerprint, another owner's passkey: refused, nothing recorded", async () => {
    const cfo = await addPerson(c, SLUG, A.session, "cfo", "Cleo CFO");
    const bea = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const r = await review();
    expect((await challengeFor(A.key, r.fingerprint)).status).toBe(403);
    expect((await challengeFor(cfo.session, r.fingerprint)).status).toBe(403);
    expect((await challengeFor(A.session, "nope")).status).toBe(400);
    // Someone is added after the owner looked: no challenge for a list nobody saw.
    await addPerson(c, SLUG, A.session, "viewer", "Vic Viewer");
    const stale = await challengeFor(A.session, r.fingerprint);
    expect([stale.status, stale.json.code]).toEqual([409, "list_changed"]);
    // Bea's challenge, signed with Bea's passkey, sent by A: not A's to use; A's challenge signed with Bea's passkey: refused.
    const now = (await review()).fingerprint;
    const ch = await challengeFor(A.session, now);
    const withBea = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: ch.json.challenge_id, credential_id: bea.passkey.credential_id, assertion: cloudAssertion(bea.passkey, await accessReviewChallengeOf(ch.json.statement as string)) } });
    expect([withBea.status, withBea.json.code]).toEqual([403, "not_your_passkey"]);
    const beaCh = await challengeFor(bea.session, now);
    const notMine = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: beaCh.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(beaCh.json.statement as string)) } });
    expect([notMine.status, notMine.json.code]).toEqual([403, "not_yours"]);
    expect(await signed()).toEqual([]);
  });

  it("the passkey's signature binds this list, this company and this one challenge", async () => {
    const r = await review();
    // A signature over another list: the statement of a second challenge, sent with the first one's id.
    const one = await challengeFor(A.session, r.fingerprint), two = await challengeFor(A.session, r.fingerprint);
    const crossed = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: one.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(two.json.statement as string)) } });
    expect([crossed.status, crossed.json.code]).toEqual([401, "signature"]);
    // Another company: its challenge id is unknown here.
    const other = await challengeFor(B.session, (await review(B.session)).fingerprint);
    const elsewhere = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: other.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(other.json.statement as string)) } });
    expect([elsewhere.status, elsewhere.json.code]).toEqual([401, "challenge"]);
    // Signed once: the same challenge and signature again are refused.
    const ch = await challengeFor(A.session, r.fingerprint);
    const body = { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string)) };
    expect((await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body })).status).toBe(200);
    const again = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body });
    expect([again.status, again.json.code]).toEqual([401, "challenge"]);
    expect(await signed()).toHaveLength(1);
  });

  it("is never a step-up and never a payment approval: its own tag, its own challenges", async () => {
    const r = await review();
    const ch = await challengeFor(A.session, r.fingerprint);
    const assertion = cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string));
    // Its challenge id is refused as a step-up's ("r…" is not "u…").
    expect((await c.req("POST", "/v1/auth/step-up", { key: A.session, body: { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion } })).status).toBe(401);
    // Its signature does not verify for a real step-up challenge either.
    const up = await c.req("POST", "/v1/auth/step-up/start", { key: A.session });
    expect((await c.req("POST", "/v1/auth/step-up", { key: A.session, body: { challenge_id: up.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion } })).status).toBe(401);
    // The three tags give three different challenges for the same 32 bytes.
    const h = "ab".repeat(32);
    const [rv, ap, si] = [await accessReviewChallengeOf(h), await approvalChallengeOf(h), await signInChallengeOf(Buffer.from(h, "hex").toString("base64url"))];
    expect(new Set([rv, ap, si]).size).toBe(3);
    // And the statement names the tag, this company, this owner and the fingerprint shown.
    expect((ch.json.statement as string).split("\n").slice(0, 4)).toEqual(["purser/access-review/v1", A.id, A.owner, r.fingerprint]);
  });
});

describe("the review and its sign-off", () => {
  it("lists people, keys and outside agents; the fingerprint follows who has access, not when a key was used", async () => {
    const h = await up(A.session, A.ownerPasskey);
    const key = await c.req("POST", "/v1/keys", { key: A.session, headers: h, body: { name: "Accounting export", scopes: ["read"] } });
    expect(key.status).toBe(201);
    const tok = await c.req("POST", "/v1/claude/connectors", { key: A.session, headers: h, body: { name: "Claude (finance)", propose: false } });
    expect(tok.status, JSON.stringify(tok.json)).toBeLessThan(300);
    const r1 = await review();
    expect(r1.people.map((p) => p.role)).toContain("owner");
    expect(r1.keys.map((k) => k.name)).toContain("Accounting export");
    expect(r1.agents).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "connector", name: "Claude (finance)", can: "read" })]));
    // A key used: the same fingerprint. A key made: another.
    expect((await c.req("GET", "/v1/invoices", { key: key.json.api_key as string })).status).toBe(200);
    expect((await review()).fingerprint).toBe(r1.fingerprint);
    await c.req("POST", "/v1/keys", { key: A.session, headers: h, body: { name: "Second", scopes: ["read"] } });
    expect((await review()).fingerprint).not.toBe(r1.fingerprint);
  });

  it("an owner signs it off: one audit row with the fingerprint seen; the next is due 90 days on; every owner reminded once", async () => {
    const r = await review();
    expect(Date.parse(r.due_at)).toBeGreaterThan(c.clock.now.getTime());
    const s = await signOffAs(A.session, A.ownerPasskey, r.fingerprint);
    expect(s.status, JSON.stringify(s.json)).toBe(200);
    const rows = await signed();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actor).toBe(A.owner);
    const kept = JSON.parse(rows[0]!.detail_json) as { fingerprint: string; people: number; statement: string; credential_id: string; assertion: { signature: string } };
    expect(kept).toMatchObject({ fingerprint: r.fingerprint, people: r.people.length, credential_id: A.ownerPasskey.credential_id });
    // The statement and the signature are kept beside the row: anyone with the owner's public key can check them later.
    expect(kept.statement.split("\n")[3]).toBe(r.fingerprint);
    expect(kept.assertion.signature.length).toBeGreaterThan(40);
    const after = await review();
    expect(after.last_sign_off).toMatchObject({ by: A.owner, fingerprint: r.fingerprint });
    expect(after.due_at).toBe(new Date(c.clock.now.getTime() + REVIEW_EVERY_DAYS * DAY).toISOString());
    // Owners read it in their own security events.
    const ev = (await c.req("GET", "/v1/security/events", { key: A.session })).json.items as { kind: string }[];
    expect(ev.map((e) => e.kind)).toContain("access_review.signed");
    // Not due yet: nobody told. Due: every owner told once, however often the job runs.
    const env = { sql: c.env.sql };
    const dueOf = async (t: string) => (await c.env.sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'access_review.due'", [t])).length;
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 89 * DAY));
    expect(await dueOf(A.id)).toBe(0);
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 91 * DAY));
    await remindDueReviews(env, new Date(c.clock.now.getTime() + 92 * DAY));
    expect(await dueOf(A.id)).toBe(1);
  });

  it("a company whose rows cannot be read is passed by; the next one is told all the same (review a6246)", async () => {
    const real = c.env.sql;
    const broken = { ...real, first: (q: string, p?: unknown[]) => ((p ?? []).includes(A.id) ? Promise.reject(new Error("bad row")) : real.first(q, p as never)), all: (q: string, p?: unknown[]) => ((p ?? []).includes(A.id) ? Promise.reject(new Error("bad row")) : real.all(q, p as never)) } as typeof real;
    const told = await remindDueReviews({ sql: broken }, new Date(c.clock.now.getTime() + 400 * DAY));
    expect(told).toBe(1);
    const dueOf = async (t: string) => (await real.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'access_review.due'", [t])).length;
    expect([await dueOf(A.id), await dueOf(B.id)]).toEqual([0, 1]);
  });
});

describe("someone removed is out at once", () => {
  it("a deactivated owner's session, their API key and the connector token they made stop at once, and leave the list", async () => {
    const b = await addPerson(c, SLUG, A.session, "owner", "Bea Owner");
    const hb = await up(b.session, b.passkey);
    const k = (await c.req("POST", "/v1/keys", { key: b.session, headers: hb, body: { name: "bea's key", scopes: ["read"] } })).json.api_key as string;
    const tok = await c.req("POST", "/v1/claude/connectors", { key: b.session, headers: hb, body: { name: "Bea's Claude", propose: false } });
    const tk = String(tok.json.token ?? tok.json.api_key ?? "");
    expect(tk.length).toBeGreaterThan(10);
    expect((await c.req("GET", "/v1/invoices", { key: k })).status).toBe(200);
    const before = await review();
    expect(before.agents.map((a) => a.name)).toContain("Bea's Claude");
    expect((await c.req("POST", `/v1/users/${b.id}/deactivate`, { key: A.session, headers: await up(A.session, A.ownerPasskey), body: {} })).status).toBe(200);
    expect((await c.req("GET", "/v1/me", { key: b.session })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: k })).status).toBe(401);
    expect((await c.req("GET", "/v1/invoices", { key: tk })).status).toBe(401);
    const after = await review();
    expect(after.people.find((p) => p.id === b.id)?.status).toBe("deactivated");
    expect(after.keys.map((x) => x.name)).not.toContain("bea's key");
    expect(after.agents.map((a) => a.name)).not.toContain("Bea's Claude");
    expect(after.fingerprint).not.toBe(before.fingerprint);
  });
});

describe("review fixes (a6246, 22 Dec 2026)", () => {
  it("the reminder is told once per due date, though the housekeeping (purgeExpired) runs between the days", async () => {
    const { purgeExpired } = await import("../cloud/src/privacy.js");
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-08-01T00:00:00Z' WHERE id = ?", [A.id]);
    const seen: number[] = [];
    for (const d of ["10-30", "10-31", "11-01", "11-02", "11-03"]) {
      const now = new Date(`2026-${d}T03:00:00Z`);
      await remindDueReviews({ sql: c.env.sql }, now);
      await purgeExpired(c.env.sql, c.env.blobs, now);
      seen.push((await c.env.sql.all("SELECT 1 FROM security_events WHERE tenant_id = ? AND kind = 'access_review.due'", [A.id])).length);
    }
    expect(seen).toEqual([1, 1, 1, 1, 1]);
  });

  it("every live key is listed with its purpose, and a swapped passkey or a linked account changes the fingerprint", async () => {
    const { accessList, fingerprintOf } = await import("../cloud/src/accessReviewSign.js");
    const f0 = await fingerprintOf(await accessList(c.env.sql, A.id, c.clock.now));
    for (const p of ["recovery", "auditor", "a2a-supplier:zeeland", "first-owner"]) await c.env.sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_at, expires_at, purpose) VALUES (?, ?, ?, 'read admin', ?, 'x', ?, '2099-01-01T00:00:00Z', ?)", [`k${p.slice(0, 5)}`, A.id, p, "c".repeat(64), c.clock.now.toISOString(), p]);
    const l1 = await accessList(c.env.sql, A.id, c.clock.now);
    expect(l1.keys.map((k) => k.purpose).filter(Boolean).sort()).toEqual(["auditor", "first-owner", "recovery"]);
    expect(l1.agents.map((a) => [a.kind, a.can])).toContainEqual(["supplier_agent", "ask as zeeland"]);
    const f1 = await fingerprintOf(l1);
    expect(f1).not.toBe(f0);
    await c.env.sql.run("UPDATE credentials SET credential_id = 'swapped' WHERE tenant_id = ? AND user_id = ?", [A.id, A.owner]);
    const f2 = await fingerprintOf(await accessList(c.env.sql, A.id, c.clock.now));
    expect(f2).not.toBe(f1);
    await c.env.sql.run("INSERT INTO identity_links (tenant_id, provider, issuer, subject, user_id, email, account, linked_at) VALUES (?, 'google', 'https://accounts.google.com', 'sub-1', ?, NULL, NULL, ?)", [A.id, A.owner, c.clock.now.toISOString()]);
    const l3 = await accessList(c.env.sql, A.id, c.clock.now);
    expect(l3.people.find((p) => p.id === A.owner)!.linked.map((x) => x.provider)).toEqual(["google"]);
    expect(await fingerprintOf(l3)).not.toBe(f2);
  });

  it("the list itself is read after a fresh passkey check, as the CSV; a key is refused", async () => {
    const bare = await c.req("GET", "/v1/access-review", { key: A.session });
    expect([bare.status, bare.json.code]).toEqual([403, "step_up_required"]);
    expect((await c.req("GET", "/v1/access-review", { key: A.key })).status).toBe(403);
  });

  it("an expired challenge is refused", async () => {
    const r = await review();
    const ch = await challengeFor(A.session, r.fingerprint);
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const so = await c.req("POST", "/v1/access-review/sign-off", { key: A.session, body: { challenge_id: ch.json.challenge_id, credential_id: A.ownerPasskey.credential_id, assertion: cloudAssertion(A.ownerPasskey, await accessReviewChallengeOf(ch.json.statement as string)) } });
    expect([so.status, so.json.code]).toEqual([401, "challenge"]);
  });
});
