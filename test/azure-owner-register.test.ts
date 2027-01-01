// The owner's registrations at Microsoft and the packages to upload (infra/azure/owner.sh register, package), on the stand-in of ./support/azureOwner.ts. No network.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PANE_CLIENTS, TAB_CLIENTS } from "../cloud/node-host/azure/teamsToken.js";
import { resourceOf } from "../scripts/teams-package.js";
import { keys, rig, running, type World } from "./support/azureRig.js";
import { owner } from "./support/azureOwner.js";

describe("the owner's steps for Azure's parts: Microsoft 365, Teams and Copilot", { timeout: 150_000 }, () => {
  it("register: Outlook gets the six rights a person gives and no more, Teams none; both prove themselves with the server's identity; a second time changes nothing", () => {
    const r = owner({}, ["register", "m365"]), id = Object.keys(r.world.apps!)[0]!, host = "https://purser.made-up.swedencentral.azurecontainerapps.io";
    expect([r.status, r.said]).toEqual([0, expect.stringContaining("without a secret")]);
    const web = (back: string) => ({ redirectUris: [`${host}${back}`], implicitGrantSettings: { enableAccessTokenIssuance: false, enableIdTokenIssuance: false } });
    const proof = [{ name: "purser-server", issuer: "https://login.microsoftonline.com/99999999-9999-4999-8999-999999999999/v2.0", subject: "88888888-8888-4888-8888-888888888888", audiences: ["api://AzureADTokenExchange"] }];
    expect(r.world.apps![id]).toMatchObject({ name: "Purser", audience: "AzureADMyOrg", person: true, isFallbackPublicClient: false, web: web("/v1/m365/callback"), proof });
    // What the page of the part names, word for word. The right to write the label is not one of them: an owner gives it apart, when the label is switched on.
    const named = [.../\*\*Delegated permissions\*\*: ([\s\S]*?); and `Mail\.ReadWrite` only where the label/.exec(readFileSync("infra/azure/services/m365.md", "utf8"))![1]!.matchAll(/`([\w.]+)`/g)].map((m) => m[1]!);
    expect((r.world.apps![id]!.requiredResourceAccess as { resourceAccess: { id: string; type: string }[] }[]).map((x) => x.resourceAccess)).toEqual([expect.arrayContaining(named.map((v) => ({ id: `id-of-${v}`, type: "Scope" })))]);
    expect((r.world.apps![id]!.requiredResourceAccess as { resourceAccess: unknown[] }[])[0]!.resourceAccess).toHaveLength(named.length);
    expect(named).toHaveLength(6); expect(JSON.stringify([r.world.apps, r.world.grants])).not.toContain("Mail.ReadWrite");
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
});
