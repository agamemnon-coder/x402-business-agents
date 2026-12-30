// The Teams app's package (scripts/teams-package.ts, integrations/teams/): what it refuses to make, that Microsoft's schema of the
// present manifest finds nothing in it, and that it asks for no more than the tab and the messages need. No network.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TIE_DAYS } from "../cloud/node-host/azure/teamsTies.js";
import { appIdOf, PackageRefused, pngOf, resourceOf, schemaProblems, teamsPackage } from "../scripts/teams-package.js";

const APP = "0b0b0b0b-1111-4222-8333-444444444444", HOST = "purser.example.com", good = { host: HOST, clientId: APP };
const make = (o: Partial<Parameters<typeof teamsPackage>[0]> = {}) => teamsPackage({ ...good, ...o });
/** A stored zip's files. */
const files = (zip: Buffer): Record<string, Buffer> => { const out: Record<string, Buffer> = {}; let at = 0; while (zip.readUInt32LE(at) === 0x04034b50) { const n = zip.readUInt16LE(at + 26), size = zip.readUInt32LE(at + 18); out[zip.toString("utf8", at + 30, at + 30 + n)] = zip.subarray(at + 30 + n, at + 30 + n + size); at += 30 + n + size; } return out; };

describe("what it does not make", () => {
  it.each<[string, Partial<Parameters<typeof teamsPackage>[0]>]>([
    ["an address in place of a host", { host: "https://purser.example.com" }], ["a host with a port", { host: "purser.example.com:8080" }], ["this machine", { host: "localhost" }], ["an address by number", { host: "10.0.0.1" }], ["capitals, which Android does not take", { host: "Purser.example.com" }],
    ["one of Purser's live addresses", { host: "app.purseragent.com" }], ["words in the host", { host: 'x.example","a":"b' }], ["no application's id", { clientId: "purser" }], ["no version", { version: "1" }], ["a version with words", { version: "1.0.0-beta" }],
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
  it("one personal tab on this server, single sign-on, a bot that only writes, and no other right", () => {
    const { manifest: m, resource } = make();
    expect(m).toMatchObject({ manifestVersion: "1.31", staticTabs: [{ contentUrl: `https://${HOST}/v1/teams/tab?theme={app.theme}&lang={app.locale}`, scopes: ["personal"] }], bots: [{ botId: APP, scopes: ["personal"], isNotificationOnly: true }], validDomains: [HOST], webApplicationInfo: { id: APP, resource } });
    expect(resource).toBe(`api://${HOST}/botid-${APP}`);
    for (const k of ["authorization", "devicePermissions", "composeExtensions", "connectors", "configurableTabs", "copilotAgents", "extensions", "activities"]) expect(m, k).not.toHaveProperty(k);
    expect(m.permissions).toEqual(["identity"]);
  });
  it("without messages: no bot in it, and the address Microsoft asks for then", () => {
    const { manifest: m, resource } = make({ messages: false });
    expect(m).not.toHaveProperty("bots");
    expect(resource).toBe(resourceOf(HOST, APP, false));
    expect(resource).toBe(`api://${HOST}/${APP}`);
    expect(schemaProblems(m, "MicrosoftTeams")).toEqual([]);
  });
  it("the page says what the code does", () => {
    const page = readFileSync("infra/azure/services/teams.md", "utf8");
    expect(page).toContain(`${TIE_DAYS} days, then the passkey again`);
    expect(page).toContain("scripts/teams-package.ts --host");
    for (const text of [page, readFileSync("integrations/teams/README.md", "utf8"), readFileSync("integrations/teams/nl.json", "utf8"), JSON.stringify(make().manifest)]) expect(text).not.toMatch(/\bcertified\b|\bpartner\b|\bbank(?:ing)? app\b/i);
  });
});
