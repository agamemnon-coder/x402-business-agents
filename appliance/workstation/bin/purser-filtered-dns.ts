// purser-filtered-dns (root; purser-filtered-dns.service and -off.service, which only purser-gated starts, after the
// owner's PIN and key): on  reads the hostname purser-gated wrote (/var/lib/purser-gate/filtered-dns.json), checks it
// again (src/filteredDns.ts DOT_HOST) and writes systemd-resolved's drop-in for Cloudflare Gateway over DNS over TLS;
// off  removes that drop-in. Then resolved reloads. Only Purser's own drop-in is written or removed; no shell, and
// nothing unchecked reaches the file.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { DROPIN_DIR, DROPIN_PATH, dropInText, FILTERED_DNS_STATE, FilteredDnsState } from "../src/filteredDns.js";

const reload = () => {
  const r = spawnSync("systemctl", ["reload-or-restart", "systemd-resolved.service"], { encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) { console.error("systemd-resolved did not reload"); process.exit(1); }
};
const cmd = process.argv[2];
if (cmd === "on") {
  let state: unknown;
  try { state = JSON.parse(readFileSync(FILTERED_DNS_STATE, "utf8").slice(0, 4096)); } catch { console.error("no filtered DNS request from the gate"); process.exit(1); }
  const p = FilteredDnsState.safeParse(state);
  if (!p.success) { console.error("the gate's request is not a Cloudflare Gateway DNS over TLS hostname"); process.exit(1); }
  mkdirSync(DROPIN_DIR, { recursive: true, mode: 0o755 });
  writeFileSync(`${DROPIN_PATH}.part`, dropInText(p.data.host), { mode: 0o644 });
  renameSync(`${DROPIN_PATH}.part`, DROPIN_PATH);
  reload();
  console.log("filtered DNS on: Cloudflare Gateway over DNS over TLS");
} else if (cmd === "off") {
  rmSync(DROPIN_PATH, { force: true }); rmSync(`${DROPIN_PATH}.part`, { force: true });
  reload();
  console.log("filtered DNS off: the image's default resolver");
} else { console.error("usage: purser-filtered-dns on|off"); process.exit(2); }
