// Writes the versions of Home's two scripts (src/ui/paper.ts, src/ui/sealMotion.ts) into the source, after a change: npx tsx scripts/design-lab/stamp.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PAPER_BODY, PAPER_FILE } from "../../src/ui/paper.js";
import { MOTION_BODY, MOTION_FILE } from "../../src/ui/sealMotion.js";

const list = new URL("../../src/ui/assetVersions.ts", import.meta.url);
for (const [file, body] of [[PAPER_FILE, PAPER_BODY], [MOTION_FILE, MOTION_BODY]] as const) {
  const v = createHash("sha256").update(body).digest("hex").slice(0, 12);
  writeFileSync(list, readFileSync(list, "utf8").replace(new RegExp(`("${file}": ")[0-9a-f]*(")`), `$1${v}$2`)); console.log(file, body.length, v);
}
