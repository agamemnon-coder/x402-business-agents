// npm run compliance-map [-- --check]: writes docs/security/compliance-map.md from the control map and
// docs/security/compliance-map.json (src/compliance/programmeMap.ts). --check writes nothing and exits 1 when the
// committed page differs from what the generator writes, or when a linked file does not exist.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { linkedPaths, loadMap, MAP_DOC, renderMap } from "../compliance/programmeMap.js";

export function run(argv: string[], print: (l: string) => void = console.log): number {
  const data = loadMap();
  const missing = linkedPaths(data).filter((p) => !existsSync(p));
  for (const p of missing) print(`missing: ${p}`);
  const page = renderMap(data);
  if (argv.includes("--check")) {
    const same = existsSync(MAP_DOC) && readFileSync(MAP_DOC, "utf8") === page;
    if (!same) print(`${MAP_DOC} is not what npm run compliance-map writes`);
    return same && !missing.length ? 0 : 1;
  }
  if (missing.length) return 1;
  writeFileSync(MAP_DOC, page);
  print(`wrote ${MAP_DOC}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(run(process.argv.slice(2)));
