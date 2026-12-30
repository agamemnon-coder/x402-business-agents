// The steps of infra/azure/deploy.sh, run for real against stand-ins for Azure's CLI, curl and skopeo (./fakeAzure.cjs), each on a
// world of its own. Used by test/azure-deploy.test.ts and test/azure-parts.test.ts. No network.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll } from "vitest";
import { SECRETS } from "../../cloud/node-host/settings.js";
import { vaultName } from "../../infra/azure/setup/makeSecrets.js";

const dir = mkdtempSync(join(tmpdir(), "purser-azure-deploy-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
for (const tool of ["az", "curl", "skopeo"]) { writeFileSync(join(dir, tool), `#!/bin/bash\nexec "${process.execPath}" "${resolve("test/support/fakeAzure.cjs")}" ${tool} "$@"\n`); chmodSync(join(dir, tool), 0o755); }
const ID = "00000000-0000-4000-8000-000000000000";
export const COMMIT = "c".repeat(40), NAMES = Object.keys(SECRETS).map(vaultName);
export const ADMINS = `serial:1,made-up:${"d".repeat(64)}:companies:2027-01-31`;
export type World = Record<string, unknown> & { app?: { given?: Record<string, { value: unknown }>; revisions: Record<string, { active: boolean; replicas: number; health: string }> }; twoAtOnce?: boolean };
let n = 0;
/** A world, and the steps that are run on it one after the other, as in a job. */
export function rig(world: World, o: { fresh?: true; /** Another copy of the script, beside a list of parts of its own. */ script?: string } = {}) {
  const at = join(dir, `t${++n}`), file = join(at, "world.json"), calls = join(at, "calls"), page = join(at, "page"), output = join(at, "output");
  mkdirSync(at);
  for (const [t, types] of Object.entries({ foundation: ["Microsoft.Storage/storageAccounts"], jobs: ["Microsoft.App/jobs", "Microsoft.App/jobs"], app: ["Microsoft.App/containerApps"] })) writeFileSync(join(at, `${t}.json`), JSON.stringify({ resources: Object.fromEntries([...types.map((type, i) => [`r${i}`, { type }]), ["old", { type: "Not/this", existing: true }]]) }));
  writeFileSync(file, JSON.stringify(world)); writeFileSync(calls, ""); writeFileSync(page, ""); writeFileSync(output, "");
  // parts.bicep as it is compiled: each part a deployment inside it.
  const module = (...types: string[]) => ({ type: "Microsoft.Resources/deployments", properties: { template: { resources: types.map((type) => ({ type })) } } });
  writeFileSync(join(at, "parts.json"), JSON.stringify({ resources: { network: { type: "Not/this", existing: true }, mail: module("Microsoft.ServiceBus/namespaces", "Microsoft.ServiceBus/namespaces/queues", "Microsoft.ServiceBus/namespaces/queues"), monitor: module("Microsoft.Insights/actionGroups"),
    // One with a module inside it, and a piece that is only made when it is asked for.
    auditCopy: { ...module(), properties: { template: { resources: { server: { type: "Microsoft.DBforPostgreSQL/flexibleServers" }, job: module("Microsoft.App/jobs"), lock: { type: "Microsoft.Authorization/locks", condition: "[parameters('lock')]" } } } } } } }));
  // What the steps before it left, with no part on (test/azure-parts.test.ts has those steps themselves).
  if (!o.fresh) {
    mkdirSync(join(at, "azure"));
    writeFileSync(join(at, "azure/on.json"), JSON.stringify({ on: [], values: {} })); writeFileSync(join(at, "azure/made.json"), JSON.stringify({ settings: [], secrets: [] })); writeFileSync(join(at, "azure/foundation.parameters.json"), "{}");
  }
  return {
    run: (step: string, env: Record<string, string> = {}) => {
      const r = spawnSync("bash", [o.script ?? "infra/azure/deploy.sh", step], { encoding: "utf8", env: {
        PATH: `${dir}:${process.env.PATH}`, RUNNER_TEMP: at, GITHUB_STEP_SUMMARY: page, GITHUB_OUTPUT: output, WORLD: file, CALLS: calls, BUNDLE: at, IMAGES: "images", WHAT: "new version", COMMIT, RUN: "12-1", POLL_SECONDS: "0", LOG_TRIES: "8", LOG_QUIET: "2", STOP_WITHIN: "2", HEALTHY_WITHIN: "2",
        ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t", ACTIONS_ID_TOKEN_REQUEST_URL: "https://x.invalid/?a=b", CLIENT: ID, TENANT: ID, SUBSCRIPTION: ID, ADMIN_KEYS: ADMINS, ...env } });
      return { status: r.status, said: r.stdout + r.stderr };
    },
    world: () => JSON.parse(readFileSync(file, "utf8")) as World,
    calls: () => readFileSync(calls, "utf8"),
    /** What a step gave out for the jobs after its own. */
    gave: () => readFileSync(output, "utf8"),
  };
}
export const keys = (version = "v1") => Object.fromEntries(NAMES.map((k) => [k, version]));
export const url = (k: string, v = "v1") => `https://purser-tail123.vault.azure.net/secrets/${k}/${v}`;
/** What must never be in the public log. */
export const SECRETLY = /11111111-2222|99999999-aaaa|vault\.azure\.net|azurecontainerapps/;
export const visible = (said: string): string => said.replace(/::add-mask::.*/g, "");
export const first = { "purser-first-start": [{ name: "purser-first-start-1", properties: { status: "Succeeded" } }] };
export const running = (more: World = {} as World): World => ({ keys: keys(), app: { given: { keyUrls: { value: Object.fromEntries(NAMES.map((k) => [k, url(k)])) } }, revisions: { "purser--r11-1": { active: true, replicas: 1, health: "Healthy" } } }, serves: COMMIT, ...more });
