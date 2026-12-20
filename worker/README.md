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
