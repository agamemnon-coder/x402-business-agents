// purser-integrity (root, purser-integrity.service and its timers; src/integrity.ts):
//   init    AIDE's first database (purser-ws-firstboot, or by hand after a reviewed change: run0 purser-integrity init)
//   check   AIDE against it (daily), the result in /var/lib/purser/integrity/state.json for the Status app
//   fsck    ostree fsck over the image's objects (weekly), its verdict kept for the next check
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { readJson, writeAtomic } from "../src/io.js";
import { AIDE_CONF, AIDE_DB, IntegrityState, STATE_FILE, summarise } from "../src/integrity.js";

const OSTREE = "/var/lib/purser/integrity/ostree.json";
const now = () => new Date().toISOString();
const same = (etc: string): boolean => { try { return readFileSync(etc).equals(readFileSync(`/usr${etc}`)); } catch { return false; } };
const ostree = (): IntegrityState["ostree"] => readJson(OSTREE, { at: null, ok: null, detail: "not run yet" });

const cmd = process.argv[2];
if (cmd === "init") {
  mkdirSync("/var/lib/purser/integrity", { recursive: true, mode: 0o755 });
  const r = spawnSync("aide", ["--init", `--config=${AIDE_CONF}`], { encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0 || !existsSync(`${AIDE_DB}.new`)) { process.stderr.write(`aide --init failed (${r.status})\n`); process.exit(1); }
  renameSync(`${AIDE_DB}.new`, AIDE_DB);
  writeAtomic(STATE_FILE, JSON.stringify(summarise({ at: now(), aideCode: 0, aideOut: "", same, ostree: ostree(), baseline: true })), 0o644);
  process.stdout.write("purser-integrity: baseline made\n");
} else if (cmd === "check") {
  const baseline = existsSync(AIDE_DB);
  const r = baseline ? spawnSync("aide", ["--check", `--config=${AIDE_CONF}`], { encoding: "utf8", maxBuffer: 64 << 20 }) : null;
  const s = summarise({ at: now(), aideCode: r ? r.status : 0, aideOut: r?.stdout ?? "", same, ostree: ostree(), baseline });
  writeAtomic(STATE_FILE, JSON.stringify(s), 0o644);
  process.stdout.write(`PURSER_INTEGRITY_EVENT=${JSON.stringify({ state: s.state, added: s.aide.added.length, removed: s.aide.removed.length, changed: s.aide.changed.length, expected: s.aide.expected, ostree: s.ostree.ok })}\n`);
} else if (cmd === "fsck") {
  const r = spawnSync("ostree", ["fsck", "--repo=/sysroot/ostree/repo"], { encoding: "utf8", maxBuffer: 64 << 20 });
  writeAtomic(OSTREE, JSON.stringify({ at: now(), ok: r.status === 0, detail: r.status === 0 ? "every object's hash holds" : (r.stderr || r.stdout).trim().split("\n").slice(-1)[0]?.slice(0, 200) ?? "failed" }), 0o644);
} else {
  process.stderr.write("usage: purser-integrity init | check | fsck\n");
  process.exit(2);
}
