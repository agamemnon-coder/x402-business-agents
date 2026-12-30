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
  *get-access-token*) echo "$TOKEN" ;;
  *roleAssignments*) echo "$ROLES" ;;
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
// What Azure says about the roles of this identity, and a token of it as Azure makes one.
const CONTRIBUTOR = "b24988ac-6180-42a0-ab88-20f7382dd24c", GIVES = "f58310d9-a9f6-439a-9e8d-f62e7b41a168";
const roles = (...all: [string, (string | null)?][]) => JSON.stringify({ value: all.map(([id, condition = null]) => ({ properties: { roleDefinitionId: `/subscriptions/s/providers/Microsoft.Authorization/roleDefinitions/${id}`, principalId: ID, condition } })) });
const token = (claims: object) => `h.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.s`;
const good = { REACHES: "purser-azure\\n", MAY: "*", TOKEN: token({ oid: ID, name: "~~~???" }), ROLES: roles([CONTRIBUTOR], [GIVES]) };
const asked = { ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "https://x.invalid/?a=b", CLIENT: ID, TENANT: ID, SUBSCRIPTION: ID };

describe("the first sign-in to Azure", () => {
  it("runs by hand only, from main, in the environment that asks for an approval, with one permission", () => {
    expect(Object.keys(wf.on)).toEqual(["workflow_dispatch"]);
    expect([job.if, job.environment, wf.permissions, job.permissions]).toEqual(["github.ref == 'refs/heads/main'", "azure", {}, { "id-token": "write" }]);
  });

  it("asks Azure to read, never to create, change or delete", () => {
    const words = job.steps.flatMap((s) => [...(s.run ?? "").matchAll(/\baz ([a-z]+(?: [a-z][a-z-]*)?)/g)].map((m) => m[1]!));
    expect(new Set(words)).toEqual(new Set(["login", "account set", "group list", "group show", "rest", "account get-access-token", "resource list", "account clear"]));
    const asked = step("Where it reaches").match(/az rest\b.{14}/g)!;
    expect(asked).toEqual(asked.map(() => "az rest --method get "));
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

  it("is red when it may not give roles there, or only some: the foundation would be refused halfway", () => {
    const where = step("Where it reaches"), ok = run(where, good), only = "@Request[Microsoft.Authorization/roleAssignments:PrincipalId] ForAnyOfAnyValues:GuidEquals {x}";
    expect(ok.calls).toContain(`/subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.Authorization/roleAssignments?api-version=2022-04-01&$filter=atScope()%20and%20assignedTo('${ID}')`);
    // The token itself is in no line of the log.
    expect([ok.page.includes("give roles there"), ok.said.includes(good.TOKEN)]).toEqual([true, false]);
    // One without a condition is enough, whatever else is there.
    expect(run(where, { ...good, ROLES: roles([CONTRIBUTOR], [GIVES, only], [GIVES.toUpperCase(), ""]) }).status).toBe(0);
    for (const [env, why] of [
      [{ ROLES: roles([CONTRIBUTOR]) }, "Role Based Access Control Administrator is missing"], [{ ROLES: roles() }, "Role Based Access Control Administrator is missing"],
      [{ ROLES: roles([CONTRIBUTOR], [GIVES, only]) }, "has a condition"],
      [{ TOKEN: "" }, "does not say who this is"], [{ TOKEN: token({ sub: "x" }) }, "does not say who this is"], [{ TOKEN: token({ oid: "') or x" }) }, "does not say who this is"],
      [{ ROLES: "" }, ""], [{ ROLES: "{}" }, ""],
    ] as const) {
      const r = run(where, { ...good, ...env });
      expect([r.status === 0, r.page], why).toEqual([false, ""]);
      expect(r.said).toContain(why);
    }
  });

  it("the page gives the two roles as commands: on the group alone, without a condition, and the one with a condition is taken away by the same name", () => {
    const page = readFileSync("docs/azure.md", "utf8"), part = page.slice(page.indexOf("## To deploy"), page.indexOf("Then in GitHub (Settings"));
    const blocks = [...part.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((b) => b.includes("role assignment"));
    expect(blocks).toHaveLength(2);
    // Run as they stand, with an az that writes down what it is asked.
    const own = mkdtempSync(join(dir, "page-"));
    writeFileSync(join(own, "az"), `#!/bin/bash\n(IFS='|'; echo "$*") >> "${own}/asked"\ncase "$1 $2" in "group show") echo the-group ;; "ad sp") echo the-app ;; esac\n`);
    chmodSync(join(own, "az"), 0o755);
    for (const b of blocks) expect(spawnSync("bash", ["-eo", "pipefail", "-c", b], { env: { PATH: `${own}:${process.env.PATH}` } }).status).toBe(0);
    const to = "|--scope|the-group|--assignee", gives = "Role Based Access Control Administrator";
    expect(readFileSync(join(own, "asked"), "utf8").split("\n").filter((l) => l.startsWith("role"))).toEqual([
      ...["Contributor", gives].map((role) => `role|assignment|create|--role|${role}${to}-object-id|the-app|--assignee-principal-type|ServicePrincipal`),
      `role|assignment|delete|--role|${gives}${to}|the-app`]);
    expect(part).toContain("run **azure-check**");
  });
});
