// purser-vpn-pqpsk (root; purser-vpn-pqpsk@<iface>.service): a post-quantum pre-shared key for one WireGuard peer,
// made by an ML-KEM-768 exchange inside the tunnel and renewed every interval (src/vpn.ts, "The post-quantum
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
// beside it is public and names the PSK by a fingerprint. PURSER_VPN_PQ_ETC, PURSER_VPN_PQ_RUN and PURSER_WG are for
// the tests only.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fingerprint, pinnedPeerKey, pqKeyFromSeed, pqPskInitiate, pqPskServe, PqPskConfig, PqPskState, vpnPqStatus, wgSetPskArgs } from "../src/vpn.js";

const ETC = process.env.PURSER_VPN_PQ_ETC ?? "/etc/purser/vpn-pq", RUN = process.env.PURSER_VPN_PQ_RUN ?? "/run/purser/vpn-pq", WG = process.env.PURSER_WG ?? "wg";
const [cmd, ifaceArg] = process.argv.slice(2);
const refuse = (why: string): never => { console.error(`purser-vpn-pqpsk: REFUSED: ${why}`); process.exit(1); };
if (!ifaceArg || !/^[A-Za-z0-9_-]{1,15}$/.test(ifaceArg)) refuse("usage: purser-vpn-pqpsk keygen|pubkey|run|status <iface>");
const iface = ifaceArg!;
const seedFile = join(ETC, `${iface}.seed`), confFile = join(ETC, `${iface}.json`), dir = join(RUN, iface);

function seed(): Uint8Array {
  if (!existsSync(seedFile)) refuse(`${seedFile} is missing: run purser-vpn-pqpsk keygen ${iface} first. Until then the VPN is classical only`);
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
  const peerId = fingerprint("mlkem-ek", pinnedPeerKey(c));
  mkdirSync(dir, { recursive: true, mode: 0o755 });
  const pskFile = join(dir, "psk"), stateFile = join(dir, "state.json");
  let current: Buffer | null = null, rounds = 0;
  const wg = (args: string[]) => spawnSync(WG, args, { encoding: "utf8", timeout: 10_000 });
  const apply = (psk: Buffer): boolean => {
    writeFileSync(`${pskFile}.new`, `${psk.toString("base64")}\n`, { mode: 0o600 }); chmodSync(`${pskFile}.new`, 0o600); renameSync(`${pskFile}.new`, pskFile);
    const r = wg(wgSetPskArgs(c, pskFile));
    if (r.status !== 0) { console.error(`purser-vpn-pqpsk: wg did not take the key on ${iface}: ${(r.stderr ?? "").trim().slice(0, 200)}`); return false; }
    return true;
  };
  const took = (psk: Buffer) => {
    if (!apply(psk)) return;
    current = psk; rounds++;
    const st: PqPskState = { version: 1, iface, role: c.role, at: new Date().toISOString(), rounds, interval_s: c.interval_s, psk_id: fingerprint("psk", psk), peer_mlkem_id: peerId };
    writeFileSync(`${stateFile}.new`, `${JSON.stringify(st)}\n`, { mode: 0o644 }); renameSync(`${stateFile}.new`, stateFile);
    console.log(`purser-vpn-pqpsk: ${iface}: post-quantum pre-shared key set (key ${st.psk_id}, round ${rounds})`);
  };
  // NetworkManager re-applies its own profile when the connection comes back up, which drops the PSK: put it back.
  const watchdog = () => {
    if (!current) return;
    const r = wg(["show", iface, "preshared-keys"]);
    const line = (r.stdout ?? "").split("\n").find((l) => l.startsWith(`${c.peer}\t`));
    if (r.status === 0 && line && line.split("\t")[1] !== current.toString("base64")) { console.error(`purser-vpn-pqpsk: ${iface}: the pre-shared key was replaced (a reconnect); putting the post-quantum one back`); apply(current); }
  };
  setInterval(watchdog, 10_000).unref();
  if (c.role === "initiator") {
    const round = async () => {
      try { took(await pqPskInitiate(c, s)); } catch (e) { console.error(`purser-vpn-pqpsk: ${iface}: exchange failed, no new key set: ${(e as Error).message}`); }
    };
    await round();
    setInterval(() => void round(), c.interval_s * 1000);
  } else {
    pqPskServe(c, s, took, (why) => console.error(`purser-vpn-pqpsk: ${iface}: refused an exchange: ${why}`));
    console.log(`purser-vpn-pqpsk: ${iface}: answering exchanges on ${c.responder.ip}:${c.responder.port} from ${c.allow_from}`);
  }
} else refuse("usage: purser-vpn-pqpsk keygen|pubkey|run|status <iface>");
