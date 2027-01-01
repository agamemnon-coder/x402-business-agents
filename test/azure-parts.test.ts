// The parts beside the server of the Azure sandbox: which are on, what they cost, and what is made of them (infra/azure/parts.json,
// parts.bicep, deploy.sh). Each step runs for real against stand-ins (./support/azureRig.ts); the templates are read as text,
// and compiled by the workflow. No network. What Azure itself does is known only after a first real run.
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { COPILOT_NAME } from "../cloud/node-host/azure/copilotSettings.js";
import { M365_NAMES } from "../cloud/node-host/azure/m365Settings.js";
import { TEAMS_NAMES } from "../cloud/node-host/azure/teamsSettings.js";
import { MADE_UP } from "../cloud/node-host/settings.js";
import { fallbackRecorded, type OptionalFallback } from "../src/compliance/recordedServices.js";
import { keys, rig, running, SECRETLY, visible, type World } from "./support/azureRig.js";

interface Rule { is: string; like?: string; must?: boolean }
interface Part { name: string; not_yet?: string; what: string; euro: [number, number]; and?: string; page: string; providers: string[]; needs: string[]; right?: string; secret?: string; values: Record<string, Rule> }
const text = (f: string) => readFileSync(`infra/azure/${f}`, "utf8"), LIST = JSON.parse(text("parts.json")) as { read_on: string; server: { euro: [number, number]; providers: string[] }; parts: Part[] };
const names = LIST.parts.map((p) => p.name), part = (n: string) => LIST.parts.find((p) => p.name === n)!;
/** Three are a switch in the server and no service of Azure's, so they have no template. */
const SWITCHES = ["copilot", "about", "live", "openCompany"];
/** The parts that can be on now, and each one's template in services/. */
const CAN = LIST.parts.filter((p) => !p.not_yet), can = CAN.map((p) => p.name), template = (p: Part) => p.page.replace(/md$/, "bicep");
/** A part's template and the ones it is made of. */
const templates = (p: Part): string[] => { const of = (f: string): string[] => [f, ...[...text(f).matchAll(/^module \w+ '([\w-]+\.bicep)'/gm)].flatMap((m) => of(`services/${m[1]!}`))]; return of(template(p)); };

/** Parts the server is told nothing of: nothing in it asks them, and it runs the same without. */
const BESIDE = ["sentinel", "load"];
/** As the what-if and the page both print it. */
const price = (p: Part) => `${p.euro[0] === p.euro[1] ? p.euro[0] : p.euro.join(" to ")}${p.and ? `, and ${p.and}` : ""}`;

const GUID = "44444444-4444-4444-8444-444444444444", OTHER = "55555555-5555-4555-8555-555555555555";
const VALUES = {
  companies: ["bakery-test", "fraud-lab", "live-stage", "open-company"],
  monitor: { tell: "owner@made-up.example, second@made-up.example", budgetAMonth: 150, budgetFrom: "2027-01-01" },
  mail: { droppers: [OTHER], dropFrom: ["203.0.113.7"] },
  m365: { directory: GUID, clientId: OTHER, proof: "secret" },
  events: { stateDigests: ["ab".repeat(32)] },
  teams: { directory: GUID, clientId: OTHER, proof: "identity" },
  readers: { read: { model: "made-up", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 4 }, review: { model: "other", version: "2026-01-03", reasoning: true, input_usd_per_million: 2, output_usd_per_million: 8 }, usdPer1000Pages: 10 },
  ask: { model: { model: "made-up", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 4 } },
  fraudlab: { company: "fraud-lab" },
  live: { company: "live-stage" },
  openCompany: { company: "open-company" },
  evidence: { administrator: OTHER },
};
const all = (over: Record<string, unknown> = {}, on = can.join(" ")) => ({ PARTS: on, PARTS_VALUES: JSON.stringify({ ...VALUES, ...over }) });
const there = (more: object = {}) => running({ environment: true, keys: { ...keys(), "m365-client-secret": "v1", "azure-events-state": "v4", "fraud-lab-key": "v7", "load-test-key": "v1" }, ...more } as unknown as World);
const shown = (r: ReturnType<typeof rig>) => /^parts=([0-9a-f]{64})$/m.exec(r.gave())![1]!;

