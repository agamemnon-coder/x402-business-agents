/**
 * Purser VPN: NetworkManager's VPN and WireGuard connections (nmcli, as the desktop user, which NetworkManager allows
 * for the active local session): which exist, which is up, up and down by UUID. Importing a WireGuard file adds a
 * route for traffic, so it is asked on the secure screen first (PIN and key, purser-gated "vpn.import"). No secret
 * from a connection is read or shown.
 */
import { spawnSync } from "node:child_process";
import { z } from "zod";

export const Uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
export interface Conn { name: string; uuid: string; type: "vpn" | "wireguard"; device: string; active: boolean }
/** nmcli -t: fields split on ':' with '\:' and '\\' escaped. */
function fields(line: string): string[] { const out: string[] = []; let cur = ""; for (let i = 0; i < line.length; i++) { const c = line[i]!; if (c === "\\" && i + 1 < line.length) { cur += line[++i]; continue; } if (c === ":") { out.push(cur); cur = ""; continue; } cur += c; } out.push(cur); return out; }
export function parseConnections(text: string): Conn[] {
  return text.split("\n").filter(Boolean).flatMap((l) => { const [name, uuid, type, device, state] = fields(l); if (!Uuid.safeParse(uuid).success || (type !== "vpn" && type !== "wireguard")) return []; return [{ name: (name ?? "").slice(0, 80), uuid: uuid!, type, device: (device ?? "").slice(0, 16), active: state === "activated" }]; });
}
/** A WireGuard file's name becomes the interface's name: at most 15 characters, letters, digits, - and _. */
export const wireguardName = (file: string) => /^[A-Za-z0-9_-]{1,15}\.conf$/.test(file) ? file.slice(0, -5) : null;

type Run = (args: string[]) => { status: number | null; stdout: string };
export function vpnControl(run: Run = (a) => { const r = spawnSync("nmcli", a, { encoding: "utf8", timeout: 20_000 }); return { status: r.status, stdout: r.stdout ?? "" }; }) {
  return {
    list() { const r = run(["-t", "-f", "NAME,UUID,TYPE,DEVICE,STATE", "connection", "show"]); return { connections: r.status === 0 ? parseConnections(r.stdout) : [], note: r.status === 0 ? null : "NetworkManager did not answer (nmcli)" }; },
    up(uuid: unknown) { const u = Uuid.parse(uuid); return run(["connection", "up", "uuid", u]).status === 0; },
    down(uuid: unknown) { const u = Uuid.parse(uuid); return run(["connection", "down", "uuid", u]).status === 0; },
    importWireguard(path: string) { return run(["connection", "import", "type", "wireguard", "file", path]).status === 0; },
  };
}
