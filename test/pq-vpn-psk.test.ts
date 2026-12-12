// Purser OS Workstation, VPN: a post-quantum pre-shared key for WireGuard (appliance/workstation/src/vpn.ts,
// bin/purser-vpn-pqpsk.ts, purser-vpn-pqpsk@.service). Fedora ships no Rosenpass, so the Workstation runs its own
// ML-KEM-768 exchange with the peer's endpoint, outside the tunnel, and sets WireGuard's PSK from it. A mismatch (a
// lost acknowledgement, a failed `wg set`, a restarted peer) heals at the next round. Refusals first: a wrong pinned key, a changed
// byte, a malformed message, an exchange from another address, a missing config or seed: no PSK is set, and the VPN is
// shown as "classical only", never silently. Then the exchange end to end on loopback, two processes and a fake `wg`.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createConnection, createServer, type AddressInfo, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";
import { posture, type PostureInputs } from "../appliance/workstation/src/posture.js";
import { killswitchCovers, sourceKey, killswitchRules, parseFwmark, pinnedPeerKey, pqExchangeEndpoints, pqRouteRules, pqRouteTable, pqKeyFromSeed, pqPskAgent, pqPskConfirm, pqPskFinish, pqPskInitiate, pqPskRespond, pqPskServe, pqPskStart, PqPskConfig, vpnPqStatus, wgSetPskArgs, withPq, type PqPskState } from "../appliance/workstation/src/vpn.js";

const WS = join(process.cwd(), "appliance/workstation");
const seedOf = (n: number) => new Uint8Array(64).fill(n);
const I = seedOf(1), R = seedOf(2), X = seedOf(3);
const ek = (s: Uint8Array) => pqKeyFromSeed(s).publicKey;
const b64 = (u: Uint8Array) => Buffer.from(u).toString("base64");
const WG_PEER = Buffer.alloc(32, 0x11).toString("base64"); // a made-up WireGuard public key
const made: string[] = [], procs: ChildProcess[] = [];
afterEach(() => { for (const p of procs.splice(0)) p.kill("SIGKILL"); for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true }); });
const temp = () => { const d = mkdtempSync(join(tmpdir(), "pq-vpn-")); made.push(d); return d; };
const listen = (srv: Server) => new Promise<number>((r) => { const done = () => r((srv.address() as AddressInfo).port); if (srv.listening) done(); else srv.once("listening", done); });
/** A relay that passes everything but the responder's acknowledgement: it closes the connection instead. */
function dropAckRelay(target: number): Server {
  return createServer((client) => {
    client.on("error", () => {});
    const up = createConnection({ host: "127.0.0.1", port: target });
    up.on("error", () => {});
    client.pipe(up);
    let lines = 0;
    up.on("data", (d: Buffer) => { if (lines >= 1) { client.destroy(); return; } const t = d.toString(); const i = t.indexOf("\n"); if (i >= 0) { lines++; client.write(t.slice(0, i + 1)); } else client.write(d); });
  }).listen(0, "127.0.0.1");
}
const cfg = (over: Partial<Record<string, unknown>> = {}) => PqPskConfig.parse({ version: 1, iface: "wg0", role: "initiator", peer: WG_PEER, peer_mlkem: b64(ek(R)), responder: { ip: "127.0.0.1", port: 9 }, ...over });
/** A responder on any free loopback port (port 0: not a valid config value, so set after parsing). */
const respCfg = () => ({ ...cfg({ role: "responder", peer_mlkem: b64(ek(I)) }), responder: { ip: "127.0.0.1", port: 0 } });

/** One whole exchange in memory: I pins `iPins`, R pins `rPins`. */
function exchange(iPins = ek(R), rPins = ek(I), tamper: { m1?: (m: Record<string, string>) => void; m2?: (m: Record<string, string>) => void; m3?: (m: Record<string, string>) => void } = {}) {
  const s = pqPskStart({ seed: I, peerEk: iPins });
  const m1 = { ...s.msg } as Record<string, string>; tamper.m1?.(m1);
  const r = pqPskRespond({ seed: R, peerEk: rPins }, m1);
  const m2 = { ...r.msg } as Record<string, string>; tamper.m2?.(m2);
  const f = pqPskFinish(s.state, m2);
  const m3 = { ...f.msg } as Record<string, string>; tamper.m3?.(m3);
  return { i: f.psk, r: pqPskConfirm(r.pending, m3) };
}
const flip = (x: string) => { const b = Buffer.from(x, "base64"); b.writeUInt8(b.readUInt8(7) ^ 1, 7); return b.toString("base64"); };

