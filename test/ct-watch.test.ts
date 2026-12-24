// P04-011: the CT watch flags a certificate from an issuer Purser does not use, ignores old ones, and fails loud on
// an unreachable log. Fakes only.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { readFileSync } from "node:fs";
import { RETRY_WAITS_MS, TOTAL_MS, WINDOW_DAYS, ctWatch, unexpected } from "../src/ops/ctWatch.js";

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
  it("a log that takes the request and never answers, or never ends its answer, ends in an error within the time given", async () => {
    let asked = 0;
    const server = createServer((_q, r) => { if (asked++) { r.writeHead(200, { "content-type": "application/json" }); r.write("["); } });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`, t0 = performance.now();
    try {
      const out = await ctWatch((_u, signal) => fetch(url, { signal }), NOW, { sleep: async () => {}, tryMs: 100, totalMs: 200_000 });
      expect(out).toMatchObject({ checked: [], findings: [] });
      expect(out.errors).toEqual([expect.stringMatching(/no full answer in 0 s \(5 tries\)/)]);
      expect(asked).toBe(RETRY_WAITS_MS.length + 1);
      expect(performance.now() - t0).toBeLessThan(20_000);
    } finally { server.closeAllConnections(); server.close(); }
  });
  it("stops asking when its time is up, long before the job is stopped", async () => {
    const out = await ctWatch(async () => ({ ok: false, status: 503, json: async () => null }), NOW, { sleep: async () => {}, totalMs: 20_000 });
    expect(out.errors).toEqual(["purseragent.com: crt.sh 503 (2 tries)"]);
    const minutes = (parse(readFileSync(".github/workflows/ct-watch.yml", "utf8")) as { jobs: { watch: { "timeout-minutes": number } } }).jobs.watch["timeout-minutes"];
    expect(TOTAL_MS).toBeLessThanOrEqual((minutes * 60_000) / 2);
  });
  it("looks back far enough that a certificate logged on a day the log could not be read is still named later", async () => {
    const at = new Date(NOW.getTime() - (WINDOW_DAYS - 1) * 86_400_000).toISOString();
    const out = await ctWatch(async () => ({ ok: true, status: 200, json: async () => [cert(9, "C=XX, O=Rogue CA, CN=Evil", at)] }), NOW);
    expect(WINDOW_DAYS).toBeGreaterThanOrEqual(7);
    expect(out.findings.map((f) => f.id)).toEqual([9]);
  });
});
