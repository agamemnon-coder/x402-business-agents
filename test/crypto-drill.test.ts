// The crypto cut-over drill's test (npm run crypto-drill, scripts/crypto-drill.ts): run with PURSER_CRYPTO_DISABLE set
// to one or more schemes ("passkey-alg:-257", "sealed-format:v1", "record-suite:ed25519"), it proves that every verifier
// of each disabled scheme refuses it and names the switch, and that every other scheme is still accepted: the switch
// takes out what it names and nothing else. Without the variable (an ordinary test run) every genuine probe is accepted.
import { describe, expect, it } from "vitest";
import { CRYPTO_DISABLE_ENV, parseDisable } from "../src/config/cryptoAgility.js";
import { namesSwitch, PROBES } from "./support/cryptoProbes.js";

const disabled = new Set(parseDisable(process.env[CRYPTO_DISABLE_ENV] ?? "").map((d) => `${d.kind}:${d.id}`));
const SLOW = 120_000;

describe(`the crypto drill${disabled.size ? `, with ${[...disabled].join(", ")} switched off` : " (nothing switched off)"}`, () => {
  for (const p of PROBES) {
    const off = disabled.has(p.scheme);
    const indirect = !off && (p.needs ?? []).some((n) => disabled.has(n));
    if (off) {
      it(`refuses ${p.scheme} at ${p.where}, naming the switch`, async () => {
        const r = await p.run();
        expect(r.ok).toBe(false);
        expect({ reason: r.reason, names: namesSwitch(r.reason, p.scheme) }).toMatchObject({ names: true });
      }, SLOW);
    } else if (indirect) {
      it(`refuses ${p.scheme} at ${p.where}: it rests on ${(p.needs ?? []).filter((n) => disabled.has(n)).join(", ")}, switched off`, async () => {
        expect((await p.run()).ok).toBe(false);
      }, SLOW);
    } else if (p.genuine) {
      it(`still accepts ${p.scheme} at ${p.where}`, async () => {
        expect(await p.run()).toMatchObject({ ok: true });
      }, SLOW);
    }
  }
});