describe("the ML-KEM-768 exchange: refusals", () => {
  it("an initiator pinning the wrong responder key gets no key (the responder's confirmation fails)", () => {
    expect(() => exchange(ek(X))).toThrow(/responder's confirmation does not verify.*No key is set/);
  });
  it("a responder pinning the wrong initiator key: the initiator refuses it", () => {
    expect(() => exchange(ek(R), ek(X))).toThrow(/does not verify/);
  });
  it("one changed byte anywhere is refused: M1's ciphertext, M2's ciphertexts and nonce, M3's tag", () => {
    expect(() => exchange(undefined, undefined, { m1: (m) => { m.ctR = flip(m.ctR!); } })).toThrow(/does not verify/);
    expect(() => exchange(undefined, undefined, { m1: (m) => { m.nI = flip(m.nI!); } })).toThrow(/does not verify/);
    expect(() => exchange(undefined, undefined, { m2: (m) => { m.ctE = flip(m.ctE!); } })).toThrow(/does not verify/);
    expect(() => exchange(undefined, undefined, { m2: (m) => { m.ctI = flip(m.ctI!); } })).toThrow(/does not verify/);
    expect(() => exchange(undefined, undefined, { m2: (m) => { m.nR = flip(m.nR!); } })).toThrow(/does not verify/);
    expect(() => exchange(undefined, undefined, { m3: (m) => { m.tagI = flip(m.tagI!); } })).toThrow(/initiator's confirmation does not verify/);
  });
  it("a replayed exchange sets nothing: a recorded M1 gets a fresh answer, and the recorded M3 does not confirm it", () => {
    const s = pqPskStart({ seed: I, peerEk: ek(R) });
    const r = pqPskRespond({ seed: R, peerEk: ek(I) }, s.msg);
    const f = pqPskFinish(s.state, r.msg);
    expect(pqPskConfirm(r.pending, f.msg).equals(f.psk)).toBe(true);
    const again = pqPskRespond({ seed: R, peerEk: ek(I) }, s.msg);
    expect(() => pqPskConfirm(again.pending, f.msg)).toThrow(/initiator's confirmation does not verify/);
  });
  it("a malformed message is refused before any ML-KEM operation: wrong lengths, other versions, extra fields, non-canonical base64", () => {
    expect(() => exchange(undefined, undefined, { m1: (m) => { m.ekE = b64(new Uint8Array(1183)); } })).toThrow(/1184 bytes/);
    expect(() => exchange(undefined, undefined, { m1: (m) => { m.v = "purser/vpn-pqpsk/v0"; } })).toThrow();
    expect(() => exchange(undefined, undefined, { m2: (m) => { m.extra = "x"; } })).toThrow();
    expect(() => exchange(undefined, undefined, { m3: (m) => { m.tagI = `${m.tagI!.slice(0, -1)}`; } })).toThrow(/32 bytes/);
  });
  it("a config without a usable pinned key, or a responder that would take an exchange from anyone, is refused", () => {
    expect(() => pinnedPeerKey(cfg({ peer_mlkem: b64(new Uint8Array(32)) }))).toThrow(/classical only/);
    expect(PqPskConfig.safeParse({ ...cfg(), allow_from: "10.0.0.2" }).success).toBe(false); // allow_from is a responder's
    expect(PqPskConfig.safeParse({ version: 1, iface: "wg0", role: "responder", peer: WG_PEER, peer_mlkem: b64(ek(I)), responder: { ip: "0.0.0.0", port: 7477 } }).success).toBe(true);
    expect(PqPskConfig.safeParse({ ...cfg(), iface: "wg0; rm -rf /" }).success).toBe(false);
    expect(PqPskConfig.safeParse({ ...cfg(), peer: "not-a-key" }).success).toBe(false);
    expect(PqPskConfig.safeParse({ ...cfg(), interval_s: 600 }).success).toBe(false);
    expect(() => wgSetPskArgs({ ...cfg(), iface: "wg0 x" } as PqPskConfig, "/run/x")).toThrow();
  });
});

describe("the ML-KEM-768 exchange: what it gives", () => {
  it("both ends get the same 32-byte key, a fresh one each round (an ephemeral key every time)", () => {
    const a = exchange(), b = exchange();
    expect(a.i.length).toBe(32);
    expect(a.i.equals(a.r)).toBe(true);
    expect(a.i.equals(b.i)).toBe(false);
    expect(wgSetPskArgs(cfg(), "/run/purser/vpn-pq/wg0/psk")).toEqual(["set", "wg0", "peer", WG_PEER, "preshared-key", "/run/purser/vpn-pq/wg0/psk"]);
  });

  it("over a socket: one exchange per connection; with allow_from set, from that address only", async () => {
    const keys: Buffer[] = [], refused: string[] = [];
    const rc = { ...cfg({ role: "responder", peer_mlkem: b64(ek(I)), allow_from: "127.0.0.1" }), responder: { ip: "127.0.0.1", port: 0 } }; // port 0: any free one
    const srv = pqPskServe(rc, R, (k) => { keys.push(k); return true; }, (w) => refused.push(w));
    const port = await listen(srv);
    const psk = await pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port } }), I);
    expect(keys).toHaveLength(1);
    expect(keys[0]!.equals(psk)).toBe(true);
    // The wrong initiator key: the responder refuses it, nothing is set on either side.
    await expect(pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port }, peer_mlkem: b64(ek(X)) }), I)).rejects.toThrow();
    expect(keys).toHaveLength(1);
    srv.close();
    const other = pqPskServe({ ...rc, allow_from: "10.9.9.9" }, R, (k) => { keys.push(k); return true; }, (w) => refused.push(w));
    await expect(pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port: await listen(other) } }), I)).rejects.toThrow();
    other.close();
    expect(keys).toHaveLength(1);
    expect(refused.join(" ")).toMatch(/not 10\.9\.9\.9/);
  });

  it("B1: a responder whose `wg set` fails does not acknowledge, so the initiator sets nothing either", async () => {
    const set: Buffer[] = [], refused: string[] = [], logged: string[] = [];
    const srv = pqPskServe(respCfg(), R, () => false, (w) => refused.push(w));
    const a = pqPskAgent(cfg({ responder: { ip: "127.0.0.1", port: await listen(srv) } }), I, { apply: (k) => { set.push(k); return true; }, log: (l) => logged.push(l) });
    expect(await a.round()).toBe(false);
    srv.close();
    expect(set).toEqual([]);
    expect(a.current()).toBeNull();
    expect(refused.join(" ")).toMatch(/WireGuard did not take it here: not acknowledged/);
    expect(logged.join(" ")).toMatch(/exchange failed, no new key set/);
  });

  it("B3: a reset after M1, or an address not up yet, never brings the responder down; it answers the next exchange", async () => {
    const refused: string[] = [];
    const blocker = createServer(() => {});
    const port = await listen(blocker.listen(0, "127.0.0.1"));
    const srv = pqPskServe({ ...respCfg(), responder: { ip: "127.0.0.1", port } }, R, () => true, (w) => refused.push(w), { retryMs: 50 });
    await new Promise((r) => setTimeout(r, 120));
    expect(refused.join(" ")).toMatch(/cannot listen on 127\.0\.0\.1:\d+: .*trying again/);
    await new Promise<void>((r) => blocker.close(() => r()));
    for (let n = 0; n < 100 && !srv.listening; n++) await new Promise((r) => setTimeout(r, 20));
    expect(srv.listening).toBe(true);
    // A peer that sends M1 and resets the connection.
    const raw = createConnection({ host: "127.0.0.1", port });
    await new Promise((r) => raw.once("connect", r));
    raw.write(`${JSON.stringify(pqPskStart({ seed: I, peerEk: ek(R) }).msg)}\n`);
    await new Promise((r) => setTimeout(r, 50));
    raw.resetAndDestroy();
    await new Promise((r) => setTimeout(r, 100));
    expect((await pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port } }), I)).length).toBe(32);
    srv.close();
  });
});

