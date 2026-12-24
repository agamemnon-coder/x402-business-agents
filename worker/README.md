# The site Worker (kit11)

The Cloudflare Worker behind purseragent.com: the pages, the relay, and the pilot form's desk. Deployed from the repo
root with `npm run relay:deploy`. Configuration: [wrangler.jsonc](wrangler.jsonc).

## Pilot form: sign in with GitHub, Google or Microsoft

The pilot form on `/business` can be filled in by signing in with GitHub, Google or Microsoft
([src/pilotSignin.ts](src/pilotSignin.ts)). The sign-in only fills in the name and the work email. With the request,
Purser keeps the name, the email and which provider was used. It keeps no token and reads nothing else of the account.

Each provider's button shows only when both of its secrets are set. Without them the form works as before.

| Provider | Where to create the app | Redirect URI to register | Scopes |
|---|---|---|---|
| GitHub | github.com → Settings → Developer settings → OAuth Apps → New OAuth App (Homepage URL `https://purseragent.com`) | `https://purseragent.com/auth/pilot/github/callback` | `read:user user:email` (asked for at sign-in, nothing to tick) |
| Google | console.cloud.google.com → APIs & Services → OAuth consent screen (External, scopes `openid`, `email`, `profile`), then Credentials → Create credentials → OAuth client ID → Web application | `https://purseragent.com/auth/pilot/google/callback` | `openid email profile` |
| Microsoft | entra.microsoft.com → App registrations → New registration, "Accounts in any organizational directory and personal Microsoft accounts", platform Web; then Certificates & secrets → New client secret | `https://purseragent.com/auth/pilot/microsoft/callback` | `openid email profile` (delegated, Microsoft Graph) |

Then set the client id and secret of each provider you created as Worker secrets, from `worker/`. Each command asks
for its value. Never write a value in a file:

```sh
npx wrangler secret put OAUTH_GITHUB_CLIENT_ID
npx wrangler secret put OAUTH_GITHUB_CLIENT_SECRET
npx wrangler secret put OAUTH_GOOGLE_CLIENT_ID
npx wrangler secret put OAUTH_GOOGLE_CLIENT_SECRET
npx wrangler secret put OAUTH_MICROSOFT_CLIENT_ID        # the Application (client) ID
npx wrangler secret put OAUTH_MICROSOFT_CLIENT_SECRET    # the secret's Value, not its ID
```

You need no other secret. The sign-in's cookies and the form's ticket are signed with a key derived from
`RELAY_TOKEN`. To check the setup, open `https://purseragent.com/api/pilot-signin`: it lists the providers that are
set. To turn a provider off, delete its secret (`npx wrangler secret delete OAUTH_GITHUB_CLIENT_SECRET`). Rotation
periods: [docs/security/key-management.md](../docs/security/key-management.md).

How it works: the authorization code flow with PKCE (S256), the state and nonce in a signed `__Host-` cookie that
expires after 10 minutes, and the code exchanged here, server side. For Google and Microsoft the code checks the
id_token's issuer, audience, expiry and nonce. For GitHub it takes the primary email, and only when GitHub has
verified it. A Google email must be verified too. Tests: [test/pilot-signin.test.ts](../test/pilot-signin.test.ts),
with the providers faked.

## Who runs Purser: the imprint, /terms and /dpa

Who runs Purser is not in the repository. The Worker reads it from one variable, `PURSER_LEGAL_ENTITY`, a JSON object
([src/lib/legalEntity.ts](../src/lib/legalEntity.ts), parsed with zod). Not a secret, but never committed. While it
parses, every page's footer shows the imprint line (legal name · KvK number), `/legal` shows the imprint (legal name,
trade name, legal form, KvK number, contact e-mail), and the contract set is served, indexed, in the sitemap and linked
from the footer's Legal column and `/legal`, with Purser's details filled in: `/terms`, `/dpa`, `/pilot-agreement`,
`/service-levels` and their Dutch texts `/nl/voorwaarden`, `/nl/verwerkersovereenkomst`, `/nl/pilotovereenkomst`,
`/nl/serviceniveau` (src/lib/legalEntity.ts `LEGAL_ROUTES`). The pilot form on `/business` then shows an unticked box
that accepts the terms and the acceptable use policy, and the pilot desk refuses a request without it, storing the
terms' version, the SHA-256 of the accepted set and the time with each request. Unset, empty or not exactly this shape:
none of that, those addresses answer 404, and the form asks for nothing. The policies (`/acceptable-use`,
`/responsible-disclosure`, `/cookies`, `/subprocessor-changes` and the Dutch ones) are public either way.

