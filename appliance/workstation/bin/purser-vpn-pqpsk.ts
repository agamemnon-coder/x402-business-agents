// purser-vpn-pqpsk (root; purser-vpn-pqpsk@<iface>.service): a post-quantum pre-shared key for one WireGuard peer,
// made by an ML-KEM-768 exchange with the peer's endpoint (outside the tunnel, so a mismatch heals) and renewed every interval (src/vpn.ts, "The post-quantum
// pre-shared key"). Fedora ships no Rosenpass; this is the Workstation's own exchange, the same on both ends.
//
//   purser-vpn-pqpsk keygen <iface>   make this end's ML-KEM-768 seed (/etc/purser/vpn-pq/<iface>.seed, 0600) once,
//                                     print its public key: pin it as peer_mlkem in the OTHER end's <iface>.json
//   purser-vpn-pqpsk pubkey <iface>   print the public key again
//   purser-vpn-pqpsk run <iface>      the service: exchange, `wg set ... preshared-key`, state; again every interval
//   purser-vpn-pqpsk status <iface>   post-quantum or classical only, and why
//
// It refuses to start (exit 1, the reason on stderr and in the journal) without its config, its seed or a pinned peer
// key: the VPN is then classical only, and the VPN app and the Status panel say so. It never sets a PSK an exchange did
// not confirm. The PSK itself is only in /run (0600, gone when the service stops) and in WireGuard; the state file
// beside it is public and names the PSK by a fingerprint. On the initiator, a full tunnel (WireGuard with a fwmark) gets
// an nftables table that routes exactly the exchange outside the tunnel (src/vpn.ts pqRouteRules). PURSER_VPN_PQ_ETC,
// PURSER_VPN_PQ_RUN, PURSER_WG and PURSER_NFT are for the tests only.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprint, killswitchCovers, parseFwmark, pinnedPeerKey, pqKeyFromSeed, pqPskAgent, PqPskConfig, pqRouteRules, pqRouteTable, vpnPqStatus, wgSetPskArgs } from "../src/vpn.js";

const ETC = process.env.PURSER_VPN_PQ_ETC ?? "/etc/purser/vpn-pq", RUN = process.env.PURSER_VPN_PQ_RUN ?? "/run/purser/vpn-pq", WG = process.env.PURSER_WG ?? "wg", NFT = process.env.PURSER_NFT ?? "nft";
const [cmd, ifaceArg] = process.argv.slice(2);
const refuse = (why: string): never => { console.error(`purser-vpn-pqpsk: REFUSED: ${why}`); process.exit(1); };
if (!ifaceArg || !/^[A-Za-z0-9_-]{1,15}$/.test(ifaceArg)) refuse("usage: purser-vpn-pqpsk keygen|pubkey|run|status <iface>");
const iface = ifaceArg!;
const seedFile = join(ETC, `${iface}.seed`), confFile = join(ETC, `${iface}.json`), dir = join(RUN, iface);

function seed(): Uint8Array {
  if (!existsSync(seedFile)) refuse(`${seedFile} is missing: run purser-vpn-pqpsk keygen ${iface} first. Until then the VPN is classical only`);
  const st = statSync(seedFile);
  if ((st.mode & 0o077) !== 0) refuse(`${seedFile} can be read by others (mode ${(st.mode & 0o777).toString(8)}): chmod 600 it, or make a new key`);
  // Owned by the account that runs this (root, as purser-vpn-pq@.service runs it): no other account placed or can swap it.
  const me = process.getuid?.() ?? 0;
  if (st.uid !== me) refuse(`${seedFile} is not owned by the account running this (owner ${st.uid}, not ${me}): chown it${me === 0 ? " to root" : ""}`);
  const s = readFileSync(seedFile);
  if (s.length !== 64) refuse(`${seedFile} is not a 64-byte ML-KEM-768 seed`);
  return new Uint8Array(s);
}
function config(): PqPskConfig {
  if (!existsSync(confFile)) refuse(`${confFile} is missing: no post-quantum key for ${iface}, the VPN is classical only`);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(confFile, "utf8")); } catch { return refuse(`${confFile} is not JSON`); }
  const c = PqPskConfig.safeParse(raw);
  if (!c.success) return refuse(`${confFile}: ${c.error.issues.map((i) => `${i.path.join(".") || "config"} ${i.message}`).join("; ")}`);
  if (c.data.iface !== iface) refuse(`${confFile} is for ${c.data.iface}, not ${iface}`);
  try { pinnedPeerKey(c.data); } catch (e) { refuse((e as Error).message); }
  return c.data;
}
const pub = (s: Uint8Array) => pqKeyFromSeed(s).publicKey;

