// P04-011: the CT watch flags a certificate from an issuer Purser does not use, ignores old ones, and fails loud on
// an unreachable log. Fakes only.
import { describe, expect, it } from "vitest";
import { RETRY_WAITS_MS, WINDOW_DAYS, ctWatch, unexpected } from "../src/ops/ctWatch.js";

const NOW = new Date("2026-12-10T12:00:00Z");
const cert = (id: number, issuer: string, at: string) => ({ id, issuer_name: issuer, common_name: "app.purseragent.com", name_value: "app.purseragent.com", not_before: at, entry_timestamp: at });

describe("Certificate Transparency watch", () => {
  it("flags only a recent certificate from an unexpected issuer", () => {
    const f = unexpected("purseragent.com", [
      cert(1, "C=US, O=Google Trust Services, CN=WE1", "2026-12-10T01:00:00Z"),
      cert(2, "C=XX, O=Rogue CA, CN=Evil", "2026-12-10T02:00:00Z"),
      cert(3, "C=XX, O=Rogue CA, CN=Evil", "2026-11-01T02:00:00Z"),
    ], new Date("2026-12-08T12:00:00Z"));
    expect(f.map((x) => x.id)).toEqual([2]);
  });
  it("reports an unreachable log as an error, never as all clear", async () => {
    const out = await ctWatch(async () => ({ ok: false, status: 503, json: async () => null }), NOW, { sleep: async () => {} });
    expect(out.errors).toEqual([`purseragent.com: crt.sh 503 (${RETRY_WAITS_MS.length + 1} tries)`]);
    expect(out.findings).toEqual([]);
  });
  it("asks crt.sh for every subdomain", async () => {
    const urls: string[] = [];
    await ctWatch(async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => [] }; }, NOW);
    expect(urls).toEqual(["https://crt.sh/?q=%25.purseragent.com&output=json"]);
  });
  // 24 Dec 2026: crt.sh answers 404, 502 and 503 under load, and one such answer failed the run of 20, 22 and 24 Dec.
  it("asks again after a refusal, a dropped connection or a page that is no list, and still sees the certificate", async () => {
    const waits: number[] = [];
    const answers = [
      async () => ({ ok: false, status: 404, json: async () => null }),
      async () => { throw new Error("reset"); },
      async () => ({ ok: true, status: 200, json: async () => ({ busy: true }) }),
      async () => ({ ok: true, status: 200, json: async () => [cert(2, "C=XX, O=Rogue CA, CN=Evil", "2026-12-10T02:00:00Z")] }),
    ];
    const out = await ctWatch(() => answers.shift()!(), NOW, { sleep: async (ms) => { waits.push(ms); } });
    expect(out.errors).toEqual([]);
    expect(out.findings.map((f) => f.id)).toEqual([2]);
    expect(waits).toEqual(RETRY_WAITS_MS.slice(0, 3));
  });
  it("looks back far enough that a certificate logged on a day the log could not be read is still named later", async () => {
    const at = new Date(NOW.getTime() - (WINDOW_DAYS - 1) * 86_400_000).toISOString();
    const out = await ctWatch(async () => ({ ok: true, status: 200, json: async () => [cert(9, "C=XX, O=Rogue CA, CN=Evil", at)] }), NOW);
    expect(WINDOW_DAYS).toBeGreaterThanOrEqual(7);
    expect(out.findings.map((f) => f.id)).toEqual([9]);
  });
});
