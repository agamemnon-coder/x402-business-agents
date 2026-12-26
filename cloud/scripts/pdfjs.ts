// npm run cloud:pdfjs: copies pdf.js (unpdf's build, the same file the local payables page serves) into cloud/public,
// the Worker's static assets, before a deploy, and the console's two fonts (src/ui: Inter and Mona Sans, both SIL OFL
// 1.1): app.purseragent.com has no SITE binding, so until 21 Dec 2026 it served neither. The copies are not in git (cloud/public/assets is ignored); the version is
// the one package.json pins.
// It also writes the files served at the edge without the Worker (cloud/src/edgeAssets.ts: the icons and logos), from
// the same sources the Worker answers them from, and the committed sanctions list the Worker loads itself after a deploy
// (cloud/src/sanctionsList.ts seedSanctionsList; not served), and the demo company's batches (cloud/src/guest/seedFile.ts; not served); they are not in git either (.gitignore), cloud/public/_headers is.
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { writeEdgeAssets } from "../src/edgeAssets.js";
import { SEED_BATCHES } from "../src/guest/seed.gen.js";
import { DEMO_COMPANY_ASSET_PATH } from "../src/guest/seedFile.js";

const to = new URL("../public/assets/pdfjs.mjs", import.meta.url);
mkdirSync(new URL("../public/assets/", import.meta.url), { recursive: true });
copyFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), fileURLToPath(to));
for (const f of ["inter.woff2", "mona-sans.woff2"]) copyFileSync(new URL(`../../src/ui/${f}`, import.meta.url), new URL(`../public/assets/${f}`, import.meta.url));
console.log(`pdf.js copied to ${fileURLToPath(to)}`);
copyFileSync(fileURLToPath(new URL("../../docs/evidence/sanctions/sanctions-list.json", import.meta.url)), fileURLToPath(new URL("../public/assets/sanctions-list.json", import.meta.url)));
console.log("the committed sanctions list copied to cloud/public/assets");
writeFileSync(new URL(`../public${DEMO_COMPANY_ASSET_PATH}`, import.meta.url), JSON.stringify(SEED_BATCHES));
console.log("the demo company's batches written to cloud/public/assets");
const edge = writeEdgeAssets(fileURLToPath(new URL("../public/", import.meta.url)));
console.log(`${edge.length} files for the edge written to cloud/public`);
