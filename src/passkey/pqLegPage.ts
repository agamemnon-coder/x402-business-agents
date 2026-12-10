// The page's half of the post-quantum leg (src/passkey/pqLeg.ts), as plain browser JavaScript for Purser Cloud's pages
// to carry inline (the console and /try, once their concurrent edits land; test/browser/pq-authenticator.check.ts runs
// it today on /try's origin). It only orchestrates navigator.credentials: the hardware passkey answers through the
// browser's own WebAuthn, the ML-DSA leg through the Purser PQ Authenticator (pq-authenticator/), which takes a create
// only when it carries extensions.purserPqLeg and a get only for its own credential, and shows the claim
// (extensions.purser) in its own window, signing only when the claim hashes to the challenge.
//
//   PurserPqLeg.bind(api)                         start, create the leg, both keys sign the binding, finish
//   PurserPqLeg.approve(p, terms, hwId, pqId)     the leg first (its window shows payee and amount), then Face ID
//   PurserPqLeg.revoke(api, pqId)                 the leg's own signature removes it
// `api(method, path, body)` answers { status, json } with the page's session. The leg is asked for ML-DSA-65 or -87;
// the authenticator makes the highest it supports (the Purser PQ Authenticator: ML-DSA-87).

export const PQ_LEG_PAGE_JS = `(() => {
  const enc = new TextEncoder();
  const b64u = (b) => { const u = b instanceof ArrayBuffer ? new Uint8Array(b) : new Uint8Array(b.buffer, b.byteOffset, b.byteLength); let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, ""); };
  const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const hex = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
  const sha = async (data) => new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  const fromHex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
  // SHA-256("purser/approve/v1" || the hash's 32 bytes): the one challenge every decision over a hash signs.
  const tagged = async (hashHex) => { const t = enc.encode("purser/approve/v1"), h = fromHex(hashHex), u = new Uint8Array(t.length + h.length); u.set(t); u.set(h, t.length); return sha(u); };
  const bindHash = async (partner, pq, spki) => hex(await sha(enc.encode("purser.pq-leg.bind/v1\\n" + partner + "\\n" + pq + "\\n" + spki)));
  const revokeHash = async (pq) => hex(await sha(enc.encode("purser.pq-leg.revoke/v1\\n" + pq)));
  const ext = (c) => (typeof c.getClientExtensionResults === "function" ? c.getClientExtensionResults() : {});
  const assertion = (c) => ({ id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: ext(c), ...(c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {}),
    response: { clientDataJSON: b64u(c.response.clientDataJSON), authenticatorData: b64u(c.response.authenticatorData), signature: b64u(c.response.signature) } });
  const registration = (c) => ({ id: c.id, rawId: b64u(c.rawId), type: c.type, clientExtensionResults: ext(c), ...(c.authenticatorAttachment ? { authenticatorAttachment: c.authenticatorAttachment } : {}),
    response: { clientDataJSON: b64u(c.response.clientDataJSON), attestationObject: b64u(c.response.attestationObject), transports: typeof c.response.getTransports === "function" ? c.response.getTransports() : [] } });
  const sign = (challenge, id, claim) => navigator.credentials.get({ publicKey: { challenge, rpId: location.hostname, allowCredentials: [{ type: "public-key", id: unb64u(id) }], userVerification: "required", timeout: 120000, ...(claim ? { extensions: { purser: claim } } : {}) } });

  async function bind(api) {
    const s = await api("POST", "/v1/engine/passkey/pq/start");
    if (s.status !== 200) throw new Error((s.json && s.json.error) || "could not start");
    const st = s.json;
    const made = await navigator.credentials.create({ publicKey: {
      rp: st.rp, user: { id: unb64u(st.user.id), name: st.user.name, displayName: st.user.displayName }, challenge: unb64u(st.challenge),
      pubKeyCredParams: st.pub_key_cred_params || [{ type: "public-key", alg: -49 }, { type: "public-key", alg: -50 }], excludeCredentials: (st.exclude || []).map((id) => ({ type: "public-key", id: unb64u(id) })),
      authenticatorSelection: { userVerification: "required", residentKey: "discouraged" }, attestation: "none", timeout: 120000,
      extensions: { purserPqLeg: { partner_credential_id: st.partner } } } });
    const spki = hex(await sha(made.response.getPublicKey()));
    const claim = { partner_credential_id: st.partner, pq_credential_id: made.id, pq_spki_sha256: spki };
    const challenge = await tagged(await bindHash(st.partner, made.id, spki));
    // The new leg signs first (its window shows what it binds), then the hardware passkey (Face ID).
    const pq = await sign(challenge, made.id, { bind: claim });
    const hw = await sign(challenge, st.partner, null);
    let vouch;
    if ((st.vouch_keys || []).length) vouch = await navigator.credentials.get({ publicKey: { challenge, rpId: location.hostname, allowCredentials: st.vouch_keys.map((id) => ({ type: "public-key", id: unb64u(id) })), userVerification: "required", timeout: 120000, extensions: { purser: { vouch: claim } } } });
    const f = await api("POST", "/v1/engine/passkey/pq/finish", { credential: registration(made), partner_binding: assertion(hw), pq_binding: assertion(pq), ...(vouch ? { vouch: assertion(vouch) } : {}) });
    return { status: f.status, json: f.json, partner: st.partner, pq: made.id };
  }

  /** Both signatures over the proposal's challenge: { credential (the hardware passkey's), pq (the leg's) }. */
  async function approve(proposal, terms, hwId, pqId) {
    const challenge = unb64u(proposal.challenge);
    const pq = await sign(challenge, pqId, { terms });
    const hw = await sign(challenge, hwId, null);
    return { credential: assertion(hw), pq: assertion(pq) };
  }

  async function revoke(api, pqId) {
    const a = await sign(await tagged(await revokeHash(pqId)), pqId, { revoke: { pq_credential_id: pqId } });
    return api("POST", "/v1/engine/passkey/pq/" + encodeURIComponent(pqId) + "/revoke", { assertion: assertion(a) });
  }

  window.PurserPqLeg = { bind, approve, revoke, tagged, bindHash, assertion, registration, sign };
})();`;
