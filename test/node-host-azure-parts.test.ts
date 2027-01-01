// The parts of Azure's on the Node host as one (cloud/node-host/azure/parts.ts): a part half set keeps the server from starting, and
// everything that is wrong is said at once and never a value; a part that does not start leaves the others and the server as they
// are; without the notices the mailboxes get their own clock; and Copilot is not left out quietly. No network.
import { readFileSync } from "node:fs";
import Database from "better-sqlite3";
import { fallbackRecorded } from "../src/compliance/recordedServices.js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPILOT_NAME } from "../cloud/node-host/azure/copilotSettings.js";
import { M365_NAMES } from "../cloud/node-host/azure/m365Settings.js";
import { azureParts, BESIDES, readAll, readParts, type PartsStart } from "../cloud/node-host/azure/parts.js";
import { TEAMS_NAMES } from "../cloud/node-host/azure/teamsSettings.js";
import { fileD1 } from "../cloud/node-host/d1.js";
import { keepOnly, MADE_UP, SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { ROUTES } from "../cloud/src/app.js";
import { MORE_IN_CONSOLE } from "../cloud/src/console.js";
import { d1Sql, type D1Like } from "../cloud/src/store.js";
import { SETTINGS_TEXT } from "./fakes/azure.js";
import { ASK_SETTINGS } from "./fakes/azureAsk.js";
import { BACKUP } from "./support/fakeBlobs.js";
import { SETTINGS } from "./support/nodeHttpHost.js";

const ID = "11111111-2222-4333-8444-555555555555", SECRET = "hunter2-hunter2-hunter2", WORD = Buffer.alloc(32, 7).toString("base64");
/** Each part's settings, whole. */
const WHOLE = {
  readers: { AZURE_READERS: SETTINGS_TEXT, AZURE_READERS_IDENTITY: ID },
  ask: { AZURE_ASK: JSON.stringify(ASK_SETTINGS), AZURE_ASK_IDENTITY: ID },
  speech: { AZURE_SPEECH_ENDPOINT: "https://purser-speech-x.cognitiveservices.azure.com", AZURE_SPEECH_RESOURCE: `/subscriptions/${ID}/resourceGroups/purser-azure/providers/Microsoft.CognitiveServices/accounts/purser-speech-x`, AZURE_SPEECH_IDENTITY: ID, AZURE_SPEECH_DAY_CENTS: "100" },
  monitor: { AZURE_MONITOR_ENDPOINT: "https://purser-x.swedencentral.ingest.monitor.azure.com", AZURE_MONITOR_RULE: `dcr-${"0".repeat(32)}`, AZURE_MONITOR_IDENTITY: ID },
  backup: BACKUP,
  defence: { AZURE_DEFENCE_RECORDS: "https://purserblobstest.blob.core.windows.net/defence", AZURE_DEFENCE_IDENTITY: ID },
  copilot: { [COPILOT_NAME]: "on" },
  m365: { [M365_NAMES.tenant]: ID, [M365_NAMES.client]: ID, [M365_NAMES.secret]: SECRET },
  teams: { [TEAMS_NAMES.tenant]: ID, [TEAMS_NAMES.client]: ID, [TEAMS_NAMES.secret]: SECRET, [TEAMS_NAMES.notices]: "bot" },
  mail: { AZURE_MAIL_CONTAINER: "https://pursermailtest.blob.core.windows.net/mail-drop", AZURE_MAIL_BUS: "purser-mail-test.servicebus.windows.net", AZURE_MAIL_DOMAIN: "mail.invalid", AZURE_MAIL_IDENTITY: ID },
  events: { AZURE_EVENTS_URL: "https://purser-events-x.azurewebsites.net", AZURE_EVENTS_BUS: "purser-mail-test.servicebus.windows.net", AZURE_EVENTS_IDENTITY: ID, AZURE_EVENTS_STATE: WORD },
  fraudlab: { AZURE_FRAUDLAB_RECORDS: "https://purserblobstest.blob.core.windows.net/fraud-lab", AZURE_FRAUDLAB_IDENTITY: ID },
  auditCopy: { AZURE_AUDIT_COPY_HOST: "purser-copy-x.postgres.database.azure.com", AZURE_AUDIT_COPY_IDENTITY: ID },
  evidence: { AZURE_EVIDENCE_LEDGER: "purser-evidence-x", AZURE_EVIDENCE_IDENTITY: ID },
  about: { AZURE_ABOUT_PAGE: "on" },
  live: { AZURE_LIVE_COMPANY: "bakery-test" }, openCompany: { AZURE_OPEN_COMPANY: "garage-test" },
};
const SHIELD = { AZURE_SHIELD_ENDPOINT: "https://purser-shield-x.cognitiveservices.azure.com", AZURE_SHIELD_IDENTITY: ID };
const ALL: Record<string, string> = Object.assign({}, ...Object.values(WHOLE), SHIELD);
const problems = (run: () => unknown): string[] => { try { run(); return []; } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; return e.problems; } };

