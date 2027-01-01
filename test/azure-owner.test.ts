// The owner's own steps for the parts of the Azure sandbox (infra/azure/owner.sh), run for real in bash against a stand-in for
// Azure's CLI that keeps a small world in a file. What it prints for AZURE_PARTS_VALUES is asked of infra/azure/deploy.sh. No
// network. Whether Azure does what the stand-in does is known only after the first real use.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { PANE_CLIENTS, TAB_CLIENTS } from "../cloud/node-host/azure/teamsToken.js";
import { resourceOf } from "../scripts/teams-package.js";
import { tooDear } from "../src/azure/openai.js";
import { azureSettings } from "../src/azure/settings.js";
import { KEY_CLAUDE_READS, KEY_COMPANY_MICROS } from "../cloud/src/pilotReads.js";
import { keys, rig, running, type World } from "./support/azureRig.js";

const dir = mkdtempSync(join(tmpdir(), "purser-azure-owner-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
const ME = "44444444-4444-4444-8444-444444444444", APP = "55555555-5555-4555-8555-555555555555", SCANNER = "66666666-6666-4666-8666-666666666666", FROM = "20.1.2.3";
interface Azure { rules?: string; stuck?: boolean; broken?: number; looked?: number; contacts?: object[]; plans?: Record<string, string>; whatIf?: boolean; given?: Record<string, string>; mute?: boolean; secrets: Record<string, string>; open: string[]; rights: string[]; role?: boolean; scanner?: boolean; regions?: string[]; budget?: string; slow?: number; vaults?: number; shutFails?: boolean; group?: boolean; off?: string[]; sizes?: string; own?: Record<string, Record<string, unknown>>; rolesShut?: boolean; kind?: string; apps?: Record<string, { name: string; person?: boolean; proof?: unknown[]; [k: string]: unknown }>; grants?: { id: string; clientId: string; scope: string; consentType: string; resourceId: string }[]; noConsent?: boolean; answerLost?: boolean; stopped?: boolean; host?: string; lacks?: string; functions?: string[]; put?: string; usage?: unknown; models?: unknown; prices?: unknown[][]; cut?: boolean; bot?: string; readersOpen?: string[]; busy?: number; tell?: string; dropFrom?: string[]; restDown?: string;
  env?: Record<string, string>; labEnv?: Record<string, string>; wraps?: string[]; amount?: number; lab?: Record<string, unknown>; box?: Record<string, unknown>; keyIs?: string; evalStops?: boolean; evalFails?: boolean; deaf?: boolean; asked?: string; restarted?: number; stays?: boolean; load?: { test?: string[]; runs?: object[]; state?: string; lost?: boolean; twice?: boolean; pays?: boolean; stopAt?: number; looked?: number; plan?: number }; breakAt?: number; calls?: number; costs?: object; noUsd?: boolean }
const AZ = String.raw`#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2), file = process.env.WORLD, w = JSON.parse(fs.readFileSync(file, "utf8")), is = (...x) => x.every((y, i) => a[i] === y), of = (k) => a[a.indexOf(k) + 1];
fs.appendFileSync(process.env.CALLS, a.join(" ") + "\n");
const keep = () => fs.writeFileSync(file, JSON.stringify(w)), out = (x) => { if (x && !(a.includes("-o") && of("-o") === "none")) console.log(x); process.exit(0); }, no = (x) => { console.error(x); process.exit(1); };
// One call in the middle that fails without a word, as the real one can.
if (w.breakAt) { w.calls = (w.calls ?? 0) + 1; keep(); if (w.calls === w.breakAt) process.exit(1); }
if (is("rest") && of("--url").includes("Microsoft.CostManagement/query")) { const q = JSON.parse(fs.readFileSync(of("--body").slice(1), "utf8")); if (!w.costs || (w.noUsd && q.dataset.aggregation.sum.name === "CostUSD")) no("(BadRequest) CostUSD 99999999-9999-4999-8999-999999999999"); out(JSON.stringify({ properties: { columns: [{ name: q.dataset.aggregation.sum.name }, { name: "ServiceName" }, { name: "Currency" }], rows: w.costs.map(([c, n]) => [c, n, w.noUsd ? "EUR" : "USD"]) } })); }
const vault = "/subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.KeyVault/vaults/purser-tail";
if (is("group", "show") && a.includes("location")) out("swedencentral");
if (is("group", "show")) w.group === false ? no("(ResourceGroupNotFound)") : out("/subscriptions/s/resourceGroups/purser-azure");
if (is("resource", "list") && of("--resource-type") === "Microsoft.LoadTestService/loadTests") out(w.load ? "purser-load" : "");
if (is("resource", "list") && of("--resource-type") === "Microsoft.BotService/botServices") out(w.bot);
if (is("resource", "list")) out((w.functions ?? []).join("\n"));
if (is("cognitiveservices", "usage", "list")) w.usage ? out(JSON.stringify(w.usage)) : no("(SubscriptionNotRegistered) not yet");
if (is("cognitiveservices", "model", "list")) w.models ? out(JSON.stringify(w.models)) : no("(SubscriptionNotRegistered) not yet");
if (is("cognitiveservices", "account", "deployment", "list")) out("DataZoneStandard");
if (is("cognitiveservices", "account", "network-rule")) {
  const who = of("--name") + " " + (a.includes("--ip-address") ? of("--ip-address") : ""), open = (w.readersOpen ??= []);
  if (a[3] === "list") out(open.filter((x) => x.startsWith(who)).map((x) => x.split(" ")[1]).join("\n"));
  if (a[3] === "add") { if (w.busy > 0) { w.busy--; keep(); no("(AnotherOperationInProgress)"); } open.push(who); keep(); out(); }
  if (a[3] === "remove") { if (w.shutFails) no("(Conflict)"); w.readersOpen = open.filter((x) => x !== who); keep(); out(); }
}
if (is("extension", "add")) out();
if (is("containerapp", "revision", "list")) out("purser--r11-1");
if (is("containerapp", "revision", "restart")) { w.restarted = (w.restarted ?? 0) + 1; w.away = w.stays ? 0 : 3; keep(); out(); }
if (is("load") && !w.rights.some((r) => r.startsWith("${ME} ") && r.includes("/loadTests/purser-load "))) no("(Forbidden) no right on the data of this resource");
if (is("load", "test-run", "list")) w.load.test ? out(JSON.stringify(w.load.runs ?? [])) : no("ERROR: (TestNotFound) Not Found");
if (is("load", "test", "show")) w.load.test ? out() : no("ERROR: (TestNotFound) Not Found");
if (is("load", "test", "create") || is("load", "test", "update")) { w.load.test = a.slice(a.indexOf("--env") + 1, a.lastIndexOf("-o")); w.load.plan = fs.readFileSync(of("--test-plan"), "utf8").length; keep(); out(); }
if (is("load", "test-run", "create")) { w.load.state = "EXECUTING"; w.load.run = Object.fromEntries(w.load.test.map((x) => x.split(/=(.*)/s).slice(0, 2))); w.load.looked = 0; keep(); out(); }
if (is("load", "test-run", "show")) { w.load.looked++; if (w.load.stopAt === w.load.looked) { const of_ = (p) => fs.readFileSync("/proc/" + p + "/stat", "utf8").split(") ")[1].split(" ")[1], ours = (p) => fs.readFileSync("/proc/" + p + "/cmdline", "utf8").includes("infra/azure/owner.sh"); let p = process.ppid; while (ours(of_(p))) p = of_(p); process.kill(Number(p), "SIGHUP"); } if (w.load.looked > 12) w.load.state = "DONE"; keep(); out(w.load.state); }
if (is("load", "test-run", "stop")) { w.load.state = "CANCELLED"; keep(); out(); }
if (is("account", "get-access-token")) out("made-up-token");
if (is("monitor", "action-group", "show")) w.tell ? out(w.tell) : no("ERROR: (ResourceNotFound)");
if (is("storage", "account", "list")) out(JSON.stringify(w.dropFrom ?? []));
if (is("functionapp", "deployment", "source", "config-zip")) { w.put = of("--name") + " " + require("node:child_process").execFileSync("unzip", ["-Z1", of("--src")], { encoding: "utf8" }).trim().split("\n").sort().join(" "); keep(); out(); }
if (is("account", "show")) out(of("--query") === "tenantId" ? "99999999-9999-4999-8999-999999999999" : "s");
if (is("ad", "signed-in-user", "show")) out("${ME}");
if (is("ad", "sp", "list") && a.includes("--filter")) { const k = /appId eq '(.*)'/.exec(of("--filter"))[1]; out(w.apps[k].person ? "person-" + k : ""); }
// Microsoft's own security (owner.sh defence): the rules of Policy on the group, the plans of Defender, and the one template that only the owner applies.
if (is("policy", "assignment", "show")) w.rules ? out(w.rules) : no("(PolicyAssignmentNotFound)");
if (is("policy", "assignment", "delete")) { if (w.stuck) no("(AuthorizationFailed)"); w.rules = ""; keep(); out(); }
if (is("policy", "state", "summarize")) w.broken === undefined ? no("(ServiceUnavailable)") : out(JSON.stringify({ results: { nonCompliantResources: w.broken, resourceDetails: w.looked === 0 ? [] : [{ complianceState: "compliant", count: 12 }] } }));
if (is("security", "contact", "list")) out(JSON.stringify(w.contacts ?? []));
if (is("security", "pricing", "create")) { (w.plans ??= {})[of("--name")] = of("--tier"); keep(); out(); }
if (is("deployment", "sub", "what-if")) w.whatIf === false ? no("(AuthorizationFailed)") : out("Resource changes: 9 to create.");
if (is("deployment", "sub", "create")) { if (!fs.existsSync(of("--template-file"))) no("no such template"); w.given = Object.fromEntries(a.slice(a.indexOf("--parameters") + 1, a.indexOf("-o")).map((x) => x.split("="))); w.rules = w.given.refuses; w.plans = { Arm: "standard", KeyVaults: "standard", Containers: "standard" }; keep(); out(); }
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
const gone = () => no('ERROR: Not Found({"error":{"code":"ResourceNotFound","message":"made up"}})'), job = (env) => JSON.stringify({ properties: { template: { containers: [{ env: Object.entries(env).map(([name, value]) => ({ name, value })) }] } } });
if (is("rest") && w.restDown && of("--url").includes(w.restDown)) no('ERROR: Too Many Requests({"error":{"code":"TooManyRequests","message":"request 404"}})');
if (is("rest") && of("--url").includes("containerApps/purser") && !a.includes("--query")) w.env ? out(job(w.env)) : gone();
if (is("rest") && of("--url").includes("jobs/purser-fraud-lab")) w.labEnv ? out(job(w.labEnv)) : gone();
if (is("rest") && of("--url").includes("/vaults/purser-kek-tail/keys")) out(JSON.stringify(w.wraps ?? ["settings-1"]));
if (is("rest") && of("--url").includes("/budgets/")) w.budget ? out(JSON.stringify({ properties: { amount: w.amount ?? 300, timePeriod: { startDate: w.budget } } })) : gone();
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
if (is("rest")) no("not an address this stand-in knows: " + of("--url"));
if (a[0] === "keyvault" && a[1] === "secret") {
  // The real vault says to somebody without a right only that, and not which address asked (1 January 2027).
  if (!w.rights.some((r) => r.startsWith("${ME} " + vault)) || w.mute) no("(Forbidden) Caller is not authorized to perform action on resource.");
  if (!w.open.includes("${FROM}")) no("(Forbidden) Client address is not authorized and caller is not a trusted service.\nClient address: ${FROM}\nCaller: appid=x\nInner error: {\nClient address: ${FROM}\nCaller: appid=x}");
  if (a[2] === "list") out(Object.keys(w.secrets).join("\n"));
  if (a[2] === "show") out(w.secrets[of("--name")]);
  if (a[2] === "set") { w.secrets[of("--name")] = fs.readFileSync(of("--file"), "utf8"); keep(); out(); }
}
no("not a call this stand-in knows: " + a.join(" "));
`;
mkdirSync(join(dir, "bin")); // The server, for the one question that is asked of it: a client for Copilot.
writeFileSync(join(dir, "bin/curl"), String.raw`#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2), w = JSON.parse(fs.readFileSync(process.env.WORLD, "utf8")), url = a.find((x) => x.startsWith("https://")) ?? "", say = (x) => { console.log(JSON.stringify(x)); process.exit(0); };
fs.appendFileSync(process.env.CALLS, "curl " + a.join(" ") + "\n");
const from = a[a.indexOf("-H") + 1] ?? "", word = from.startsWith("@") ? fs.readFileSync(from.slice(1), "utf8").trim() : "";
if (w.host === "off.example") process.exit(22);
// Microsoft's price list, in pages; its link to the next page names the port, as the real one does.
if (url.startsWith("https://prices.azure.com/")) { const n = Number(/skip=(\d+)/.exec(url)?.[1] ?? 0); if (!w.prices || (w.cut && n)) process.exit(22); say({ Items: w.prices[n], ...(n + 1 < w.prices.length ? { NextPageLink: "https://prices.azure.com:443/api/retail/prices?$filter=x&$skip=" + (n + 1) } : {}) }); }
// The server while a load is on: each time somebody looks, more of the invoices are in; and it is away for some looks after it was started again.
if (/\/-\/ready$/.test(url)) { if (w.away > 0) { w.away--; fs.writeFileSync(process.env.WORLD, JSON.stringify(w)); process.exit(22); } process.exit(0); }
if (/\/v1\/engine\/invoices$/.test(url)) {
  if (word !== "authorization: Bearer " + w.keyIs || w.away > 0) process.exit(22);
  const many = Number(w.load.run.LOAD_INVOICES), n = w.load.state === "DONE" ? many : Math.min(many, (w.load.looked ?? 0) * 40), no = (i) => "LOAD-" + w.load.run.LOAD_RUN + "-" + String(i).padStart(4, "0");
  const items = [{ invoice_no: "LOAD-another1-0001", status: "ready" }, { invoice_no: null, status: "needs_review" }, ...Array.from({ length: n }, (_x, i) => ({ invoice_no: no(i + 1), status: "needs_vendor" }))].filter((x) => !w.load.lost || x.invoice_no !== no(7));
  if (w.load.twice) items.push({ invoice_no: no(3), status: "needs_review" }); if (w.load.pays) items.find((x) => x.invoice_no === no(1)).status = "paid";
  say({ items });
}
if (/\/v1\/(me|sandbox)$/.test(url)) { if (word !== "authorization: Bearer " + w.keyIs) process.exit(22); say(url.endsWith("/me") ? { tenant: { slug: "fraud-lab" }, kind: "key", scopes: ["read", "admin"], own_invoices: "open", ...w.lab } : { sandbox: true, pilot: false, invoices: { quota: 700 }, ...w.box }); }
if (/\.azure\.com\/(openai\/v1\/models|documentintelligence\/info)/.test(url)) { const name = new URL(url).hostname.split(".")[0]; if (w.deaf || word !== "authorization: Bearer made-up-token" || !(w.readersOpen ?? []).includes(name + " ${FROM}") || !w.rights.some((r) => r.includes("/accounts/" + name + " "))) process.exit(22); process.exit(0); }
console.log(JSON.stringify({ client_id: "client-of-copilot", asked: a }));
`); chmodSync(join(dir, "bin/curl"), 0o755);
// The readers' evaluation asks Azure and costs money: here that one call is a stand-in, which looks whether it could reach both. All else is the real program.
writeFileSync(join(dir, "bin/npx"), String.raw`#!${process.execPath}
const fs = require("node:fs"), a = process.argv.slice(2);
if (!a.includes("--yes")) process.exit(require("node:child_process").spawnSync(${JSON.stringify(join(process.cwd(), "node_modules/.bin/tsx"))}, a.slice(1), { stdio: "inherit" }).status ?? 1);
const w = JSON.parse(fs.readFileSync(process.env.WORLD, "utf8")); w.asked = a.join(" ") + " | " + (w.readersOpen ?? []).length + " open, " + w.rights.length + " rights"; fs.writeFileSync(process.env.WORLD, JSON.stringify(w));
const stat = (p) => fs.readFileSync("/proc/" + p + "/stat", "utf8").split(") ")[1].split(" ")[1], named = (p) => fs.readFileSync("/proc/" + p + "/cmdline", "utf8").includes("infra/azure/owner.sh");
if (w.evalStops) { let p = process.ppid; while (named(stat(p))) p = stat(p); process.kill(Number(p), "SIGHUP"); setTimeout(() => process.exit(1), 200); }
else if (w.evalFails) process.exit(2); else fs.writeFileSync({ Ask: "docs/evals/azure-ask.json", Readers: "docs/evals/azure-readers.json", Scans: "docs/evals/azure-scans.json", Agents: "docs/evals/azure-agents.json" }[/azure(\w+)Eval/.exec(a[1])[1]], '{"made":"up"}');
`); chmodSync(join(dir, "bin/npx"), 0o755);
writeFileSync(join(dir, "bin/az"), AZ); chmodSync(join(dir, "bin/az"), 0o755);
let n = 0;
function owner(more: Partial<Azure>, args: string[], typed = "", tools = process.cwd()) {
  const at = join(dir, `w${++n}`), world = join(at, "world.json"), calls = join(at, "calls");
  mkdirSync(join(at, "tmp"), { recursive: true }); writeFileSync(world, JSON.stringify({ secrets: {}, open: [], rights: [], ...more })); writeFileSync(calls, "");
  const again = (words: string[], input = "") => {
    const r = spawnSync("bash", ["infra/azure/owner.sh", ...words], { encoding: "utf8", input, env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, WORLD: world, CALLS: calls, TMPDIR: join(at, "tmp"), HOME: at, PURSER_TOOLS: tools, POLL_SECONDS: "0", OWNER_TRIES: "5" } });
    return { status: r.status, out: r.stdout, said: r.stderr, world: JSON.parse(readFileSync(world, "utf8")) as Azure, calls: readFileSync(calls, "utf8"), /** What is left in the temporary folder, without the cache that tsx keeps there. */ left: spawnSync("ls", ["-A", join(at, "tmp")], { encoding: "utf8" }).stdout.replace(/^tsx-(?:cache-)?\d+\n/gm, "") };
  };
  return { ...again(args, typed), again, at };
}
// In the shape Entra gives one, put together here so that no scanner takes it for a real one.
const SECRET = ["Abc8Q", "made-up-value-of-a-secret-1234567"].join("~");

describe("the owner's steps for Azure's parts", { timeout: 150_000 }, () => {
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
    expect(good.said).toMatch(/Sponsored_2016-01-01\nKinds of service: all on\nRegions: .*\nFiles for auditCopy: their role is not there yet \(bash owner\.sh ready\)\nMicrosoft's own security for defence: not switched on yet \(bash owner\.sh defence\)\n.*Standard_B1ms is offered in swedencentral\. Azure may still have none left/);
    expect(bad.said).toMatch(/not on yet: DBforPostgreSQL .*\nRegions: .*\n.*\n.*\n.*is NOT offered[^\n]*Leave auditCopy in its files/); expect(closed.said).toContain("LocationIsOfferRestricted");
    const ready = owner({}, ["ready"]);
    expect(ready.again(["look"]).said).toContain("Files for auditCopy: their role is there\n");
    expect(owner({ rolesShut: true }, ["look"])).toMatchObject({ status: 0, said: expect.stringContaining("Azure did not say whether their role is there. (ServiceUnavailable)") as string });
    expect(good.calls + bad.calls + closed.calls).not.toMatch(/create|register|add|set|delete/);
  });

  it("defence: shown first, and without a typed yes nothing is made; without the alarms' list, or a what-if, it is not even asked", () => {
    for (const [more, typed, words] of [[{ tell: "x@y.example" }, "\n", /nothing was made/], [{ tell: "x@y.example" }, "y\n", /nothing was made/], [{}, "yes\n", /`monitor` is not there yet/], [{ tell: "x@y.example", whatIf: false }, "yes\n", /did not say what would change, so nothing was made/]] as const) {
      const r = owner(more, ["defence"], typed);
      expect([r.status, r.said]).toEqual([1, expect.stringMatching(words)]);
      expect(r.calls).not.toMatch(/deployment sub create|security pricing/);
    }
    expect(owner({ tell: "x@y.example" }, ["defence", "please"]).status).toBe(1);
  });

  it("defence: after the yes it is made, with rules that only say; a second time they refuse only when Azure looked, found nothing, and somebody typed yes to that", () => {
    const r = owner({ tell: "x@y.example" }, ["defence"], "yes\n");
    expect([r.status, r.world.given], r.said).toEqual([0, { deployment: APP, refuses: "Audit", mails: "true" }]);
    expect(r.calls.indexOf("deployment sub what-if")).toBeLessThan(r.calls.indexOf("deployment sub create"));
    expect(r.said).toMatch(/add the word defence to AZURE_PARTS/);
    for (const [more, typed, is] of [
      [{ broken: 2 }, "yes\n", "Audit"], [{ broken: 0, looked: 0 }, "yes\n", "Audit"], [{ broken: 0 }, "\nyes\n", "Audit"], [{ broken: 0 }, "yes\nyes\n", "Deny"], [{ rules: "Deny", broken: 1 }, "yes\n", "Deny"],
    ] as const) { const x = owner({ tell: "x@y.example", rules: "Audit", contacts: [{}], ...more }, ["defence"], typed); expect([more, x.status, x.world.given], x.said).toEqual([more, 0, { deployment: APP, refuses: is, mails: "false" }]); }
    // Not known is no nought.
    const dumb = owner({ tell: "x@y.example", rules: "Audit" }, ["defence"], "yes\nyes\n");
    expect([dumb.status, dumb.world.given]).toEqual([1, undefined]);
  });

  it("defence off: the way back takes the rules away and puts the three plans to free, after a yes; when the rules stay it says where to do it by hand", () => {
    const on = { tell: "x@y.example", rules: "Deny", plans: { Arm: "standard", KeyVaults: "standard", Containers: "standard" } };
    expect(owner(on, ["defence", "off"], "\n").world.rules).toBe("Deny");
    const r = owner(on, ["defence", "off"], "yes\n");
    expect([r.status, r.world.rules, r.world.plans], r.said).toEqual([0, "", { Arm: "free", KeyVaults: "free", Containers: "free" }]);
    const no = owner({ ...on, stuck: true }, ["defence", "off"], "yes\n");
    expect([no.status, no.said, no.world.plans]).toEqual([1, expect.stringContaining("Portal, Policy, Assignments, purser-defence"), on.plans]);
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
    expect(JSON.parse(early.out)).toMatchObject({ companies: ["proef", "fraud-lab", "live-stage"], monitor: { tell: "owner@example.test", budgetAMonth: 300, budgetFrom: expect.stringMatching(/^20\d\d-\d\d-01$/) }, mail: { droppers: [ME] }, evidence: { administrator: ME } });
    expect(JSON.parse(late.out)).toMatchObject({ companies: ["proef", "fraud-lab", "bakery", "live-stage"], monitor: { budgetAMonth: 250, budgetFrom: "2026-12-01" }, mail: { droppers: [ME] } });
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

  // The names are the meters of Microsoft's list as it was on 31 December 2026; the amounts too. The dearest that applies comes last.
  const meter = (meterName: string, retailPrice: number, unitOfMeasure = "1M") => ({ meterName, retailPrice, unitOfMeasure });
  const PRICES = [[meter("5.4 mini cd Inp Dz 1M Tokens", 0.0825), meter("5.4 mini Opt Dz 1M Tokens", 4.95), meter("5.4 mini Inp Gl 1M Tokens", 9), meter("5.4 mini Inp Batch Dz 1M Tokens", 8), meter("GPT 5.1 inp Dz 1M Tokens", 1.375), meter("GPT 5.1 opt Dz 1M Tokens", 11), meter("GPT 5.1 chat inp Dz 1M Tokens", 70)],
    [meter("gpt 4.1 Inp Data Zone Tokens", 0.0022, "1K"), meter("gpt 4.1 Outp Data Zone Tokens", 0.0088, "1K"), meter("S0 Pre-built Pages", 10, "1K"), meter("5.4 mini Inp Dz 1M Tokens", 0.825)]];
  const VERSIONS: Record<string, string> = { "gpt-5.4-mini": "2026-03-17", "gpt-5.1": "2025-11-13", "gpt-4.1": "2025-04-14" };
  const model = (name: string, more: object = {}, sku = "DataZoneStandard") => ({ kind: "OpenAI", model: { name, version: VERSIONS[name], lifecycleStatus: "GenerallyAvailable", deprecation: { inference: "2999-01-01T00:00:00Z" }, skus: [{ name: sku, usageName: `OpenAI.${sku}.${name}` }], ...more } });
  const MODELS = Object.keys(VERSIONS).map((m) => model(m)), room = (limit = 100) => Object.keys(VERSIONS).map((m) => ({ name: { value: `OpenAI.DataZoneStandard.${m}` }, currentValue: 0, limit }));
  const MAY = { models: MODELS, usage: room(), prices: PRICES }, FIRST = "owner@example.test\n\n\n";
  const taken = (out: string, parts: string) => rig(running({ environment: true, keys: { ...keys(), "fraud-lab-key": "v1" } } as unknown as World), { fresh: true }).run("parts_same", { PARTS: parts, PARTS_VALUES: out, SHOWN: "x" }).said;

  it("values: no two models that suit, or a price that is not known, leaves the readers out and says so", () => {
    for (const [why, more] of [["nothing said", {}], ["one model", { ...MAY, models: MODELS.slice(0, 1) }], ["no room", { ...MAY, usage: room(29) }], ["only outside the EU", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, {}, "GlobalStandard")) }],
      ["ending soon", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, { deprecation: { inference: "2026-01-01T00:00:00Z" } })) }], ["a preview", { ...MAY, models: Object.keys(VERSIONS).map((m) => model(m, { lifecycleStatus: "Preview" })) }],
      ["no price", { ...MAY, prices: [[]] }], ["half a price list", { ...MAY, cut: true }], ["no price list", { ...MAY, prices: undefined }]] as const) {
      const r = owner(more as Partial<Azure>, ["values"], FIRST);
      expect([why, r.status, "readers" in (JSON.parse(r.out) as object)]).toEqual([why, 0, false]);
      expect(r.said, why).toContain("so the part is left out");
    }
  });

  it("values: two different models with the dearest price that applies, by themselves or by number, and the server and the deployment take them", () => {
    const r = owner(MAY, ["values"], FIRST), v = JSON.parse(r.out) as { readers: { read: Record<string, unknown>; review: Record<string, unknown>; usdPer1000Pages: number }; live: object; companies: string[]; fraudlab: object };
    expect([r.status, v.readers]).toEqual([0, { read: { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 },
      review: { model: "gpt-5.1", version: "2025-11-13", reasoning: true, input_usd_per_million: 1.375, output_usd_per_million: 11 }, usdPer1000Pages: 10, scan: "review review" }]);
    expect(v).toMatchObject({ companies: ["proef", "fraud-lab", "live-stage"], live: { company: "live-stage", day: 40 }, fraudlab: { company: "fraud-lab", costCents: 100 } });
    expect(taken(r.out, "vault monitor mail shield fraudlab auditCopy evidence readers live")).not.toMatch(/is not right|was not given/);
    const s = azureSettings({ AZURE_READERS: JSON.stringify({ openai: { endpoint: "https://a.openai.azure.com", read: v.readers.read, review: v.readers.review }, document_intelligence: { endpoint: "https://b.cognitiveservices.azure.com", usd_per_1000_pages: v.readers.usdPer1000Pages } }) })!;
    expect(tooDear(s, 500_000)).toBeNull();
    // With prices at which one could cost more than an action may spend, the server would never ask it as the first, and it is not offered as that.
    const dear = [[...PRICES[0]!.filter((m) => !/^GPT 5\.1 opt Dz/.test(m.meterName)), meter("GPT 5.1 opt Dz 1M Tokens", 40)], PRICES[1]!], d = owner({ ...MAY, prices: dear }, ["values"], `${FIRST}3 1\n`);
    expect([d.status, d.said.includes("(only as the second)")]).toEqual([1, true]);
    expect(tooDear({ ...s, openai: { ...s.openai, read: { ...s.openai.review, output_usd_per_million: 40 }, scan: { first: "review", again: "review" } } }, 500_000)).toContain("gpt-5.1");
    const by = (typed: string) => owner(MAY, ["values"], `${FIRST}${typed}\n`), chosen = JSON.parse(by("2 1").out) as { readers: { read: { model: string }; review: { model: string } } };
    expect([chosen.readers.read.model, chosen.readers.review.model]).toEqual(["gpt-4.1", "gpt-5.4-mini"]);
    expect("readers" in (JSON.parse(by("no").out) as object)).toBe(false);
    for (const typed of ["1 1", "1 9", "1", "1 2 3", "x"]) expect([typed, by(typed).status, by(typed).out]).toEqual([typed, 1, ""]);
  });

  const SET = { openai: { endpoint: "https://purser-openai-tail.openai.azure.com", read: { model: "made-up-1", version: "2026-01-01", reasoning: true, input_usd_per_million: 1, output_usd_per_million: 2, max_output_tokens: 9000 }, review: { model: "made-up-2", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 2 } }, document_intelligence: { endpoint: "https://purser-documents-tail.cognitiveservices.azure.com", usd_per_1000_pages: 11 } };
  it("values: what the server was given stays, and what cannot be read back stops it", () => {
    const had: Partial<Azure> = { ...MAY, tell: "a@example.test, b@example.test", budget: "2026-11-01T00:00:00Z", amount: 450, bot: "global", wraps: ["settings-1", "settings-2"], dropFrom: ["20.0.0.0/24"],
      env: { PURSER_AZURE_MADE_UP_COMPANIES: "proef,fraud-lab,stage-two,bakery", AZURE_READERS: JSON.stringify(SET), AZURE_LIVE_COMPANY: "stage-two", AZURE_LIVE_DAY: "12", AZURE_MAIL_DOMAIN: "in.example.test", AZURE_AUDIT_COPY_HOST: "made-up.postgres.database.azure.com" }, labEnv: { AZURE_FRAUDLAB_COMPANY: "fraud-lab", AZURE_FRAUDLAB_INVOICES: "30", AZURE_FRAUDLAB_COST: "200" },
      apps: { t: { name: "Purser for Teams", proof: [] } } };
    const r = owner(had, ["values"], "\n\n\n");
    expect([r.status, JSON.parse(r.out)]).toEqual([0, { companies: ["proef", "fraud-lab", "stage-two", "bakery"], monitor: { tell: "a@example.test, b@example.test", budgetAMonth: 450, budgetFrom: "2026-11-01" }, mail: { droppers: [ME], dropFrom: ["20.0.0.0/24"], domain: "in.example.test" },
      fraudlab: { company: "fraud-lab", invoices: 30, costCents: 200 }, live: { company: "stage-two", day: 12 }, evidence: { administrator: ME }, readers: { read: SET.openai.read, review: SET.openai.review, usdPer1000Pages: 11, scan: "review review" }, ask: { model: { model: "made-up-1", version: "2026-01-01", reasoning: true, input_usd_per_million: 1, output_usd_per_million: 2 }, dayUsd: 1 }, speech: { region: "swedencentral", dayCents: 100 }, vault: { keys: ["settings-1", "settings-2"] }, auditCopy: { store: "database" },
      teams: { directory: "99999999-9999-4999-8999-999999999999", clientId: "t", proof: "identity", messages: true, where: "global" } }]);
    // A model of its own for Ask, and the most a day for each: they stay. One with which a question would cost too much is left out.
    const own = { model: "made-up-3", version: "2026-01-03", reasoning: false, input_usd_per_million: 0.5, output_usd_per_million: 2 }, ask = (model: object) => (JSON.parse(owner({ ...had, env: { ...had.env, AZURE_ASK: JSON.stringify({ endpoint: "https://purser-ask-tail.openai.azure.com", model, day_usd: 3 }), AZURE_SPEECH_ENDPOINT: "https://purser-speech-tail.cognitiveservices.azure.com", AZURE_SPEECH_DAY_CENTS: "50" } }, ["values"], "\n\n\n").out) as Record<string, unknown>);
    expect(ask(own)).toMatchObject({ ask: { model: own, dayUsd: 3 }, speech: { region: "swedencentral", dayCents: 50 } });
    expect(ask({ ...own, input_usd_per_million: 4 })).not.toHaveProperty("ask");
    // The open company, once the server has one: it stays in the values and among the companies, also when its name was not typed.
    expect(JSON.parse(owner({ ...had, env: { ...had.env, AZURE_OPEN_COMPANY: "open-company", AZURE_OPEN_DAY: "6" } }, ["values"], "\n\n\n").out)).toMatchObject({ companies: ["proef", "fraud-lab", "stage-two", "bakery", "open-company"], openCompany: { company: "open-company", day: 6 } });
    for (const restDown of ["containerApps/purser", "jobs/purser-fraud-lab", "/budgets/", "purser-kek-tail"]) expect([restDown, owner({ ...had, restDown }, ["values"], "\n\n\n")]).toMatchObject([restDown, { status: 1, out: "", said: expect.stringContaining("Try again") as string }]);
  });

  it("values: the two that the server has can be turned round or chosen again, and who reads a picture is asked", () => {
    const TERRA = { model: "gpt-6.1-terra", version: "2026-10-26", reasoning: true, input_usd_per_million: 6, output_usd_per_million: 9 }, MINI = { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 };
    const has = (read: object, review: object, scan?: object): Partial<Azure> => ({ ...MAY, tell: "a@example.test", env: { AZURE_READERS: JSON.stringify({ ...SET, openai: { ...SET.openai, read, review, ...(scan ? { scan } : {}) } }) } });
    const give = (w: Partial<Azure>, typed: string) => { const r = owner(w, ["values"], `\n\n\n${typed}`); return [r.status, r.status ? r.said : (JSON.parse(r.out) as { readers: { read: { model: string }; review: { model: string }; scan: string } }).readers] as const; };
    // Nothing typed: as they were, and a picture by the dearer one twice.
    expect(give(has(MINI, TERRA), "")).toMatchObject([0, { read: MINI, review: TERRA, scan: "review review" }]);
    expect(give(has(MINI, TERRA), "swap\n")).toMatchObject([0, { read: TERRA, review: MINI, scan: "read read" }]);
    expect(give(has(MINI, TERRA, { first: "review", again: "read" }), "swap\n")).toMatchObject([0, { read: TERRA, review: MINI, scan: "read review" }]);
    expect(give(has(MINI, TERRA), "\n2 1\n")).toMatchObject([0, { scan: "review read" }]);
    expect(give(has(MINI, TERRA), "other\n1 3\n\n")).toMatchObject([0, { read: { model: "gpt-5.4-mini" }, review: { model: "gpt-5.1" } }]);
    expect(give(has(MINI, { ...TERRA, output_usd_per_million: 40 }), "swap\n")).toMatchObject([1, expect.stringContaining("cannot be the first") as string]);
    for (const typed of ["x\n", "\n3 1\n", "\n1\n"]) expect(give(has(MINI, TERRA), typed)[0]).toBe(1);
  });

  const KEY = `pck_${"a1".repeat(20)}`;
  it("stage: a key that is none, of another company, of a pilot or too small is not kept, and the vault is not opened for it", () => {
    for (const [typed, more, why] of [["", {}, "Nothing was changed"], [`pak_${"a1".repeat(20)}`, {}, "that is your admin key"], ["hello", {}, "that is no key"], [KEY, { keyIs: "another" }, "did not take that key"], [KEY, { keyIs: KEY, lab: { tenant: { slug: "bakery" } } }, "of the company bakery"],
      [KEY, { keyIs: KEY, box: { pilot: true } }, "is a pilot company"], [KEY, { keyIs: KEY, box: { sandbox: false } }, "or no sandbox"], [KEY, { keyIs: KEY, lab: { scopes: ["read"] } }, "may not hand in"], [KEY, { keyIs: KEY, lab: { kind: "session" } }, "may not hand in"]] as const) {
      const r = owner(more, ["stage"], `${typed}\n`);
      expect([why, r.status, r.world.secrets, r.world.open, r.calls.includes("network-rule")]).toEqual([why, typed ? 1 : 0, {}, [], false]);
      expect(r.said).toContain(why); if (typed) expect(r.out + r.said + r.calls).not.toContain(typed);
    }
    expect(owner({ host: "" }, ["stage"])).toMatchObject({ status: 1, said: expect.stringContaining("no address yet") });
  });

  it("stage: says what a person presses, in the words of the page, and puts the lab's key in the vault without showing it", () => {
    const r = owner({ keyIs: KEY }, ["stage"], ` ${KEY} \n`);
    expect([r.status, r.world.secrets, r.world.open, r.world.rights, r.left]).toEqual([0, { "fraud-lab-key": KEY }, [], [], ""]);
    expect(r.out + r.said + r.calls).not.toContain(KEY);
    const words = ["src/ui/i18n.ts", "cloud/src/consolePilotOps.ts"].map((f) => readFileSync(f, "utf8")).join("");
    for (const [en, nl] of [["New company", "Nieuw bedrijf"], ["Limits", "Limieten"], ["Invoices a month", "Facturen per maand"], ["API keys", "API-sleutels"], ["Make key", "Sleutel maken"]]) for (const w of [en, nl]) { expect(r.said).toContain(`"${w}"`); expect([w, words.includes(`: "${w}"`)]).toEqual([w, true]); }
    for (const w of ["read and manage everything", "lezen en alles beheren"]) { expect(r.said).toContain(w); expect([w, words.includes(`"cs.scope.read_admin": "${w}`)]).toEqual([w, true]); }
    expect(owner({ keyIs: KEY, box: { invoices: { quota: 100 } } }, ["stage"], `${KEY}\n`).said).toContain("still 100");
  });

  const toolsOf = () => { const at = mkdtempSync(join(dir, "tools-")); mkdirSync(join(at, "docs/evals"), { recursive: true }); for (const f of ["src", "node_modules", "package.json", "tsconfig.json"]) symlinkSync(join(process.cwd(), f), join(at, f)); return at; };
  const RUNS = { env: { AZURE_READERS: JSON.stringify(SET) } };
  it("measure: nothing is asked and nothing is opened without readers, without a yes, or for an amount that is none", () => {
    for (const [more, typed] of [[{}, "\nyes\n"], [RUNS, ""], [RUNS, "\n\n"], [RUNS, "\ny\n"], [RUNS, "\nno\n"], [RUNS, "0\nyes\n"], [RUNS, "0.00\nyes\n"], [RUNS, "500\nyes\n"], [RUNS, "-1\nyes\n"], [RUNS, "five\nyes\n"]] as const) {
      const tools = toolsOf(), r = owner(more, ["measure"], typed, tools);
      expect([typed, r.status, r.world.asked, r.calls.includes("network-rule"), r.calls.includes("assignment create"), existsSync(join(r.at, "azure-readers.json"))]).toEqual([typed, 1, undefined, false, false, false]);
      expect(r.said).toContain("nothing was spent");
    }
  });

  it("measure: after the yes the models let this shell in, for no more than was said, and are shut after it", () => {
    const tools = toolsOf(), r = owner({ ...RUNS, busy: 2 }, ["measure"], "\nyes\n", tools);
    expect([r.status, r.world.asked]).toEqual([0, "tsx src/cli/azureReadersEval.ts --yes --max-usd 1 | 1 open, 2 rights"]);
    expect(r.said).toMatch(/made-up bills[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.world.readersOpen, r.world.rights, r.world.open, r.left, readFileSync(join(r.at, "azure-readers.json"), "utf8")]).toEqual([[], [], [], "", '{"made":"up"}']);
    expect(r.calls).toContain("accounts/purser-openai-tail "); expect(r.calls).not.toContain("accounts/purser-documents-tail"); expect(r.calls).not.toContain("made-up-token");
    expect(owner(RUNS, ["measure"], "2.50\nyes\n", tools).world.asked).toContain("--max-usd 2.50 ");
    // A door and a right that were there before are somebody's own, and stay.
    const own = { readersOpen: [`purser-openai-tail ${FROM}`], rights: [`${ME} /subscriptions/s/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-openai-tail Cognitive Services OpenAI User`] };
    expect(owner({ ...RUNS, ...own }, ["measure"], "\nyes\n", tools).world).toMatchObject(own);
  });

  it("measure scans, measure agents: what it costs is said first and proposed as the most; the agents are let in at the models alone", () => {
    const r = owner(RUNS, ["measure", "scans"], "\nyes\n", toolsOf());
    expect(r.said).toMatch(/80 made-up bills as scans, half of them never seen before[^\n]* About \d\.\d{3} USD a scan, so about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.status, r.world.asked, readFileSync(join(r.at, "azure-scans.json"), "utf8")]).toEqual([0, expect.stringMatching(/^tsx src\/cli\/azureScansEval\.ts --yes --max-usd [1-9]\d? \| 2 open, 3 rights$/) as string, '{"made":"up"}']);
    const a = owner(RUNS, ["measure", "agents"], "\nyes\n", toolsOf());
    expect(a.said).toMatch(/made-up cases[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([a.status, a.world.asked, a.world.readersOpen, a.world.rights]).toEqual([0, expect.stringMatching(/azureAgentsEval\.ts --yes --max-usd [1-9]\d? \| 1 open, 2 rights$/) as string, [], []]);
    for (const what of ["scans", "agents"]) expect(owner({}, ["measure", what], "\nyes\n", toolsOf())).toMatchObject({ status: 1, said: expect.stringContaining("nothing was spent") as string });
  });

  it("count: what each service cost, and which reached one dollar; in the subscription's own money where Azure gives no dollars, and said where it says nothing", () => {
    const costs = [[12.345, "Azure Container Apps"], [0.995, "Storage"], [1, "Key Vault"], [0, "Bandwidth"], [0.7, "Event Grid"], [0.31, "Event Grid"]], r = owner({ costs }, ["count"]);
    expect([r.status, r.out, r.world.rights, r.world.open]).toEqual([0, "", [], []]);
    for (const line of [/12\.34 +reached +Azure Container Apps/, /0\.99 +not yet, 0\.01 to go +Storage/, /1\.00 +reached +Key Vault/, /0\.00 +not yet, 1\.00 to go +Bandwidth/, /1\.01 +reached +Event Grid/, /3 of 5 services reached 1\.00/]) expect(r.said).toMatch(line);
    expect(r.calls).not.toMatch(/create|add |set |delete/);
    expect(owner({ costs, noUsd: true }, ["count"]).said).toContain("these are EUR: one of those is not one dollar");
    expect(owner({ costs: [] }, ["count"])).toMatchObject({ status: 0, said: expect.stringContaining("knows of no cost here yet") as string });
    const none = owner({}, ["count"]); expect([none.status, none.said]).toEqual([1, expect.stringContaining("did not say what the services cost") as string]); expect(none.said).not.toContain("99999999");
  });

  // 1 January 2027: on the real vault it ended without a word, because this stand-in was kinder than Azure.
  it("whichever call of Azure's fails without a word, no command ends without one, and what was opened is shut", () => {
    const all: [Partial<Azure>, string[], string][] = [[{}, ["look"], ""], [{}, ["ready"], ""], [{ ...MAY, secrets: { "azure-events-state": "x" } }, ["values"], `${FIRST}\n\n`], [{}, ["word"], ""], [{}, ["secret", "m365-client-secret"], `${SECRET}\n`], [{}, ["register", "m365"], ""], [{}, ["register", "teams"], ""],
      [RUNS, ["measure", "scans"], "\nyes\n"], [{ costs: [[1, "x"]] }, ["count"], ""], [{ keyIs: KEY }, ["stage"], `${KEY}\n`]];
    for (const [w, args, typed] of all) {
      const whole = owner({ ...w, breakAt: 9999 }, args, typed, args[0] === "measure" ? toolsOf() : process.cwd()), calls = whole.world.calls!;
      expect([args, whole.status]).toEqual([args, 0]);
      // Each call in a short command; of a long one the first seven and every sixth after that; of a measurement, which starts a program each time, every seventh.
      for (let at = 1; at <= calls; at += args[0] === "measure" ? 7 : at < 8 ? 1 : 6) {
        const r = owner({ ...w, breakAt: at }, args, typed, args[0] === "measure" ? toolsOf() : process.cwd());
        if (r.status !== 0) expect([args, at, r.said.trimEnd().split("\n").some((l) => l.startsWith("STOPPED: "))]).toEqual([args, at, true]);
        // A door it opened is shut, or it says which one may still be open.
        if (r.world.open.length || (r.world.readersOpen ?? []).length || (args[0] !== "ready" && r.world.rights.length)) expect([args, at, r.said]).toEqual([args, at, expect.stringContaining("LOOK: ") as string]);
      }
    }
  }, 400_000);

  const ASK = { AZURE_ASK: JSON.stringify({ endpoint: "https://purser-openai-tail.openai.azure.com", model: { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 }, day_usd: 1 }) };
  it("measure ask: only that model is let in to, for no more than was said, and it is shut after it; without a yes, or without that part, nothing is asked", () => {
    for (const [env, typed] of [[RUNS.env, "\nyes\n"], [ASK, "\nno\n"], [ASK, "0\nyes\n"]] as const) {
      const r = owner({ env }, ["measure", "ask"], typed, toolsOf());
      expect([typed, r.status, r.world.asked, r.calls.includes("network-rule")]).toEqual([typed, 1, undefined, false]); expect(r.said).toContain("nothing was spent");
    }
    const r = owner({ env: ASK }, ["measure", "ask"], "1.50\nyes\n", toolsOf());
    expect([r.status, r.world.asked]).toEqual([0, "tsx src/cli/azureAskEval.ts --yes --max-usd 1.50 | 1 open, 2 rights"]);
    expect(r.said).toMatch(/questions about a made-up company[^\n]* about \d+\.\d\d USD, and at most \d+\.\d\d USD/);
    expect([r.world.readersOpen, r.world.rights, readFileSync(join(r.at, "azure-ask.json"), "utf8")]).toEqual([[], [], '{"made":"up"}']);
    // Without a word, each of the two that the server has, one after the other and each with a yes of its own.
    const both = owner({ env: { ...RUNS.env, ...ASK } }, ["measure"], "\nyes\n2\nyes\n", toolsOf());
    expect([both.status, both.world.asked, both.world.readersOpen, both.world.rights]).toEqual([0, expect.stringMatching(/^tsx src\/cli\/azureAskEval\.ts --yes --max-usd 2 /) as string, [], []]);
    expect(existsSync(join(both.at, "azure-readers.json"))).toBe(true);
    expect(owner({ env: ASK }, ["measure", "copilot"], "", toolsOf()).status).toBe(1);
  });

  it("measure: a vault that does not say which address asked, or that lets this shell in as it is, ends it with words, and the small right goes again", () => {
    for (const [more, word] of [[{ mute: true }, "Caller is not authorized"], [{ open: [FROM] }, "does it let in everybody?"]] as [Partial<Azure>, string][]) {
      const r = owner({ ...RUNS, ...more }, ["measure"], "\nyes\n", toolsOf());
      expect([word, r.status, r.world.asked, r.world.readersOpen ?? [], r.world.rights, r.calls.includes("Key Vault Reader")]).toEqual([word, 1, undefined, [], [], true]);
      expect(r.said).toContain(word); expect(r.said).toContain("nothing was spent");
    }
  });

  it("measure: stopped half-way, broken off or never let in, both are shut all the same and no record is given; a door that stays open is said", () => {
    for (const more of [{ evalStops: true }, { evalFails: true }, { deaf: true }, { answerLost: true }]) {
      const r = owner({ ...RUNS, ...more }, ["measure"], "\nyes\n", toolsOf());
      expect([more, r.status === 0, r.world.readersOpen ?? [], r.world.rights, r.left, existsSync(join(r.at, "azure-readers.json"))]).toEqual([more, false, [], [], "", false]);
    }
    expect(owner({ ...RUNS, deaf: true }, ["measure"], "\nyes\n", toolsOf()).world.asked).toBeUndefined();
    expect(owner({ ...RUNS, shutFails: true }, ["measure", "scans"], "\nyes\n", toolsOf()).said).toContain(`purser-documents-tail may still let ${FROM} in`);
  });

  const LT = `pck_${"b2".repeat(20)}`, READY = { keyIs: LT, lab: { tenant: { slug: "load-test" } }, box: { invoices: { quota: 2000, remaining: 900 } }, secrets: { "load-test-key": LT } } satisfies Partial<Azure>;
  it("load: without its key it says how to make one and takes it; a key of another company is not kept", () => {
    const none = owner({}, ["load"], "\n");
    expect([none.status, none.world.secrets, none.said.includes("address load-test")]).toEqual([0, {}, true]);
    expect(owner({ keyIs: LT }, ["load"], `${LT}\n`)).toMatchObject({ status: 1, world: { secrets: {} }, said: expect.stringContaining("of the company fraud-lab, and not of load-test") as string });
    const r = owner({ ...READY, secrets: {} }, ["load"], `${LT}\n`);
    expect([r.status, r.world.secrets, r.world.open, r.world.rights, r.left]).toEqual([0, { "load-test-key": LT }, [], [], ""]);
    expect(r.out + r.said + r.calls).not.toContain(LT); expect(r.said).toContain("put load in AZURE_PARTS");
    // From then on the company is among those that the values name.
    expect((JSON.parse(r.again(["values"], "owner@example.test\n\n\n").out) as { companies: string[] }).companies).toEqual(["proef", "fraud-lab", "live-stage", "load-test"]);
  });

  it("load: nothing is sent and the server stays as it is without the part, a yes, room in the month, or for a number that is none", () => {
    for (const [why, more, typed] of [["is not on", {}, "\nyes\n"], ["that was no yes", { load: {} }, "\n\n"], ["that was no yes", { load: {} }, "\ny\n"], ["no number from 50 to 500", { load: {} }, "501\nyes\n"], ["no number from 50 to 500", { load: {} }, "0\nyes\n"], ["no number from 50 to 500", { load: {} }, "1;x\nyes\n"],
      ["not enough", { load: {}, box: { invoices: { quota: 100, remaining: 60 } } }, "\nyes\n"], ["is a pilot company", { load: {}, box: { pilot: true } }, "\nyes\n"], ["takes no invoice of load-test", { load: {}, lab: { tenant: { slug: "load-test" }, own_invoices: "closed" } }, "\nyes\n"],
      ["more than 45 in this month", { load: { test: ["x"], runs: [{ startDateTime: new Date().toISOString(), virtualUserHours: 41 }, { startDateTime: new Date().toISOString() }] } }, "\nyes\n"]] as const) {
      const r = owner({ ...READY, ...more } as Partial<Azure>, ["load"], typed);
      expect([why, r.status, r.world.restarted, r.calls.includes("test-run create"), r.calls.includes("load test create"), existsSync(join(r.at, "azure-load.json"))]).toEqual([why, 1, undefined, false, false, false]);
      expect(r.said, why).toContain(why); expect([r.world.open, r.world.rights]).toEqual([[], []]);
    }
  });

  it("load: after the yes the server is started again once a third is in, and what is counted is said and kept; the most it may use is in what Azure is given", () => {
    const r = owner({ ...READY, load: {} }, ["load"], "\nyes\n");
    expect(r.status, r.said).toBe(0);
    expect([r.world.restarted, r.world.load!.state, r.world.open, r.world.rights, r.left]).toEqual([1, "DONE", [], [], ""]);
    expect(r.said).toMatch(/RIGHT: 300 handed in, 300 there, each once\. The server was away for \d+ seconds meanwhile\. Nothing was paid/);
    expect(JSON.parse(readFileSync(join(r.at, "azure-load.json"), "utf8"))).toMatchObject({ schema: "purser.azure-load/v1", handed_in: 300, there: 300, twice: 0, missing: [], paid: 0, server_replaced: true, users: 10, load: "DONE" });
    expect(r.world.load!.test).toEqual(expect.arrayContaining(["LOCUST_HOST=https://purser.made-up.swedencentral.azurecontainerapps.io", "LOCUST_USERS=10", "LOCUST_RUN_TIME=900", "LOAD_INVOICES=300"]));
    expect(r.calls).toMatch(/--engine-instances 1 --autostop-error-rate 95 --autostop-time-window 300 --autostop-engine-users 10 .*--secret PURSER_LOAD_KEY=https:\/\/purser-tail\.vault\.azure\.net\/secrets\/load-test-key /);
    expect(r.calls.indexOf("test-run create")).toBeLessThan(r.calls.indexOf("revision restart")); expect(r.out + r.said + r.calls).not.toContain(LT);
    // Ten people for a quarter of an hour are what it says they are.
    expect(10 * 900 / 3600).toBe(2.5); expect(r.said).toContain("at most 2.5 virtual user hours");
    // A second time the same test is brought up to date.
    expect(r.again(["load"], "50\nyes\n").calls).toContain("load test update");
  });

  it("load: before the yes it says what the invoices cost at the parts that see them too, from what is on, and more when that is not known", () => {
    const before = (env?: Record<string, string>, many = "") => owner({ ...READY, load: {}, ...(env ? { env } : {}) } as Partial<Azure>, ["load"], `${many}\n\n`).said;
    const READ = /at most 40 of them, for 5 US dollars at the most, over all runs together/, SEEN = (euro: string) => new RegExp(`about ${euro.replace(".", "\\.")} euro for this run`);
    const none = before({ PORT: "8080" });
    expect(none).toMatch(/Nothing else asks money for an invoice/); expect(none).not.toMatch(READ); expect(none).not.toMatch(/dollars/);
    const readers = before({ AZURE_READERS: "{}" });
    expect(readers).toMatch(READ); expect(readers).not.toMatch(/costs nothing more|Nothing else asks|euro for this run/);
    const shield = before({ AZURE_SHIELD_ENDPOINT: "https://x" }, "500");
    expect(shield).toMatch(SEEN("0.18")); expect(shield).not.toMatch(READ);
    for (const both of [before({ AZURE_READERS: "{}", AZURE_SHIELD_ENDPOINT: "https://x" }), before()]) { expect(both).toMatch(READ); expect(both).toMatch(SEEN("0.11")); }
    expect(before()).toMatch(/could not be read, so count on both/);
    // The figures are the server's own, and the paper is one record of a thousand characters.
    expect([KEY_CLAUDE_READS, KEY_COMPANY_MICROS]).toEqual([40, 5_000_000]);
  });

  it("load: one that is lost, there twice or paid is said as loudly as it went well, and so is a server that was not seen to go away", () => {
    for (const [more, says] of [[{ lost: true }, /NOT RIGHT.*299 there, 0 more than once.*Missing: 7\./], [{ twice: true }, /NOT RIGHT.*300 there, 1 more than once/], [{ pays: true }, /NOT RIGHT.*1 paid/]] as const) {
      const r = owner({ ...READY, load: more }, ["load"], "\nyes\n");
      expect([r.status, r.said]).toEqual([1, expect.stringMatching(says)]); expect(existsSync(join(r.at, "azure-load.json"))).toBe(true);
    }
    expect(owner({ ...READY, load: {}, stays: true }, ["load"], "\nyes\n")).toMatchObject({ status: 1, said: expect.stringContaining("was not seen to go away and come back") as string });
  });

  it("load: stopped half-way, the load at Azure is stopped as well", () => {
    const r = owner({ ...READY, load: { stopAt: 4 } }, ["load"], "\nyes\n");
    expect([r.status === 0, r.world.load!.state, r.world.open, r.world.rights, r.left]).toEqual([false, "CANCELLED", [], [], ""]); expect(r.said).toContain("The load was stopped");
  });
});