if (cmd === "keygen") {
  if (existsSync(seedFile)) refuse(`${seedFile} exists: a new key would need re-pinning on the peer. Remove it yourself first if that is what you want`);
  mkdirSync(ETC, { recursive: true, mode: 0o700 });
  const s = new Uint8Array(randomBytes(64));
  writeFileSync(seedFile, s, { mode: 0o600, flag: "wx" });
  console.log(`ML-KEM-768 public key for ${iface} (pin it as peer_mlkem on the other end; fingerprint ${fingerprint("mlkem-ek", pub(s))}):`);
  console.log(Buffer.from(pub(s)).toString("base64"));
} else if (cmd === "pubkey") {
  const s = seed();
  console.log(Buffer.from(pub(s)).toString("base64"));
} else if (cmd === "status") {
  let st: unknown = null;
  try { st = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")); } catch { /* no state: classical only */ }
  const s = vpnPqStatus({ type: "wireguard", device: iface, active: true }, st, Date.now());
  console.log(s.detail);
  process.exit(s.mode === "pq-psk" ? 0 : 3);
} else if (cmd === "run") {
  const c = config(), s = seed();
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const pskFile = join(dir, "psk"), stateFile = join(dir, "state.json");
  const wg = (args: string[]) => spawnSync(WG, args, { encoding: "utf8", timeout: 10_000 });
  const apply = (psk: Buffer): boolean => {
    writeFileSync(`${pskFile}.new`, `${psk.toString("base64")}\n`, { mode: 0o600 }); chmodSync(`${pskFile}.new`, 0o600); renameSync(`${pskFile}.new`, pskFile);
    const r = wg(wgSetPskArgs(c, pskFile));
    if (r.status !== 0) { console.error(`purser-vpn-pqpsk: wg did not take the key on ${iface}: ${(r.stderr ?? "").trim().slice(0, 200)}`); return false; }
    return true;
  };
  const agent = pqPskAgent(c, s, {
    apply,
    onState: (st) => { writeFileSync(`${stateFile}.new`, `${JSON.stringify(st)}\n`, { mode: 0o644 }); renameSync(`${stateFile}.new`, stateFile); },
    log: (line) => console.log(`purser-vpn-pqpsk: ${line}`),
  });
  // NetworkManager re-applies its own profile when the connection comes back up, which drops the PSK: put it back.
  // A key the peer no longer has (it restarted) is mended by the next round, which runs outside the tunnel.
  setInterval(() => {
    const cur = agent.current();
    if (!cur) return;
    const r = wg(["show", iface, "preshared-keys"]);
    const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith(`${c.peer}\t`));
    if (r.status === 0 && line && line.split("\t")[1] !== cur.toString("base64")) { console.error(`purser-vpn-pqpsk: ${iface}: the pre-shared key was replaced (a reconnect); putting the post-quantum one back`); apply(cur); }
  }, 10_000).unref();
  if (c.role === "initiator") {
    const nft = (args: string[], input?: string) => spawnSync(NFT, args, { encoding: "utf8", timeout: 10_000, ...(input === undefined ? {} : { input }) });
    // The kill switch must let the exchange out, or no round can mend a key: say so if it is on without that rule.
    const ks = nft(["list", "table", "inet", "purser_vpn_killswitch"]);
    if (ks.status === 0 && !killswitchCovers(ks.stdout ?? "", c.responder)) console.error(`purser-vpn-pqpsk: ${iface}: WARNING: the VPN kill switch is on but has no rule for ${c.responder.ip} tcp ${c.responder.port}: no exchange can leave; restart purser-vpn-killswitch.service so it reads /etc/purser/vpn-pq`);
    // A full tunnel routes everything without WireGuard's fwmark into the tunnel: give the exchange that mark, before
    // every round (the mark can change when NetworkManager brings the tunnel up again).
    let routed: number | null | undefined;
    const route = () => {
      const r = wg(["show", iface, "fwmark"]);
      const mark = r.status === 0 ? parseFwmark(r.stdout ?? "") : null;
      if (mark === routed) return;
      nft(["delete", "table", "inet", pqRouteTable(iface)]);
      routed = mark;
      if (mark === null) return;
      const a = nft(["-f", "-"], pqRouteRules(iface, c.responder, mark));
      if (a.status !== 0) { routed = undefined; console.error(`purser-vpn-pqpsk: ${iface}: nft refused the exchange's route: ${(a.stderr ?? "").trim().slice(0, 200)}`); return; }
      console.log(`purser-vpn-pqpsk: ${iface}: the exchange to ${c.responder.ip}:${c.responder.port} leaves outside the tunnel (fwmark 0x${mark.toString(16)})`);
    };
    const stop = () => { if (routed) nft(["delete", "table", "inet", pqRouteTable(iface)]); process.exit(0); };
    process.on("SIGTERM", stop); process.on("SIGINT", stop);
    // Every interval; 10 s after a failed round, so a mismatch heals at once.
    const loop = async () => { route(); const ok = await agent.round(); setTimeout(() => void loop(), ok ? c.interval_s * 1000 : 10_000); };
    await loop();
  } else {
    const srv = agent.serve();
    srv.on("listening", () => console.log(`purser-vpn-pqpsk: ${iface}: answering exchanges on ${c.responder.ip}:${c.responder.port}${c.allow_from ? ` from ${c.allow_from}` : ""}`));
  }
} else refuse("usage: purser-vpn-pqpsk keygen|pubkey|run|status <iface>");
