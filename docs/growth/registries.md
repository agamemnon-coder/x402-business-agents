# Registries, directories and profiles: where Purser is listed, and the owner's steps

**Where an agent, a developer or an investor looks Purser up, what is already done, and the exact text for each
place the owner still submits by hand. Test money only, said everywhere.**

Written 21 December 2026. Every fact in the texts below is in a committed record, linked where it is used; nothing
here claims a customer, revenue or live money. Purser's agent files on the site itself (the cards, the AI Catalog,
DNS-AID) are in [agent-readiness.md](agent-readiness.md); paying agents and x402 in [agent-commerce.md](agent-commerce.md).

## The name

Use one name everywhere: **Purser AI** as the display name on profiles and directories, where "Purser" alone is
taken or ambiguous (a purser is also a ship's officer), with the tagline below. The legal trade name stays as the
Chamber of Commerce registration has it (`trade_name`, [src/lib/legalEntity.ts](../../src/lib/legalEntity.ts); "Purser"
per [docs/compliance/README.md](../compliance/README.md#open-items)), the product on the site stays "Purser", and the
domain is purseragent.com. The owner decides once and keeps it: the same name, logo
([docs/assets/brand](../assets/brand/)) and one-line description on every profile.

- **One line (under 100 characters):** Pays a company's supplier invoices. AI agents propose; the CFO signs. Not a bank.
- **Two lines:** AI agents read supplier invoices and propose payments within the CFO's limits; above a limit, the CFO
  signs the exact terms with Face ID, and one cent changed afterwards means nothing is paid. Test money only.

## 1. The official MCP Registry

**Status: published, and valid.** `io.github.agamemnon-coder/purser` is in the registry; on 21 December 2026 its API
listed versions 1.1.0 to 2.0.0, with 2.0.0 (published 14 December 2026) as the latest
(`curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.agamemnon-coder/purser"`).

The repository's [server.json](../../server.json) was checked on 21 December 2026:

- against the registry's current released schema,
  `https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json` (the newest dated schema in the
  registry's changelog; the copy in `fixtures/mcp-registry/` is identical to the one served): valid;
- against the registry's own semantic checks (`POST https://registry.modelcontextprotocol.io/v0.1/validate`, the
  checks a publish runs: name, version, repository, website, icons, remote URL and its variables): `{"valid":true,"issues":[]}`.

Nothing needed fixing. `test/mcp-registry.test.ts` keeps it valid (schema, remote, version equal to the server's own).

**Publishing a new version.** It runs online, with no personal login, from
[.github/workflows/mcp-publish.yml](../../.github/workflows/mcp-publish.yml) when a release is published (it logs in
with the repository's GitHub OIDC token; details in [connect-claude.md](../connect-claude.md#the-mcp-registry)). Before
a release, raise `version` together in `server.json`, `package.json` and `cloud/src/claude/mcp.ts` (`SERVER_VERSION`);
the registry refuses a version it already has. By hand, from the repository's root, as the GitHub user
`agamemnon-coder` (the `io.github.agamemnon-coder/` namespace is granted to that login only):

```sh
# Install the publisher (macOS: brew install mcp-publisher)
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/').tar.gz" | tar xz mcp-publisher
./mcp-publisher login github          # device flow: open github.com/login/device, enter the code, as agamemnon-coder
./mcp-publisher validate              # the same checks as the registry, without publishing
./mcp-publisher publish
curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.agamemnon-coder/purser"
```

"You do not have permission to publish this server" means the login is not `agamemnon-coder`. Many directories
(PulseMCP among them) read the official registry, so a new version reaches them without a separate submission.

## 2. Other directories, with the text to submit

Search each one for "Purser" first: several crawl GitHub and the official registry, so the entry may exist and only
need claiming. Submit the same facts everywhere. The MCP server is remote-only (Purser Cloud's test deployment); its
code is public in this repository.

The common fields:

| Field | Value |
|---|---|
| Name | Purser AI |
| MCP endpoint | `https://purser-try.max-31b.workers.dev/mcp` (Streamable HTTP) |
| Auth | OAuth (the client signs in), or `Authorization: Bearer purser-demo-read-only` for the made-up demo company |
| Repository | https://github.com/agamemnon-coder/x402-business-agents |
| Website | https://purseragent.com/for-agents |
| Registry name | `io.github.agamemnon-coder/purser` |
| License | MIT |
| Category | Finance / payments |
| Logo | https://purseragent.com/icon.png |

The description (paste as is):

> Read a company's books in Purser: invoices, payments, cash, VAT, approvals and the CFO's policy. A propose-scoped
> token files an invoice's payment for the CFO's approval. It never approves or pays: above the CFO's limit the CFO
> signs the exact terms with a passkey (Face ID). Test money only (Airwallex sandbox, Alta testnet); the demo token
> reads a made-up company.

| Where | How | What to send |
|---|---|---|
| **Smithery** (smithery.ai) | Sign in with GitHub, then publish an existing hosted server by its URL ("bring your own hosting": Smithery's gateway proxies to the endpoint) | The endpoint, the description, the repository. Say "OAuth or the demo token" under configuration. |
| **Glama** (glama.ai/mcp/servers) | Glama crawls GitHub; search for the repository, then claim the listing with the GitHub account that owns it (a `glama.json` naming maintainers is only needed for an organisation's repository) | The description. Glama's quality score reads the server's tools, so the demo token helps it run. |
| **mcp.so** | mcp.so/submit, "remote endpoint" | The common fields and the description. |
| **PulseMCP** (pulsemcp.com) | Reads the official MCP Registry; if the entry does not appear within a week, use its submit form | The registry name. |
| **awesome-remote-mcp-servers** (github.com/punkpeye/awesome-remote-mcp-servers) | A pull request adding one line under "Finance", in alphabetical order. The list asks for a backlink to the server's Glama listing (claim it first) and only lists endpoints that answer an MCP `initialize` | The line below. (Not awesome-mcp-servers: that list is for servers you install and run yourself; Purser's is hosted.) |
| **x402 ecosystem lists** (the x402 site's ecosystem page, x402scan) | x402scan reads the site's `/.well-known/x402` and `/openapi.json` (worker/src/agentCommerce.ts); register `https://purseragent.com/x402/proof` there. The ecosystem page takes a pull request in the x402 repository (its contribution guide) | Testnet only: many lists show mainnet services. Submit only where a testnet entry is allowed, with the text below. |
| **A2A directories** | No official A2A directory exists yet; directories read the agent card. The AI Catalog and the DNS-AID records ([agent-readiness.md](agent-readiness.md)) are the standard way to be found | `https://purseragent.com/.well-known/agent-card.json` |
| **llms.txt directories** (directory.llmstxt.cloud/submit, llmstxt.site/submit) | A form each; the free review takes weeks | Site `https://purseragent.com`, category Finance; `https://purseragent.com/llms.txt` and `https://purseragent.com/llms-full.txt`. |

The awesome-remote-mcp-servers line (with the Glama badge line the list uses once the listing is claimed):

```markdown
- [Purser AI](https://purseragent.com/for-agents) `https://purser-try.max-31b.workers.dev/mcp`
  🔐 🔑 - Read a company's books (invoices, payments, cash, VAT, approvals); never approves or pays: above the CFO's limit the CFO signs with a passkey. Test money only.
```

The x402 text:

> Purser AI (purseragent.com): one paid endpoint, a signed proof of a payment run for 0.01 test USDZ per call, over x402
> v2 on the Alta testnet (chain 63825). Testnet only: no mainnet network and no real money; settlement is off unless the
> owner switches it on. Purser is a payer-side product: AI agents propose a company's payments and the CFO signs above a
> limit.

(The figures are [worker/src/agentCommerce.ts](../../worker/src/agentCommerce.ts)'s and
[agent-commerce.md](agent-commerce.md)'s.)

## 3. Company profiles: Crunchbase and Dealroom

Both are free to create. Crunchbase: sign in, "Add a company" (or claim the profile if one exists), then edit as a
verified employee. Dealroom: "Add your company" (dealroom.co), then claim it with an e-mail on the company's domain;
Techleap's Dutch ecosystem finder is built on Dealroom's data, so a Dutch company's profile shows there too.

Fill only what a record shows:

| Field | Value | Record |
|---|---|---|
| Name | Purser AI (legal and trade name as registered with the KvK) | [src/lib/legalEntity.ts](../../src/lib/legalEntity.ts), [docs/compliance/README.md](../compliance/README.md#open-items) |
| Website | https://purseragent.com | [src/ui/siteUrl.ts](../../src/ui/siteUrl.ts) |
| Founded | 2026 (the first decisions are dated 29 October 2026; enter the KvK registration date, which is not in the repository, if the form asks for a day) | [docs/decisions.md](../decisions.md) |
| Headquarters | Netherlands (city: the owner's choice; no address is published) | [docs/evidence/airwallex-hackathon-2026.json](../evidence/airwallex-hackathon-2026.json) (`country`), [src/lib/legalEntity.ts](../../src/lib/legalEntity.ts) |
| Founder | Max Geurtsen | [src/redesign/press.ts](../../src/redesign/press.ts) |
| Employees | 1 (the owner confirms) | no hire is recorded in the repository |
| Stage / status | Pre-revenue; no company has done a pilot yet | [docs/business/model.md](../business/model.md) ("no pilots, no revenue"), [src/redesign/press.ts](../../src/redesign/press.ts) |
| Industries | Fintech, Accounts Payable, Payments, Artificial Intelligence, B2B Software | |
| Short description | Pays a company's supplier invoices. AI agents propose; the CFO signs. Not a bank. | |
| Long description | the text below | |
| Awards | Founder's Award, Visa Award and Alta Award, Airwallex Agentic Banking Hackathon (announced 15 December 2026), USD 22,500 in prizes | [docs/evidence/airwallex-hackathon-2026.json](../evidence/airwallex-hackathon-2026.json) |
| Funding | leave empty: no funding round is recorded in the repository (prize money is not funding) | |
| Links | GitHub https://github.com/agamemnon-coder/x402-business-agents; press https://purseragent.com/press | |

The long description:

> Purser AI is software that pays a company's supplier invoices. It is not a bank. Claude agents read supplier invoices, check them, code them
> to the books and propose the payments; Purser's code checks every proposal against the CFO's limits, and above a limit
> the CFO signs SHA-256 of the exact payment terms with a passkey (Face ID). The payment runs only on terms that match
> that signature: one cent changed afterwards and nothing is paid. Purser won three of the four award categories at the
> Airwallex Agentic Banking Hackathon in December 2026. It runs on test money only (the Airwallex sandbox and the Alta
> testnet) and has no customers yet. No company has done a pilot yet. You can ask for the first one. Built in the
> Netherlands; the code is open on GitHub.

Do not enter: revenue, customers, a funding round, a valuation, investors, or a team size above what is true. Update
the profile when a record changes (a signed pilot, a hire, a raise).

## 4. Product Hunt and Show HN

Not before the new year. The weeks around Christmas and New Year have the fewest readers on both, and a launch can be
made once.

- **When:** early to mid January 2027. Product Hunt: a Tuesday, Wednesday or Thursday, scheduled for 00:01 Pacific time
  (09:01 in the Netherlands), when its day starts. Show HN: a weekday, posted around 8 to 10 in the morning US Eastern
  time (14:00 to 16:00 in the Netherlands). Not on the same day: one each, a few days apart, so each gets the founder's
  full day of replies.
- **What people try:** https://purseragent.com/try, with test money. Say "test money only" in the first
  line; Hacker News readers check, and the honesty is the point.
- **Show HN title** (the rules: "Show HN:", something people can try, no superlatives):
  `Show HN: Purser – AI agents pay supplier invoices, the CFO signs the exact terms with a passkey`
- **First comment:** who built it and why, what is not finished (test money, no customers, no audit by an outside
  firm), the links to `/proof` and the repository, and a question you want answered.
- **Product Hunt:** the tagline from "The name" above, the 512×512 icon, three screenshots (the agent's proposal, the
  Face ID approval, the refusal when one cent changes) and the demo film at https://purseragent.com/watch. Ask people to
  try it and comment; never ask for upvotes (both sites penalise it).
- **The day itself:** answer every comment for the first eight hours; fix what someone finds, and say so in the thread.

## 5. The GitHub profile README

GitHub shows a profile README from a public repository named after the account: `agamemnon-coder/agamemnon-coder`,
with a `README.md`. Create it on github.com (New repository → name `agamemnon-coder` → Public → Add a README), then
paste:

```markdown
### Purser AI: AI agents that pay supplier invoices

AI agents read supplier invoices and propose payments within the CFO's limits. Above a limit, the CFO signs SHA-256 of
the exact terms with a passkey (Face ID); one cent changed afterwards and nothing is paid.

- Try it (test money): https://purseragent.com/try
- Every figure with its record: https://purseragent.com/proof
- The code: https://github.com/agamemnon-coder/x402-business-agents
- For AI agents: https://purseragent.com/for-agents · MCP: `io.github.agamemnon-coder/purser`

Founder's Award, Visa Award and Alta Award at the Airwallex Agentic Banking Hackathon (December 2026).
Test money only: the Airwallex sandbox and the Alta testnet. Built in the Netherlands.
```

Then pin `x402-business-agents` on the profile (Customize your pins), and set the profile's name, the website
(https://purseragent.com) and the location (Netherlands).
