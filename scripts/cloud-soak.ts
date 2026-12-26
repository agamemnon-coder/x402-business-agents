// npm run cloud:soak -- [--companies 20] [--invoices 10] [--rounds 3] [--seconds 0] [--record <file without extension>]:
// a crowd on one Purser Cloud on this machine, two of everything at once (test/support/cloudSoak.ts). It fails when
// anything was paid twice, a company saw another's row, a chain does not verify, or an answer was a 5xx.
// No network, no model, no Cloudflare: test money on the stand-in bank. --record writes the run as .json and .md.
import { writeFileSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { runCloudSoak, type SoakReport } from "../test/support/cloudSoak.js";

const arg = (name: string, or: number) => { const i = process.argv.indexOf(`--${name}`), v = i < 0 ? or : Number(process.argv[i + 1]); if (!Number.isInteger(v) || v < 0) throw new Error(`--${name} takes a whole number`); return v; };
const record = process.argv.includes("--record") ? process.argv[process.argv.indexOf("--record") + 1] : undefined;
// The cloud writes a line per request; here only what this run says itself.
const log = console.log.bind(console);
console.log = console.warn = console.error = () => undefined;

const r = await runCloudSoak({ companies: arg("companies", 20), invoices: arg("invoices", 10), rounds: arg("rounds", 3), seconds: arg("seconds", 0) }, (l) => log(l));
const machine = { cpus: cpus().length, cpu: cpus()[0]?.model ?? "", memory_gb: Math.round(totalmem() / 1024 ** 3), node: process.version };
log(`${r.companies} companies, ${r.invoices} invoices, ${r.paid} paid, ${r.bank_transfers} transfers at the bank, ${r.requests} requests in ${Math.round(r.ms / 1000)} s`);
for (const f of r.faults) log(`FAULT ${f}`);
if (record) { writeFileSync(`${record}.json`, `${JSON.stringify({ at: new Date().toISOString(), where: "local", machine, ...r }, null, 1)}\n`); writeFileSync(`${record}.md`, page(r, record.split("/").pop()!)); }
log(r.faults.length ? `cloud:soak: ${r.faults.length} faults` : "cloud:soak: nothing paid twice, no row of another company, every chain verifies");
process.exit(r.faults.length ? 1 : 0);

function page(x: SoakReport, name: string): string {
  const first = x.rounds[0]!, last = x.rounds.at(-1)!, n = (v: number) => v.toLocaleString("en-US"), day = new Date().toISOString().slice(0, 10), each = (k: { payments: number; cpu_ms: number }) => Math.round(k.cpu_ms / Math.max(1, k.payments));
  return `# Purser Cloud soak and load, a local run (${day})

Made by \`npm run cloud:soak\` ([scripts/cloud-soak.ts](../../scripts/cloud-soak.ts), [test/support/cloudSoak.ts](../../test/support/cloudSoak.ts)); the record: [${name}.json](${name}.json).

> [!IMPORTANT]
> **A local run, not a measurement of the hosted service.** The Worker's own request handler and engine ran in one Node
> process over SQLite in memory, with the stand-in bank and virtual passkeys: no network, no Cloudflare, no D1, no model,
> test money. The times below hold for this machine (${machine.cpus} cores, ${machine.memory_gb} GB, Node ${machine.node}), which was busy with other work.

## What was asked

${x.companies} companies at once, ${x.plan.invoices} invoices each per round, ${x.rounds.length} round${x.rounds.length === 1 ? "" : "s"} in ${Math.round(x.ms / 1000)} seconds: ${n(x.invoices)} invoices, ${n(x.requests)} requests.
Two of everything at the same moment: the same file, the same payment, the same signature, the same payment tried again,
the same sync. For every payment another company asked for it by its number, and tried to sign it (${n(x.other_company_asked)} requests).

## What the records say after it

| Question | Answer |
|---|---|
| Invoices handed in, kept once each | ${n(x.invoices)} |
| Signed and answered as paid | ${n(x.paid)} |
| Refused before the bank was asked, because the company keeps a floor of money | ${n(Object.values(x.signed_not_sent).reduce((a, b) => a + b, 0))}${Object.keys(x.signed_not_sent).length ? `: ${Object.keys(x.signed_not_sent).map((k) => `"${k}"`).join(", ")}` : ""} |
| Transfers the bank was asked for, by the bank's own list | ${n(x.bank_transfers)} |
| Faults: paid twice, another company's row, a chain that does not verify, an answer of 5xx | **${x.faults.length}** |
| Rounds after which all of it was checked | ${x.rounds.length} of ${x.rounds.length} |

${x.faults.length ? `${x.faults.map((f) => `- ${f}`).join("\n")}\n\n` : ""}The second of two was answered so: ${Object.entries(x.refused_second).map(([k, v]) => `${k} (${n(v)})`).join("; ") || "never refused"}.
Answers by status: ${Object.entries(x.answers).map(([k, v]) => `${k}: ${n(v)}`).join(", ")}.

## Whether it slows down or grows

| Round | Paid | Seconds | Processor time per paid invoice | Heap | Memory of the process |
|---|---|---|---|---|---|
${x.rounds.filter((_, i, a) => a.length <= 12 || i < 4 || i >= a.length - 4 || i % Math.ceil(a.length / 6) === 0).map((k) => `| ${k.n} | ${k.payments} | ${(k.ms / 1000).toFixed(1)} | ${each(k)} ms | ${k.heap_mb} MB | ${k.rss_mb} MB |`).join("\n")}

One paid invoice, with its ${Math.round(x.requests / Math.max(1, x.paid))} requests, took ${each(first)} ms of processor in the first round and ${each(last)} ms in the last. Every company's engine, its documents and the database live in
this one process, so memory grows with what is kept; hosted, each company has an engine and storage of its own.

## Time per route, in milliseconds, under this load

| Route | Requests | p50 | p95 | Longest |
|---|---|---|---|---|
${Object.entries(x.routes).map(([k, v]) => `| \`${k}\` | ${n(v.n)} | ${v.p50} | ${v.p95} | ${v.max} |`).join("\n")}

## What one paid invoice leaves behind

Rows in the hosted copy: ${Object.entries(x.rows).map(([k, v]) => `${k} ${n(v)} (${(v / Math.max(1, x.paid)).toFixed(1)} per paid invoice)`).join(", ")}.
The database came to ${n(Math.round(x.database_bytes / 1024))} KB, ${n(Math.round(x.database_bytes / Math.max(1, x.paid) / 1024))} KB per paid invoice, documents not counted.
`;
}
