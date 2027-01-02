// The deployment of the Azure sandbox (.github/workflows/azure-deploy.yml, infra/azure/): who may start it and what it holds,
// and each step of infra/azure/deploy.sh run for real against stand-ins for Azure's CLI, curl and skopeo. No network. Whether
// Azure itself does what the stand-in does is known only after the first real run.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import { ADMINS, COMMIT, first, keys, NAMES, rig, running, SECRETLY, url, visible, type World } from "./support/azureRig.js";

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
    for (const f of ["foundation", "jobs", "app", "parts"]) writeFileSync(join(repo, "azure-templates", `${f}.json`), f);
    const sums = spawnSync("sha256sum", ["foundation.json", "jobs.json", "app.json", "parts.json"], { cwd: join(repo, "azure-templates"), encoding: "utf8" }).stdout.trimEnd();
    const run = (c = commit) => spawnSync("bash", ["-c", steps[at]!.run!], { cwd: repo, env: { PATH: process.env.PATH, BUNDLE: "azure-templates", SUMS: sums, COMMIT: c } }).status;
    expect([run(), run("another")]).toEqual([0, 1]);
    writeFileSync(join(repo, "azure-templates/app.json"), "another");
    expect(run()).not.toBe(0);
    writeFileSync(join(repo, "azure-templates/app.json"), "app");
    writeFileSync(join(repo, "deploy.sh"), "bad\n");
    expect(run()).not.toBe(0);
    rmSync(repo, { recursive: true });
  });

  it("every template that is compiled is in the checksums, and as many are asked for before the sign-in", () => {
    const compile = wf.jobs.templates!.steps.find((s) => s.name?.startsWith("Compile"))!.run!, made = /for t in ([a-z ]+); do/.exec(compile)![1]!.split(" ");
    expect(made.sort()).toEqual(["app", "foundation", "jobs", "parts"]);
    expect(/sha256sum ([a-z. ]+);/.exec(compile)![1]!.split(" ").sort()).toEqual(made.map((t) => `${t}.json`));
    // The script applies no other.
    const applied = new Set([...readFileSync("infra/azure/deploy.sh", "utf8").matchAll(/^\s*(?:deploy|changes|planned) (\w+) /gm)].map((m) => m[1]!));
    expect([...applied].sort()).toEqual(made);
    for (const j of ["what-if", "deploy"]) for (const s of wf.jobs[j]!.steps.filter((x) => x.env?.SUMS)) expect(s.run, j).toContain(`= ${made.length}\n`);
  });

  it("a template that is not the compiled one stops the job before the sign-in", () => {
    const at = mkdtempSync(join(tmpdir(), "purser-azure-sums-")), check = wf.jobs.deploy!.steps.find((s) => s.env?.SUMS)!.run!;
    for (const f of ["foundation", "jobs", "app", "parts"]) writeFileSync(join(at, `${f}.json`), f);
    const sums = spawnSync("sha256sum", ["foundation.json", "jobs.json", "app.json", "parts.json"], { cwd: at, encoding: "utf8" }).stdout.trimEnd();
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
    expect(does("deploy")).toEqual(["sign_in", "parts_same", "no_server_yet", "foundation", "push_setup", "jobs_ready", "make_keys", "sign_in", "check_share", "sign_in", "first_start", "push_server", "parts", "app_valid", "stop_old", "app", "healthy", "tidy", "rights"]);
    expect(does("stop")).toEqual(["sign_in", "stop_old"]);
  });

  it("the keys, the data folder and the refusal of a second first start belong to \"first start\" alone; \"check the share\" does that and no more", () => {
    const when = (step: string) => wf.jobs.deploy!.steps.find((s) => s.run?.trimEnd().endsWith(` ${step}`))!.if;
    for (const s of ["no_server_yet", "make_keys", "first_start"]) expect(when(s)).toBe("inputs.what == 'first start'");
    for (const s of ["jobs_ready", "check_share"]) expect(when(s)).toBe("inputs.what != 'new version'");
    for (const s of ["foundation", "push_server", "parts", "app_valid", "stop_old", "app", "healthy", "tidy", "rights"]) expect(when(s)).toBe("inputs.what != 'check the share'");
  });
});

