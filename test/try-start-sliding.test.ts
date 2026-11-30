// 30 Nov: the /try start limits counted per clock hour, and the address key changes with each UTC day's salt, so a
// script that started just before an hour (or midnight) and again just after got up to twice the limit (the red team's
// rate-ipv6-48 saw 24 starts against a limit of 20 when its run crossed 17:00 UTC). Each test failed before the fix.
import { describe, expect, it } from "vitest";
import { ADMIN_TOKEN, testCloud, type TestCloud } from "./support/cloud.js";

describe("the /try start limits count the last 60 minutes, across the hour and across midnight", () => {
  const tryCloud = () => testCloud({ engine: true, tryIt: { claude: false } });
  const start = (t: TestCloud, ip: string) => t.req("POST", "/v1/try/start", { body: {}, headers: { "cf-connecting-ip": ip } });
  const set = async (t: TestCloud, key: string, value: string | number) => {
    const r = await t.req("POST", "/v1/try/admin", { key: ADMIN_TOKEN, body: { op: "set", key, value } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
  };
  const at = (t: TestCloud, iso: string) => { t.clock.now = new Date(iso); };

  it("an address: three starts at 12:59, the fourth at 13:01 is refused; at 14:00 it may start again", async () => {
    const t = tryCloud();
    try {
      await set(t, "starts", "on");
      await set(t, "starts_per_address_hour", 3);
      at(t, "2026-11-08T12:59:20Z");
      for (let i = 1; i <= 3; i++) expect((await start(t, "198.51.100.20")).status, `start ${i}`).toBe(201);
      at(t, "2026-11-08T13:01:00Z");
      expect((await start(t, "198.51.100.20")).status).toBe(429);
      at(t, "2026-11-08T14:00:30Z");
      expect((await start(t, "198.51.100.20")).status).toBe(201);
    } finally { t.close(); }
  });

  it("a /48 rotating its /64s across 13:00 is held at the /48's limit", async () => {
    const t = tryCloud();
    try {
      await set(t, "starts", "on");
      await set(t, "starts_per_address_hour", 5);
      await set(t, "starts_per_48_hour", 3);
      at(t, "2026-11-08T12:59:40Z");
      for (let i = 1; i <= 3; i++) expect((await start(t, `2001:db8:cc:${i}::1`)).status, `start ${i}`).toBe(201);
      at(t, "2026-11-08T13:00:10Z");
      expect((await start(t, "2001:db8:cc:4::1")).status).toBe(429);
    } finally { t.close(); }
  });

  it("across midnight, when the day's salt and so the address key change, the hour before still counts", async () => {
    const t = tryCloud();
    try {
      await set(t, "starts", "on");
      await set(t, "starts_per_address_hour", 3);
      await set(t, "starts_per_48_hour", 3);
      at(t, "2026-11-08T23:59:30Z");
      for (let i = 1; i <= 3; i++) expect((await start(t, "198.51.100.21")).status, `start ${i}`).toBe(201);
      for (let i = 1; i <= 2; i++) expect((await start(t, `2001:db8:dd:${i}::1`)).status, `v6 start ${i}`).toBe(201);
      at(t, "2026-11-09T00:00:30Z");
      expect((await start(t, "198.51.100.21")).status).toBe(429);
      expect((await start(t, "2001:db8:dd:3::1")).status).toBe(201);
      expect((await start(t, "2001:db8:dd:4::1")).status).toBe(429);
    } finally { t.close(); }
  });
});
