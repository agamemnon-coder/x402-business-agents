# Launching purser-pq-webauthn and purser-pq-scan

Drafts for the owner, written on 4 December 2026, before either package is on npm. Nothing here has been posted or
submitted. Every claim below is one the code and its tests show; update the drafts if that changes before posting
(for example once 0.1.0 is published: the package links work only from then).

- `purser-pq-webauthn`: [packages/pq-webauthn](../../packages/pq-webauthn/README.md)
- `purser-pq-scan`: [packages/pq-scan](../../packages/pq-scan/README.md)
- How they are published: [releasing.md](../releasing.md#purser-securitys-two-libraries-purser-pq-webauthn-and-purser-pq-scan)

## The launch post

Short enough for a forum or mailing list; the same text works as a GitHub Discussion or a blog post.

> **Two small open-source tools for the post-quantum move: ML-DSA passkey verification and a crypto inventory scanner**
>
> I maintain Purser, an open-source project where AI agents propose supplier payments and a person approves each one
> with a passkey. Moving those approvals towards post-quantum signatures meant writing two pieces that are useful on
> their own, so I have split them out as MIT-licensed npm packages. Both are version 0.1.0, experimental and not
> independently audited, and I would value review more than anything else.
>
> **purser-pq-webauthn** verifies WebAuthn registrations and assertions signed with ML-DSA (FIPS 204) keys in the
> COSE form RFC 9964 defines (key type AKP, algorithms -48, -49, -50), alongside ES256. It can require a hybrid
> sign-in, an ES256 assertion and an ML-DSA assertion over the same challenge, and refuses a downgrade once a user has
> a post-quantum credential. Every refusal comes back as a stable code rather than an exception. No passkey platform
> ships ML-DSA passkeys today, so it has only been tested against software authenticators and published test vectors:
> the C2SP Wycheproof ML-DSA verify cases go through its own COSE parsing and verification path. ML-DSA itself comes
> from @noble/post-quantum, its one dependency, pinned.
>
> **purser-pq-scan** reads a repository's source and writes a CycloneDX 1.6 CBOM, a readiness report with the NIST IR
> 8547 (draft) deprecation dates and a score, and SARIF for GitHub code scanning. It also runs as a GitHub Action. It
> matches patterns in source text: JavaScript and TypeScript are supported, Python, Go and Java only partly, and it
> cannot see inside dependencies, binaries or your TLS endpoints. It makes no network calls and has no dependencies.
>
> New versions are published from GitHub Actions with npm trusted publishing and provenance (0.1.0 was published by
> hand to claim the names, so it has none). Each README has a short example that the publish workflow runs from the
> packed tarball.
>
> - `npm install purser-pq-webauthn`, https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-webauthn
> - `npx purser-pq-scan .`, https://github.com/agamemnon-coder/x402-business-agents/tree/main/packages/pq-scan
>
> What would help most: a review of the WebAuthn checks and the hybrid and downgrade rules, interop vectors from
> anyone building an ML-DSA authenticator, and reports of cryptography the scanner misses in your language.
> Security issues: https://github.com/agamemnon-coder/x402-business-agents/blob/main/SECURITY.md

Before posting: check the two npm pages load, and adjust the provenance sentence to what npm shows for the versions
that are out.

## Where to share it

Post to a few places, one at a time, and answer questions there; do not cross-post the same text everywhere on one day.
Check each place's rules on announcements first: some lists ask for questions or discussion, not launches, so frame the
post as a request for review.

**FIDO and WebAuthn**

- FIDO Dev (fido-dev), the FIDO Alliance's public developer list: https://groups.google.com/a/fidoalliance.org/g/fido-dev
  (the FIDO Alliance lists it on https://fidoalliance.org/participate/community/).
- awesome-webauthn, a curated list of WebAuthn libraries: https://github.com/herrjemand/awesome-webauthn (a pull
  request adding purser-pq-webauthn under server libraries, once it is on npm).
- IETF COSE working group list, for the RFC 9964 key handling (a question or interop note, not an announcement):
  https://mailarchive.ietf.org/arch/browse/cose/

**Post-quantum**

- NIST's PQC Forum (pqc-forum), how to join: https://csrc.nist.gov/projects/post-quantum-cryptography/email-list
  (for the ML-DSA passkey angle and the test-vector results; it is a technical list).
- IETF PQUIP (Post-Quantum Use In Protocols): https://datatracker.ietf.org/wg/pquip/about/ (its list is
  pqc@ietf.org; its chat is on the IETF's Zulip). Relevant for hybrid signatures in an authentication protocol.
- The Post-Quantum Cryptography Alliance (Linux Foundation): https://pqca.org/ (its community channels are listed
  there).

**OpenSSF**

- The OpenSSF Slack, joined from https://slack.openssf.org/: the channel of the Security Tooling working group
  (https://github.com/ossf/wg-security-tooling) fits purser-pq-scan. Look up the current channel names after joining
  rather than guessing them.
- CycloneDX, for the CBOM output: https://cyclonedx.org/ (its community links are on the site).

## Claude for Open Source application: draft answers

Draft answers for two fields of the form. They describe the project as it is: new, one maintainer, a small community.
Replace anything that has changed by the time you submit, and add figures only from a record you can show.

### Reach and impact

> Purser is a young open-source project (MIT), started in late 2026, with one maintainer and a small community so far.
> Its reach today is modest; I would rather say that plainly than estimate it. What I think gives it impact beyond its
> size is two libraries split out of it for the post-quantum transition, both on npm under MIT:
>
> - purser-pq-webauthn lets a WebAuthn relying party verify ML-DSA passkeys in the RFC 9964 COSE form and enforce a
>   hybrid ES256 + ML-DSA sign-in that refuses downgrade. Passkeys are likely to be where many sites first meet
>   post-quantum signatures, and relying parties can prepare and test before devices ship. It is tested against
>   C2SP Wycheproof and NIST ACVP ML-DSA vectors through its own code path.
> - purser-pq-scan gives any repository a CycloneDX CBOM, a readiness report against NIST IR 8547's dates and SARIF
>   for GitHub code scanning, as a CLI or a GitHub Action, with no dependencies and no network access.
>
> Both are experimental and unaudited, and their READMEs say so, with the limits of each. The project's security
> practice is public: pinned and hardened CI, signed and attested releases, npm provenance through trusted
> publishing, an OpenSSF Best Practices entry, and a written threat model. The aim is that a team starting its
> post-quantum migration can take a small, readable, tested piece instead of writing its own.

### How the subscription will be used

> I am the only maintainer, so Claude is how one person keeps a security-sensitive codebase reviewed and tested. A
> person, me, reviews and merges every change; AI drafts in branches and never merges or changes settings. I would
> use the subscription for:
>
> - Claude Code for day-to-day maintenance of the two libraries: triaging issues, reproducing reports, writing the
>   refusal tests that each fix needs, and keeping the READMEs and changelogs accurate.
> - Reviewing changes against the project's written invariants (the checks a payment and a signature must pass), and
>   working through outside contributions quickly so that new contributors get an answer.
> - Extending test coverage: more of the official ML-DSA vectors, interop cases as authenticators appear, and the
>   scanner's partial Python, Go and Java support.
> - Preparing the libraries for an independent review: documentation of the security model, a list of known limits
>   and the evidence behind each claim.
>
> The repository documents how AI is used in it, and what it is not allowed to do, in docs/ai-engineering.md.
