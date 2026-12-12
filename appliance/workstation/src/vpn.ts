/**
 * Purser VPN: NetworkManager's VPN and WireGuard connections (nmcli, as the desktop user, which NetworkManager allows
 * for the active local session): which exist, which is up, up and down by UUID. Importing a WireGuard file adds a
 * route for traffic, so it is asked on the secure screen first (PIN and key, purser-gated "vpn.import"). No secret
 * from a connection is read or shown.
 */
import { spawnSync } from "node:child_process";
import { createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import { createConnection, createServer, isIP, type Server, type Socket } from "node:net";
import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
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

/** A WireGuard file's [Peer] endpoints: host (IPv4, [IPv6] or a name) and port. */
export function parseEndpoints(conf: string): { host: string; port: number }[] {
  return [...conf.matchAll(/^\s*Endpoint\s*=\s*(\[[0-9a-fA-F:.]+\]|[A-Za-z0-9.-]{1,253}):(\d{1,5})\s*$/gm)].map((m) => ({ host: m[1]!.replace(/^\[|\]$/g, ""), port: Number(m[2]) })).filter((e) => e.port > 0 && e.port < 65536).slice(0, 16);
}

const Endpoint = z.object({ ip: z.string().refine((x) => isIP(x) !== 0, "not an IP address"), port: z.number().int().min(1).max(65535) });
/**
 * The kill switch (nftables, loaded by purser-vpn-killswitch.service as root): traffic leaves only through the loopback
 * and VPN interfaces (wg*, tun*), plus DHCP to get an address and the VPN's own servers to reach them. Nothing else, and
 * no exception for connections already open: when the VPN drops, the machine goes quiet until it is back.
 */
export function killswitchRules(endpoints: unknown, pqExchange: unknown = []): string {
  const eps = z.array(Endpoint).min(1).max(16).parse(endpoints);
  const pq = z.array(Endpoint).max(16).parse(pqExchange);
  const lines = [
    "table inet purser_vpn_killswitch {",
    "  chain out {",
    "    type filter hook output priority filter; policy drop;",
    '    oifname "lo" accept',
    '    oifname "wg*" accept',
    '    oifname "tun*" accept',
    "    udp sport 68 udp dport 67 accept",
    "    udp sport 546 udp dport 547 accept",
    "    icmpv6 type { nd-router-solicit, nd-neighbor-solicit, nd-neighbor-advert } accept",
    ...eps.map((e) => `    ${isIP(e.ip) === 6 ? "ip6" : "ip"} daddr ${e.ip} udp dport ${e.port} accept`),
    // The post-quantum PSK exchange (purser-vpn-pqpsk) runs OUTSIDE the tunnel, so a PSK mismatch can always heal:
    // exactly the responder's address and TCP port from each initiator config in /etc/purser/vpn-pq, nothing else.
    ...pq.map((e) => `    meta skuid 0 ${isIP(e.ip) === 6 ? "ip6" : "ip"} daddr ${e.ip} tcp dport ${e.port} accept`),
    "  }",
    "}",
  ];
  return `${lines.join("\n")}\n`;
}

/** https://www.cloudflare.com/cdn-cgi/trace: the address the internet sees, its country, WARP or not. */
export function parseTrace(text: string): { ip: string; country: string | null; warp: boolean } {
  const f = Object.fromEntries(text.split("\n").map((l) => l.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k!.trim(), v!.trim()]));
  const ip = z.string().refine((x) => isIP(x) !== 0).parse(f.ip);
  return { ip, country: /^[A-Z]{2}$/.test(f.loc ?? "") ? f.loc! : null, warp: f.warp === "on" || f.warp === "plus" };
}

