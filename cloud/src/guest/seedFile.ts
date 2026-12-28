// The demo company's batches (./seed.gen.ts, 180 KB) as one of the Worker's own static files, read when a first guest needs
// them, so that no request pays for them and the script stays small. cloud/scripts/pdfjs.ts writes the file before a
// deploy; on Node (tests, local runs) ../node.ts gives the same bytes. The file is for the Worker itself: the path answers 404.
import { localAsset } from "../localAssets.js";

export const DEMO_COMPANY_ASSET_PATH = "/assets/demo-company.json";

type Read = (path: string) => Promise<Response | null>;
let asset: Read | null = null;
/** Where this isolate reads the deployment's static files (../worker.ts). */
export const useDemoCompanyFile = (read: Read | null): void => { asset = read; };

export type SeedBatch = Record<string, unknown>;
let kept: SeedBatch[] | null = null;

/** The seed's batches as they were made. Throws where the deployment does not have the file. */
export async function seedBatches(): Promise<SeedBatch[]> {
  if (kept) return kept;
  const local = localAsset(DEMO_COMPANY_ASSET_PATH), res = local ? null : await asset?.(DEMO_COMPANY_ASSET_PATH);
  if (!local && !res?.ok) throw new Error(`the demo company's file ${DEMO_COMPANY_ASSET_PATH} is not with this deployment (npm run cloud:pdfjs writes it): ${res?.status ?? "no static files"}`);
  kept = JSON.parse(local ? new TextDecoder().decode(local) : await res!.text()) as SeedBatch[];
  return kept;
}
