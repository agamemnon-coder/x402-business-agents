// The SDK quickstart, one source for /connect-ai, the README and docs/integrations/README.md (test/sdk-quickstart.test.ts
// checks the two documents carry it word for word and runs both snippets against Purser Cloud in-process). One question:
// which invoices wait for the CFO. The TypeScript client is on npm (purser-client, since 1 Dec 2026); the Python client
// is not on PyPI yet, so the snippets run from a clone of the repository.
//
// The snippets run as pasted against the public demo: the demo company's public read-only API key (cloud/src/auth.ts
// DEMO_API_KEY: GET on the read API only, made-up data). On your own Purser Cloud, a pck_ key with the read scope.

import { DEMO_API_KEY } from "../auth.js";

export const REPO_URL = "https://github.com/agamemnon-coder/x402-business-agents";

export interface SdkQuickstart { shell: string; ts: string; py: string }

/** The public demo (test money), where the snippets run as pasted. */
export const DEMO_ORIGIN = "https://purser-try.max-31b.workers.dev";

export function sdkQuickstart(origin = DEMO_ORIGIN): SdkQuickstart {
  return {
    shell: [
      // Blobless (--filter=blob:none): the history holds old film files, fetched only if a command reads them.
      `git clone --filter=blob:none ${REPO_URL} purser && cd purser   # the history holds old films: fetch only what you check out`,
      `export PURSER_BASE_URL=${origin}`,
      `export PURSER_API_KEY=${DEMO_API_KEY}   # the demo's public read-only key; yours: pck_..., never in code`,
    ].join("\n"),
    ts: [
      "// quickstart.ts, in the clone: npx tsx quickstart.ts",
      'import { Purser } from "./sdk/typescript/src/index.js";',
      "const purser = Purser.fromEnv();",
      'for await (const i of purser.invoices({ status: "waiting_cfo" }))',
      '  console.log(i.id, i.vendor, i.currency, i.total, "waits for the CFO");',
    ].join("\n"),
    py: [
      "# quickstart.py, in the clone: python3 quickstart.py",
      'import sys; sys.path.insert(0, "sdk/python")',
      "from purser_client import Purser",
      "purser = Purser.from_env()",
      'for i in purser.invoices(status="waiting_cfo"):',
      '    print(i["id"], i["vendor"], i["currency"], i["total"], "waits for the CFO")',
    ].join("\n"),
  };
}

/** The snippets as a Markdown block for the README and docs/integrations/README.md. */
export function sdkQuickstartMarkdown(): string {
  const q = sdkQuickstart();
  return ["```sh", q.shell, "```", "", "```ts", q.ts, "```", "", "```python", q.py, "```"].join("\n");
}
