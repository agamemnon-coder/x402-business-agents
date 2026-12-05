// Read-only checks of the owner's accounts (docs/security/owner-accounts.md): what a public or read-only API can say about
// whether an account that can change Purser is protected against phishing. Nothing here writes, and no check needs a
// token except the one that cannot be done without it (a personal GitHub account's own 2FA status), which reads the
// token from the environment, sends it only to api.github.com, and never prints it.
//
// What can be checked, and what cannot (each result says which):
//   github  the repository owner's kind (public: GET /repos/{repo}); for an organisation, whether it requires 2FA
//           (GET /orgs/{org}: two_factor_requirement_enabled, shown to an owner's token only); for a personal account,
//           its own 2FA (GET /user: two_factor_authentication, only with that user's token). Whether 2FA is a passkey
//           or a security key rather than an app or SMS is not in any API: manual.
//   npm     each package's visibility and who can publish it (public registry endpoints), and how its latest version
//           was published: trusted publishing from CI (OIDC, with provenance) or a person's token. Whether the account
//           requires 2FA to publish, and of which kind, is not readable without the account's own token: manual.
//   With the account's own read-only token (5 December 2026: every account where an API allows it, for passkey-only
//   sign-in; ASVS V2.2.4 at Level 3 for the people who can change Purser):
//   cloudflare  CLOUDFLARE_API_TOKEN (User Details, Account Settings and Account Members: Read): the user's own 2FA
//           (GET /user), each account's "enforce 2FA" setting (GET /accounts), and every member's 2FA (GET
//           /accounts/{id}/members). The kind of factor is not in Cloudflare's API: manual.
//   npm     NPM_TOKEN (a read-only token): the account's 2FA mode (GET /-/npm/v1/user, tfa.mode): "auth-and-writes" is
//           ok, "auth-only" or none needs attention. The kind (security key or app) is not in the API: manual.
//   microsoft  MS_GRAPH_TOKEN (UserAuthenticationMethod.Read, for an Entra ID mailbox): the sign-in methods of the
//           owner's account (GET /me/authentication/methods). The one API that names the kind: passkey-only is at least
//           two FIDO2 passkeys (or Windows Hello for Business) and no phone, e-mail, app-code or temporary-access method.
//   the rest (Airwallex, Anthropic, the registrar, the VPS provider, a personal mailbox): no API that tells; manual.

export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;
export type Verdict = "ok" | "attention" | "not_possible" | "error";
export interface CheckResult { account: string; check: string; verdict: Verdict; detail: string }

export const DEFAULT_REPO = "agamemnon-coder/x402-business-agents";
export const DEFAULT_PACKAGES = ["purser-client", "n8n-nodes-purser"];
export const NPM_PUBLISHER = "purseragent";
const MANUAL = ["Airwallex", "Anthropic", "the domain registrar", "the VPS provider"];

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});

async function get(fetch: Fetch, url: string, headers: Record<string, string> = {}): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(url, { headers: { accept: "application/json", "user-agent": "purser-owner-account-check", ...headers } });
  let body: Record<string, unknown>;
  try { body = obj(await r.json()); } catch { body = {}; }
  return { status: r.status, body };
}

export async function githubChecks(fetch: Fetch, repo: string, token?: string): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  const r = await get(fetch, `https://api.github.com/repos/${repo}`);
  if (r.status !== 200) return [{ account: "GitHub", check: "owner", verdict: "error", detail: `GET /repos/${repo} answered ${r.status}` }];
  const owner = obj(r.body.owner);
  const kind = String(owner.type ?? "");
  const login = String(owner.login ?? "");
  out.push({ account: "GitHub", check: "owner", verdict: "ok", detail: `${repo} belongs to the ${kind === "Organization" ? "organisation" : "personal account"} ${login}` });
  if (kind === "Organization") {
    const o = await get(fetch, `https://api.github.com/orgs/${login}`, token ? { authorization: `Bearer ${token}` } : {});
    const req = o.body.two_factor_requirement_enabled;
    out.push(typeof req === "boolean"
      ? { account: "GitHub", check: "2fa_required", verdict: req ? "ok" : "attention", detail: req ? `${login} requires 2FA of every member` : `${login} does not require 2FA of its members` }
      : { account: "GitHub", check: "2fa_required", verdict: "not_possible", detail: `GET /orgs/${login} shows two_factor_requirement_enabled to an organisation owner's token only` });
  } else if (token) {
    const u = await get(fetch, "https://api.github.com/user", { authorization: `Bearer ${token}` });
    const tfa = u.body.two_factor_authentication;
    if (u.status === 200 && String(u.body.login ?? "") !== login) out.push({ account: "GitHub", check: "2fa", verdict: "not_possible", detail: `the token is ${String(u.body.login)}'s, not ${login}'s: a personal account's 2FA is shown to its own token only` });
    else out.push(typeof tfa === "boolean"
      ? { account: "GitHub", check: "2fa", verdict: tfa ? "ok" : "attention", detail: tfa ? `${login} has 2FA on (its kind, passkey or app, is not in the API: check the checklist)` : `${login} has no 2FA` }
      : { account: "GitHub", check: "2fa", verdict: "not_possible", detail: `GET /user answered ${u.status} without two_factor_authentication` });
  } else {
    out.push({ account: "GitHub", check: "2fa", verdict: "not_possible", detail: `${login} is a personal account: its 2FA is shown only to its own token (GET /user); run with GITHUB_TOKEN of ${login} to check it. Organisation-wide enforcement does not apply to a personal account` });
  }
  out.push({ account: "GitHub", check: "2fa_kind", verdict: "not_possible", detail: "whether 2FA is a passkey or security key (not SMS, not only an app) is not in GitHub's API: manual" });
  return out;
}

