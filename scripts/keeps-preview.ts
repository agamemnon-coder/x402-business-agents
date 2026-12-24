// The three made-up firms' reports and accountant's pages as files, to look at (npx tsx scripts/keeps-preview.ts <folder>).
// No network and no company's data: the rows are test/support/keepsFirms.ts, the pages those a pilot company downloads.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { accountantPage } from "../cloud/src/keepsAccountant.js";
import { bookedExample, keepFacts } from "../cloud/src/keepsFacts.js";
import { pilotReport } from "../cloud/src/keepsReport.js";
import { TenantDb } from "../cloud/src/tenant.js";
import { testCloud } from "../test/support/cloud.js";
import { REPORT_AT, seedFirm, type FirmId } from "../test/support/keepsFirms.js";

const out = process.argv[2];
if (!out) throw new Error("say where the files go: npx tsx scripts/keeps-preview.ts <folder>");
mkdirSync(out, { recursive: true });
const c = testCloud({ secureDefaults: true });
try {
  for (const id of ["good", "small", "held"] as FirmId[]) {
    const t = await seedFirm(c, id), db = new TenantDb(c.env.sql, t.id), f = await keepFacts(db, c.env.sql, REPORT_AT), books = await bookedExample(db, f);
    for (const lang of ["en", "nl"] as const) {
      writeFileSync(join(out, `report-${id}-${lang}.pdf`), await pilotReport(f, lang));
      writeFileSync(join(out, `accountant-${id}-${lang}.pdf`), await accountantPage(f, books, lang));
    }
  }
} finally { c.close(); }
