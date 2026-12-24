// One passkey signs people in, steps a session up, confirms one act on a held invoice, signs the access review off and
// reports a laptop lost. A signature made for one of them is worth nothing in another, whichever way it is offered: with
// the other's challenge id, with its own, over the other's nonce under its own tag, twice, by a colleague with the same
// role, or in another company. Each pair is tried through the routes the pages call.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACCESS_REVIEW_TAG, accessReviewChallengeOf, approvalChallengeOf, signInChallengeOf } from "../src/lib/challengeDomain.js";
import { createHash } from "node:crypto";
import { passportChallenge } from "../src/agentpass/passport.js";
import { lostChallengeOf, type LostReport } from "../src/notary/revocation.js";
import { holdChallengeOf } from "../cloud/src/holdActions.js";
import { addPerson, cloudAssertion, signIn, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
type Who = { slug: string; tenant: string; session: string; passkey: TestTenant["ownerPasskey"]; invoice: string; up: Record<string, string> };
/** A ceremony begun: its id, what its page signs, the bytes the server sent, and a body for the route that takes it. */
interface Begun { id: string; challenge: string; sent: string; body: Record<string, unknown> }
interface Ceremony { begin(w: Who): Promise<Begun>; take(w: Who, body: Record<string, unknown>): Promise<{ status: number }> }
let c: TestCloud, A: Who, A2: Who, B: Who;
const need = (r: { status: number; json: Record<string, unknown> }) => { if (r.status !== 200) throw new Error(JSON.stringify(r.json)); return r.json as Record<string, string>; };
const text = "not our order, checked with the buyer";

const CEREMONIES: Record<string, Ceremony> = {
  "sign-in": {
    begin: async (w) => { const j = need(await c.req("POST", "/v1/auth/challenge", { body: { tenant: w.slug } })); return { id: j.challenge_id!, challenge: await signInChallengeOf(j.challenge!), sent: j.challenge!, body: { tenant: w.slug } }; },
    take: (_w, body) => c.req("POST", "/v1/auth/login", { body }),
  },
  "step-up": {
    begin: async (w) => { const j = need(await c.req("POST", "/v1/auth/step-up/start", { key: w.session })); return { id: j.challenge_id!, challenge: await signInChallengeOf(j.challenge!), sent: j.challenge!, body: {} }; },
    take: (w, body) => c.req("POST", "/v1/auth/step-up", { key: w.session, body }),
  },
  "held invoice": {
    begin: async (w) => { const j = need(await c.req("POST", "/v1/engine/hold-actions/challenge", { key: w.session, body: { action: "reject", target: w.invoice, text } })); return { id: j.challenge_id!, challenge: holdChallengeOf(j.statement_sha256!, j.nonce!), sent: j.nonce!, body: { reason: text } }; },
    take: (w, body) => c.req("POST", `/v1/engine/invoices/${w.invoice}/rejection`, { key: w.session, body }),
  },
  "access review": {
    begin: async (w) => { const list = need(await c.req("GET", "/v1/access-review", { key: w.session, headers: w.up })); const j = need(await c.req("POST", "/v1/access-review/challenge", { key: w.session, headers: w.up, body: { fingerprint: list.fingerprint } })); return { id: j.challenge_id!, challenge: await accessReviewChallengeOf(j.statement!), sent: Buffer.from(j.statement!).toString("base64url"), body: {} }; },
    take: (w, body) => c.req("POST", "/v1/access-review/sign-off", { key: w.session, headers: w.up, body }),
  },
  "lost laptop": {
    begin: async (w) => {
      const report: LostReport = { schema: "purser/device-lost/v1", company: w.tenant, device: "laptop-1", reported_at: c.clock.now.toISOString(), revoke: { notary_key_ids: [], vault_key_ids: [] }, wipe: false } as LostReport;
      const j = need(await c.req("POST", "/v1/security/devices/lost/challenge", { key: w.session, headers: w.up, body: { report } }));
      return { id: j.challenge_id!, challenge: lostChallengeOf(j.report_sha256!, j.nonce!), sent: j.nonce!, body: { report } };
    },
    take: (w, body) => c.req("POST", "/v1/security/devices/lost", { key: w.session, headers: w.up, body }),
  },
};
const names = Object.keys(CEREMONIES);
const offer = (w: Who, to: string, from: Begun, id: string, challenge: string, by: Who = w) =>
  CEREMONIES[to]!.take(w, { ...from.body, challenge_id: id, credential_id: by.passkey.credential_id, assertion: cloudAssertion(by.passkey, challenge) });

async function invoice(session: string, no: string): Promise<string> {
  const r = await c.req("POST", "/v1/engine/samples/clean", { key: session, body: { no } });
  const list = await c.req("GET", "/v1/engine/invoices", { key: session });
  const items = (list.json.items ?? list.json.invoices) as { id: string }[] | undefined;
  if (!items?.length) throw new Error(`no invoice: ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  return items[0]!.id;
}
beforeAll(async () => {
  c = testCloud({ engine: true, rate: { perMinute: 100_000, signInPerMinute: 100_000 } });
  const a = await c.tenant("northwind"), b = await c.tenant("southwind");
  const two = await addPerson(c, "northwind", a.session, "owner", "Olga Two");
  A = { slug: "northwind", tenant: a.id, session: a.session, passkey: a.ownerPasskey, invoice: await invoice(a.session, "1"), up: {} };
  A2 = { ...A, session: two.session, passkey: two.passkey };
  B = { slug: "southwind", tenant: b.id, session: b.session, passkey: b.ownerPasskey, invoice: await invoice(b.session, "1"), up: {} };
}, 120_000);
afterAll(() => c.close());
/** Past the five minutes a challenge lives: what the last test left open is not counted against the next. */
const later = async () => { c.clock.now = new Date(c.clock.now.getTime() + 5 * 60_000 + 1000); for (const w of [A, A2, B]) { w.session = await signIn(c, w.slug, w.passkey); w.up = await stepUpHeaders(c, w.session, w.passkey); } };

describe("a passkey signature is for the one ceremony it was made in", () => {
  for (const to of names) for (const from of names.filter((n) => n !== to)) it(`${from}: refused as a ${to}`, async () => {
    await later();
    // Its own id; the other's id over this signature; the other's own nonce signed under this ceremony's tag.
    const x = await CEREMONIES[from]!.begin(A), y = await CEREMONIES[to]!.begin(A);
    expect((await offer(A, to, y, x.id, x.challenge)).status).toBeGreaterThanOrEqual(400);
    expect((await offer(A, to, y, y.id, x.challenge)).status).toBeGreaterThanOrEqual(400);
    // And it did not spend or bend the one it came from.
    if (from !== "held invoice" && from !== "lost laptop") expect((await offer(A, from, x, x.id, x.challenge)).status).toBe(200);
  });

  it("the bytes the server sent, an approval over them, or another tag over them: refused everywhere", async () => {
    for (const to of names) {
      await later();
      const hex = "ab".repeat(32);
      for (const f of [(b: Begun) => b.sent, async (b: Begun) => signInChallengeOf(/^[A-Za-z0-9_-]{43}$/.test(b.sent) ? b.sent : "A".repeat(43)), () => approvalChallengeOf(hex), async (b: Begun) => accessReviewChallengeOf(`${ACCESS_REVIEW_TAG}\n${b.sent}`)] as ((b: Begun) => string | Promise<string>)[]) {
        const b = await CEREMONIES[to]!.begin(A), ch = await f(b);
        if (ch !== b.challenge) expect((await offer(A, to, b, b.id, ch)).status, to).toBeGreaterThanOrEqual(400);
      }
    }
  });

  it("another owner of the company, or another company, cannot take a ceremony begun by this owner", async () => {
    for (const to of names) {
      await later();
      // A sign-in is nobody's until the passkey says whose, and a step-up counts for the session and passkey that finish
      // it: with a colleague's own session and passkey both are that colleague's, so only the mixed pairs are refused.
      if (to !== "sign-in") for (const [w, by] of (to === "step-up" ? [[A2, A], [A, A2]] : [[A2, A2], [A2, A], [A, A2]]) as [Who, Who][]) { const b = await CEREMONIES[to]!.begin(A); expect((await offer(w, to, b, b.id, b.challenge, by)).status, to).toBeGreaterThanOrEqual(400); }
      for (const [w, by] of [[B, B], [B, A]] as const) { const b = await CEREMONIES[to]!.begin(A); expect((await offer(w, to, { ...b, body: { ...b.body, ...(to === "sign-in" ? { tenant: B.slug } : {}) } }, b.id, b.challenge, by)).status, to).toBeGreaterThanOrEqual(400); }
    }
  });

  it("over the same 32 bytes, each ceremony signs something else", async () => {
    const statement = "a statement", h = createHash("sha256").update(statement).digest(), hex = h.toString("hex"), nonce = h.toString("base64url");
    const all = [await signInChallengeOf(nonce), await approvalChallengeOf(hex), await accessReviewChallengeOf(statement), passportChallenge(hex), holdChallengeOf(hex, nonce), lostChallengeOf(hex, nonce), nonce];
    expect(new Set(all).size).toBe(all.length);
  });

  it("an expired one is refused; the right one is taken once, and never again", async () => {
    for (const to of names) {
      await later();
      const old = await CEREMONIES[to]!.begin(A);
      await later();
      expect((await offer(A, to, old, old.id, old.challenge)).status, `${to}, expired`).toBeGreaterThanOrEqual(400);
      const b = await CEREMONIES[to]!.begin(A);
      const taken = await offer(A, to, b, b.id, b.challenge);
      expect(taken.status, `${to}, right: ${JSON.stringify(taken)}`).toBe(200);
      expect((await offer(A, to, b, b.id, b.challenge)).status, `${to}, again`).toBeGreaterThanOrEqual(400);
    }
  });
});
