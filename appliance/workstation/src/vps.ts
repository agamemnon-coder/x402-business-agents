/**
 * Purser VPS (VPS.md): the owner's servers at Contabo, from the Workstation. Reads (instances, snapshots) need only the
 * sealed API credentials; power actions and snapshots ask for the PIN and key on the secure screen first (gated.ts
 * "vps.power", "vps.snapshot"), then purser-desk asks Contabo. Requests leave only through purser-egress --fetch, to
 * auth.contabo.com and api.contabo.com, and only while the VPS integration is on (config.ts egressRules).
 *
 * The API: an OAuth2 password grant at auth.contabo.com (client id and secret, API user and password from the
 * Customer Control Panel), then GET /v1/compute/instances, POST /v1/compute/instances/{id}/actions/{start|stop|
 * restart|shutdown}, GET and POST /v1/compute/instances/{id}/snapshots, and the firewall of a server (./vpsFirewall.ts); every request carries an x-request-id.
 * Everything that comes back is parsed with zod; a field it does not know is ignored, never trusted. The credentials
 * never appear in an answer, a log or an error (an error says only the status).
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { rdpShares, sharesFor } from "../../hardening/src/windowShare.js";
import type { Http } from "./claude.js";
import { FirewallId, isOnlyFrom, onlyFrom, rdpDoor, readFirewalls, type RdpDoor } from "./vpsFirewall.js";

export const AUTH_URL = "https://auth.contabo.com/auth/realms/contabo/protocol/openid-connect/token";
export const API = "https://api.contabo.com/v1";
export const ACTIONS = ["start", "stop", "restart", "shutdown"] as const;
export type PowerAction = (typeof ACTIONS)[number];
export const InstanceId = z.number().int().positive().max(1e12);
export const Creds = z.strictObject({ client_id: z.string().min(1).max(200), client_secret: z.string().min(1).max(200), api_user: z.string().min(3).max(200), api_password: z.string().min(1).max(200) });
export type Creds = z.infer<typeof Creds>;

const Instance = z.object({
  instanceId: z.number(), name: z.string().max(200).catch(""), displayName: z.string().max(200).catch(""), region: z.string().max(60).catch(""), dataCenter: z.string().max(80).catch(""),
  productId: z.string().max(60).catch(""), productName: z.string().max(120).catch(""), status: z.string().max(40).catch("unknown"), osType: z.string().max(40).catch(""),
  cpuCores: z.number().catch(0), ramMb: z.number().catch(0), diskMb: z.number().catch(0), defaultUser: z.string().max(60).catch(""), createdDate: z.string().max(40).catch(""),
  ipConfig: z.object({ v4: z.object({ ip: z.string().max(45).catch("") }).catch({ ip: "" }) }).catch({ v4: { ip: "" } }),
}).passthrough();
const Snapshot = z.object({ snapshotId: z.string().max(80), name: z.string().max(200).catch(""), description: z.string().max(400).catch(""), createdDate: z.string().max(40).catch(""), autoDeleteDate: z.string().max(40).catch("") }).passthrough();
export interface Server { id: number; name: string; region: string; product: string; status: string; os: string; cpu: number; ramGb: number; diskGb: number; ip: string; user: string; created: string; windows: boolean }

export function toServer(i: z.infer<typeof Instance>): Server {
  return { id: i.instanceId, name: i.displayName || i.name, region: [i.region, i.dataCenter].filter(Boolean).join(" · "), product: i.productName || i.productId, status: i.status, os: i.osType, cpu: i.cpuCores, ramGb: Math.round(i.ramMb / 1024), diskGb: Math.round(i.diskMb / 1024), ip: i.ipConfig.v4.ip, user: i.defaultUser, created: i.createdDate, windows: /windows/i.test(i.osType) };
}

/** A .rdp file for a Windows server: the address and the user, nothing else (no password is ever written). It shares
 *  nothing with the server; `share`: what the owner asked for this one connection (../../hardening/src/windowShare.ts). */
