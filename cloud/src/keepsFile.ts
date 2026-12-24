// The two papers of a pilot as a file (24 Dec 2026): the one door to them, loaded when a person asks for one (./sandboxRoutes.ts).
import { accountantPage } from "./keepsAccountant.js";
import { bookedExample, keepFacts } from "./keepsFacts.js";
import { pilotReport } from "./keepsReport.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export async function keepsFile(what: "report" | "accountant", db: TenantDb, sql: Sql, now: Date, lang: "en" | "nl"): Promise<Buffer> {
  const f = await keepFacts(db, sql, now);
  return what === "report" ? pilotReport(f, lang) : accountantPage(f, await bookedExample(db, f), lang);
}
