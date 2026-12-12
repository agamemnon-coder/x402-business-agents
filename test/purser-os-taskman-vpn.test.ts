// Purser OS Task Manager (processes from /proc, ending one of your own) and VPN (NetworkManager's VPN and WireGuard
// connections, up and down; importing a WireGuard file only after PIN and key).
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { processTable, mayEnd } from "../appliance/workstation/src/taskman.js";
import { parseConnections, Uuid, wireguardName } from "../appliance/workstation/src/vpn.js";

function proc(root: string, pid: number, comm: string, uid: number, utime: number, rssPages: number, cmd: string) {
  const d = join(root, "proc", String(pid)); mkdirSync(d, { recursive: true });
  writeFileSync(join(d, "stat"), `${pid} (${comm}) S 1 1 1 0 -1 4194560 100 0 0 0 ${utime} 5 0 0 20 0 3 0 100 1000000 ${rssPages} 0`);
  writeFileSync(join(d, "status"), `Name:\t${comm}\nUid:\t${uid}\t${uid}\t${uid}\t${uid}\nThreads:\t3\n`);
  writeFileSync(join(d, "cmdline"), cmd.split(" ").join("\0"));
}

describe("Task Manager", () => {
  it("lists processes with their CPU over the interval, memory, user and command", () => {
    const root = mkdtempSync(join(tmpdir(), "tm-")); mkdirSync(join(root, "proc"), { recursive: true });
    writeFileSync(join(root, "proc/stat"), "cpu  100 0 100 800 0 0 0 0 0 0\n");
    writeFileSync(join(root, "proc/meminfo"), "MemTotal: 32000000 kB\n");
    proc(root, 100, "firefox", 1000, 50, 25600, "/usr/bin/firefox --new-window"); proc(root, 200, "sshd", 0, 1, 512, "/usr/sbin/sshd -D");
    const t = processTable(root, 1000);
    writeFileSync(join(root, "proc/stat"), "cpu  200 0 200 1600 0 0 0 0 0 0\n"); proc(root, 100, "firefox", 1000, 150, 25600, "/usr/bin/firefox --new-window");
    const r = t.read();
    const ff = r.processes.find((p) => p.pid === 100)!;
    expect(ff).toMatchObject({ name: "firefox", mine: true, memMb: 100, threads: 3 });
    expect(ff.cpu).toBeCloseTo(100 / 1000 * 100, 0);
    expect(r.processes.find((p) => p.pid === 200)!.mine).toBe(false);
  });
  it("ends only your own processes, never Purser's own or the session's", () => {
    expect(mayEnd({ pid: 100, uid: 1000, name: "firefox" }, 1000)).toBe(true);
    expect(mayEnd({ pid: 200, uid: 0, name: "sshd" }, 1000)).toBe(false);
    for (const name of ["purser-desk", "purser-fetch", "gnome-shell", "systemd", "gnome-session-b", "Xwayland"]) expect(mayEnd({ pid: 300, uid: 1000, name }, 1000), name).toBe(false);
    expect(mayEnd({ pid: 1, uid: 1000, name: "x" }, 1000)).toBe(false);
  });
});

describe("VPN", () => {
  it("reads NetworkManager's VPN and WireGuard connections, active or not; escapes are read as text", () => {
    const c = parseConnections("Office VPN:0a1b2c3d-1111-4222-8333-444455556666:vpn:tun0:activated\nwg-home:9f8e7d6c-1111-4222-8333-444455556666:wireguard::\nHome Wi-Fi:12345678-1111-4222-8333-444455556666:802-11-wireless:wlan0:activated\nBad\\:name:ab12cd34-1111-4222-8333-444455556666:wireguard::\n");
    expect(c.map((x) => [x.name, x.type, x.active])).toEqual([["Office VPN", "vpn", true], ["wg-home", "wireguard", false], ["Bad:name", "wireguard", false]]);
  });
  it("refuses an id that is not a UUID, and a WireGuard file name that could be a path", () => {
    expect(Uuid.safeParse("0a1b2c3d-1111-4222-8333-444455556666").success).toBe(true);
    expect(Uuid.safeParse("; rm -rf /").success).toBe(false);
    expect(wireguardName("home.conf")).toBe("home"); expect(wireguardName("../../etc/x.conf")).toBeNull(); expect(wireguardName("toolongname-abcdefghijk.conf")).toBeNull();
  });
});
