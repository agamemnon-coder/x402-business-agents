// This laptop's last attestation on its own desk (X-591-053; appliance/workstation/src/attestationView.ts and Purser
// Cloud's GET /v1/security/device-attestation). Breaks if a failed, old, lost or unread proof is shown as good, if the
// laptop's own word is taken, if another caller or another laptop's key reads it, or if a lost report leaves it good.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { attestationView } from "../appliance/workstation/src/attestationView.js";
import type { DevicePolicy } from "../src/attest/deviceAttestation.js";
import { parsePublic, policyPcrDigest } from "../src/attest/tpm2.js";
import { stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const A = (o: object = {}, l: object | null = {}) => ({ device: "purser-thinkpad", as_of: "2026-12-25T10:10:00Z", pinned: true, latest: l && { ok: true, at: "2026-12-25T10:00:00Z", max_age_seconds: 1800, reason: null, ...l }, counts_now: true, reported_lost: false, ...o });

describe("the last attestation, in words", () => {
  it("is good only when Purser Cloud says it counts now and its time has not passed", () => {
    expect(attestationView(A())).toMatchObject({ state: "proved", level: "ok", at: "2026-12-25T10:00:00Z", until: "2026-12-25T10:30:00.000Z" });
    for (const [o, state] of [
      [A({ counts_now: false }), "old"], [A({ as_of: "2026-12-25T10:30:01Z" }), "old"], [A({ as_of: "2026-12-25T09:59:59Z" }), "old"],
      [A({ counts_now: true }, { ok: false, reason: "pcr11_not_blessed: PCR 11" }), "failed"], [A({ reported_lost: true }), "lost"],
      [A({ pinned: false }, null), "not_set"], [A({ counts_now: false }, null), "none"], [null, "not_read"], [{ ...A(), as_of: "now" }, "not_read"], [{ ok: true }, "not_read"],
    ] as const) { const v = attestationView(o); expect(v.state, JSON.stringify(o)).toBe(state); expect(v.level).not.toBe("ok"); }
  });
  it("says why it failed in words, and why it was not read", () => {
    expect(attestationView(A({}, { ok: false, reason: "pcr_not_allowed: PCR 7" })).reason).toMatch(/not on the list/);
    expect(attestationView(A({}, { ok: false, reason: "odd: something else" })).reason).toBe("odd: something else");
    expect(attestationView(null, "Purser Cloud answered HTTP 502").line).toMatch(/502\. Nothing is assumed/);
  });
  it("the page draws it as Purser Cloud's word, on the page that asks if this laptop is safe", () => {
    const js = readFileSync("appliance/workstation/ui/safe.js", "utf8");
    expect(js).toContain('k.call("attestation.read"');
    expect(js).toContain("What Purser Cloud last saw of this laptop");
  });
});

describe("GET /v1/security/device-attestation", () => {
  const LAPTOP = "purser-n2-thinkpad", ZERO = Buffer.alloc(32).toString("hex"), PATH = "/v1/security/device-attestation";
  let c: TestCloud, T: TestTenant;
  beforeEach(async () => { c = testCloud({ engine: true }); c.clock.now = new Date("2026-12-04T12:00:00Z"); T = await c.tenant("alpha"); });
  afterEach(() => c.close());
  const make = async (route: string, body: object) => { const r = await c.req("POST", route, { key: T.session, headers: await stepUpHeaders(c, T.session, T.ownerPasskey), body }); expect(r.status, JSON.stringify(r.json)).toBeLessThan(300); return r.json as { api_key: string }; };
  it("answers the laptop's own reading key only, with the engine's verdict of that laptop", { timeout: 60_000 }, async () => {
    const read = (await make("/v1/security/device-read-keys", { device: LAPTOP, name: "desk" })).api_key, attest = (await make("/v1/security/device-attest-keys", { device: LAPTOP, name: "timer" })).api_key;
    for (const key of [T.key, T.session, attest]) expect((await c.req("GET", PATH, { key })).status).toBe(403);
    expect((await c.req("GET", PATH, { key: read })).json).toMatchObject({ device: LAPTOP, pinned: false, latest: null, counts_now: false, reported_lost: false });
    const ak = parsePublic(readFileSync(new URL("fixtures/tpm2/ak.pub", import.meta.url)));
    const policy: DevicePolicy = { schema: "purser.device-attestation-policy/v1", device: LAPTOP, ak_name: ak.name.toString("hex"), ek_name: `000b${createHash("sha256").update(LAPTOP).digest("hex")}`, pcrs: { 0: [ZERO], 2: [ZERO], 7: [ZERO] }, pcr11_policies: [policyPcrDigest([11], new Map([[11, Buffer.alloc(32)]])).toString("hex")], max_age_seconds: 900 };
    await make("/v1/engine/notary/devices", { key_id: "ab".repeat(8), policy });
    expect(attestationView((await c.req("GET", PATH, { key: read })).json).state).toBe("none");
    // A quote that does not hold is recorded as failed, and the desk says so.
    const nonce = (await c.req("POST", `/v1/engine/notary/devices/${LAPTOP}/nonce`, { key: attest })).json.nonce as string;
    expect((await c.req("POST", `/v1/engine/notary/devices/${LAPTOP}/attest`, { key: attest, body: { nonce, evidence: { not: "a quote" } } })).json).toMatchObject({ ok: false });
    expect(attestationView((await c.req("GET", PATH, { key: read })).json)).toMatchObject({ state: "failed", level: "bad", device: LAPTOP });
    // Another laptop's key reads its own state, never this one's.
    const other = (await make("/v1/security/device-read-keys", { device: "purser-other", name: "other" })).api_key;
    expect((await c.req("GET", PATH, { key: other })).json).toMatchObject({ device: "purser-other", pinned: false, latest: null });
  });
});