export function rdpFile(s: Pick<Server, "ip" | "user" | "name">, share?: unknown): string {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(s.ip)) throw new Error("the server has no IPv4 address");
  return [`full address:s:${s.ip}:3389`, `username:s:${(s.user || "Administrator").replace(/[^\w.@\\-]/g, "")}`, "prompt for credentials:i:1", "authentication level:i:2", "negotiate security layer:i:1", ...rdpShares(sharesFor("remote_desktop", share)), ""].join("\r\n");
}

/** The file's name. One that shares the clipboard says so: the file stays on the disk, and opens the same way again. */
export const rdpName = (s: Pick<Server, "name">, share?: unknown): string => `${s.name.replace(/[^\w.-]+/g, "-") || "server"}${sharesFor("remote_desktop", share).clipboard ? "-with-clipboard" : ""}.rdp`;

export function contabo(http: Http, creds: Creds) {
  let token: { value: string; until: number } | null = null;
  const auth = async (): Promise<string> => {
    if (token && token.until > Date.now() + 15_000) return token.value;
    const body = new URLSearchParams({ grant_type: "password", client_id: creds.client_id, client_secret: creds.client_secret, username: creds.api_user, password: creds.api_password }).toString();
    const r = await http({ method: "POST", url: AUTH_URL, headers: { "content-type": "application/x-www-form-urlencoded" }, body });
    if (r.status !== 200) throw new Error(`Contabo's sign-in answered HTTP ${r.status}`);
    const t = z.object({ access_token: z.string().min(10).max(8000), expires_in: z.number().int().positive().max(86400).catch(300) }).safeParse(JSON.parse(r.body));
    if (!t.success) throw new Error("Contabo's sign-in did not parse");
    token = { value: t.data.access_token, until: Date.now() + t.data.expires_in * 1000 };
    return token.value;
  };
  const call = async (method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<unknown> => {
    const r = await http({ method, url: `${API}${path}`, headers: { authorization: `Bearer ${await auth()}`, "x-request-id": randomUUID(), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (r.status < 200 || r.status > 299) throw new Error(`Contabo answered HTTP ${r.status}`);
    try { return JSON.parse(r.body || "{}"); } catch { throw new Error("Contabo's answer did not parse"); }
  };
  const firewalls = async (id: number) => readFirewalls(await call("GET", `/firewalls?size=100&instanceIds=${InstanceId.parse(id)}`));
  return {
    /** Who may reach the remote desktop now (./vpsFirewall.ts); changes nothing. */
    async door(id: number): Promise<RdpDoor> { return rdpDoor(await firewalls(id), id); },
    /** Open to this one address only: the rules as they stand now are read again first, and once more after. */
    async rdpOnly(x: { instance: number; firewall: string; before: string; address: string }): Promise<void> {
      const to = onlyFrom(await firewalls(x.instance), x);
      await call("PUT", `/firewalls/${FirewallId.parse(to.firewall)}`, { rules: { inbound: to.inbound } });
      if (!isOnlyFrom(await firewalls(x.instance), x.instance, x.address)) throw new Error("Contabo took the rule but does not show it yet; look again before you rely on it");
    },
    async servers(): Promise<Server[]> { const d = z.object({ data: z.array(z.unknown()).max(500) }).parse(await call("GET", "/compute/instances?size=100")); return d.data.map((x) => Instance.safeParse(x)).filter((x) => x.success).map((x) => toServer(x.data!)); },
    async power(id: number, action: PowerAction): Promise<void> { await call("POST", `/compute/instances/${InstanceId.parse(id)}/actions/${z.enum(ACTIONS).parse(action)}`); },
    async snapshots(id: number) { const d = z.object({ data: z.array(z.unknown()).max(200) }).parse(await call("GET", `/compute/instances/${InstanceId.parse(id)}/snapshots`)); return d.data.map((x) => Snapshot.safeParse(x)).filter((x) => x.success).map((x) => ({ id: x.data!.snapshotId, name: x.data!.name, description: x.data!.description, created: x.data!.createdDate, autoDelete: x.data!.autoDeleteDate })); },
    async snapshot(id: number, name: string): Promise<void> { await call("POST", `/compute/instances/${InstanceId.parse(id)}/snapshots`, { name: z.string().trim().min(1).max(30).regex(/^[\w .-]+$/).parse(name), description: "Made from Purser OS" }); },
  };
}
