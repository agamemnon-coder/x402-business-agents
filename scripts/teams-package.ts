// The Teams app's package (integrations/teams/, docs: infra/azure/services/teams.md): one zip with the manifest, its Dutch words and the
// two icons, for one server and one registration in Entra, checked against Microsoft's own schema before it is written.
//   npx tsx scripts/teams-package.ts --host purser.example.com --client-id <application id> [--version 1.0.1] [--no-messages] [--office [--many-mails] | --outlook] [--out purser-teams.zip]
//   npx tsx scripts/teams-package.ts icons     draws color.png, outline.png and the button's three again from Purser's mark, with the Chromium of this machine
// --office: with the pane in Outlook, Word, Excel and PowerPoint (office.json, and its Dutch in office.nl.json). --outlook: the same pane in Outlook alone
// (outlook.json). The tab opens in Outlook and Microsoft 365 either way. --many-mails: Outlook may also hand over every mail that is picked in the list, up to
// a hundred. Microsoft gives that only with the right to read and write the whole mailbox, so it is asked for apart (infra/azure/services/teams.md).
// It asks nothing of Microsoft, holds no secret and sends nothing anywhere. The same input gives the same bytes.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Ajv, type ErrorObject } from "ajv";
import { isLiveHost } from "../cloud/node-host/settings.js";
import { zipStore } from "../src/lib/zip.js";

const DIR = new URL("../integrations/teams/", import.meta.url);
const file = (name: string): Buffer => readFileSync(new URL(name, DIR));
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/, VERSION = /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})$/;

export interface PackageInput { host: string; clientId: string; version?: string; /** The bot that sends the messages; without it the app is the tab alone. */ messages?: boolean; /** The pane beside a mail in Outlook, and nothing in the others. */ outlook?: boolean; /** The pane in Outlook, Word, Excel and PowerPoint. */ office?: boolean; /** With it: Outlook hands over the mails that are picked, which takes the right to the whole mailbox. */ manyMails?: boolean }

