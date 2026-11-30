// Vitest setup (vitest.config.ts setupFiles): Purser Cloud seals the secrets a company gives it (webhook secret, alert
// targets, chat hooks; cloud/src/sealedFields.ts) with OAUTH_TOKEN_KEY, as a deployed Worker with that secret set does.
// A test value (32 bytes, base64), not a secret; a test that needs the key absent sets useFieldKey(null).
process.env.OAUTH_TOKEN_KEY ??= "dml0ZXN0LWZpZWxkLXNlYWwta2V5LW5vdC1zZWNyZXQ=";
