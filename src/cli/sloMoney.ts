// npm run slo:money [-- --days 30] [--json]: the money SLIs of this ledger (KIT11_DB) over the window
// (src/ops/moneySli.ts; docs/ops/slo.md, SLIs 4 to 6): approval correctness, reconciliation, pay once. Reads only.
// Exits 1 when any is missed, naming the ids, so a timer or CI can alert on it.
import { openDb } from "../db/open.js";
import { moneySli, SLI_WINDOW_DAYS } from "../ops/moneySli.js";

const args = process.argv.slice(2);
const i = args.indexOf("--days");
const days = i >= 0 && /^\d{1,3}$/.test(args[i + 1] ?? "") ? Number(args[i + 1]) : SLI_WINDOW_DAYS;
const s = moneySli(openDb(process.env.KIT11_DB ?? "data/kit11.sqlite"), new Date(), days);
if (args.includes("--json")) console.log(JSON.stringify(s, null, 2));
else {
  const a = s.approval_correctness, r = s.reconciliation, p = s.pay_once;
  console.log(`window          ${s.window.from} .. ${s.window.to} (${days} days)`);
  console.log(`${s.met.approval_correctness ? "met   " : "MISSED"}  approval correctness  ${a.correct} of ${a.executed} executed${a.misses.length ? `; misses: ${a.misses.join(", ")}` : ""}`);
  console.log(`${s.met.reconciliation ? "met   " : "MISSED"}  reconciliation        ${r.runs ? `${r.clean} of ${r.runs} clean, longest gap ${r.longest_gap_hours} h` : "no run in the window: not measured"}${r.with_differences.length ? `; with differences: ${r.with_differences.join(", ")}` : ""}`);
  console.log(`${s.met.pay_once ? "met   " : "MISSED"}  pay once              ${p.paid_bills} bill(s) paid${p.paid_twice.length ? `; paid twice: ${p.paid_twice.join(", ")}` : ""}`);
}
process.exit(Object.values(s.met).every(Boolean) ? 0 : 1);
