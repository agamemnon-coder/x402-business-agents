# Typosquatting, dependency confusion and malicious packages (P17-004, P17-005)

- **One registry.** `.npmrc` pins `registry=https://registry.npmjs.org/`; no scoped or private registry exists, so a
  dependency-confusion package has nowhere to come from. A test checks it (`test/npm-registry.test.ts`).
- **Lockfiles only.** `npm ci` everywhere; a lockfile change is a reviewed diff. Dependabot updates wait a cooldown.
- **New dependency review.** A new direct dependency names in its PR: the publisher, weekly downloads, the repository
  link, and why the standard library or an existing dependency does not do. Names one edit away from a popular package
  are checked by hand against the intended one.
- **Install scripts.** `ignore-scripts` is not global (some build steps need them); each package with an install script
  is listed in the SBOM review.
- **Publishing** uses OIDC trusted publishing with provenance (`publish.yml`); no npm token is stored.