export async function npmChecks(fetch: Fetch, packages: string[], publisher = NPM_PUBLISHER): Promise<CheckResult[]> {
  const out: CheckResult[] = [];
  for (const p of packages) {
    const vis = await get(fetch, `https://registry.npmjs.org/-/package/${encodeURIComponent(p)}/visibility`);
    out.push(vis.status === 200 ? { account: "npm", check: `${p}: visibility`, verdict: "ok", detail: vis.body.public === true ? "public" : "private" } : { account: "npm", check: `${p}: visibility`, verdict: "error", detail: `answered ${vis.status}` });
    const col = await get(fetch, `https://registry.npmjs.org/-/package/${encodeURIComponent(p)}/collaborators`);
    const who = Object.entries(col.body).map(([k, v]) => `${k} (${String(v)})`);
    const others = Object.keys(col.body).filter((k) => k !== publisher);
    out.push(col.status !== 200 ? { account: "npm", check: `${p}: who can publish`, verdict: "error", detail: `answered ${col.status}` }
      : { account: "npm", check: `${p}: who can publish`, verdict: others.length ? "attention" : "ok", detail: who.join(", ") || "nobody listed" });
    const doc = await get(fetch, `https://registry.npmjs.org/${encodeURIComponent(p)}`);
    const latest = String(obj(doc.body["dist-tags"]).latest ?? "");
    const v = obj(obj(doc.body.versions)[latest]);
    const user = obj(v._npmUser);
    const trusted = user.trustedPublisher !== undefined || user.oidcConfigId !== undefined || (user.name === undefined && user.id !== undefined);
    const attested = Object.keys(obj(obj(v.dist).attestations)).length > 0;
    out.push(!latest ? { account: "npm", check: `${p}: how ${latest || "the latest"} was published`, verdict: "error", detail: `no latest version (answered ${doc.status})` }
      : { account: "npm", check: `${p}: how ${latest} was published`, verdict: trusted && attested ? "ok" : "attention", detail: trusted ? `trusted publishing from CI (OIDC)${attested ? ", with provenance attestations" : ", without provenance"}` : `by ${String(user.name ?? "a person")}'s token${attested ? "" : ", without provenance"}: move it to trusted publishing, so no long-lived publish token exists` });
  }
  out.push({ account: "npm", check: "2fa for publishing", verdict: "not_possible", detail: `whether ${publisher} requires 2FA (a security key) to publish and to change settings is not readable without the account's own token (npm profile get): manual` });
  return out;
}

export async function cloudflareChecks(fetch: Fetch, token?: string): Promise<CheckResult[]> {
  if (!token) return [{ account: "Cloudflare", check: "2fa", verdict: "not_possible", detail: "run with CLOUDFLARE_API_TOKEN (read-only: User Details, Account Settings, Account Members) to read the user's and every member's 2FA" }];
  const h = { authorization: `Bearer ${token}` };
  const out: CheckResult[] = [];
  const u = await get(fetch, "https://api.cloudflare.com/client/v4/user", h);
  const me = obj(u.body.result);
  out.push(typeof me.two_factor_authentication_enabled === "boolean"
    ? { account: "Cloudflare", check: "2fa", verdict: me.two_factor_authentication_enabled ? "ok" : "attention", detail: me.two_factor_authentication_enabled ? "the token's user has 2FA on" : "the token's user has no 2FA" }
    : { account: "Cloudflare", check: "2fa", verdict: "error", detail: `GET /user answered ${u.status} without two_factor_authentication_enabled` });
  const a = await get(fetch, "https://api.cloudflare.com/client/v4/accounts", h);
  const accounts = Array.isArray(a.body.result) ? (a.body.result as unknown[]).map(obj) : [];
  if (a.status !== 200) out.push({ account: "Cloudflare", check: "accounts", verdict: "error", detail: `GET /accounts answered ${a.status}` });
  for (const acc of accounts) {
    const name = String(acc.name ?? acc.id ?? "an account").slice(0, 60);
    const enforced = obj(acc.settings).enforce_twofactor;
    out.push({ account: "Cloudflare", check: `${name}: 2FA enforced`, verdict: enforced === true ? "ok" : "attention", detail: enforced === true ? "every member must use 2FA" : "the account does not enforce 2FA on its members (Manage Account, Members, Enforce two-factor)" });
    const m = await get(fetch, `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(String(acc.id ?? ""))}/members?per_page=50`, h);
    const members = Array.isArray(m.body.result) ? (m.body.result as unknown[]).map(obj) : [];
    const without = members.filter((x) => obj(x.user).two_factor_authentication_enabled !== true).map((x) => String(obj(x.user).email ?? "a member"));
    out.push(m.status !== 200 ? { account: "Cloudflare", check: `${name}: members' 2FA`, verdict: "error", detail: `answered ${m.status}` }
      : { account: "Cloudflare", check: `${name}: members' 2FA`, verdict: without.length ? "attention" : "ok", detail: without.length ? `${without.length} of ${members.length} member(s) without 2FA` : `all ${members.length} member(s) have 2FA` });
  }
  out.push({ account: "Cloudflare", check: "2fa_kind", verdict: "not_possible", detail: "whether it is a security key (not an app code) is not in Cloudflare's API: manual" });
  return out;
}