// --- The post-quantum pre-shared key (purser-vpn-pqpsk) -------------------------------------------------------------
//
// WireGuard's own handshake is X25519 only: traffic recorded today can be opened by a quantum computer later. Its
// pre-shared key (PSK) is mixed into every handshake, so a PSK that only a post-quantum exchange produced protects the
// tunnel even if X25519 falls. Rosenpass does exactly that, but Fedora 44, 45 and Rawhide do not package it (searched on
// packages.fedoraproject.org, 12 Dec 2026), and the appliance builds it from a pinned source tree (appliance/
// mkosi.build.chroot). The Workstation therefore carries its own, smaller exchange, modelled on Rosenpass's shape:
//
//   each peer has a static ML-KEM-768 key pair (FIPS 203), and each pins the other's public key;
//   I -> R  M1: an ephemeral ML-KEM-768 public key ekE, ctR = Encaps(R's static key), a 32-byte nonce;
//   R -> I  M2: ctI = Encaps(I's static key), ctE = Encaps(ekE), a 32-byte nonce, a key-confirmation tag;
//   I -> R  M3: I's key-confirmation tag.
//   PSK || MK = HKDF-SHA-256(ssR || ssI || ssE, salt = SHA-256(transcript), info = PQPSK_VERSION), 32 bytes each.
//
// Only the holder of R's static secret opens ctR and only the holder of I's opens ctI, so each side is authenticated
// by its pinned post-quantum key, not by WireGuard's X25519; ekE is thrown away after one exchange, so a static key
// stolen later does not open an earlier PSK. A tag that does not verify (a wrong key, a changed byte, ML-KEM's implicit
// rejection) means no PSK is set: never a classical fallback dressed as post-quantum. The exchange runs OUTSIDE the
// tunnel, over TCP to the responder's own endpoint, as Rosenpass does: were it inside, a PSK mismatch (a lost answer,
// a failed `wg set`, a peer restarted) would take the tunnel down and with it the only way to agree a new key. Outside,
// the next round always reaches the peer and both ends set the same fresh key: each exchange is independent of the last
// (no chaining), and a failed round is retried after 10 s. The channel needs no secrecy (an ML-KEM ciphertext reveals
// nothing) and the pinned keys authenticate it; the kill switch allows exactly that address and port (killswitchRules).
// The responder sets its key before it acknowledges, and acknowledges only when `wg set` took it.

export const PQPSK_VERSION = "purser/vpn-pqpsk/v1";
const EK_LEN = 1184, CT_LEN = 1088, SEED_LEN = 64, NONCE_LEN = 32, TAG_LEN = 32;
const b64 = (n: number) => z.string().max(Math.ceil(n / 3) * 4 + 4).transform((x, ctx) => { const b = Buffer.from(x, "base64"); if (b.length !== n || b.toString("base64") !== x) { ctx.addIssue({ code: "custom", message: `not ${n} bytes of base64` }); return z.NEVER; } return new Uint8Array(b); });
/** A WireGuard public key: 32 bytes, base64. */
export const WgKey = z.string().regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$/);
const IfName = z.string().regex(/^[A-Za-z0-9_-]{1,15}$/);
const Addr = z.strictObject({ ip: z.string().refine((x) => isIP(x) !== 0, "not an IP address"), port: z.number().int().min(1).max(65535) });

/** /etc/purser/vpn-pq/<iface>.json (root's, read as data). The peer's ML-KEM public key is pinned here. */
export const PqPskConfig = z.strictObject({
  version: z.literal(1),
  iface: IfName,
  role: z.enum(["initiator", "responder"]),
  /** The WireGuard peer whose PSK this sets (its public key, as `wg show` prints it). */
  peer: WgKey,
  /** The peer's static ML-KEM-768 public key (1184 bytes, base64): `purser-vpn-pqpsk keygen` printed it on the peer. */
  peer_mlkem: z.string().max(1600),
  /** Initiator: the responder's public address and TCP port, outside the tunnel. Responder: the address it listens on. */
  responder: Addr,
  /** Responder only, optional: the one address an exchange is taken from (the pinned keys authenticate it anyway). */
  allow_from: z.string().refine((x) => isIP(x) !== 0, "not an IP address").optional(),
  interval_s: z.number().int().min(30).max(120).default(60),
}).refine((c) => c.role === "responder" || c.allow_from === undefined, { message: "allow_from is for a responder only" });
export type PqPskConfig = z.infer<typeof PqPskConfig>;

/** A peer's static ML-KEM-768 key pair from its 64-byte seed (FIPS 203 d || z). */
export function pqKeyFromSeed(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array } {
  if (seed.length !== SEED_LEN) throw new Error(`an ML-KEM-768 seed is ${SEED_LEN} bytes`);
  return ml_kem768.keygen(seed);
}
/** The pinned peer key, checked: exactly 1184 bytes of canonical base64. */
export function pinnedPeerKey(c: PqPskConfig): Uint8Array {
  const r = b64(EK_LEN).safeParse(c.peer_mlkem);
  if (!r.success) throw new Error(`peer_mlkem in /etc/purser/vpn-pq/${c.iface}.json is not an ML-KEM-768 public key (1184 bytes, base64): no post-quantum key can be made, the VPN stays classical only`);
  return r.data;
}
/** A short, public fingerprint of a key or PSK (domain-separated SHA-256, 16 hex): safe to show and to log. */
export const fingerprint = (label: string, bytes: Uint8Array) => createHash("sha256").update(`${PQPSK_VERSION} ${label}\0`).update(bytes).digest("hex").slice(0, 16);

