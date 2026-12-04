# @purser/pq-webauthn

**Verify post-quantum (ML-DSA) and hybrid WebAuthn passkeys as a relying party.** Part of
[Purser Security](../../docs/security/products.md)'s open tools, extracted from Purser's own post-quantum passkey
checks (`src/passkey/mlDsa.ts`).

> **Status: experimental, not independently audited.** Version 0.1.0, not published to npm yet. No passkey platform
> (Apple, Google, Microsoft, a security key) ships ML-DSA passkeys today: the post-quantum paths here are tested
> against a software authenticator and against Purser's implementation on shared vectors, not against real devices.
> The ML-DSA arithmetic is [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.7.1 (pure
> JavaScript, not independently audited either). Do not rely on it alone for anything that matters yet.

## What it does

- **COSE keys exactly as RFC 9964 defines them**: key type AKP (7), alg -48 / -49 / -50 (ML-DSA-44 / 65 / 87), `pub`
  of FIPS 204's size, and no `priv`. A key whose alg and size disagree, or that carries a private key, is refused.
  ES256 (EC2, P-256) for the classical leg.
- **Registrations** (`navigator.credentials.create()`, attestation `"none"` only) and **assertions**
  (`navigator.credentials.get()`): clientDataJSON type, challenge and origin; the authenticatorData's rpIdHash, the
  UP and UV flags (UV required by default), the BE/BS rule and the signature counter; then the signature over
  `authenticatorData || SHA-256(clientDataJSON)`. Pure ML-DSA with the empty context, as RFC 9964 section 5 says.
- **A hybrid policy**: an ES256 leg and an ML-DSA leg over the same challenge, so a forger has to break both. Once a
  user has enrolled a post-quantum credential, an assertion with less is refused as a downgrade, and so is removing
  the last post-quantum credential.
- **Fingerprints** as the device computes them: SHA-256 of the key's SubjectPublicKeyInfo, encoded as RFC 9881
  section 4 says for ML-DSA (checked against the RFC's own ML-DSA-65 example) and RFC 5480 for P-256.
- **Light**: one dependency, `@noble/post-quantum`, loaded with a dynamic `import()` only when a post-quantum key is
  checked. Everything else is WebCrypto, so the same code runs in Node 22+, Workers, Deno, Bun and browsers.
- **Every "no" has a code**: the verifiers return `{ ok: false, code, reason }` (`rp-id-mismatch`,
  `user-not-verified`, `challenge-mismatch`, `downgrade-refused`, ...); they do not throw on bad input.

## Quick start

```ts
import { PUB_KEY_CRED_PARAMS, verifyRegistration, verifyHybridAssertion } from "@purser/pq-webauthn";

const expected = { challenge, origin: "https://example.com", rpId: "example.com" };
// 1. Registration: ask for ML-DSA first, ES256 after (pubKeyCredParams: PUB_KEY_CRED_PARAMS).
const reg = await verifyRegistration(registrationResponseJSON, expected);
if (!reg.ok) throw new Error(`${reg.code}: ${reg.reason}`);
await db.saveCredential(userId, reg.credential); // { id, publicKey, signCount }
console.log(reg.algorithm, reg.fingerprint);      // "ML-DSA-65", SHA-256 of the RFC 9881 SPKI

// 2. Sign-in: one challenge, one navigator.credentials.get() per credential (allowCredentials: [that one]).
const result = await verifyHybridAssertion({
  policy: { mode: "hybrid-required" },             // or "pq-required", or "any" (downgrade still refused)
  enrolled: await db.credentials(userId),
  responses: [es256AssertionJSON, mlDsaAssertionJSON],
  expected: { ...expected, challenge: signInChallenge },
});
if (!result.ok) throw new Error(`${result.code}: ${result.reason}`);
for (const leg of result.legs) await db.setSignCount(leg.credentialId, leg.newSignCount);
```

`verifyAssertion(response, storedCredential, expected)` checks one credential on its own. `setMlDsaLoader()` swaps
the ML-DSA verifier (for a platform WebCrypto ML-DSA when one exists, or a test double).

## What it does not do

- Attestation formats other than `"none"` (packed, TPM, Apple, ...), and attestation trust chains.
- RS256, EdDSA and other classical algorithms: ES256 is the classical leg.
- Challenge storage, sessions, user handles and replay windows: those stay the relying party's.
- HashML-DSA, or ML-DSA with a non-empty context: RFC 9964 uses neither.

## Tests

`packages/pq-webauthn/test/` (run from the repository root with `npx vitest run packages/pq-webauthn`; no network):
COSE and CBOR refusals, RFC 9881's ML-DSA-65 example fingerprint, round trips for ES256 and ML-DSA-44/65/87 with a
software authenticator, every refusal (another RP id, another origin, UV missing, a signature over another challenge,
a counter going back, a key with `priv`, alg and size mismatched, ES256 alone under a hybrid policy, a downgrade, a
missing library), agreement with Purser's `src/passkey/mlDsa.ts` on shared vectors, and the packed build under plain
`node`.

## Licence

MIT. Copyright 2026 Max Geurtsen.
