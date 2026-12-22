// An access review's signature sent to the payment approval route (22 Dec 2026, review a6246): refused, nothing paid.
// Its tag is its own (purser/access-review/v1), so it never verifies as an approval (purser/approve/v1).
import { afterAll, beforeAll, expect, it } from "vitest";
import { accessReviewChallengeOf } from "../src/lib/challengeDomain.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant;
beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("review-approve"); }, 60_000);
afterAll(() => c.close());

it("an access review's signature is never a payment approval", async () => {
  await c.req("POST", "/v1/company", { key: A.session, body: { language: "en" } });
  expect((await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "b.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } })).status).toBe(200);
  const pay = await c.req("POST", "/v1/engine/invoices/AP-0001/pay", { key: A.session });
  const proposal = (pay.json.proposal ?? pay.json) as { terms_sha256: string };
  const phone = new FakeAuthenticator();
  const st = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: st.json.code, credential: phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  const g = await c.req("GET", "/v1/access-review", { key: A.session, headers: await stepUpHeaders(c, A.session, A.ownerPasskey) });
  const ch = await c.req("POST", "/v1/access-review/challenge", { key: A.session, body: { fingerprint: g.json.fingerprint } });
  const x = await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: A.session, body: { terms_sha256: proposal.terms_sha256, credential: phone.sign({ challenge: await accessReviewChallengeOf(ch.json.statement as string), origin: ORIGIN, rpId: RP, counter: 1 }) } });
  expect(x.json.status).toBe("refused");
  expect(((await c.req("GET", "/v1/engine/proposals/P-0001", { key: A.session })).json.proposal as { status: string }).status).toBe("PENDING_APPROVAL");
}, 120_000);
