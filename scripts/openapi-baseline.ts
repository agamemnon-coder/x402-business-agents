// Writes openapi/compat-baseline.json: the public API's operations (method, path, operationId) at this release, which
// test/openapi-compat.test.ts holds every later version to until the major version goes up (P17-031). Run it when a
// release is cut, and after a major bump: npx tsx scripts/openapi-baseline.ts
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

export function publicOperations(yamlText: string): string[] {
  const doc = parse(yamlText) as { paths: Record<string, Record<string, { operationId?: string }>> };
  const ops: string[] = [];
  for (const [path, methods] of Object.entries(doc.paths)) {
    for (const [method, op] of Object.entries(methods)) if (op && typeof op === "object" && op.operationId) ops.push(`${method.toUpperCase()} ${path} ${op.operationId}`);
  }
  return ops.sort();
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const version = (JSON.parse(readFileSync("package.json", "utf8")) as { version: string }).version;
  const operations = publicOperations(readFileSync("openapi/purser.public.yaml", "utf8"));
  writeFileSync("openapi/compat-baseline.json", `${JSON.stringify({ version, operations }, null, 2)}\n`);
  console.log(`openapi/compat-baseline.json: ${operations.length} operations at ${version}`);
}
