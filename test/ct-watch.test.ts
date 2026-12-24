// P04-011: the CT watch flags a certificate from an issuer Purser does not use, ignores old ones, and fails loud on
// an unreachable log. Fakes only.
import { describe, expect, it } from "vitest";
import { ctWatch, unexpected } from "../src/ops/ctWatch.js";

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
    const out = await ctWatch(async () => ({ ok: false, status: 503, json: async () => null }), NOW);
    expect(out.errors).toEqual(["purseragent.com: crt.sh 503"]);
    expect(out.findings).toEqual([]);
  });
  it("asks crt.sh for every subdomain", async () => {
    const urls: string[] = [];
    await ctWatch(async (u) => { urls.push(u); return { ok: true, status: 200, json: async () => [] }; }, NOW);
    expect(urls).toEqual(["https://crt.sh/?q=%25.purseragent.com&output=json"]);
  });
});