export async function npmAccountChecks(fetch: Fetch, token?: string): Promise<CheckResult[]> {
  if (!token) return [];
  const r = await get(fetch, "https://registry.npmjs.org/-/npm/v1/user", { authorization: `Bearer ${token}` });
  const mode = obj(r.body.tfa).mode;
  return [r.status !== 200 ? { account: "npm", check: "2fa mode", verdict: "error", detail: `GET /-/npm/v1/user answered ${r.status}` }
    : { account: "npm", check: "2fa mode", verdict: mode === "auth-and-writes" ? "ok" : "attention", detail: mode === "auth-and-writes" ? `${String(r.body.name ?? "the account")}: 2FA for sign-in and for every write` : `${String(r.body.name ?? "the account")}: 2FA mode ${typeof mode === "string" ? mode : "off"}; set "Authorization and writes"` }];
}

/** Microsoft Graph's method types that are a passkey (phishing-proof), and those that are not. */
const PASSKEY_METHODS = new Set(["#microsoft.graph.fido2AuthenticationMethod", "#microsoft.graph.windowsHelloForBusinessAuthenticationMethod"]);
const WEAK_METHODS = new Set(["#microsoft.graph.phoneAuthenticationMethod", "#microsoft.graph.emailAuthenticationMethod", "#microsoft.graph.softwareOathAuthenticationMethod", "#microsoft.graph.temporaryAccessPassAuthenticationMethod", "#microsoft.graph.microsoftAuthenticatorAuthenticationMethod"]);

export async function microsoftChecks(fetch: Fetch, token?: string): Promise<CheckResult[]> {
  if (!token) return [{ account: "the email provider", check: "passkey-only sign-in", verdict: "not_possible", detail: "for an Entra ID (Microsoft 365) mailbox, run with MS_GRAPH_TOKEN (UserAuthenticationMethod.Read); a personal mailbox has no such API: manual" }];
  const r = await get(fetch, "https://graph.microsoft.com/v1.0/me/authentication/methods", { authorization: `Bearer ${token}` });
  if (r.status !== 200 || !Array.isArray(r.body.value)) return [{ account: "the email provider", check: "passkey-only sign-in", verdict: "error", detail: `GET /me/authentication/methods answered ${r.status}` }];
  const types = (r.body.value as unknown[]).map((m) => String(obj(m)["@odata.type"] ?? ""));
  const passkeys = types.filter((t) => PASSKEY_METHODS.has(t)).length;
  const weak = [...new Set(types.filter((t) => WEAK_METHODS.has(t)).map((t) => t.replace("#microsoft.graph.", "").replace("AuthenticationMethod", "")))];
  const ok = passkeys >= 2 && weak.length === 0;
  return [{ account: "the email provider", check: "passkey-only sign-in", verdict: ok ? "ok" : "attention", detail: ok ? `${passkeys} passkeys, no weaker method` : `${passkeys} passkey(s)${passkeys < 2 ? " (keep two, apart)" : ""}${weak.length ? `; remove the weaker method(s): ${weak.join(", ")}` : ""}` }];
}

export function manualChecks(): CheckResult[] {
  return MANUAL.map((a) => ({ account: a, check: "phishing-resistant sign-in", verdict: "not_possible" as const, detail: "no API tells a third party; check by hand against docs/security/owner-accounts.md" }));
}

export async function ownerAccountChecks(fetch: Fetch, o: { repo?: string; packages?: string[]; githubToken?: string; cloudflareToken?: string; npmToken?: string; graphToken?: string } = {}): Promise<CheckResult[]> {
  const safe = async (account: string, f: () => Promise<CheckResult[]>): Promise<CheckResult[]> => {
    try { return await f(); } catch (e) { return [{ account, check: "reachable", verdict: "error", detail: (e as Error).message.slice(0, 200) }]; }
  };
  return [
    ...(await safe("GitHub", () => githubChecks(fetch, o.repo ?? DEFAULT_REPO, o.githubToken))),
    ...(await safe("npm", () => npmChecks(fetch, o.packages ?? DEFAULT_PACKAGES))),
    ...(await safe("npm", () => npmAccountChecks(fetch, o.npmToken))),
    ...(await safe("Cloudflare", () => cloudflareChecks(fetch, o.cloudflareToken))),
    ...(await safe("the email provider", () => microsoftChecks(fetch, o.graphToken))),
    ...manualChecks(),
  ];
}
