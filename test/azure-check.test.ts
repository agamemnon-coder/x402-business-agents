// The first sign-in to Azure (.github/workflows/azure-check.yml): with GitHub's own token and no password, from main and
// after an approval, and red unless the identity reaches purser-azure alone and may build in it. Its steps run here, with
// stand-ins for curl and the Azure CLI: no network.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "yaml";

type Step = { name?: string; run?: string; env?: Record<string, string>; with?: Record<string, string> };
const wf = parse(readFileSync(".github/workflows/azure-check.yml", "utf8")) as { on: object; permissions: object; jobs: { check: { if: string; environment: string; permissions: object; env: Record<string, string>; steps: Step[] } } };
const job = wf.jobs.check;
const step = (words: string): string => job.steps.find((s) => s.name?.includes(words))!.run!;

const dir = mkdtempSync(join(tmpdir(), "purser-azure-check-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, text: string) => { writeFileSync(join(dir, name), `#!/bin/bash\n${text}\n`); chmodSync(join(dir, name), 0o755); };
put("curl", `echo '{"value":"the-token"}'`);
put("az", `echo "$*" >> "$CALLS"
case "$*" in
  "group list"*) printf "$REACHES" ;;
  *"--query id"*) echo /subscriptions/s/resourceGroups/purser-azure ;;
  *permissions*) echo "{\\"value\\":[{\\"actions\\":[\\"$MAY\\"]}]}" ;;
  *location*) echo swedencentral ;;
  "resource list"*) echo 0 ;;
esac`);
let n = 0;
function run(script: string, env: Record<string, string>) {
  const calls = join(dir, `calls-${++n}`), page = join(dir, `page-${n}`);
  writeFileSync(calls, ""); writeFileSync(page, "");
  const r = spawnSync("bash", ["-e", "-o", "pipefail", "-c", script], { encoding: "utf8", env: { PATH: `${dir}:${process.env.PATH}`, GROUP: job.env.GROUP!, CALLS: calls, GITHUB_STEP_SUMMARY: page, ...env } });
  return { status: r.status, said: r.stdout + r.stderr, calls: readFileSync(calls, "utf8"), page: readFileSync(page, "utf8") };
}
const ID = "00000000-0000-4000-8000-000000000000";
const asked = { ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "https://x.invalid/?a=b", CLIENT: ID, TENANT: ID, SUBSCRIPTION: ID };

describe("the first sign-in to Azure", () => {
  it("runs by hand only, from main, in the environment that asks for an approval, with one permission", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    expect([job.if, job.environment, wf.permissions, job.permissions]).toEqual(["github.ref == 'refs/heads/main'", "azure", {}, { "id-token": "write" }]);
  });

  it("asks Azure to read, never to create, change or delete", () => {
    const words = job.steps.flatMap((s) => [...(s.run ?? "").matchAll(/\baz ([a-z]+(?: [a-z]+)?)/g)].map((m) => m[1]!));
    expect(new Set(words)).toEqual(new Set(["login", "account set", "group list", "group show", "rest", "resource list", "account clear"]));
    expect(step("Where it reaches")).toContain("az rest --method get ");
  });

  it("signs in with the token, which is masked first; an identifier that is missing or something else stops it before that", () => {
    const ok = run(step("Sign in"), asked);
    expect([ok.status, ok.said.trim()]).toEqual([0, "::add-mask::the-token"]);
    expect(ok.calls).toMatch(/^login --service-principal .*--federated-token the-token\naccount set /);
    for (const [name, value] of [["CLIENT", ""], ["TENANT", "not an id"], ["SUBSCRIPTION", `${ID} `]] as const) {
      const r = run(step("Sign in"), { ...asked, [name]: value });
      expect([r.status, r.calls]).toEqual([1, ""]);
      expect(r.said).toContain(`AZURE_${name}_ID is missing`);
    }
  });

  it("is red when it reaches another resource group or none, or may only read this one", () => {
    const good = { REACHES: "purser-azure\\n", MAY: "*" };
    const ok = run(step("Where it reaches"), good);
    expect(ok.status).toBe(0);
    expect(ok.page).toContain("Created by this run: nothing");
    // The group Container Apps makes beside its environment is no place of ours, as in infra/azure/deploy.sh.
    expect(run(step("Where it reaches"), { ...good, REACHES: "ME_purser_purser-azure_swedencentral\\npurser-azure\\n" }).status).toBe(0);
    for (const [env, why] of [[{ REACHES: "other\\npurser-azure\\n" }, "it reaches 2"], [{ REACHES: "" }, "it reaches 0"], [{ REACHES: "other\\n" }, "it reaches 1"], [{ REACHES: "ME_purser_purser-azure_swedencentral\\n" }, "it reaches 0"], [{ REACHES: "other\\nME_x\\npurser-azure\\n" }, "it reaches 2"], [{ MAY: "*/read" }, "Contributor is missing"]] as const) {
      const r = run(step("Where it reaches"), { ...good, ...env });
      expect([r.status, r.page]).toEqual([1, ""]);
      expect(r.said).toContain(why);
    }
  });
});