```json
{"legal_name":"<legal name>","trade_name":"Purser","legal_form":"eenmanszaak","kvk":"<8 digits>","email":"privacy@purseragent.com"}
```

- `trade_name` may be left out. `kvk` is exactly eight digits. `email` is the contact for the terms and the DPA: the
  role address `privacy@purseragent.com`, never a personal one. No markup or control characters in any value.
- `vat_id` may be left out: the VAT identification number (btw-id), exactly `NL`, nine digits, `B` and two digits, shown
  on `/legal` and in the footer of the binding pages. **Never the tax number** (omzetbelastingnummer): a sole trader's
  holds their citizen service number. Any other shape is refused: the pages go on without it, and the Worker's log
  (`legal_entity.refused`) and the owner's desk say so, without the value. The shape alone cannot tell an old tax number with `NL` before it from a
  btw-id: copy it from the tax office's own letter about the btw-id.
- `address` (`{"street", "postal_code", "city", "country"}`) is accepted but **never shown** on any page (the owner's
  choice, 21 Dec 2026). BW 3:15d asks for a geographic address: an open item in
  [docs/compliance/README.md](../docs/compliance/README.md#open-items).
- Set it from `worker/` with `npx wrangler secret put PURSER_LEGAL_ENTITY` (paste the JSON on one line), or in the
  dashboard as type **Secret**, for the same reason as `WEB_ANALYTICS_TOKEN` below: a deploy removes plain Text
  variables. It takes effect at once.
- Before you set it: the terms, the DPA and the pilot agreement are templates that counsel has not reviewed
  ([docs/compliance/templates/README.md](../docs/compliance/templates/README.md)). Setting the variable publishes them
  as Purser's terms and makes every new pilot request accept them.
- Check: `curl -s https://purseragent.com/legal | grep -c fimprint` prints `1`; `curl -sI https://purseragent.com/terms`
  answers 200. Tests: [test/legal-pages.test.ts](../test/legal-pages.test.ts) and
  [test/legal-contracts.test.ts](../test/legal-contracts.test.ts).

## The company desk in /inbox

/inbox opens on Today: at most three things for the owner to do ([docs/growth/company-desk.md](../docs/growth/company-desk.md),
[src/companyDesk.ts](src/companyDesk.ts)). The hourly cron lets Watch look; it asks with GET only. `GITHUB_READ_TOKEN`,
optional, is a GitHub token that reads public repositories only, sent to api.github.com alone.

## The Growth desk in /inbox

A tab in /inbox ([docs/growth/growth-desk.md](../docs/growth/growth-desk.md), [src/growthDesk.ts](src/growthDesk.ts)):
it drafts messages to companies and never sends one. It works without a model. `GROWTH_AGENTS` set to `on`, with
`ANTHROPIC_API_KEY` set, lets its agents ask Claude, at most USD 0.50 a UTC day; any other value, or none, keeps them off.

## Cloudflare Web Analytics

How many people read the public pages, without cookies ([src/webAnalytics.ts](src/webAnalytics.ts)). Cloudflare's
own "unique visitors" counts every network address, crawlers and AI bots included; Web Analytics counts a view only
when a browser runs the page's beacon, which most bots do not.

It is off unless the Worker has `WEB_ANALYTICS_TOKEN`. That is Web Analytics' site token: public by design (it is in
every counted page), not a secret. The Worker uses it only when it is exactly 32 hex characters; anything else is
ignored and the pages stay exactly as without it. With it, each public page (the ones in the sitemap, except `/verify`
and `/pilot-scope`, which promise to send nothing) gets Cloudflare's snippet before `</body>`, and that page's CSP names
`https://static.cloudflareinsights.com` in `script-src` and `https://cloudflareinsights.com` in `connect-src`, nothing
else. Never on the CFO's dashboard (`/` with a query), `/approve/…`, `/enrol`, `/policy`, `/inbox`, `/tools/…`, `/try/sign`,
any JSON, script or file, or the 404. No Subresource Integrity is possible for the beacon (Cloudflare changes the file
in place and publishes no hash), so the CSP trusts its host. What it sends and why it is allowed:
[docs/privacy/data-inventory.md](../docs/privacy/data-inventory.md#page-views-cloudflare-web-analytics-the-sites-worker),
and `/privacy` says it too.

To switch it on (the owner, once):

1. Cloudflare dashboard → **Analytics & Logs** → **Web Analytics** → **Add a site** → hostname `purseragent.com`.
2. Choose the **JS snippet** (manual) installation, not the automatic one ("Enable"): the automatic one injects its own
   script, which the pages' CSP would block, and with the snippet too every view would count twice. If the site was
   added with automatic setup before, open it with **Manage site** and switch automatic setup off.
3. From the snippet Cloudflare shows (`<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "…"}'></script>`),
   copy only the token: the 32 characters between the quotes after `"token":`. Do not paste the snippet anywhere.
4. Set it on the Worker, from `worker/`:

   ```sh
   npx wrangler secret put WEB_ANALYTICS_TOKEN    # paste the token
   ```

   Or in the dashboard: **Workers & Pages** → **kit11** → **Settings** → **Variables and Secrets** → **Add** → name
   `WEB_ANALYTICS_TOKEN`, type **Secret**, value the token → **Deploy**. Secret, not Text, although the value is
   public: `npm run relay:deploy` (wrangler deploy) removes any plain Text variable set in the dashboard, because
   [wrangler.jsonc](wrangler.jsonc) has no `keep_vars`, and keeps secrets. Either way takes effect at once; no deploy
   of the code is needed.
5. Check: `curl -s https://purseragent.com/home | grep -c cloudflareinsights` prints `1`, and
   `curl -sI https://purseragent.com/home | grep -i content-security-policy` names both hosts. In Web Analytics the
   first views show within minutes.

To switch it off, delete the variable (`npx wrangler secret delete WEB_ANALYTICS_TOKEN`): the next request is served
without the beacon and with the CSP as before. Tests: [test/web-analytics.test.ts](../test/web-analytics.test.ts).

## Web Bot Auth (signed status checks and the key directory)

The site's hourly status checks can sign their requests with HTTP Message Signatures (RFC 9421, the IETF webbotauth
drafts), and the site publishes the public key at `/.well-known/http-message-signatures-directory`
([src/webBotAuth.ts](src/webBotAuth.ts)). Nothing else is signed: no Airwallex, Alta or passkey request. Until the
secret is set the directory answers 404 and no request is signed. To switch it on (the owner, once, from the repo root):

