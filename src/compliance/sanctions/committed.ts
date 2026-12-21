// The committed sanctions dataset (docs/evidence/sanctions/, written by npm run sanctions:update), loaded for this
// process: the runner calls installCommittedSanctionsList at its start (src/ops/runnerStart.ts). The dataset must match
// its record's SHA-256 and pass the schema (./list.ts readDataset); otherwise nothing is installed and the list counts as
// missing, which holds payments as a stale list does (./gate.ts staleHold): fail closed, never screened against nothing.

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { readDataset } from "./list.js";
import { sanctionsListMissing, useSanctionsList, type ListInForce } from "./screen.js";

export const SANCTIONS_DIR = "docs/evidence/sanctions";
export const SANCTIONS_DATASET_FILE = `${SANCTIONS_DIR}/sanctions-list.json`;
export const SANCTIONS_RECORD_FILE = `${SANCTIONS_DIR}/record.json`;

/** Installs the committed list from `root` (the repository); on any failure marks it missing. Returns what is in force. */
export function installCommittedSanctionsList(root: string): ListInForce | null {
  try {
    const record = JSON.parse(readFileSync(resolve(root, SANCTIONS_RECORD_FILE), "utf8")) as { dataset_sha256?: string };
    const dataset = readDataset(readFileSync(resolve(root, SANCTIONS_DATASET_FILE), "utf8"), record);
    return useSanctionsList(dataset, record.dataset_sha256);
  } catch (e) {
    sanctionsListMissing(`${SANCTIONS_DATASET_FILE}: ${(e as Error).message}`);
    return null;
  }
}
