# OWASP API Security Top 10 (2023): where Purser stands (P11-002)

| Risk | Purser Cloud's answer | Shown by |
|---|---|---|
| API1 Broken object level authorization | every query carries the caller's tenant id; one engine per company | `test/cloud-tenancy*.test.ts`, the router-generated matrix |
| API2 Broken authentication | sessions HMAC-signed; passkeys; keys hashed, scoped, expiring; step-up for sensitive routes | `test/cloud-route-auth.test.ts`, step-up tests |
| API3 Broken object property level authorization | strict zod bodies (`.strict()`): unknown fields refused | route tests refusing extra fields |
| API4 Unrestricted resource consumption | edge rate limit, per-route limits, body caps, quotas (pilot 100 invoices/month) | rate and quota tests |
| API5 Broken function level authorization | each route names its need (role/scope); admin routes need a named admin's passkey in production | `test/cloud-route-auth.test.ts`, admin passkey tests |
| API6 Unrestricted access to sensitive business flows | payments need the CFO's passkey over exact terms; caps and cooling-off | money-path tests |
| API7 Server-side request forgery | outbound hosts fixed in code; no user-supplied URL fetched except allow-listed webhooks with https checks | alert target tests |
| API8 Security misconfiguration | baseline headers, CSP, no samples in production, config integrity manifest | `test/cloud-production-samples.test.ts`, config-integrity |
| API9 Improper inventory management | OpenAPI generated from the router; every route documented with its scope | `test/cloud-docs.test.ts`, `openapi/` |
| API10 Unsafe consumption of APIs | bank answers read back, never trusted from webhooks; zod on partner answers | webhook and Airwallex contract tests |