describe("none on, as it is until the owner says otherwise", { timeout: 60_000 }, () => {
  it("nothing of a part is made or given to the server, the keys have no key in an HSM, and the page says what each would cost", () => {
    const r = rig(there(), { fresh: true }), w = r.run("what_if");
    expect(w.status, w.said).toBe(0);
    for (const p of LIST.parts) expect(w.said).toContain(`| off | \`${p.name}\` | ${p.what} |`);
    expect(w.said).toContain("Together, for what is on: about 53 to 100 euro a month");
    expect(w.said).not.toMatch(/\*\*on\*\*|### The parts/);
    for (const s of ["parts_same", "foundation", "push_server", "parts", "app_valid", "stop_old", "app", "healthy", "rights"]) { const o = r.run(s, { SHOWN: shown(r) }); expect(o.status, `${s}: ${o.said}`).toBe(0); }
    const made = r.world();
    expect([made.foundationGiven, made.partsGiven]).toEqual([{ wrappingKeys: { value: [] }, outsideCopy: { value: false } }, undefined]);
    expect(made.app!.given).toMatchObject({ partSettings: { value: [] }, partSecrets: { value: [] } });
    expect(r.calls()).not.toContain("purser-parts-");
  });

  it("the templates themselves have every part off", () => {
    expect(text("foundation.bicep")).toMatch(/^param wrappingKeys array = \[\]$/m);
    const modules = [...text("parts.bicep").matchAll(/^module (\w+) 'services\/(\w+)\.bicep' = (.*)$/gm)];
    // The vault is the foundation's, and Copilot and the page about the sandbox are switches in the server and no service.
    expect(modules.map((m) => m[1]).sort()).toEqual(names.filter((n) => n !== "vault" && !SWITCHES.includes(n)).sort());
    for (const [, name, file, how] of modules) expect([`services/${file}.bicep`, how]).toEqual([template(part(name!)), `if (contains(on, '${name}')) {`]);
    expect(text("app.bicep")).toMatch(/^param partSettings array = \[\]\nparam partSecrets array = \[\]$/m);
    // Every template of a part is reached from one that is compiled, and so is in the checksums.
    const services = readdirSync("infra/azure/services").filter((x) => x.endsWith(".bicep")), reached = new Set(services.filter((f) => ["foundation.bicep", "parts.bicep", "jobs.bicep"].some((t) => text(t).includes(`'services/${f}'`))));
    for (const c of reached) for (const f of services) if (new RegExp(`^module \\w+ '${f}' =`, "m").test(text(`services/${c}`))) reached.add(f);
    expect([...reached].sort()).toEqual(services.sort());
  });
});

describe("switched on, in one place", { timeout: 60_000 }, () => {
  it("shown with its price before the second approval; made while the old server runs; its settings go to the new one", () => {
    const outputs = { settings: { type: "Array", value: [{ name: "AZURE_MAIL_DOMAIN", value: "mail.invalid" }, { name: "AZURE_EVENTS_STATE", secretRef: "azure-events-state" }] }, secrets: { type: "Array", value: [{ name: "azure-events-state", keyVaultUrl: "https://purser-tail123.vault.azure.net/secrets/azure-events-state/v4", identity: "x" }] } };
    const r = rig(there({ outputs }), { fresh: true }), w = r.run("what_if", all());
    expect(w.status, w.said).toBe(0);
    for (const p of CAN) expect(w.said).toContain(`| **on** | \`${p.name}\` | ${p.what} | ${price(p)} |`);
    const sum = [0, 1].map((i) => Math.ceil([LIST.server, ...CAN].reduce((n, p) => n + p.euro[i as 0 | 1], 0)));
    expect(w.said).toContain(`about ${sum.join(" to ")} euro a month before VAT, at the list prices of ${LIST.read_on}`);
    expect(w.said).toContain("### The parts\n");
    // What the vault holds under a secret's name is the one thing the run cannot judge, so the person who approves is told.
    expect([...w.said.matchAll(/in the vault under `([a-z0-9-]+)`; whether it is right cannot be seen from here/g)].map((m) => m[1])).toEqual(["m365-client-secret", "azure-events-state", "fraud-lab-key", "load-test-key"]);
    expect(w.said).toMatch(/`m365-client-secret`; [^\n]+The new server looks at its form before the old one is stopped/);
    expect(w.said).toMatch(/`fraud-lab-key`; [^\n]+The lab looks at it first, at night/);
    expect(w.said).toMatch(/`load-test-key`; [^\n]+The load looks at it first, when you start one/);
    // Shown, and nothing made: that is what the approval between the two jobs is for.
    expect(r.calls()).not.toMatch(/deployment group create|--method (?:post|delete)/);

    const go = (s: string, env = {}) => { const o = r.run(s, { ...env }); expect(o.status, `${s}: ${o.said}`).toBe(0); return o; };
    go("parts_same", { ...all(), SHOWN: shown(r) });
    for (const s of ["foundation", "push_server", "parts"]) go(s);
    // The old server still serves.
    expect(r.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
    for (const s of ["app_valid", "stop_old", "app", "healthy", "rights"]) go(s);
    const { foundationGiven, partsGiven, app } = r.world() as World & { partsGiven: Record<string, { value: unknown }> };
    expect(foundationGiven).toEqual({ wrappingKeys: { value: ["settings-1"] }, outsideCopy: { value: true } });
    expect(partsGiven.on!.value).toEqual(can.filter((n) => n !== "vault"));
    expect([partsGiven.tell!.value, partsGiven.open!.value]).toEqual([VALUES.monitor.tell, true]);
    expect(app!.given).toMatchObject({ partSettings: { value: outputs.settings.value }, partSecrets: { value: outputs.secrets.value } });
  });

  it("nobody's e-mail address, no identifier and no address is in what the public log shows, nor on a command line", () => {
    const r = rig(there(), { fresh: true }), w = r.run("what_if", all()), s = r.run("parts_same", { ...all(), SHOWN: shown(r) }), p = r.run("parts");
    for (const x of ["made-up.example", GUID, OTHER, "203.0.113.7", "ab".repeat(32)]) { expect(visible(w.said + s.said + p.said), x).not.toContain(x); expect(r.calls(), x).not.toContain(x); }
    expect(visible(w.said + s.said + p.said)).not.toMatch(SECRETLY);
    // GitHub is told to blot them out as well, whatever else would print them.
    for (const x of [VALUES.monitor.tell, GUID, OTHER, "203.0.113.7", "ab".repeat(32)]) for (const o of [w, s]) expect(o.said, x).toContain(`::add-mask::${x}\n`);
    // And the e-mail addresses are not among the values a deployment shows to whoever may read it at Azure.
    expect(JSON.stringify((r.world().partsGiven as Record<string, unknown>).values)).not.toContain("@");
    expect(text("parts.bicep")).toMatch(/@secure\(\)\n@description\([^\n]+\)\nparam tell string/);
  });

  it("what is told to a part that is off is not handed on, and the companies are, also with no part on", () => {
    const r = rig(there(), { fresh: true });
    r.run("parts_same", { ...all({}, "mail"), SHOWN: "x" });
    expect(r.run("parts").status).toBe(0);
    expect((r.world().partsGiven as { values: { value: object } }).values.value).toEqual({ companies: VALUES.companies, mail: VALUES.mail });
    const none = rig(there(), { fresh: true });
    none.run("parts_same", { ...all({}, ""), SHOWN: "x" });
    none.run("parts");
    expect((none.world().partsGiven as { on: unknown; values: { value: object } }).values.value).toEqual({ companies: VALUES.companies });
  });

  it("the ledger of proofs is the last in the order, and costs more than four times any other at its dearest: the what-if says so where it is approved", () => {
    const dearest = Math.max(...LIST.parts.filter((p) => p.name !== "evidence").map((p) => p.euro[1]));
    expect(names.at(-1)).toBe("evidence");
    expect(part("evidence").euro[0]).toBeGreaterThan(4 * dearest);
    expect(rig(there(), { fresh: true }).run("what_if", all({}, "evidence")).said).toMatch(/\| \*\*on\*\* \| `evidence` \| [^|]*It costs more than four times any other part \| 107 to 108 \|/);
  });

  it("the look from outside only where the internet reaches the server", () => {
    const r = rig(there(), { fresh: true });
    r.run("parts_same", { ...all({}, can.filter((n) => n !== "copilot").join(" ")), SHOWN: "x", ALLOWED_RANGES: "203.0.113.0/24" });
    r.run("parts");
    expect((r.world().partsGiven as { open: { value: boolean } }).open.value).toBe(false);
    expect(text("parts.bicep")).toMatch(/site: open \? /);
  });

  it("at a first start it is listed from the template: only what is on", () => {
    const w = rig({} as World, { fresh: true }).run("what_if", { ...all({}, "vault monitor"), WHAT: "first start" });
    expect(w.status, w.said).toBe(0);
    expect(w.said).toContain("### The parts\n\nCannot be compared yet: what it stands on is not there. It makes:\n\n- 1 × Microsoft.Insights/actionGroups\n");
    expect(w.said).not.toMatch(/Microsoft\.ServiceBus|DBforPostgreSQL/);
    // Whole, with what is a module inside the part's own: the job of the audit logs' copy.
    expect(rig({} as World, { fresh: true }).run("what_if", { ...all({}, "vault auditCopy"), WHAT: "first start" }).said).toContain("It makes:\n\n- 1 × Microsoft.App/jobs\n- 1 × Microsoft.Authorization/locks (not always)\n- 1 × Microsoft.DBforPostgreSQL/flexibleServers\n");
    // There is no vault yet to have a secret in, so a part that needs one is refused before anything is made.
    const early = rig({} as World, { fresh: true }).run("what_if", { ...all({}, "vault m365"), WHAT: "first start" });
    expect([early.status, early.said.includes("(m365-client-secret), and there is no vault before the first start")]).toEqual([1, true]);
    expect(rig({} as World, { fresh: true }).run("what_if", { ...all({ m365: { ...VALUES.m365, proof: "identity" } }, "vault m365"), WHAT: "first start" }).status).toBe(0);
  });

  it("teams@global is Teams with its bot outside the regions, and nothing else is changed by it", () => {
    const given = (parts: string, v: object = { teams: VALUES.teams }) => {
      const r = rig(there({ keys: { ...keys(), "teams-client-secret": "v1" } }), { fresh: true }), first = r.run("parts_same", { PARTS: parts, PARTS_VALUES: JSON.stringify(v), SHOWN: "x" });
      const o = r.run("parts", { PARTS: parts, PARTS_VALUES: JSON.stringify(v) }); return { first, o, on: (r.world().partsGiven as { on?: { value: string[] }; values?: { value: Record<string, unknown> } } | undefined) };
    };
    const plain = given("vault teams"), global = given("vault teams@global");
    expect(plain.o.status, plain.o.said).toBe(0); expect(global.o.status, global.o.said).toBe(0);
    expect(plain.on!.on!.value).toEqual(["teams"]); expect(global.on!.on!.value).toEqual(["teams"]);
    expect(plain.on!.values!.value.teams).toEqual(VALUES.teams);
    expect(global.on!.values!.value.teams).toEqual({ ...VALUES.teams, where: "global" });
    for (const [parts, says] of [["vault teams teams@global", "names a part twice"], ["vault mail@global", "a part that there is not"], ["vault teams@europe", "a part that there is not"]] as const) expect(given(parts).first.said, parts).toContain(says);
    expect(given("vault teams@global", {}).first.said).toContain("teams is on and was not given directory");
  });

  it("the values on the page are of the form that is taken, with the empty ones in it", () => {
    const sample = /```json\n([\s\S]*?)```/.exec(readFileSync("docs/azure.md", "utf8"))![1]!.replace(/<(?:object|tenant|application) id>/g, GUID).replace("<SHA-256 of the word>", "ab".repeat(32));
    const model = JSON.stringify(VALUES.readers.read), o = rig(there({ keys: { ...keys(), "m365-client-secret": "v1", "teams-client-secret": "v1", "azure-events-state": "v1", "fraud-lab-key": "v1", "load-test-key": "v1" } }), { fresh: true }).run("what_if", { PARTS: can.join(" "), PARTS_VALUES: sample.replace('{ "...": "" }', model).replace('{ "...": "" }', JSON.stringify(VALUES.readers.review)).replace('{ "...": "" }', model) });
    expect(o.status, o.said).toBe(0);
    expect(o.said).not.toContain("no invoice will be taken in");
  });
});

describe("what the pages tell the owner to do", () => {
  const page = readFileSync("docs/azure.md", "utf8"), mail = text("services/mail.md");
  it("the role for the mail's scanner has two rights and no more, on the subscription, and is taken away by the name it was given", () => {
    const blocks = [...mail.matchAll(/```sh\n([\s\S]*?)```/g)].map((m) => m[1]!).filter((b) => b.includes("datascanners") || b.includes("role definition delete")), at = mkdtempSync(join(tmpdir(), "purser-azure-role-"));
    expect(blocks).toHaveLength(2);
    // Run as they stand, with an az that writes down what it is asked.
    writeFileSync(join(at, "az"), `#!/bin/bash\nprintf '%s\\x1f' "$@" >> "${at}/asked"; echo >> "${at}/asked"\ncase "$1 $2" in "account show") echo the-subscription ;; "ad sp") echo the-app ;; esac\n`);
    chmodSync(join(at, "az"), 0o755);
    for (const b of blocks) expect(spawnSync("bash", ["-eo", "pipefail", "-c", b], { env: { PATH: `${at}:${process.env.PATH}` } }).status).toBe(0);
    const asked = readFileSync(join(at, "asked"), "utf8").trimEnd().split("\n").map((l) => l.split("\x1f").slice(0, -1)), of = (words: string) => asked.find((a) => a.join(" ").startsWith(words))!, after = (a: string[], name: string) => a[a.indexOf(name) + 1];
    const role = JSON.parse(after(of("role definition create"), "--role-definition")!) as { Name: string; Actions: string[]; AssignableScopes: string[] };
    expect([role.Actions, role.AssignableScopes, Object.keys(role).sort()]).toEqual([["Microsoft.Security/datascanners/read", "Microsoft.Security/datascanners/write"], ["/subscriptions/the-subscription"], ["Actions", "AssignableScopes", "Description", "IsCustom", "Name"]]);
    for (const [words, who] of [["role assignment create", "--assignee-object-id"], ["role assignment delete", "--assignee"]] as const) expect([after(of(words), "--role"), after(of(words), "--scope"), after(of(words), who)]).toEqual([role.Name, "/subscriptions/the-subscription", "the-app"]);
    expect(after(of("role definition delete"), "--name")).toBe(role.Name);
    expect(mail).toMatch(/Do not take Security Admin/);
    expect(page).not.toMatch(/applies the template once/);
    rmSync(at, { recursive: true });
  });

  it("to remove everything: both vaults with the days their templates give them, and what each part leaves outside the group", () => {
    const gone = page.slice(page.indexOf("## To stop, and to remove everything"), page.indexOf("## Not proven until it has run")), days = (f: string) => /softDeleteRetentionInDays: (\d+)/.exec(text(f))![1]!;
    expect(gone).toMatch(new RegExp(`\`purser-\\.\\.\\.\`[^.]*for ${days("foundation.bicep")} days`));
    expect(gone).toMatch(new RegExp(`\`purser-kek-\\.\\.\\.\`[^.]*\\*\\*${days("services/vault.bicep")} days\\*\\*`));
    expect(gone).toMatch(/\*\*both\*\* when both were made/);
    const rows = [...gone.matchAll(/^\| ((?:`\w+`(?:, )?)+) \| (.+) \|$/gm)].flatMap((m) => [...m[1]!.matchAll(/`(\w+)`/g)].map((x) => [x[1]!, m[2]!] as const)), row = Object.fromEntries(rows);
    expect(rows.map(([n]) => n).sort()).toEqual([...names].sort());
    expect([row.mail, row.m365, row.teams, row.copilot, row.readers]).toEqual([/on the whole subscription/, /licences go on costing/, /registration in Entra/, /licence/, /48 hours/].map((x) => expect.stringMatching(x) as string));
  });

  it("the pages of Copilot and of the address list each name the other", () => {
    expect(text("services/copilot.md").match(/AZURE_ALLOWED_RANGES/g)!.length).toBeGreaterThanOrEqual(2);
    expect(page).toMatch(/environment secret `AZURE_ALLOWED_RANGES`\.\n\s+Not together with the part `copilot`/);
  });
});

describe("what is not right changes nothing", { timeout: 60_000 }, () => {
  it.each([
    ["a part that there is not", { PARTS: "vault moniter" }, "AZURE_PARTS names a part that there is not"],
    ["the same one twice", { PARTS: "vault vault" }, "AZURE_PARTS names a part twice"],
    ["no JSON", { PARTS: "mail", PARTS_VALUES: "mail: x" }, "AZURE_PARTS_VALUES is not a JSON object"],
    ["values for no part", all({ mial: {} }), "has values for a part that there is not"],
    ["one it needs is off", all({}, "events mail"), "events is on and needs m365, which is not"],
    ["a value is missing", all({ monitor: { tell: "owner@made-up.example" } }), "monitor is on and was not given budgetAMonth"],
    ["no values at all", { PARTS: "m365" }, "m365 is on and was not given directory"],
    ["a value it does not know", all({ mail: { scanner: "x" } }), "mail was given a value that it does not know"],
    ["a value of another form", all({ m365: { ...VALUES.m365, proof: "hunter2-hunter2" } }), "m365.proof in AZURE_PARTS_VALUES is not right"],
    ["a key put where an address belongs", all({ monitor: { ...VALUES.monitor, tell: "hunter2-hunter2" } }), "monitor.tell in AZURE_PARTS_VALUES is not right"],
    ["half a model", all({ readers: { ...VALUES.readers, read: { model: "x" } } }), "readers.read in AZURE_PARTS_VALUES is not right"],
    ["Copilot behind a list of addresses that Microsoft's are not on", { ...all({}, "copilot"), ALLOWED_RANGES: "203.0.113.7/32" }, "copilot is on and AZURE_ALLOWED_RANGES lets only some addresses in"],
    ["the lab's company, not named as made up", all({ companies: ["bakery-test"] }, "fraudlab"), "the company of fraudlab is not in companies"],
    ["the stage's company, not named as made up", all({ companies: ["bakery-test", "fraud-lab"] }, "about live"), "the company of live is not in companies"],
    ["the stage in the lab's company", all({ live: { company: "fraud-lab" } }, "about live fraudlab"), "live and fraudlab have the same company"],
    ["the stage without its page", all({}, "live"), "live is on and needs about, which is not"],
    ["the open company, not named as made up", all({ companies: ["bakery-test", "fraud-lab", "live-stage"] }, "about openCompany"), "the company of openCompany is not in companies"],
    ["the open company in the stage's", all({ openCompany: { company: "live-stage" } }, "about live openCompany"), "openCompany has the company of live or of fraudlab"],
    ["the open company in the lab's", all({ openCompany: { company: "fraud-lab" } }, "about fraudlab openCompany"), "openCompany has the company of live or of fraudlab"],
    ["the open company without its page", all({}, "openCompany"), "openCompany is on and needs about, which is not"],
    ["more than twelve a day", all({ openCompany: { company: "open-company", day: 13 } }, "about openCompany"), "openCompany.day in AZURE_PARTS_VALUES is not right"],
    ["more a day than there can be", all({ live: { company: "live-stage", day: 201 } }, "about live"), "live.day in AZURE_PARTS_VALUES is not right"],
    ["the lab without its company", all({ fraudlab: {} }, "fraudlab"), "fraudlab is on and was not given company"],
    ["half a night", all({ fraudlab: { company: "fraud-lab", invoices: 19 } }, "fraudlab"), "fraudlab.invoices in AZURE_PARTS_VALUES is not right"],
    ["companies that are none", all({ companies: ["Bakery Test!"] }), "companies in AZURE_PARTS_VALUES is not a list of short names"],
  ])("%s: refused in words, by name and never by value", (_what, env, why) => {
    const r = rig(there(), { fresh: true });
    for (const step of ["what_if", "parts_same"]) {
      const o = r.run(step, { SHOWN: "x", ...env });
      expect([step, o.status]).toEqual([step, 1]);
      expect(o.said).toContain(why);
      expect(visible(o.said)).not.toMatch(/hunter2|moniter|mial|scanner|Bakery/);
    }
    expect([r.calls(), r.gave()]).toEqual(["", ""]);
  });

  it("Copilot with an empty list of addresses, and the list without Copilot, are both right", () => {
    for (const env of [{ PARTS: "copilot", ALLOWED_RANGES: " " }, { PARTS: "vault", ALLOWED_RANGES: "203.0.113.7/32" }]) expect(rig(there(), { fresh: true }).run("what_if", env).status).toBe(0);
  });

  it("changed between the page that was read and the approval: the job that changes things stops before it changed one", () => {
    const r = rig(there(), { fresh: true });
    r.run("what_if", all());
    const was = shown(r);
    for (const env of [all({}, can.filter((n) => n !== "mail" && n !== "events").join(" ")), all({ mail: { ...VALUES.mail, dropFrom: ["198.51.100.0/24"] } }), { ...all(), SHOWN: "" }]) {
      const o = r.run("parts_same", { SHOWN: was, ...env });
      expect([o.status, o.said.includes("Nothing was changed at Azure. Start again")]).toEqual([1, true]);
    }
    expect(r.run("parts_same", { ...all(), SHOWN: was }).status).toBe(0);
    expect(r.calls()).not.toMatch(/deployment group create|--method (?:post|delete)/);
    // The same names and values in another order are the same.
    expect(r.run("parts_same", { PARTS: [...can].reverse().join(", "), PARTS_VALUES: JSON.stringify(Object.fromEntries(Object.entries(VALUES).reverse())), SHOWN: was }).status).toBe(0);
  });

  it("no step that makes something goes on without that look", () => {
    for (const s of ["foundation", "parts", "rights"]) { const r = rig(there(), { fresh: true }), o = r.run(s); expect([s, o.status, o.said.includes("which parts are on was not read"), r.calls()]).toEqual([s, 1, true, ""]); }
  });

  it("the setting by which a server is seen to have a part is one its template gives; the two that stand beside it are only named to it, for its page, and the vault not at all", () => {
    expect(LIST.parts.filter((p) => !(p as { told?: string }).told).map((p) => p.name).sort()).toEqual([...BESIDE, "vault"].sort());
    for (const n of BESIDE) expect([n, templates(part(n)).filter((f) => /^output /m.test(text(f)))]).toEqual([n, []]);
    for (const p of LIST.parts as (Part & { told?: string })[]) if (p.told) expect([p.name, ["parts.bicep", ...(existsSync(`infra/azure/${template(p)}`) ? templates(p) : [])].some((f) => text(f).includes(`name: '${p.told}'`))]).toEqual([p.name, true]);
  });

  it("a part that Azure does not make is left out with those that need it, the others go on, and the run ends red and says which", () => {
    const r = rig(there({ failing: { mail: true, auditCopy: true } }), { fresh: true });
    r.run("parts_same", { ...all(), SHOWN: "x" });
    const o = r.run("parts"), given = (r.world().partsGiven as { on: { value: string[] } }).on.value;
    expect([o.status, visible(o.said)]).toEqual([0, expect.stringMatching(/Not made, and left out: auditCopy, events, mail\*\* \(.*LocationIsOfferRestricted.*\)[\s\S]*Parts in place: monitor, sentinel, backup, defence, m365, /)]);
    // Which part, what kind of thing and Azure's code for it; no name and no id of ours, for the log is public.
    expect(o.said).toMatch(/ {2}part-audit-copy: LocationIsOfferRestricted\n {4}Microsoft\.Resources\/deployments: InvalidTemplateDeployment\n {6}Microsoft\.Authorization\/roleAssignments: RoleAssignmentExists\n {6}Microsoft\.Web\/serverfarms: RequestDisallowedByAzure\n {2}part-mail: LocationIsOfferRestricted\n {4}Microsoft\.Authorization\/roleAssignments: RoleAssignmentExists\n/);
    expect(o.said).not.toMatch(/purser-secret-name|subscriptions\/|Resource '/);
    expect(given).toContain("m365"); expect(given.filter((n) => ["mail", "events", "auditCopy"].includes(n))).toEqual([]);
    expect(r.calls()).not.toContain("jobs/purser-audit-copy/start");
    expect(visible(o.said)).not.toMatch(SECRETLY);
    const end = r.run("rights"); expect([end.status, end.said]).toEqual([1, expect.stringContaining("the server runs, without what Azure did not make: auditCopy, events, mail.")]);
  });

  it("nothing is left out that is on in the server there is, or when Azure does not say which part it was; and with none left there is just the server", () => {
    const go = (more: object, parts: string) => { const r = rig(there(more), { fresh: true }); r.run("parts_same", { ...all({}, parts), SHOWN: "x" }); const o = r.run("parts"); return { o, r, asked: r.calls().match(/deployment group create[^\n]*parts\.json/g)!.length }; };
    const world = there({}) as World, guarded = go({ failing: { auditCopy: true }, app: { ...world.app!, env: ["AZURE_AUDIT_COPY_BLOBS", "AZURE_AUDIT_COPY_IDENTITY"] } }, "monitor auditCopy");
    expect([guarded.o.status, guarded.asked, guarded.o.said]).toEqual([1, 1, expect.stringMatching(/auditCopy is on in the server there is now[\s\S]*a part was not made/)]);
    for (const odd of ["something-else", "None"]) expect(go({ failing: { mail: odd } }, "monitor mail")).toMatchObject({ asked: 1, o: { status: 1 } });
    const none = go({ failing: { mail: true } }, "mail"); expect([none.o.status, none.asked, none.o.said]).toEqual([0, 1, expect.stringContaining("No part is on beside the server")]);
    expect(none.r.run("rights").status).toBe(1);
    // Nothing left out: the last step is green.
    const well = go({}, "monitor"); expect([well.o.status, well.r.run("rights").status]).toEqual([0, 0]);
  });

  it("a secret that was not put in the vault is named, in the what-if already; a part Azure refuses leaves the old server alone", () => {
    const r = rig(there({ keys: { ...keys(), "m365-client-secret": "v1" } }), { fresh: true }), w = r.run("what_if", all());
    expect([w.status, w.said.includes("the secret azure-events-state is not in the vault")]).toEqual([1, true]);
    // With a managed identity as the proof there is no secret to look for.
    expect(rig(there({ keys: keys() }), { fresh: true }).run("what_if", all({ m365: { ...VALUES.m365, proof: "identity" } }, "m365")).status).toBe(0);
    // The lab's key is one too: without it the job could not even be made.
    expect(rig(there({ keys: keys() }), { fresh: true }).run("what_if", all({}, "fraudlab")).said).toContain("the secret fraud-lab-key is not in the vault");
    const no = rig(there({ refusesPart: true }), { fresh: true });
    no.run("parts_same", { ...all(), SHOWN: "x" });
    const o = no.run("parts");
    expect([o.status, o.said.includes("InvalidTemplateDeployment"), no.world().app!.revisions["purser--r11-1"]!.active]).toEqual([1, true, true]);
    expect(visible(o.said)).not.toMatch(SECRETLY);
    // Refused only because an identity of that same deployment is not known everywhere yet: asked again, three times more at most. Anything else is asked once.
    const asked = (r: ReturnType<typeof rig>) => r.calls().match(/deployment group create[^\n]*parts\.json/g)!.length;
    expect(asked(no)).toBe(1);
    for (const [unseenPart, status, times] of [[2, 0, 3], [9, 1, 4]] as const) { const late = rig(there({ unseenPart }), { fresh: true }); late.run("parts_same", { ...all(), SHOWN: "x" }); expect([late.run("parts").status, asked(late)]).toEqual([status, times]); }
    // Made, and what was made of it is not to be had: not taken for "nothing to give the server".
    for (const outputs of [null, { settings: { value: "x" } }]) {
      const odd = rig(there({ outputs }), { fresh: true });
      odd.run("parts_same", { ...all(), SHOWN: "x" });
      expect(odd.run("parts").said).toContain("did not answer as expected about the parts that were made");
      odd.run("push_server");
    }
  });
});

describe("the fraud lab's job, and a part that cannot be on yet", { timeout: 60_000 }, () => {
  it("the image with the lab's program is in the registry before the job is made of it, on a new version too, and is not sent twice at a first start", () => {
    const r = rig(there(), { fresh: true });
    r.run("parts_same", { ...all({}, "fraudlab"), SHOWN: "x" });
    const o = r.run("parts"), calls = r.calls();
    expect(o.status, o.said).toBe(0);
    expect((r.world().partsGiven as { setupImage: { value: string } }).setupImage.value).toMatch(/^pursertail123\.azurecr\.io\/purser-setup-r12-1@sha256:a{64}$/);
    expect(calls.indexOf("docker-archive:images/setup.tar")).toBeGreaterThan(0);
    expect(calls.indexOf("docker-archive:images/setup.tar")).toBeLessThan(calls.indexOf("purser-parts-"));
    const first = rig(there(), { fresh: true });
    first.run("push_setup"); first.run("parts_same", { ...all({}, "fraudlab"), SHOWN: "x" }); first.run("parts");
    expect(first.calls().match(/setup\.tar/g)).toHaveLength(1);
    // Without the lab nothing of it: no image, and none named.
    const none = rig(there(), { fresh: true });
    none.run("parts_same", { ...all({}, "monitor"), SHOWN: "x" }); none.run("parts");
    expect([none.calls().includes("setup.tar"), (none.world().partsGiven as object)]).toEqual([false, expect.not.objectContaining({ setupImage: expect.anything() as unknown })]);
  });

  it("\"not yet\" is said of a part for as long as the server itself would refuse it for its row in the register, and no longer", () => {
    const ROWS: Record<string, OptionalFallback> = { shield: "azure-content-safety", translate: "azure-translator" }, not = (name: string): boolean => name in ROWS && !fallbackRecorded(ROWS[name]!);
    for (const p of LIST.parts) expect([p.name, Boolean(p.not_yet)]).toEqual([p.name, not(p.name)]);
    const lines = readFileSync("docs/azure.md", "utf8").split("\n");
    for (const name of Object.keys(ROWS)) expect([name, lines.find((l) => l.includes(`| [\`${name}\`](`))?.includes("**Cannot be switched on yet**")]).toEqual([name, not(name)]);
  });

  it("a part that is \"not yet\" is refused with its reason before anything is made, and shown as off; the same list without that word takes it", () => {
    // Today none is: a list with a made-up one, beside a copy of the script.
    const at = mkdtempSync(join(tmpdir(), "purser-not-yet-")), script = join(at, "deploy.sh");
    try {
      copyFileSync("infra/azure/deploy.sh", script);
      const list = (more: object): void => writeFileSync(join(at, "parts.json"), JSON.stringify({ ...LIST, parts: [...LIST.parts, { ...part("copilot"), name: "example", what: "A made-up part", ...more }] }));
      list({ not_yet: "its row in the register is not complete" });
      const no = rig(there(), { fresh: true, script });
      for (const step of ["what_if", "parts_same"]) {
        const o = no.run(step, { ...all({}, "vault example"), SHOWN: "x" });
        expect([step, o.status]).toEqual([step, 1]);
        expect(o.said).toContain("example cannot be switched on yet: its row in the register is not complete");
      }
      expect([no.calls(), no.gave()]).toEqual(["", ""]);
      expect(rig(there(), { fresh: true, script }).run("what_if", all({}, "vault")).status).toBe(0);
      list({});
      const yes = rig(there(), { fresh: true, script }).run("what_if", all({}, "vault example"));
      expect(yes.status, yes.said).toBe(0);
    } finally { rmSync(at, { recursive: true, force: true }); }
  });
});

describe("the copy of the audit logs: its tables are there before a server asks it", { timeout: 60_000 }, () => {
  const ready = (more: object = {}, on = "auditCopy") => { const r = rig(there(more), { fresh: true }); r.run("parts_same", { ...all({}, on), SHOWN: "x" }); return r; };
  it("the job that makes them is started after the parts are made and before the old server is stopped, with each new version; without that part there is none", () => {
    const r = ready(), o = r.run("parts"), calls = r.calls();
    expect(o.status, o.said).toBe(0);
    expect(o.said).toContain("- `purser-audit-copy`: succeeded");
    const at = ["docker-archive:images/setup.tar", "purser-parts-", "jobs/purser-audit-copy/start"].map((x) => calls.indexOf(x));
    expect(at.every((n, i) => n > (at[i - 1] ?? 0)), JSON.stringify(at)).toBe(true);
    expect((r.world().partsGiven as { setupImage: { value: string } }).setupImage.value).toMatch(/^pursertail123\.azurecr\.io\/purser-setup-r12-1@sha256:a{64}$/);
    expect(r.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
    const none = ready({}, "monitor evidence");
    expect(none.run("parts").status).toBe(0);
    expect(none.calls()).not.toMatch(/purser-audit-copy|setup\.tar/);
  });

  it("in files it needs a role that only the owner can make: looked for before anything is made, in the what-if already, and said with the command; in a database it needs none", () => {
    for (const step of ["what_if", "parts"]) for (const [more, words] of [[{ ownRoles: [] }, /auditCopy needs a role that only the owner of the subscription can make[^\n]*bash owner\.sh ready/], [{ ownRoles: ["00000000-0000-4000-8000-000000000001"] }, /auditCopy needs a role/], [{ down: "roleDefinitions" }, /did not answer as expected about the roles that were made here/]] as const) {
      const r = ready({ ...more }), o = r.run(step, all({}, "auditCopy"));
      expect([o.status, o.said], step).toEqual([1, expect.stringMatching(words)]);
      expect(r.calls()).not.toMatch(/deployment group create|jobs\/purser-audit-copy\/start/);
      expect(visible(o.said)).not.toMatch(SECRETLY);
    }
    const first = rig({ ownRoles: [] } as unknown as World, { fresh: true }).run("what_if", { ...all({}, "auditCopy"), WHAT: "first start" });
    expect([first.status, first.said]).toEqual([1, expect.stringContaining("auditCopy needs a role")]);
    const database = { ...VALUES, auditCopy: { store: "database" } }, r = rig(there({ ownRoles: [] }), { fresh: true });
    r.run("parts_same", { ...all(database, "auditCopy"), SHOWN: "x" });
    expect(r.run("parts").status).toBe(0);
    expect((r.world().partsGiven as { values: { value: { auditCopy: object } } }).values.value.auditCopy).toEqual({ store: "database" });
    // Without auditCopy nobody asks for it.
    const none = ready({ ownRoles: [] }, "monitor");
    expect([none.run("parts").status, none.calls().includes("roleDefinitions")]).toEqual([0, false]);
  });

  it("another place than the server there is now has: said before it is approved, since the copy begins anew; so is one for a server that has none; the same place says nothing", () => {
    const world = there({}) as World, seen = (env: string[], store?: string) => rig(there({ app: { ...world.app!, env } }), { fresh: true }).run("what_if", all(store ? { auditCopy: { store } } : {}, "auditCopy")).said;
    const moves = "`auditCopy` moves to another place, and begins there with nothing";
    expect(seen(["AZURE_AUDIT_COPY_HOST", "AZURE_AUDIT_COPY_IDENTITY"])).toContain(moves);
    expect(seen(["AZURE_AUDIT_COPY_BLOBS", "AZURE_AUDIT_COPY_IDENTITY"], "database")).toContain(moves);
    const begins = "`auditCopy` is new for the server that runs: it begins with nothing";
    for (const same of [seen(["AZURE_AUDIT_COPY_BLOBS"]), seen(["AZURE_AUDIT_COPY_HOST"], "database")]) { expect(same).not.toContain(moves); expect(same).not.toContain(begins); }
    // On before, switched off, and on again in either place: the server that runs knows of no copy, and that is said too.
    for (const store of [undefined, "database"]) { const said = seen(["ORIGIN"], store); expect(said).toContain(begins); expect(said).not.toContain(moves); }
  });

  it("off: the server may not add to the files any more, nor read what was accepted; what the job's own identity may do stays", () => {
    const at = (c: string) => `Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default/containers/${c}`, ME = "33333333-3333-4333-8333-333333333333", JOB = "88888888-8888-4888-8888-888888888888", SUB = "/subscriptions/11111111-2222-4333-8444-555555555555/resourceGroups/purser-azure";
    const rights = [["audit-copy", "1", ME], ["audit-copy-accepted", "2", ME], ["lease", "3", ME], ["audit-copy-accepted", "4", JOB]].map(([c, id, who]) => ({ id: `${SUB}/providers/${at(c!)}/providers/Microsoft.Authorization/roleAssignments/${id}`, properties: { principalId: who, scope: `${SUB}/providers/${at(c!)}` } }));
    for (const [on, left] of [["auditCopy", ["1", "2", "3", "4"]], ["monitor", ["3", "4"]]] as const) {
      const r = ready({ rights }, on);
      expect(r.run("rights").status).toBe(0);
      expect((r.world().rights as { id: string }[]).map((x) => x.id.split("/").at(-1)), on).toEqual(left);
    }
  });

  it("not set up: red, in words, with the old server still serving; the new one would pay nothing", () => {
    for (const more of [{ jobEnds: "Failed" }, { refusesStart: true }]) {
      const r = ready(more), o = r.run("parts");
      expect(o.status, o.said).toBe(1);
      expect(o.said).toMatch(/a server that asks it would pay nothing\. The server that runs was not touched|Azure refused to start the job purser-audit-copy/);
      expect(r.world().app!.revisions["purser--r11-1"]!.active).toBe(true);
      expect(visible(o.said)).not.toMatch(SECRETLY);
    }
  });

  it("the image of its job is kept among the old ones: it is what lets a company go on after a restore", () => {
    const used = text("deploy.sh").match(/for path in ([^;]+); do/)![1]!.split(" "), jobs = readdirSync("infra/azure/services").filter((f) => f.endsWith("-job.bicep")).map((f) => /name: '(purser-[a-z-]+)'/.exec(text(`services/${f}`))![1]!);
    expect(jobs.sort()).toEqual(["purser-audit-copy", "purser-backup-drill", "purser-defence-look", "purser-fraud-lab"]);
    for (const j of jobs) expect(used).toContain(`jobs/${j}`);
  });
});

describe("Microsoft's own security, one word", { timeout: 60_000 }, () => {
  const ready = (on: string, values = {}, more = {}) => { const r = rig(there({ ...more }), { fresh: true }); r.run("parts_same", { ...all(values, on), SHOWN: "x" }); return r; };
  it("without what only the owner can switch on, nothing is made, in the what-if already, and it says with which command", () => {
    for (const step of ["what_if", "parts"]) {
      const r = ready("monitor defence", {}, { ownRoles: ["fd3e5824-fefb-4774-8724-fafb55163baf"] }), o = r.run(step, all({}, "monitor defence"));
      expect([o.status, o.said], step).toEqual([1, expect.stringMatching(/defence is switched on by the owner of the subscription first[^\n]*bash owner\.sh defence/)]);
      expect(r.calls()).not.toMatch(/deployment group create/);
    }
  });
  it("it brings sentinel, which is shown with its price; it still needs the alarms; and the image with its job's program is there first", () => {
    const r = ready("monitor defence"), w = r.run("what_if", all({}, "monitor defence"));
    expect([w.status, w.said]).toEqual([0, expect.stringMatching(/\| \*\*on\*\* \| `sentinel` \|[\s\S]*\| \*\*on\*\* \| `defence` \|/)]);
    expect(r.run("parts").status).toBe(0);
    expect((r.world().partsGiven as { on: { value: string[] } }).on.value).toEqual(["monitor", "sentinel", "defence"]);
    expect((r.world().partsGiven as { setupImage: { value: string } }).setupImage.value).toMatch(/purser-setup-r12-1@sha256/);
    expect(ready("monitor sentinel defence").run("what_if", all({}, "monitor sentinel defence")).status).toBe(0);
    const alone = rig(there(), { fresh: true }).run("what_if", all({}, "defence"));
    expect([alone.status, alone.said]).toEqual([1, expect.stringContaining("defence is on and needs monitor, which is not")]);
  });
  it("dropped, or without its copy, while there still is one: refused before anything is changed, with the order of the steps, since a company is told how long its data stays there", () => {
    const INSTANCE = [{ name: "the-backups", properties: { currentProtectionState: "ProtectionStopped" } }], REPLICATES = [{ name: "x" }];
    for (const [on, values] of [["monitor backup", {}], ["monitor defence", {}], ["monitor backup defence", { defence: { outside: false } }]] as const) for (const more of [{ apart: INSTANCE }, { apart: [], replicates: REPLICATES }]) for (const step of ["what_if", "foundation"]) {
      const r = ready(on, values, more), o = r.run(step, all(values, on));
      expect([o.status, o.said], step).toEqual([1, expect.stringMatching(/there is still a copy of the backups at Azure Backup[\s\S]*Immutable vault[\s\S]*Stop backup[\s\S]*Object replication/)]);
      expect(r.calls()).not.toMatch(/deployment group (?:create|what-if)/);
      expect(visible(o.said)).not.toMatch(SECRETLY);
    }
    // Not known is no "there is none".
    const dumb = ready("monitor", {}, { apart: INSTANCE, down: "backupInstances" }).run("foundation");
    expect([dumb.status, dumb.said]).toEqual([1, expect.stringContaining("did not answer as expected about the copy of the backups")]);
    // A vault that is on Azure's list and not there any more, or somebody else's, holds no copy of ours; any other failure is still no answer.
    for (const more of [{ apart: INSTANCE, apartGone: "ResourceNotFound" }, { apart: INSTANCE, apartGone: "ParentResourceNotFound" }, { apart: INSTANCE, apartIs: "somebody-elses" }]) expect([more, ready("monitor", {}, more).run("foundation").status]).toEqual([more, 0]);
    for (const apartGone of ["ResourceGroupNotFound", "AuthorizationFailed"]) expect([apartGone, ready("monitor", {}, { apart: INSTANCE, apartGone }).run("foundation").status]).toEqual([apartGone, 1]);
    // Kept on, taken down in the right order, or never there: it goes on.
    for (const [on, more] of [["monitor backup defence", { apart: INSTANCE, replicates: REPLICATES }], ["monitor backup", { apart: [] }], ["monitor", {}]] as const) expect([on, ready(on, {}, more).run("foundation").status]).toEqual([on, 0]);
  });
  it("deleted less than 14 days ago it can still be brought back: the word stays until then, for the server with it tells the right number of days; without the copy a run goes on", () => {
    const more = { apart: [], apartDeleted: [{ name: "the-backups" }] };
    for (const on of ["monitor backup", "monitor defence", "monitor"]) for (const step of ["what_if", "foundation"]) {
      const r = ready(on, {}, more), o = r.run(step, all({}, on));
      expect([on, o.status, o.said]).toEqual([on, 1, expect.stringMatching(/was deleted less than 14 days ago[\s\S]*"outside": false/)]);
      expect(r.calls()).not.toMatch(/deployment group (?:create|what-if)/);
    }
    expect(ready("monitor backup defence", { defence: { outside: false } }, more).run("foundation").status).toBe(0);
  });
  it("the copy of the backups apart only where there are backups, and not where it was left out", () => {
    for (const [on, values, is] of [["monitor defence", {}, false], ["monitor backup", {}, false], ["monitor backup defence", {}, true], ["monitor backup defence", { defence: { outside: true } }, true], ["monitor backup defence", { defence: { outside: false } }, false]] as const) {
      const r = ready(on, values);
      expect(r.run("foundation").status).toBe(0);
      expect([on, values, (r.world().foundationGiven as { outsideCopy: { value: boolean } }).outsideCopy.value]).toEqual([on, values, is]);
    }
  });
});

describe("switched off again", { timeout: 60_000 }, () => {
  const SUB = "/subscriptions/11111111-2222-4333-8444-555555555555/resourceGroups/purser-azure", ME = "33333333-3333-4333-8333-333333333333";
  const right = (scope: string, id: string, who = ME) => ({ id: `${SUB}/providers/${scope}/providers/Microsoft.Authorization/roleAssignments/${id}`, properties: { principalId: who, scope: `${SUB}/providers/${scope}` } });
  const RIGHTS = [
    right("Microsoft.Storage/storageAccounts/pursermailtail123/blobServices/default/containers/mail-drop", "mail-1"), right("Microsoft.ServiceBus/namespaces/purser-mail-tail123/queues/mail-inbox", "mail-2"),
    right("Microsoft.ServiceBus/namespaces/purser-mail-tail123/queues/mailbox-looks", "events-1"), right("Microsoft.Insights/dataCollectionRules/purser-security-log", "monitor-1"),
    right("Microsoft.CognitiveServices/accounts/purser-openai-tail123", "readers-1"), right("Microsoft.KeyVault/vaults/purser-tail123/secrets/m365-client-secret", "m365-1"),
    // Not this part's to take: the server's own, the wrapping key's, and another identity's.
    right("Microsoft.KeyVault/vaults/purser-tail123", "own-1"), right("Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default/containers/lease", "own-2"), right("Microsoft.KeyVault/vaults/purser-kek-tail123/keys/settings-1", "vault-1"),
    right("Microsoft.ServiceBus/namespaces/purser-mail-tail123/queues/mail-scans", "defender-1", OTHER),
  ];
  const left = (r: ReturnType<typeof rig>) => (r.world().rights as { id: string }[]).map((x) => x.id.split("/").at(-1));

  it("the server keeps the rights of the parts that are on and loses those of the ones that are off, and no other", () => {
    const r = rig(there({ rights: RIGHTS, pages: 3 }), { fresh: true });
    r.run("parts_same", { ...all({}, "monitor m365"), SHOWN: "x" });
    const o = r.run("rights");
    expect(o.status, o.said).toBe(0);
    expect(left(r)).toEqual(["monitor-1", "m365-1", "own-1", "own-2", "vault-1", "defender-1"]);
    expect(o.said.match(/A right for `(\w+)`/g)).toEqual(["A right for `mail`", "A right for `mail`", "A right for `events`", "A right for `readers`"]);
    const on = rig(there({ rights: RIGHTS }), { fresh: true });
    on.run("parts_same", { ...all(), SHOWN: "x" });
    on.run("rights");
    expect(left(on)).toHaveLength(RIGHTS.length);
  });

  it("the lab off: its nightly job is taken away with what its own identity may do, or it would attack for ever; its records stay", () => {
    const LAB = "66666666-6666-4666-8666-666666666666", labs = [right("Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default/containers/fraud-lab", "lab-1"), right("Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default/containers/fraud-lab", "lab-2", LAB), right("Microsoft.KeyVault/vaults/purser-tail123/secrets/fraud-lab-key", "lab-3", LAB), right("Microsoft.CognitiveServices/accounts/purser-shield-tail123", "shield-1")];
    const w = () => there({ rights: [...RIGHTS, ...labs], lab: LAB, jobs: { "purser-fraud-lab": [] } });
    const on = rig(w(), { fresh: true });
    on.run("parts_same", { ...all(), SHOWN: "x" });
    expect(on.run("rights").status).toBe(0);
    expect([Object.keys(on.world().jobs as object), left(on).filter((x) => /lab|shield/.test(x!))]).toEqual([["purser-fraud-lab"], ["lab-1", "lab-2", "lab-3", "shield-1"]]);
    const off = rig(w(), { fresh: true });
    off.run("parts_same", { ...all({}, "monitor mail m365 events readers"), SHOWN: "x" });
    const o = off.run("rights");
    expect(o.status, o.said).toBe(0);
    expect(o.said).toContain("- The nightly job of `fraudlab`, which is off, was taken away");
    expect([Object.keys(off.world().jobs as object), left(off)]).toEqual([[], RIGHTS.map((r) => r.id.split("/").at(-1))]);
    expect(off.calls()).not.toMatch(/--method delete [^\n]*(?:containers\/fraud-lab\?|storageAccounts\/[^/?]+\?)/);
    // Not taken away, or not known: red, and it says that the lab still attacks.
    for (const more of [{ fails: { "--method delete": 9 } }, { down: "jobs/purser-fraud-lab" }]) {
      const r = rig(there({ jobs: { "purser-fraud-lab": [] }, ...more }), { fresh: true });
      r.run("parts_same", { PARTS: "", SHOWN: "x" });
      const no = r.run("rights");
      expect([no.status, /attacks? (?:this sandbox|it) every night/.test(no.said)], no.said).toEqual([1, true]);
      expect(visible(no.said)).not.toMatch(SECRETLY);
    }
  });

  it("the backup on: its drill's program is in the registry before the job is made of it. Off: the server may not write a backup any more, nor read a drill's record; the lease and what the drill itself may do stay", () => {
    const DRILL = "77777777-7777-4777-8777-777777777777", at = (c: string) => `Microsoft.Storage/storageAccounts/purserblobstail123/blobServices/default/containers/${c}`;
    const rights = [right(at("backups"), "backup-1"), right(at("backup-drills"), "backup-2"), right(at("lease"), "own-2"), right(at("backups"), "drill-1", DRILL)];
    const on = rig(there({ rights }), { fresh: true });
    on.run("parts_same", { ...all({}, "backup"), SHOWN: "x" });
    expect(on.run("parts").status).toBe(0);
    expect((on.world().partsGiven as { setupImage: { value: string } }).setupImage.value).toMatch(/@sha256:a{64}$/);
    expect(on.run("rights").status).toBe(0);
    expect(left(on)).toHaveLength(4);
    const off = rig(there({ rights }), { fresh: true });
    off.run("parts_same", { ...all({}, "monitor"), SHOWN: "x" });
    expect(off.run("rights").status).toBe(0);
    expect(left(off)).toEqual(["own-2", "drill-1"]);
  });

  it("not known, or not taken away: red, in words, and never \"done\"", () => {
    for (const [more, why] of [[{ down: "roleAssignments" }, "about who has which rights"], [{ down: "userAssignedIdentities" }, "about the server's identity"], [{ principal: "" }, "has no principal"], [{ fails: { "--method delete": 9 } }, "could not be taken away"], [{ rights: [{ ...RIGHTS[0]!, id: "/subscriptions/another/providers/Microsoft.Authorization/roleAssignments/x" }] }, "an address that is not in purser-azure"]] as const) {
      const r = rig(there({ rights: RIGHTS, ...more }), { fresh: true });
      r.run("parts_same", { PARTS: "", SHOWN: "x" });
      const o = r.run("rights");
      expect([o.status, o.said.includes(why)], o.said).toEqual([1, true]);
      expect(visible(o.said)).not.toMatch(SECRETLY);
    }
  });

  it("what is left there and paid for is said, and that the vault may still be needed", () => {
    const w = rig(there({ pieces: ["mail", "mail", "vault", "monitor"] }), { fresh: true }).run("what_if", all({}, "monitor"));
    expect(w.said.match(/^- `(\w+)` is off/gm)).toEqual(["- `mail` is off", "- `vault` is off"]);
    expect(w.said).toContain("delete nothing before infra/azure/services/vault.md");
    expect(rig(there({ pieces: ["evidence"] }), { fresh: true }).run("what_if", all({}, "monitor")).said).toMatch(/`evidence` is off, and its ledger is still there and paid for[^\n]+\*\*Deleting it deletes every proof in it for good/);
    expect(rig(there({ fails: { "tags.part": 9 } }), { fresh: true }).run("what_if").status).toBe(1);
  });

  it("every part that gives the server a right says where, or it could not be taken back", () => {
    for (const p of LIST.parts) {
      const t = p.name === "vault" || SWITCHES.includes(p.name) ? "" : templates(p).map(text).join("\n"), gives = t.includes("'Microsoft.Authorization/roleAssignments@") && /principalId: (?:server\.properties\.principalId|serverPrincipalId)/.test(t);
      expect([p.name, Boolean(p.right)]).toEqual([p.name, gives]);
    }
    // Two services keep their own list of who may do what, which no role of Azure's changes: the page says that this stays.
    const off = readFileSync("docs/azure.md", "utf8").split("### Switching a part off")[1]!.split("\n### ")[0]!;
    for (const n of ["auditCopy", "evidence"]) expect(off, n).toMatch(new RegExp(`\\*\\*Two rights stay[^\\n]*(?:\\n[^\\n]+)*\\\`${n}\\\``));
  });
});

describe("one list for the deployment, the server and the page", { timeout: 60_000 }, () => {
  it("the settings the templates give out are the ones the server reads, whole", () => {
    const given = new Set([...["parts.bicep", ...LIST.parts.filter((p) => p.page.endsWith(".md") && !SWITCHES.includes(p.name)).flatMap(templates)].flatMap((f) => [...text(f).split("\noutput ").slice(1).join("\n").matchAll(/name: '([A-Z][A-Z0-9_]+)'/g)].map((m) => m[1]!))]);
    const code = ["mail", "events", "monitor", "shield", "auditCopy", "evidenceSettings", "backupSettings", "defenceSettings", "liveSettings", "openCompanySettings", "speechAzure", "translateSettings", "parts"].map((f) => readFileSync(`cloud/node-host/azure/${f}.ts`, "utf8")).join("\n");
    const wanted = [...new Set(code.match(/\bAZURE_(?:ABOUT|LIVE|OPEN|MAIL|EVENTS|MONITOR|SHIELD|AUDIT_COPY|EVIDENCE|BACKUP|DEFENCE|SPEECH|TRANSLATE)_[A-Z]+(?:_[A-Z]+)*\b|\bAZURE_(?:READERS|ASK)(?:_IDENTITY)?\b|\bAZURE_BESIDE\b/g))].filter((n) => !/_MIAL_|^AZURE_DEFENCE_(?:GROUP|LOGS)$/.test(n)); // The last two are its job's alone.
    expect([...given].sort()).toEqual([...wanted, "AZURE_FRAUDLAB_RECORDS", "AZURE_FRAUDLAB_IDENTITY", ...Object.values(M365_NAMES), ...Object.values(TEAMS_NAMES), COPILOT_NAME, MADE_UP].sort());
  });

  it("what each part's template gives out is handed on to the server: a part that is made and paid for, and that the server does not know of, would do nothing and say nothing", () => {
    // Those beside it give nothing out: their names alone go to the page.
    expect(text("parts.bicep")).toContain(`intersection(on, ['${BESIDE.join("', '")}'])`);
    const t = text("parts.bicep"), handed = t.slice(t.indexOf("\noutput settings array"), t.indexOf("\n@description", t.indexOf("\noutput settings array")));
    for (const m of t.matchAll(/^module (\w+) 'services\//gm)) if (BESIDE.includes(m[1]!)) expect(handed, m[1]).not.toContain(`${m[1]!}.?outputs`); else expect(handed, m[1]).toMatch(new RegExp(`\\b${m[1]!}(?:\\.\\?outputs\\.(?:settings|env) \\?\\? \\[\\]|!\\.outputs\\.(?:endpoint|resource))`));
  });

  it("the page has every part, in this order, with its words, its price and its own page; and one command for every provider", () => {
    const page = readFileSync("docs/azure.md", "utf8"), rows = [...page.matchAll(/^\| \d+ \| \[`(\w+)`\]\(\.\.\/infra\/azure\/([^)]+)\) \| ([^|]+) \| ([^|]+) \|/gm)].map((m) => m.slice(1, 5));
    expect(rows).toEqual(LIST.parts.map((p) => [p.name, p.page, p.what, price(p)]));
    for (const p of LIST.parts) expect(text(p.page).length, p.page).toBeGreaterThan(500);
    const asked = /^ *for p in ([A-Za-z ]+); do az provider register --namespace "Microsoft\.\$p" --wait; done$/m.exec(page)![1]!.split(" ");
    expect(asked).toEqual([...new Set([...LIST.server.providers, ...LIST.parts.flatMap((p) => p.providers)])].sort());
    // Every type of resource in a template belongs to one of them. (Roles need no provider of their own.)
    const used = new Set(["foundation.bicep", "app.bicep", "jobs.bicep", "parts.bicep", ...readdirSync("infra/azure/services").filter((f) => f.endsWith(".bicep")).map((f) => `services/${f}`)].flatMap((f) => [...text(f).matchAll(/'Microsoft\.([A-Za-z]+)\/[^']+@\d{4}/g)].map((m) => m[1]!)));
    for (const u of used) if (u !== "Authorization") expect(asked, u).toContain(u);
  });

  it("what a part needs is before it in the order, and its values are what its template takes", () => {
    LIST.parts.forEach((p, i) => { for (const n of p.needs) expect(names.indexOf(n), `${p.name} needs ${n}`).toBeLessThan(i); });
    const t = text("parts.bicep");
    for (const p of LIST.parts.filter((x) => x.name !== "vault")) for (const [v, r] of Object.entries(p.values) as [string, { no_longer?: string }][]) if (r.no_longer) expect(t, `${p.name}.${v}`).not.toContain(v); else expect(t, `${p.name}.${v}`).toContain(v === "tell" ? "tell: tell" : `values.?${p.name}.?${v}`);
    expect([...t.matchAll(/values\.\?(\w+)\.\?(\w+)/g)].filter(([, p, v]) => !Object.hasOwn(part(p!).values, v!))).toEqual([]);
  });
});