describe("R2: the responder listens on the internet, so before authentication it holds little", () => {
  const raw = (port: number, localAddress: string) => new Promise<ReturnType<typeof createConnection>>((r) => { const c = createConnection({ host: "127.0.0.1", port, localAddress }); c.on("error", () => {}); c.once("connect", () => r(c)); });
  it("idle and garbage connections from one address do not stop a real exchange from another; refusals are rate-limited", async () => {
    const refused: string[] = [], keys: Buffer[] = [];
    const srv = pqPskServe(respCfg(), R, (k) => { keys.push(k); return true; }, (w) => refused.push(w), { m1Ms: 400 });
    const port = await listen(srv);
    const idle = await raw(port, "127.0.0.2");               // holds 127.0.0.2's one slot, says nothing
    const more = await Promise.all([1, 2, 3, 4, 5].map(() => raw(port, "127.0.0.2")));
    for (const m of more) m.write("garbage\n");
    await new Promise((r) => setTimeout(r, 50));
    const psk = await pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port } }), I); // the real peer, from 127.0.0.1
    expect(keys).toHaveLength(1);
    expect(keys[0]!.equals(psk)).toBe(true);
    const perAddr = refused.filter((w) => /one per address/.test(w));
    expect(perAddr).toHaveLength(1); // five refusals, one line
    // The idle connection is dropped at M1's deadline, and its address can exchange again.
    await new Promise((r) => setTimeout(r, 500));
    expect(idle.destroyed || idle.readableEnded).toBe(true);
    expect(refused.join(" ")).toMatch(/127\.0\.0\.2: timed out/);
    srv.close();
  });
  it("at most maxConcurrent exchanges at once: one more is refused, and taken again once a slot frees", async () => {
    const refused: string[] = [];
    const srv = pqPskServe(respCfg(), R, () => true, (w) => refused.push(w), { m1Ms: 300, maxConcurrent: 2 });
    const port = await listen(srv);
    await raw(port, "127.0.0.2"); await raw(port, "127.0.0.3");
    await new Promise((r) => setTimeout(r, 50));
    await expect(pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port } }), I)).rejects.toThrow();
    expect(refused.join(" ")).toMatch(/2 exchanges already running: refused 127\.0\.0\.1/);
    await new Promise((r) => setTimeout(r, 400));
    expect((await pqPskInitiate(cfg({ responder: { ip: "127.0.0.1", port } }), I)).length).toBe(32);
    srv.close();
  });
});

