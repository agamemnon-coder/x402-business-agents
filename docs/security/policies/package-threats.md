# Typosquatting, dependency confusion and malicious packages (P17-004, P17-005)

- **One registry.** `.npmrc` pins `registry=https://registry.npmjs.org/`; no scoped or private registry exists, so a
  dependency-confusion package has nowhere to come from. A test checks it (`test/npm-registry.test.ts`).
- **Lockfiles only.** `npm ci` everywhere; a lockfile change is a reviewed diff. Dependabot updates wait a cooldown.
- **New dependency review.** A new direct dependency names in its PR: the publisher, weekly downloads, the repository
  link, and why the standard library or an existing dependency does not do. Names one edit away from a popular package
  are checked by hand against the intended one.
- **Install scripts.** None runs, in CI or on a clone: `.npmrc` says `ignore-scripts=true` and every `npm ci` in a
  workflow, a script or an image says `--ignore-scripts` itself. Nothing we use needs one
  ([dependencies.md](../../dependencies.md), "No script runs at install"). Something that ever does is run as a step of
  its own, by name, after the install.
- **What is inside.** Each new package in a lockfile is unpacked and compared with the version before it, and nothing in
  it is run ([dependencies.md](../../dependencies.md), "What is inside an update").
- **Publishing** uses OIDC trusted publishing with provenance (`publish.yml`); no npm token is stored.
