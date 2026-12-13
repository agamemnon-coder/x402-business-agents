// The SDK quickstart (cloud/src/claude/sdkQuickstart.ts): both snippets run as pasted against Purser Cloud in this process
// (behind a listener on 127.0.0.1) with the demo company's public read-only key, the environment the shell lines set
// (PURSER_BASE_URL, PURSER_API_KEY), and answer which invoice waits for the CFO; the README, docs/integrations/README.md
// and /connect-ai carry the same snippets; the snippets themselves install nothing from npm or PyPI (the TypeScript client
// is on npm since 1 Dec 2026, the Python client not on PyPI yet), and the pages say so.
import { readFileSync } from "node:fs";
import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sdkQuickstart, sdkQuickstartMarkdown } from "../cloud/src/claude/sdkQuickstart.js";
import { connectPage } from "../cloud/src/claude/connectPage.js";
import { DEMO_API_KEY } from "../cloud/src/auth.js";
import { bareEnv, PYTHON, runText, TSX } from "./support/commands.js";
import { integrationsWorld, listen, type IntegrationsWorld } from "./support/integrationsWorld.js";
import { readmeInFull } from "../scripts/readme-in-full.js";

const run = runText;

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true }); vi.setSystemTime(new Date("2026-11-10T09:00:00Z")); });
afterAll(() => { vi.useRealTimers(); });

let w: IntegrationsWorld, base: string, server: Server;
beforeAll(async () => {
  w = await integrationsWorld();
  ({ base, server } = await listen(w.c));
  // The demo company's invoices that wait for the CFO, as the API answers them to its public key.
  const r = await w.c.req("GET", "/v1/invoices?status=waiting_cfo", { key: DEMO_API_KEY });
  waits = (r.json.items as { id: string; vendor: string; currency: string; total: string }[]).map((i) => `${i.id} ${i.vendor} ${i.currency} ${i.total} waits for the CFO`).join("\n");
}, 60_000);
afterAll(() => { server.close(); w.c.close(); });

const q = sdkQuickstart();
let waits = "";
/** The environment the quickstart's shell lines set, with this process's cloud for the demo's address. */
const shellEnv = () => {
  const set = Object.fromEntries([...q.shell.matchAll(/^export (\w+)=(\S+)/gm)].map((m) => [m[1]!, m[2]!]));
  expect(set).toEqual({ PURSER_BASE_URL: "https://purser-try.max-31b.workers.dev", PURSER_API_KEY: DEMO_API_KEY });
  return bareEnv({ ...set, PURSER_BASE_URL: base });
};

describe("the SDK quickstart", () => {
  it("Python: with the demo's public key, prints the invoice that waits for the CFO", { timeout: 120_000 }, async () => {
    expect(waits).toMatch(/^AP-\d{4} Bergtex Textil GmbH EUR \d+\.\d{2} waits for the CFO$/);
    const out = await run(PYTHON, ["-B", "-c", q.py], { env: shellEnv(), timeout: 60_000 });
    expect(out.stdout.trim()).toBe(waits);
  });

  it("TypeScript: with the demo's public key, prints the invoice that waits for the CFO", { timeout: 120_000 }, async () => {
    const out = await run(process.execPath, [TSX, "--input-type=module", "-e", q.ts], { env: shellEnv(), timeout: 90_000 });
    expect(out.stdout.trim()).toBe(waits);
  });

  it("is 5 to 8 lines each, takes the demo's public key (never a pck_ key), and installs from the repository", { timeout: 120_000 }, () => {
    for (const s of [q.ts, q.py]) {
      expect(s.split("\n").length).toBeGreaterThanOrEqual(5);
      expect(s.split("\n").length).toBeLessThanOrEqual(8);
    }
    expect(q.shell).toContain(`PURSER_API_KEY=${DEMO_API_KEY}`);
    expect(q.shell).toContain("PURSER_BASE_URL=https://purser-try.max-31b.workers.dev");
    expect(q.shell).toContain("git clone --filter=blob:none https://github.com/agamemnon-coder/x402-business-agents");
    expect(`${q.shell}${q.ts}${q.py}`).not.toMatch(/pck_[A-Za-z0-9]{4,}|npm install|pip install/);
  });

  it("the README, docs/integrations/README.md and /connect-ai carry the same snippets, and say npm has the TypeScript client, PyPI not the Python one yet", { timeout: 120_000 }, async () => {
    // 13 Dec 2026: the README's "Try it in 2 minutes" with the snippets is docs/readme-in-full.md (read with its links from
    // the root); the README's "For AI agents" links both clients.
    expect(readFileSync("README.md", "utf8")).toContain("[sdk/typescript](sdk/typescript/README.md), [sdk/python](sdk/python/README.md)");
    for (const f of ["README.md", "docs/integrations/README.md"]) {
      const md = f === "README.md" ? readmeInFull() : readFileSync(f, "utf8");
      expect({ f, has: md.includes(sdkQuickstartMarkdown()) }).toEqual({ f, has: true });
      expect({ f, says: /npm install purser-client/.test(md) && /not on PyPI yet/.test(md) && !/not published to npm/.test(md) }).toEqual({ f, says: true });
    }
    const html = await connectPage("https://purser.example.com").text();
    const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
    const here = sdkQuickstart("https://purser.example.com");
    for (const s of [here.shell, here.ts, here.py]) expect(html).toContain(esc(s));
    expect(html).toContain("<code>npm install purser-client</code>");
    expect(html).toContain("not on PyPI yet");
    expect(html).not.toContain("not published to npm");
  });
});
