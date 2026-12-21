# Agent Readiness: what purseragent.com publishes for AI agents, and what the owner still adds

Cloudflare's **Agent Readiness** diagnostics (the dashboard, and the public scanner at isitagentready.com) check a site
for the documents AI agents look for. This page says, for the Level 3 items and up, what the site's Worker
(`worker/src`, the kit11 Worker on purseragent.com) serves, where it comes from, what the scanner will and will not
credit, and the one thing only the owner can do: the DNS records for DNS-AID. Written 21 December 2026 against the
scanner's published criteria (isitagentready.com/llms-full.txt) and the drafts named below.

Purser Cloud is a separate Worker (`cloud/src`) on its own host. Everything an agent calls (the MCP server, the A2A
endpoint, the REST API, OAuth) is there; purseragent.com is the public site that points to it.

## What the site serves

| Check | Address on purseragent.com | Source | Status |
|---|---|---|---|
| MCP Server Card | `/.well-known/mcp/server-card.json` (`application/mcp-server-card+json`), and the same fields in `/.well-known/mcp.json` | `src/redesign/agentDiscovery.ts` `serverCard()`, from `server.json` | SEP-2127 shape: `$schema`, reverse-DNS `name`, `version`, `description`, `remotes` (Purser Cloud's `/mcp`, its protocol versions) |
| A2A Agent Card | `/.well-known/agent-card.json` (and `/.well-known/agent.json`) | `src/redesign/forAgents.ts` `agentCard()` | A2A 1.0's required fields, `supportedInterfaces` naming Purser Cloud's `/v1/agents/a2a` (JSON-RPC, protocol 0.3, which is what that endpoint speaks), with the 0.3 fields beside them |
| Agent Skills index | `/.well-known/agent-skills/index.json`, each skill at `/.well-known/agent-skills/<name>/SKILL.md` | `src/redesign/agentSkills.ts` | Discovery index v0.2.0: `show-my-books`, `pay-an-invoice`, `agent-decisions` (the Claude plugin's) and `purser-spend`, each digest the SHA-256 of the exact bytes served |
| ARD (AI Catalog) | `/.well-known/ai-catalog.json` (`application/ai-catalog+json`), named in every public page's `Link` header as `rel="ai-catalog"` | `src/lib/aiCatalog.ts`, built in `src/relay/assets.ts` | AI Catalog `specVersion` 0.9 as ARD 1.0 reads it: `host`, and one entry per surface above (the MCP Server Card, the A2A Agent Card, each skill with the index's digest, the API catalog, `/auth.md`, and `/openapi.json` for the x402 testnet endpoint), each a `urn:air:purseragent.com:…` identifier, a media type, a `url`, a `displayName` and 2 to 5 `representativeQueries`; no version, trust manifest or signature claimed |
| Web Bot Auth | `/.well-known/http-message-signatures-directory` | `worker/src/webBotAuth.ts` | Needs the secret `WEB_BOT_AUTH_KEY` (below). Without it: 404, and nothing is signed |
| OAuth discovery, OAuth Protected Resource | not on purseragent.com, on purpose | see below | Served by Purser Cloud at its own host |
| DNS-AID | DNS, not the Worker | below | The owner adds the records |

The maintainers' own commands (`.claude/commands`: verify-money-path, new-rail, the security review, explain-payment)
are for people working on this repository and are not published. None of the published skills approves or pays.

## OAuth: why purseragent.com publishes no OAuth metadata

Purser Cloud has a real OAuth 2.1 authorization server (`cloud/src/claude/oauth.ts`, `cloud/src/claude/routes.ts`) and
serves, at its own host:

- `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp` (RFC 9728): the resource is
  `<cloud>/mcp`, its authorization server is the cloud itself, bearer tokens in the header, scope `purser`;
- `/.well-known/oauth-authorization-server` (RFC 8414): issuer the cloud's origin, authorization code with PKCE S256,
  public clients, dynamic registration (RFC 7591) and Client ID Metadata Documents, `iss` in the response (RFC 9207).

An MCP client finds them the way the MCP authorization spec says: `/mcp` answers 401 with
`WWW-Authenticate: Bearer resource_metadata="<cloud>/.well-known/oauth-protected-resource"`.

purseragent.com is neither an authorization server nor an OAuth-protected resource: nothing on it takes an OAuth token.
RFC 8414 requires the metadata's `issuer` to be the host it is served from, and RFC 9728 requires `resource` to be the
resource the well-known address was derived from; a client must reject a document that breaks either. Copying the
cloud's documents onto purseragent.com would therefore be invalid for any client that checks, and untrue. So:

- **The scanner will not credit** "OAuth discovery" or "OAuth Protected Resource" on purseragent.com. Both are
  informational in its score; a pass only counts toward Level 5, and Level 5 needs two of three: Web Bot Auth, all four
  integration checks (MCP Server Card, A2A Agent Card, Agent Skills, API Catalog), auth metadata (OAuth discovery, OAuth
  Protected Resource or Auth.md). With the Web Bot Auth key set and the API Catalog published, purseragent.com reaches
  it without OAuth metadata of its own.
- **Scanning Purser Cloud's host** instead would find both OAuth documents passing, because they are real there.

## Web Bot Auth: the key the owner sets

Purser's outbound bot traffic can say who sent it: the site's hourly status checks (`src/ops/syntheticChecks.ts`) are
signed with HTTP Message Signatures (RFC 9421) as `draft-ietf-webbotauth-httpsig-protocol-01` asks: they cover
`@method`, `@authority`, `@path` and the `Signature-Agent` member, tag `web-bot-auth`, five minutes, and
`Signature-Agent` names `https://purseragent.com/.well-known/http-message-signatures-directory`. The directory is a
JWK Set of Ed25519 keys (each `kid` its JWK thumbprint), served with media type
`application/http-message-signatures-directory+json` and signed by each key it lists, over `@authority;req` and its
`Content-Digest`, tag `http-message-signatures-directory` (the draft's Appendix B.1).

No money-path request is signed or changed: the Airwallex, Alta and passkey calls are byte for byte as before. A
signature identifies the sender; it approves nothing.

To switch it on (from the repository root):

```sh
npx tsx scripts/web-bot-auth-key.ts | (cd worker && npx wrangler secret put WEB_BOT_AUTH_KEY)
```

The key never touches a file. Rotation (`WEB_BOT_AUTH_KEY_NEXT`) and the policy:
[worker/README.md](../../worker/README.md#web-bot-auth-signed-status-checks-and-the-key-directory),
[docs/security/key-management.md](../security/key-management.md). The scanner treats this check as informational
(neutral when absent); a pass counts toward Level 5. Registering the key with Cloudflare's verified-bots programme is
a separate, optional step the owner may take later; nothing here assumes it.

## DNS-AID: the records to add

DNS-AID (`draft-mozleywilliams-dawn-dnsaid-00`, formerly `draft-mozleywilliams-dnsop-dnsaid`) publishes AI agents in
DNS with SVCB records (RFC 9460) under the `_agents` label. The scanner passes when it finds a valid ServiceMode SVCB
(or HTTPS) record at `_index._agents`, `_a2a._agents` or `_mcp._agents` under the domain, directly or by following an
AliasMode record from there. Nothing in this repository changes DNS: the owner adds these in Cloudflare DNS for the
`purseragent.com` zone.

Purser has two agent endpoints, both on Purser Cloud's demo host, the same addresses the agent card and the server card
name: A2A task messaging at `https://purser-try.max-31b.workers.dev/v1/agents/a2a` (JSON-RPC, protocol 0.3) and the
MCP server at `https://purser-try.max-31b.workers.dev/mcp`. The draft wants one SVCB record per protocol at the agent's
own name (its "primary owner"), with the `_agents` names pointing there by AliasMode. `proto`, `proto-ver`, `path` and
`desc-ref` have no IANA code points yet, and DNS providers (Cloudflare's included) accept only the registered SVCB keys,
so they go in a TXT record at the same name, with the same `key=value` words: the fallback the draft's section 4 defines.

```dns
; Where agents look first: the protocol names under _agents, AliasMode (priority 0) to each agent's own name.
_a2a._agents.purseragent.com.   3600 IN SVCB 0 a2a.agent.purseragent.com.
_mcp._agents.purseragent.com.   3600 IN SVCB 0 mcp.agent.purseragent.com.

; The A2A endpoint: ServiceMode (priority 1), TargetName the host that serves it.
a2a.agent.purseragent.com.      3600 IN SVCB 1 purser-try.max-31b.workers.dev. alpn="h2,h3" port=443
a2a.agent.purseragent.com.      3600 IN TXT  "proto=a2a" "proto-ver=0.3" "path=/v1/agents/a2a" "desc-ref=https://purseragent.com/.well-known/agent-card.json"

; The MCP server.
mcp.agent.purseragent.com.      3600 IN SVCB 1 purser-try.max-31b.workers.dev. alpn="h2,h3" port=443
mcp.agent.purseragent.com.      3600 IN TXT  "proto=mcp" "proto-ver=2026-07-28" "path=/mcp" "desc-ref=https://purseragent.com/.well-known/mcp/server-card.json"
```

In the Cloudflare dashboard (**DNS** → **Records** → **Add record**), each SVCB row is: type **SVCB**, name (for
example `_a2a._agents`), priority (`0` or `1`), target (`a2a.agent.purseragent.com` or
`purser-try.max-31b.workers.dev`), value (empty for AliasMode; `alpn="h2,h3" port=443` for ServiceMode), TTL 1 hour.
Each TXT row is type **TXT**, name `a2a.agent` or `mcp.agent`, the four quoted strings as content. Leave the records
**DNS only** (SVCB and TXT are never proxied). Then check:

```sh
dig +short _a2a._agents.purseragent.com SVCB
dig +short a2a.agent.purseragent.com SVCB
dig +short a2a.agent.purseragent.com TXT
```

What these records do not do:

- They point at the demo host, test money only, like every card on the site. When Purser Cloud's agent endpoints are
  served from `app.purseragent.com`, change the two TargetNames (and the cards) together.
- They carry no TLSA record. The draft makes TLSA optional and needs DNSSEC for it; Cloudflare can sign the zone
  (**DNS** → **Settings** → **DNSSEC**, then the DS record at the registrar), which the draft recommends anyway.
- `_index._agents` is the next section: it points at the AI Catalog, which purseragent.com serves since 21 December 2026.

### `_index._agents`: the organisation's index, pointing at the AI Catalog

DNS-AID section 3.2: an SVCB query for `_index._agents.<domain>` returns a pointer to the organisation's own index of
agents, here the AI Catalog at `https://purseragent.com/.well-known/ai-catalog.json` (`src/lib/aiCatalog.ts`). Its
TargetName must be a real host name (no underscores), and the record should carry what a client needs to reach the
index; `well-known` and `desc-ref` have no IANA code points yet, so, as above, they go in a TXT record at the same name
(the draft's section 4 fallback). Add exactly these two records in the `purseragent.com` zone:

```dns
_index._agents.purseragent.com. 3600 IN SVCB 1 purseragent.com. alpn="h2,h3" port=443
_index._agents.purseragent.com. 3600 IN TXT  "well-known=ai-catalog.json" "desc-ref=https://purseragent.com/.well-known/ai-catalog.json"
```

In the Cloudflare dashboard (**DNS** → **Records** → **Add record**): type **SVCB**, name `_index._agents`, priority
`1`, target `purseragent.com`, value `alpn="h2,h3" port=443`, TTL 1 hour; then type **TXT**, name `_index._agents`,
content `"well-known=ai-catalog.json" "desc-ref=https://purseragent.com/.well-known/ai-catalog.json"`, TTL 1 hour. Both
**DNS only**. Then check:

```sh
dig +short _index._agents.purseragent.com SVCB
dig +short _index._agents.purseragent.com TXT
curl -sI https://purseragent.com/.well-known/ai-catalog.json | grep -i content-type   # application/ai-catalog+json
```

This is a ServiceMode record at `_index._agents`, which is one of the three names the scanner's DNS-AID check reads, so
it passes that check on its own; the `_a2a` and `_mcp` records above add the two agents' own entries. The scanner's ARD
check passes from the well-known address and the `Link` header alone, with no DNS. Its documentation also names a
`_catalog._agents` TXT record as one more way to find the catalog; ARD 1.0 defines no format for that name (its
examples are `_entries._agents` and `_search._agents`), so none is proposed here.

## Checks

`test/ai-catalog.test.ts` holds the AI Catalog: its media type and CORS, each entry against ARD's rules, that each
`url` is served here with the type the entry declares, and that each skill's digest is the index's.
`test/agent-readiness.test.ts` holds every address above: status, content type and shape; the server card against
`server.json` and the cloud server's protocol versions; the card's A2A 1.0 fields; each skill's digest against the bytes
served; the directory's keys, media type and signatures, and each request signature, checked against signature bases
the test builds itself, with keys the test makes. `test/agent-discovery.test.ts` and `test/agent-guide.test.ts` keep
`/.well-known/mcp.json` and the agent card's older fields as they were.
