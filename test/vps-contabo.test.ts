// Purser VPS (appliance/workstation/src/vps.ts): Contabo's sign-in and API through the given HTTP client (faked here,
// no network): the password grant, a bearer token reused until it expires, an x-request-id on every call; instances
// parsed with zod; ids and actions checked before they reach a URL; errors that say only the status, never a secret;
// an .rdp file with the address and the user only; power actions gated with PIN and key.
import { describe, expect, it } from "vitest";
import { ACTIONS, contabo, rdpFile, AUTH_URL } from "../appliance/workstation/src/vps.js";
import type { Http } from "../appliance/workstation/src/claude.js";
import { Outward } from "../appliance/workstation/src/gated.js";
import { actionById } from "../appliance/workstation/src/actions.js";

const creds = { client_id: "cid", client_secret: "csecret-xyz", api_user: "owner@example.com", api_password: "pw-very-secret" };
function fake(status = 200) {
  const seen: { method: string; url: string; headers: Record<string, string>; body?: string }[] = [];
  const http: Http = async (r) => {
    seen.push(r);
    if (r.url === AUTH_URL) return { status: 200, body: JSON.stringify({ access_token: "tok-abcdefghijk", expires_in: 300 }) };
    if (status !== 200) return { status, body: "{\"message\":\"csecret-xyz pw-very-secret\"}" };
    if (r.url.endsWith("/compute/instances?size=100")) return { status: 200, body: JSON.stringify({ data: [{ instanceId: 202612, displayName: "Purser N1", region: "EU", dataCenter: "Nuremberg", productName: "Cloud VPS 20", status: "running", osType: "Windows", cpuCores: 6, ramMb: 12288, diskMb: 102400, defaultUser: "Administrator", ipConfig: { v4: { ip: "203.0.113.25" } }, extra: "<script>" }, { nonsense: true }] }) };
    if (r.url.includes("/snapshots") && r.method === "GET") return { status: 200, body: JSON.stringify({ data: [{ snapshotId: "snap1", name: "before-update", createdDate: "2026-12-01" }] }) };
    return { status: 204, body: "" };
  };
  return { http, seen };
}

describe("Purser VPS, Contabo", () => {
  it("signs in with the password grant once, then calls with a bearer token and a request id", async () => {
    const f = fake(), c = contabo(f.http, creds);
    const s = await c.servers(); await c.snapshots(202612);
    expect(f.seen.filter((r) => r.url === AUTH_URL)).toHaveLength(1);
    expect(f.seen[0]!.body).toContain("grant_type=password");
    for (const r of f.seen.slice(1)) { expect(r.headers.authorization).toBe("Bearer tok-abcdefghijk"); expect(r.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/); }
    expect(s).toEqual([expect.objectContaining({ id: 202612, name: "Purser N1", status: "running", windows: true, ip: "203.0.113.25", ramGb: 12, diskGb: 100 })]);
    expect(JSON.stringify(s)).not.toContain("<script>");
  });

  it("power actions and snapshots go to the right URL; ids and actions are checked first", async () => {
    const f = fake(), c = contabo(f.http, creds);
    await c.power(202612, "restart"); await c.snapshot(202612, "before patch");
    expect(f.seen.map((r) => `${r.method} ${r.url}`).slice(1)).toEqual(["POST https://api.contabo.com/v1/compute/instances/202612/actions/restart", "POST https://api.contabo.com/v1/compute/instances/202612/snapshots"]);
    await expect(c.power(-1, "start")).rejects.toThrow();
    await expect(c.power(1, "format" as never)).rejects.toThrow();
    await expect(c.snapshot(1, "../../x")).rejects.toThrow();
  });

  it("an error says the status only, never a secret", async () => {
    const f = fake(500), c = contabo(f.http, creds);
    const e = await c.servers().catch((x: Error) => x.message);
    expect(e).toBe("Contabo answered HTTP 500");
  });

  it("an .rdp file holds the address and the user, never a password; a server without IPv4 has none", () => {
    const f = rdpFile({ ip: "203.0.113.25", user: "Administrator", name: "N1" });
    expect(f).toContain("full address:s:203.0.113.25:3389"); expect(f).toContain("username:s:Administrator"); expect(f).not.toMatch(/password/i);
    expect(() => rdpFile({ ip: "203.0.113.25;rm", user: "x", name: "n" })).toThrow();
  });

  it("power actions and snapshots need PIN and key on the secure screen", () => {
    expect(actionById("call.vps.power")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(actionById("call.vps.snapshot")).toMatchObject({ gate: "pin+key" });
    expect(actionById("call.vps.list")!.gate).toBe("none");
    for (const a of ACTIONS) expect(Outward.safeParse({ kind: "vps.power", instance: 202612, action: a }).success).toBe(true);
    expect(Outward.safeParse({ kind: "vps.power", instance: 202612, action: "reinstall" }).success).toBe(false);
  });
});
