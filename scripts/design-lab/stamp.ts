// Writes the version of Home's paper script (src/ui/paper.ts) into the source, after a change: npx tsx scripts/design-lab/stamp.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PAPER_BODY, PAPER_FILE } from "../../src/ui/paper.js";

const list = new URL("../../src/ui/assetVersions.ts", import.meta.url), v = createHash("sha256").update(PAPER_BODY).digest("hex").slice(0, 12);
writeFileSync(list, readFileSync(list, "utf8").replace(new RegExp(`("${PAPER_FILE}": ")[0-9a-f]*(")`), `$1${v}$2`)); console.log(PAPER_FILE, PAPER_BODY.length, v);
