// npm run azure:exercise [-- --short] [--seed <n>] [--only load,steps,random,bank,disk,lease,azure,real] [--out <file>] [--page]
// Breaks the Node host (the server that is meant for Azure, docs/node-host.md) while payments are under way, and looks at what became of
// them (test/support/exercise/). The whole of it takes at most ten minutes and writes docs/evidence/azure-exercise.json, its schema and
// docs/exercise.md; --short takes less than one and writes nothing; --out writes the record there instead, and no page. --page only writes the
// schema and the page again, from the record. It ends with 1 when anything was paid twice, unsigned, lost, stuck or shown to another
// company, or when books do not hold together: that is written down too. Local processes only: no network, no key, test money.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { LONG, runExercise, SHORT } from "../test/support/exercise/exercise.js";
import { pageOf } from "../test/support/exercise/page.js";
import { ExerciseRecord, schemaText } from "../test/support/exercise/record.js";

const RECORD = "docs/evidence/azure-exercise.json", SCHEMA = "docs/evidence/azure-exercise.schema.json", PAGE = "docs/exercise.md";
const has = (name: string): boolean => process.argv.includes(`--${name}`), arg = (name: string): string | undefined => (has(name) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : undefined);
const git = (...a: string[]): string => spawnSync("git", a, { encoding: "utf8" }).stdout.trim();
const pages = (r: ExerciseRecord): void => { writeFileSync(SCHEMA, schemaText()); writeFileSync(PAGE, pageOf(r)); };

if (has("page")) { pages(ExerciseRecord.parse(JSON.parse(readFileSync(RECORD, "utf8")))); process.exit(0); }
const seed = Number(arg("seed") ?? 20261230), only = arg("only")?.split(",") ?? [], out = arg("out");
if (!Number.isSafeInteger(seed) || seed < 0) throw new Error("--seed takes a whole number");
const begun = { commit: git("rev-parse", "HEAD"), changed: git("status", "--porcelain", "--", ".", `:!${RECORD}`, `:!${SCHEMA}`, `:!${PAGE}`) !== "" };
const run = await runExercise({ ...(has("short") ? SHORT : LONG), seed }, (l) => { console.log(l); }, only);
const record = ExerciseRecord.parse({ schema: "purser.azure-exercise/v1", at: new Date().toISOString(), ...begun, ...run });
const text = `${JSON.stringify(record, null, 1)}\n`;
if (out) writeFileSync(out, text);
else if (!has("short") && !only.length) { writeFileSync(RECORD, text); pages(record); }
for (const f of record.failures) console.log(`${f.id}: ${f.times} times, ${f.payments} payments under way${f.not_as_expected.length ? `; not as expected: ${f.not_as_expected.join("; ")}` : ""}`);
console.log(`${record.bills.handed_in} bills, ${record.bank.transfers} paid by the bank, ${record.wrong.length} faults, ${record.seconds} s`);
for (const w of record.wrong) console.log(`FAULT ${w}`);
process.exit(record.wrong.length ? 1 : 0);