describe("the settings of all of them", () => {
  it("none: all off; whole: all on, and the server knows every name", () => {
    expect(readAll(SETTINGS, { serves: true }).parts).toEqual({ readers: null, ask: null, speech: null, shield: null, translate: null, monitor: null, backup: null, defence: null, copilot: false, m365: null, teams: null, mail: null, events: null, fraudlab: null, auditCopy: null, evidence: null, about: false, beside: [], live: null, openCompany: null, onAzure: false, madeUp: [] });
    const { parts } = readAll({ ...SETTINGS, ...ALL, [MADE_UP]: "bakery-test, garage-test", CONTAINER_APP_NAME: "purser", CONTAINER_APP_REVISION: "purser--1" }, { serves: true });
    // One may not be on yet: its row in the register is not whole (test/azure-translate.test.ts has its settings).
    expect(Object.entries(parts!).filter(([, v]) => !v).map(([k]) => k)).toEqual(fallbackRecorded("azure-translator") ? [] : ["translate"]);
    expect(parts!.madeUp).toEqual(["bakery-test", "garage-test"]);
    // Half of what Container Apps tells its containers is not that platform.
    expect(readAll({ ...SETTINGS, CONTAINER_APP_NAME: "purser" }, { serves: true }).parts!.onAzure).toBe(false);
    // The first start answers nobody and reads none of them.
    expect(readAll({ ...SETTINGS, AZURE_MAIL_BUS: "x" }, { serves: false }).parts).toBeNull();
  });
  it("what stands beside the server is only named, by the names there are and each once", () => {
    expect(readParts({ AZURE_BESIDE: "sentinel load" }).beside).toEqual(["sentinel", "load"]);
    for (const v of ["sentinel sentinel", "hunter2", "Sentinel"]) { let said = ""; try { readParts({ AZURE_BESIDE: v }); } catch (e) { said = (e as { problems: string[] }).problems.join(); } expect(said, v).toContain("AZURE_BESIDE names something else than sentinel or load"); expect(said).not.toContain("hunter2"); }
    const bicep = readFileSync("infra/azure/parts.bicep", "utf8"); expect(bicep).toContain(`['${BESIDES.join("', '")}']`);
  });


  it.each(Object.entries(WHOLE).filter(([, s]) => Object.keys(s).length > 1).flatMap(([part, s]) => Object.keys(s).filter((n) => n !== TEAMS_NAMES.notices).map((n) => [part, n] as const)))("%s without %s: refused, and that one is named", (part, name) => {
    const env = { ...SETTINGS, ...WHOLE.m365, ...WHOLE[part as keyof typeof WHOLE], [name]: "" }, said = problems(() => readAll(env, { serves: true }));
    expect(said).toHaveLength(1);
    expect(said[0]).toMatch(new RegExp(`${name}\\b.* is not set`));
  });

  it("everything wrong with the server and with every part is said at once, by name and never by value", () => {
    const said = problems(() => readAll({ ...SETTINGS, SESSION_SECRET: "", ...ALL, AZURE_MAIL_BUS: SECRET, AZURE_MIAL_DOMAIN: SECRET, AZURE_AUDIT_COPY_HOST: SECRET, AZURE_AUDITCOPY_HOST: SECRET, AZURE_EVIDENCE_LEDGER: `https://${SECRET}`, AZURE_MONITOR_RULE: SECRET, [COPILOT_NAME]: SECRET, [TEAMS_NAMES.tenant]: SECRET, [M365_NAMES.client]: SECRET, AZURE_EVENTS_STATE: SECRET, AZURE_READERS: `{"openai": "${SECRET}"}`, [MADE_UP]: `Bakery ${SECRET}!` }, { serves: true }));
    for (const n of ["SESSION_SECRET", "AZURE_MAIL_BUS", "AZURE_MIAL_DOMAIN is no setting of this server", "AZURE_AUDIT_COPY_HOST is not", "AZURE_AUDITCOPY_HOST is no setting of this server", "AZURE_EVIDENCE_LEDGER is not", "AZURE_MONITOR_RULE", COPILOT_NAME, TEAMS_NAMES.tenant, M365_NAMES.client, "AZURE_EVENTS_STATE", "AZURE_READERS", MADE_UP]) expect(said.join("\n"), n).toContain(n);
    expect(said.join("\n")).not.toContain("hunter2");
  });

  it("the shield, whole: on; half set: refused, by name; and the fraud lab's key is no setting of the server's", () => {
    expect(readParts(SHIELD).shield).toEqual({ endpoint: SHIELD.AZURE_SHIELD_ENDPOINT, identity: ID });
    for (const n of Object.keys(SHIELD)) expect(problems(() => readParts({ ...SHIELD, [n]: "" })), n).toEqual([expect.stringContaining(`${n} is not set`) as string]);
    expect(problems(() => readParts({ ...WHOLE.fraudlab, AZURE_FRAUDLAB_KEY: SECRET }))).toEqual(["AZURE_FRAUDLAB_KEY is no setting of the fraud lab here"]);
  });

  it("the translator, whole, is refused for as long as its row in the register is not", () => {
    const whole = { AZURE_TRANSLATE_RESOURCE: `/subscriptions/${ID}/resourceGroups/x/providers/Microsoft.CognitiveServices/accounts/purser-translate-x`, AZURE_TRANSLATE_IDENTITY: ID, AZURE_TRANSLATE_CHARACTERS: "200000", AZURE_TRANSLATE_CENTS: "200" };
    expect(problems(() => readParts(whole))).toEqual(fallbackRecorded("azure-translator") ? [] : [expect.stringContaining("azure-translator") as string]);
  });

  it("notices of mailboxes there are none of; readers that would never be asked", () => {
    expect(problems(() => readParts(WHOLE.events))).toEqual(["AZURE_EVENTS_* is set and PURSER_AZURE_M365_* is not: there is no mailbox to hear of"]);
    // With Microsoft 365 half set it is that which is said, once.
    expect(problems(() => readParts({ ...WHOLE.events, ...WHOLE.m365, [M365_NAMES.tenant]: "" }))).toEqual([`${M365_NAMES.tenant} is not set (the directory's id, or organizations)`]);
  });
});