const M1 = z.strictObject({ v: z.literal(PQPSK_VERSION), ekE: b64(EK_LEN), ctR: b64(CT_LEN), nI: b64(NONCE_LEN) });
const M2 = z.strictObject({ v: z.literal(PQPSK_VERSION), ctI: b64(CT_LEN), ctE: b64(CT_LEN), nR: b64(NONCE_LEN), tagR: b64(TAG_LEN) });
const M3 = z.strictObject({ v: z.literal(PQPSK_VERSION), tagI: b64(TAG_LEN) });
const enc = (u: Uint8Array) => Buffer.from(u).toString("base64");

function transcript(ekI: Uint8Array, ekR: Uint8Array, m1: z.infer<typeof M1>, ctI: Uint8Array, ctE: Uint8Array, nR: Uint8Array): Buffer {
  const h = createHash("sha256").update(`${PQPSK_VERSION} transcript\0`);
  for (const part of [ekI, ekR, m1.ekE, m1.ctR, m1.nI, ctI, ctE, nR]) h.update(part);
  return h.digest();
}
function keys(ssR: Uint8Array, ssI: Uint8Array, ssE: Uint8Array, th: Buffer): { psk: Buffer; mk: Buffer } {
  const okm = Buffer.from(hkdfSync("sha256", Buffer.concat([ssR, ssI, ssE]), th, PQPSK_VERSION, 64));
  return { psk: okm.subarray(0, 32), mk: okm.subarray(32) };
}
const tag = (mk: Buffer, who: "initiator" | "responder", th: Buffer) => createHmac("sha256", mk).update(`${PQPSK_VERSION} confirm ${who}\0`).update(th).digest();
const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && timingSafeEqual(a, b);

export interface PqParty { seed: Uint8Array; peerEk: Uint8Array }
/** Initiator, step 1: M1, and what step 3 needs. */
export function pqPskStart(me: PqParty, rand: (n: number) => Uint8Array = (n) => new Uint8Array(randomBytes(n))) {
  const own = pqKeyFromSeed(me.seed), eph = ml_kem768.keygen(rand(SEED_LEN));
  const r = ml_kem768.encapsulate(me.peerEk, rand(32));
  const m1 = { v: PQPSK_VERSION, ekE: eph.publicKey, ctR: r.cipherText, nI: rand(NONCE_LEN) } as z.infer<typeof M1>;
  return { msg: { v: PQPSK_VERSION, ekE: enc(m1.ekE), ctR: enc(m1.ctR), nI: enc(m1.nI) }, state: { own, eph, ssR: r.sharedSecret, m1, peerEk: me.peerEk } };
}
/** Responder, step 2: checks M1, answers M2; the PSK is kept pending until M3 confirms it. */
export function pqPskRespond(me: PqParty, msg1: unknown, rand: (n: number) => Uint8Array = (n) => new Uint8Array(randomBytes(n)), own = pqKeyFromSeed(me.seed)) {
  const m1 = M1.parse(msg1);
  const ssR = ml_kem768.decapsulate(m1.ctR, own.secretKey);
  const i = ml_kem768.encapsulate(me.peerEk, rand(32)), e = ml_kem768.encapsulate(m1.ekE, rand(32)), nR = rand(NONCE_LEN);
  const th = transcript(me.peerEk, own.publicKey, m1, i.cipherText, e.cipherText, nR);
  const k = keys(ssR, i.sharedSecret, e.sharedSecret, th);
  return { msg: { v: PQPSK_VERSION, ctI: enc(i.cipherText), ctE: enc(e.cipherText), nR: enc(nR), tagR: enc(tag(k.mk, "responder", th)) }, pending: { psk: k.psk, mk: k.mk, th } };
}
/** Initiator, step 3: checks R's tag (only R's static secret could make it), answers M3 and returns the PSK. */
export function pqPskFinish(state: ReturnType<typeof pqPskStart>["state"], msg2: unknown): { msg: { v: string; tagI: string }; psk: Buffer } {
  const m2 = M2.parse(msg2);
  const ssI = ml_kem768.decapsulate(m2.ctI, state.own.secretKey), ssE = ml_kem768.decapsulate(m2.ctE, state.eph.secretKey);
  const th = transcript(state.own.publicKey, state.peerEk, state.m1, m2.ctI, m2.ctE, m2.nR);
  const k = keys(state.ssR, ssI, ssE, th);
  if (!same(tag(k.mk, "responder", th), m2.tagR)) throw new Error("the responder's confirmation does not verify: it does not hold the pinned ML-KEM key, or the exchange was changed. No key is set");
  return { msg: { v: PQPSK_VERSION, tagI: enc(tag(k.mk, "initiator", th)) }, psk: k.psk };
}
/** Responder, step 4: checks I's tag (only I's static secret could make it) and returns the PSK. */
export function pqPskConfirm(pending: ReturnType<typeof pqPskRespond>["pending"], msg3: unknown): Buffer {
  const m3 = M3.parse(msg3);
  if (!same(tag(pending.mk, "initiator", pending.th), m3.tagI)) throw new Error("the initiator's confirmation does not verify: it does not hold the pinned ML-KEM key, or the exchange was changed. No key is set");
  return pending.psk;
}

