// /health's build is the Worker's own (worker/src/healthBuild.ts): a relay instance still on the old code after a deploy
// made the deploy's check (scripts/deploy.ts) roll a good deploy back, twice (14 Dec 2026).
import { describe, expect, it } from "vitest";
import { withWorkerBuild } from "../worker/src/healthBuild.js";
import { liveProblems } from "../scripts/deploy.js";

const NEW = { sha: "2a3a81757871", built_at: "2026-12-14T15:15:00.000Z" };
const relayAnswer = (build: unknown, extra: Record<string, unknown> = {}) =>
  new Response(JSON.stringify({ status: "ok", build, ...extra }), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "strict-transport-security": "max-age=63072000", "x-content-type-options": "nosniff" } });

describe("/health's build", () => {
  it("is the Worker's, with the relay instance's own beside it when that one still runs the old code", async () => {
    const r = await withWorkerBuild(relayAnswer({ sha: "5b1e2f9e8bd1", built_at: "2026-12-14T11:30:51.894Z" }, { alerts: [] }), NEW);
    const body = (await r.json()) as Record<string, unknown>;
    expect(body).toEqual({ status: "ok", alerts: [], build: NEW, relay_build: { sha: "5b1e2f9e8bd1", built_at: "2026-12-14T11:30:51.894Z" } });
    // The deploy's check now sees the deployed version; the headers it needs are kept.
    expect(liveProblems({ status: r.status, headers: r.headers, body }, `${NEW.sha}${"0".repeat(28)}`, "kit11")).toEqual([]);
  });

  it("names no relay_build when both are the same, and keeps the status", async () => {
    const r = await withWorkerBuild(new Response(JSON.stringify({ status: "degraded", build: NEW }), { status: 503, headers: { "content-type": "application/json" } }), NEW);
    expect(r.status).toBe(503);
    expect(await r.json()).toEqual({ status: "degraded", build: NEW });
  });

  it("passes any other answer on as it came", async () => {
    const text = new Response("not json", { status: 502, headers: { "content-type": "text/plain" } });
    const r1 = await withWorkerBuild(text, NEW);
    expect([r1.status, await r1.text()]).toEqual([502, "not json"]);
    const r2 = await withWorkerBuild(new Response("[1,2]", { headers: { "content-type": "application/json" } }), NEW);
    expect(await r2.text()).toBe("[1,2]");
    const r3 = await withWorkerBuild(new Response("{bad", { headers: { "content-type": "application/json" } }), NEW);
    expect(await r3.text()).toBe("{bad");
  });

  it("a deploy whose own Worker still reports another commit is still refused", () => {
    expect(liveProblems({ status: 200, headers: new Headers({ "strict-transport-security": "x", "x-content-type-options": "nosniff" }), body: { build: { sha: "5b1e2f9e8bd1" } } }, `${NEW.sha}${"0".repeat(28)}`, "kit11"))
      .toEqual(["the live health reports 5b1e2f9e8bd1, not 2a3a81757871"]);
  });
});