describe("as the server runs them", () => {
  const said: Record<string, unknown>[] = [], n = ROUTES.length;
  let file: Database.Database, broken: RegExp | null, asked: string[];
  const events = (e: string) => said.filter((l) => l.event === e);
  /** The cloud's database, as far as they need it at a start; what matches `broken` fails. */
  const world = (): PartsStart => {
    const db = fileD1(file, () => undefined), D: D1Like = { ...db, prepare: (q) => { if (broken?.test(q)) throw new Error("the disk is gone"); asked.push(q); return db.prepare(q); }, batch: (s) => db.batch(s), exec: (q) => db.exec(q) };
    return { worker: { email: async () => undefined, queue: async () => undefined }, bindings: { DB: D, ORIGIN: "https://x.example", OAUTH_TOKEN_KEY: SETTINGS.OAUTH_TOKEN_KEY, ENGINE: {} } as never, sql: d1Sql(D), ledgers: () => [], host: { snapshot: () => null, confirm: async () => undefined }, since: Date.now(), vault: false };
  };
  const only = (...parts: (keyof typeof WHOLE)[]) => azureParts(readParts(Object.assign({}, ...parts.map((p) => WHOLE[p])) as Record<string, string>));
  beforeEach(() => {
    said.length = 0; asked = []; broken = null;
    file = new Database(":memory:");
    file.exec("CREATE TABLE tenants (id TEXT, slug TEXT, closed_at TEXT, language TEXT); CREATE TABLE users (tenant_id TEXT, id TEXT, erased_at TEXT, role TEXT, language TEXT); CREATE TABLE people_access (tenant_id TEXT, user_id TEXT, deactivated_at TEXT); CREATE TABLE platform_freeze (id INTEGER)");
    vi.stubEnv("IDENTITY_ENDPOINT", "http://127.0.0.1:9/token"); vi.stubEnv("IDENTITY_HEADER", "h");
    for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: string) => { try { said.push(JSON.parse(l) as Record<string, unknown>); } catch { /* not a line of ours */ } });
  });
  afterEach(() => { ROUTES.splice(n); MORE_IN_CONSOLE.connections = ""; MORE_IN_CONSOLE.events = {}; vi.useRealTimers(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("all but Copilot, in their order, and all of them stop", async () => {
    const run = await only("readers", "monitor", "backup", "m365", "teams", "fraudlab", "evidence", "mail", "events").start(world());
    expect(ROUTES.filter((r) => r.path === "/v1/fraud-lab")).toHaveLength(1);
    expect(said.map((l) => String(l.event)).filter((e) => /_on$|_off$|_beat$/.test(e) && e !== "azure_monitor_beat")).toEqual(["azure_readers_off", "m365_on", "teams_on", "evidence_on", "events_on"]);
    expect(ROUTES.filter((r) => r.path.startsWith("/v1/evidence-ledger")).map((r) => `${r.method} ${r.need}`)).toEqual(["GET read", "GET read", "GET read"]);
    expect(events("azure_part_not_started")).toEqual([]);
    // Teams keeps the card of Microsoft 365, so it came after it.
    expect(MORE_IN_CONSOLE.connections).toContain("teamsOwnCard");
    expect(MORE_IN_CONSOLE.connections.length).toBeGreaterThan(10_000);
    const t = Date.now();
    await run.stop();
    expect(Date.now() - t).toBeLessThan(5_000);
    expect(ROUTES.filter((r) => r.path === "/v1/fraud-lab")).toHaveLength(0);
  }, 30_000);

  it("the monitor hears the name of each part that is on, of those beside the server too, and of none that is named and may not be asked", async () => {
    const run = await azureParts(readParts({ ...WHOLE.monitor, ...WHOLE.readers, ...WHOLE.ask, ...WHOLE.speech, ...WHOLE.fraudlab, ...WHOLE.about, ...WHOLE.live, ...WHOLE.openCompany, [MADE_UP]: "bakery-test,garage-test", AZURE_BESIDE: "sentinel load" })).start(world());
    await vi.waitFor(() => { expect(events("azure_monitor_beat")).toHaveLength(1); });
    // No evaluation measured a model yet, and Microsoft's row is not whole: readers, ask and speech do nothing.
    expect(events("azure_monitor_beat")[0]!.parts).toBe("monitor fraudlab about live openCompany sentinel load");
    await run.stop();
  }, 30_000);

  it("one that does not start is said, with the others running and the server going on", async () => {
    broken = /m365_|teams_|evidence_|azure_backup_/;
    const run = await only("monitor", "backup", "m365", "teams", "evidence", "mail").start(world());
    expect(events("azure_part_not_started").map((l) => l.part)).toEqual(["backup", "m365", "teams", "evidence"]);
    expect(ROUTES.length).toBe(n);
    await vi.waitFor(() => { expect(events("azure_monitor_beat")).toHaveLength(1); });
    await run.stop();
  }, 30_000);

  it("one that did not start is said again once an hour, so its alarm stays up, until the server stops", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    broken = /m365_/;
    const run = await only("m365").start(world()), times = () => events("azure_part_not_started").length;
    expect(times()).toBe(1);
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(times()).toBe(3);
    await run.stop();
    await vi.advanceTimersByTimeAsync(2 * 3_600_000);
    expect(times()).toBe(3);
  });

  it("the notices do not start: the mailboxes are looked at by their own clock, every two minutes, or no invoice would come in", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    broken = /azure_mailbox_subscriptions/;
    const run = await only("m365", "events").start(world());
    expect(events("azure_part_not_started")).toMatchObject([{ part: "events" }]);
    const looks = () => asked.filter((q) => /DELETE FROM m365_connections/.test(q)).length;
    expect(looks()).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await vi.waitFor(() => { expect(looks()).toBe(1); });
    await run.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(looks()).toBe(1);
  });

  it("with the notices, theirs is the only clock", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const run = await only("m365", "events").start(world()), looks = () => asked.filter((q) => /DELETE FROM m365_connections/.test(q)).length;
    await vi.waitFor(() => { expect(looks()).toBe(1); });
    await vi.advanceTimersByTimeAsync(4 * 60_000);
    expect(looks()).toBe(1);
    await run.stop();
  });

  it("Copilot without one of the routes it limits: nothing starts, since its token would have more than it may", async () => {
    const at = ROUTES.findIndex((r) => r.method === "POST" && r.path === "/mcp"), [mcp] = ROUTES.splice(at, 1);
    try { await expect(only("copilot", "monitor").start(world())).rejects.toThrow(/POST \/mcp/); } finally { ROUTES.splice(at, 0, mcp!); }
  });

  it("readers that are named and may not be asked: the parser reads, the log says why, and the pages still name who keeps the data", () => {
    const a = only("readers");
    expect(events("azure_readers_off")).toMatchObject([{ level: "warn", why: expect.stringMatching(/not recorded in full|not evaluated/) as string }]);
    expect(a.elsewhere().reader).toBeNull();
    expect(a.elsewhere().named("Cloudflare")).toBe("Microsoft Azure");
    // Nor is anybody asked for another opinion on a text: the shield is not on.
    expect(a.opinion).toBeNull();
    // One function, asked twice: the Worker and the engines are given the same one (../cloud/src/aiReader.ts refuses two).
    expect(a.elsewhere).toBe(a.elsewhere);
  });

  it("readers that were measured, with every other part that wants a yes of its own: texts are read from the first minute, and the log says that scans are not and a voice is not", () => {
    const m = (model: string, version: string) => ({ model, version, reasoning: true, input_usd_per_million: 1, output_usd_per_million: 5 }), set = JSON.parse(SETTINGS_TEXT) as { openai: object };
    const a = azureParts(readParts({ ...WHOLE.ask, ...WHOLE.speech, ...WHOLE.readers, AZURE_READERS: JSON.stringify({ ...set, openai: { endpoint: "https://purser-test.openai.azure.com", read: m("gpt-5.4-mini", "2026-03-17"), review: m("gpt-6.1-terra", "2026-10-26") } }) }));
    expect([typeof a.elsewhere().reader, a.elsewhere().reader?.agents, a.elsewhere().ask, a.elsewhere().speaks]).toEqual(["function", undefined, undefined, undefined]);
    expect(events("azure_readers_off")).toEqual([]);
    expect([events("azure_scans_off").length, events("azure_ask_off").length, events("azure_speech_off").map((l) => l.why)]).toEqual([1, 1, [expect.stringContaining("the owner has not said yes") as string]]);
    expect(a.elsewhere().named('"sv_cloudflare":"Runs Purser and keeps your data"')).toContain("and its AI reads the text of what comes in as an invoice at made-up companies");
  });

  it("a model for Ask and a voice that may not be asked yet: code answers, nobody's voice goes anywhere, the log says why, and the screen to ask on is there", async () => {
    const a = only("ask", "speech");
    expect(events("azure_ask_off")).toMatchObject([{ level: "warn", why: expect.stringMatching(/not recorded in full|not evaluated/) as string }]);
    expect(events("azure_speech_off")).toMatchObject([{ level: "warn", why: expect.stringContaining("the owner has not said yes") as string }]);
    const there = a.elsewhere();
    expect([there.ask, there.speaks, there.connect]).toEqual([undefined, undefined, undefined]);
    expect(there.named("If Claude is on for your company, your question and the records needed to answer it go to Claude (Anthropic) in the United States. If it is off, Purser's code answers and nothing is sent.")).toBe("Purser's code answers, and nothing is sent to an AI.");
    const run = await a.start(world()), paths = ROUTES.map((r) => r.path);
    expect(paths.filter((p) => p.startsWith("/v1/speech"))).toEqual(["/v1/speech/today", "/v1/speech/company/today"]);
    const page = await ROUTES.find((r) => r.path === "/v1/azure/ask")!.run({ url: new URL("https://x.invalid/v1/azure/ask") } as never), html = await page.text();
    expect(page.headers.get("permissions-policy")).toContain("microphone=()");
    expect(html).not.toContain("stand-in-asks"); expect(html).toContain('"voice":false');
    await run.stop();
    expect(ROUTES.filter((r) => r.path.startsWith("/v1/speech") || r.path === "/v1/azure/ask")).toEqual([]);
  });

  it("the copy of the audit logs is the engines', and asks nobody before one of them does; without its settings there is none", () => {
    expect(only().auditCopy).toBeNull();
    expect(only("evidence", "mail").auditCopy).toBeNull();
    expect(only("auditCopy").auditCopy).toMatchObject({ follow: expect.any(Function) as unknown });
    expect(said).toEqual([]);
  });

  it("the identity is asked with what is in the environment before it is emptied; without one, a part that needs it keeps the server from starting", async () => {
    const env = { ...process.env, ...SETTINGS } as Record<string, string | undefined>, { s } = readAll(SETTINGS, { serves: true });
    keepOnly(env, s);
    expect([env.IDENTITY_ENDPOINT, env.IDENTITY_HEADER]).toEqual([undefined, undefined]);
    vi.stubEnv("IDENTITY_ENDPOINT", "");
    for (const p of ["mail", "backup", "defence", "auditCopy", "evidence"] as const) expect(() => only(p), p).toThrow(/no managed identity/);
    expect(() => only()).not.toThrow();
  });
});
