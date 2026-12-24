// npm run sealed:build: writes cloud/src/sealedExport.gen.ts, the browser side of the sealed export (./sealedExportBuild.ts).
import { writeFileSync } from "node:fs";
import { sealedExportGen } from "./sealedExportBuild.js";

const out = await sealedExportGen();
writeFileSync("cloud/src/sealedExport.gen.ts", out);
console.log(`cloud/src/sealedExport.gen.ts: ${out.length} characters`);
