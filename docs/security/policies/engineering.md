# Engineering policies: runtimes, forks, deprecation (P17-032, P17-037, P18-002)

## Runtimes and builds (P18-002)
- **Node:** the version in `.nvmrc`, an active LTS line; moved to the next LTS within 3 months of it becoming active.
- **TypeScript:** strict mode, `noEmit` typecheck in CI; ES modules.
- **Rust (firmware, hardware tools):** builds with locked dependencies (`--locked`, the committed `Cargo.lock`); the
  release profile is whatever each crate's `Cargo.toml` sets, recorded per release in its SBOM. A pinned toolchain file
  per crate is still to come.
- **Workers:** the `compatibility_date` in each wrangler config, moved forward deliberately in a reviewed PR.

## Forks (P17-037)
Purser does not fork a dependency to patch it. In order: upgrade; an `overrides` pin with a reason and an expiry;
vendoring a small reviewed file with its licence and origin; a fork only for an abandoned package with no
alternative, named in the SBOM, re-checked monthly. A dependency with no release for 24 months and open security
issues is replaced.

## Deprecation of APIs and SDKs (P17-032)
- A public route or SDK function is deprecated with at least **6 months'** notice before removal.
- The signal will be machine-readable: a `Deprecation` and `Sunset` response header (RFC 9745 / RFC 8594) on the
  route, and `@deprecated` in the SDK types; the changelog names the replacement. (No route is deprecated yet.)
- A security fix can remove a route sooner; affected companies are told directly.
