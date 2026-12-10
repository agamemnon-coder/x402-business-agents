# Open-source agent projects: adopted, pinned, reviewed (X-591-006)

Every open-source project Purser's agents run on or with, pinned by exact version or commit, with why it was taken and
how it is reviewed; and the ones looked at and not taken. Written 10 December 2026 by Claude (an AI model) for the
maintainer. `test/agent-projects.test.ts` fails when a pin here no longer matches the lockfile or the workflows.

## Adopted

| Project | Pin | Used for | Review |
|---|---|---|---|
| Anthropic TypeScript SDK (`@anthropic-ai/sdk`) | 1.14.0 (package-lock.json, integrity checked by `npm ci`) | every model call (agents, Ask Purser, the reader) | Dependabot; OSV scan in CI; the model change gate (`src/evals/manifest.ts`) on any model change |
| Model Context Protocol SDK (`@modelcontextprotocol/sdk`) | 1.32.2 (package-lock.json) | Purser's MCP server and the MCP approval firewall | Dependabot; OSV; the firewall pins upstream tool definitions (`docs/mcp-firewall.md`) |
| Claude Code Action (`anthropics/claude-code-action`) | commit `9f8ede8e419ef9c96137a6e6da7e943d25a08412` (v1.0.292) | the AI security review of each pull request and the weekly audit | pinned by SHA in the workflows; read-only tools; advisory only, never merges |

## Looked at, not taken (or parked)

| Project or idea | Decision | Why |
|---|---|---|
| A general agent framework (LangChain-style orchestration) | not taken | the agents are a small loop of Purser's own (`src/agents/loop.ts`) so every model input and tool is visible and tested |
| zkVM proofs of the guard (RISC Zero) and a verified Rust core in production | parked | built under `verified/`; not on the money path until a release process can rebuild them reproducibly (X-PLAN-055) |
| Third-party MCP servers given to the agents directly | not taken | they reach Purser only through the approval firewall, which holds money and payee tools for the CFO |

New adoptions are added here in the pull request that adopts them; the pin moves with Dependabot's pull requests.
