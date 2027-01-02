// The Teams app's package (scripts/teams-package.ts, integrations/teams/): what it refuses to make, that Microsoft's schema of the
// present manifest finds nothing in it, and that it asks for no more than the tab and the messages need. No network.
import { askOf } from "../cloud/node-host/azure/teamsAsk.js";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TIE_DAYS } from "../cloud/node-host/azure/teamsTies.js";
import { appIdOf, PackageRefused, pngOf, resourceOf, schemaProblems, teamsPackage } from "../scripts/teams-package.js";

const STAGE = { name: "MeetingStage.Write.Chat", type: "Delegated" };
const APP = "0b0b0b0b-1111-4222-8333-444444444444", HOST = "purser.example.com", good = { host: HOST, clientId: APP };
const make = (o: Partial<Parameters<typeof teamsPackage>[0]> = {}) => teamsPackage({ ...good, ...o });
/** A stored zip's files. */
const files = (zip: Buffer): Record<string, Buffer> => { const out: Record<string, Buffer> = {}; let at = 0; while (zip.readUInt32LE(at) === 0x04034b50) { const n = zip.readUInt16LE(at + 26), size = zip.readUInt32LE(at + 18); out[zip.toString("utf8", at + 30, at + 30 + n)] = zip.subarray(at + 30 + n, at + 30 + n + size); at += 30 + n + size; } return out; };

describe("what it does not make", () => {
  it.each<[string, Partial<Parameters<typeof teamsPackage>[0]>]>([
    ["an address in place of a host", { host: "https://purser.example.com" }], ["a host with a port", { host: "purser.example.com:8080" }], ["this machine", { host: "localhost" }], ["an address by number", { host: "10.0.0.1" }], ["capitals, which Android does not take", { host: "Purser.example.com" }],
    ["one of Purser's live addresses", { host: "app.purseragent.com" }], ["words in the host", { host: 'x.example","a":"b' }], ["no application's id", { clientId: "purser" }], ["no version", { version: "1" }], ["a version with words", { version: "1.0.0-beta" }], ["the right to a whole mailbox by itself", { manyMails: true }], ["the same, with Outlook alone", { outlook: true, manyMails: true }], ["Outlook alone and all four at once", { outlook: true, office: true }],
  ])("%s", (_w, o) => { expect(() => make(o)).toThrow(PackageRefused); });
  it("Microsoft's schema is really asked: a wrong field, a word too long or a missing one is found", () => {
    const m = make().manifest;
    expect(schemaProblems(m, "MicrosoftTeams")).toEqual([]);
    expect(schemaProblems({ ...m, surprise: 1 }, "MicrosoftTeams").join()).toContain("surprise");
    expect(schemaProblems({ ...m, name: { short: "x".repeat(31) } }, "MicrosoftTeams").join()).toContain("/name/short");
    expect(schemaProblems({ ...m, manifestVersion: "1.20" }, "MicrosoftTeams").join()).toContain("/manifestVersion");
    const { icons: _icons, ...bare } = m;
    expect(schemaProblems(bare, "MicrosoftTeams").join()).toContain("icons");
    expect(schemaProblems({ "name.short": "Purser" }, "MicrosoftTeams.Localization").join()).toContain("description");
  });
  it("the schemas are Microsoft's files as they were fetched on 29 December 2026, with this repository's line ends", () => {
    const sha = (n: string) => createHash("sha256").update(readFileSync(`integrations/teams/schema/${n}`)).digest("hex");
    expect([sha("MicrosoftTeams.schema.json"), sha("MicrosoftTeams.Localization.schema.json")]).toEqual(["0d169255fa6cc714a807bffbae7d1be6841183083a1f6a6a7acc5ead87e0679e", "5598e144e4d3835e0d912c63aa6559206a1a1330ed07357a592d1c4f9a4a6844"]);
  });
});

