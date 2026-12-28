// The Worker of the local workerd tests, with one test-only address beside the cloud's own: POST /__test/agreement/<tenant>
// puts on record what the agreement gate asks (./pilotAgreement.ts). No route can: the committed texts are drafts, and a
// draft opens nothing (docs/pilot/agreement-gate.md). A test fixture only: bundled from a test's own configuration, never deployed.
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** Writes the entry into `dir` and answers its path; `main` is the Worker the test runs, by its absolute path. */
export function withAgreementSeed(dir: string, main: string): string {
  const out = join(dir, "seeded.ts"), rows = resolve("test/support/pilotAgreement.ts");
  writeFileSync(out, `import worker from ${JSON.stringify(main)};
import { testAgreementRows } from ${JSON.stringify(rows)};
export * from ${JSON.stringify(main)};
export default { ...worker, async fetch(req, env, ctx) {
  const m = /^\\/__test\\/agreement\\/([\\w-]+)$/.exec(new URL(req.url).pathname);
  if (!m) return worker.fetch(req, env, ctx);
  for (const r of testAgreementRows(m[1], new Date())) await env.DB.prepare(r.sql).bind(...r.params).run();
  return new Response("{}", { status: 201 });
} };
`);
  return out;
}
