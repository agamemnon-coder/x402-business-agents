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
//   the rest (Cloudflare, the email provider, Airwallex, Anthropic, the registrar, the VPS provider): no API that tells
//           a third party; Cloudflare's GET /user shows two_factor_authentication_enabled to the account's own API
//           token, which this check does not ask for. Manual, from the checklist.

export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<{ status: number; json(): Promise<unknown> }>;
export type Verdict = "ok" | "attention" | "not_possible" | "error";
export interface CheckResult { account: string; check: string; verdict: Verdict; detail: string }

export const DEFAULT_REPO = "agamemnon-coder/x402-business-agents";
export const DEFAULT_PACKAGES = ["purser-client", "n8n-nodes-purser"];
export const NPM_PUBLISHER = "purseragent";
const MANUAL = ["Cloudflare", "the email provider", "Airwallex", "Anthropic", "the domain registrar", "the VPS provider"];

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

export function manualChecks(): CheckResult[] {
  return MANUAL.map((a) => ({ account: a, check: "phishing-resistant sign-in", verdict: "not_possible" as const, detail: "no API tells a third party; check by hand against docs/security/owner-accounts.md" }));
}

export async function ownerAccountChecks(fetch: Fetch, o: { repo?: string; packages?: string[]; githubToken?: string } = {}): Promise<CheckResult[]> {
  const safe = async (account: string, f: () => Promise<CheckResult[]>): Promise<CheckResult[]> => {
    try { return await f(); } catch (e) { return [{ account, check: "reachable", verdict: "error", detail: (e as Error).message.slice(0, 200) }]; }
  };
  return [
    ...(await safe("GitHub", () => githubChecks(fetch, o.repo ?? DEFAULT_REPO, o.githubToken))),
    ...(await safe("npm", () => npmChecks(fetch, o.packages ?? DEFAULT_PACKAGES))),
    ...manualChecks(),
  ];
}