/** One newline-terminated JSON message from a socket, at most 8 KiB, within `ms`. */
function readLine(sock: Socket, ms: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let buf = "";
    const done = (err: Error | null, v?: unknown) => { clearTimeout(t); sock.off("data", onData); sock.off("error", onErr); sock.off("end", onEnd); if (err) reject(err); else resolve(v); };
    const onData = (d: Buffer) => { buf += d.toString("utf8"); const i = buf.indexOf("\n"); if (i >= 0) { try { done(null, JSON.parse(buf.slice(0, i))); } catch { done(new Error("not a JSON message")); } } else if (buf.length > 8192) done(new Error("message too long")); };
    const onErr = (e: Error) => done(e), onEnd = () => done(new Error("closed before a whole message"));
    const t = setTimeout(() => done(new Error("timed out")), ms);
    sock.on("data", onData); sock.on("error", onErr); sock.on("end", onEnd);
  });
}
const send = (sock: Socket, m: unknown) => sock.write(`${JSON.stringify(m)}\n`);

/**
 * Initiator: one exchange with the responder, outside the tunnel; the PSK, or an error (no key is set then). The
 * acknowledgement may take `ackMs`: the responder sets its key with `wg set` (up to 10 s) before it answers.
 */
export async function pqPskInitiate(c: PqPskConfig, seed: Uint8Array, ms = 5000, ackMs = 15_000): Promise<Buffer> {
  const peerEk = pinnedPeerKey(c);
  const sock = createConnection({ host: c.responder.ip, port: c.responder.port });
  sock.on("error", () => {}); // every error also ends the read in progress, which reports it
  try {
    let timer: NodeJS.Timeout | undefined;
    await new Promise<void>((res, rej) => { sock.once("connect", res); sock.once("error", rej); timer = setTimeout(() => rej(new Error("no answer from the responder")), ms); }).finally(() => clearTimeout(timer));
    const s = pqPskStart({ seed, peerEk });
    send(sock, s.msg);
    const f = pqPskFinish(s.state, await readLine(sock, ms));
    send(sock, f.msg);
    const ack = z.strictObject({ v: z.literal(PQPSK_VERSION), ok: z.literal(true) }).safeParse(await readLine(sock, ackMs));
    if (!ack.success) throw new Error("the responder did not take the key");
    return f.psk;
  } finally { sock.destroy(); }
}

export interface PqServeOptions {
  /** The deadline for M1 after a connection opens (an idle or half connection frees its slot then). */
  m1Ms?: number;
  /** The deadline for M3 after M2. */
  ms?: number;
  /** A listen that fails is tried again after this long. */
  retryMs?: number;
  /** Exchanges in flight at once; more are refused. One per source address. */
  maxConcurrent?: number;
  /** Each kind of refusal is reported at most once per this long, with a count of the ones held back. */
  logEveryMs?: number;
}

