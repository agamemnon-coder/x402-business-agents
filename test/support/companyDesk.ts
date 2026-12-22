// Stand-ins for what Watch reads (src/company/watchReads.ts): every address answers from memory, nothing leaves the
// machine. Without options everything is well; each option makes one thing wrong. `asked` holds every address and header.
type Asked = { url: string; init: RequestInit };
export const SHA = "a".repeat(40), OLD_SHA = "b".repeat(40);
export interface Fakes {
  /** Fields laid over a good /v1/health of the portal, or null: it does not answer. */
  portal?: Record<string, unknown> | null; site?: Record<string, unknown> | null;
  /** Scheduled workflows whose last run failed; null: GitHub does not answer. */
  failed?: string[] | null; recovered?: string[];
  domain?: string | null; certificate?: string | null;
  main?: { sha: string; at: string }[] | null;
}
export function fakeGet(f: Fakes = {}, asked: Asked[] = []): (url: string, init: RequestInit) => Promise<Response> {
  const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
  const cloud = (over: Record<string, unknown> = {}) => json({ ok: true, version: SHA.slice(0, 12), d1: "ok", r2: "ok", build: { sha: SHA.slice(0, 12), built_at: "2026-12-21T09:39:21.937Z" }, security: { ok: true }, integrity: { ok: true }, sanctions: { ok: true, status: "fresh", version: "EU", updated_at: "2026-12-21T13:43:44.289Z", age_days: 0.8, deployed: true, words: "fresh" }, ...over });
  const run = (name: string, conclusion: string) => ({ name, path: `.github/workflows/${name}.yml`, conclusion, created_at: "2026-12-22T02:41:00Z", html_url: `https://github.com/agamemnon-coder/x402-business-agents/actions/runs/1` });
  return async (url, init) => {
    asked.push({ url, init });
    const u = new URL(url), gone = () => { throw new Error("no answer"); };
    if (u.host === "app.purseragent.com") return f.portal === null ? gone() : cloud(f.portal);
    if (u.host === "purser-try.max-31b.workers.dev") return cloud();
    if (u.host === "kit11.max-31b.workers.dev") return f.site === null ? gone() : json({ status: "ok", alerts: [], build: { sha: SHA.slice(0, 12) }, security: { ok: true }, ...f.site });
    if (u.host === "github.com") return f.main === null ? json({}, 502) : new Response(`<feed>${(f.main ?? [{ sha: SHA, at: "2026-12-21T09:00:00Z" }]).map((c) => `<entry><id>tag:github.com,2008:Grit::Commit/${c.sha}</id><updated>${c.at}</updated></entry>`).join("")}</feed>`);
    if (u.host === "api.github.com") {
      if (f.failed === null) return json({ message: "API rate limit exceeded" }, 403);
      const one = /workflows\/([\w-]+)\.yml\/runs/.exec(u.pathname)?.[1];
      return one ? json({ workflow_runs: [run(one, f.recovered?.includes(one) ? "success" : "failure")] }) : json({ workflow_runs: [...(f.failed ?? []), ...(f.recovered ?? [])].map((n) => run(n, "failure")) });
    }
    if (u.host === "rdap.verisign.com") return f.domain === null ? json({}, 500) : json({ events: [{ eventAction: "registration", eventDate: "2026-12-06T09:57:44Z" }, { eventAction: "expiration", eventDate: f.domain ?? "2027-12-06T09:57:44Z" }] });
    if (u.host === "crt.sh") return f.certificate === null ? new Response("<html>502 Bad Gateway</html>", { status: 502 }) : json([{ name_value: "purseragent.com\n*.purseragent.com", not_after: f.certificate ?? "2027-03-10T10:00:00" }, { name_value: "old.purseragent.com", not_after: "2029-01-01T00:00:00" }]);
    throw new Error(`an address Watch has no business with: ${url}`);
  };
}