```sh
npx tsx scripts/web-bot-auth-key.ts | (cd worker && npx wrangler secret put WEB_BOT_AUTH_KEY)
curl -sI https://purseragent.com/.well-known/http-message-signatures-directory   # 200, the directory's media type, Signature
```

The script prints the private key only into the pipe and the key's id (its JWK thumbprint) on the terminal. To rotate,
put a new key in `WEB_BOT_AUTH_KEY_NEXT` (both are published), wait a day, move it to `WEB_BOT_AUTH_KEY`, delete the
`_NEXT` secret. Policy: [docs/security/key-management.md](../docs/security/key-management.md). Tests:
[test/agent-readiness.test.ts](../test/agent-readiness.test.ts).

## Rate limits per network address

Defence in depth behind the zone's one rate rule ([src/edgeLimit.ts](src/edgeLimit.ts)): the pilot form (20 a minute
per address: the request, its counter and the bot check's challenge together), the sign-in (30), x402 (60) and the
Markdown twin (120). Past its bucket an address gets 429 before the route runs. Two counters, the stricter wins:
Cloudflare's rate limiting bindings `EDGE_LIMIT_PILOT`, `EDGE_LIMIT_SIGNIN`, `EDGE_LIMIT_X402` and
`EDGE_LIMIT_MARKDOWN` ([wrangler.jsonc](wrangler.jsonc), namespaces 4406 to 4409; nothing to set, they come with the
deploy) and a token bucket in the isolate's memory, which holds alone when a binding is missing or errors.

No network address is kept: each counter's key is HMAC-SHA256 of the address (an IPv6 address by its /64) under a key
that rotates every UTC day, derived from `RELAY_TOKEN` (no new secret). The pilot form's own ten-minute window receives
that key in place of the address. Tests: [test/edge-rate-limit.test.ts](../test/edge-rate-limit.test.ts).
