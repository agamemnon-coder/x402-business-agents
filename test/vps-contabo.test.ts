// Purser VPS (appliance/workstation/src/vps.ts): Contabo's sign-in and API through the given HTTP client (faked here,
// no network): the password grant, a bearer token reused until it expires, an x-request-id on every call; instances
// parsed with zod; ids and actions checked before they reach a URL; errors that say only the status, never a secret;
// an .rdp file with the address and the user only; power actions gated with PIN and key.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ACTIONS, contabo, rdpFile, AUTH_URL } from "../appliance/workstation/src/vps.js";
import type { Http } from "../appliance/workstation/src/claude.js";
import { describe as describe_, Outward } from "../appliance/workstation/src/gated.js";
import { OneAddress, WAY_BACK, type Rule } from "../appliance/workstation/src/vpsFirewall.js";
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

describe("the remote desktop open to one address only (X-591-136)", () => {
  const ID = "b943b25a-c8b5-4570-9135-4bbaa7615b81", ME = "198.51.100.7";
  const rule = (o: Partial<Rule> = {}): Rule => ({ protocol: "tcp", destPorts: ["3389"], srcCidr: { ipv4: ["AnyIPv4"], ipv6: ["AnyIPv6"] }, action: "accept", status: "active", displayName: "RDP", ...o });
  const wall = (rules: unknown[], o: Record<string, unknown> = {}) => ({ firewallId: ID, name: "Mine", status: "active", instances: [{ instanceId: 202612, name: "x" }], rules: { inbound: rules }, createdDate: "2026-12-01", ...o });
  /** The provider's firewall, faked: what a PUT sets is what the next GET says. */
  function provider(first: unknown, o: { put?: number; keep?: boolean } = {}) {
    let state = first; const seen: { method: string; url: string; body?: string }[] = [];
    const http: Http = async (r) => {
      if (r.url === AUTH_URL) return { status: 200, body: JSON.stringify({ access_token: "tok-abcdefghijk", expires_in: 300 }) };
      seen.push(r);
      if (r.method === "PUT") { if (o.put) return { status: o.put, body: "csecret-xyz pw-very-secret" }; if (!o.keep) state = { data: [wall((JSON.parse(r.body!) as { rules: { inbound: unknown[] } }).rules.inbound)] }; return { status: 200, body: "{}" }; }
      return { status: 200, body: JSON.stringify(state) };
    };
    return { c: contabo(http, creds), puts: () => seen.filter((r) => r.method === "PUT"), seen };
  }
  const http443 = rule({ destPorts: ["443"], displayName: "Web" });

  it("shows who may reach it and the way back, then sets one rule for one address; other ports stay", async () => {
    const p = provider({ data: [wall([http443, rule(), rule({ destPorts: ["80", "3389"], displayName: "Both" }), rule({ protocol: "udp" })])] });
    const d = await p.c.door(202612);
    expect(d).toMatchObject({ firewall: ID, open_to: ["every address", "every address (ports 80, 3389)", "every address"], back: WAY_BACK });
    expect(p.puts()).toEqual([]);
    await p.c.rdpOnly({ instance: 202612, firewall: d.firewall, before: d.before, address: ME });
    expect(p.puts()).toHaveLength(1);
    expect(p.puts()[0]!.url).toBe(`https://api.contabo.com/v1/firewalls/${ID}`);
    expect(JSON.parse(p.puts()[0]!.body!)).toEqual({ rules: { inbound: [http443, rule({ destPorts: ["80"], displayName: "Both" }), rule({ srcCidr: { ipv4: [`${ME}/32`], ipv6: [] }, displayName: "Remote desktop, one address" })] } });
    expect((await p.c.door(202612)).open_to).toEqual([`${ME}/32`]);
  });

  it("an address range, every address and an address of one's own network are refused, before the gate and before the provider", async () => {
    const p = provider({ data: [wall([rule()])] }), d = await p.c.door(202612);
    for (const address of ["198.51.100.0/24", "198.51.100.7/32", "0.0.0.0", "0.0.0.0/0", "AnyIPv4", "::/0", "2001:db8::1", "10.0.0.4", "192.168.1.9", "172.20.0.1", "100.64.1.1", "127.0.0.1", "169.254.1.1", "255.255.255.255", "198.51.100.07", "198.51.100.300", "198.51.100.7,0.0.0.0", ""]) {
      expect(OneAddress.safeParse(address).success, address).toBe(false);
      expect(Outward.safeParse({ kind: "vps.rdp_only", instance: 202612, firewall: ID, before: d.before, address }).success, address).toBe(false);
      await expect(p.c.rdpOnly({ instance: 202612, firewall: ID, before: d.before, address })).rejects.toThrow();
    }
    expect(p.puts()).toEqual([]);
  });

  it("an answer that does not read, no firewall, two, a shared one, a port range over 3389 and rules that changed: nothing is changed", async () => {
    const good = wall([rule()]), before = (await provider({ data: [good] }).c.door(202612)).before, x = { instance: 202612, firewall: ID, before, address: ME };
    const cases: [unknown, RegExp][] = [
      [{}, /did not read/], [{ data: [{ ...good, rules: {} }] }, /did not read/], [{ data: [good, { firewallId: "?" }] }, /did not read/], [{ data: [wall([{ ...rule(), direction: "out" }])] }, /did not read/],
      [{ data: [good], _pagination: { totalPages: 2 } }, /did not read/],
      [{ data: [] }, /no active firewall/], [{ data: [wall([rule()], { status: "inactive" })] }, /no active firewall/], [{ data: [wall([rule()], { instances: [{ instanceId: 9 }] })] }, /no active firewall/],
      [{ data: [good, good] }, /more than one/], [{ data: [wall([rule()], { instances: [{ instanceId: 202612 }, { instanceId: 9 }] })] }, /another server/],
      [{ data: [wall([rule(), http443])] }, /changed since/],
    ];
    for (const [answer, why] of cases) { const p = provider(answer); await expect(p.c.rdpOnly(x), JSON.stringify(answer)).rejects.toThrow(why); expect(p.puts()).toEqual([]); }
    for (const wide of [rule({ destPorts: ["3000-4000"] }), rule({ destPorts: [] }), rule({ protocol: "", destPorts: [] }), rule({ destPorts: ["3389", "1-65535"] })]) {
      const p = provider({ data: [wall([wide])] }), d = await p.c.door(202612);
      await expect(p.c.rdpOnly({ ...x, before: d.before })).rejects.toThrow(/together with other ports/); expect(p.puts()).toEqual([]);
    }
  });

  it("a refusal of the provider says its status, never a secret; a rule that is not there after is not called done", async () => {
    for (const [o, why] of [[{ put: 403 }, "Contabo answered HTTP 403"], [{ keep: true }, "Contabo took the rule but does not show it yet; look again before you rely on it"]] as const) {
      const p = provider({ data: [wall([rule()])] }, o), d = await p.c.door(202612);
      expect(await p.c.rdpOnly({ instance: 202612, firewall: ID, before: d.before, address: ME }).catch((e: Error) => e.message)).toBe(why);
    }
  });

  it("needs the PIN and the key: without them the gate gives no grant, and the screen says the address and the way back", () => {
    expect(actionById("call.vps.rdp_only")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(actionById("call.vps.door")!.gate).toBe("none");
    const a = Outward.parse({ kind: "vps.rdp_only", instance: 202612, firewall: ID, before: "a".repeat(64), address: ME });
    const shown = JSON.stringify(describe_(a));
    expect(shown).toContain(ME); expect(shown).toContain("way back");
    // The desk asks the provider only after the gate's grant was spent, and not at all when the gate says no.
    const live = readFileSync("appliance/workstation/src/live.ts", "utf8"), at = live.indexOf('"vps.rdp_only": async'), body = live.slice(at, live.indexOf('"vps.rdp": async', at));
    expect(body.indexOf("if (!g.ok) return")).toBeGreaterThan(0);
    expect(body.indexOf("if (!r.ok) return")).toBeGreaterThan(body.indexOf("if (!g.ok) return"));
    expect(body.indexOf("rdpOnly(x)")).toBeGreaterThan(body.indexOf("if (!r.ok) return"));
  });
});
