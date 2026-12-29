// The deployment of the Azure sandbox (.github/workflows/azure-deploy.yml, infra/azure/): who may start it and what it holds,
// and each step of infra/azure/deploy.sh run for real against stand-ins for Azure's CLI, curl and skopeo. No network. Whether
// Azure itself does what the stand-in does is known only after the first real run.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { SECRETS } from "../cloud/node-host/settings.js";
import { vaultName } from "../infra/azure/setup/makeSecrets.js";

type Step = { name?: string; uses?: string; if?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> };
type Job = { if?: string; needs?: string; environment?: string; permissions: Record<string, string>; env?: Record<string, string>; steps: Step[] };
const text = readFileSync(".github/workflows/azure-deploy.yml", "utf8");
const wf = parse(text) as { on: { workflow_dispatch: { inputs: { what: { default: string; options: string[] } } } }; permissions: object; concurrency: object; jobs: Record<string, Job> };
const SIGNED_IN = ["what-if", "deploy", "stop"];
const does = (job: string): string[] => wf.jobs[job]!.steps.flatMap((s) => /deploy\.sh" (\w+)/.exec(s.run ?? "")?.[1] ?? []);

describe("the workflow", () => {
  it("runs by hand only and from main, and every job that signs in waits for the approval of the environment azure", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    expect([wf.permissions, wf.concurrency, wf.on.workflow_dispatch.inputs.what.default]).toEqual([{}, { group: "azure", "cancel-in-progress": false }, "new version"]);
    for (const [name, j] of Object.entries(wf.jobs)) {
      expect(j.if, name).toContain("github.ref == 'refs/heads/main'");
      expect(j.environment, name).toBe(SIGNED_IN.includes(name) ? "azure" : undefined);
      expect(j.steps[0]!.with!["egress-policy"], name).toBe("block");
      for (const s of j.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    }
    expect([wf.jobs["what-if"]!.needs, wf.jobs.deploy!.needs]).toEqual(["build", "what-if"]);
  });

  it("the job that builds has no secret and no sign-in; the jobs that sign in build nothing and run only what was attested", () => {
    expect(JSON.stringify(wf.jobs.build)).not.toMatch(/secrets\.|login\.microsoftonline|management\.azure/);
    for (const name of ["what-if", "deploy"]) {
      const j = wf.jobs[name]!, runs = j.steps.map((s) => s.run ?? "");
      expect(runs.join("\n"), name).not.toMatch(/npm |npx |docker build|node /);
      expect(j.permissions, name).toEqual({ "id-token": "write", attestations: "read" });
      expect(runs.findIndex((r) => r.includes("gh attestation verify")), name).toBeLessThan(runs.findIndex((r) => r.includes("deploy.sh\" sign_in")));
      expect(j.steps.some((s) => s.uses?.startsWith("actions/checkout")), name).toBe(false);
    }
    // A secret is in the environment of the step that needs it, never of a whole job.
    for (const j of Object.values(wf.jobs)) expect(JSON.stringify(j.env ?? {})).not.toContain("secrets.");
  });

  it("shows what would change before anything does, stops the old server before the new one, and asks for its health last", () => {
    expect(does("what-if")).toEqual(["sign_in", "what_if"]);
    expect(does("deploy")).toEqual(["sign_in", "no_server_yet", "foundation", "push_images", "jobs_ready", "make_keys", "check_share", "sign_in", "first_start", "app_valid", "stop_old", "app", "healthy"]);
    expect(does("stop")).toEqual(["sign_in", "stop_old"]);
  });

  it("the keys, the data folder and the refusal of a second first start belong to \"first start\" alone; no server starts there on an unchecked share", () => {
    const when = (step: string) => wf.jobs.deploy!.steps.find((s) => s.run?.endsWith(` ${step}`))!.if;
    for (const s of ["no_server_yet", "make_keys", "first_start"]) expect(when(s)).toBe("inputs.what == 'first start'");
    expect(when("check_share")).toBe("inputs.what != 'new version'");
    for (const s of ["app_valid", "stop_old", "app", "healthy"]) expect(when(s)).toBe("inputs.what != 'check the share'");
  });
});

const dir = mkdtempSync(join(tmpdir(), "purser-azure-deploy-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
for (const tool of ["az", "curl", "skopeo"]) { writeFileSync(join(dir, tool), `#!/bin/bash\nexec "${process.execPath}" "${resolve("test/support/fakeAzure.cjs")}" ${tool} "$@"\n`); chmodSync(join(dir, tool), 0o755); }
const ID = "00000000-0000-4000-8000-000000000000", COMMIT = "c".repeat(40), NAMES = Object.keys(SECRETS).map(vaultName);
const ADMINS = `serial:1,made-up:${"d".repeat(64)}:companies:2027-01-31`;
type World = Record<string, unknown> & { app?: { given?: Record<string, { value: unknown }>; revisions: Record<string, { active: boolean; replicas: number; health: string }> }; twoAtOnce?: boolean };
let n = 0;
/** A world, and the steps that are run on it one after the other, as in a job. */
function rig(world: World) {
  const at = join(dir, `t${++n}`), file = join(at, "world.json"), calls = join(at, "calls"), page = join(at, "page");
  mkdirSync(at);
  writeFileSync(file, JSON.stringify(world)); writeFileSync(calls, ""); writeFileSync(page, "");
  return {
    run: (step: string, env: Record<string, string> = {}) => {
      const r = spawnSync("bash", ["infra/azure/deploy.sh", step], { encoding: "utf8", env: {
        PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: at, GITHUB_STEP_SUMMARY: page, WORLD: file, CALLS: calls, BUNDLE: "bundle", COMMIT, RUN: "12-1", POLL_SECONDS: "0", STOP_WITHIN: "2", HEALTHY_WITHIN: "2",
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "https://x.invalid/?a=b", CLIENT: ID, TENANT: ID, SUBSCRIPTION: ID, ADMIN_KEYS: ADMINS, ...env } });
      return { status: r.status, said: r.stdout + r.stderr };
    },
    world: () => JSON.parse(readFileSync(file, "utf8")) as World,
    calls: () => readFileSync(calls, "utf8"),
  };
}
const keys = (version = "v1") => Object.fromEntries(NAMES.map((k) => [k, version]));
const url = (k: string, v = "v1") => `https://purser-tail123.vault.azure.net/secrets/${k}/${v}`;
const running = (more: World = {} as World): World => ({ keys: keys(), app: { given: { keyUrls: { value: Object.fromEntries(NAMES.map((k) => [k, url(k)])) } }, revisions: { "purser--r11-1": { active: true, replicas: 1, health: "Healthy" } } }, serves: COMMIT, ...more });

describe("its steps", () => {
  it("sign in without a password, only as identifiers that look like ones, and only to the one group", () => {
    const ok = rig({});
    expect(ok.run("sign_in")).toEqual({ status: 0, said: "::add-mask::the-token\n" });
    expect(ok.calls()).toContain("--federated-token the-token\naz account set");
    for (const [env, why] of [[{ CLIENT: "" }, "AZURE_CLIENT_ID is missing"], [{ TENANT: "no id" }, "AZURE_TENANT_ID is missing"]] as const) {
      const r = rig({}), out = r.run("sign_in", env);
      expect([out.status, r.calls()]).toEqual([1, ""]);
      expect(out.said).toContain(why);
    }
    expect(rig({ groups: "another\npurser-azure" }).run("sign_in").said).toContain("no other");
  });

  it("what-if: kinds of change, types and properties; no name, no value, no identifier; a deletion is refused", () => {
    const id = "/subscriptions/the-subscription/resourceGroups/purser-azure/providers/Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default";
    const r = rig(running({ changes: [{ changeType: "Modify", resourceId: id, delta: [{ path: "properties.x", before: "old-value", after: "new-value" }] }, { changeType: "NoChange", resourceId: id }] }));
    const { status, said } = r.run("what_if");
    expect(status, said).toBe(0);
    expect(said).toContain("| Modify | Microsoft.Storage/storageAccounts/blobServices | properties.x |");
    expect(said.replace(/::add-mask::.*/g, "")).not.toMatch(/tail123|the-subscription|value|serial/);
    expect(r.calls()).not.toMatch(/deployment group create|--method post/);
    const gone = rig({ changes: [{ changeType: "Delete", resourceId: id }] }).run("what_if");
    expect([gone.status, gone.said.includes("it would delete something")]).toEqual([1, true]);
  });

  it("a new version: images by digest, the old server gone first, then the new one, healthy and of this commit", () => {
    const r = rig(running());
    for (const step of ["foundation", "push_images", "app_valid", "stop_old", "app", "healthy"]) { const out = r.run(step); expect(out.status, `${step}: ${out.said}`).toBe(0); }
    const w = r.world();
    expect(w.twoAtOnce).toBe(false);
    expect(w.app!.revisions).toEqual({ "purser--r11-1": { active: false, replicas: 0, health: "Healthy" }, "purser--r12-1": { active: true, replicas: 1, health: "Healthy" } });
    expect(w.app!.given).toMatchObject({ image: { value: `pursertail123.azurecr.io/purser-server@sha256:${"a".repeat(64)}` }, commit: { value: COMMIT }, adminKeys: { value: ADMINS }, allowed: { value: [] }, keyUrls: { value: Object.fromEntries(NAMES.map((k) => [k, url(k)])) } });
    // No value on a command line, where the machine's list of processes shows it.
    expect(r.calls()).not.toMatch(/serial:1|registry-token/);
  });

  it("an old server that does not end: nothing new is started", () => {
    for (const [more, why] of [[{ stuck: true }, "is not gone"], [{ down: "/deactivate" }, "did not answer as expected"], [{ down: "/replicas" }, "did not answer as expected"]] as const) {
      const r = rig(running(more as unknown as World)), out = r.run("stop_old");
      expect([out.status, Object.keys(r.world().app!.revisions)]).toEqual([1, ["purser--r11-1"]]);
      expect(out.said).toContain(why);
      expect(out.said).not.toContain("the-subscription");
    }
  });

  it("a value put in a key's place is not used and is said; a key that is gone stops it while the old server still runs", () => {
    const image = (r: ReturnType<typeof rig>) => { expect(r.run("push_images").status).toBe(0); return r; };
    const r = image(rig(running({ keys: { ...keys(), "oauth-token-key": "v2" } }))), other = r.run("app_valid");
    expect(other.said).toContain("::warning::the key oauth-token-key was given another value in the vault. It is NOT used");
    for (const s of ["stop_old", "app", "healthy"]) expect(r.run(s).status).toBe(0);
    expect(r.world().app!.given!.keyUrls!.value).toMatchObject({ "oauth-token-key": url("oauth-token-key", "v1") });
    const g = image(rig(running({ keys: { ...keys(), "purser-cloud-checkpoint-key": "" } }))), gone = g.run("app_valid");
    expect([gone.status, gone.said.includes("bring it back, do not make a new one"), g.world().app!.revisions["purser--r11-1"]!.active]).toEqual([1, true, true]);
    expect(gone.said + other.said).not.toContain("vault.azure.net");
  });

  it("an admin's key in place of its hash, or a range that is none, is refused and not repeated", () => {
    const r = rig(running());
    r.run("push_images");
    const key = r.run("app_valid", { ADMIN_KEYS: "serial:1 pak_made-up_secret" });
    expect([key.status, key.said.includes("never a key"), key.said.includes("made-up_secret")]).toEqual([1, true, false]);
    expect(r.run("app_valid", { ALLOWED_RANGES: "everyone" }).said).toContain("not a list of ranges");
    expect(r.run("app_valid", { ALLOWED_RANGES: "203.0.113.0/24, 198.51.100.7/32" }).status).toBe(0);
    expect(r.run("app_valid", { ADMIN_KEYS: "" }).said).toContain("::warning::AZURE_ADMIN_KEYS is not set");
  });

  it("Azure refuses the new server: said with its code only, and the old one still runs", () => {
    const r = rig(running());
    r.run("push_images");
    const w = rig({ ...r.world(), refuses: true });
    w.run("push_images");
    const out = w.run("app_valid");
    expect(out.status).toBe(1);
    expect(out.said).toContain("InvalidTemplate");
    expect(out.said).not.toContain("the-subscription");
    expect(w.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
  });

  it("not healthy, another version that answers, or two at once: red, in words", () => {
    const after = (world: World) => { const r = rig(world); for (const s of ["push_images", "app_valid", "stop_old", "app"]) r.run(s); return r.run("healthy"); };
    expect(after(running({ newHealth: "Unhealthy" })).said).toContain("the new server is not healthy (Unhealthy, Failed)");
    expect(after(running({ serves: "another" })).said).toContain("is not the one of this commit");
    expect(after(running({ ready: "{\"state\":\"waiting\"}" })).said).toContain("does not answer over https");
    const two = running();
    two.app!.revisions["purser--r12-1"] = { active: true, replicas: 1, health: "Healthy" };
    const out = rig(two).run("healthy");
    expect([out.status, out.said.includes("more than one version of the server is active")]).toEqual([1, true]);
  });

  it("a job's own run is waited for, not an older one, and one that fails stops everything after it", () => {
    const jobs = { "purser-share-check": [{ name: "purser-share-check-old", properties: { status: "Succeeded" } }] };
    expect(rig({ jobs }).run("check_share").status).toBe(0);
    const out = rig({ jobs, jobEnds: "Failed" }).run("check_share");
    expect([out.status, out.said.includes("the job purser-share-check did not succeed (Failed)")]).toEqual([1, true]);
    expect(rig(running()).run("no_server_yet").said).toContain("a first start is once");
    expect(rig({}).run("no_server_yet").status).toBe(0);
  });

  it("a word that is no step does nothing", () => { const r = rig({}); expect([r.run("group_id").status, r.calls()]).toEqual([1, ""]); });
});

describe("the templates", () => {
  const of = (f: string) => readFileSync(`infra/azure/${f}.bicep`, "utf8");
  it("name the six keys the server wants, and the script the same ones", () => {
    const list = /var keyNames = \[([^\]]+)\]/.exec(of("shared"))![1]!.match(/[a-z-]+/g);
    expect(list).toEqual(NAMES);
    expect(/^KEYS=\((.+)\)$/m.exec(readFileSync("infra/azure/deploy.sh", "utf8"))![1]!.split(" ")).toEqual(NAMES);
  });

  it("one server, never two; no shared key, nothing older than TLS 1.2, https only; keys that cannot be purged", () => {
    expect(of("app")).toMatch(/minReplicas: 1, maxReplicas: 1 /);
    expect(of("app")).toContain("activeRevisionsMode: 'Multiple'");
    expect(of("app")).toContain("allowInsecure: false");
    const f = of("foundation");
    expect(f.match(/allowSharedKeyAccess: false/g)).toHaveLength(2);
    expect(f.match(/minimumTlsVersion: 'TLS1_2'/g)).toHaveLength(2);
    expect(f.match(/networkAcls: onlyApps/g)).toHaveLength(3);
    for (const s of ["enablePurgeProtection: true", "adminUserEnabled: false", "disableLocalAuth: true", "defaultAction: 'Deny'"]) expect(f).toContain(s);
    for (const t of ["foundation", "jobs", "app", "shared"]) expect(of(t), t).not.toMatch(/listKeys|sharedKey:|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?!' \/\/ (?:AcrPull|Key Vault Secrets (?:User|Officer)|Storage Blob Data Contributor))/);
  });
});
