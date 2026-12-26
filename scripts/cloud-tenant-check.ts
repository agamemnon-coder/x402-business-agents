// npm run cloud:tenant-check -- <origin>: asks a running Purser Cloud for one company's records with another's key, both ways,
// over every route of the code (src/ops/tenantCheck.ts; docs/runbook.md "Tenant check"). Two throwaway SANDBOX companies, each
// with a practice invoice and an admin key that ends today, in PURSER_CHECK_KEY_A and PURSER_CHECK_KEY_B: never printed. It
// sends no write that could change a company it asks as. Exit codes: 0 nothing crossed, 1 something did, 2 it did not run.
import { ROUTES } from "../cloud/src/app.js";
import { CheckRefused, tenantCheck } from "../src/ops/tenantCheck.js";

const [origin] = process.argv.slice(2), keyA = process.env.PURSER_CHECK_KEY_A, keyB = process.env.PURSER_CHECK_KEY_B;
if (!origin || !/^https:\/\/|^http:\/\/(?:127\.0\.0\.1|localhost)(?::|$)/.test(origin) || !keyA || !keyB) {
  console.error("PURSER_CHECK_KEY_A=... PURSER_CHECK_KEY_B=... npm run cloud:tenant-check -- https://<the cloud>\ntwo sandbox companies' admin keys; plain http only to this machine");
  process.exit(2);
}
try {
  const r = await tenantCheck({ origin: new URL(origin).origin, keyA, keyB, routes: ROUTES });
  for (const l of r.leaks) console.log(`CROSSED  ${l.route}  asked as ${l.as}: ${l.status || "-"}  ${l.why}`);
  console.log(`${r.ok ? "Nothing crossed" : `${r.leaks.length} crossed`}: ${r.asked} questions over ${r.routes} routes, ${r.answered} of them past the key's own rights.`);
  console.log(`Refused before any company was looked at, because only a signed-in person may: ${r.refused_first.length}.`);
  for (const [why, n] of Object.entries(r.not_asked)) console.log(`Not asked, ${why}: ${n}.`);
  process.exitCode = r.ok ? 0 : 1;
} catch (e) { console.error(e instanceof CheckRefused ? e.message : `the check stopped: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2; }
