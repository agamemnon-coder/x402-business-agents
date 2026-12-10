# Outbound TLS: trust store and validation (P02-023)

- **Workers (kit11, purser-try, purser-cloud):** every outbound `fetch` uses Cloudflare's runtime TLS, which validates
  the chain against Cloudflare's maintained trust store and the hostname; there is no option to skip it, and Purser
  never sets one. Hosts are fixed in code (Airwallex, Google OAuth/KMS, ntfy, Axiom); a token endpoint cannot be
  redirected (`token_uri` is pinned for Google).
- **Node (runner, scripts):** Node's bundled CA store; `NODE_TLS_REJECT_UNAUTHORIZED` is never set to 0 (a test greps
  for it); a corporate proxy adds its CA by `NODE_EXTRA_CA_CERTS`, never by disabling checks.
- **Pins beyond TLS:** what must not be trusted on TLS alone is pinned at the message level: the KMS public key
  (`docs/security/kms-public-keys.json`), notary keys, attestation roots.
- **Open:** AMD attestation CRL checking (P05-033).
