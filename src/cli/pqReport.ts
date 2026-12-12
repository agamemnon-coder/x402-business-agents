// npm run pq:report: the post-quantum readiness report (src/crypto/pqReadiness.ts). Offline: it reads the CBOM, Purser
// OS's CBOM and the committed configuration, and lists every use of cryptography as post-quantum, hybrid, symmetric or
// classical only, each classical-only use with its reason and plan.
//
//   npm run pq:report              writes docs/evidence/pq-readiness.json and docs/evidence/pq-readiness.md
//   npm run pq:report -- --check   exits 1 when the committed record is not what the files give now
//
// It refuses (exit 1, nothing written) when a classical-only use has no listed reason or plan.
import { readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { pqReadiness, pqReadinessMarkdown } from "../crypto/pqReadiness.js";

export const RECORD = "docs/evidence/pq-readiness.json", SUMMARY = "docs/evidence/pq-readiness.md";
const ROOT = resolve(import.meta.dirname, "../..");

/** The two files' contents, as the report writes them. */
export function pqReportFiles(root = ROOT): Record<string, string> {
  const r = pqReadiness(root);
  return { [RECORD]: `${JSON.stringify(r, null, 2)}\n`, [SUMMARY]: `${pqReadinessMarkdown(r)}\n` };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  let files: Record<string, string>;
  try { files = pqReportFiles(); } catch (e) { console.error((e as Error).message); process.exit(1); }
  if (process.argv.includes("--check")) {
    const stale = Object.entries(files).filter(([f, text]) => { try { return readFileSync(join(ROOT, f), "utf8") !== text; } catch { return true; } }).map(([f]) => f);
    if (stale.length) { console.error(`not what the files give now: ${stale.join(", ")} (run npm run pq:report)`); process.exit(1); }
    console.log("post-quantum readiness record is current");
  } else {
    for (const [f, text] of Object.entries(files)) writeFileSync(join(ROOT, f), text);
    const s = (JSON.parse(files[RECORD]!) as { summary: Record<string, number> }).summary;
    console.log(`post-quantum readiness: ${s.uses} uses, ${s.pq} post-quantum, ${s.hybrid} hybrid, ${s.symmetric} symmetric, ${s["classical-only"]} classical only (each with its reason and plan); wrote ${RECORD} and ${SUMMARY}`);
  }
}
