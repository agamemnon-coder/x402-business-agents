---
slug: cfo-passkey-signature-ai-payment
lang: en
description: How a CFO approves a payment an AI agent proposed, with a passkey (Face ID) over SHA-256 of the exact terms, and why one changed cent afterwards means nothing is paid. With Purser's code.
---

# How does a CFO approve an AI payment with a passkey?

**Short answer:** the payment's exact terms are turned into one SHA-256 hash, and the CFO's passkey (Face ID,
WebAuthn with user verification) signs that hash. The payment can only run on terms that hash to the same
value. Change one cent, the payee or the date afterwards and the hash no longer matches, so nothing is paid.

## Step by step, as Purser does it

1. **The terms are fixed.** An agent's proposal, its payee, amount, currency and expiry among its terms, is written as
   canonical JSON and hashed: [`termsHash`](../../../src/lib/terms.ts).
2. **The challenge is derived from the hash.** The passkey signs SHA-256("purser/approve/v1" || terms_sha256)
   ([`approvalChallengeOf`](../../../src/lib/challengeDomain.ts)). The tag keeps an approval from ever being mistaken for a
   sign-in, which signs under its own tag.
3. **The signature is verified.** [`verifyApprovalSignature`](../../../src/passkey/webauthn.ts) accepts it only if the
   passkey signed that challenge, with user verification on, from the passkey enrolled for the CFO.
4. **The executor checks again.** Before the bank is called, [`beginExecution`](../../../src/policy/approvals.ts)
   re-hashes the stored terms and runs nothing unless they match the signed hash, inside the approval's window.

## Why a passkey and not a button

A button in a dashboard can be pressed by anyone who has the session, including an agent with a browser tool. A
passkey signature is made on the CFO's own device with Face ID, over the exact terms, and the server can check it
later. In Purser no model, agent, tool or API can approve; an API key can never carry the approve scope
([auth.md](https://purseragent.com/auth.md)).

## Two people above a threshold

Above a further threshold a second person signs the same terms too (four eyes). In the recorded main run of
3 November 2026, proposal P-0002 was signed by two people with their passkeys, 1 of 2 and then 2 of 2, before it ran on
the testnet ([run record](../../runs/2026-11-03-main-run.md)).

Test money only: the Airwallex sandbox and the Alta testnet. The full list of money-path promises, each with its code
and tests: [docs/assurance.md](../../assurance.md).
