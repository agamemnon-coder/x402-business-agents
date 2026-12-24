# purser-pq-webauthn

**Verify post-quantum WebAuthn passkeys on your server.** `purser-pq-webauthn` checks registrations and assertions
signed with ML-DSA (FIPS 204) keys in the COSE form RFC 9964 defines, alongside ordinary ES256 passkeys, and enforces a
hybrid ES256 + ML-DSA policy that refuses a downgrade.

> **Status: experimental, version 0.1.0, not independently audited.** No passkey platform (Apple, Google, Microsoft,
> a security key) ships ML-DSA passkeys yet: the post-quantum paths are tested against software authenticators and
> official ML-DSA test vectors, not against real devices. The ML-DSA arithmetic is
> [@noble/post-quantum](https://github.com/paulmillr/noble-post-quantum) 0.7.1 (pure JavaScript, not independently
> audited either). Do not rely on this package alone for anything that matters yet.

## Why

- **ML-DSA passkeys.** A passkey's ES256 (ECDSA P-256) signature falls to a large enough quantum computer. ML-DSA is
  NIST's post-quantum signature standard (FIPS 204, August 2024). A relying party that can already verify ML-DSA
  assertions is ready when authenticators offer them, and can test its own flow with a software authenticator today.
- **RFC 9964 COSE AKP.** WebAuthn carries public keys as COSE keys. RFC 9964 registers ML-DSA for COSE: key type AKP
  (7), algorithms -48, -49 and -50 (ML-DSA-44, -65, -87), the FIPS 204 public key in `pub`, pure ML-DSA with the empty
  context. This package parses exactly that and refuses anything else (a wrong size, an alg that does not match the
  key, a private key in the public key).
- **Hybrid ES256 + ML-DSA.** While ML-DSA is new, the safe position is to require both: an ES256 leg and an ML-DSA leg
  over the same challenge, so a forger has to break both. Once a user has enrolled a post-quantum credential, an
  assertion with less is refused as a downgrade, and so is removing their last post-quantum credential.

## Install

**Not on npm yet.** Until it is, install it only from a clone of this repository: a package that answers to this name on
npm before we say so here is not ours.

```sh
(cd packages/pq-webauthn && npm install && npm pack)                             # in the clone: writes the tarball
npm install /path/to/clone/packages/pq-webauthn/purser-pq-webauthn-0.1.0.tgz     # in your project
```

Node.js `^22.20.0 || >=24.5.0`; ESM only, with TypeScript declarations. Only WebCrypto and one pinned dependency
(`@noble/post-quantum` 0.7.1, loaded with a dynamic `import()` only when an ML-DSA key is checked), so the same code
runs in Workers, Deno, Bun and browsers too.

## Try it (runs as is)

No device ships ML-DSA passkeys yet, so here `@noble/post-quantum` (installed with this package) plays the passkey:
it signs a WebAuthn assertion with an ML-DSA-65 key, and the package verifies it, then refuses it for another
challenge. Save it as `example.mjs` and run `node example.mjs`.

<!-- example: run by check-pack -->
```js
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js"; // installed with purser-pq-webauthn; here it plays the passkey
import { toBase64url as b64, verifyAssertion } from "purser-pq-webauthn";

const rp = { rpId: "example.com", origin: "https://example.com", challenge: "c2lnbi1pbi0x" };
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const key = ml_dsa65.keygen(crypto.getRandomValues(new Uint8Array(32)));
const stored = { id: "cred-1", signCount: 0, publicKey: new Uint8Array([0xa3, 1, 7, 3, 0x38, 0x30, 0x20, 0x59, 0x07, 0xa0, ...key.publicKey]) }; // COSE AKP, alg -49
const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: "webauthn.get", challenge: rp.challenge, origin: rp.origin }));
const authenticatorData = new Uint8Array([...(await sha256(new TextEncoder().encode(rp.rpId))), 0x05, 0, 0, 0, 1]); // UP + UV, counter 1
const signature = ml_dsa65.sign(new Uint8Array([...authenticatorData, ...(await sha256(clientDataJSON))]), key.secretKey);
const assertion = { id: "cred-1", response: { clientDataJSON: b64(clientDataJSON), authenticatorData: b64(authenticatorData), signature: b64(signature) } };

console.log(await verifyAssertion(assertion, stored, rp));                                 // { ok: true, algorithm: 'ML-DSA-65', newSignCount: 1, ... }
console.log(await verifyAssertion(assertion, stored, { ...rp, challenge: "YW5vdGhlcg" })); // { ok: false, code: 'challenge-mismatch', ... }
```

This exact block is run from the packed tarball, outside the repository, before every publish
(`npm run check-pack`).

## In a relying party

