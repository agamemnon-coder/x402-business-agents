// Purser Net (appliance/workstation/src/net.ts): /proc/net/tcp read into connections with their process, the Wi-Fi from
// nmcli's terse output (escaped colons), open networks and plain-text ports marked. Purser Journal (src/journal.ts):
// journalctl's JSON read, its arguments checked. Forge's post-quantum signer: ML-DSA-65 over exactly the text.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hexAddr, netReader, nmFields, parseTcp, parseWifi, scope } from "../appliance/workstation/src/net.js";
import { journalArgs, parseJournal, readJournal } from "../appliance/workstation/src/journal.js";
import { pqSign, pqVerify } from "../appliance/workstation/src/forge.js";

describe("Net", () => {
  it("reads /proc/net's hex addresses, v4 and v6", () => {
    expect(hexAddr("0100007F:1F90")).toEqual({ ip: "127.0.0.1", port: 8080 });
    expect(hexAddr("00000000000000000000000001000000:0016")).toEqual({ ip: "::1", port: 22 });
    expect(hexAddr("0000000000000000FFFF00000100007F:01BB")).toEqual({ ip: "127.0.0.1", port: 443 });
    expect(scope("10.1.2.3")).toBe("local"); expect(scope("8.8.8.8")).toBe("internet"); expect(scope("::1")).toBe("loopback");
  });
  it("nmcli's terse fields with escaped colons; an open network is marked", () => {
    expect(nmFields("*:My\\:Net:AA\\:BB:6")).toEqual(["*", "My:Net", "AA:BB", "6"]);
    const w = parseWifi("*:Home:AA\\:BB\\:CC\\:DD\\:EE\\:01:36:5180:80:WPA3\n :Cafe:AA\\:BB\\:CC\\:DD\\:EE\\:02:1:2412:50:\n");
    expect(w[0]).toMatchObject({ inUse: true, ssid: "Home", bssid: "AA:BB:CC:DD:EE:01", band: "5 GHz", open: false });
    expect(w[1]).toMatchObject({ ssid: "Cafe", open: true, security: "open", band: "2.4 GHz" });
  });
  it("connections with the process that holds them; plain http to the internet counted; listening on the loopback not exposed", () => {
    const root = mkdtempSync(join(tmpdir(), "net-")), put = (p: string, s: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), s); };
    put("proc/net/tcp", "  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode\n   0: 1800A8C0:C350 0100A8C0:0050 01 00000000:00000000 00:00000000 00000000  1000        0 111\n   1: 0100007F:2116 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 222\n   2: 1800A8C0:C351 08080808:01BB 01 00000000:00000000 00:00000000 00000000  1000        0 333\n");
    put("proc/net/tcp6", ""); put("proc/42/comm", "firefox\n"); mkdirSync(join(root, "proc/42/fd"), { recursive: true });
    symlinkSync("socket:[333]", join(root, "proc/42/fd/7")); put("proc/sys/kernel/hostname", "thinkpad\n");
    const v = netReader({ root, run: () => ({ status: 1, stdout: "" }), now: () => new Date(0) }).read();
    expect(v.conns.find((c) => c.rport === 443)).toMatchObject({ process: "firefox", pid: 42, remote: "8.8.8.8", scope: "internet", service: "https", encrypted: true });
    expect(v.conns.find((c) => c.rport === 80)).toMatchObject({ process: "(another user's)", scope: "local", encrypted: false });
    expect(v.listening).toEqual([{ process: "(another user's)", pid: null, addr: "127.0.0.1", port: 8470, exposed: false }]);
    expect(v.counts).toMatchObject({ established: 2, internet: 1, plain: 0, listening: 1, exposed: 0 });
    expect(v.wifiNote).toMatch(/did not answer/);
    expect(parseTcp("header\n", "tcp")).toEqual([]);
  });
});

describe("Journal", () => {
  it("reads journalctl's JSON, a message as bytes too; refuses a unit that is not a unit name", () => {
    const l = parseJournal(['{"__REALTIME_TIMESTAMP":"1700000000000000","PRIORITY":"3","_SYSTEMD_UNIT":"x.service","_PID":"7","MESSAGE":"boom"}', '{"__REALTIME_TIMESTAMP":"1700000001000000","PRIORITY":"6","SYSLOG_IDENTIFIER":"kernel","MESSAGE":[104,105]}', "not json"].join("\n"));
    expect(l).toEqual([{ at: "2023-11-14T22:13:20.000Z", priority: 3, unit: "x.service", pid: 7, message: "boom" }, { at: "2023-11-14T22:13:21.000Z", priority: 6, unit: "kernel", pid: null, message: "hi" }]);
    expect(journalArgs({ priority: 4, unit: "purser-guard.service", grep: "drop;rm -rf" })).toEqual(["-o", "json", "--no-pager", "-n", "300", "-p", "0..4", "-u", "purser-guard.service", "-g", "droprm -rf"]);
    expect(() => journalArgs({ unit: "x; reboot" })).toThrow();
    const r = readJournal({}, () => ({ status: 0, stdout: '{"__REALTIME_TIMESTAMP":"1","PRIORITY":"2","MESSAGE":"a"}' }));
    expect(r.counts[2]).toBe(1);
  });
});

describe("Forge's post-quantum signer", () => {
  it("ML-DSA-65 over exactly the text: a changed character, another key or a wrong size does not verify", () => {
    const seed = new Uint8Array(32).fill(7), s = pqSign({ text: "pay 100.00 to A" }, seed);
    expect(s.sizes).toEqual({ mldsaPublicKey: 1952, mldsaSignature: 3309, ed25519PublicKey: 32, ed25519Signature: 64 });
    expect(pqVerify({ text: "pay 100.00 to A", publicKey: s.publicKey, signature: s.signature }).valid).toBe(true);
    expect(pqVerify({ text: "pay 100.01 to A", publicKey: s.publicKey, signature: s.signature }).valid).toBe(false);
    const other = pqSign({ text: "x" }, new Uint8Array(32).fill(8));
    expect(pqVerify({ text: "pay 100.00 to A", publicKey: other.publicKey, signature: s.signature }).valid).toBe(false);
    expect(pqVerify({ text: "x", publicKey: "AAAA", signature: s.signature })).toMatchObject({ valid: false, why: expect.stringMatching(/1,952/) as string });
  });
});
