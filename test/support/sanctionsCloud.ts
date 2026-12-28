// The sanctions list in a test's Purser Cloud database (cloud/src/sanctionsList.ts), written as the owner's upload
// writes it, without the upload route: the committed list (for the pilot's KYB check, which screens the names again
// against it) or a test's own fixture list (for the engines' gates). Never the network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { datasetText, type SanctionsDataset } from "../../src/compliance/sanctions/list.js";
import { partsOf, SANCTIONS_LIST_TABLE, SANCTIONS_PARTS_TABLE, storedListMeta, writeSanctionsList } from "../../cloud/src/sanctionsList.js";
import type { Sql } from "../../cloud/src/store.js";

let committed: string | null = null;
/** docs/evidence/sanctions/sanctions-list.json as committed (read once per process). */
export const committedSanctionsText = (): string => (committed ??= readFileSync(new URL("../../docs/evidence/sanctions/sanctions-list.json", import.meta.url), "utf8"));

/** Writes `text` (a dataset's exact text) as the list in force. */
export async function writeTestSanctionsList(sql: Sql, text: string, by = "platform:test"): Promise<string> {
  const d = JSON.parse(text) as SanctionsDataset;
  const sha256 = createHash("sha256").update(text).digest("hex");
  await writeSanctionsList(sql, text, { sha256, version: d.version, built_at: d.built_at, bytes: Buffer.byteLength(text), parts: 0, entries: d.entries.length, uploaded_at: new Date().toISOString(), uploaded_by: by });
  return sha256;
}

/** The committed list as the list in force, unless it already is. */
export async function seedCommittedSanctionsList(sql: Sql): Promise<void> {
  const text = committedSanctionsText();
  const sha = createHash("sha256").update(text).digest("hex");
  if ((await storedListMeta(sql))?.sha256 !== sha) await writeTestSanctionsList(sql, text);
}

/**
 * The committed list as if it had been fetched an hour before `now`, as the list in force. The committed one is refused
 * a week after it was fetched (KYB_LIST_MAX_AGE_DAYS), which is right for a deployment and says nothing about a page.
 */
export async function seedSanctionsListOfToday(sql: Sql, now: Date): Promise<void> {
  const built_at = new Date(now.getTime() - 3_600_000).toISOString();
  if ((await storedListMeta(sql))?.built_at !== built_at) await writeTestSanctionsList(sql, datasetText({ ...(JSON.parse(committedSanctionsText()) as SanctionsDataset), built_at }));
}

/** A test's fixture list as the list in force; returns its SHA-256. */
export const seedFixtureSanctionsList = (sql: Sql, d: SanctionsDataset): Promise<string> => writeTestSanctionsList(sql, datasetText(d));

/** A made-up list that names no one a test pays (updated `builtAt`, now by default): fresh, so nothing is held for age. */
export function cleanSanctionsList(builtAt = new Date().toISOString()): SanctionsDataset {
  return {
    schema: "purser.sanctions/v1", version: `EU ${builtAt.slice(0, 10)} test fixture`, built_at: builtAt,
    sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: builtAt, fetched_at: builtAt, sha256: "0".repeat(64), bytes: 1, entries: 2 }],
    entries: [
      { id: "EU.9001.01", list: "EU", type: "entity", names: ["Zarnovia Heavy Industries LLC"], countries: ["XA"] },
      { id: "EU.9002.02", list: "EU", type: "person", names: ["Quorvin Talbeck"], countries: [] },
    ],
  };
}

/**
 * The same, straight into a test's cloud database held as better-sqlite3 (the D1 stand-in of the engine's tests), so a
 * company's engine there screens against a list instead of holding every payment above the limit for a missing one.
 */
export function seedCleanSanctionsListSync(db: { exec(sql: string): unknown; prepare(sql: string): { run(...v: unknown[]): unknown } }, d: SanctionsDataset = cleanSanctionsList()): string {
  const text = datasetText(d);
  const sha256 = createHash("sha256").update(text).digest("hex");
  db.exec(SANCTIONS_LIST_TABLE);
  db.exec(SANCTIONS_PARTS_TABLE);
  const parts = partsOf(text);
  db.prepare("DELETE FROM sanctions_list_parts").run();
  parts.forEach((p, n) => db.prepare("INSERT INTO sanctions_list_parts (sha256, n, piece) VALUES (?, ?, ?)").run(sha256, n, p));
  db.prepare("INSERT OR REPLACE INTO sanctions_list (id, sha256, version, built_at, bytes, parts, entries, uploaded_at, uploaded_by) VALUES ('current', ?, ?, ?, ?, ?, ?, ?, 'platform:test')")
    .run(sha256, d.version, d.built_at, Buffer.byteLength(text), parts.length, d.entries.length, new Date().toISOString());
  return sha256;
}
