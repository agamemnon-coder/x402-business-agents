// purser-update-floor (root, the last step of purser-update-stage.service): a staged image with a lower security version
// than this machine's (the booted image's, or the higher one its TPM remembers), or none, is dropped before any restart can start it (../src/updates.ts dropBelowFloor). bootc has
// no command for that; rpm-ostree, which works on the same deployments, does.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dropBelowFloor, tpmFloorOf } from "../src/updates.js";

const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8", timeout: 120_000 });
const r = dropBelowFloor({
  status: () => { const s = run("bootc", ["status", "--json"]); return s.status === 0 ? s.stdout : null; },
  readText: (p) => { try { return readFileSync(p, "utf8").slice(0, 1 << 20); } catch { return null; } },
  drop: () => { run("rpm-ostree", ["cleanup", "--pending"]); },
  tpmFloor: tpmFloorOf(run),
});
console.log(`purser-update-floor: ${r.why}`);
process.exitCode = r.ok ? 0 : 1;
