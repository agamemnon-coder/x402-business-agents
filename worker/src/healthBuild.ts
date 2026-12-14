// /health's build is the Worker's own (14 Dec 2026). /health is answered by the relay's Durable Object, which knows when
// the runner last synced; but after a deploy that instance can keep running the old code for a while, so its GIT_SHA was
// the previous deploy's and the deploy's own check (scripts/deploy.ts checkLive) rolled a good deploy back, twice. The
// Worker that took the request is always the deployed version: its build is the answer's build; the relay instance's own,
// when it differs, is shown beside it as relay_build (it catches up when the instance restarts).

export interface Build { sha: string | null; built_at: string | null }

/** The relay's /health answer with the Worker's own build; any other answer (not JSON, not an object) as it came. */
export async function withWorkerBuild(res: Response, build: Build): Promise<Response> {
  if (!/^application\/json\b/i.test(res.headers.get("content-type") ?? "")) return res;
  const text = await res.text();
  let body: unknown;
  try { body = JSON.parse(text); } catch { return new Response(text, res); }
  if (!body || typeof body !== "object" || Array.isArray(body)) return new Response(text, res);
  const o = body as Record<string, unknown>;
  const relay = o.build as Partial<Build> | undefined;
  const differs = relay && typeof relay === "object" && relay.sha !== build.sha;
  const out = { ...o, build, ...(differs ? { relay_build: { sha: relay.sha ?? null, built_at: relay.built_at ?? null } } : {}) };
  const headers = new Headers(res.headers);
  headers.delete("content-length");
  return new Response(JSON.stringify(out), { status: res.status, statusText: res.statusText, headers });
}
