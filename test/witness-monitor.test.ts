// The cosigning witnesses are watched like the notaries (P20-015): a witness that fails to take a key-log head, or
// refuses one as not extending what it saw (a split view), is counted, recorded as a security event and raised by
// Sentinel Guard. Breaks if a failure or a refusal is swallowed, or if Guard does not raise it.
import { afterEach, describe, expect, it } from "vitest";
import { onKeyLogHead, publishKeyLogHead, WitnessRefusedHead, type KeyLogHeadForWitness } from "../cloud/src/keylog/witness.js";
import { runDetectors } from "../src/guard/detectors.js";
import { toGuardEvent } from "../src/guard/types.js";

const H = { head: { log: "l", size: 3, root: "r", ts: "2026-12-10T10:00:00.000Z" }, public_keys: { ed25519: "e", ml_dsa_65: "m" } } as unknown as KeyLogHeadForWitness;
let stops: (() => void)[] = [];
afterEach(() => { for (const s of stops) s(); stops = []; });

describe("witness health", () => {
  it("counts a witness that fails and one that refuses the head, apart", async () => {
    stops.push(onKeyLogHead(() => undefined));
    stops.push(onKeyLogHead(() => { throw new Error("timeout"); }));
    stops.push(onKeyLogHead(() => { throw new WitnessRefusedHead("does not extend size 4"); }));
    expect(await publishKeyLogHead(H)).toEqual({ handed: 1, failed: 1, refused: 1 });
  });

  it("Sentinel Guard raises witness trouble: one unavailable is medium, a refusal (a split view) is critical", () => {
    const now = new Date("2026-12-10T10:05:00Z");
    const ev = (id: string, kind: string) => toGuardEvent({ id, tenant: "t_acme", at: "2026-12-10T10:00:00.000Z", source: "audit", kind })!;
    const one = runDetectors([ev("audit:1", "witness.unavailable")], now).filter((f) => f.kind === "witness-trouble");
    expect(one.map((f) => f.severity)).toEqual(["medium"]);
    const split = runDetectors([ev("audit:2", "witness.disagreement")], now).filter((f) => f.kind === "witness-split-view");
    expect(split.map((f) => f.severity)).toEqual(["critical"]);
  });
});
