// npm run cloud:pdfjs: copies pdf.js (unpdf's build, the same file the local payables page serves) into cloud/public,
// the Worker's static assets, before a deploy. The console's font comes from the site Worker (the SITE binding). The copy is not in git (cloud/public/assets is ignored); the version is
// the one package.json pins.
// It also writes the files served at the edge without the Worker (cloud/src/edgeAssets.ts: the icons and logos), from
// the same sources the Worker answers them from, and the committed sanctions list the Worker loads itself after a deploy
// (cloud/src/sanctionsList.ts seedSanctionsList; not served); they are not in git either (.gitignore), cloud/public/_headers is.
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { writeEdgeAssets } from "../src/edgeAssets.js";

const to = new URL("../public/assets/pdfjs.mjs", import.meta.url);
mkdirSync(new URL("../public/assets/", import.meta.url), { recursive: true });
copyFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), fileURLToPath(to));
console.log(`pdf.js copied to ${fileURLToPath(to)}`);
copyFileSync(fileURLToPath(new URL("../../docs/evidence/sanctions/sanctions-list.json", import.meta.url)), fileURLToPath(new URL("../public/assets/sanctions-list.json", import.meta.url)));
console.log("the committed sanctions list copied to cloud/public/assets");
const edge = writeEdgeAssets(fileURLToPath(new URL("../public/", import.meta.url)));
console.log(`${edge.length} files for the edge written to cloud/public`);
