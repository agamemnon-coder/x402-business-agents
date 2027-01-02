/* global require, process, console */
/* eslint-disable @typescript-eslint/no-require-imports -- run by a shell script as `az`, `curl` and `skopeo`, without a transform */
// Azure's CLI, curl and skopeo, as far as infra/azure/deploy.sh asks them (test/azure-deploy.test.ts). The world is a JSON
// file, WORLD, which it reads and changes; every call is written to CALLS. No network.
"use strict";
const fs = require("node:fs");
const [tool, ...args] = process.argv.slice(2);
const w = JSON.parse(fs.readFileSync(process.env.WORLD, "utf8"));
const done = (out, code = 0) => { fs.writeFileSync(process.env.WORLD, JSON.stringify(w)); if (out !== undefined) console.log(typeof out === "string" ? out : JSON.stringify(out)); process.exit(code); };
const fail = (words, code = 1) => { console.error(words); done(undefined, code); };
const after = (name) => args[args.indexOf(name) + 1];
fs.appendFileSync(process.env.CALLS, `${tool} ${args.join(" ")}\n`);

if (tool === "curl") {
  const url = args.find((a) => a.startsWith("https://"));
  if (url.includes("audience=")) done({ value: "the-token" });
  done(url.endsWith("/-/ready") ? w.ready ?? "{\"state\":\"ready\"}" : JSON.stringify({ version: w.serves }));
}
if (tool === "skopeo") {
  if (args[0] === "copy") fs.writeFileSync(after("--digestfile"), w.digest ?? `sha256:${"a".repeat(64)}`);
  done();
}
const line = args.join(" ");
const SUB = "/subscriptions/11111111-2222-4333-8444-555555555555/resourceGroups/purser-azure";
// "fails": the next n questions of this kind (a word in the call) get no answer, as on a lost connection or a 5xx.
for (const [word, n] of Object.entries(w.fails ?? {})) if (n > 0 && line.includes(word)) { w.fails[word]--; fail(`ERROR: (ServiceUnavailable) try again, about ${SUB} and the object 99999999-aaaa-4bbb-8ccc-dddddddddddd`); }
if (line.startsWith("group list")) done(w.groups ?? "purser-azure");
if (line.startsWith("group show")) done(w.groupIs ?? SUB);
if (line.startsWith("resource list") && line.includes("containerApps")) done(String(w.servers ?? (w.app ? 1 : 0)));
// What stands there of a part: each piece has the part's name as a tag.
if (line.startsWith("resource list") && line.includes("tags.part")) done((w.pieces ?? []).join("\n"));
// The vault of Azure Backup, and the store that the copy comes from (services/defence-outside.bicep).
if (line.startsWith("resource list") && line.includes("backupVaults")) done(w.apart && (!w.apartIs || !line.includes("name=='purser-outside'")) ? w.apartIs ?? "purser-outside" : "");
if (line.startsWith("resource list") && line.includes("purserblobs")) done("purserblobstail123");
if (line.startsWith("resource list")) done(after("--query").startsWith("[?starts_with") ? (w.kek ? "purser-kek-tail123" : "") : after("--resource-type").endsWith("vaults") ? "purser-tail123" : "pursertail123");
if (line.startsWith("acr repository list")) done((w.repositories ?? []).join("\n"));
if (line.startsWith("acr repository delete")) { w.repositories = w.repositories.filter((r) => r !== after("--repository")); done(); }
if (line.startsWith("acr login")) done("registry-token");
if (line.startsWith("deployment group what-if")) done({ changes: w.changes ?? [] });
// The newest foundation; nothing at all when none was made.
if (line.startsWith("deployment group list")) done(w.kek && !w.behind ? { registry: { value: "pursertail123" }, vaultKey: { value: `https://purser-kek-tail123.vault.azure.net:443/keys/settings-1/${Object.keys(w.kek)[0]}` } } : "");
// Which pieces of a deployment failed, by the names of the modules in it (parts.bicep).
if (line.startsWith("deployment operation group list") && line.includes("-o json")) {
  // The whole of what failed: names, ids and words of Azure's among it, none of which the public log may show.
  const of = /--name (\S+)/.exec(line)[1], said = (code) => ({ status: "Failed", error: { code: "DeploymentFailed", target: `/subscriptions/${SUB}/x`, details: [{ code, message: `Resource 'purser-secret-name' in ${SUB}` }] } });
  const op = (type, name, code) => ({ id: `/subscriptions/${SUB}/op`, properties: { provisioningState: "Failed", targetResource: { id: `/subscriptions/${SUB}/${name}`, resourceType: type, resourceName: name }, statusMessage: said(code) } });
  done(JSON.stringify(of === "part-audit-copy" ? [op("Microsoft.Resources/deployments", "part-audit-copy-files", "InvalidTemplateDeployment")] : of.startsWith("part-") ? [op("Microsoft.Web/serverfarms", "purser-secret-name", "RequestDisallowedByAzure"), op("Microsoft.Authorization/roleAssignments", SUB, "RoleAssignmentExists"), { properties: { provisioningState: "Failed" } }]
    : (w.failedNow ?? []).map((n) => op("Microsoft.Resources/deployments", n, "LocationIsOfferRestricted"))));
}
if (line.startsWith("deployment operation group list")) done((w.failedNow ?? []).join("\n"));
if (line.startsWith("deployment group")) {
  if (args[2] === "show") done(w.outputs === undefined ? { settings: { value: [] }, secrets: { value: [] } } : w.outputs);
  const one = args[2] === "create" && /purser-(parts|foundation)-/.exec(after("--name") ?? "")?.[1];
  if (args[2] === "create" && one === "parts" && (w.unseenPart ?? 0) > 0) { w.unseenPart--; fail(`ERROR: {"code": "DeploymentFailed", "details": [{"code": "PrincipalNotFound", "message": "Principal ${SUB} does not exist in the directory"}]}`); }
  if (args[2] === "create" && one === "parts" && w.failing) {
    const on = JSON.parse(fs.readFileSync(after("--parameters").slice(1), "utf8")).parameters.on.value, module = (n) => (w.failing[n] === true ? `part-${n.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}` : w.failing[n]);
    w.failedNow = on.filter((n) => w.failing[n]).map(module);
    if (w.failedNow.length) fail(`ERROR: {"code": "DeploymentFailed", "details": [{"code": "LocationIsOfferRestricted", "message": "about ${SUB}/x"}]}`);
  }
  if (one === "parts" && w.refusesPart) fail(`ERROR: {"code": "InvalidTemplateDeployment", "message": "about ${SUB}/x"}`);
  if (one) w[`${one}Given`] = JSON.parse(fs.readFileSync(after("--parameters").slice(1), "utf8")).parameters;
  // The copy of the audit logs comes with the job that sets it up (infra/azure/services/auditCopy-job.bicep).
  if (one === "parts" && w.partsGiven.on.value.includes("auditCopy")) w.jobs = { ...w.jobs, "purser-audit-copy": w.jobs?.["purser-audit-copy"] ?? [] };
  if (args[2] === "create" && line.includes("jobs.json")) w.jobsGiven = JSON.parse(fs.readFileSync(after("--parameters").slice(1), "utf8")).parameters;
  if (one === "foundation" && (w.fence ?? 0) > 0) { w.fence--; fail(`ERROR: {"code": "DeploymentFailed", "details": [{"code": "Forbidden", "message": "about ${SUB}/x", "innererror": {"code": "ForbiddenByFirewall"}}]}`); }
  if (one === "foundation") w.shut = false;
  if (args[2] === "create" && line.includes("app.json") && (w.unseen ?? 0) > 0) { w.unseen--; fail(`ERROR: {"code": "InvalidParameterValueInContainerTemplate", "message": "Unable to get value using Managed identity ${SUB}/x for secret session-secret"}`); }
  if (w.refuses) fail(`ERROR: {"code": "InvalidTemplate", "message": "about ${SUB}/x"}`);
  const template = after("--template-file");
  if (args[2] === "create" && template.endsWith("app.json")) {
    const p = JSON.parse(fs.readFileSync(after("--parameters").slice(1), "utf8")).parameters;
    // The look at the settings alone (app.bicep, serve): a job, and no server.
    if (p.serve?.value === false) { w.checkGiven = p; w.jobs = { ...w.jobs, "purser-settings-check": w.jobs?.["purser-settings-check"] ?? [] }; done(); }
    w.app ??= { revisions: {} };
    w.app.given = p;
    // What Azure would do if nobody had stopped the old one.
    w.twoAtOnce = Object.values(w.app.revisions).some((r) => r.active || r.replicas > 0);
    w.app.revisions[`purser--${p.suffix.value}`] = { active: true, replicas: 1, health: w.newHealth ?? "Healthy", image: p.image.value };
  }
  done();
}
// The logs: what a job said comes late, and to nobody without a right to read it.
if (args[0] === "rest" && after("--url").startsWith("https://api.loganalytics.io/")) {
  w.asked = JSON.parse(fs.readFileSync(after("--body").slice(1), "utf8")).query;
  if (w.logsShut) fail(`ERROR: Forbidden({"error":{"code":"InsufficientAccessError","message":"about ${SUB}"}})`);
  if ((w.saidAfter ?? 0) > 0) { w.saidAfter--; done({ tables: [{ name: "PrimaryResult", columns: [{ name: "Log", type: "string" }], rows: [] }] }); }
  done({ tables: [{ name: "PrimaryResult", columns: [{ name: "Log", type: "string" }], rows: (w.jobSaid ?? []).slice(0, w.saidParts?.shift()).map((l) => [typeof l === "string" ? l : JSON.stringify(l)]) }] });
}
if (args[0] === "rest") {
  const method = after("--method"), path = /providers\/([^?]+)/.exec(after("--url"))[1];
  const notFound = () => fail(`ERROR: Not Found({"error":{"code":"ResourceNotFound","message":"${SUB}"}})`, 3);
  // What lies in a vault: nobody has seen yet how Azure's management says that it does not. "missing" is that answer, a 404 without any body unless a test says otherwise.
  const notInVault = () => fail(w.missing ?? "ERROR: Not Found", 3);
  // An address without a group in it is a 404 too, and says nothing about what is in the group.
  if (!after("--url").includes(SUB)) fail(`ERROR: Not Found({"error":{"code":"InvalidResourceType","message":"no such type"}})`);
  if (w.down && path.includes(w.down)) fail(`ERROR: Internal Server Error ${SUB}`);
  if (path.endsWith("workspaces/purser-logs")) { if (w.noLogs) notFound(); done({ properties: { customerId: "44444444-5555-4666-8777-888888888888" } }); }
  if (path.endsWith("managedEnvironments/purser")) { if (!w.environment) notFound(); done({}); }
  let m;
  if (w.apartGone && path.includes("backupVaults/purser-outside/")) fail(`ERROR: ${w.apartGone.endsWith("NotFound") ? "Not Found" : "Forbidden"}({"error":{"code":"${w.apartGone}","message":"${SUB}"}})`, 3);
  if (path.endsWith("backupVaults/purser-outside/backupInstances")) done({ value: w.apart });
  if (path.endsWith("backupVaults/purser-outside/deletedBackupInstances")) done({ value: w.apartDeleted ?? [] });
  if (path.endsWith("storageAccounts/purserblobstail123/objectReplicationPolicies")) done({ value: w.replicates ?? [] });
  if (method === "delete" && /roleAssignments\//.test(path)) { const id = after("--url").replace("https://management.azure.com", "").replace(/\?.*$/, ""); w.rights = w.rights.filter((r) => r.id !== id); done(); }
  // Two at a time where the test wants pages, with an address for the next as Azure writes it.
  const list = (all) => { const from = Number(/skip=(\d+)/.exec(after("--url"))?.[1] ?? 0), size = w.pages ?? 1_000; done({ value: all.slice(from, from + size), nextLink: from + size < all.length ? w.nextLink ?? `https://management.azure.com${SUB}/providers/${path}?api-version=x&skip=${from + size}` : null }); };
  // A deployment inside Azure goes on by itself, whoever started it: after so many questions it has made its server.
  if (/Microsoft\.Resources\/deployments$/.test(path)) {
    for (const d of w.deployments ?? []) if (d.makesAfter !== undefined && d.state === "Running" && d.makesAfter-- <= 0) { d.state = "Succeeded"; w.app ??= { revisions: {} }; w.app.revisions[d.makes] = { active: true, replicas: 1, health: "Healthy" }; }
    list((w.deployments ?? []).map((d) => ({ name: d.name, properties: { provisioningState: d.state } })));
  }
  if ((m = /Microsoft\.Resources\/deployments\/([^/]+)\/cancel$/.exec(path))) {
    const d = w.deployments.find((x) => x.name === m[1]);
    if (d.state !== "Running" || d.stubborn) fail(`ERROR: Conflict({"error":{"code":"DeploymentCannotBeCancelled","message":"${SUB}"}})`);
    d.state = "Canceled";
    // What it had asked for already is still made.
    if (d.asked) { w.app ??= { revisions: {} }; w.app.changing = 2; w.app.then = d.makes; }
    done();
  }
  if (/vaults\/purser-kek-tail123\/keys$/.test(path)) list([{ name: "settings-0" }, { name: "settings-1" }]);
  if ((m = /keys\/([^/]+)\/versions$/.exec(path))) list(m[1] === "settings-1" ? Object.keys(w.kek ?? {}).map((name) => ({ name })) : [{ name: "0".repeat(32) }]);
  if ((m = /keys\/([^/]+)\/versions\/([^/]+)$/.exec(path))) { const k = m[1] === "settings-1" ? w.kek?.[m[2]] : undefined; if (!k) notInVault(); done({ properties: { attributes: { enabled: k === "on" }, keyUriWithVersion: `https://purser-kek-tail123.vault.azure.net:443/keys/settings-1/${m[2]}` } }); }
  // A vault that a first start of before 30 Dec 2026 left behind: shut for Azure's management too, until a foundation opens it.
  if (/vaults\/purser-tail123$/.test(path)) done({ properties: { networkAcls: { bypass: w.shut ? "None" : "AzureServices", defaultAction: "Deny" } } });
  if (w.shut && /vaults\/purser-tail123\/secrets/.test(path)) fail(`ERROR: Forbidden({"error":{"code":"Forbidden","message":"about ${SUB}","innererror":{"code":"ForbiddenByFirewall"}}})`);
  // As in Microsoft's example of this list: no tags.
  if (/vaults\/purser-tail123\/secrets$/.test(path)) list(w.listed ?? Object.keys(w.keys ?? {}).filter((name) => w.keys[name]).map((name) => ({ name })));
  if ((m = /secrets\/(.+)$/.exec(path))) { if (!w.keys?.[m[1]]) notInVault(); done({ properties: { secretUriWithVersion: `https://purser-tail123.vault.azure.net/secrets/${m[1]}/${w.keys[m[1]]}` }, tags: w.tags?.[m[1]] }); }
  if (path === "Microsoft.ManagedIdentity/userAssignedIdentities/purser-server") done({ properties: { principalId: w.principal ?? "33333333-3333-4333-8333-333333333333" } });
  if (path === "Microsoft.ManagedIdentity/userAssignedIdentities/purser-fraud-lab") { if (!w.lab) notFound(); done({ properties: { principalId: w.lab } }); }
  if (path === "Microsoft.Authorization/roleAssignments") list(w.rights ?? []);
  // The roles somebody made here (owner.sh ready), and never Azure's own when only those are asked for.
  if (path === "Microsoft.Authorization/roleDefinitions") list(after("--url").includes("$filter=type%20eq%20'CustomRole'") ? (w.ownRoles ?? ["fd3e5824-fefb-4774-8724-fafb55163baf", "6e0c1b52-3f0e-4b57-9a86-5d1c7f2b9a04"]).map((name) => ({ name })) : [{ name: "built-in" }]);
  if ((m = /jobs\/([^/]+)\/start$/.exec(path))) { if (w.refusesStart) fail(`ERROR: Bad Request({"error":{"code":"ContainerAppImageRequired","message":"${SUB}"}})`); w.jobs[m[1]].push({ name: `${m[1]}-${w.jobs[m[1]].length}-new`, properties: { status: "Running" } }); done(); }
  if ((m = /jobs\/([^/]+)\/executions$/.exec(path))) {
    if (!w.jobs?.[m[1]]) notFound();
    const value = JSON.parse(JSON.stringify(w.jobs[m[1]])), last = w.jobs[m[1]].at(-1);
    if (last?.name.endsWith("-new")) last.properties.status = w.jobEnds ?? "Succeeded";
    list(value);
  }
  if ((m = /jobs\/([^/]+)$/.exec(path))) { if (!w.jobs?.[m[1]]) notFound(); if (method === "delete") { delete w.jobs[m[1]]; done(); } done({ properties: { template: { containers: [{ image: w.jobImage ?? "" }] } } }); }
  if (!w.app) notFound();
  if (/containerApps\/purser$/.test(path) && w.app.changing) { if (--w.app.changing === 0 && w.app.then) w.app.revisions[w.app.then] = { active: true, replicas: 1, health: "Healthy" }; done({ properties: { provisioningState: "InProgress" } }); }
  if (/containerApps\/purser$/.test(path)) done({ properties: { provisioningState: w.app.state ?? "Succeeded", latestRevisionName: w.app.latest ?? Object.keys(w.app.revisions).at(-1) ?? "", template: { containers: [{ env: w.app.env ? w.app.env.map((name) => ({ name, value: "x" })) : w.app.given?.vaultKey ? [{ name: "PURSER_AZURE_VAULT_KEY", value: w.app.given.vaultKey.value }] : [] }] }, configuration: { secrets: Object.entries(w.app.given?.keyUrls?.value ?? {}).map(([name, keyVaultUrl]) => ({ name, keyVaultUrl })), ingress: { fqdn: "purser.made-up.swedencentral.azurecontainerapps.io" } } } });
  if ((m = /revisions\/([^/]+)\/deactivate$/.exec(path))) { w.app.revisions[m[1]].active = false; done(); }
  if ((m = /revisions\/([^/]+)\/replicas$/.exec(path))) {
    const r = w.app.revisions[m[1]];
    if (r.noList) { if (!r.active) r.replicas = Math.max(0, r.replicas - 1); notFound(); }
    const value = Array.from({ length: r.replicas }, () => ({ name: "r" }));
    // A container takes its time to end.
    if (!r.active && r.replicas && !w.stuck) r.replicas--;
    done({ value });
  }
  const shown = ([name, r]) => ({ name, properties: { active: r.active, replicas: r.replicas, template: { containers: [{ image: r.image ?? "" }] }, healthState: r.health, runningState: r.health === "Healthy" ? "RunningAtMaxScale" : "Failed" } });
  if (/revisions$/.test(path) && method === "get") list(Object.entries(w.app.revisions).map(shown));
  if ((m = /revisions\/([^/]+)$/.exec(path))) { if (!w.app.revisions[m[1]]) notFound(); done(shown([m[1], w.app.revisions[m[1]]])); }
}
done();
