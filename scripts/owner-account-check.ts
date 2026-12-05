// Read-only checks of the owner's accounts (docs/security/owner-accounts.md; the checks: src/ops/ownerAccounts.ts).
//
//   npx tsx scripts/owner-account-check.ts                 public checks only (GitHub owner kind, npm packages)
//   GITHUB_TOKEN=<the owner's own token> npx tsx ...        also the owner's GitHub 2FA (read only; never printed)
//   CLOUDFLARE_API_TOKEN=... NPM_TOKEN=... MS_GRAPH_TOKEN=...  also Cloudflare's, npm's and an Entra mailbox's sign-in
//                                                           (each read only, sent to its own API only, never printed)
//
// Exit code 0 always: the result lists what is ok, what needs attention, and what no API can tell.

import { ownerAccountChecks, type Fetch } from "../src/ops/ownerAccounts.js";

const token = process.env.GITHUB_TOKEN || undefined;
const env = (k: string) => process.env[k] || undefined;
const cf = env("CLOUDFLARE_API_TOKEN"), npm = env("NPM_TOKEN"), graph = env("MS_GRAPH_TOKEN");
const results = await ownerAccountChecks(globalThis.fetch as unknown as Fetch, { ...(token ? { githubToken: token } : {}), ...(cf ? { cloudflareToken: cf } : {}), ...(npm ? { npmToken: npm } : {}), ...(graph ? { graphToken: graph } : {}) });
const pad = (s: string, n: number) => s.padEnd(n).slice(0, n);
for (const r of results) console.log(`${pad(r.verdict, 12)} ${pad(r.account, 20)} ${pad(r.check, 36)} ${r.detail}`);
