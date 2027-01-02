// A world of Azure for the owner's steps (infra/azure/owner.sh), kept in a file: a stand-in for its CLI, for curl and for npx, and owner() that runs the
// script in bash against it. For the files test/azure-owner*.test.ts, which run beside each other. No network. Whether Azure does what the stand-in
// does is known only after the first real use.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect } from "vitest";
import { keys, rig, running, type World } from "./azureRig.js";

export const dir = mkdtempSync(join(tmpdir(), "purser-azure-owner-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });
export const ME = "44444444-4444-4444-8444-444444444444", APP = "55555555-5555-4555-8555-555555555555", SCANNER = "66666666-6666-4666-8666-666666666666", FROM = "20.1.2.3";
export interface Azure { copies?: object[] | null; noName?: boolean; noKinds?: boolean; rules?: string; stuck?: boolean; broken?: number; looked?: number; contacts?: object[]; plans?: Record<string, string>; whatIf?: boolean; given?: Record<string, string>; mute?: boolean; secrets: Record<string, string>; open: string[]; rights: string[]; role?: boolean; scanner?: boolean; regions?: string[]; budget?: string; slow?: number; vaults?: number; shutFails?: boolean; group?: boolean; off?: string[]; sizes?: string; own?: Record<string, Record<string, unknown>>; rolesShut?: boolean; kind?: string; apps?: Record<string, { name: string; person?: boolean; proof?: unknown[]; [k: string]: unknown }>; grants?: { id: string; clientId: string; scope: string; consentType: string; resourceId: string }[]; noConsent?: boolean; answerLost?: boolean; stopped?: boolean; host?: string; lacks?: string; functions?: string[]; put?: string; usage?: unknown; models?: unknown; prices?: unknown[][]; cut?: boolean; bot?: string; readersOpen?: string[]; busy?: number; tell?: string; dropFrom?: string[]; restDown?: string;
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
if (is("account", "show") && of("--query") === "name") w.noName ? no("(AuthorizationFailed)") : out("Made-up money");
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
if (is("provider", "register")) w.noKinds ? no("(AuthorizationFailed)") : out();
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
if (is("rest") && of("--url").includes("/backupVaults/purser-outside/backupInstances")) w.copies ? out(JSON.stringify({ value: w.copies })) : gone();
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
export function owner(more: Partial<Azure>, args: string[], typed = "", tools = process.cwd()) {
  const at = join(dir, `w${++n}`), world = join(at, "world.json"), calls = join(at, "calls");
  mkdirSync(join(at, "tmp"), { recursive: true }); writeFileSync(world, JSON.stringify({ secrets: {}, open: [], rights: [], ...more })); writeFileSync(calls, "");
  const again = (words: string[], input = "") => {
    const r = spawnSync("bash", ["infra/azure/owner.sh", ...words], { encoding: "utf8", input, env: { PATH: `${join(dir, "bin")}:${process.env.PATH}`, WORLD: world, CALLS: calls, TMPDIR: join(at, "tmp"), HOME: at, PURSER_TOOLS: tools, POLL_SECONDS: "0", OWNER_TRIES: "5" } });
    return { status: r.status, out: r.stdout, said: r.stderr, world: JSON.parse(readFileSync(world, "utf8")) as Azure, calls: readFileSync(calls, "utf8"), /** What is left in the temporary folder, without the cache that tsx keeps there. */ left: spawnSync("ls", ["-A", join(at, "tmp")], { encoding: "utf8" }).stdout.replace(/^tsx-(?:cache-)?\d+\n/gm, "") };
  };
  return { ...again(args, typed), again, at };
}
// In the shape Entra gives one, put together here so that no scanner takes it for a real one.
export const SECRET = ["Abc8Q", "made-up-value-of-a-secret-1234567"].join("~");

// The names are the meters of Microsoft's list as it was on 31 December 2026; the amounts too. The dearest that applies comes last.
export const meter = (meterName: string, retailPrice: number, unitOfMeasure = "1M") => ({ meterName, retailPrice, unitOfMeasure });
export const PRICES = [[meter("5.4 mini cd Inp Dz 1M Tokens", 0.0825), meter("5.4 mini Opt Dz 1M Tokens", 4.95), meter("5.4 mini Inp Gl 1M Tokens", 9), meter("5.4 mini Inp Batch Dz 1M Tokens", 8), meter("GPT 5.1 inp Dz 1M Tokens", 1.375), meter("GPT 5.1 opt Dz 1M Tokens", 11), meter("GPT 5.1 chat inp Dz 1M Tokens", 70)],
  [meter("gpt 4.1 Inp Data Zone Tokens", 0.0022, "1K"), meter("gpt 4.1 Outp Data Zone Tokens", 0.0088, "1K"), meter("S0 Pre-built Pages", 10, "1K"), meter("5.4 mini Inp Dz 1M Tokens", 0.825)]];
export const VERSIONS: Record<string, string> = { "gpt-5.4-mini": "2026-03-17", "gpt-5.1": "2025-11-13", "gpt-4.1": "2025-04-14" };
export const model = (name: string, more: object = {}, sku = "DataZoneStandard") => ({ kind: "OpenAI", model: { name, version: VERSIONS[name], lifecycleStatus: "GenerallyAvailable", deprecation: { inference: "2999-01-01T00:00:00Z" }, skus: [{ name: sku, usageName: `OpenAI.${sku}.${name}` }], ...more } });
export const MODELS = Object.keys(VERSIONS).map((m) => model(m)), room = (limit = 100) => Object.keys(VERSIONS).map((m) => ({ name: { value: `OpenAI.DataZoneStandard.${m}` }, currentValue: 0, limit }));
export const MAY = { models: MODELS, usage: room(), prices: PRICES }, FIRST = "owner@example.test\n\n\n";
export const taken = (out: string, parts: string) => rig(running({ environment: true, keys: { ...keys(), "fraud-lab-key": "v1" } } as unknown as World), { fresh: true }).run("parts_same", { PARTS: parts, PARTS_VALUES: out, SHOWN: "x" }).said;
export const SET = { openai: { endpoint: "https://purser-openai-tail.openai.azure.com", read: { model: "made-up-1", version: "2026-01-01", reasoning: true, input_usd_per_million: 1, output_usd_per_million: 2, max_output_tokens: 9000 }, review: { model: "made-up-2", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 2 } }, document_intelligence: { endpoint: "https://purser-documents-tail.cognitiveservices.azure.com", usd_per_1000_pages: 11 } };
export const KEY = `pck_${"a1".repeat(20)}`;
export const toolsOf = () => { const at = mkdtempSync(join(dir, "tools-")); mkdirSync(join(at, "docs/evals"), { recursive: true }); for (const f of ["src", "node_modules", "package.json", "tsconfig.json"]) symlinkSync(join(process.cwd(), f), join(at, f)); return at; };
export const RUNS = { env: { AZURE_READERS: JSON.stringify(SET) } };
export const ASK = { AZURE_ASK: JSON.stringify({ endpoint: "https://purser-openai-tail.openai.azure.com", model: { model: "gpt-5.4-mini", version: "2026-03-17", reasoning: true, input_usd_per_million: 0.825, output_usd_per_million: 4.95 }, day_usd: 1 }) };
export const LT = `pck_${"b2".repeat(20)}`, READY = { keyIs: LT, lab: { tenant: { slug: "load-test" } }, box: { invoices: { quota: 2000, remaining: 900 } }, secrets: { "load-test-key": LT } } satisfies Partial<Azure>;

/** What no command may do, whichever of its calls to Azure fails without a word: end without one, or leave a door open and not say which. Each call in a
 * short command; of a long one the first seven and every sixth after that; of a measurement, which starts a program each time, every seventh. */
export function speaksAtEveryEnd(w: Partial<Azure>, args: string[], typed = ""): void {
  const long = args[0] === "measure", tools = () => (long ? toolsOf() : process.cwd()), whole = owner({ ...w, breakAt: 9999 }, args, typed, tools()), calls = whole.world.calls!;
  expect([args, whole.status], whole.said).toEqual([args, 0]);
  for (let at = 1; at <= calls; at += long ? 7 : at < 8 ? 1 : 6) {
    const r = owner({ ...w, breakAt: at }, args, typed, tools());
    if (r.status !== 0) expect([args, at, r.said.trimEnd().split("\n").some((l) => l.startsWith("STOPPED: "))]).toEqual([args, at, true]);
    if (r.world.open.length || (r.world.readersOpen ?? []).length || (args[0] !== "ready" && r.world.rights.length)) expect([args, at, r.said]).toEqual([args, at, expect.stringContaining("LOOK: ") as string]);
  }
}
