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