/**
 * Responder: answers one exchange per connection (from `allow_from` only, when set). It listens on the internet (the
 * exchange runs outside the tunnel), so before authentication it holds little: state per connection, at most
 * `maxConcurrent` exchanges and one per source address, M1 within `m1Ms`, the static key pair made once, refusals
 * reported at a bounded rate. `onKey` sets each confirmed PSK and says whether it took; only then is the initiator
 * told, so the initiator never sets a key this end does not have. A socket or listen error never ends the process.
 * On the server, also set allow_from or an nftables limit (`ct count over 4`, `limit rate`) on the port.
 */
export function pqPskServe(c: PqPskConfig, seed: Uint8Array, onKey: (psk: Buffer) => boolean, onRefuse: (why: string) => void = () => {}, o: PqServeOptions = {}): Server {
  const { m1Ms = 2000, ms = 5000, retryMs = 10_000, maxConcurrent = 8, logEveryMs = 10_000 } = o;
  const peerEk = pinnedPeerKey(c), own = pqKeyFromSeed(seed);
  const inFlight = new Set<string>();
  let closed = false;
  const last = new Map<string, { at: number; held: number }>();
  const refuse = (kind: string, why: string) => {
    const now = Date.now(), l = last.get(kind);
    if (l && now - l.at < logEveryMs) { l.held++; return; }
    last.set(kind, { at: now, held: 0 });
    onRefuse(l?.held ? `${why} (and ${l.held} more like it in the last ${Math.round((now - l.at) / 1000)} s)` : why);
  };
  const server = createServer((sock) => {
    sock.on("error", () => {}); // a reset mid-exchange ends the read in progress, which reports it; never the process
    const from = (sock.remoteAddress ?? "").replace(/^::ffff:/, "");
    // One exchange per source: an IPv6 host holds a whole /64, so its sources count by that prefix.
    const key = sourceKey(from);
    if (c.allow_from && from !== c.allow_from) { refuse("address", `an exchange from ${from || "?"}, not ${c.allow_from}`); sock.destroy(); return; }
    if (inFlight.has(key)) { refuse("per-address", `an exchange from ${from} is already running: one per address`); sock.destroy(); return; }
    if (inFlight.size >= maxConcurrent) { refuse("capacity", `${maxConcurrent} exchanges already running: refused ${from}`); sock.destroy(); return; }
    inFlight.add(key);
    void (async () => {
      try {
        const r = pqPskRespond({ seed, peerEk }, await readLine(sock, m1Ms), undefined, own);
        send(sock, r.msg);
        const psk = pqPskConfirm(r.pending, await readLine(sock, ms));
        if (onKey(psk)) send(sock, { v: PQPSK_VERSION, ok: true });
        else refuse("not-taken", "the key was confirmed but WireGuard did not take it here: not acknowledged, the initiator keeps its key");
      } catch (e) { refuse("exchange", `${from}: ${(e as Error).message}`); } finally { inFlight.delete(key); closeAfter(sock); }
    })();
  });
  server.on("close", () => { closed = true; });
  server.on("error", (e) => {
    refuse("listen", `cannot listen on ${c.responder.ip}:${c.responder.port}: ${e.message}; trying again in ${Math.round(retryMs / 1000)} s`);
    if (!server.listening) setTimeout(() => { if (!closed) server.listen(c.responder.port, c.responder.ip); }, retryMs).unref();
  });
  server.listen(c.responder.port, c.responder.ip);
  return server;
}

/**
 * The exchange's own route, for a FULL tunnel (AllowedIPs 0.0.0.0/0): there every packet without WireGuard's fwmark goes
 * into the tunnel, so the exchange would ride the tunnel whose key it is mending. This table gives root's packets to
 * exactly the responder's address and TCP port that fwmark (WireGuard's own UDP carries it), so they leave by the
 * physical interface, and restores it on the replies (as wg-quick does for strict reverse-path filtering). Loaded by
 * purser-vpn-pqpsk on the initiator; with no fwmark (a split tunnel) it is not needed and removed.
 */
