// purser-killswitch (root; purser-vpn-killswitch.service and -off.service, which only purser-gated starts, after the
// owner's PIN and key): on  loads the kill switch for the endpoints purser-gated wrote (/var/lib/purser-gate/
// vpn-killswitch.json), built by src/vpn.ts killswitchRules; off  removes it. The table is Purser's own; nothing else
// in nftables is touched. The post-quantum PSK exchange's endpoints (/etc/purser/vpn-pq/*.json, root's) are allowed too.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { killswitchRules, pqExchangeEndpoints } from "../src/vpn.js";

const STATE = "/var/lib/purser-gate/vpn-killswitch.json", RULES = "/run/purser/vpn-killswitch.nft";
const nft = (args: string[]) => spawnSync("nft", args, { encoding: "utf8", timeout: 10_000 });
const cmd = process.argv[2];
if (cmd === "on") {
  // The post-quantum PSK exchanges (purser-vpn-pqpsk) go to each initiator config's responder, outside the tunnel.
  const pqDir = "/etc/purser/vpn-pq";
  const pqConfigs = existsSync(pqDir) ? readdirSync(pqDir).filter((f) => /^[A-Za-z0-9_-]{1,15}\.json$/.test(f)).flatMap((f) => { try { return [JSON.parse(readFileSync(`${pqDir}/${f}`, "utf8")) as unknown]; } catch { return []; } }) : [];
  const rules = killswitchRules((JSON.parse(readFileSync(STATE, "utf8")) as { endpoints: unknown }).endpoints, pqExchangeEndpoints(pqConfigs));
  mkdirSync("/run/purser", { recursive: true, mode: 0o755 }); writeFileSync(RULES, rules, { mode: 0o644 });
  nft(["delete", "table", "inet", "purser_vpn_killswitch"]);
  const r = nft(["-f", RULES]); if (r.status !== 0) { console.error(`nft refused the kill switch: ${r.stderr.trim()}`); process.exit(1); }
  console.log("kill switch on: traffic leaves only through the VPN");
} else if (cmd === "off") {
  nft(["delete", "table", "inet", "purser_vpn_killswitch"]); if (existsSync(STATE)) rmSync(STATE); rmSync(RULES, { force: true });
  console.log("kill switch off");
} else { console.error("usage: purser-killswitch on|off"); process.exit(2); }