describe("what it makes", () => {
  it("one zip with the four files at its top, the same bytes each time, and an id that stays the app's own", () => {
    const a = make(), f = files(a.zip);
    expect(Object.keys(f)).toEqual(["manifest.json", "nl.json", "color.png", "outline.png"]);
    expect(make().zip.equals(a.zip)).toBe(true);
    expect(JSON.parse(f["manifest.json"]!.toString())).toEqual(a.manifest);
    expect(make({ version: "1.0.1" }).appId).toBe(a.appId);
    expect(new Set([a.appId, appIdOf("other.example.com", APP), appIdOf(HOST, APP.replace("0b0b", "0c0c")), APP]).size).toBe(4);
    expect([pngOf(f["color.png"]!), pngOf(f["outline.png"]!).alpha]).toEqual([{ width: 192, height: 192, alpha: expect.any(Boolean) as boolean }, true]);
  });
  it("one personal tab on this server, single sign-on, a bot that tells and is asked three things, and no other right", () => {
    const { manifest: m, resource } = make();
    expect(m).toMatchObject({ manifestVersion: "1.31", staticTabs: [{ contentUrl: `https://${HOST}/v1/teams/tab?theme={app.theme}&lang={app.locale}`, scopes: ["personal"] }, { entityId: "key", contentUrl: `https://${HOST}/v1/teams/call?theme={app.theme}&lang={app.locale}`, websiteUrl: `https://${HOST}/key`, scopes: ["personal", "groupChat"] }], bots: [{ botId: APP, scopes: ["personal", "groupChat"], supportsTargetedMessages: true, supportsFiles: false }], validDomains: [HOST], webApplicationInfo: { id: APP, resource } });
    expect(resource).toBe(`api://${HOST}/botid-${APP}`);
    // The one right it asks: to put a page of its own on the stage of a meeting this person presents in. It reads no chat and hears nothing.
    expect(m.authorization).toEqual({ permissions: { resourceSpecific: [STAGE] } }); expect(JSON.stringify(m)).not.toMatch(/ChatMessage|OnlineMeeting|Calls\.|Transcript|Recording/);
    for (const k of ["devicePermissions", "composeExtensions", "connectors", "configurableTabs", "copilotAgents", "extensions", "activities"]) expect(m, k).not.toHaveProperty(k);
    expect(m.permissions).toEqual(["identity"]);
    // The three questions and no fourth, in each place; where others are in the chat the menu of a slash offers them, which hides question and answer.
    const [bot] = m.bots as { commandLists: { scopes: string[]; triggers: string[]; commands: { title: string }[] }[] }[];
    expect(bot!.commandLists.map((x) => [x.scopes.join(), x.triggers.join(), x.commands.map((k) => k.title).join()])).toEqual([["personal", "mention", "due,stopped,why"], ["groupChat", "slash,mention", "due,stopped,why"]]);
    for (const x of bot!.commandLists.flatMap((l) => l.commands)) expect(["due", "stopped", "why"]).toContain(askOf(`/${x.title} NK-1`).kind);
  });
  it("without messages: no bot in it, and the address Microsoft asks for then", () => {
    const { manifest: m, resource } = make({ messages: false });
    expect(m).not.toHaveProperty("bots"); expect(files(make({ messages: false }).zip)["nl.json"]!.toString()).not.toContain("bots[");
    expect(resource).toBe(resourceOf(HOST, APP, false));
    expect(resource).toBe(`api://${HOST}/${APP}`);
    expect(schemaProblems(m, "MicrosoftTeams")).toEqual([]);
  });
  it("without --outlook the package is byte for byte what it was before there was a pane", () => {
    expect([make(), make({ messages: false })].map((x) => createHash("sha256").update(x.zip).digest("hex"))).toEqual(["2172982f21a6abab4d3040b663f6766b5fb8b5cfe8fbb7423db42b687e2bea7b", "6f7f3aeb055438447d24337d34e777c4b7fac17a35b402d0911e8d651ef70fee"]);
  });
  describe("with the pane beside a mail", () => {
    const p = make({ outlook: true }), m = p.manifest, ext = (m.extensions as { requirements: unknown; runtimes: { code: object; actions: { id: string; type: string }[] }[]; ribbons: { contexts: string[]; tabs: { groups: { label: string; controls: { actionId: string; supertip: { title: string; description: string }; icons: { size: number; url: string }[] }[] }[] }[] }[] }[])[0]!;
    it("one app, right by the same schema of Microsoft's, with the same id, address, tab and bot", () => {
      expect(schemaProblems(m, "MicrosoftTeams")).toEqual([]);
      const plain = make(); expect([p.appId, p.resource, m.staticTabs, m.bots, m.webApplicationInfo, m.validDomains, m.permissions]).toEqual([plain.appId, plain.resource, plain.manifest.staticTabs, plain.manifest.bots, plain.manifest.webApplicationInfo, plain.manifest.validDomains, plain.manifest.permissions]);
      expect(Object.keys(files(p.zip))).toEqual(["manifest.json", "nl.json", "color.png", "outline.png"]);
      expect(schemaProblems(make({ outlook: true, messages: false }).manifest, "MicrosoftTeams")).toEqual([]);
    });
    it("it asks to read the item that is open, and for nothing else of a mailbox or of anything", () => {
      expect(m.authorization).toEqual({ permissions: { resourceSpecific: [STAGE, { name: "MailboxItem.Read.User", type: "Delegated" }] } });
      expect(JSON.stringify(m)).not.toMatch(/ReadWrite|Mailbox\.|AppendOnSend|SharedFolder|autoRunEvents|executeFunction|mailCompose|Application"/);
    });
    it("one button beside a mail that is read, which opens the pane of this server", () => {
      expect(ext.runtimes).toMatchObject([{ code: { page: `https://${HOST}/v1/teams/outlook` }, actions: [{ id: "openPane", type: "openPage" }] }]);
      expect(ext.ribbons.map((x) => x.contexts)).toEqual([["mailRead"]]);
      const [g] = ext.ribbons[0]!.tabs[0]!.groups, [b] = g!.controls;
      expect(b!.actionId).toBe("openPane"); expect(g!.label.length).toBeLessThanOrEqual(16);
      expect(b!.icons.map((x) => x.url)).toEqual([16, 32, 80].map((n) => `https://${HOST}/v1/teams/outlook/icon/${n}`));
    });
    it("each Dutch word stands for one that is there, and fits what Outlook shows of it", () => {
      const nl = JSON.parse(files(p.zip)["nl.json"]!.toString()) as Record<string, string>;
      expect(schemaProblems(nl, "MicrosoftTeams.Localization")).toEqual([]);
      for (const k of Object.keys(nl).filter((x) => x !== "$schema")) expect(typeof k.split(/[.[\]]+/).filter(Boolean).reduce<unknown>((v, x) => (v as Record<string, unknown> | undefined)?.[x], m), k).toBe("string");
      // Microsoft's page (create-addin-commands-unified-manifest, 2 December 2026): 128 for the words over a button, though the schema takes 250.
      for (const t of [ext.ribbons[0]!.tabs[0]!.groups[0]!.controls[0]!.supertip.description, nl["extensions[0].ribbons[0].tabs[0].groups[0].controls[0].supertip.description"]!]) expect(t.length).toBeLessThanOrEqual(128);
    });
  });
  describe("with the pane in Outlook, Word, Excel and PowerPoint", () => {
    interface Ext { requirements: { scopes: string[] }; runtimes: { requirements: { scopes: string[]; capabilities?: unknown }; code: { page: string }; actions: Record<string, unknown>[] }[]; ribbons: { requirements: { scopes: string[] }; contexts: string[]; tabs: { groups: { label: string; controls: { label: string; actionId: string; supertip: { description: string }; icons: { url: string }[] }[] }[] }[] }[] }
    const p = make({ office: true }), m = p.manifest, extOf = (x: Record<string, unknown>) => (x.extensions as Ext[])[0]!, ext = extOf(m);
    it("one app for all of them, right by the same schema, with the same id, address, tab and bot", () => {
      expect(schemaProblems(m, "MicrosoftTeams")).toEqual([]);
      const plain = make(); expect([p.appId, p.resource, m.staticTabs, m.bots, m.webApplicationInfo, m.validDomains, m.permissions]).toEqual([plain.appId, plain.resource, plain.manifest.staticTabs, plain.manifest.bots, plain.manifest.webApplicationInfo, plain.manifest.validDomains, plain.manifest.permissions]);
      expect(ext.requirements.scopes).toEqual(["mail", "document", "workbook", "presentation"]);
      // Nothing that only Outlook has is asked of the other three: they would not install it.
      expect(ext.requirements).not.toHaveProperty("capabilities");
      expect(schemaProblems(make({ office: true, messages: false }).manifest, "MicrosoftTeams")).toEqual([]);
    });
    it("it asks for the item that is open and the document that is open, and for nothing else of a mailbox or of anything", () => {
      expect(m.authorization).toEqual({ permissions: { resourceSpecific: [STAGE, { name: "MailboxItem.Read.User", type: "Delegated" }, { name: "Document.ReadWrite.User", type: "Delegated" }] } });
      expect(JSON.stringify(m)).not.toMatch(/Mailbox\.|MailboxItem\.ReadWrite|AppendOnSend|SharedFolder|autoRunEvents|executeFunction|mailCompose|multiselect|Application"/);
    });
    it("one button in each, Outlook's beside a mail that is read, and each opens its own page of this server", () => {
      expect(ext.runtimes.map((r) => [r.requirements.scopes.join(), r.code.page])).toEqual([["mail", `https://${HOST}/v1/teams/outlook`], ["document,presentation", `https://${HOST}/v1/teams/office`], ["workbook", `https://${HOST}/v1/teams/excel`]]);
      expect(ext.ribbons.map((r) => [r.requirements.scopes.join(), r.contexts.join()])).toEqual([["mail", "mailRead"], ["document,presentation", "default"], ["workbook", "default"]]);
      for (const [i, r] of ext.ribbons.entries()) { const [b] = r.tabs[0]!.groups[0]!.controls; expect(b!.label).toBe(i === 2 ? "Purser" : "To Purser"); expect(ext.runtimes[i]!.actions.map((a) => a.id)).toEqual([b!.actionId]); expect(b!.icons.map((x) => x.url)).toEqual([16, 32, 80].map((n) => `https://${HOST}/v1/teams/outlook/icon/${n}`)); }
    });
    it("Excel's page runs as long as the workbook, without a second pane, with Purser's functions in it; the others have none", () => {
      const [, other, excel] = ext.runtimes as unknown as { lifetime: string; code: { script?: string }; actions: object[]; requirements: { capabilities?: object[] }; customFunctions?: object }[];
      expect(excel).toMatchObject({ lifetime: "long", code: { script: `https://${HOST}/v1/teams/excel/cells.js` }, requirements: { capabilities: [{ name: "SharedRuntime", minVersion: "1.1" }] }, customFunctions: { namespace: { id: "PURSER", name: "PURSER" }, metadataUrl: `https://${HOST}/v1/teams/excel/cells.json` } });
      expect(excel!.actions.every((a) => !("view" in a))).toBe(true); expect([other!.lifetime, other!.customFunctions, other!.code.script]).toEqual(["short", undefined, undefined]);
    });
    it("each Dutch word stands for one that is there, and fits what Office shows of it", () => {
      const nl = JSON.parse(files(p.zip)["nl.json"]!.toString()) as Record<string, string>;
      expect(schemaProblems(nl, "MicrosoftTeams.Localization")).toEqual([]);
      for (const k of Object.keys(nl).filter((x) => x !== "$schema")) expect(typeof k.split(/[.[\]]+/).filter(Boolean).reduce<unknown>((v, x) => (v as Record<string, unknown> | undefined)?.[x], m), k).toBe("string");
      for (const [i, r] of ext.ribbons.entries()) for (const t of [r.tabs[0]!.groups[0]!.controls[0]!.supertip.description, nl[`extensions[0].ribbons[${i}].tabs[0].groups[0].controls[0].supertip.description`]!]) expect(t.length).toBeLessThanOrEqual(128);
    });
    it("every mail that is picked: only when it is asked for by name, and then with the right to the whole mailbox and nothing more", () => {
      const many = make({ office: true, manyMails: true }).manifest;
      expect(schemaProblems(many, "MicrosoftTeams")).toEqual([]);
      expect(many.authorization).toEqual({ permissions: { resourceSpecific: [STAGE, { name: "Mailbox.ReadWrite.User", type: "Delegated" }, { name: "Document.ReadWrite.User", type: "Delegated" }] } });
      expect(extOf(many).runtimes[0]!.actions).toMatchObject([{ id: "openPane", multiselect: true, supportsNoItemContext: true }]);
      const back = structuredClone(many) as typeof m; (back.authorization as { permissions: { resourceSpecific: { name: string }[] } }).permissions.resourceSpecific[1]!.name = "MailboxItem.Read.User";
      delete extOf(back).runtimes[0]!.actions[0]!.multiselect; delete extOf(back).runtimes[0]!.actions[0]!.supportsNoItemContext;
      expect(back).toEqual(m);
    });
  });
  it("the page says what the code does", () => {
    const page = readFileSync("infra/azure/services/teams.md", "utf8");
    expect(page).toContain(`${TIE_DAYS} days, then the passkey again`);
    expect(page).toContain("scripts/teams-package.ts --host");
    for (const text of [page, readFileSync("integrations/teams/README.md", "utf8"), readFileSync("integrations/teams/nl.json", "utf8"), JSON.stringify(make().manifest), JSON.stringify(make({ outlook: true }).manifest), readFileSync("integrations/teams/outlook.nl.json", "utf8"), JSON.stringify(make({ office: true }).manifest), readFileSync("integrations/teams/office.nl.json", "utf8")]) expect(text).not.toMatch(/\bcertified\b|\bpartner\b|\bbank(?:ing)? app\b/i);
  });
});
