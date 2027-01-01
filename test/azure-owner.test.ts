// The owner's own steps for the parts of the Azure sandbox (infra/azure/owner.sh), run for real in bash against a stand-in for
// Azure's CLI that keeps a small world in a file. What it prints for AZURE_PARTS_VALUES is asked of infra/azure/deploy.sh. No
// network. Whether Azure does what the stand-in does is known only after the first real use.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { APP, FROM, ME, owner, SECRET } from "./support/azureOwner.js";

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
    // Before the yes: in which subscription, all that it costs with what comes along, and what was done already.
    const before = r.said.split("What is there stays")[0]!;
    for (const x of ["in the subscription Made-up money", "Azure Backup", "about 12", "sentinel", "0 to 26", "at most about 50 euro a month", "five kinds of service were switched on"]) expect(before, x).toContain(x);
    expect(before.indexOf("at most about 50")).toBeLessThan(before.indexOf("Done."));
    expect(before).not.toMatch(/Nothing is made yet:/);
    for (const [more, words] of [[{ noKinds: true }, /did not switch on .*Nothing was made/], [{ noName: true }, /did not say which subscription this is/]] as const) { const x = owner({ tell: "x@y.example", ...more }, ["defence"], "yes\n"); expect([x.status, x.said]).toEqual([1, expect.stringMatching(words)]); expect(x.calls).not.toContain("deployment sub create"); }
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

  it("stops, and says so, without the group, with no vault or two, and with an address that is none; and says when it could not shut the vault", () => {
    expect(owner({ group: false }, ["ready"])).toMatchObject({ status: 1, said: expect.stringContaining("there is no group") });
    for (const vaults of [0, 2]) expect(owner({ vaults }, ["word"])).toMatchObject({ status: 1, said: expect.stringContaining("not exactly one vault for the secrets") });
    expect(owner({}, ["values"], "nobody\n")).toMatchObject({ status: 1, out: "" });
    expect(owner({ shutFails: true }, ["word"]).said).toContain(`may still let ${FROM} in`);
    expect(owner({}, [])).toMatchObject({ status: 2, calls: "", said: expect.stringContaining("bash owner.sh ready") });
  });
});
