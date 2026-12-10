# Randomness: the approved source and its health checks (P04-023)

**Approved source, one only:** the operating system's CSPRNG through WebCrypto `crypto.getRandomValues`, the same call
in Node, Cloudflare Workers and the browser (`src/crypto/random.ts`). Every key, nonce, challenge, token, salt and IV
draws from it; `test/randomness.test.ts` holds the call sites to it and keeps `Math.random` out of anything secret.
Rust code uses the OS through `getrandom` (the crates' own default), and the Purser OS appliance runs the same
TypeScript on Linux's kernel CRNG. No user-space entropy daemon, no hardware RNG read directly, no quantum RNG: once the
kernel CRNG is seeded it is unpredictable to any attacker, and an extra source adds code without adding strength.

**Health checks:** before the first bytes leave, a start-up self-test refuses a source whose draws are all zero, one
byte repeated, or equal; every later draw is compared with the previous one of the same size and refused if it repeats
or is a constant block (in the spirit of NIST SP 800-90B 4.4; not a conformance claim). A failure throws, nothing is
issued, and Sentinel Guard raises `csprng-failure` (critical) from the `csprng.health_failed` event.

**Not covered:** the kernel's own entropy estimation and seeding are trusted as Linux ships them; there is no separate
check that the appliance's kernel CRNG was seeded before the first draw beyond `getrandom`'s own blocking.
Written 10 December 2026 by Claude (an AI model) for the maintainer.
