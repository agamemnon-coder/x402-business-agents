// purser-lockdown (root; purser-lockdown.service at boot and when purser-gated turns Lockdown Mode on, and
// purser-lockdown-off.service, which only purser-gated starts, after the owner's PIN and key): on  applies what
// src/lockdown.ts lockdownCommands says for the gate's state file (no new USB, radios off but the Wi-Fi kept, nothing
// leaves but the vault's link); off  takes back only Lockdown Mode's own USB policy and nftables table.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { defaults, Settings } from "../src/config.js";
import { LOCKDOWN_FILE, LOCKDOWN_RULES, lockdownCommands, lockdownRules, readLockdown, unlockCommands } from "../src/lockdown.js";

const run = (c: string[]) => spawnSync(c[0]!, c.slice(1), { encoding: "utf8", timeout: 15_000 });
const cmd = process.argv[2];
if (cmd === "on") {
  const st = readLockdown((() => { try { return readFileSync(LOCKDOWN_FILE, "utf8"); } catch { return null; } })());
  if (!st.on) { console.log("Lockdown Mode is off"); process.exit(0); }
  // N1's address from the owner's settings, read-only here (the desktop user's file, written by purser-desk).
  let n1 = defaults().n1;
  try { const home = (spawnSync("getent", ["passwd", "1000"], { encoding: "utf8" }).stdout.split(":")[5] ?? "").trim(); if (home.startsWith("/")) n1 = Settings.parse(JSON.parse(readFileSync(`${home}/.config/purser/settings.json`, "utf8"))).n1; } catch { /* none set: nothing leaves at all */ }
  mkdirSync("/run/purser", { recursive: true, mode: 0o755 });
  writeFileSync(LOCKDOWN_RULES, lockdownRules(n1), { mode: 0o644 });
  run(["nft", "delete", "table", "inet", "purser_lockdown"]);
  const failed = lockdownCommands(st).filter((c) => run(c).status !== 0).map((c) => c.join(" "));
  if (failed.length) { console.error(`Lockdown Mode: ${failed.length} step(s) failed: ${failed.join("; ")}`); process.exit(1); }
  console.log(`Lockdown Mode on: ${st.wifi ? `Wi-Fi ${st.wifi} kept` : "every radio off"}, no new USB, only the vault's link`);
} else if (cmd === "off") {
  for (const c of unlockCommands()) run(c);
  console.log("Lockdown Mode off");
} else { console.error("usage: purser-lockdown on|off"); process.exit(2); }