/** The app's own id in Teams: always the same for one server and registration, so a newer package is an update and no second app. */
export function appIdOf(host: string, clientId: string): string {
  const h = createHash("sha256").update(`purser/teams-app/v1\0${host}\0${clientId}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x80; h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.toString("hex");
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}
/** The registration's Application ID URI, in the form Microsoft asks for (with a bot it names the bot): it has to be the very same in Entra. */
export const resourceOf = (host: string, clientId: string, messages: boolean): string => `api://${host}/${messages ? "botid-" : ""}${clientId}`;

/** What is wrong with a JSON file by one of Microsoft's schemas (draft 04, whose few words used there mean the same to ajv); nothing: it is right. */
export function schemaProblems(value: unknown, schema: "MicrosoftTeams" | "MicrosoftTeams.Localization"): string[] {
  const s = JSON.parse(file(`schema/${schema}.schema.json`).toString("utf8")) as Record<string, unknown>;
  delete s.$schema;
  const check = new Ajv({ strict: false, allErrors: true, unicodeRegExp: false, formats: { uri: (v: string) => URL.canParse(v), email: /^\S+@\S+$/ } }).compile(s);
  return check(value) ? [] : (check.errors ?? []).map((e: ErrorObject) => `${e.instancePath || "/"} ${e.message ?? ""}${e.params.additionalProperty ? ` (${String(e.params.additionalProperty)})` : ""}`);
}

/** A PNG's width, height and whether it can be see-through. */
export function pngOf(b: Uint8Array): { width: number; height: number; alpha: boolean } {
  const v = Buffer.from(b);
  if (v.length < 33 || v.readUInt32BE(0) !== 0x89504e47 || v.toString("latin1", 12, 16) !== "IHDR") throw new Error("no PNG");
  return { width: v.readUInt32BE(16), height: v.readUInt32BE(20), alpha: v[25] === 6 || v[25] === 4 };
}

export class PackageRefused extends Error {}

/** The two marks on Outlook's button, and the one right Microsoft asks for with them. */
function manyMails(m: Record<string, unknown>): void {
  const { authorization: a, extensions: [e] } = m as unknown as { authorization: { permissions: { resourceSpecific: { name: string }[] } }; extensions: [{ runtimes: { actions: Record<string, unknown>[] }[] }] };
  a.permissions.resourceSpecific.find((p) => p.name === "MailboxItem.Read.User")!.name = "Mailbox.ReadWrite.User";
  Object.assign(e.runtimes[0]!.actions[0]!, { multiselect: true, supportsNoItemContext: true });
}

export function teamsPackage(i: PackageInput): { zip: Buffer; manifest: Record<string, unknown>; appId: string; resource: string } {
  const host = i.host.trim(), clientId = i.clientId.trim().toLowerCase(), version = i.version ?? "1.0.0", messages = i.messages ?? true;
  if (!HOST.test(host)) throw new PackageRefused("the host is a name like purser.example.com, in small letters: no https://, no path, no port");
  // This is a sandbox's app: test money. The live product has none.
  if (isLiveHost(host)) throw new PackageRefused("that is one of Purser's live addresses, and this app belongs to a sandbox of its own");
  if (!GUID.test(clientId)) throw new PackageRefused("the client id is the Application (client) ID of the registration in Microsoft Entra");
  if (!VERSION.test(version)) throw new PackageRefused("a version is like 1.0.1");
  const appId = appIdOf(host, clientId), resource = resourceOf(host, clientId, messages);
  const filled = (name: string): Record<string, unknown> => {
    const text = file(name).toString("utf8").replaceAll("{{HOST}}", host).replaceAll("{{CLIENT_ID}}", clientId).replaceAll("{{APP_ID}}", appId).replaceAll("{{RESOURCE}}", resource);
    if (text.includes("{{")) throw new PackageRefused(`integrations/teams/${name} has a place nothing is filled in for`);
    return JSON.parse(text) as Record<string, unknown>;
  };
  if (i.manyMails && !i.office) throw new PackageRefused("--many-mails goes with --office");
  if (i.office && i.outlook) throw new PackageRefused("--office has Outlook in it: leave --outlook out");
  const pane = i.office ? "office" : i.outlook ? "outlook" : null, base = filled("manifest.json"), more = pane ? filled(`${pane}.json`) : {}, manifest: Record<string, unknown> = { ...base, ...more, version };
  // Each asks its own rights: the pane's come beside the meeting's, and do not take their place.
  type Rights = { permissions: { resourceSpecific: object[] } } | undefined;
  manifest.authorization = { permissions: { resourceSpecific: [base, more].flatMap((m) => (m.authorization as Rights)?.permissions.resourceSpecific ?? []) } };
  if (i.manyMails) manyMails(manifest);
  const nl: Record<string, unknown> = { ...filled("nl.json"), ...(pane ? filled(`${pane}.nl.json`) : {}) };
  if (!messages) { delete (manifest as { bots?: unknown }).bots; for (const k of Object.keys(nl)) if (k.startsWith("bots[")) delete nl[k]; }
  const color = file("color.png"), outline = file("outline.png");
  const problems = [...schemaProblems(manifest, "MicrosoftTeams").map((p) => `manifest.json: ${p}`), ...schemaProblems(nl, "MicrosoftTeams.Localization").map((p) => `nl.json: ${p}`)];
  const c = pngOf(color), o = pngOf(outline);
  if (c.width !== 192 || c.height !== 192) problems.push("color.png is not 192 by 192");
  if (o.width !== 32 || o.height !== 32 || !o.alpha) problems.push("outline.png is not 32 by 32 and see-through");
  if (problems.length) throw new PackageRefused(problems.join("\n"));
  const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
  return { manifest, appId, resource, zip: zipStore([{ path: "manifest.json", content: json(manifest) }, { path: "nl.json", content: json(nl) }, { path: "color.png", content: color }, { path: "outline.png", content: outline }], "2026-01-01T00:00:00Z") };
}

async function drawIcons(): Promise<void> {
  const png = async (size: number, body: string): Promise<Buffer> => {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<body style="margin:0;background:transparent">${body}</body>`);
    const shot = await page.screenshot({ omitBackground: true, type: "png" });
    await page.close();
    return shot;
  };
  const { chromium } = await import("playwright"), mark = readFileSync(new URL("../docs/assets/brand/purser-mark.svg", import.meta.url), "utf8").trim();
  const square = /<rect [^>]*\/>/.exec(mark)?.[0], pen = /<g [\s\S]*<\/g>/.exec(mark)?.[0];
  if (!square || !pen) throw new Error("purser-mark.svg is not the square and the pen it was");
  const svg = (body: string, size: number, box = "0 0 30 30") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${size}" height="${size}" style="display:block">${body}</svg>`;
  // Teams rounds the corners itself, and keeps what matters inside the middle 120 of 192 pixels: the pen is 16 of 30 wide. The outline is
  // the pen alone, white and see-through round it, as large as 32 pixels let it be.
  const icons = [["color.png", 192, svg(square.replace(/ rx="[\d.]+"/, "") + pen, 192)], ["outline.png", 32, svg(pen, 32, "6.2 6.2 17.6 17.6")]] as const;
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
  for (const [name, size, body] of icons) writeFileSync(new URL(name, DIR), await png(size, body));
  // The button's in Outlook: Outlook fetches those from the server, so they are part of it (cloud/node-host/azure/teamsOutlook.ts).
  const three = [];
  for (const size of [16, 32, 80]) three.push(`  "${size}": "${(await png(size, svg(square + pen, size))).toString("base64")}",`);
  writeFileSync(new URL("../cloud/node-host/azure/teamsIcons.gen.ts", import.meta.url), `// Generated by npx tsx scripts/teams-package.ts icons from docs/assets/brand/purser-mark.svg. Do not edit.\nexport const PANE_ICONS = {\n${three.join("\n")}\n} as const;\n`);
  await browser.close();
}

async function main(args: string[]): Promise<void> {
  if (args[0] === "icons") return drawIcons();
  const at = (n: string): string | undefined => { const i = args.indexOf(n); return i < 0 ? undefined : args[i + 1]; };
  const known = new Set(["--host", "--client-id", "--version", "--out", "--no-messages", "--outlook", "--office", "--many-mails"]), odd = args.find((a, i) => a.startsWith("--") ? !known.has(a) : !["--host", "--client-id", "--version", "--out"].includes(args[i - 1] ?? ""));
  if (odd || !at("--host") || !at("--client-id")) throw new PackageRefused(`${odd ? `${odd} is not known here\n` : ""}npx tsx scripts/teams-package.ts --host <name> --client-id <application id> [--version 1.0.1] [--no-messages] [--office [--many-mails] | --outlook] [--out purser-teams.zip]`);
  const version = at("--version"), p = teamsPackage({ host: at("--host")!, clientId: at("--client-id")!, ...(version === undefined ? {} : { version }), messages: !args.includes("--no-messages"), outlook: args.includes("--outlook"), office: args.includes("--office"), manyMails: args.includes("--many-mails") }), out = resolve(at("--out") ?? "purser-teams.zip");
  writeFileSync(out, p.zip);
  console.log(`${out}: ${p.zip.length} bytes, right by Microsoft's schema (manifest ${String(p.manifest.manifestVersion)}).\nIn Entra, under Expose an API, the Application ID URI has to be exactly:\n  ${p.resource}`);
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) main(process.argv.slice(2)).catch((e: unknown) => { console.error(e instanceof PackageRefused ? e.message : e); process.exit(1); });
