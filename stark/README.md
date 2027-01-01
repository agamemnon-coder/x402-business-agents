# A proof per payment (research)

**Not part of the product: no payment waits on it, and it never lets money move.** This Rust program makes a STARK proof that a
payment met its company's policy, without showing the amount, the payee or the policy. Anyone can check it offline.

- What is proven, what is not, and what it costs: [docs/security/stark-proofs.md](../docs/security/stark-proofs.md).
- The prover and the statement: `src/`. The verifier as WebAssembly: `wasm/` (`npm run stark:wasm` builds it again).
- Tests, with two forged proofs that are refused: [test/stark-proof.test.ts](../test/stark-proof.test.ts).
