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
if (line.startsWith("group list")) done(w.groups ?? "purser-azure");
if (line.startsWith("group show")) done("/subscriptions/the-subscription/resourceGroups/purser-azure");
if (line.startsWith("resource list")) done(after("--resource-type").endsWith("vaults") ? "purser-tail123" : "pursertail123");
if (line.startsWith("acr login")) done("registry-token");
if (line.startsWith("deployment group what-if")) done({ changes: w.changes ?? [] });
if (line.startsWith("deployment group")) {
  if (w.refuses) fail(`ERROR: {"code": "InvalidTemplate", "message": "about /subscriptions/the-subscription/x"}`);
  const template = after("--template-file");
  if (args[2] === "create" && template.endsWith("app.json")) {
    const p = JSON.parse(fs.readFileSync(after("--parameters").slice(1), "utf8")).parameters;
    w.app ??= { revisions: {} };
    w.app.given = p;
    // What Azure would do if nobody had stopped the old one.
    w.twoAtOnce = Object.values(w.app.revisions).some((r) => r.active || r.replicas > 0);
    w.app.revisions[`purser--${p.suffix.value}`] = { active: true, replicas: 1, health: w.newHealth ?? "Healthy" };
  }
  done();
}
if (args[0] === "rest") {
  const method = after("--method"), path = /providers\/([^?]+)/.exec(after("--url"))[1];
  const notFound = () => fail(`ERROR: Not Found({"error":{"code":"ResourceNotFound","message":"/subscriptions/the-subscription"}})`, 3);
  if (w.down && path.includes(w.down)) fail("ERROR: Internal Server Error /subscriptions/the-subscription");
  let m;
  if ((m = /secrets\/(.+)$/.exec(path))) { if (!w.keys?.[m[1]]) notFound(); done({ properties: { secretUriWithVersion: `https://purser-tail123.vault.azure.net/secrets/${m[1]}/${w.keys[m[1]]}` } }); }
  if ((m = /jobs\/([^/]+)\/start$/.exec(path))) { w.jobs[m[1]].push({ name: `${m[1]}-new`, properties: { status: "Running" } }); done(); }
  if ((m = /jobs\/([^/]+)\/executions$/.exec(path))) {
    if (!w.jobs?.[m[1]]) notFound();
    const value = JSON.parse(JSON.stringify(w.jobs[m[1]])), last = w.jobs[m[1]].at(-1);
    if (last?.name.endsWith("-new")) last.properties.status = w.jobEnds ?? "Succeeded";
    done({ value });
  }
  if (!w.app) notFound();
  if (/containerApps\/purser$/.test(path)) done({ properties: { configuration: { secrets: Object.entries(w.app.given?.keyUrls?.value ?? {}).map(([name, keyVaultUrl]) => ({ name, keyVaultUrl })), ingress: { fqdn: "purser.made-up.swedencentral.azurecontainerapps.io" } } } });
  if ((m = /revisions\/([^/]+)\/deactivate$/.exec(path))) { w.app.revisions[m[1]].active = false; done(); }
  if ((m = /revisions\/([^/]+)\/replicas$/.exec(path))) {
    const r = w.app.revisions[m[1]], value = Array.from({ length: r.replicas }, () => ({ name: "r" }));
    // A container takes its time to end.
    if (!r.active && r.replicas && !w.stuck) r.replicas--;
    done({ value });
  }
  const shown = ([name, r]) => ({ name, properties: { active: r.active, healthState: r.health, runningState: r.health === "Healthy" ? "RunningAtMaxScale" : "Failed" } });
  if (/revisions$/.test(path) && method === "get") done({ value: Object.entries(w.app.revisions).map(shown) });
  if ((m = /revisions\/([^/]+)$/.exec(path))) { if (!w.app.revisions[m[1]]) notFound(); done(shown([m[1], w.app.revisions[m[1]]])); }
}
done();