export function pqRouteRules(iface: string, endpoint: { ip: string; port: number }, fwmark: number): string {
  const e = Endpoint.parse(endpoint), name = pqRouteTable(iface);
  if (!Number.isInteger(fwmark) || fwmark <= 0 || fwmark > 0xffffffff) throw new Error("not a WireGuard fwmark");
  const fam = isIP(e.ip) === 6 ? "ip6" : "ip", mark = `0x${fwmark.toString(16)}`;
  return [
    `table inet ${name} {`,
    "  chain route_out {",
    "    type route hook output priority mangle; policy accept;",
    `    meta skuid 0 ${fam} daddr ${e.ip} tcp dport ${e.port} meta mark set ${mark} ct mark set meta mark`,
    "  }",
    "  chain replies {",
    "    type filter hook prerouting priority mangle; policy accept;",
    `    ${fam} saddr ${e.ip} tcp sport ${e.port} ct mark ${mark} meta mark set ct mark`,
    "  }",
    "}",
    "",
  ].join("\n");
}
/** The key one exchange per source counts by: an IPv4 address whole, an IPv6 address by its /64 prefix. */
export function sourceKey(addr: string): string {
  if (isIP(addr) !== 6) return addr;
  const [head, tail] = addr.split("::");
  const h = head ? head.split(":") : [], t = tail !== undefined && tail ? tail.split(":") : [];
  const full = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill("0"), ...t];
  return `${full.slice(0, 4).map((g) => g.toLowerCase().replace(/^0+(?=.)/, "")).join(":")}::/64`;
}
/** Ends a socket after what is queued is written, and destroys it if the peer does not close within a second. */
function closeAfter(sock: { end: () => void; destroy: () => void; once: (e: "close", f: () => void) => void }): void {
  const t = setTimeout(() => sock.destroy(), 1000);
  sock.once("close", () => clearTimeout(t));
  sock.end();
}
/** The route table's name for an interface (nftables names take no "-"). */
export const pqRouteTable = (iface: string) => `purser_vpn_pqpsk_${IfName.parse(iface).replace(/-/g, "_")}`;
/** Whether a loaded kill switch (`nft list table inet purser_vpn_killswitch`) lets the exchange out to its endpoint. */
export function killswitchCovers(listing: string, endpoint: { ip: string; port: number }): boolean {
  const e = Endpoint.parse(endpoint), fam = isIP(e.ip) === 6 ? "ip6" : "ip";
  return listing.split("\n").some((l) => l.trim() === `meta skuid 0 ${fam} daddr ${e.ip} tcp dport ${e.port} accept`);
}
/** `wg show <iface> fwmark` prints "0xca6c" or "off". */
export function parseFwmark(out: string): number | null {
  const t = out.trim();
  if (!/^(0x[0-9a-f]{1,8}|[0-9]{1,10})$/i.test(t)) return null;
  const n = Number(t);
  return n > 0 && n <= 0xffffffff ? n : null;
}

/** The initiator configs' exchange endpoints, for the kill switch: from root's own files, each checked. */
export function pqExchangeEndpoints(configs: unknown[]): { ip: string; port: number }[] {
  return configs.flatMap((raw) => { const c = PqPskConfig.safeParse(raw); return c.success && c.data.role === "initiator" ? [c.data.responder] : []; }).slice(0, 16);
}

export interface PqPskAgentDeps {
  /** `wg set ... preshared-key`: true when WireGuard took the key. */
  apply(psk: Buffer): boolean;
  onState?(st: PqPskState): void;
  log?(line: string): void;
  now?(): Date;
}
/**
 * One end of the exchange, the program's logic without its files: `round()` (initiator) runs one exchange and sets the
 * key it gave; `serve()` (responder) answers. `current` is the key last set here, for the watchdog that puts it back
 * after NetworkManager reapplies its profile.
 */
export function pqPskAgent(c: PqPskConfig, seed: Uint8Array, deps: PqPskAgentDeps) {
  const peerId = fingerprint("mlkem-ek", pinnedPeerKey(c));
  const log = deps.log ?? (() => {});
  let current: Buffer | null = null, rounds = 0;
  const took = (psk: Buffer): boolean => {
    if (!deps.apply(psk)) { log(`${c.iface}: WireGuard did not take the key; this round set nothing`); return false; }
    current = psk; rounds++;
    const st: PqPskState = { version: 1, iface: c.iface, role: c.role, at: (deps.now?.() ?? new Date()).toISOString(), rounds, interval_s: c.interval_s, psk_id: fingerprint("psk", psk), peer_mlkem_id: peerId };
    deps.onState?.(st);
    log(`${c.iface}: post-quantum pre-shared key set (key ${st.psk_id}, round ${rounds})`);
    return true;
  };
  return {
    current: () => current,
    async round(ms?: number, ackMs?: number): Promise<boolean> {
      try { return took(await pqPskInitiate(c, seed, ms, ackMs)); } catch (e) { log(`${c.iface}: exchange failed, no new key set: ${(e as Error).message}`); return false; }
    },
    serve(o?: PqServeOptions): Server { return pqPskServe(c, seed, took, (why) => log(`${c.iface}: refused an exchange: ${why}`), o); },
  };
}

