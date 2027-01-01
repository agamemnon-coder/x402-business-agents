# The bank call without one trusted party (research)

**A prototype, off by default, and not on the money path: it never approves or pays.** The engine and a notary hold the TLS session
to a bank together, so neither alone can send a request or make up the bank's answer. It has only met a fake bank on our own machine.

- The idea, its limits and the measurements: [docs/security/mpc-tls.md](../docs/security/mpc-tls.md).
- The session: `demo/`. The check of its receipt: `verify/`, and as WebAssembly in `wasm/` (`npm run mpc-tls:wasm` builds it again).
- Tests, with the receipts it refuses: [test/mpc-tls.test.ts](../test/mpc-tls.test.ts).
