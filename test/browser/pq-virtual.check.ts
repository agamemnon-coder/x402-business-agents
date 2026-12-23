// Chrome's own ML-DSA authenticator against Purser (4 Dec), independent of the Purser PQ Authenticator extension: the
// preinstalled Chromium's DevTools virtual authenticator (CDP WebAuthn.addVirtualAuthenticator, ctap2, internal) makes
// ML-DSA passkeys (COSE -48, -49, -50; checked here first). On a local Purser Cloud with a real engine (test money):
// an ES256 passkey from it is the company's approval key, an ML-DSA credential from the same authenticator is bound as
// the post-quantum leg (both keys sign the binding), and a payment is approved with both signatures and paid; ES256
// alone is refused once the leg is bound. Everything Chrome signed is verified by Purser's own server code.
// npx tsx test/browser/pq-virtual.check.ts
import { chromium } from "playwright";
import { PQ_LEG_PAGE_JS } from "../../src/passkey/pqLegPage.js";
import { ENROL_HARDWARE, pageApi, pqCloud } from "./support/pqCloud.js";

let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };

const cloud = await pqCloud();
const browser = await chromium.launch();
const ctx = await browser.newContext();
const page = await ctx.newPage();
await page.goto(`${cloud.origin}/try/full?v=1`);
const cdp = await ctx.newCDPSession(page);
await cdp.send("WebAuthn.enable");
await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true } });
console.log(`info  ${browser.version()}`);

// Which ML-DSA algorithms Chrome's virtual authenticator makes (a throwaway RP-less probe on this origin).
const algs = await page.evaluate(async () => {
  const out: Record<string, string> = {};
  for (const alg of [-48, -49, -50]) {
    try {
      const c = await navigator.credentials.create({ publicKey: { rp: { name: "probe" }, user: { id: new Uint8Array([alg & 255]), name: "probe", displayName: "probe" }, challenge: new Uint8Array(32), pubKeyCredParams: [{ type: "public-key", alg }] } }) as PublicKeyCredential;
      const r = c.response as AuthenticatorAttestationResponse;
      out[alg] = `${r.getPublicKeyAlgorithm()} spki ${r.getPublicKey()?.byteLength ?? 0} bytes`;
    } catch (e) { out[alg] = (e as Error).name; }
  }
  return out;
});
ok(algs["-48"]?.startsWith("-48") && algs["-49"]?.startsWith("-49") && algs["-50"]?.startsWith("-50"), `Chrome's virtual authenticator makes ML-DSA-44, -65 and -87 (${JSON.stringify(algs)})`);

await page.evaluate(pageApi(cloud.session));
await page.evaluate(PQ_LEG_PAGE_JS);
const hw = await page.evaluate(ENROL_HARDWARE) as { status: number; json: { credential_id?: string }; alg: number };
ok(hw.status === 200 && hw.alg === -7, `an ES256 passkey from it is the approval key (${hw.status})`);
type Leg = { PurserPqLeg: { bind(a: unknown): Promise<{ status: number; json: { label?: string }; pq: string }>; approve(...a: unknown[]): Promise<{ credential: unknown; pq: unknown }> }; __api: unknown };
const bound = await page.evaluate(() => (window as unknown as Leg).PurserPqLeg.bind((window as unknown as Leg).__api));
ok(bound.status === 200 && /^post-quantum passkey \(ML-DSA-(65|87)\)$/.test(String(bound.json.label)), `Chrome's ML-DSA credential is bound as the post-quantum leg, both signatures over the binding verified by Purser (${bound.status} ${JSON.stringify(bound.json).slice(0, 160)})`);

const proposal = (await cloud.call("POST", `/v1/engine/invoices/${cloud.invoice}/pay`)).json.proposal as { id: string; challenge: string; terms_sha256: string };
const terms = (await cloud.call("GET", `/v1/engine/proposals/${proposal.id}/terms`)).json.terms as Record<string, string>;
const signed = await page.evaluate(([p, t, h, q]) => (window as unknown as Leg).PurserPqLeg.approve(p, t, h, q), [proposal, terms, hw.json.credential_id!, bound.pq] as const);
const alone = await cloud.call("POST", `/v1/engine/proposals/${proposal.id}/approve`, { terms_sha256: proposal.terms_sha256, credential: signed.credential });
ok(alone.json.status === "refused", `ES256 alone is refused once the leg is bound (${String(alone.json.message).slice(0, 80)})`);
const both = await cloud.call("POST", `/v1/engine/proposals/${proposal.id}/approve`, { terms_sha256: proposal.terms_sha256, credential: signed.credential, pq: signed.pq });
ok(both.json.status === "approved", `Chrome's ES256 and ML-DSA signatures over the same terms approve (${both.json.status})`);
const paid = await cloud.call("POST", `/v1/engine/proposals/${proposal.id}/pay`, { terms, credential: signed.credential, pq: signed.pq });
ok(paid.json.outcome === "paid", `and the execution guard re-verifies both and pays (${paid.json.outcome})`);

await browser.close();
await cloud.close();
console.log(failed ? `\npq-virtual check: ${failed} problem(s)` : "\npq-virtual check passes: Chrome's own ML-DSA authenticator enrols, binds and approves against Purser's server");
process.exit(failed ? 1 : 0);