describe("R1: in a full tunnel the exchange is routed outside it", () => {
  it("renders a route-hook rule that gives root's packets to exactly the responder's address and port WireGuard's fwmark", () => {
    const r = pqRouteRules("wg0", { ip: "198.51.100.7", port: 7477 }, 0xca6c);
    expect(r).toBe([
      "table inet purser_vpn_pqpsk_wg0 {",
      "  chain route_out {",
      "    type route hook output priority mangle; policy accept;",
      "    meta skuid 0 ip daddr 198.51.100.7 tcp dport 7477 meta mark set 0xca6c ct mark set meta mark",
      "  }",
      "  chain replies {",
      "    type filter hook prerouting priority mangle; policy accept;",
      "    ip saddr 198.51.100.7 tcp sport 7477 ct mark 0xca6c meta mark set ct mark",
      "  }",
      "}",
      "",
    ].join("\n"));
    expect(pqRouteRules("wg-home", { ip: "2001:db8::7", port: 7477 }, 51820)).toMatch(/^table inet purser_vpn_pqpsk_wg_home \{[\s\S]*meta skuid 0 ip6 daddr 2001:db8::7 tcp dport 7477 meta mark set 0xca6c/);
    expect(pqRouteTable("wg-home")).toBe("purser_vpn_pqpsk_wg_home");
    expect(() => pqRouteRules("wg0", { ip: "198.51.100.7", port: 7477 }, 0)).toThrow(/fwmark/);
    expect(() => pqRouteRules("wg0; flush ruleset", { ip: "198.51.100.7", port: 7477 }, 1)).toThrow();
    expect(() => pqRouteRules("wg0", { ip: "198.51.100.7 ; drop", port: 7477 }, 1)).toThrow();
  });
  it("reads wg's fwmark (a split tunnel's \"off\" means no route is needed) and whether the kill switch lets the exchange out", () => {
    expect(parseFwmark("0xca6c\n")).toBe(0xca6c);
    expect(parseFwmark("51820")).toBe(51820);
    expect(parseFwmark("off\n")).toBeNull();
    expect(parseFwmark("0x0")).toBeNull();
    expect(parseFwmark("0xca6c; rm")).toBeNull();
    const ks = killswitchRules([{ ip: "198.51.100.7", port: 51820 }], [{ ip: "198.51.100.7", port: 7477 }]);
    expect(killswitchCovers(ks, { ip: "198.51.100.7", port: 7477 })).toBe(true);
    expect(killswitchCovers(killswitchRules([{ ip: "198.51.100.7", port: 51820 }]), { ip: "198.51.100.7", port: 7477 })).toBe(false);
  });
});

describe("a mismatch heals within one round (the exchange runs outside the tunnel)", () => {
  /** Two ends, each with its "interface" PSK; the responder's `wg set` can be made to fail. */
  async function ends() {
    const wgI = { key: null as Buffer | null }, wgR = { key: null as Buffer | null, fail: 0 };
    const respond = () => pqPskAgent(respCfg(), R, { apply: (k) => { if (wgR.fail > 0) { wgR.fail--; return false; } wgR.key = k; return true; } });
    let srv = respond().serve({ retryMs: 50 });
    const port = await listen(srv);
    const init = (p = port) => pqPskAgent(cfg({ responder: { ip: "127.0.0.1", port: p } }), I, { apply: (k) => { wgI.key = k; return true; } });
    const inSync = () => !!wgI.key && !!wgR.key && wgI.key.equals(wgR.key);
    const restartResponder = async () => { await new Promise<void>((r) => srv.close(() => r())); wgR.key = null; srv = respond().serve({ retryMs: 50 }); srv.listen(port, "127.0.0.1"); await new Promise((r) => setTimeout(r, 30)); };
    afterEachClose.push(() => srv.close());
    return { wgI, wgR, port, init, inSync, restartResponder };
  }
  const afterEachClose: (() => void)[] = [];
  afterEach(() => { for (const f of afterEachClose.splice(0)) f(); });

  it("a failed `wg set` on the responder: neither end sets, the next round agrees", async () => {
    const e = await ends();
    e.wgR.fail = 1;
    const a = e.init();
    expect(await a.round()).toBe(false);
    expect(e.wgI.key).toBeNull();
    expect(await a.round()).toBe(true);
    expect(e.inSync()).toBe(true);
  });

  it("a lost acknowledgement (the responder set its key, the initiator did not): the next round agrees", async () => {
    const e = await ends();
    expect(await e.init().round()).toBe(true);
    const before = e.wgI.key!;
    const relay = dropAckRelay(e.port);
    const viaRelay = e.init(await listen(relay));
    expect(await viaRelay.round(5000, 300)).toBe(false);
    expect(e.wgI.key!.equals(before)).toBe(true);
    expect(e.wgR.key!.equals(before)).toBe(false); // out of step now
    relay.close();
    expect(await e.init().round()).toBe(true);
    expect(e.inSync()).toBe(true);
  });

  it("a restarted peer (its key gone): the next round agrees", async () => {
    const e = await ends();
    const a = e.init();
    expect(await a.round()).toBe(true);
    await e.restartResponder();
    expect(e.wgR.key).toBeNull();
    expect(await a.round()).toBe(true);
    expect(e.inSync()).toBe(true);
  });
});

describe("the VPN says classical only when it is, never silently", () => {
  const NOW = Date.parse("2026-12-12T12:00:00Z");
  const st = (over: Partial<PqPskState> = {}): PqPskState => ({ version: 1, iface: "wg0", role: "initiator", at: "2026-12-12T11:59:30Z", rounds: 3, interval_s: 60, psk_id: "0123456789abcdef", peer_mlkem_id: "fedcba9876543210", ...over });
  const wg = { type: "wireguard" as const, device: "wg0", active: true };
  it("no state, a stale state, another interface's state: classical only, with why; a fresh one: post-quantum", () => {
    expect(vpnPqStatus(wg, null, NOW)).toMatchObject({ mode: "classical-only", detail: expect.stringMatching(/^classical only: WireGuard's X25519 alone/) });
    expect(vpnPqStatus(wg, st({ at: "2026-12-12T11:56:00Z" }), NOW)).toMatchObject({ mode: "classical-only", detail: expect.stringMatching(/not being renewed/) });
    expect(vpnPqStatus(wg, st({ iface: "wg1" }), NOW).mode).toBe("classical-only");
    expect(vpnPqStatus(wg, { ...st(), psk: "leaked" }, NOW).mode).toBe("classical-only");
    expect(vpnPqStatus(wg, st(), NOW)).toMatchObject({ mode: "pq-psk", detail: expect.stringMatching(/ML-KEM-768 pre-shared key, renewed 30 s ago/) });
    expect(vpnPqStatus(wg, st(), NOW).detail).not.toMatch(/still classical/);
    expect(vpnPqStatus(wg, st({ rounds: 1 }), NOW).detail).toMatch(/uses it from its next handshake .* session keys until then are still classical/);
    expect(vpnPqStatus({ ...wg, type: "vpn" }, st(), NOW).mode).toBe("unknown");
  });
  it("the VPN list carries it per connected tunnel and in one line; the Status panel shows the row", () => {
    const list = { connections: [{ name: "Home", uuid: "0a1b2c3d-1111-4222-8333-444455556666", type: "wireguard" as const, device: "wg0", active: true }, { name: "Spare", uuid: "0a1b2c3d-1111-4222-8333-444455556667", type: "wireguard" as const, device: "", active: false }], note: null };
    const none = withPq(list, () => null, NOW);
    expect(none.pq).toMatchObject({ mode: "classical-only", detail: expect.stringMatching(/^Home: classical only/) });
    expect(none.connections[1]!.pq).toBeNull();
    const reads: string[] = [];
    const fresh = withPq(list, (p) => { reads.push(p); return st(); }, NOW);
    expect(reads).toEqual(["/run/purser/vpn-pq/wg0/state.json"]);
    expect(fresh.pq!.mode).toBe("pq-psk");
    const base = { uptime: null, firewall: { state: "running", zone: "purser", perService: "active" }, boot: { bootctl: "", lockdown: null, cmdline: "" }, updates: { booted: null, staged: null, timer: "", lastCheck: "never", available: null }, vault: null, usbguard: "active", auditd: "active", selinux: "Enforcing", integrity: null, seal: null, unlockKeys: 1 } as PostureInputs;
    const row = (q: PostureInputs["vpnPq"]) => posture({ ...base, vpnPq: q }, NOW).rows.find((r) => r.id === "vpn_pq");
    expect(row(none.pq)).toMatchObject({ value: "Classical only", level: "warn" });
    expect(row(fresh.pq)).toMatchObject({ value: "Post-quantum", level: "ok" });
    expect(row(null)).toMatchObject({ value: "No VPN up", level: "off" });
    expect(row(undefined)).toBeUndefined();
  });
});

describe("the shipped unit, the image and the kill switch", () => {
  it("purser-vpn-pqpsk@.service runs the bundled program per interface, its key only in its own runtime directory", () => {
    const u = readFileSync(join(WS, "rootfs/usr/lib/systemd/system/purser-vpn-pqpsk@.service"), "utf8");
    expect(u).toMatch(/^ExecStart=\/usr\/bin\/node \/usr\/lib\/purser\/workstation\/purser-vpn-pqpsk\.mjs run %i$/m);
    expect(u).toMatch(/^ConditionPathExists=\/etc\/purser\/vpn-pq\/%i\.json$/m);
    expect(u).toMatch(/^RuntimeDirectory=purser\/vpn-pq\/%i$/m);
    expect(u).toMatch(/^CapabilityBoundingSet=CAP_NET_ADMIN$/m);
    expect(u).toMatch(/^ProtectSystem=strict$/m);
    for (const h of ["UMask=0077", "ProtectProc=invisible", "ProtectKernelLogs=yes", "ProtectClock=yes", "ProtectHostname=yes", "RestrictSUIDSGID=yes", "RestrictRealtime=yes", "SystemCallFilter=@system-service"]) expect(u).toMatch(new RegExp(`^${h}$`, "m"));
    expect((PROGRAMS as readonly string[]).includes("purser-vpn-pqpsk")).toBe(true);
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    expect(cf).toMatch(/common="[^"]*\bwireguard-tools\b[^"]*"/);
    // Not enabled by the image: it needs the owner's keys first.
    expect(cf).not.toMatch(/enable[^;]*purser-vpn-pqpsk/);
  });
  it("the kill switch: out only through lo, wg*, tun*, DHCP and the VPN servers, plus exactly each PQ exchange's address and TCP port", () => {
    const r = killswitchRules([{ ip: "198.51.100.7", port: 51820 }]);
    expect(r).toMatch(/policy drop;/);
    expect(r).toMatch(/oifname "wg\*" accept/);
    expect(r).toMatch(/ip daddr 198\.51\.100\.7 udp dport 51820 accept/);
    expect(r).not.toMatch(/tcp/);
    const pq = pqExchangeEndpoints([cfg({ responder: { ip: "198.51.100.7", port: 7477 } }), respCfg(), { version: 1, iface: "bad iface" }, "junk"]);
    expect(pq).toEqual([{ ip: "198.51.100.7", port: 7477 }]);
    const r2 = killswitchRules([{ ip: "198.51.100.7", port: 51820 }], pq);
    expect(r2.match(/tcp/g)).toHaveLength(1);
    expect(r2).toMatch(/^ {4}meta skuid 0 ip daddr 198\.51\.100\.7 tcp dport 7477 accept$/m);
    // Only root's packets (the exchange service): another user's process cannot reach that port outside the tunnel.
    expect(r2).not.toMatch(/^ {4}ip daddr 198\.51\.100\.7 tcp dport 7477 accept$/m);
    expect(() => killswitchRules([{ ip: "198.51.100.7", port: 51820 }], [{ ip: "example.com", port: 1 }])).toThrow();
    const ks = readFileSync(join(WS, "bin/purser-killswitch.ts"), "utf8");
    expect(ks).toMatch(/pqExchangeEndpoints\(pqConfigs\)/);
  });
});

describe("purser-vpn-pqpsk, the program", () => {
  const tsx = join(process.cwd(), "node_modules/.bin/tsx"), bin = join(WS, "bin/purser-vpn-pqpsk.ts");
  const env = (etc: string, run: string, wg: string) => ({ ...process.env, PURSER_VPN_PQ_ETC: etc, PURSER_VPN_PQ_RUN: run, PURSER_WG: wg, PURSER_NFT: fakeNft(join(wg, "..")) });
  /** A fake wg: logs its arguments; `wg show <if> fwmark` answers 0xca6c, as for a full tunnel NetworkManager brought up. */
  const fakeWg = (d: string) => { const f = join(d, "wg"); writeFileSync(f, `#!/bin/bash\necho "$*" >> "${d}/wg.log"\nif [ "$1" = show ] && [ "$3" = fwmark ]; then echo 0xca6c; fi\n`); chmodSync(f, 0o755); return f; };
  /** A fake nft: logs its arguments and what it was given; no kill switch loaded (list fails). */
  const fakeNft = (d: string) => { const f = join(d, "nft"); writeFileSync(f, `#!/bin/bash\necho "nft $*" >> "${d}/nft.log"\nif [ "$1" = -f ]; then cat >> "${d}/nft.log"; fi\nif [ "$1" = list ]; then exit 1; fi\n`); chmodSync(f, 0o755); return f; };

  it("refuses to run without its config or seed, saying the VPN is classical only; keygen makes a 0600 seed once", () => {
    const d = temp(), etc = join(d, "etc"), run = join(d, "run"), wg = fakeWg(d);
    const r1 = spawnSync(tsx, [bin, "run", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 });
    expect(r1.status).toBe(1);
    expect(r1.stderr).toMatch(/REFUSED: .*wg0\.json is missing: no post-quantum key for wg0, the VPN is classical only/);
    const k = spawnSync(tsx, [bin, "keygen", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 });
    expect(k.status).toBe(0);
    expect(Buffer.from(k.stdout.trim().split("\n").at(-1)!, "base64").length).toBe(1184);
    expect(statSync(join(etc, "wg0.seed")).mode & 0o777).toBe(0o600);
    expect(spawnSync(tsx, [bin, "keygen", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 }).stderr).toMatch(/exists/);
    writeFileSync(join(etc, "wg0.json"), JSON.stringify(cfg()));
    chmodSync(join(etc, "wg0.seed"), 0o644);
    expect(spawnSync(tsx, [bin, "run", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 }).stderr).toMatch(/wg0\.seed can be read by others \(mode 644\)/);
    chmodSync(join(etc, "wg0.seed"), 0o600);
    writeFileSync(join(etc, "wg0.json"), JSON.stringify({ ...cfg(), peer_mlkem: "AAAA" }));
    expect(spawnSync(tsx, [bin, "run", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 }).stderr).toMatch(/not an ML-KEM-768 public key.*classical only/);
    const st = spawnSync(tsx, [bin, "status", "wg0"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 });
    expect(st.status).toBe(3);
    expect(st.stdout).toMatch(/^classical only/);
    expect(spawnSync(tsx, [bin, "run", "../x"], { encoding: "utf8", env: env(etc, run, wg), timeout: 60_000 }).status).toBe(1);
  }, 120_000);

  it("warns when the kill switch is on but has no rule for the exchange's endpoint", async () => {
    const d = temp(), etc = join(d, "etc"), wg = fakeWg(d);
    mkdirSync(etc, { recursive: true });
    writeFileSync(join(etc, "wg0.seed"), I, { mode: 0o600 });
    writeFileSync(join(etc, "wg0.json"), JSON.stringify(cfg({ responder: { ip: "127.0.0.1", port: 9 } })));
    const e = env(etc, join(d, "run"), wg);
    writeFileSync(e.PURSER_NFT, `#!/bin/bash\nif [ "$1" = list ]; then printf 'table inet purser_vpn_killswitch {\\n  chain out {\\n    oifname "wg*" accept\\n  }\\n}\\n'; exit 0; fi\n`);
    const p = spawn(tsx, [bin, "run", "wg0"], { env: e }); procs.push(p);
    let out = ""; p.stderr.on("data", (b: Buffer) => { out += b.toString(); }); p.stdout.on("data", (b: Buffer) => { out += b.toString(); });
    for (let n = 0; n < 1200 && !/exchange failed/.test(out); n++) await new Promise((x) => setTimeout(x, 50));
    expect(out).toMatch(/WARNING: the VPN kill switch is on but has no rule for 127\.0\.0\.1 tcp 9: no exchange can leave; restart purser-vpn-killswitch\.service/);
  }, 120_000);

  it("B1 end to end: a responder whose wg exits 1 acknowledges nothing, and the initiator sets nothing", async () => {
    const d = temp(), okWg = fakeWg(d), badWg = join(d, "wg-fails");
    writeFileSync(badWg, `#!/bin/bash\necho "$*" >> "${d}/wg-fails.log"\necho "Unable to modify interface" >&2\nexit 1\n`); chmodSync(badWg, 0o755);
    const side = (name: string, seed: Uint8Array, c: Record<string, unknown>) => { const etc = join(d, name, "etc"), run = join(d, name, "run"); mkdirSync(etc, { recursive: true }); writeFileSync(join(etc, "wg0.seed"), seed, { mode: 0o600 }); writeFileSync(join(etc, "wg0.json"), JSON.stringify(c)); return { etc, run }; };
    const port = 20000 + Math.floor(Math.random() * 20000);
    const r = side("r", R, { version: 1, iface: "wg0", role: "responder", peer: WG_PEER, peer_mlkem: b64(ek(I)), responder: { ip: "127.0.0.1", port } });
    const i = side("i", I, { version: 1, iface: "wg0", role: "initiator", peer: WG_PEER, peer_mlkem: b64(ek(R)), responder: { ip: "127.0.0.1", port } });
    const run = (s2: { etc: string; run: string }, w: string) => {
      const p = spawn(tsx, [bin, "run", "wg0"], { env: env(s2.etc, s2.run, w) }); procs.push(p);
      let out = ""; p.stdout.on("data", (b: Buffer) => { out += b.toString(); }); p.stderr.on("data", (b: Buffer) => { out += b.toString(); });
      return { waitFor: async (re: RegExp) => { for (let n = 0; n < 1200 && !re.test(out); n++) await new Promise((x) => setTimeout(x, 50)); if (!re.test(out)) throw new Error(`timed out: ${out}`); return out; } };
    };
    const resp = run(r, badWg);
    await resp.waitFor(/answering exchanges/);
    const init = run(i, okWg);
    expect(await init.waitFor(/exchange failed, no new key set/)).toMatch(/exchange failed, no new key set/);
    expect(await resp.waitFor(/not acknowledged/)).toMatch(/wg did not take the key on wg0/);
    expect(existsSync(join(i.run, "wg0/state.json"))).toBe(false);
    expect(readFileSync(join(d, "wg.log"), "utf8")).not.toMatch(/^set /m); // the initiator never ran wg set
  }, 120_000);

  it("end to end on loopback: responder and initiator agree, each sets it with wg, the status turns post-quantum", async () => {
    const d = temp(), wg = fakeWg(d);
    const side = (name: string, seed: Uint8Array, c: Record<string, unknown>) => { const etc = join(d, name, "etc"), run = join(d, name, "run"); mkdirSync(etc, { recursive: true }); writeFileSync(join(etc, "wg0.seed"), seed, { mode: 0o600 }); writeFileSync(join(etc, "wg0.json"), JSON.stringify(c)); return { etc, run }; };
    const port = 20000 + Math.floor(Math.random() * 20000);
    const r = side("r", R, { version: 1, iface: "wg0", role: "responder", peer: WG_PEER, peer_mlkem: b64(ek(I)), responder: { ip: "127.0.0.1", port }, allow_from: "127.0.0.1" });
    const i = side("i", I, { version: 1, iface: "wg0", role: "initiator", peer: WG_PEER, peer_mlkem: b64(ek(R)), responder: { ip: "127.0.0.1", port } });
    const start = (s: { etc: string; run: string }, until: RegExp) => new Promise<string>((resolve, reject) => {
      const p = spawn(tsx, [bin, "run", "wg0"], { env: env(s.etc, s.run, wg) }); procs.push(p);
      let out = ""; const t = setTimeout(() => reject(new Error(`timed out: ${out}`)), 60_000);
      const on = (b: Buffer) => { out += b.toString(); if (until.test(out)) { clearTimeout(t); resolve(out); } };
      p.stdout.on("data", on); p.stderr.on("data", on);
    });
    await start(r, /answering exchanges/);
    await start(i, /post-quantum pre-shared key set/);
    for (let n = 0; n < 100 && !existsSync(join(r.run, "wg0/state.json")); n++) await new Promise((x) => setTimeout(x, 50));
    const pskI = readFileSync(join(i.run, "wg0/psk"), "utf8"), pskR = readFileSync(join(r.run, "wg0/psk"), "utf8");
    expect(pskI).toBe(pskR);
    expect(Buffer.from(pskI.trim(), "base64").length).toBe(32);
    expect(statSync(join(i.run, "wg0/psk")).mode & 0o777).toBe(0o600);
    const log = readFileSync(join(d, "wg.log"), "utf8");
    expect(log).toContain(`set wg0 peer ${WG_PEER} preshared-key ${join(i.run, "wg0/psk")}`);
    expect(log).toContain(`set wg0 peer ${WG_PEER} preshared-key ${join(r.run, "wg0/psk")}`);
    const state = readFileSync(join(i.run, "wg0/state.json"), "utf8");
    expect(state).not.toContain(pskI.trim());
    const st = spawnSync(tsx, [bin, "status", "wg0"], { encoding: "utf8", env: env(i.etc, i.run, wg), timeout: 60_000 });
    expect(st.stdout).toMatch(/^post-quantum: WireGuard with an ML-KEM-768 pre-shared key/);
    expect(st.status).toBe(0);
    // R1: on a full tunnel (fwmark 0xca6c) the initiator routed the exchange outside it before its first round.
    const nftLog = readFileSync(join(d, "nft.log"), "utf8");
    expect(nftLog).toContain(`meta skuid 0 ip daddr 127.0.0.1 tcp dport ${port} meta mark set 0xca6c ct mark set meta mark`);
    expect(nftLog).toMatch(/^nft delete table inet purser_vpn_pqpsk_wg0$/m);
  }, 120_000);
});

describe("one exchange per source", () => {
  it("counts an IPv4 address whole and an IPv6 address by its /64, however it is written", () => {
    expect(sourceKey("203.0.113.9")).toBe("203.0.113.9");
    expect(sourceKey("2001:db8:1:2::1")).toBe("2001:db8:1:2::/64");
    expect(sourceKey("2001:0db8:0001:0002:ffff:1:2:3")).toBe("2001:db8:1:2::/64");
    expect(sourceKey("2001:db8::5")).toBe("2001:db8:0:0::/64");
    expect(sourceKey("2001:db8:1:3::1")).not.toBe(sourceKey("2001:db8:1:2::1"));
  });
});
