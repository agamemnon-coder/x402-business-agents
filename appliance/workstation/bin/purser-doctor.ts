// purser-doctor (`purser doctor`): checks every Purser unit, socket, credential (present or not, never its value), the
// runtime, the bundle and the desktop, and prints green, amber and red lines with the fix for each (src/doctor.ts).
//   purser doctor              the lines
//   purser doctor --json       the report as JSON (no secret is ever in it)
//   purser doctor --save       also keep it: /var/lib/purser/doctor.json as root (first boot), else
//                              ~/.local/state/purser/doctor.json; Status and Welcome show the last one
//   --firstboot                run from purser-ws-firstboot (first boot is not finished yet, so not checked)
// Exit status: 0 nothing broken, 1 something broken (red), 2 a wrong argument.
import { join } from "node:path";
import { writeAtomic } from "../src/io.js";
import { formatDoctor, PATHS, realProbe, runDoctor } from "../src/doctor.js";

const args = process.argv.slice(2);
const known = new Set(["--json", "--save", "--firstboot", "--help"]);
const wrong = args.find((a) => !known.has(a));
if (wrong !== undefined || args.includes("--help")) {
  process.stderr.write(`usage: purser doctor [--json] [--save] [--firstboot]${wrong !== undefined ? `\nunknown argument: ${JSON.stringify(wrong.slice(0, 40))}` : ""}\n`);
  process.exit(wrong !== undefined ? 2 : 0);
}
const probe = realProbe();
const report = await runDoctor(probe, { firstboot: args.includes("--firstboot") });
const text = JSON.stringify(report, null, 2);
if (args.includes("--save")) {
  // 0644: the desktop user's Status and Welcome read first boot's result; it holds names and states only.
  try { writeAtomic(probe.root ? PATHS.rootResult : join(probe.home, PATHS.userResult), `${text}\n`, 0o644); } catch (e) { process.stderr.write(`purser doctor: could not save the result (${(e as Error).message.slice(0, 120)})\n`); }
}
process.stdout.write(`${args.includes("--json") ? text : formatDoctor(report, process.stdout.isTTY === true && !process.env.NO_COLOR)}\n`);
process.exitCode = report.summary.bad ? 1 : 0;