```ts
import { PUB_KEY_CRED_PARAMS, verifyRegistration, verifyHybridAssertion } from "purser-pq-webauthn";

const expected = { challenge, origin: "https://example.com", rpId: "example.com" };
// 1. Registration: navigator.credentials.create({ publicKey: { pubKeyCredParams: PUB_KEY_CRED_PARAMS, ... } }).
const reg = await verifyRegistration(registrationResponseJSON, expected);
if (!reg.ok) throw new Error(`${reg.code}: ${reg.reason}`);
await db.saveCredential(userId, reg.credential); // { id, publicKey, signCount }
console.log(reg.algorithm, reg.fingerprint);      // "ML-DSA-65", SHA-256 of the RFC 9881 SubjectPublicKeyInfo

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

## API

Every verifier returns `{ ok: true, ... }` or `{ ok: false, code, reason }` and never throws on bad input. Byte
arguments (`BytesLike`) are a `Uint8Array`, an `ArrayBuffer` or a base64url string, as a page serialises them.

### Ceremonies

| Export | What it does |
|---|---|
| `verifyRegistration(response, expected)` | Checks `navigator.credentials.create()`'s answer (attestation `"none"` only): clientDataJSON type, challenge and origin; rpIdHash; UP, UV (required by default), the BE/BS rule; the COSE key. Returns `credential` (`{ id, publicKey, signCount }` to store), `alg`, `algorithm`, `postQuantum`, `fingerprint`, `aaguid`, `userVerified`, `backupEligible`, `backedUp`. `expected.algorithms` narrows the accepted algorithms (default `DEFAULT_ALGORITHMS`). |
| `verifyAssertion(response, stored, expected)` | Checks `navigator.credentials.get()`'s answer against one stored credential: the ceremony, the signature counter, then the signature over `authenticatorData \|\| SHA-256(clientDataJSON)`. Returns `credentialId`, `alg`, `algorithm`, `postQuantum`, `newSignCount` (store it), `userVerified`, `backupEligible`, `backedUp`. |
| `verifyHybridAssertion({ policy, enrolled, responses, expected })` | Several assertions over one challenge, one per credential, held to the policy. Returns `level` (`"classical"`, `"pq"` or `"hybrid"`), `required` and `legs` (one `verifyAssertion` result each). |
| `assertNoDowngrade(policy, before, after)` | For credential management: refuses a change that removes the user's last post-quantum credential while the policy refuses downgrade. |
| `requiredLevel(policy, enrolled)`, `levelOf(kinds)` | The level a policy asks of a user with these credentials; the level a set of credential kinds amounts to. |
| `signCountOk(stored, received)` | The counter rule (WebAuthn section 7.2): it only moves forward, unless both are 0. |

`expected` is `{ challenge, origin, rpId, requireUserVerification?, allowCrossOrigin? }`; `origin` may be a list.
A `HybridPolicy` is `{ mode: "any" | "pq-required" | "hybrid-required", refuseDowngrade?: boolean }`
(`refuseDowngrade` defaults to `true`).

### Keys and building blocks

| Export | What it does |
|---|---|
| `parseCosePublicKey(bytes)` | A COSE key as RFC 9964 (AKP, ML-DSA) or RFC 9053 (EC2, ES256) defines it; throws `PqWebAuthnError` otherwise. |
| `spkiFingerprint(key)`, `spki(key)`, `oidBytes(oid)` | SHA-256 (hex) of the key's SubjectPublicKeyInfo, encoded as RFC 9881 section 4 says for ML-DSA and RFC 5480 for P-256; the SPKI itself; an OID's DER bytes. |
| `verifySignature(key, data, signature)` | One signature: pure ML-DSA with the empty context, or ES256 (DER). Resolves to a boolean. |
| `setMlDsaLoader(load)`, `loadMlDsa()` | Swap the ML-DSA verifier (a platform WebCrypto ML-DSA when one exists, or a test double); `null` restores the default. |
| `PUB_KEY_CRED_PARAMS`, `DEFAULT_ALGORITHMS` | What to ask the browser for at registration, in order of preference: ML-DSA-65, -87, -44, then ES256. |
| `COSE_ALG`, `COSE_KTY`, `ML_DSA`, `algName`, `isMlDsaAlg`, `isPostQuantum` | The COSE numbers, each ML-DSA parameter set's sizes, OID and NIST category, and small predicates. |
| `parseAuthenticatorData`, `parseClientData`, `challengeString` | The parsers the verifiers use. |
| `decodeFirst`, `decodeOne`, `fromBase64url`, `toBase64url` | The strict CBOR decoder (definite lengths, no duplicate keys) and base64url helpers. |
| `PqWebAuthnError`, `RefusalCode` | What the parsers throw; the codes a verifier returns. |

Refusal codes: `bad-input`, `bad-cbor`, `bad-cose-key`, `unsupported-algorithm`, `unsupported-attestation`,
`bad-authenticator-data`, `bad-client-data`, `type-mismatch`, `challenge-mismatch`, `origin-mismatch`,
`cross-origin`, `rp-id-mismatch`, `user-not-present`, `user-not-verified`, `credential-id-mismatch`,
`sign-count-regressed`, `bad-signature`, `pq-library-missing`, `unknown-credential`, `duplicate-credential`,
`hybrid-leg-missing`, `downgrade-refused`.

## Security model and limits

What it guarantees, when its inputs are what your server issued and stored:

- A signature is accepted only over `authenticatorData || SHA-256(clientDataJSON)` for your challenge, your origin and
  your RP id, with user presence, and user verification unless you turn that off.
- A COSE key is accepted only in its RFC 9964 or RFC 9053 form: an ML-DSA key's alg and size must agree, and a key
  that carries private material is refused.
- Under a hybrid policy, both legs must verify over the same challenge; a user who has a post-quantum credential
  cannot be signed in, or have it removed, with less.
- A counter that goes back is refused.

What stays yours, or is out of scope:

- **Challenges, sessions and replay.** Issue a fresh random challenge per ceremony, store it server-side and use it
  once. This package compares; it does not remember.
- **Attestation.** Only `"none"`: no packed, TPM or Apple attestation and no trust chains, so it says nothing about
  which device made a key.
- **Algorithms.** ES256 is the only classical algorithm (no RS256, no EdDSA). No HashML-DSA and no non-empty ML-DSA
  context: RFC 9964 uses neither.
- **The cryptography underneath.** ML-DSA is `@noble/post-quantum` (pure JavaScript; no claim of constant-time
  behaviour from JavaScript, though a verifier handles only public data); ES256 is your platform's WebCrypto.
- **Not audited, no real devices.** See the status note above.

Report a vulnerability privately: [SECURITY.md](https://github.com/agamemnon-coder/x402-business-agents/blob/main/SECURITY.md).

## Test vectors and tests

Run from the repository root with `npx vitest run packages/pq-webauthn` (no network):

- **C2SP Wycheproof ML-DSA verify** (`mldsa_44_verify`, `mldsa_65_verify`, `mldsa_87_verify`): all 411 cases without a
  context give Wycheproof's verdict through this package's own path (the key wrapped as a COSE AKP key, parsed, then
  `verifySignature`): the 22 valid signatures verify and the 389 invalid cases are refused, among them public keys one
  byte short or long. The 15 cases with a context are not applicable: RFC 9964 signs with the empty
  context. (`test/vectors.test.ts`)
- **NIST ACVP ML-DSA sigVer**, external interface, pure: all 15 committed cases are refused, including the 3 that ACVP
  marks as passing, because they are signed under a non-empty context (the test checks that they do verify under
  their context with `@noble/post-quantum` directly). A signature made for another context is not a WebAuthn
  signature.
- The vectors are the repository's committed selection from NIST's ACVP-Server and C2SP Wycheproof, each source pinned
  by commit and SHA-256 in `test/fixtures/pq-vectors/provenance.json`. The repository's own vector tests
  (`test/pq-vectors.test.ts`) run the same files, key generation and signing included, against `@noble/post-quantum`
  directly.
- RFC 9881's own ML-DSA-65 example: the SPKI fingerprint matches.
- Round trips with a software authenticator (built independently of this package's code) for ES256 and ML-DSA-44, -65
  and -87, and every refusal: another RP id or origin, UV missing, a signature over another challenge, a counter going
  back, a key with `priv`, alg and size mismatched, ES256 alone under a hybrid policy, a downgrade, a missing library.
- Agreement with the Purser application's own post-quantum passkey checks (`src/passkey/mlDsa.ts`), from which this
  package was extracted, on shared vectors.
- The packed tarball: only `dist/`, README, CHANGELOG, LICENSE and package.json; the example above runs from it
  outside the repository (`npm run check-pack`).

## Provenance

Published from GitHub Actions ([publish.yml](https://github.com/agamemnon-coder/x402-business-agents/blob/main/.github/workflows/publish.yml))
with npm **trusted publishing** (OpenID Connect, no npm token stored anywhere) and **npm provenance**: each version
after the first carries a Sigstore-signed statement of the repository, commit and workflow run that built it. Check
it on the package's npm page, or with `npm audit signatures` in a project that installs it. The first version, 0.1.0,
is published by hand by the maintainer (npm only lets a trusted publisher be added to a package that exists), so it has
no provenance statement.

Source: [packages/pq-webauthn](https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-webauthn)
in the Purser repository. Changes: [CHANGELOG.md](CHANGELOG.md).

## Licence

MIT. Copyright 2026 Max Geurtsen.
