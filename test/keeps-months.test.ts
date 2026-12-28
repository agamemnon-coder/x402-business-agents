// Random months against a second reader (./support/keepsMonths.ts): every line, count and sum the papers of a pilot print
// is worked out again from the event log by code that shares nothing with theirs, and compared with the text of the PDF.
// KEEPS_MONTHS sets how many, KEEPS_FROM the first seed; the suite reads a few of them each time.
import { afterAll, beforeAll, expect, it } from "vitest";
import { accountantPage } from "../cloud/src/keepsAccountant.js";
import { bookedExample, keepFacts } from "../cloud/src/keepsFacts.js";
import { pilotReport } from "../cloud/src/keepsReport.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { pdfText } from "../src/ap/pdfText.js";
import { testCloud, type TestCloud } from "./support/cloud.js";
import { REPORT_AT } from "./support/keepsFirms.js";
import { readMonth, writeMonth } from "./support/keepsMonths.js";

const MONTHS = Number(process.env.KEEPS_MONTHS ?? 40), FROM = Number(process.env.KEEPS_FROM ?? 1);
let c: TestCloud;
beforeAll(async () => { c = testCloud({ secureDefaults: true }); await c.tenant("first"); });
afterAll(() => c.close());
const flat = async (b: Buffer) => (await pdfText(new Uint8Array(b))).text.replace(/\s+/g, " ");

it(`${MONTHS} random months: the papers say what the event log says`, async () => {
  const wrong: string[] = []; let checked = 0;
  for (let seed = FROM; seed < FROM + MONTHS; seed++) {
    const id = `t_month_${seed}`, { sql } = c.env, db = new TenantDb(sql, id);
    await writeMonth(sql, id, seed);
    const must = await readMonth(sql, id), f = await keepFacts(db, sql, REPORT_AT), report = await flat(await pilotReport(f, "en")), books = await flat(await accountantPage(f, await bookedExample(db, f), "en"));
    const miss = (what: string) => wrong.push(`month ${seed}: ${what}`);
    for (const r of f.rows) if (must.kinds[r.id] !== r.how) miss(`${r.id} is ${must.kinds[r.id]} by the log, ${r.how} in the report`);
    for (const x of must.says) if (!report.includes(x)) miss(`not said: ${x}`);
    for (const x of must.never) if (report.includes(x)) miss(`said and untrue: ${x}`);
    for (const x of must.fingerprints) if (!report.replace(/ /g, "").includes(x)) miss(`fingerprint missing: ${x}`);
    const told = must.told(report); for (const x of told) miss(`told and untrue: ${x}`);
    const nl = await flat(await pilotReport(f, "nl")); for (const x of must.dutch) if (!nl.includes(x)) miss(`not said in Dutch: ${x}`);
    if (f.all.n) for (const x of must.books) if (!books.includes(x)) miss(`books, not said: ${x}`);
    for (const x of must.booksNever) if (books.includes(x)) miss(`books, said and untrue: ${x}`);
    checked += f.rows.length + must.says.length + must.never.length + must.fingerprints.length + must.books.length + must.booksNever.length + must.dutch.length;
  }
  if (process.env.KEEPS_MONTHS) process.stderr.write(`${MONTHS} months, ${checked} comparisons, ${wrong.length} differences\n`);
  expect(wrong.slice(0, 60)).toEqual([]);
}, 60_000 + MONTHS * 2_000);