/** `wg set <iface> peer <key> preshared-key <file>`: the argv, from checked values only. */
export const wgSetPskArgs = (c: PqPskConfig, file: string) => ["set", IfName.parse(c.iface), "peer", WgKey.parse(c.peer), "preshared-key", file];

/** What purser-vpn-pqpsk writes after each PSK it set: public, no secret (the PSK only by its fingerprint). */
export const PqPskState = z.strictObject({ version: z.literal(1), iface: IfName, role: z.enum(["initiator", "responder"]), at: z.string().datetime(), rounds: z.number().int().min(1), interval_s: z.number().int().min(30).max(120), psk_id: z.string().regex(/^[0-9a-f]{16}$/), peer_mlkem_id: z.string().regex(/^[0-9a-f]{16}$/) });
export type PqPskState = z.infer<typeof PqPskState>;
export const pqStatePath = (iface: string) => `/run/purser/vpn-pq/${IfName.parse(iface)}/state.json`;

export type VpnPq = { mode: "pq-psk"; detail: string } | { mode: "classical-only"; detail: string } | { mode: "unknown"; detail: string };
/**
 * What a connection's key exchange is, said plainly. Post-quantum only while purser-vpn-pqpsk renewed the PSK within
 * three rounds; anything else (no state, a stale one, a state for another interface) is "classical only", with why.
 */
export function vpnPqStatus(conn: Pick<Conn, "type" | "device" | "active">, stateJson: unknown, nowMs: number): VpnPq {
  if (conn.type !== "wireguard") return { mode: "unknown", detail: "not WireGuard: Purser cannot tell or add a post-quantum key for this VPN; take its provider's word" };
  const st = PqPskState.safeParse(stateJson);
  if (!st.success || st.data.iface !== conn.device) return { mode: "classical-only", detail: "classical only: WireGuard's X25519 alone, no post-quantum pre-shared key on this tunnel (purser-vpn-pqpsk is not set up for it). Traffic recorded today could be opened by a quantum computer later" };
  const age = (nowMs - Date.parse(st.data.at)) / 1000;
  if (!(age >= -60) || age > 3 * st.data.interval_s) return { mode: "classical-only", detail: `classical only: the post-quantum key was last renewed ${Math.round(age)} s ago and is not being renewed (every ${st.data.interval_s} s expected), so it cannot be vouched for` };
  const first = st.data.rounds === 1 && age < 180 ? "; WireGuard uses it from its next handshake (at most 2 minutes), so the session keys until then are still classical" : "";
  return { mode: "pq-psk", detail: `post-quantum: WireGuard with an ML-KEM-768 pre-shared key, renewed ${Math.max(0, Math.round(age))} s ago (key ${st.data.psk_id}, peer ML-KEM key ${st.data.peer_mlkem_id})${first}` };
}

/** The VPN list with each connected tunnel's key exchange, and one line for the whole: never silent when classical. */
export function withPq(list: { connections: Conn[]; note: string | null }, readState: (path: string) => unknown, nowMs: number) {
  const connections = list.connections.map((c) => {
    if (!c.active) return { ...c, pq: null };
    const st = ((): unknown => { try { return readState(pqStatePath(c.device)); } catch { return null; } })();
    return { ...c, pq: vpnPqStatus(c, st, nowMs) };
  });
  const up = connections.filter((c) => c.pq);
  const of = (m: VpnPq["mode"]) => up.filter((c) => c.pq!.mode === m);
  const say = (cs: typeof up) => cs.map((c) => `${c.name}: ${c.pq!.detail}`).join("; ");
  const pq: VpnPq | null = !up.length ? null : of("classical-only").length ? { mode: "classical-only", detail: say(of("classical-only")) } : of("unknown").length ? { mode: "unknown", detail: say(of("unknown")) } : { mode: "pq-psk", detail: say(up) };
  return { ...list, connections, pq };
}
