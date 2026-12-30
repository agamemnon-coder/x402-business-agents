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
type Job = { if?: string; needs?: string[]; environment?: string; permissions: Record<string, string>; env?: Record<string, string>; outputs?: Record<string, string>; steps: Step[] };
const text = readFileSync(".github/workflows/azure-deploy.yml", "utf8");
const wf = parse(text) as { on: { workflow_dispatch: { inputs: { what: { default: string; options: string[] } } } }; permissions: object; concurrency: { group: string; "cancel-in-progress": boolean }; jobs: Record<string, Job> };
const SIGNED_IN = ["what-if", "deploy", "stop"];
const does = (job: string): string[] => wf.jobs[job]!.steps.flatMap((s) => [...(s.run ?? "").matchAll(/deploy\.sh (\w+)/g)].map((m) => m[1]!));

describe("the workflow", () => {
  it("runs by hand only and from main, and every job that signs in waits for the approval of the environment azure", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    expect([wf.permissions, wf.on.workflow_dispatch.inputs.what.default]).toEqual([{}, "new version"]);
    for (const [name, j] of Object.entries(wf.jobs)) {
      expect(j.if, name).toContain("github.ref == 'refs/heads/main'");
      expect(j.environment, name).toBe(SIGNED_IN.includes(name) ? "azure" : undefined);
      expect(j.steps[0]!.with!["egress-policy"], name).toBe("block");
      // The hosts a job reached are public where Harden-Runner reports them, and these reach the sandbox's own.
      expect(String(j.steps[0]!.with!["disable-telemetry"]), name).toBe(String(SIGNED_IN.includes(name) || undefined));
      for (const s of j.steps) if (s.uses) expect(s.uses).toMatch(/@[0-9a-f]{40}$/);
    }
    expect([wf.jobs["what-if"]!.needs, wf.jobs.deploy!.needs]).toEqual([["templates", "build"], ["templates", "build", "what-if"]]);
  });

  it("the stop waits behind no other run, not one that waits for an approval either; all others go one at a time", () => {
    expect(wf.concurrency).toEqual({ group: "${{ inputs.what == 'stop the server' && 'azure-stop' || 'azure' }}", "cancel-in-progress": false });
  });

  // It was the other way round at first: these jobs had no checkout and ran a script the build job had attested. But that job
  // runs npm's packages, and any of them could have changed the script before it was attested. So what runs with the sign-in is
  // the commit's own file, and what was compiled is held against checksums that only the job without npm can write.
  it("nothing that npm's packages could have touched runs with the sign-in, or tells Azure what to make", () => {
    for (const name of ["templates", "build"]) expect(JSON.stringify(wf.jobs[name])).not.toMatch(/secrets\.|login\.microsoftonline|management\.azure/);
    const compiles = JSON.stringify(wf.jobs.templates);
    expect(compiles).not.toMatch(/npm |npx |setup-node|docker/);
    expect(wf.jobs.templates!.permissions).toEqual({ contents: "read" });
    expect(wf.jobs.templates!.outputs).toEqual({ sums: "${{ steps.compile.outputs.sums }}" });
    expect(JSON.stringify(wf.jobs.build)).not.toMatch(/deploy\.sh|\.bicep|azure-templates/);
    for (const name of SIGNED_IN) {
      const j = wf.jobs[name]!, runs = j.steps.map((s) => s.run ?? ""), first = runs.findIndex((r) => r.includes("deploy.sh"));
      expect(runs.join("\n"), name).not.toMatch(/npm |npx |docker build|node /);
      const checkout = j.steps.findIndex((s) => s.uses?.startsWith("actions/checkout"));
      expect(j.steps[checkout]!.with, name).toEqual({ ref: "${{ github.sha }}", "persist-credentials": false });
      expect(checkout, name).toBeLessThan(first);
      for (const r of runs) for (const m of r.matchAll(/(\S+deploy\.sh)/g)) expect(m[1], name).toBe("infra/azure/deploy.sh");
      if (name === "stop") continue;
      const sums = j.steps.findIndex((s) => s.env?.SUMS === "${{ needs.templates.outputs.sums }}");
      expect(sums, name).toBeGreaterThan(-1);
      expect(sums, name).toBeLessThan(first);
    }
    const d = wf.jobs.deploy!.steps.map((s) => s.run ?? "");
    expect(d.findIndex((r) => r.includes("gh attestation verify"))).toBeLessThan(d.findIndex((r) => r.includes("deploy.sh")));
    // A secret is in the environment of the step that needs it, never of a whole job.
    for (const j of Object.values(wf.jobs)) expect(JSON.stringify(j.env ?? {})).not.toContain("secrets.");
  });

  it("after the images are unpacked, last before anything runs, the commit's files and the templates are looked at again", () => {
    const steps = wf.jobs.deploy!.steps, at = steps.findIndex((s) => s.run?.includes("git diff"));
    expect(steps.findIndex((s) => s.with?.name === "azure-images")).toBeLessThan(at);
    expect(steps.findIndex((s) => s.run?.includes("deploy.sh"))).toBeGreaterThan(at);
    const repo = mkdtempSync(join(tmpdir(), "purser-azure-diff-")), git = (...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.test", "-c", "core.hooksPath=/dev/null", ...a], { cwd: repo, encoding: "utf8" });
    git("init", "-q");
    writeFileSync(join(repo, "deploy.sh"), "good\n");
    git("add", "."); git("commit", "-qm", "x");
    const commit = git("rev-parse", "HEAD").stdout.trim();
    mkdirSync(join(repo, "azure-templates"));
    for (const f of ["foundation", "jobs", "app"]) writeFileSync(join(repo, "azure-templates", `${f}.json`), f);
    const sums = spawnSync("sha256sum", ["foundation.json", "jobs.json", "app.json"], { cwd: join(repo, "azure-templates"), encoding: "utf8" }).stdout.trimEnd();
    const run = (c = commit) => spawnSync("bash", ["-c", steps[at]!.run!], { cwd: repo, env: { PATH: process.env.PATH, BUNDLE: "azure-templates", SUMS: sums, COMMIT: c } }).status;
    expect([run(), run("another")]).toEqual([0, 1]);
    writeFileSync(join(repo, "azure-templates/app.json"), "another");
    expect(run()).not.toBe(0);
    writeFileSync(join(repo, "azure-templates/app.json"), "app");
    writeFileSync(join(repo, "deploy.sh"), "bad\n");
    expect(run()).not.toBe(0);
    rmSync(repo, { recursive: true });
  });

  it("a template that is not the compiled one stops the job before the sign-in", () => {
    const at = mkdtempSync(join(tmpdir(), "purser-azure-sums-")), check = wf.jobs.deploy!.steps.find((s) => s.env?.SUMS)!.run!;
    for (const f of ["foundation", "jobs", "app"]) writeFileSync(join(at, `${f}.json`), f);
    const sums = spawnSync("sha256sum", ["foundation.json", "jobs.json", "app.json"], { cwd: at, encoding: "utf8" }).stdout.trimEnd();
    const run = (s: string) => spawnSync("bash", ["-c", check], { env: { PATH: process.env.PATH, BUNDLE: at, SUMS: s } }).status;
    expect(run(sums)).toBe(0);
    expect(run(sums.split("\n").slice(0, 2).join("\n"))).not.toBe(0);
    expect(run("")).not.toBe(0);
    writeFileSync(join(at, "app.json"), "another");
    expect(run(sums)).not.toBe(0);
    rmSync(at, { recursive: true });
  });

  it("shows what would change before anything does, stops the old server before the new one, asks for its health, and only then tidies up", () => {
    expect(does("what-if")).toEqual(["sign_in", "what_if"]);
    expect(does("deploy")).toEqual(["sign_in", "no_server_yet", "foundation", "push_setup", "jobs_ready", "make_keys", "sign_in", "check_share", "sign_in", "first_start", "push_server", "app_valid", "stop_old", "app", "healthy", "tidy"]);
    expect(does("stop")).toEqual(["sign_in", "stop_old"]);
  });

  it("the keys, the data folder and the refusal of a second first start belong to \"first start\" alone; \"check the share\" does that and no more", () => {
    const when = (step: string) => wf.jobs.deploy!.steps.find((s) => s.run?.trimEnd().endsWith(` ${step}`))!.if;
    for (const s of ["no_server_yet", "make_keys", "first_start"]) expect(when(s)).toBe("inputs.what == 'first start'");
    for (const s of ["jobs_ready", "check_share"]) expect(when(s)).toBe("inputs.what != 'new version'");
    for (const s of ["foundation", "push_server", "app_valid", "stop_old", "app", "healthy", "tidy"]) expect(when(s)).toBe("inputs.what != 'check the share'");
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
  for (const [t, types] of Object.entries({ foundation: ["Microsoft.Storage/storageAccounts"], jobs: ["Microsoft.App/jobs", "Microsoft.App/jobs"], app: ["Microsoft.App/containerApps"] })) writeFileSync(join(at, `${t}.json`), JSON.stringify({ resources: Object.fromEntries([...types.map((type, i) => [`r${i}`, { type }]), ["old", { type: "Not/this", existing: true }]]) }));
  writeFileSync(file, JSON.stringify(world)); writeFileSync(calls, ""); writeFileSync(page, "");
  return {
    run: (step: string, env: Record<string, string> = {}) => {
      const r = spawnSync("bash", ["infra/azure/deploy.sh", step], { encoding: "utf8", env: {
        PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: at, GITHUB_STEP_SUMMARY: page, WORLD: file, CALLS: calls, BUNDLE: at, IMAGES: "images", WHAT: "new version", COMMIT, RUN: "12-1", POLL_SECONDS: "0", STOP_WITHIN: "2", HEALTHY_WITHIN: "2",
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "https://x.invalid/?a=b", CLIENT: ID, TENANT: ID, SUBSCRIPTION: ID, ADMIN_KEYS: ADMINS, ...env } });
      return { status: r.status, said: r.stdout + r.stderr };
    },
    world: () => JSON.parse(readFileSync(file, "utf8")) as World,
    calls: () => readFileSync(calls, "utf8"),
  };
}
const keys = (version = "v1") => Object.fromEntries(NAMES.map((k) => [k, version]));
const url = (k: string, v = "v1") => `https://purser-tail123.vault.azure.net/secrets/${k}/${v}`;
/** What must never be in the public log. */
const SECRETLY = /11111111-2222|99999999-aaaa|vault\.azure\.net|azurecontainerapps/;
const visible = (said: string): string => said.replace(/::add-mask::.*/g, "");
const first = { "purser-first-start": [{ name: "purser-first-start-1", properties: { status: "Succeeded" } }] };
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
    expect(rig({ groups: "ME_purser_purser-azure_swedencentral\npurser-azure" }).run("sign_in").status).toBe(0);
    expect(rig({ groups: "ME_purser_purser-azure_swedencentral" }).run("sign_in").status).toBe(1);
    // Azure's tools name objects and subscriptions in what they say when something fails.
    for (const word of ["login", "account set", "group list"]) {
      const out = rig({ fails: { [word]: 9 } }).run("sign_in");
      expect([out.status, out.said.includes("(ServiceUnavailable)")], word).toEqual([1, true]);
      expect(visible(out.said), word).not.toMatch(SECRETLY);
    }
  });

  it("what-if: kinds of change, types and properties; no name, no value, no identifier; a deletion is refused", () => {
    const id = "/subscriptions/the-subscription/resourceGroups/purser-azure/providers/Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default";
    const r = rig(running({ changes: [{ changeType: "Modify", resourceId: id, delta: [{ path: "properties.x", before: "old-value", after: "new-value" }] }, { changeType: "NoChange", resourceId: id }] }));
    const { status, said } = r.run("what_if");
    expect(status, said).toBe(0);
    expect(said).toContain("| Modify | Microsoft.Storage/storageAccounts/blobServices | properties.x |");
    expect(visible(said)).not.toMatch(/tail123|11111111-2222|value|serial/);
    expect(r.calls()).not.toMatch(/deployment group create|--method post/);
    const gone = rig({ changes: [{ changeType: "Delete", resourceId: id }] }).run("what_if");
    expect([gone.status, gone.said.includes("it would delete something")]).toEqual([1, true]);
  });

  it("what-if at a first start: what cannot be compared yet is listed from the templates", () => {
    const none = rig({}), said = none.run("what_if", { WHAT: "first start" });
    expect(said.status, said.said).toBe(0);
    expect(said.said).toContain("### The setup jobs\n\nCannot be compared yet: what it stands on is not there. It makes:\n\n- 2 × Microsoft.App/jobs\n");
    expect(said.said).toContain("- 1 × Microsoft.App/containerApps");
    expect(said.said).not.toContain("Not/this");
    const half = rig({ environment: true });
    half.run("what_if", { WHAT: "first start" });
    expect(half.calls()).toContain("jobs.json");
    const share = rig({ environment: true });
    expect(share.run("what_if", { WHAT: "check the share" }).status).toBe(0);
    expect(share.calls()).not.toMatch(/foundation\.json|app\.json/);
  });

  it("a new version: images by digest, the old server gone first, then the new one, healthy and of this commit", () => {
    const r = rig(running());
    for (const step of ["foundation", "push_server", "app_valid", "stop_old", "app", "healthy"]) { const out = r.run(step); expect(out.status, `${step}: ${out.said}`).toBe(0); }
    const w = r.world();
    expect(w.twoAtOnce).toBe(false);
    expect(w.app!.revisions).toEqual({ "purser--r11-1": { active: false, replicas: 0, health: "Healthy" }, "purser--r12-1": { active: true, replicas: 1, health: "Healthy", image: w.app!.given!.image!.value } });
    expect(w.app!.given).toMatchObject({ image: { value: `pursertail123.azurecr.io/purser-server-r12-1@sha256:${"a".repeat(64)}` }, commit: { value: COMMIT }, adminKeys: { value: ADMINS }, allowed: { value: [] }, keyUrls: { value: Object.fromEntries(NAMES.map((k) => [k, url(k)])) } });
    // No value on a command line, where the machine's list of processes shows it.
    expect(r.calls()).not.toMatch(/serial:1|registry-token/);
  });

  it("the group's own id is not to be had, or is another's: no step takes that for \"there is no server\"", () => {
    for (const world of [{ fails: { "group show": 9 } }, { groupIs: "" }, { groupIs: "/subscriptions/x/resourceGroups/another" }]) {
      for (const step of ["stop_old", "no_server_yet", "app_valid", "what_if"]) {
        const r = rig(running(world as unknown as World)), out = r.run(step);
        expect(out.status, step).toBe(1);
        expect(out.said, step).toContain("Azure did not say where the resource group purser-azure is");
        expect(visible(out.said), step).not.toMatch(SECRETLY);
        expect(r.calls(), step).not.toMatch(/az rest|deployment group create/);
      }
    }
  });

  it("a server that Azure is not clear about counts as one that runs", () => {
    for (const more of [{ down: "containerApps/purser" }, { fails: { "containerApps/purser?": 9 } }]) for (const step of ["stop_old", "no_server_yet", "app_valid"]) {
      const r = rig(running(more as unknown as World));
      r.run("push_server");
      const out = r.run(step);
      expect([out.status, r.world().app!.revisions["purser--r11-1"]!.active], step).toEqual([1, true]);
      expect(out.said, step).toContain("Whether one runs is not known");
    }
    // "There is none", and a list that has one.
    const odd = rig({ servers: 1 }).run("stop_old");
    expect([odd.status, odd.said.includes("a list of servers has 1")]).toEqual([1, true]);
    expect(rig({}).run("stop_old").status).toBe(0);
  });

  it("a moment without an answer is outlived, also in the middle of a stop and of the wait for health", () => {
    const r = rig(running({ fails: { "group show": 2, "/deactivate": 2, "/replicas": 3, "containerApps/purser/revisions?": 1 } } as unknown as World));
    for (const step of ["push_server", "app_valid", "stop_old", "app"]) { const out = r.run(step, { STOP_WITHIN: "20" }); expect(out.status, `${step}: ${out.said}`).toBe(0); }
    expect(r.world().twoAtOnce).toBe(false);
    const w = r.world();
    const again = rig({ ...w, fails: { "revisions/purser--r12-1": 6 } } as unknown as World).run("healthy", { HEALTHY_WITHIN: "20" });
    expect(again.status, again.said).toBe(0);
  });

  it("a deployment that a cancelled run left behind in Azure is cancelled, and what it had already asked for is stopped too", () => {
    const left = (more: object) => ({ name: "purser-app-11-1", state: "Running", makes: "purser--r11-1", ...more });
    // Nothing there yet, and it would make a server while the stop looks elsewhere.
    const early = rig({ deployments: [left({ makesAfter: 3 })] } as unknown as World), a = early.run("stop_old");
    expect([a.status, early.world().deployments, early.world().app]).toEqual([0, [expect.objectContaining({ state: "Canceled" })], undefined]);
    // Its server was asked for before it was cancelled: it comes all the same, and is stopped.
    for (const world of [{}, running()]) {
      const late = rig({ ...world, deployments: [left({ asked: true, makes: "purser--late" })] } as unknown as World), b = late.run("stop_old");
      expect(b.status, b.said).toBe(0);
      expect(late.world().app!.revisions["purser--late"]).toMatchObject({ active: false, replicas: 0 });
    }
    // It cannot be cancelled any more, and ends by itself.
    const slow = rig({ deployments: [left({ stubborn: true, makesAfter: 2 })] } as unknown as World), c = slow.run("stop_old", { STOP_WITHIN: "20" });
    expect([c.status, slow.world().app!.revisions["purser--r11-1"]]).toEqual([0, expect.objectContaining({ active: false, replicas: 0 })]);
    // It does not end: nothing is said to be stopped.
    const never = rig({ deployments: [left({ stubborn: true })] } as unknown as World).run("stop_old");
    expect([never.status, never.said.includes("Azure is still making one (purser-app-11-1)"), /No server runs$|is stopped/m.test(never.said)]).toEqual([1, true, false]);
    // On the second page, among others and finished ones.
    const other = (name: string, state = "Succeeded") => ({ name, state });
    const paged = rig({ pages: 2, deployments: [other("purser-app-9-1"), other("purser-foundation-11-1", "Running"), other("purser-app-10-1", "Failed"), left({})] } as unknown as World);
    expect([paged.run("stop_old").status, (paged.world().deployments as { state: string }[]).map((d) => d.state)]).toEqual([0, ["Succeeded", "Running", "Failed", "Canceled"]]);
    expect(rig({ pages: 1, nextLink: "https://example.test/x", deployments: [other("a"), other("b")] } as unknown as World).run("stop_old").status).toBe(1);
  });

  it("the stop ends with what it cannot do for the one who asked for it", () => {
    for (const world of [{}, running()]) {
      const last = rig(world as World).run("stop_old", { WHAT: "stop the server" }).said.trimEnd().split("\n").at(-1);
      expect(last).toContain("First cancel the other runs of azure-deploy, then stop");
    }
    expect(rig(running()).run("stop_old").said).not.toContain("First cancel");
    expect(wf.jobs.stop!.env!.WHAT).toBe("stop the server");
  });

  it("a server Azure refused before it had a version is in nobody's way: the next run takes the vault's keys and starts it", () => {
    const refusedOnce = (more = {}) => ({ keys: keys("v2"), jobs: first, serves: COMMIT, app: { state: "Failed", given: { keyUrls: { value: { "oauth-token-key": url("oauth-token-key", "v1") } } }, revisions: {}, ...more } }) as unknown as World;
    const r = rig(refusedOnce());
    for (const step of ["push_server", "app_valid", "stop_old", "app", "healthy"]) { const out = r.run(step); expect(out.status, `${step}: ${out.said}`).toBe(0); }
    expect(r.world().app!.given!.keyUrls!.value).toEqual(Object.fromEntries(NAMES.map((k) => [k, url(k, "v2")])));
    // It names a version, and the list has none: that is not clear, and not this.
    for (const step of ["app_valid", "stop_old"]) { const odd = rig(refusedOnce({ latest: "purser--r11-1" })); odd.run("push_server"); expect(odd.run(step).status, step).toBe(1); }
    const none = rig({ ...refusedOnce(), jobs: undefined } as unknown as World);
    none.run("push_server");
    expect(none.run("app_valid").said).toContain("choose \"first start\"");
  });

  it("an old server that does not end, or of which it is not certain: nothing new is started", () => {
    for (const [more, why] of [[{ stuck: true }, "a container of purser--r11-1 is still there"], [{ down: "/deactivate" }, "purser--r11-1"], [{ down: "/replicas" }, "a container of purser--r11-1"], [{ down: "purser/revisions" }, "its versions could not be read"], [{ down: "Resources/deployments" }, "whether Azure is making one is not known"]] as const) {
      const r = rig(running(more as unknown as World)), out = r.run("stop_old");
      expect([out.status, Object.keys(r.world().app!.revisions)]).toEqual([1, ["purser--r11-1"]]);
      expect(out.said).toContain(why);
      expect(visible(out.said)).not.toMatch(SECRETLY);
    }
    // No list of its containers: believed when the version itself says that it has none, and not before.
    const noList = (replicas: number, stuck: boolean) => { const w = running(); Object.assign(w.app!.revisions["purser--r11-1"]!, { noList: true, replicas, ...(stuck ? { replicas: 99 } : {}) }); return rig(w).run("stop_old").status; };
    expect([noList(1, false), noList(1, true)]).toEqual([0, 1]);
  });

  it("\"new version\" before a first start got to its end is refused; a first start that broke off after the data folder is gone on with", () => {
    const none = rig({ keys: keys() } as unknown as World);
    none.run("push_server");
    const out = none.run("app_valid");
    expect([out.status, out.said.includes("choose \"first start\"")]).toEqual([1, true]);
    const failed = rig({ keys: keys(), jobs: { "purser-first-start": [{ name: "x", properties: { status: "Failed" } }] } } as unknown as World);
    failed.run("push_server");
    expect(failed.run("app_valid").status).toBe(1);
    const half = rig({ keys: keys(), jobs: first } as unknown as World);
    half.run("push_server");
    expect(half.run("app_valid").status).toBe(0);
    // Asked again, the job looks at the folder itself: an old run on the list says nothing about a share that was made anew.
    expect([half.run("first_start").status, half.calls().match(/\/start\?/g)]).toEqual([0, ["/start?"]]);
    const fresh = rig({ jobs: { "purser-first-start": [] } } as unknown as World);
    expect([fresh.run("first_start").status, fresh.calls().match(/\/start\?/g)]).toEqual([0, ["/start?"]]);
  });

  it("the last five images of each kind stay, and one that a version or a job still names; nothing is removed when that is not known", () => {
    const old = [1, 2, 9, 10, 11, 12, 13].map((i) => `purser-server-r${i}-1`), others = ["purser-setup-r1-1", "purser-setup-r1-2", "something-else"];
    const world = running({ repositories: [...old, ...others] } as unknown as World);
    world.app!.revisions["purser--r1-1"] = { active: false, replicas: 0, health: "None", image: "pursertail123.azurecr.io/purser-server-r1-1@sha256:x" } as never;
    const r = rig(world);
    expect(r.run("tidy").status).toBe(0);
    expect(r.world().repositories).toEqual([...old.filter((n) => n !== "purser-server-r2-1"), ...others]);
    // The version that names the oldest one is on the second page.
    const paged = rig({ ...world, pages: 1 } as unknown as World);
    expect([paged.run("tidy").status, (paged.world().repositories as string[]).includes("purser-server-r1-1")]).toEqual([0, true]);
    // The server is healthy by then: nothing that goes wrong here makes the run red.
    for (const [more, removed] of [[{ down: "revisions" }, 0], [{ nextLink: "https://example.test/", pages: 1 }, 0], [{ fails: { "resource list": 9 } }, 0], [{ fails: { "repository list": 9 } }, 0], [{ fails: { "group show": 9 } }, 0], [{ fails: { "repository delete": 9 } }, 0], [{ down: "jobs/purser-keys" }, 0]] as const) {
      const blind = rig({ ...world, ...more } as unknown as World), out = blind.run("tidy");
      expect([out.status, 10 - (blind.world().repositories as string[]).length, out.said.includes("::error::"), out.said.includes("::warning::")], JSON.stringify(more)).toEqual([0, removed, false, true]);
      expect(visible(out.said)).not.toMatch(SECRETLY);
    }
  });

  it("each run's image has a repository of its own, so the registry is never asked for a layer it has", () => {
    const r = rig(running());
    r.run("push_server"); r.run("push_setup");
    expect(r.calls()).toMatch(/docker:\/\/pursertail123\.azurecr\.io\/purser-server-r12-1:c{40}\n/);
    expect(r.calls()).toMatch(/docker:\/\/pursertail123\.azurecr\.io\/purser-setup-r12-1:c{40}\n/);
  });

  it("a value put in a key's place is not used and is said; a key that is gone stops it while the old server still runs", () => {
    const image = (r: ReturnType<typeof rig>) => { expect(r.run("push_server").status).toBe(0); return r; };
    const r = image(rig(running({ keys: { ...keys(), "oauth-token-key": "v2" } }))), other = r.run("app_valid");
    expect(other.said).toContain("::warning::the key oauth-token-key was given another value in the vault. It is NOT used");
    for (const s of ["stop_old", "app", "healthy"]) expect(r.run(s).status).toBe(0);
    expect(r.world().app!.given!.keyUrls!.value).toMatchObject({ "oauth-token-key": url("oauth-token-key", "v1") });
    const g = image(rig(running({ keys: { ...keys(), "purser-cloud-checkpoint-key": "" } }))), gone = g.run("app_valid");
    expect([gone.status, gone.said.includes("bring it back, do not make a new one"), g.world().app!.revisions["purser--r11-1"]!.active]).toEqual([1, true, true]);
    expect(visible(gone.said + other.said)).not.toMatch(SECRETLY);
    // Not known is neither: no warning is left out, and nothing is started.
    const k = image(rig(running({ keys: { ...keys(), "oauth-token-key": "v2" }, fails: { "secrets/oauth-token-key": 9 } } as unknown as World))), blind = k.run("app_valid");
    expect([blind.status, blind.said.includes("The server that runs was not touched")]).toEqual([1, true]);
  });

  it("an admin's key in place of its hash, or a range that is none, is refused and not repeated", () => {
    const r = rig(running());
    r.run("push_server");
    const key = r.run("app_valid", { ADMIN_KEYS: "serial:1 pak_made-up_secret" });
    expect([key.status, key.said.includes("never a key"), key.said.includes("made-up_secret")]).toEqual([1, true, false]);
    expect(r.run("app_valid", { ALLOWED_RANGES: "everyone" }).said).toContain("not a list of ranges");
    expect(r.run("app_valid", { ALLOWED_RANGES: "203.0.113.0/24, 198.51.100.7/32" }).status).toBe(0);
    expect(r.run("app_valid", { ADMIN_KEYS: "" }).said).toContain("::warning::AZURE_ADMIN_KEYS is not set");
  });

  it("Azure refuses the new server: said with its code only, and the old one still runs", () => {
    const r = rig(running());
    r.run("push_server");
    const w = rig({ ...r.world(), refuses: true });
    w.run("push_server");
    const out = w.run("app_valid");
    expect(out.status).toBe(1);
    expect(out.said).toContain("InvalidTemplate");
    expect(visible(out.said)).not.toMatch(SECRETLY);
    expect(w.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
  });

  it("not healthy, another version that answers, or two at once: red, in words", () => {
    const after = (world: World) => { const r = rig(world); for (const s of ["push_server", "app_valid", "stop_old", "app"]) r.run(s); return r.run("healthy"); };
    expect(after(running({ newHealth: "Unhealthy" })).said).toContain("the new server is not healthy (Unhealthy, Failed)");
    expect(after(running({ serves: "another" })).said).toContain("is not the one of this commit");
    expect(after(running({ ready: "{\"state\":\"waiting\"}" })).said).toContain("does not answer over https");
    const two = running();
    two.app!.revisions["purser--r12-1"] = { active: true, replicas: 1, health: "Healthy" };
    const out = rig(two).run("healthy");
    expect([out.status, out.said.includes("not exactly one version of the server is active")]).toEqual([1, true]);
  });

  it("a job's own run is waited for, not an older one, and one that fails stops everything after it", () => {
    const jobs = { "purser-share-check": [{ name: "purser-share-check-old", properties: { status: "Succeeded" } }] };
    expect(rig({ jobs }).run("check_share").status).toBe(0);
    const out = rig({ jobs, jobEnds: "Failed" }).run("check_share");
    expect([out.status, out.said.includes("the job purser-share-check did not succeed (Failed)")]).toEqual([1, true]);
    // A start that Azure refuses is known at once; one it does not answer to is looked for on the list.
    const no = rig({ jobs, refusesStart: true }), began = Date.now(), said = no.run("check_share", { POLL_SECONDS: "1" });
    expect([said.status, said.said.includes("Azure refused to start the job purser-share-check (ContainerAppImageRequired)"), Date.now() - began < 30_000]).toEqual([1, true, true]);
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

  it("a deployment leaves another part's subnet where it is: the network has no list of its subnets", () => {
    const network = /^resource network [\s\S]*?\n}/m.exec(of("foundation"))![0];
    expect(network).not.toMatch(/subnets:/);
    expect(network).toMatch(/resource apps 'subnets' = \{/);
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
