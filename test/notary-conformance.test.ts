// The partner notaries' conformance kit (src/notary/conformance.ts): the reference partner notary passes every case,
// and a notary that skips a check is caught by the cases that check it. In-process, through the notary's own HTTP
// handler: no socket, no network.
import { describe, expect, it } from "vitest";
import { initKit, runKit, type KitTransport } from "../src/notary/conformance.js";
import { both } from "../notary/src/cosign.js";
import { publicKeys } from "../notary/src/keys.js";
import { partnerEnrolOnConsole, partnerMessage, PARTNER_CONTEXT } from "../notary/src/partner.js";
import { inProcessPartner } from "./support/partnerWorld.js";

/** The reference partner notary with both conformance tenants enrolled on its console. */
function enrolled() {
  const p = inProcessPartner({ now: () => new Date() });
  const state = initKit(publicKeys(p.keys));
  for (const t of [state.a, state.b]) expect(partnerEnrolOnConsole(p.deps, t.bundle, { replace: false })).toMatchObject({ ok: true });
  const as = (client: string): KitTransport => async (path, body) => { const a = p.handle("POST", path, body, client); return { status: a.status, text: JSON.stringify(a.body) }; };
  return { p, state, send: as("kit"), as };
}

describe("the conformance kit", () => {
  it("the reference partner notary passes every case", async () => {
    const { state, send, as } = enrolled();
    const results = await runKit(state, send);
    expect(results.filter((r) => !r.ok)).toEqual([]);
    expect(results.map((r) => r.name)).toEqual(expect.arrayContaining([
      "terms that differ by one cent from those the CFO signed", "no CFO signature", "replay: the same terms under another request id",
      "clock skew: the sender's clock 10 minutes behind", "tenant mismatch: tenant A's reference with tenant B's CFO signature",
    ]));
    // Run again against the same notary (from another address: the notary allows 30 requests a minute per client, and a
    // run sends 17): fresh terms and request ids each time.
    expect((await runKit(state, as("kit-again"))).filter((r) => !r.ok)).toEqual([]);
  }, 60_000);

  it("catches a notary that co-signs without checking the CFO's signature, the replay store or the tenant", async () => {
    const { p, state } = enrolled();
    // Signs anything well formed: the protocol's message, the right keys, and no check at all.
    const lenient: KitTransport = async (_path, body) => {
      const j = JSON.parse(body) as Record<string, string>;
      const fields = { tenant: j.tenant!, terms_sha256: j.terms_sha256!, enrolment_sha256: j.tenant === state.a.tenant ? state.a.bundle.terms_sha256 : state.b.bundle.terms_sha256, band: j.band!, request_id: j.request_id!, expires_at: j.expires_at!, notarized_at: new Date().toISOString() };
      return { status: 200, text: JSON.stringify({ ok: true, again: false, cosignature: { scheme: "ed25519+ml-dsa-65", key_id: p.keys.keyId, ...fields, ...both(p.keys, partnerMessage(fields), PARTNER_CONTEXT) } }) };
    };
    const failed = (await runKit(state, lenient)).filter((r) => !r.ok).map((r) => r.name);
    expect(failed).toEqual(expect.arrayContaining([
      "terms that differ by one cent from those the CFO signed", "a passkey the tenant did not enrol", "a CFO signature with one bit flipped",
      "replay: the same terms under another request id", "replay: the same request id for other terms", "clock skew: the sender's clock 10 minutes ahead",
      "an approval that has expired", "tenant mismatch: tenant A's reference with tenant B's CFO signature", "a tenant never enrolled",
    ]));
  }, 60_000);

  it("catches a notary that trusts the sender's clock", async () => {
    const { state, send } = enrolled();
    const trusting: KitTransport = (path, body) => send(path, JSON.stringify({ ...(JSON.parse(body) as object), sent_at: new Date().toISOString() }));
    const failed = (await runKit(state, trusting)).filter((r) => !r.ok).map((r) => r.name);
    expect(failed.sort()).toEqual(["clock skew: the sender's clock 10 minutes ahead", "clock skew: the sender's clock 10 minutes behind"]);
  }, 60_000);
});
