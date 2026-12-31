// The owner's own steps for the parts of the Azure sandbox (infra/azure/owner.sh), run for real in bash against a stand-in for
// Azure's CLI that keeps a small world in a file. What it prints for AZURE_PARTS_VALUES is asked of infra/azure/deploy.sh. No
// network. Whether Azure does what the stand-in does is known only after the first real use.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PANE_CLIENTS, TAB_CLIENTS } from "../cloud/node-host/azure/teamsToken.js";
import { resourceOf } from "../scripts/teams-package.js";
import { keys, rig, running, type World } from "./support/azureRig.js";

const dir = mkdtempSync(join(tmpdir(), "purser-azure-owner-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const ME = "44444444-4444-4444-8444-444444444444", APP = "55555555-5555-4555-8555-555555555555", SCANNER = "66666666-6666-4666-8666-666666666666", FROM = "20.1.2.3";
interface Azure { secrets: Record<string, string>; open: string[]; rights: string[]; role?: boolean; scanner?: boolean; regions?: string[]; budget?: string; slow?: number; vaults?: number; shutFails?: boolean; group?: boolean; off?: string[]; sizes?: string; own?: Record<string, Record<string, unknown>>; rolesShut?: boolean; kind?: string; apps?: Record<string, { name: string; person?: boolean; proof?: unknown[]; [k: string]: unknown }>; grants?: { id: string; clientId: string; scope: string; consentType: string; resourceId: string }[]; noConsent?: boolean; answerLost?: boolean; stopped?: boolean; host?: string; lacks?: string; functions?: string[]; put?: string; usage?: unknown }
const AZ = String.raw`#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2), file = process.env.WORLD, w = JSON.parse(fs.readFileSync(file, "utf8")), is = (...x) => x.every((y, i) => a[i] === y), of = (k) => a[a.indexOf(k) + 1];
fs.appendFileSync(process.env.CALLS, a.join(" ") + "\n");
const keep = () => fs.writeFileSync(file, JSON.stringify(w)), out = (x) => { if (x && !(a.includes("-o") && of("-o") === "none")) console.log(x); process.exit(0); }, no = (x) => { console.error(x); process.exit(1); };
const vault = "/subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.KeyVault/vaults/purser-tail";
if (is("group", "show") && a.includes("location")) out("swedencentral");
if (is("group", "show")) w.group === false ? no("(ResourceGroupNotFound)") : out("/subscriptions/s/resourceGroups/purser-azure");
if (is("resource", "list")) out((w.functions ?? []).join("\n"));
if (is("cognitiveservices", "usage", "list")) w.usage ? out(JSON.stringify(w.usage)) : no("(SubscriptionNotRegistered) not yet");
if (is("functionapp", "deployment", "source", "config-zip")) { w.put = of("--name") + " " + require("node:child_process").execFileSync("unzip", ["-Z1", of("--src")], { encoding: "utf8" }).trim().split("\n").sort().join(" "); keep(); out(); }
if (is("account", "show")) out(of("--query") === "tenantId" ? "99999999-9999-4999-8999-999999999999" : "s");
if (is("ad", "signed-in-user", "show")) out("${ME}");
if (is("ad", "sp", "list") && a.includes("--filter")) { const k = /appId eq '(.*)'/.exec(of("--filter"))[1]; out(w.apps[k].person ? "person-" + k : ""); }
if (is("policy", "assignment", "list")) out(JSON.stringify(w.regions ? [{ displayName: "Allowed resource deployment regions", id: "/subscriptions/s/x", parameters: { listOfAllowedLocations: { value: w.regions } } }, { displayName: "other", parameters: null }] : []));
if (is("ad", "sp", "list")) out(of("--display-name") === "purser-github" ? "${APP}" : w.scanner ? "${SCANNER}" : "");
if (is("provider", "register")) out();
if (is("provider", "show")) out(w.off?.includes(of("--namespace")) ? "NotRegistered" : "Registered");
if (is("postgres", "flexible-server", "list-skus")) w.sizes ? out(JSON.stringify([{ name: w.sizes }])) : no("(LocationIsOfferRestricted) not here");
if (is("role", "definition", "list", "--custom-role-only", "true")) w.rolesShut ? no("(ServiceUnavailable)") : out(Object.keys(w.own ?? {}).join("\n"));
if (is("rest") && of("--method") === "put" && of("--url").includes("/roleDefinitions/")) { (w.own ??= {})[/roleDefinitions\/([^?]+)/.exec(of("--url"))[1]] = { at: of("--url"), ...JSON.parse(fs.readFileSync(of("--body").slice(1), "utf8")).properties }; keep(); out("made"); }
if (is("role", "definition", "list")) out(w.role ? "r" : "");
if (is("role", "definition", "create")) { w.role = true; keep(); out(); }
if (is("role", "assignment", "list")) out(w.rights.filter((r) => r.startsWith(of("--assignee") + " " + of("--scope")))[0]);
if (is("role", "assignment", "create")) { if (w.slow > 0) { w.slow--; keep(); no("(RoleDefinitionDoesNotExist)"); } const r = of("--assignee-object-id") + " " + of("--scope") + " " + of("--role"); w.rights.push(a.includes("--name") ? r + " " + of("--name") : r); keep(); if (w.answerLost) no("(ServiceUnavailable)"); if (w.stopped) { process.kill(process.ppid, "SIGTERM"); setTimeout(() => out(), 200); return; } out(r); }
if (is("role", "assignment", "delete")) { w.rights = w.rights.filter((r) => !r.endsWith(" " + of("--ids").split("/").at(-1))); keep(); out(); }
// As in the real group since the part vault is on: the vault with the wrapping key stands beside the one with the secrets.
if (is("keyvault", "list")) out([vault.replace("purser-tail", "purser-kek-tail"), ...Array.from({ length: w.vaults ?? 1 }, () => vault)].join("\n"));
if (is("keyvault", "network-rule", "add")) { w.open.push(of("--ip-address")); keep(); out(); }
if (is("keyvault", "network-rule", "remove")) { if (w.shutFails) no("(Conflict)"); w.open = w.open.filter((x) => x !== of("--ip-address")); keep(); out(); }
if (is("rest") && of("--query").endsWith("quotaId")) out(w.kind);
// The directory: registrations by their client id, each with an object of its own.
const apps = (w.apps ??= {}), grants = (w.grants ??= []), idOf = (x) => "77777777-7777-4777-8777-" + String(x).padStart(12, "0"), body = () => JSON.parse(fs.readFileSync(of("--body").slice(1), "utf8"));
if (is("identity", "show")) out("88888888-8888-4888-8888-888888888888");
if (is("ad", "app", "list")) out(Object.keys(apps).filter((k) => of("--filter") === "displayName eq '" + apps[k].name + "'").join("\n"));
if (is("ad", "app", "create")) { const k = idOf(Object.keys(apps).length + 1); apps[k] = { name: of("--display-name"), audience: of("--sign-in-audience"), proof: [] }; keep(); out(k); }
if (is("ad", "app", "show")) out(of("--query") === "id" ? "object-" + of("--id") : apps[of("--id")].api?.oauth2PermissionScopes?.[0]?.id);
if (is("ad", "sp", "show")) out(JSON.stringify({ id: "graph-person", oauth2PermissionScopes: ["openid", "profile", "offline_access", "Mail.Read", "Mail.ReadWrite", "Files.ReadWrite.AppFolder", "Sites.Selected", "User.Read"].filter((v) => v !== w.lacks).map((value) => ({ id: "id-of-" + value, value })) }));
if (is("ad", "sp", "create")) { apps[of("--id")].person = true; keep(); out("person-" + of("--id")); }
if (is("ad", "app", "federated-credential", "list")) out(apps[of("--id")].proof.map((p) => p.name).join("\n"));
if (is("ad", "app", "federated-credential", "create")) { apps[of("--id")].proof.push(JSON.parse(fs.readFileSync(of("--parameters").slice(1), "utf8"))); keep(); out(); }
if (is("rest") && of("--url").includes("containerApps/purser")) out(w.host ?? "purser.made-up.swedencentral.azurecontainerapps.io");
if (is("rest") && of("--url").startsWith("https://graph.microsoft.com/v1.0/")) {
  const path = of("--url").slice("https://graph.microsoft.com/v1.0/".length), method = of("--method");
  if (path.startsWith("applications/object-") && method === "patch") {
    const x = apps[path.slice("applications/object-".length)], b = body();
    if (b.identifierUris && x.api?.requestedAccessTokenVersion !== 2) no("(InvalidIdentifierUri)");
    if (b.api?.preAuthorizedApplications && !x.api?.oauth2PermissionScopes) no("(InvalidPreAuthorized)");
    Object.assign(x, b, b.api ? { api: { ...x.api, ...b.api } } : {}); keep(); out();
  }
  if (path.startsWith("oauth2PermissionGrants?")) out(grants.filter((g) => decodeURIComponent(path).includes("'" + g.clientId + "'"))[0]?.id);
  if (path === "oauth2PermissionGrants" && method === "post") { if (w.noConsent) no("(Authorization_RequestDenied)"); grants.push({ id: "g" + grants.length, ...body() }); keep(); out(); }
  if (path.startsWith("oauth2PermissionGrants/") && method === "patch") { Object.assign(grants.find((g) => path.endsWith("/" + g.id)), body()); keep(); out(); }
}
if (is("rest")) w.budget ? out(w.budget) : no("(404)");
if (a[0] === "keyvault" && a[1] === "secret") {
  if (!w.open.includes("${FROM}")) no("(Forbidden) Client address is not authorized and caller is not a trusted service.\nClient address: ${FROM}\nCaller: appid=x\nInner error: {\nClient address: ${FROM}\nCaller: appid=x}");
  if (!w.rights.some((r) => r.startsWith("${ME} " + vault))) no("(Forbidden) Caller is not authorized to perform action on resource.");
  if (a[2] === "list") out(Object.keys(w.secrets).join("\n"));
  if (a[2] === "show") out(w.secrets[of("--name")]);
  if (a[2] === "set") { w.secrets[of("--name")] = fs.readFileSync(of("--file"), "utf8"); keep(); out(); }
}
no("not a call this stand-in knows: " + a.join(" "));
`;
mkdirSync(join(dir, "bin")); // The server, for the one question that is asked of it: a client for Copilot.
writeFileSync(join(dir, "bin/curl"), `#!${process.execPath}\nconst w = JSON.parse(require("node:fs").readFileSync(process.env.WORLD, "utf8")); if (w.host === "off.example") process.exit(22); console.log(JSON.stringify({ client_id: "client-of-copilot", asked: process.argv.slice(2) }));\n`); chmodSync(join(dir, "bin/curl"), 0o755);
writeFileSync(join(dir, "bin/az"), AZ); chmodSync(join(dir, "bin/az"), 0o755);
let n = 0;
function owner(more: Partial<Azure>, args: string[], typed = "") {
  const at = join(dir, `w${++n}`), world = join(at, "world.json"), calls = join(at, "calls");
  mkdirSync(join(at, "tmp"), { recursive: true }); writeFileSync(world, JSON.stringify({ secrets: {}, open: [], rights: [], ...more })); writeFileSync(calls, "");
  const again = (words: string[], input = "") => {
    const r = spawnSync("bash", ["infra/azure/owner.sh", ...words], { encoding: "utf8", input, env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, WORLD: world, CALLS: calls, TMPDIR: join(at, "tmp"), HOME: at, PURSER_TOOLS: process.cwd(), POLL_SECONDS: "0", OWNER_TRIES: "5" } });
    return { status: r.status, out: r.stdout, said: r.stderr, world: JSON.parse(readFileSync(world, "utf8")) as Azure, calls: readFileSync(calls, "utf8"), left: spawnSync("ls", ["-A", join(at, "tmp")], { encoding: "utf8" }).stdout };
  };
  return { ...again(args, typed), again, at };
}
// In the shape Entra gives one, put together here so that no scanner takes it for a real one.
const SECRET = ["Abc8Q", "made-up-value-of-a-secret-1234567"].join("~");

describe("the owner's steps for Azure's parts", { timeout: 60_000 }, () => {
  it("ready: asks for every kind of service the parts name, and gives the deployment the one small right, also when the role is not known at once", () => {
    const r = owner({ slow: 2 }, ["ready"]);
    expect([r.status, r.said]).toEqual([0, expect.stringContaining("nothing else on the subscription")]);
    const kinds = new Set([...r.calls.matchAll(/provider register --namespace Microsoft\.(\w+)/g)].map((m) => m[1]!)), list = JSON.parse(readFileSync("infra/azure/parts.json", "utf8")) as { parts: { providers?: string[] }[] };
    expect(list.parts.flatMap((p) => p.providers ?? []).filter((k) => !kinds.has(k))).toEqual([]);
    expect([...kinds].sort()).toEqual(/for p in ([\w ]+); do az provider register/.exec(readFileSync("docs/azure.md", "utf8"))![1]!.split(" ").sort());
    expect(r.world.rights).toEqual([`${APP} /subscriptions/s Purser mail scanner`]);
    expect(JSON.parse(/--role-definition (\{.*\})/.exec(r.calls)![1]!)).toMatchObject({ Actions: ["Microsoft.Security/datascanners/read", "Microsoft.Security/datascanners/write"], AssignableScopes: ["/subscriptions/s"] });
    // And the role with which the server adds to the files of auditCopy, for this group alone, under the number its template has.
    const id = /^param addsRole string = '([^']+)'/m.exec(readFileSync("infra/azure/services/auditCopy-files.bicep", "utf8"))![1]!, blobs = "Microsoft.Storage/storageAccounts/blobServices/containers";
    expect(r.world.own).toEqual({ [id]: { at: `https://management.azure.com/subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.Authorization/roleDefinitions/${id}?api-version=2022-04-01`, roleName: "Purser audit copy", type: "CustomRole", description: expect.any(String) as string,
      assignableScopes: ["/subscriptions/s/resourceGroups/purser-azure"], permissions: [{ actions: [`${blobs}/read`], notActions: [], dataActions: [`${blobs}/blobs/read`, `${blobs}/blobs/add/action`], notDataActions: [] }] } });
    // Once more changes nothing.
    const twice = r.again(["ready"]);
    expect([twice.status, twice.world.rights.length, (twice.calls.match(/role definition create/g) ?? []).length]).toEqual([0, 1, 1]);
  });

  it("look: only asks, and says what the subscription is refused", () => {
    const good = owner({ kind: "Sponsored_2016-01-01", sizes: "Standard_B1ms" }, ["look"]), bad = owner({ off: ["Microsoft.DBforPostgreSQL"], sizes: "Standard_B2s_v2" }, ["look"]), closed = owner({}, ["look"]);
    expect([good, bad, closed].map((r) => r.status)).toEqual([0, 0, 0]);
    expect(good.said).toMatch(/Sponsored_2016-01-01\nKinds of service: all on\nRegions: .*\nFiles for auditCopy: their role is not there yet \(bash owner\.sh ready\)\n.*Standard_B1ms is offered in swedencentral\. Azure may still have none left/);
    expect(bad.said).toMatch(/not on yet: DBforPostgreSQL .*\nRegions: .*\n.*\n.*is NOT offered[^\n]*Leave auditCopy in its files/); expect(closed.said).toContain("LocationIsOfferRestricted");
    const ready = owner({}, ["ready"]);
    expect(ready.again(["look"]).said).toContain("Files for auditCopy: their role is there\n");
    expect(owner({ rolesShut: true }, ["look"])).toMatchObject({ status: 0, said: expect.stringContaining("Azure did not say whether their role is there. (ServiceUnavailable)") as string });
    expect(good.calls + bad.calls + closed.calls).not.toMatch(/create|register|add|set|delete/);
  });

  it("a secret goes from the keyboard to the vault: never printed, never an argument, and the vault and the right are as they were", () => {
    const r = owner({}, ["secret", "m365-client-secret"], `  ${SECRET}\n`);
    expect([r.status, r.world.secrets]).toEqual([0, { "m365-client-secret": SECRET }]);
    expect(r.out + r.said + r.calls).not.toContain(SECRET);
    expect([r.world.open, r.world.rights, r.left]).toEqual([[], [], ""]);
  });

  it("an answer that never came, or a stop in the middle, leaves no right on the vault behind", () => {
    for (const more of [{ answerLost: true }, { stopped: true }]) {
      const r = owner(more, ["word"]);
      expect([r.status === 0, r.world.rights, r.world.open, r.world.secrets, r.left]).toEqual([false, [], [], {}, ""]);
      expect(r.calls).toMatch(/role assignment create --name [0-9a-f-]{36} /);
    }
    // One that was there before is somebody's own, and stays.
    const mine = `${ME} /subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.KeyVault/vaults/purser-tail Key Vault Secrets Officer`;
    expect(owner({ rights: [mine] }, ["word"]).world.rights).toEqual([mine]);
  });

  it("what is no secret is refused before the vault is opened: an id, something short, a name that is none, one that is made here", () => {
    for (const [name, typed] of [["m365-client-secret", ME], ["m365-client-secret", "short"], ["session-secret", SECRET], ["", SECRET], ["azure-events-state", SECRET]] as const) {
      const r = owner({}, ["secret", name], `${typed}\n`);
      expect([name, r.status, r.world.secrets, r.calls.includes("network-rule")]).toEqual([name, 1, {}, false]);
      expect(r.said).toContain("STOPPED");
    }
  });

  it("the word for events is made once, and only its digest is ever shown", () => {
    const r = owner({}, ["word"]), made = r.world.secrets["azure-events-state"]!;
    expect([r.status, Buffer.from(made, "base64").length]).toEqual([0, 32]);
    expect(r.out + r.said + r.calls).not.toContain(made);
    expect(r.again(["word"]).world.secrets["azure-events-state"]).toBe(made);
    const v = r.again(["values"], "owner@example.test\n\n\n");
    expect((JSON.parse(v.out) as { events: unknown }).events).toEqual({ stateDigests: [createHash("sha256").update(made).digest("hex")] });
    expect(v.out + v.said).not.toContain(made);
    expect([v.world.open, v.world.rights, v.left]).toEqual([[], [], ""]);
  });

  it("the values it prints are taken by the deployment, before and after the scanner is there, and keep the budget's first day", () => {
    const parts = "vault monitor mail shield fraudlab auditCopy evidence", ask = (out: string) => rig(running({ environment: true, keys: { ...keys(), "fraud-lab-key": "v1" } } as unknown as World), { fresh: true }).run("parts_same", { PARTS: parts, PARTS_VALUES: out, SHOWN: "x" }).said;
    const early = owner({}, ["values"], "owner@example.test\n\n\n"), late = owner({ scanner: true, budget: "2026-12-01T00:00:00Z" }, ["values"], "owner@example.test\nproef fraud-lab bakery\n250\n");
    expect(JSON.parse(early.out)).toMatchObject({ companies: ["proef", "fraud-lab"], monitor: { tell: "owner@example.test", budgetAMonth: 300, budgetFrom: expect.stringMatching(/^20\d\d-\d\d-01$/) }, mail: { droppers: [ME] }, evidence: { administrator: ME } });
    expect(JSON.parse(late.out)).toMatchObject({ companies: ["proef", "fraud-lab", "bakery"], monitor: { budgetAMonth: 250, budgetFrom: "2026-12-01" }, mail: { droppers: [ME] } });
    expect(late.out).not.toContain(SCANNER);
    for (const v of [early, late]) { expect(v.status).toBe(0); expect(ask(v.out)).not.toMatch(/is not right/); }
    expect(ask(early.out.replace("300", "\"x\""))).toMatch(/is not right/);
  });

  it("register: Outlook gets the six rights a person gives and no more, Teams none; both prove themselves with the server's identity; a second time changes nothing", () => {
    const r = owner({}, ["register", "m365"]), id = Object.keys(r.world.apps!)[0]!, host = "https://purser.made-up.swedencentral.azurecontainerapps.io";
    expect([r.status, r.said]).toEqual([0, expect.stringContaining("without a secret")]);
    const web = (back: string) => ({ redirectUris: [`${host}${back}`], implicitGrantSettings: { enableAccessTokenIssuance: false, enableIdTokenIssuance: false } });
    const proof = [{ name: "purser-server", issuer: "https://login.microsoftonline.com/99999999-9999-4999-8999-999999999999/v2.0", subject: "88888888-8888-4888-8888-888888888888", audiences: ["api://AzureADTokenExchange"] }];
    expect(r.world.apps![id]).toMatchObject({ name: "Purser", audience: "AzureADMyOrg", person: true, isFallbackPublicClient: false, web: web("/v1/m365/callback"), proof });
    // What the page of the part names, word for word.
    const named = [.../\*\*Delegated permissions\*\*: ([\s\S]*?)\. Remove/.exec(readFileSync("infra/azure/services/m365.md", "utf8"))![1]!.matchAll(/`([\w.]+)`/g)].map((m) => m[1]!);
    expect((r.world.apps![id]!.requiredResourceAccess as { resourceAccess: { id: string; type: string }[] }[]).map((x) => x.resourceAccess)).toEqual([expect.arrayContaining(named.map((v) => ({ id: `id-of-${v}`, type: "Scope" })))]);
    expect((r.world.apps![id]!.requiredResourceAccess as { resourceAccess: unknown[] }[])[0]!.resourceAccess).toHaveLength(named.length);
    expect(r.world.grants).toEqual([{ id: "g0", clientId: `person-${id}`, consentType: "AllPrincipals", resourceId: "graph-person", scope: named.join(" ") }]);
    const twice = r.again(["register", "m365"]); expect([twice.status, twice.world.apps, twice.world.grants]).toEqual([0, r.world.apps, r.world.grants]);

    const t = r.again(["register", "teams"]), [, teams] = Object.keys(t.world.apps!) as [string, string], x = t.world.apps![teams]!, scope = (x.api as { oauth2PermissionScopes: { id: string }[] }).oauth2PermissionScopes[0]!.id;
    expect(t.status).toBe(0); expect(scope).toMatch(/^[0-9a-f-]{36}$/);
    expect(x).toMatchObject({ name: "Purser for Teams", requiredResourceAccess: [], web: web("/v1/teams/callback"), proof, identifierUris: [resourceOf(host.slice(8), teams, true)], api: { requestedAccessTokenVersion: 2, oauth2PermissionScopes: [{ value: "access_as_user", isEnabled: true }] } });
    const teamsPage = readFileSync("infra/azure/services/teams.md", "utf8"), who = (x.api as { preAuthorizedApplications: { appId: string; delegatedPermissionIds: string[] }[] }).preAuthorizedApplications;
    // The programs the server takes a token from, each of them and no other.
    expect(who.map((w) => w.appId).sort()).toEqual([...new Set([...TAB_CLIENTS, ...PANE_CLIENTS])].sort());
    expect(who.map((w) => [teamsPage.includes(w.appId), w.delegatedPermissionIds])).toEqual(who.map(() => [true, [scope]]));
    expect(r.again(["register", "teams"]).world.apps).toEqual(t.world.apps);
    // Both go into the values, and the deployment takes them.
    const v = r.again(["values"], "owner@example.test\n\n\n"), told = JSON.parse(v.out) as Record<string, unknown>;
    expect(told).toMatchObject({ m365: { directory: "99999999-9999-4999-8999-999999999999", clientId: id, proof: "identity" }, teams: { clientId: teams, proof: "identity", messages: true } });
    const said = rig(running({ environment: true, keys: keys() } as unknown as World), { fresh: true }).run("parts_same", { PARTS: "m365 teams", PARTS_VALUES: v.out, SHOWN: "x" }).said;
    expect(said).not.toMatch(/is not right|was not given/);
  });

  it("register: no address, a permission Graph does not know, two of one name, or no consent: said, and nothing is guessed", () => {
    expect(owner({ host: "" }, ["register", "m365"])).toMatchObject({ status: 1, said: expect.stringContaining("no address yet") });
    expect(owner({ lacks: "Sites.Selected" }, ["register", "m365"])).toMatchObject({ status: 1, said: expect.stringContaining("does not know one of the permissions") });
    expect(owner({ apps: { a: { name: "Purser", proof: [] }, b: { name: "Purser", proof: [] } } }, ["register", "m365"])).toMatchObject({ status: 1, said: expect.stringContaining("more than one registration") });
    expect(owner({ noConsent: true }, ["register", "m365"])).toMatchObject({ status: 0, said: expect.stringContaining("Grant admin consent") });
    expect(owner({}, ["register", "x"])).toMatchObject({ status: 1, calls: "" });
  });

  it("look: says whether the region is one that Microsoft allows this subscription", () => {
    expect(owner({ regions: ["francecentral", "swedencentral"] }, ["look"]).said).toContain("Regions: swedencentral is allowed (all: francecentral swedencentral)\n");
    expect(owner({ regions: ["francecentral", "polandcentral"] }, ["look"]).said).toContain("Regions: swedencentral is NOT among the allowed ones: francecentral polandcentral\n");
    expect(owner({}, ["look"]).said).toContain("Regions: no rule of this subscription names any\n");
  });
  it("look: names the models that stay in the EU and that the subscription may have, and no other", () => {
    const usage = [["OpenAI.DataZoneStandard.made-up-1", 30], ["OpenAI.Standard.made-up-2", 1], ["OpenAI.GlobalStandard.made-up-3", 900], ["OpenAI.DataZoneStandard.made-up-4", 0], ["AIServices.S0", 5]].map(([value, limit]) => ({ name: { value }, currentValue: 0, limit }));
    expect(owner({ sizes: "Standard_B1ms", usage }, ["look"]).said).toContain("Models for readers, inside the EU: made-up-1 (DataZoneStandard), made-up-2 (Standard)\n");
    expect(owner({ sizes: "Standard_B1ms", usage: usage.slice(2) }, ["look"]).said).toContain("none that this subscription may have. Leave readers off");
    expect(owner({ sizes: "Standard_B1ms" }, ["look"])).toMatchObject({ status: 0, said: expect.stringContaining("Models for readers: Azure did not say. (SubscriptionNotRegistered)") });
  });

  it("package: the real makers, with the server's name and the registration's id; Teams and Copilot are files to download, events goes on its function", () => {
    const host = "purser.made-up.swedencentral.azurecontainerapps.io", r = owner({ functions: ["purser-events-tail"] }, ["register", "teams"]), app = Object.keys(r.world.apps!)[0]!;
    const teams = r.again(["package", "teams"]); expect([teams.status, teams.said]).toEqual([0, expect.stringContaining(`api://${host}/botid-${app}`)]);
    const files = (zip: string) => spawnSync("unzip", ["-Z1", join(r.at, zip)], { encoding: "utf8" }).stdout.trim().split("\n");
    expect(files("purser-teams.zip")).toContain("manifest.json");
    const form = r.again(["register", "copilot"]), filled = Object.fromEntries(form.out.split("\n").flatMap((l) => { const m = /^ {2}(\S.*?) {2,}(\S.*)$/.exec(l); return m ? [[m[1]!, m[2]!]] : []; }));
    expect([form.status, filled]).toEqual([0, expect.objectContaining({ "Base URL": `https://${host}/mcp`, "Client ID": "client-of-copilot", "Authorization endpoint": `https://${host}/oauth/authorize`, "Token endpoint": `https://${host}/oauth/token`, "Refresh endpoint": `https://${host}/oauth/token`, "Enable PKCE": "on" })]);
    // Field for field what the page of the part says.
    const page = readFileSync("infra/azure/services/copilot.md", "utf8");
    for (const f of ["Registration name", "Base URL", "Restrict usage by org", "Restrict usage by app", "Client ID", "Authorization endpoint", "Scope", "Enable PKCE"]) { expect(form.out).toContain(`  ${f} `); expect(page).toContain(`| ${f}`); }
    const copilot = r.again(["package", "copilot", "MDAwMDAwMDAtMDAwMC00MDAwLTgwMDAtMDAwMDAwMDAwMDAw"]); expect(copilot.status, copilot.said).toBe(0); expect(files("purser-copilot.zip")).toContain("manifest.json");
    const events = r.again(["package", "events"]); expect(events.status, events.said).toBe(0);
    expect(events.world.put).toMatch(/^purser-events-tail .*events\.cjs host\.json lifecycle\/ lifecycle\/function\.json mail\/ mail\/function\.json package\.json$/);
  });

  it("package: not registered, no function, no id, or a server that gives no client: said, and nothing is made", () => {
    expect(owner({}, ["package", "teams"])).toMatchObject({ status: 1, said: expect.stringContaining("bash owner.sh register teams") });
    for (const functions of [[], ["purser-events-a", "purser-events-b"]]) expect(owner({ functions }, ["package", "events"])).toMatchObject({ status: 1, said: expect.stringContaining("not exactly one function") });
    for (const id of ["", "short"]) expect(owner({}, ["package", "copilot", id])).toMatchObject({ status: 1, calls: "" });
    expect(owner({ host: "off.example" }, ["register", "copilot"])).toMatchObject({ status: 1, out: "", said: expect.stringContaining("gave no client") });
    expect(owner({}, ["package", "x"])).toMatchObject({ status: 1, calls: "" }); expect(owner({}, ["package", "teams", "everything"])).toMatchObject({ status: 1, calls: "" });
  });

  it("stops, and says so, without the group, with no vault or two, and with an address that is none; and says when it could not shut the vault", () => {
    expect(owner({ group: false }, ["ready"])).toMatchObject({ status: 1, said: expect.stringContaining("there is no group") });
    for (const vaults of [0, 2]) expect(owner({ vaults }, ["word"])).toMatchObject({ status: 1, said: expect.stringContaining("not exactly one vault for the secrets") });
    expect(owner({}, ["values"], "nobody\n")).toMatchObject({ status: 1, out: "" });
    expect(owner({ shutFails: true }, ["word"]).said).toContain(`may still let ${FROM} in`);
    expect(owner({}, [])).toMatchObject({ status: 2, calls: "", said: expect.stringContaining("bash owner.sh ready") });
  });
});
