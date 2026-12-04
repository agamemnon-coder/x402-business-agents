# Runbook: someone else may hold the Cloudflare account

**The worst case for Purser Cloud.** Whoever holds the account reads the Worker's secrets (the sealing key, the
checkpoint secret), can serve another script to the approval page and can rewrite a company's history inside the
account. The zero-trust report names it ([cloudflare-account-rewrites-history, cloud-secrets-in-the-worker,
relay-serves-another-script](../../docs/zero-trust/report.json)); this is what to do.

## How you notice

- Cloudflare's own notices: a login from an unknown place, a new API token, a changed member, a deploy no workflow made
  (every deploy is `.github/workflows/deploy.yml`, with a signed build; one outside it is the alarm).
- The external evidence sink's daily heartbeat goes missing, or the sink holds objects the Worker did not write.
- The approval page's integrity check fails ([approval-page-integrity](../../test/approval-page-integrity.test.ts)), or a
  confirmation reaches the CFO for terms nobody meant.

## The first hour

1. **Tell the CFOs not to sign anything**, and pull the emergency stop on each runner (one Face ID each): payments wait.
2. **Take the account back**: Cloudflare's account recovery; remove unknown members and API tokens; rotate every API
   token the deploy uses (`CLOUDFLARE_API_TOKEN` in the repository's secrets, set by the owner).
3. **Rotate every Worker secret** as [key-compromise.md](key-compromise.md) says, sealing key and checkpoint secret
   with their `_PREVIOUS` values, then `SESSION_SECRET` (every session ends).
4. **Redeploy from a signed build** with the deploy workflow; check the served script's hash against the build.
5. **Compare history with what is outside the account**: the evidence sink's objects, the anchors on the testnet, the
   transparency log's entries, and each runner's own ledger (`npm run verify-audit`). Anything after the attacker
   arrived is suspect until it matches one of those.

## What still holds

Each runner's ledger, its checkpoints and the CFO's passkeys live outside Cloudflare; the rails' own controls (card
limits at Airwallex, mandates on chain) still bound every payment; a hybrid checkpoint pins audit rows a rewrite does
not match.

## Over when

The account holds only known members and tokens, every secret is new, the served script is the signed build's, the
evidence sink and the anchors agree with the account's history, and the owner has told every company what happened.