// Each runs the script several times over, with a process for every question to Azure: slow on a machine with other work.
describe("its steps", { timeout: 60_000 }, () => {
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
    // The role that looks right for the mail's scanner reads every group of the subscription, and would stop the stop as well: its name is in the words.
    expect(rig({ groups: "NetworkWatcherRG\npurser-azure" }).run("sign_in").said).toMatch(/Security Admin.*mail\.md/);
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

  it("each sign-in forgets the one before it, and asks for the registry's own token while GitHub's is still good", () => {
    const r = rig(running()); expect(r.run("sign_in").status).toBe(0);
    const calls = r.calls().split("\n"), at = (word: string) => calls.findIndex((l) => l.startsWith(word));
    expect(at("az account clear")).toBeGreaterThan(-1); expect(at("az account clear")).toBeLessThan(at("az login"));
    expect(at("az account get-access-token --resource https://containerregistry.azure.net")).toBeGreaterThan(at("az login"));
    expect(at("az account get-access-token")).toBeLessThan(at("az group list"));
    // Without it the run goes on: the push asks for it once more, and says what is wrong.
    const none = rig({ ...running(), fails: { "get-access-token": 1 } } as never), out = none.run("sign_in");
    expect(out.status, out.said).toBe(0); expect(out.said).toContain("::warning::no token for the registry yet");
  });

  it("a vault left shut by a first start that broke off: the what-if says so and goes on, and the keys are looked at after the foundation", () => {
    const r = rig({ shut: true, changes: [] } as never), shown = r.run("what_if", { WHAT: "first start" });
    expect(shown.status, shown.said).toBe(0); expect(shown.said).toContain("still shut for Azure's own management");
    const early = rig({ shut: true } as never).run("make_keys", { WHAT: "" }); expect(early.status).not.toBe(0); expect(early.said).toContain("ForbiddenByFirewall");
    expect(r.run("foundation", { WHAT: "" }).status).toBe(0);
    expect(r.calls().includes("purser-tail123/secrets?")).toBe(false);
  });

  it("a new identity that Azure does not see yet: the server is asked for again, three times more at most, and for no other refusal", () => {
    const asked = (r: ReturnType<typeof rig>) => r.calls().match(/deployment group create[^\n]*app\.json/g)!.length;
    const ready = (more: object) => { const r = rig({ ...running(), ...more } as never); for (const s of ["foundation", "push_server"]) expect(r.run(s).status, s).toBe(0); return r; };
    const late = ready({ unseen: 2 }), out = late.run("app_valid"); expect(out.status, out.said).toBe(0); expect(asked(late)).toBe(3);
    const never = ready({ unseen: 9 }), no = never.run("app_valid"); expect(no.status).not.toBe(0); expect(no.said).toContain("The one that runs was not touched"); expect(asked(never)).toBe(4);
  });

  it("the vault's fence is slow to let Azure's management in: the foundation is asked again, three times more at most, and for nothing else", () => {
    const asked = (r: ReturnType<typeof rig>) => r.calls().match(/deployment group create[^\n]*foundation\.json/g)!.length;
    const slow = rig({ ...running(), fence: 2 } as never), out = slow.run("foundation");
    expect(out.status, out.said).toBe(0); expect(asked(slow)).toBe(3);
    const shut = rig({ ...running(), fence: 9 } as never), no = shut.run("foundation");
    expect(no.status).not.toBe(0); expect(no.said).toContain("the foundation was not made"); expect(asked(shut)).toBe(4);
    const other = rig({ ...running(), refuses: true } as never);
    expect(other.run("foundation").status).not.toBe(0); expect(asked(other)).toBe(1);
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
    expect([half.run("first_start").status, half.calls().match(/purser-first-start\/start\?/g)]).toEqual([0, ["purser-first-start/start?"]]);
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

  describe("keys wrapped by one in the HSM", () => {
    const V1 = "1".repeat(32), V2 = "2".repeat(32), tagged = (by: string, same = "") => Object.fromEntries(NAMES.map((k) => [k, { "wrapped-by": by, ...(same ? { "same-key-as": same } : {}) }]));
    const valid = (world: object) => { const r = rig(running(world as World)); expect(r.run("push_server").status).toBe(0); return { r, out: r.run("app_valid") }; };
    const given = (r: ReturnType<typeof rig>) => { for (const s of ["stop_old", "app"]) expect(r.run(s).status).toBe(0); return r.world().app!.given as Record<string, { value: unknown }>; };
    it("the server is given exactly the version that wrapped them", () => {
      const { r, out } = valid({ kek: { [V1]: "on", [V2]: "on" }, tags: tagged(V1) });
      expect(out.status, out.said).toBe(0);
      expect(given(r).vaultKey!.value).toBe(`https://purser-kek-tail123.vault.azure.net:443/keys/settings-1/${V1}`);
    });
    it("wrapped again: the new versions are used, because they say which one they are the same as", () => {
      const { r, out } = valid({ kek: { [V2]: "on" }, keys: keys("v3"), tags: tagged(V2, "v2,v1") });
      expect(out.said).toContain("- The key `session-secret` was wrapped again");
      const g = given(r);
      expect([(g.keyUrls!.value as Record<string, string>)["session-secret"], String(g.vaultKey!.value).slice(-32)]).toEqual([url("session-secret", "v3"), V2]);
    });
    it("another value was put for one of them: not used, and the server keeps the key that wrapped the one it has", () => {
      const world = running({ kek: { [V1]: "on" }, tags: tagged(V1) });
      world.app!.given!.vaultKey = { value: `https://purser-kek-tail123.vault.azure.net:443/keys/settings-1/${V1}` };
      const { r, out } = valid({ ...world, keys: { ...keys(), "session-secret": "v9" }, tags: { ...tagged(V1), "session-secret": {} } });
      expect(out.said).toContain("::warning::the key session-secret was given another value");
      const g = given(r);
      expect([(g.keyUrls!.value as Record<string, string>)["session-secret"], String(g.vaultKey!.value).slice(-32)]).toEqual([url("session-secret"), V1]);
    });
    it("no tags: in plain, as before, and it is said when there is a key for them", () => {
      const { r, out } = valid({ kek: { [V1]: "on" } });
      expect(out.said).toContain("::warning::there is a key in the HSM");
      expect(given(r).vaultKey!.value).toBe("");
      expect(valid({}).out.said).not.toContain("HSM");
    });
    it.each([
      ["one is in plain", { kek: { [V1]: "on" }, tags: { ...tagged(V1), "session-secret": {} } }, "not all wrapped by one version"],
      ["two versions wrapped them", { kek: { [V1]: "on", [V2]: "on" }, tags: { ...tagged(V1), "session-secret": { "wrapped-by": V2 } } }, "not all wrapped by one version"],
      ["the vault with the key is gone", { tags: tagged(V1) }, "is not there. Bring it back"],
      ["the version is disabled", { kek: { [V1]: "off" }, tags: tagged(V1) }, "is disabled"],
      ["the version is gone", { kek: { [V2]: "on" }, tags: tagged(V1) }, "is not in the HSM's vault"],
    ])("%s: refused while the old server still runs", (_what, world, why) => {
      const { r, out } = valid(world);
      expect([out.status, r.world().app!.revisions["purser--r11-1"]!.active]).toEqual([1, true]);
      expect(out.said).toContain(why);
      expect(out.said.replace(/::add-mask::.*/g, "")).not.toMatch(/tail123|vault\.azure\.net/);
    });
    it("the setup jobs get the key the foundation made", () => {
      const r = rig(running({ kek: { [V1]: "on" } } as unknown as World));
      r.run("push_setup");
      expect(r.run("jobs_ready").status).toBe(0);
      expect(r.world().jobsGiven).toMatchObject({ vaultKey: { value: `https://purser-kek-tail123.vault.azure.net:443/keys/settings-1/${V1}` }, previousVaultKey: { value: "" } });
      const none = rig(running());
      none.run("push_setup");
      expect(none.run("jobs_ready").status).toBe(0);
      expect(none.world().jobsGiven).toMatchObject({ vaultKey: { value: "" } });
    });
    it("a list of what was made that is behind, or no answer: no job is made that would keep the keys in plain", () => {
      for (const [more, why] of [[{ behind: true }, "the keys would be made in plain"], [{ fails: { "deployment group list": 1 } }, "about the foundation that was made"]] as const) {
        const r = rig(running({ kek: { [V1]: "on" }, ...more } as unknown as World));
        r.run("push_setup");
        r.run("parts_same", { PARTS: "vault", SHOWN: "x" });
        const out = r.run("jobs_ready");
        expect([out.status, r.world().jobsGiven]).toEqual([1, undefined]);
        expect(out.said).toContain(why);
      }
    });
    // A first start that broke off after the keys were made, repeated with the part switched the other way: it never came to an end, and said "start it again".
    it.each([
      ["made in plain, and vault is on now", "vault", {}, "Take vault out of AZURE_PARTS and start this again"],
      ["some in plain, some wrapped, and vault is on", "vault", { kek: { [V1]: "on" }, tags: { "session-secret": { "wrapped-by": V1 } } }, "Take vault out of AZURE_PARTS and start this again"],
      ["made wrapped, and vault is off now", "", { kek: { [V1]: "on" }, behind: true, tags: tagged(V1) }, "Put vault back in AZURE_PARTS and start this again"],
      ["made wrapped, the key's vault is gone, and vault is off", "", { tags: tagged(V1) }, "Put vault back in AZURE_PARTS and start this again"],
    ])("a first start is repeated: %s. Refused in words that end it, before the approval and before any key", (_what, PARTS, world, why) => {
      const r = rig({ environment: true, keys: keys(), jobs: { "purser-keys": [] }, ...world } as unknown as World), env = { PARTS, WHAT: "first start" };
      const shown = r.run("what_if", env);
      expect([shown.status, shown.said.includes(why)], shown.said).toEqual([1, true]);
      r.run("parts_same", { PARTS, SHOWN: "x" });
      const made = r.run("make_keys");
      expect([made.status, made.said.includes(why)], made.said).toEqual([1, true]);
      if (PARTS === "" && "kek" in world) { r.run("push_setup"); const jobs = r.run("jobs_ready"); expect([jobs.status, jobs.said.includes(why)], jobs.said).toEqual([1, true]); }
      expect(r.calls()).not.toMatch(/deployment group create|--method post/);
      expect(visible(shown.said + made.said)).not.toMatch(SECRETLY);
    });
    it.each([
      ["nothing was made yet", "vault", { keys: {} }], ["nothing was made yet, without it", "", { keys: {} }], ["wrapped, and vault is on", "vault", { kek: { [V1]: "on" }, tags: tagged(V1) }], ["in plain, and it is off", "", {}],
      ["in plain and off, with a key in the HSM that wrapped none of them", "", { kek: { [V1]: "on" }, behind: true }],
    ])("a first start goes on: %s", (_what, PARTS, world) => {
      const r = rig({ environment: true, keys: keys(), jobs: { "purser-keys": [] }, ...world } as unknown as World), w = r.run("what_if", { PARTS, WHAT: "first start" });
      expect(w.status, w.said).toBe(0);
      r.run("parts_same", { PARTS, SHOWN: "x" });
      r.run("push_setup");
      for (const s of ["jobs_ready", "make_keys"]) { const o = r.run(s); expect(o.status, `${s}: ${o.said}`).toBe(0); }
    });
    // Nobody has seen yet how Azure's management says that a secret is not in a vault: whatever it is, the first start goes on, and what is missing is named.
    it.each([
      ["a 404 without a body", "ERROR: Not Found"], ["the vault's own code", 'ERROR: Not Found({"error":{"code":"SecretNotFound","message":"x"}})'],
      ["NotFound", 'ERROR: Not Found({"error":{"code":"NotFound","message":"x"}})'], ["ResourceNotFound", 'ERROR: Not Found({"error":{"code":"ResourceNotFound","message":"x"}})'],
    ])("a secret that is not there, answered with %s", (_what, missing) => {
      for (const [PARTS, had] of [["", {}], ["vault", {}], ["", { "session-secret": "v1" }]] as const) {
        const r = rig({ environment: true, keys: had, jobs: { "purser-keys": [], ...first }, missing } as unknown as World), w = r.run("what_if", { PARTS, WHAT: "first start" });
        expect(w.status, w.said).toBe(0);
        const o = r.run("make_keys");
        expect(o.status, o.said).toBe(0);
        const early = r.run("app_valid");
        expect([early.status, early.said.includes("is not in the vault. Never made: do the first start")], early.said).toEqual([1, true]);
      }
      const part = rig(running({ environment: true, missing } as unknown as World), { fresh: true }).run("what_if", { PARTS: "m365", PARTS_VALUES: JSON.stringify({ companies: ["bakery-test"], m365: { directory: "00000000-0000-4000-8000-000000000001", clientId: "00000000-0000-4000-8000-000000000002", proof: "secret" } }) });
      expect([part.status, part.said.includes("the secret m365-client-secret is not in the vault")], part.said).toEqual([1, true]);
      // Two keys in the HSM: the version is of the second, and the first one is asked before it.
      expect(valid({ kek: { [V1]: "on" }, tags: tagged(V1), missing }).out.status).toBe(0);
    });
    it("how the keys lie is not known: no key is made", () => {
      // No answer about one, about the vaults or about the list; a list with an entry that says no name; and a list that names a key which then is not there.
      for (const odd of [{ fails: { "secrets/oauth-token-key": 9 } }, { fails: { "KeyVault/vaults": 9 } }, { fails: { "/secrets?": 9 } }, { listed: [{}] }, { listed: [{ name: "oauth-token-key" }], keys: {} }]) {
        const r = rig({ environment: true, keys: keys(), jobs: { "purser-keys": [] }, ...odd } as unknown as World), o = r.run("make_keys");
        expect([o.status, o.said.includes("Nothing was made")], o.said).toEqual([1, true]);
        expect(r.calls()).not.toContain("--method post");
      }
      const blind = rig({ environment: true, keys: keys() } as unknown as World, { fresh: true }).run("make_keys");
      expect([blind.status, blind.said.includes("which parts are on was not read")]).toEqual([1, true]);
    });

    it("no answer about the key in the HSM is not \"it is not there\"", () => {
      const { out } = valid({ kek: { [V1]: "on" }, tags: tagged(V1), fails: { "keys/settings-1/versions": 9 } });
      expect(out.status).toBe(1);
      expect(out.said).toContain("did not answer as expected about the key in the HSM");
    });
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

  it("the new server looks at its settings before the old one is stopped, with exactly what it will be given; one that would not start leaves the old one alone", () => {
    const r = rig(running());
    for (const s of ["push_server", "app_valid"]) expect(r.run(s).status, s).toBe(0);
    const { checkGiven, app } = r.world() as World & { checkGiven: Record<string, { value: unknown }> };
    expect(checkGiven.serve).toEqual({ value: false });
    expect(app!.revisions).toEqual({ "purser--r11-1": { active: true, replicas: 1, health: "Healthy" } });
    expect(r.calls()).toMatch(/--name purser-settings-check-12-1 /);
    expect(r.calls()).not.toContain("purser-app-");
    for (const s of ["stop_old", "app"]) expect(r.run(s).status, s).toBe(0);
    const { serve: _no, ...same } = checkGiven;
    expect(r.world().app!.given).toEqual(same);

    for (const [more, why] of [[{ jobEnds: "Failed" }, "did not succeed (Failed). The new server would not start with these settings, or could not be tried. The one that runs was not touched"], [{ refusesStart: true }, "Azure refused to start the job purser-settings-check"]] as const) {
      const no = rig(running(more as unknown as World));
      no.run("push_server");
      const out = no.run("app_valid");
      expect([out.status, out.said.includes(why)], out.said).toEqual([1, true]);
      expect(no.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
      expect(visible(out.said)).not.toMatch(SECRETLY);
    }
  });

  it("the look is the new server's own: its image, settings, keys and identity, without ledgers, a lease of time or an address", () => {
    const t = readFileSync("infra/azure/app.bicep", "utf8"), check = /^resource check [\s\S]*?\n}/m.exec(t)![0], app = /^resource app [\s\S]*?\n}/m.exec(t)![0];
    for (const same of ["image: image", "env: settings", "secrets: secrets", "userAssignedIdentities: { '${server.id}': {} }"]) for (const one of [check, app]) expect(one).toContain(same);
    expect(check).toContain("args: ['main.mjs', 'check']");
    expect(check).not.toMatch(/volume|ingress|cronExpression/);
    expect(app).toMatch(/^resource app 'Microsoft\.App\/containerApps@[\d-]+' = if \(serve\) \{/);
  });

  it("not healthy, another version that answers, or two at once: red, in words", () => {
    const after = (world: World) => { const r = rig(world); for (const s of ["push_server", "app_valid", "stop_old", "app"]) r.run(s); return r.run("healthy"); };
    expect(after(running({ newHealth: "Unhealthy" })).said).toContain("the new server is not healthy (Unhealthy, Failed)");
    // Why, in the server's own words, of the time since this run started it. One that is well is not asked for its words.
    const why = running({ newHealth: "Unhealthy", jobSaid: [{ event: "start_failed", error: "the migration 0002_b.sql failed" }] } as never), r = rig(why);
    for (const s of ["push_server", "app_valid", "stop_old", "app"]) r.run(s);
    expect(r.run("healthy").said).toMatch(/What `purser` said:\s+- event: start_failed, error: the migration 0002_b\.sql failed[\s\S]*the new server is not healthy/);
    expect(String(r.world().asked)).toMatch(/ContainerAppName == "purser" and TimeGenerated >= datetime\(20/);
    const well = rig(running()); for (const s of ["push_server", "app_valid", "stop_old", "app", "healthy"]) well.run(s); expect(well.calls()).not.toContain("loganalytics");
    expect(after(running({ serves: "another" })).said).toContain("is not the one of this commit");
    expect(after(running({ ready: "{\"state\":\"waiting\"}" })).said).toContain("does not answer over https");
    const two = running();
    two.app!.revisions["purser--r12-1"] = { active: true, replicas: 1, health: "Healthy" };
    const out = rig(two).run("healthy");
    expect([out.status, out.said.includes("not exactly one version of the server is active")]).toEqual([1, true]);
  });

  it("why a job failed stands in the run, in its own words: only the fields that are named, and no address or identifier", () => {
    const jobs = { "purser-share-check": [] }, name = "acct9abc.blob.core.windows.net";
    const jobSaid = [
      { event: "share_check", part: "mount", ok: true, type: "nfs4", options: "rw,hard,vers=4.1" },
      "    at Object.<anonymous> (/app/share-check.mjs:12:3)", "::error::not a line of ours", { part: "no event", why: "not shown" },
      { event: "share_check", part: "verdict", passed: false, by: "second", why: `the lease at https://${name}/lease/x of ${name} (10.0.1.4, 99999999-aaaa-4bbb-8ccc-dddddddddddd) did not\n::error::answer`, key: "not-shown" },
    ];
    // The first line first, and the one that says why only later.
    const r = rig({ jobs, jobEnds: "Failed", saidAfter: 2, saidParts: [1, 1], jobSaid } as never), out = r.run("check_share"), said = visible(out.said);
    expect([out.status, out.said.includes("the job purser-share-check did not succeed (Failed)")]).toEqual([1, true]);
    expect(said).toContain("- event: share_check, part: mount, ok: true, type: nfs4, options: rw,hard,vers=4.1\n");
    expect(said).toContain("- event: share_check, part: verdict, passed: false, by: second, why: the lease at <address> of <address> (<address>, <id>) did not ::error::answer\n");
    expect(said).not.toMatch(/acct9abc|not-shown|not shown|not a line of ours|share-check\.mjs:12|44444444-5555/); expect(said).not.toMatch(/^::error::answer/m); expect(said).not.toMatch(SECRETLY);
    // Of this run alone, and asked for by the job's name.
    expect(String(r.world().asked)).toMatch(/JobName == "purser-share-check" and TimeGenerated >= datetime\(20\d\d-\d\d-\d\dT[\d:]{8}Z\)/);
  });

  it("logs that do not come, may not be read or are not there change nothing: the job failed, and the run says so", () => {
    for (const [more, why] of [[{}, "Nothing came in time"], [{ logsShut: true }, "may not be read from here (InsufficientAccessError)"], [{ noLogs: true }, "did not answer"], [{ fails: { "loganalytics.io/v1": 9 } }, "Nothing came in time"]] as const) {
      const out = rig({ jobs: { "purser-share-check": [] }, jobEnds: "Failed", ...more } as never).run("check_share");
      expect([why, out.status, out.said.includes(why), out.said.includes("did not succeed (Failed)")]).toEqual([why, 1, true, true]); expect(visible(out.said)).not.toMatch(SECRETLY);
    }
    // One that succeeded is not asked for its words.
    const well = rig({ jobs: { "purser-share-check": [] } } as never); expect(well.run("check_share").status).toBe(0); expect(well.calls()).not.toContain("loganalytics");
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
    // The second one lets in one vault of Azure Backup as well, by its id, and only while the part `defence` copies the backups there.
    expect([f.match(/networkAcls: onlyApps\n/g)?.length, f.match(/networkAcls: union\(\n {6}onlyApps,\n {6}outsideCopy \? \{ resourceAccessRules: \[\{ tenantId: tenant\(\)\.tenantId, resourceId: outside\.id \}\] \} : \{\}\n/g)?.length]).toEqual([1, 1]);
    // The vault lets Azure's own management in as well, which makes and lists what is in it; the two storage accounts nobody else.
    expect(f.match(/networkAcls: onlyAppsAndAzure\n/g)).toHaveLength(1);
    expect(f).toContain("var onlyAppsAndAzure = union(onlyApps, { bypass: 'AzureServices' })");
    expect(/^var onlyApps = \{\n {2}bypass: 'None'\n {2}defaultAction: 'Deny'\n {2}ipRules: \[\]\n/m.test(f)).toBe(true);
    for (const s of ["enablePurgeProtection: true", "adminUserEnabled: false", "disableLocalAuth: true", "defaultAction: 'Deny'"]) expect(f).toContain(s);
    for (const t of ["foundation", "jobs", "app", "shared"]) expect(of(t), t).not.toMatch(/listKeys|sharedKey:|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?!' \/\/ (?:AcrPull|Key Vault Secrets (?:User|Officer)|Storage Blob Data Contributor))/);
  });
});
