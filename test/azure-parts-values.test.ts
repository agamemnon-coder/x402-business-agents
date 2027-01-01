// What the parts of the Azure sandbox have to be told (AZURE_PARTS_VALUES), asked of the three who judge it: infra/azure/deploy.sh
// with parts.json, which is asked first; the server's own code, which refuses its start; and the templates' limits, which Azure
// holds. What one of the last two refuses, the first has to: when the server refuses, the old one is stopped already, and when
// Azure does, half of a part is made. deploy.sh runs for real on stand-ins (./support/azureRig.ts), the templates are read as
// text. No network.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readAll } from "../cloud/node-host/azure/parts.js";
import { TEAMS_NAMES } from "../cloud/node-host/azure/teamsSettings.js";
import { readTranslateSettings } from "../cloud/node-host/azure/translateSettings.js";
import { readFraudLabJobSettings } from "../cloud/node-host/azure/fraudLabSettings.js";
import { M365_NAMES } from "../cloud/node-host/azure/m365Settings.js";
import { isLiveHost, MADE_UP, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { RP_HOSTS } from "../cloud/src/hostOrigin.js";
import { keys, rig, running, type World } from "./support/azureRig.js";
import { SETTINGS } from "./support/nodeHttpHost.js";

interface Rule { is: string; like?: string; not?: string; most?: number; min?: number; max?: number; whole?: boolean; even?: boolean; unlike?: string; must?: boolean; no_longer?: string }
/** The names of the parts that can be on now. */
const can = (): string => LIST.parts.filter((p) => !p.not_yet).map((p) => p.name).join(" ");
const LIST = JSON.parse(readFileSync("infra/azure/parts.json", "utf8")) as { parts: { name: string; page: string; not_yet?: string; values: Record<string, Rule> }[] };
const GUID = "44444444-4444-4444-8444-444444444444", OTHER = "55555555-5555-4555-8555-555555555555", DIGEST = "ab".repeat(32);
const READ = { model: "made-up", version: "2026-01-02", reasoning: false, input_usd_per_million: 1, output_usd_per_million: 4 }, REVIEW = { ...READ, model: "other-1.5", reasoning: true, max_output_tokens: 25_000 };
const NO_GUID = ["-".repeat(36), GUID.slice(1), GUID.replaceAll("-", ""), `${GUID}\n`, 4, [GUID]];
/** An address or a range Azure Storage takes for its firewall: public, and none of /31 and /32 (learn.microsoft.com/azure/storage/common/storage-network-security-limitations). */
const IPS = { yes: [["203.0.113.7"], ["203.0.113.0/24", "198.51.100.4/30"]], no: [["203.0.113.7/32"], ["203.0.113.6/31"], ["203.0.113.300"], ["203.0.113"], ["10.0.0.1"], ["192.168.1.0/24"], ["172.20.0.1"], ["0.0.0.0/0"], ["203.0.113.7", "203.0.113.7"], "203.0.113.7", ["2001:db8::1"]] };
const NO_MODEL = [{ ...READ, version: "2026-1-2" }, { ...READ, model: "Made Up" }, { ...READ, input_usd_per_million: 0 }, { ...READ, output_usd_per_million: 10_001 }, { ...READ, reasoning: "no" }, { ...READ, max_output_tokens: 100 }, { ...READ, max_output_tokens: 700.5 }, { ...READ, max_tokens: 700 }, { model: "x" }, "made-up", { ...READ, version: undefined }];

/** For each value: what is right, and what is not. */
const ALL: Record<string, { yes: unknown[]; no: unknown[] }> = {
  "vault.keys": { yes: [["settings-1"], ["settings-1", "settings-2"]], no: [["Settings 1"], ["settings-1", "settings-1"], "settings-1"] },
  "monitor.tell": { yes: ["owner@made-up.example", "o@a.nl, second@made-up.example"], no: ["owner", "a@b.c", "owner@made-up.example,", ["owner@made-up.example"]] },
  "monitor.budgetAMonth": { yes: [0, 150], no: [0.5, -1, 150.5, "150"] },
  "monitor.budgetFrom": { yes: ["2027-01-01"], no: ["2027-01-15", "2027-13-01", "01-01-2027"] },
  "defence.outside": { yes: [true, false], no: ["no", 0] },
  "mail.scannerPrincipal": { yes: [GUID], no: NO_GUID },
  "mail.droppers": { yes: [[GUID, OTHER]], no: [[GUID, GUID], ["me"], GUID] },
  "mail.dropFrom": IPS,
  "mail.domain": { yes: ["mail.invalid", "a-b.made-up.example"], no: ["mail.invalid.", ".invalid", "mail..invalid", "mail-.invalid", "mail", "mail.123", "Mail.invalid", "a@mail.invalid", "x".repeat(64) + ".invalid", "purseragent.com", "app.purseragent.com"] },
  "m365.directory": { yes: [GUID, "organizations"], no: ["common", ...NO_GUID] },
  "m365.clientId": { yes: [OTHER], no: NO_GUID },
  "m365.proof": { yes: ["identity", "secret"], no: ["password", "secret "] },
  "events.stateDigests": { yes: [[DIGEST], [DIGEST, "cd".repeat(32)]], no: [[DIGEST, "cd".repeat(32), "ef".repeat(32)], ["ab"], [DIGEST.toUpperCase()], DIGEST] },
  "events.alwaysReady": { yes: [0, 1], no: [2, 0.5, -1, true] },
  "teams.directory": { yes: [GUID], no: ["organizations", ...NO_GUID] },
  "teams.clientId": { yes: [OTHER], no: NO_GUID },
  "teams.proof": { yes: ["identity", "secret"], no: ["password"] },
  "teams.messages": { yes: [true, false], no: ["no", 1] },
  "teams.where": { yes: ["westeurope", "global"], no: ["swedencentral", "Global"] },
  "readers.read": { yes: [READ], no: NO_MODEL },
  "readers.review": { yes: [REVIEW], no: [...NO_MODEL.map((m) => (typeof m === "object" && m.model === "made-up" ? { ...m, model: "other" } : m)), /* the same as the first: two of one name in the template */ READ] },
  "readers.usdPer1000Pages": { yes: [10, 10_000], no: [0, 0.5, 10_001, "10"] },
  "readers.scan": { yes: ["read read", "read review", "review read", "review review"], no: ["review", "read  read", "read,review", "both"] },
  "readers.deploymentType": { yes: ["DataZoneStandard", "Standard"], no: ["GlobalStandard"] },
  "readers.from": IPS,
  "readers.evaluator": { yes: [GUID], no: NO_GUID },
  "translate.characters": { yes: [1_000, 200_000, 2_000_000], no: [999, 2_000_001, 1_000.5, "200000", true] },
  "translate.costCents": { yes: [1, 200, 2_000], no: [0, 2_001, 1.5, "200"] },
  "ask.model": { yes: [READ], no: NO_MODEL },
  "ask.dayUsd": { yes: [1, 5], no: [0, 6, 1.5, "1"] },
  "ask.deploymentType": { yes: ["DataZoneStandard", "Standard"], no: ["GlobalStandard"] },
  "speech.region": { yes: ["swedencentral", "westeurope", "italynorth"], no: ["eastus", "uksouth", "Sweden Central"] },
  "speech.dayCents": { yes: [100, 10, 1000], no: [9, 1001, 10.5, "100"] },
  "speech.openNetwork": { yes: [false, true], no: ["yes", 1] },
  "fraudlab.company": { yes: ["fraud-lab"], no: ["Fraud Lab", "f", "-lab", "fraud-lab\n", ["fraud-lab"]] },
  "fraudlab.invoices": { yes: [20, 18, 60], no: [16, 19, 62, 20.5, "20"] },
  "fraudlab.costCents": { yes: [0, 500], no: [501, -1, 1.5, "0"] },
  "live.company": { yes: ["live-stage"], no: ["Live Stage", "l", "-live", "live-stage\n", ["live-stage"]] },
  "live.day": { yes: [40, 1, 200], no: [0, 201, 1.5, "40"] },
  "openCompany.company": { yes: ["open-company"], no: ["Open Company", "o", "-open", "open-company\n", ["open-company"]] },
  "openCompany.day": { yes: [12, 1, 6], no: [0, 13, 1.5, "12"] },
  "auditCopy.store": { yes: ["file", "database"], no: ["files", "Database", "file ", ["file"], true] },
  "evidence.administrator": { yes: [GUID, OTHER], no: NO_GUID },
};
/** A part that cannot be on yet is asked nothing by the three below: its own code is asked for it (the end of this file). */
const CAN_BE_ON = new Set(can().split(" ")), PROBES = Object.fromEntries(Object.entries(ALL).filter(([at]) => CAN_BE_ON.has(at.split(".")[0]!)));
const RULES = LIST.parts.filter((p) => CAN_BE_ON.has(p.name)).flatMap((p) => Object.entries(p.values).map(([k, r]) => ({ at: `${p.name}.${k}`, part: p.name, key: k, r })));
/** All values at once, each with its first right one but for those named. */
const values = (over: Record<string, unknown> = {}): Record<string, Record<string, unknown>> => { const out: Record<string, Record<string, unknown>> = { companies: ["fraud-lab", "live-stage", "open-company"] as never }; for (const { at, part, key } of RULES) (out[part] ??= {})[key] = at in over ? over[at] : PROBES[at]!.yes[0]; return out; };
const world = () => running({ environment: true, keys: { ...keys(), "m365-client-secret": "v1", "teams-client-secret": "v1", "azure-events-state": "v1", "fraud-lab-key": "v1", "load-test-key": "v1" } } as unknown as World);
/** What deploy.sh says is not right, by name. */
const refused = (v: object): string[] => {
  const o = rig(world(), { fresh: true }).run("parts_same", { PARTS: can(), PARTS_VALUES: JSON.stringify(v), SHOWN: "x" });
  expect(o.said).toMatch(/which showed|not what the what-if showed|the parts are not right/);
  return [...o.said.matchAll(/^::error::(\S+) in AZURE_PARTS_VALUES is not right$/gm)].map((m) => m[1]!).sort();
};

/** What parts.bicep makes of the values of a part whose numbers go to the server alone. */
const s_ = (x: unknown): string => (typeof x === "string" ? x : JSON.stringify(x) ?? "");
const MORE = {
  translate: (v: Record<string, unknown>) => ({ AZURE_TRANSLATE_RESOURCE: `/subscriptions/${GUID}/resourceGroups/x/providers/Microsoft.CognitiveServices/accounts/purser-translate-x`, AZURE_TRANSLATE_IDENTITY: GUID, AZURE_TRANSLATE_CHARACTERS: s_(v.characters), AZURE_TRANSLATE_CENTS: s_(v.costCents) }),
};
/** The settings the templates make of these values, as far as they depend on them (parts.bicep, services/*.bicep). */
function settings(v: Record<string, Record<string, unknown>>, companies = "bakery-test,live-stage,open-company"): Record<string, string> {
  const s = (x: unknown): string => (typeof x === "string" ? x : JSON.stringify(x) ?? ""), { mail, m365, teams, readers, translate, fraudlab, live, openCompany, ask, speech } = v as Record<string, Record<string, unknown>>;
  const proof = (p: unknown, n: { identity: string; secret: string }) => (p === "identity" ? { [n.identity]: GUID } : p === "secret" ? { [n.secret]: "a-made-up-client-secret" } : {});
  return {
    AZURE_MAIL_CONTAINER: "https://pursermailx.blob.core.windows.net/mail-drop", AZURE_MAIL_BUS: "purser-mail-x.servicebus.windows.net", AZURE_MAIL_IDENTITY: GUID, AZURE_MAIL_DOMAIN: s(mail!.domain),
    [M365_NAMES.tenant]: s(m365!.directory), [M365_NAMES.client]: s(m365!.clientId), ...proof(m365!.proof, M365_NAMES),
    [TEAMS_NAMES.tenant]: s(teams!.directory), [TEAMS_NAMES.client]: s(teams!.clientId), ...proof(teams!.proof, TEAMS_NAMES),
    AZURE_READERS_IDENTITY: GUID, AZURE_READERS: JSON.stringify({ openai: { endpoint: "https://purser-openai-x.openai.azure.com", read: readers!.read, review: readers!.review }, document_intelligence: { endpoint: "https://purser-documents-x.cognitiveservices.azure.com", usd_per_1000_pages: readers!.usdPer1000Pages } }),
    ...(CAN_BE_ON.has("translate") ? MORE.translate(translate!) : {}),
    AZURE_ASK_IDENTITY: GUID, AZURE_ASK: JSON.stringify({ endpoint: "https://purser-openai-x.openai.azure.com", model: ask!.model, day_usd: ask!.dayUsd }),
    AZURE_SPEECH_ENDPOINT: "https://purser-speech-x.cognitiveservices.azure.com", AZURE_SPEECH_RESOURCE: `/subscriptions/${GUID}/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-speech-x`, AZURE_SPEECH_IDENTITY: GUID, AZURE_SPEECH_DAY_CENTS: s(speech!.dayCents),
    [MADE_UP]: companies, AZURE_FRAUDLAB_RECORDS: "https://purserblobsx.blob.core.windows.net/fraud-lab", AZURE_FRAUDLAB_IDENTITY: GUID,
    ...(v.auditCopy!.store === "database" ? { AZURE_AUDIT_COPY_HOST: "purser-copy-x.postgres.database.azure.com" } : { AZURE_AUDIT_COPY_BLOBS: "https://purserblobsx.blob.core.windows.net/audit-copy" }), AZURE_AUDIT_COPY_IDENTITY: GUID, AZURE_EVIDENCE_LEDGER: "purser-evidence-x", AZURE_EVIDENCE_IDENTITY: GUID,
    AZURE_ABOUT_PAGE: "on", AZURE_LIVE_COMPANY: s(live!.company), AZURE_LIVE_DAY: s(live!.day), AZURE_OPEN_COMPANY: s(openCompany!.company), AZURE_OPEN_DAY: s(openCompany!.day),
    // Not the server's: the lab's own job is given these (services/fraudLab-job.bicep), and refuses them itself.
    [LAB]: JSON.stringify(fraudlab),
  };
}
const LAB = "the lab's job";
/** What the job makes of its own values; "" when it runs. */
const labStarts = (v: string): string => { const { company, invoices, costCents } = JSON.parse(v) as Record<string, unknown>, s = (x: unknown): string => (typeof x === "string" ? x : JSON.stringify(x) ?? ""); try { readFraudLabJobSettings({ AZURE_FRAUDLAB_RECORDS: "https://purserblobsx.blob.core.windows.net/fraud-lab", AZURE_FRAUDLAB_IDENTITY: GUID, AZURE_FRAUDLAB_ORIGIN: "https://purser.made-up.swedencentral.azurecontainerapps.io", AZURE_FRAUDLAB_KEY: `pck_${"k".repeat(40)}`, AZURE_FRAUDLAB_COMPANY: s(company), AZURE_FRAUDLAB_INVOICES: s(invoices), AZURE_FRAUDLAB_COST: s(costCents) }); return ""; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems.join("; "); } };
const starts = ({ [LAB]: lab, ...env }: Record<string, string>): string => { const no = lab ? labStarts(lab) : ""; if (no) return no; try { readAll({ ...SETTINGS, PURSER_TRUSTED_PROXIES: "10.0.0.0/8", ...env }, { serves: true }); return ""; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems.join("; "); } };

/** The limits a part's template puts on a parameter, and which parameter a value goes to. */
function limits(part: string, key: string) {
  if (part === "vault") return { type: "array" };
  // A switch in the server and no template of its own: the server refuses the rest (cloud/node-host/azure/liveSettings.ts, openCompanySettings.ts).
  // As is the most of a day of the translator (translateSettings.ts).
  if (part === "translate") return { type: "int" };
  if (part === "live" || part === "openCompany") return { type: key === "day" ? "int" : "string" };
  const parts = readFileSync("infra/azure/parts.bicep", "utf8"), block = new RegExp(`\\nmodule ${part} [\\s\\S]*?\\n}\\n`).exec(parts)![0];
  const param = key === "tell" ? "tell" : new RegExp(`^ +(\\w+): .*values\\.\\?${part}\\.\\?${key}\\b`, "m").exec(block)?.[1];
  // The domain goes to the server alone.
  if (!param) return { type: "string" };
  const text = readFileSync(`infra/azure/${LIST.parts.find((p) => p.name === part)!.page.replace(/md$/, "bicep")}`, "utf8").split("\n"), at = text.findIndex((l) => new RegExp(`^param ${param} `).test(l));
  const above: string[] = [];
  for (let i = at - 1; text[i]?.startsWith("@"); i--) above.push(text[i]!);
  const n = (name: string) => { const m = new RegExp(`^@${name}\\((-?\\d+)\\)$`, "m").exec(above.join("\n")); return m ? Number(m[1]) : undefined; };
  const allowed = /^@allowed\(\[(.*)\]\)$/m.exec(above.join("\n"))?.[1]?.split(",").map((x) => x.trim().replaceAll("'", ""));
  return { type: /^param \w+ (\w+)/.exec(text[at]!)![1]!, min: n("minValue"), max: n("maxValue"), minLength: n("minLength"), maxLength: n("maxLength"), allowed };
}

describe("what is told to the parts", { timeout: 120_000 }, () => {
  it("every value has something right and something wrong here, and all the right ones pass all three", () => {
    expect(Object.keys(PROBES).sort()).toEqual(RULES.map((r) => r.at).sort());
    for (let i = 0; i < Math.max(...Object.values(PROBES).map((p) => p.yes.length)); i++) {
      const v = values(Object.fromEntries(Object.entries(PROBES).map(([at, p]) => [at, p.yes[Math.min(i, p.yes.length - 1)]])));
      expect(refused(v)).toEqual([]);
      expect(starts(settings(v))).toBe("");
    }
  });

  it("every wrong one is refused by deploy.sh, by its name, before anything is asked of Azure", () => {
    for (let i = 0; i < Math.max(...Object.values(PROBES).map((p) => p.no.length)); i++) {
      const wrong = Object.entries(PROBES).filter(([, p]) => i < p.no.length), over = Object.fromEntries(wrong.map(([at, p]) => [at, p.no[i]]));
      expect(refused(values(over)), JSON.stringify(over)).toEqual(wrong.map(([at]) => at).sort());
    }
  });

  it("many of the wrong ones are what the server itself would not start with, a domain above all", () => {
    let no = 0;
    for (const [at, p] of Object.entries(PROBES)) for (const x of p.no) if (starts(settings(values({ [at]: x }))) !== "") no++;
    expect(no).toBeGreaterThan(40);
    // Among them everything the lab's job would not run with: it would say so at night, and nobody would look.
    for (const [at, p] of Object.entries(PROBES)) if (at.startsWith("fraudlab.")) for (const x of p.no) if (typeof x === "string" ? at.endsWith("company") && !x.endsWith("\n") : typeof x === "number") expect(starts(settings(values({ [at]: x }))), `${at} ${String(x)}`).toMatch(/AZURE_FRAUDLAB_/);
    for (const x of [...PROBES["mail.domain"]!.no.slice(0, 5), "purseragent.com"]) expect(starts(settings(values({ "mail.domain": x }))), String(x)).toContain("AZURE_MAIL_DOMAIN");
  });

  it("none of Purser's own live domains is taken for the mail's, nor one under it", () => {
    const live = [.../const LIVE = \[(.*?), \.\.\.RP_HOSTS\]/.exec(readFileSync("cloud/node-host/settings.ts", "utf8"))![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!), not = new RegExp(LIST.parts.find((p) => p.name === "mail")!.values.domain!.not!);
    expect(live.length).toBeGreaterThan(3);
    for (const h of [...live, ...RP_HOSTS]) for (const x of [h, `mail.${h}`]) expect([x, isLiveHost(x), not.test(x)]).toEqual([x, true, true]);
    expect(not.test("mypurseragent.com")).toBe(false);
  });

  it("an empty value is none, for a part that is on: the server and the templates get what they take when nothing is said", () => {
    const r = rig(world(), { fresh: true }), v = values(), empty = { ...v, vault: { keys: [] }, mail: { scannerPrincipal: "", droppers: [], dropFrom: null, domain: "" }, readers: { ...v.readers, scan: "", deploymentType: "", from: [], evaluator: "" }, teams: { ...v.teams, messages: false } };
    r.run("parts_same", { PARTS: can(), PARTS_VALUES: JSON.stringify(empty), SHOWN: "x" });
    for (const s of ["foundation", "parts"]) expect(r.run(s).status, s).toBe(0);
    // With the vault on, the keys are never made in plain because its list was left empty.
    expect((r.world().foundationGiven as { wrappingKeys: { value: string[] } }).wrappingKeys.value).toEqual(["settings-1"]);
    const given = (r.world().partsGiven as { values: { value: Record<string, object> } }).values.value;
    expect([given.mail, Object.keys(given.readers!).sort(), given.teams]).toEqual([{}, ["read", "review", "usdPer1000Pages"], { directory: GUID, clientId: OTHER, proof: "identity", messages: false, where: "westeurope" }]);
  });

  it("each rule is at least as narrow as the template's own limit", () => {
    const TYPE: Record<string, string> = { text: "string", list: "array", number: "int", switch: "bool", model: "object" };
    for (const { at, part, key, r } of RULES) {
      // One that no template takes any more has no limit there; test/azure-parts.test.ts sees that parts.bicep does not name it.
      if (r.no_longer) continue;
      const l = limits(part, key);
      expect([at, l.type]).toEqual([at, TYPE[r.is]]);
      if (l.type === "int") expect([at, r.whole]).toEqual([at, true]);
      if (l.min !== undefined) expect(r.min, at).toBeGreaterThanOrEqual(l.min);
      if (l.max !== undefined) expect(r.max, at).toBeLessThanOrEqual(l.max);
      if (l.type === "array" && l.maxLength !== undefined) expect(r.most, at).toBeLessThanOrEqual(l.maxLength);
      // An empty one is none, so what has to be there has one at least.
      if (l.type === "array" && l.minLength !== undefined) expect([at, l.minLength, r.must]).toEqual([at, 1, true]);
      if (l.type === "string" && l.minLength !== undefined) for (const x of PROBES[at]!.yes) expect(String(x).length, at).toBeGreaterThanOrEqual(l.minLength);
      if (l.type === "string" && l.maxLength !== undefined) for (const x of PROBES[at]!.yes) expect(String(x).length, at).toBeLessThanOrEqual(l.maxLength);
      if (l.allowed) expect([at, /^\^\(([\w |]+)\)\$$/.exec(r.like!)?.[1]?.split("|").sort()]).toEqual([at, [...l.allowed].sort()]);
    }
    // A part that is off is given something each of its limits would take: whether Azure looks at that is not known, and if it
    // does, no part could be switched on but all of them together. What is given is the last word of its line in parts.bicep.
    const parts = readFileSync("infra/azure/parts.bicep", "utf8"), nothing = Object.fromEntries([.../var nothing = \{([\s\S]*?)\n\}/.exec(parts)![1]!.matchAll(/(\w+): '([^']*)'/g)].map((m) => [m[1]!, m[2]!]));
    const literal = (s: string): unknown => (s.startsWith("[") ? s.slice(1, -1).split(",").map((x) => x.trim()).filter(Boolean).map(literal) : s.startsWith("nothing.") ? nothing[s.slice(8)] : s === "{}" ? {} : s.startsWith("'") ? s.slice(1, -1) : JSON.parse(s)), looked: string[] = [];
    for (const { at, part, key } of RULES.filter((x) => !x.r.no_longer && x.part !== "vault" && x.part !== "live" && x.part !== "openCompany" && x.at !== "monitor.tell" && x.at !== "mail.domain")) {
      const line = new RegExp(`^ +\\w+: values\\.\\?${part}\\.\\?${key} \\?\\? (.+)$`, "m").exec(parts)![1]!, off = literal(new RegExp(`^\\(contains\\(on, '${part}'\\) \\? \\S+ : (.+)\\)$`).exec(line)?.[1] ?? line), l = limits(part, key);
      if (l.type === "int") { expect(off, at).toBeGreaterThanOrEqual(l.min ?? 0); expect(off, at).toBeLessThanOrEqual(l.max ?? Infinity); }
      if (l.allowed) expect(l.allowed, at).toContain(off);
      if (l.minLength !== undefined) expect((off as string | unknown[]).length, at).toBeGreaterThanOrEqual(l.minLength);
      if (l.maxLength !== undefined) expect((off as string | unknown[]).length, at).toBeLessThanOrEqual(l.maxLength);
      if ((l.min ?? l.max ?? l.allowed ?? l.minLength ?? l.maxLength) !== undefined) looked.push(at);
    }
    expect(looked).toEqual(expect.arrayContaining(["monitor.budgetAMonth", "m365.clientId", "m365.proof", "events.stateDigests", "teams.directory", "teams.clientId", "teams.proof", "readers.deploymentType", "fraudlab.company", "fraudlab.invoices", "evidence.administrator"]));
    // Who is told is a secret parameter, so its stand-in comes from deploy.sh.
    const r = rig(world(), { fresh: true });
    r.run("parts_same", { PARTS: "copilot", SHOWN: "x" });
    expect(r.run("parts").status).toBe(0);
    expect((r.world().partsGiven as { tell: { value: string } }).tell.value.length).toBeGreaterThanOrEqual(limits("monitor", "tell").minLength!);
    // They were found: a limit that is written in another way would be passed over in silence.
    expect(limits("events", "alwaysReady")).toMatchObject({ type: "int", min: 0, max: 1 });
    expect(limits("events", "stateDigests")).toMatchObject({ type: "array", minLength: 1, maxLength: 2 });
    expect(limits("monitor", "budgetAMonth")).toMatchObject({ type: "int", min: 0 });
    expect(limits("monitor", "tell")).toMatchObject({ type: "string", minLength: 6 });
    expect(limits("teams", "proof").allowed).toEqual(["identity", "secret"]);
  });
});

it("the translator, which may not be on yet: parts.json and the server take the same numbers, and no others", () => {
  for (const [at, p] of Object.entries(ALL).filter(([k]) => k.startsWith("translate."))) {
    const key = at.split(".")[1]!, rule = LIST.parts.find((x) => x.name === "translate")!.values[key]!, takes = (x: unknown): boolean => typeof x === "number" && (!rule.whole || Number.isInteger(x)) && x >= rule.min! && x <= rule.max!;
    for (const x of [...p.yes, ...p.no.filter((y) => typeof y === "number")]) { let ok = true; try { readTranslateSettings(MORE.translate({ characters: 1_000, costCents: 1, [key]: x }), true); } catch { ok = false; } expect([at, x, ok]).toEqual([at, x, takes(x)]); }
    expect([at, p.yes.every(takes), p.no.some(takes)]).toEqual([at, true, false]);
  }
});
