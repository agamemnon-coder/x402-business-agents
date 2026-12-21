// npm run sanctions:update [-- --un] [-- --ofac] [-- --all] [-- --from <dir>] [-- --check]
//
// Downloads the official sanctions lists (src/compliance/sanctions/list.ts SOURCES: the EU consolidated financial
// sanctions list always, the UN Security Council list with --un, OFAC's SDN list with --ofac; --all for the three),
// checks each file (size bounds, the publisher's format, every entry through the schema, its floor of entries, its
// generation date), and writes the compact dataset and its record under docs/evidence/sanctions/:
//   sanctions-list.json   names, list ids, entry type and countries only (and OFAC's EVM addresses)
//   record.json           when, from where, each file's SHA-256 and size, the dataset's SHA-256, the counts
// A file that fails any check is refused and nothing is written: the dataset in place stays in force.
//
//   --from <dir>  read eu.xml, un.xml and sdn.csv from <dir> instead of downloading (a file fetched by hand)
//   --check       read the committed dataset against its record and say how old it is; exit 1 when it is stale (more
//                 than 7 days, the CFO policy's default) or does not verify
//
// Run it before the pilot and then at least weekly (the EU updates its list several times a month; the runner warns,
// and holds payments above the limit to pay alone, once the list is older than sanctions.max_age_days).

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { buildDataset, datasetText, readDataset, recordOf, SanctionsIngestRefused, SOURCES, type ListName } from "../src/compliance/sanctions/list.js";
import { SANCTIONS_DATASET_FILE, SANCTIONS_DIR, SANCTIONS_RECORD_FILE } from "../src/compliance/sanctions/committed.js";

const root = resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const flag = (f: string) => args.includes(f);
const FILE: Record<ListName, string> = { EU: "eu.xml", UN: "un.xml", OFAC: "sdn.csv" };
const MAX_AGE_DAYS = 7;

if (flag("--check")) {
  try {
    const record = JSON.parse(readFileSync(resolve(root, SANCTIONS_RECORD_FILE), "utf8"));
    const d = readDataset(readFileSync(resolve(root, SANCTIONS_DATASET_FILE), "utf8"), record);
    const age = (Date.now() - Date.parse(d.built_at)) / 86_400_000;
    console.log(`sanctions list ${d.version}: ${d.entries.length} entries, updated ${d.built_at} (${age.toFixed(1)} days ago)`);
    if (age > MAX_AGE_DAYS) { console.error(`stale: older than ${MAX_AGE_DAYS} days; run npm run sanctions:update`); process.exit(1); }
  } catch (e) {
    console.error(`does not verify: ${(e as Error).message}`);
    process.exit(1);
  }
  process.exit(0);
}

const lists: ListName[] = ["EU", ...(flag("--un") || flag("--all") ? ["UN" as const] : []), ...(flag("--ofac") || flag("--all") ? ["OFAC" as const] : [])];
const from = args.includes("--from") ? args[args.indexOf("--from") + 1] : undefined;

/** One official file, at most its size bound, within two minutes; refused past either. */
async function download(list: ListName): Promise<Uint8Array> {
  const s = SOURCES[list];
  const res = await fetch(s.url, { signal: AbortSignal.timeout(120_000), redirect: "follow", headers: { accept: list === "OFAC" ? "text/csv" : "application/xml" } });
  if (!res.ok || !res.body) throw new SanctionsIngestRefused(list, "format", `the publisher answered ${res.status}`);
  const chunks: Uint8Array[] = [];
  let n = 0;
  for await (const c of res.body as unknown as AsyncIterable<Uint8Array>) {
    n += c.length;
    if (n > s.maxBytes) throw new SanctionsIngestRefused(list, "size", `more than ${s.maxBytes} bytes`);
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

try {
  const files = [];
  for (const list of lists) {
    const bytes = from ? readFileSync(resolve(from, FILE[list])) : await download(list);
    const fetched_at = new Date().toISOString();
    console.log(`${list}: ${bytes.length} bytes, SHA-256 ${createHash("sha256").update(bytes).digest("hex")}${from ? ` (from ${from})` : ""}`);
    files.push({ list, url: SOURCES[list].url, bytes, fetched_at });
  }
  const dataset = buildDataset(files, new Date());
  const text = datasetText(dataset);
  const record = recordOf(dataset, text, SANCTIONS_DATASET_FILE);
  mkdirSync(resolve(root, SANCTIONS_DIR), { recursive: true });
  writeFileSync(resolve(root, SANCTIONS_DATASET_FILE), text);
  writeFileSync(resolve(root, SANCTIONS_RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  for (const s of dataset.sources) console.log(`${s.list}: ${s.entries} entries, generated ${s.generated_at}`);
  console.log(`wrote ${SANCTIONS_DATASET_FILE} (${record.dataset_bytes} bytes, ${record.entries} entries, ${record.names} names, SHA-256 ${record.dataset_sha256}) and ${SANCTIONS_RECORD_FILE}`);
} catch (e) {
  console.error(`refused: ${(e as Error).message}`);
  process.exit(1);
}
