// Everything of Azure's and Microsoft's this server can have, in one place (../main.ts): their settings, and the order in which
// they start and stop. Each part has a page in infra/azure/services/; docs/azure.md has the list, the prices and the switches.
//
// A part is off when none of its settings is there. Half set, wrong or misspelled: the server does not start, and names every
// problem of every part at once, never a value.
//
// THE ORDER
//   before all else   the vault opens the server's own keys (./vault.ts): the settings are read from what it opened
//   before the files  who reads the invoices, and who keeps the data: one answer, given to the engines and to the Worker. And two
//                     that are given to the engines alone: who is asked for one more opinion on an invoice's text, and the copy of
//                     the audit logs outside this server, which every engine asks from its first moment on
//   with the lease    the monitor, so the log of whatever starts after it reaches Azure
//                     the nightly backup, which only reads the server's own files and has nothing in common with the others
//                     what Microsoft's security services found here, read from a container: a route and a line on the platform's page
//                     Copilot, Microsoft 365, Teams: they change the Worker's routes and its page, so before the first
//                     request. The translator before Teams, whose paper it is read on too. Teams after Microsoft 365: it adds its card to that one's. Then two more with routes and nothing
//                     else in common with these: the fraud lab's page, and the ledger of proofs
//                     Ask Purser's model, its voice, and the screen for the two (./talk.ts): routes, and a row in the console's page
//                     the mail, and then the notices from Microsoft, which look into Microsoft 365's mailboxes: what brings
//                     work in begins when everything that deals with it is there
//                     last the page about all of these (./about.ts), which says of each whether it started, and right before it
//                     the invoices a visitor of that page can send (./live.ts), and the made-up company that does its own
//                     administration on it (./openCompany.ts), which hands in an invoice by a clock of its own
//
// WHAT A PART CANNOT DO. None can make a payment pass. Two are asked before one and can hold it back, and with both of them no answer
// is a no: the shield (./shield.ts), before an invoice may be paid, and the copy of the audit logs (./auditCopy.ts), before a payment
// is planned, when it begins and before its last checks. That one opens no connection here: it is asked by the engines, so when it is
// away the server serves and pays nothing. The others are not asked before a payment; the ledger of proofs (./evidence.ts) hears of it
// afterwards. One that does not start is said, once an hour (azure_part_not_started), and the server goes on without it, with one
// exception: Copilot. Its part only takes rights away from a token, and without it that token would have them. One that fails later
// says so in its own words and tries again.
//
// A NEW PART: its settings in readParts, its start in startParts at the place its needs give it, its module in
// infra/azure/parts.bicep, its line in infra/azure/parts.json. One that can hold a payment back belongs to the engines' environment
// (../main.ts), before the files are opened, and has to refuse when it does not know.
import { PILOT_CLAUDE_CAPS } from "../../src/pilotReads.js";
import type { Elsewhere } from "../../src/aiReader.js";
import type { AuditCopy } from "../../src/engine/auditCopied.js";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import type { Bindings } from "../../src/worker.js";
import type { TextOpinion } from "../../../src/ap/textOpinion.js";
import { askFor } from "../../../src/azure/ask.js";
import { azureElsewhere, TRANSLATOR } from "../../../src/azure/elsewhere.js";
import { readersFor, type AzureReaders } from "../../../src/azure/readers.js";
import type { NodeHost } from "../host.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { MADE_UP, readSettings, SettingsRefusedHere, type Settings } from "../settings.js";
import { auditCopyToken, azureAuditCopy, readAuditCopySettings, type AuditCopySettings } from "./auditCopy.js";
import { startBackup } from "./backup.js";
import { readBackupSettings, type BackupSettings } from "./backupSettings.js";
import { readDefenceSettings, type DefenceSettings } from "./defenceSettings.js";
import { CopilotSettingsRefused, readCopilotSettings } from "./copilotSettings.js";
import { azureEvents, eventsToken, readEventsSettings, type EventsSettings } from "./events.js";
import { evidenceToken, readEvidenceSettings, type EvidenceSettings } from "./evidenceSettings.js";
import { readFraudLabSettings, type FraudLabSettings } from "./fraudLabSettings.js";
import { Ears } from "./liveEars.js";
import { readLiveSettings, type LiveSettings } from "./liveSettings.js";
import { readOpenCompanySettings, type OpenCompanySettings } from "./openCompanySettings.js";
import { M365SettingsRefused, readM365Settings, GUID, type M365Settings } from "./m365Settings.js";
import { azureMail, mailTokens, readMailSettings, type AzureMail, type MailHandlers, type MailSettings } from "./mail.js";
import { azureMonitor, monitorToken, readMonitorSettings, type CompanyLedger, type EngineTimes, type MonitorSettings } from "./monitor.js";
import { STORAGE_RESOURCE } from "./mailDrop.js";
import { promptShield, readShieldSettings, shieldToken, type ShieldSettings } from "./shield.js";
import { readSpeechSettings, speechCalls, speechOff, speechToken, type SpeechSettings } from "./speechAzure.js";
import { Seals } from "./speechSeal.js";
import { readTeamsSettings, TeamsSettingsRefused, type TeamsSettings } from "./teamsSettings.js";
import { readTranslateSettings, type TranslateSettings } from "./translateSettings.js";

type Env = Record<string, string | undefined>;

export interface PartsSettings {
  /** What AZURE_READERS says (../../../src/azure/settings.ts), and the identity that may ask them. */
  readers: { text: string; identity: string } | null;
  shield: ShieldSettings | null;
  monitor: MonitorSettings | null;
  /** The server's half; the weekly drill is a job of its own (./backupDrill.ts). */
  backup: BackupSettings | null;
  /** Where this server reads what Microsoft's security services found here; who asks them is a job of its own (./defenceLook.ts). */
  defence: DefenceSettings | null;
  copilot: boolean;
  m365: M365Settings | null;
  teams: TeamsSettings | null;
  /** An invoice in the reader's own language, to read and for nothing else (./translate.ts). */
  translate: TranslateSettings | null;
  mail: MailSettings | null;
  events: EventsSettings | null;
  /** What AZURE_ASK says (../../../src/azure/ask.ts), and the identity that may ask it. */
  ask: { text: string; identity: string } | null;
  speech: SpeechSettings | null;
  /** The page's; the attack itself is a job of its own (./fraudLabJob.ts). */
  fraudlab: FraudLabSettings | null;
  auditCopy: AuditCopySettings | null;
  evidence: EvidenceSettings | null;
  /** Whether there is a public page that says which of these are on, and when each last gave a sign of life (./about.ts). */
  about: boolean;
  /** What stands beside the server and is asked nothing by it: named on its page about the sandbox, and nowhere else. */
  beside: readonly Beside[];
  /** The one made-up company to which a visitor of that page can have a made-up invoice sent, and how many a day (./live.ts). */
  live: LiveSettings | null;
  /** The one made-up company that gets invoices by the clock and does its own administration on that page (./openCompany.ts). */
  openCompany: OpenCompanySettings | null;
  /** Whether this very server runs in Azure Container Apps: that platform names the app and its revision to each container it starts. Only then does a page name it. */
  onAzure: boolean;
  /** The companies the owner says are made up: only those take invoices in here (../../src/pilotAgreement.ts). */
  madeUp: readonly string[];
}

/** What each part refuses its settings with: every one has the problems in words. */
const REFUSALS = [SettingsRefusedHere, M365SettingsRefused, TeamsSettingsRefused, CopilotSettingsRefused] as const;
/** How often a part that did not start is said again: its alarm is over once its lines stay away (infra/azure/services/monitor/look.kql). */
const SAID_AGAIN_MS = 3_600_000;
const ABOUT = "AZURE_ABOUT_PAGE", BESIDE = "AZURE_BESIDE";
export const BESIDES = ["sentinel", "load"] as const;
export type Beside = (typeof BESIDES)[number];
/** The settings that begin so are read by a part, which refuses the ones it does not know. */
const OF_A_PART = /^AZURE_(?:ABOUT|LIVE|OPEN|MAIL|EVENTS|MONITOR|BACKUP|DEFENCE|SHIELD|TRANSLATE|FRAUDLAB|AUDIT_COPY|EVIDENCE|SPEECH)_|^AZURE_(?:READERS|ASK)(?:_IDENTITY)?$|^AZURE_BESIDE$/;

function readReaders(env: Env): PartsSettings["readers"] {
  const text = env.AZURE_READERS?.trim() ?? "", identity = env.AZURE_READERS_IDENTITY?.trim() ?? "";
  if (!text && !identity) return null;
  const problems: string[] = [];
  if (!text) problems.push("AZURE_READERS is not set, and AZURE_READERS_IDENTITY is (the two readers: src/azure/settings.ts)");
  if (!identity) problems.push("AZURE_READERS_IDENTITY is not set, and AZURE_READERS is (the client id of the server's managed identity)");
  else if (!GUID.test(identity)) problems.push("AZURE_READERS_IDENTITY is not the client id of a managed identity");
  // Read once here with nobody to ask, for what is wrong with it.
  if (text) try { theReaders(text, () => ({ get: () => Promise.reject(new Error("not asked here")), forget: () => undefined })); } catch (e) { problems.push((e as Error).message); }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { text, identity };
}
const theReaders = (text: string, tokens: (audience: string) => TokenSource): AzureReaders => readersFor({ AZURE_READERS: text }, tokens, { actionMicros: PILOT_CLAUDE_CAPS.action_micros });

function readAsk(env: Env): PartsSettings["ask"] {
  const text = env.AZURE_ASK?.trim() ?? "", identity = env.AZURE_ASK_IDENTITY?.trim() ?? "";
  if (!text && !identity) return null;
  const problems: string[] = [];
  if (!text) problems.push("AZURE_ASK is not set, and AZURE_ASK_IDENTITY is (the model that answers in Ask Purser: src/azure/ask.ts)");
  if (!identity) problems.push("AZURE_ASK_IDENTITY is not set, and AZURE_ASK is (the client id of the server's managed identity)");
  else if (!GUID.test(identity)) problems.push("AZURE_ASK_IDENTITY is not the client id of a managed identity");
  if (text) try { askFor({ AZURE_ASK: text }, () => ({ get: () => Promise.reject(new Error("not asked here")), forget: () => undefined })); } catch (e) { problems.push((e as Error).message); }
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { text, identity };
}

/** Only the word "on": anything else would be a page somebody thinks is there, or thinks is not. */
function readAbout(env: Env): boolean {
  const set = Object.keys(env).filter((n) => n.startsWith("AZURE_ABOUT_") && env[n]?.trim()).sort(), problems = set.filter((n) => n !== ABOUT).map((n) => `${n} is no setting of the page about the sandbox`);
  if (set.includes(ABOUT) && env[ABOUT]!.trim() !== "on") problems.push(`${ABOUT} is on, or not set`);
  if (problems.length) throw new SettingsRefusedHere(problems);
  return set.length > 0;
}

function readBeside(env: Env): readonly Beside[] {
  const all = (env[BESIDE] ?? "").split(/\s+/).filter(Boolean);
  if (all.some((n) => !(BESIDES as readonly string[]).includes(n)) || new Set(all).size !== all.length) throw new SettingsRefusedHere([`${BESIDE} names something else than ${BESIDES.join(" or ")}, or one twice`]);
  return all as Beside[];
}

function readMadeUp(env: Env): readonly string[] {
  const all = (env[MADE_UP] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!all.every((s) => /^[a-z0-9][a-z0-9-]{1,40}$/.test(s))) throw new SettingsRefusedHere([`${MADE_UP} is not a list of companies' short names (bakery-test, garage-test)`]);
  return all;
}

/** The settings of every part, or a SettingsRefusedHere with every problem at once. */
export function readParts(env: Env): PartsSettings {
  const problems: string[] = [];
  const read = <T>(of: (env: Env) => T): T | null => {
    try { return of(env); } catch (e) {
      if (!REFUSALS.some((R) => e instanceof R)) throw e;
      problems.push(...(e as SettingsRefusedHere).problems);
      return null;
    }
  };
  const p = {
    readers: read(readReaders), shield: read(readShieldSettings), monitor: read(readMonitorSettings), backup: read(readBackupSettings), defence: read(readDefenceSettings), copilot: read(readCopilotSettings) ?? false, m365: read(readM365Settings), teams: read(readTeamsSettings),
    translate: read(readTranslateSettings), ask: read(readAsk), speech: read(readSpeechSettings), mail: read(readMailSettings), events: read(readEventsSettings), fraudlab: read(readFraudLabSettings), auditCopy: read(readAuditCopySettings), evidence: read(readEvidenceSettings), about: read(readAbout) ?? false, beside: read(readBeside) ?? [],
    madeUp: read(readMadeUp) ?? [],
  };
  const live = read((e) => readLiveSettings(e, { madeUp: p.madeUp, page: p.about })), openCompany = read((e) => readOpenCompanySettings(e, { madeUp: p.madeUp, page: p.about, others: e.AZURE_LIVE_COMPANY?.trim() ? [e.AZURE_LIVE_COMPANY.trim()] : [] }));
  // No part looks at a name that is almost its own (AZURE_MIAL_BUS), so it is looked for here.
  for (const n of Object.keys(env).sort()) if (n.startsWith("AZURE_") && env[n]?.trim() && !OF_A_PART.test(n)) problems.push(`${n} is no setting of this server`);
  // Asked of the names: where Microsoft 365 is half set, that is what is said.
  if (p.events && !p.m365 && !Object.keys(env).some((n) => n.startsWith("PURSER_AZURE_M365_") && env[n]?.trim())) problems.push("AZURE_EVENTS_* is set and PURSER_AZURE_M365_* is not: there is no mailbox to hear of");
  if (problems.length) throw new SettingsRefusedHere(problems);
  return { ...p, live, openCompany, onAzure: !!env.CONTAINER_APP_NAME?.trim() && !!env.CONTAINER_APP_REVISION?.trim() };
}

/** The server's own settings and those of its parts, with every problem of both at once. For the first start (../main.ts init) no part is read: it answers nobody. */
export function readAll(env: Env, o: { serves: boolean }): { s: Settings; parts: PartsSettings | null } {
  const problems: string[] = [];
  const read = <T>(of: () => T): T | null => { try { return of(); } catch (e) { if (!(e instanceof SettingsRefusedHere)) throw e; problems.push(...e.problems); return null; } };
  const s = read(() => readSettings(env, o)), parts = o.serves ? read(() => readParts(env)) : null;
  if (problems.length || !s) throw new SettingsRefusedHere(problems);
  return { s, parts };
}

export interface PartsStart {
  worker: MailHandlers;
  /** The Worker's, whole: they are the ones a mail is taken in with. */
  bindings: Bindings;
  sql: Sql;
  ledgers: () => CompanyLedger[];
  /** How long the engines took to answer, for the monitor's line. */
  times?: () => EngineTimes;
  /** The host itself, for a copy of its files. */
  host: Pick<NodeHost, "snapshot" | "confirm">;
  /** Since when this server has the lease, and whether its keys came wrapped (./vault.ts): for the page about the sandbox. */
  since: number;
  vault: boolean;
}
export interface Parts {
  /** Who reads and who keeps the data. The one function, for the engines' environment and for the Worker's bindings both. */
  elsewhere: () => Elsewhere;
  /** One more opinion on an invoice's text, for the engines' environment (../../../src/ap/textOpinion.ts). Null: nobody is asked. */
  opinion: TextOpinion | null;
  /** The copy of the audit logs, for the engines' environment: asked before every payment (../../src/engine/auditCopied.ts). Null: there is none. */
  auditCopy: AuditCopy | null;
  /** What the parts give the Worker. */
  bindings: Partial<Pick<Bindings, "INBOX_QUEUE" | "MAIL_DOMAIN">>;
  /** Once, with the lease, before the page is made and the first request is served. */
  start(o: PartsStart): Promise<{ /** Nothing new is begun; over when what is under way is. How long that may take is the caller's to say. */ stop(): Promise<void> }>;
}

/** Before the environment is emptied (../settings.ts keepOnly): the managed identity is asked with what is in it. */
export function azureParts(p: PartsSettings): Parts {
  const entra = (proof: M365Settings["proof"]): TokenSource | null => ("identity" in proof ? managedIdentity({ resource: "api://AzureADTokenExchange", clientId: proof.identity }) : null);
  const readers = p.readers && theReaders(p.readers.text, (resource) => managedIdentity({ resource, clientId: p.readers!.identity }));
  // Named, and still not asked: said at the start, since no screen says why it is the parser that reads.
  if (readers && !readers.on) logEvent("warn", "azure_readers_off", { why: readers.why });
  // The same of scans alone: each one waits for a person, who is told so, and whoever keeps the server finds here why.
  if (readers?.on && !readers.scans) logEvent("warn", "azure_scans_off", { why: "no way of reading a scan was measured and found fit (bash owner.sh measure scans)" });
  const asks = p.ask && askFor({ AZURE_ASK: p.ask.text }, (resource) => managedIdentity({ resource, clientId: p.ask!.identity })), silent = p.speech && speechOff();
  if (asks && !asks.on) logEvent("warn", "azure_ask_off", { why: asks.why });
  if (silent) logEvent("warn", "azure_speech_off", { why: silent });
  const speech = p.speech && !silent ? { calls: speechCalls({ settings: p.speech, token: speechToken(p.speech) }), seals: new Seals(), dayCents: p.speech.dayCents } : null;
  const elsewhere = azureElsewhere(readers?.on ? readers.reader : null, p.madeUp, !!p.shield, !!p.backup, { ask: asks?.on ? asks.model : null, speaks: speech?.seals ?? null, apart: !!p.defence, more: p.translate ? [TRANSLATOR] : [] });
  const shield = p.shield && promptShield({ settings: p.shield, token: shieldToken(p.shield) }), copy = p.auditCopy && azureAuditCopy({ ...p.auditCopy, token: auditCopyToken(p.auditCopy) });
  // Where a visitor can send an invoice, both are heard on their way: whether they were really asked about it, and for how long.
  const ears = p.live && new Ears(), opinion = shield && (ears ? ears.opinion(shield) : shield), auditCopy = copy && (ears ? ears.copy(copy) : copy);
  const mail: AzureMail | null = p.mail && azureMail({ settings: p.mail, tokens: mailTokens(p.mail) });
  const tokens = { monitor: p.monitor && monitorToken(p.monitor), backup: p.backup && managedIdentity({ resource: STORAGE_RESOURCE, clientId: p.backup.identity }), defence: p.defence && managedIdentity({ resource: STORAGE_RESOURCE, clientId: p.defence.identity }), events: p.events && eventsToken(p.events), m365: p.m365 && entra(p.m365.proof), teams: p.teams && entra(p.teams.proof), translate: p.translate && managedIdentity({ resource: "https://cognitiveservices.azure.com", clientId: p.translate.identity }),
    fraudlab: p.fraudlab && managedIdentity({ resource: "https://storage.azure.com/", clientId: p.fraudlab.identity }), evidence: p.evidence && evidenceToken(p.evidence) };

  return {
    elsewhere, opinion, auditCopy, bindings: mail?.bindings ?? {},
    start: async ({ worker, bindings, sql, ledgers, times, host, since, vault }) => {
      const running: { stop(): Promise<void> }[] = [], notStarted = new Set<string>();
      const begin = async <T extends { stop(): Promise<void> }>(part: string, start: () => T | Promise<T>): Promise<T | null> => {
        try { const t = await start(); running.push(t); return t; } catch (e) {
          notStarted.add(part);
          const say = (): void => { logEvent("error", "azure_part_not_started", { part, error: e }); };
          say();
          const again = setInterval(say, SAID_AGAIN_MS);
          running.push({ stop: async () => { clearInterval(again); } });
          return null;
        }
      };
      const { monitor, backup, defence, m365, teams, translate, fraudlab, evidence, events } = p;
      // As infra/azure/parts.json calls them: the picture in Azure says "off" of the others, also of one that is named and may not be asked. Of the two
      // beside the server only that they were put there with it is known, and the picture says no more than that.
      const idle: ReadonlySet<string> = new Set([readers?.on ? "" : "readers", asks?.on ? "" : "ask", speech ? "" : "speech"]);
      const on = [vault && "vault", ...(["monitor", "backup", "defence", "mail", "m365", "events", "teams", "copilot", "readers", "ask", "speech", "shield", "translate", "fraudlab", "auditCopy", "evidence", "about", "live", "openCompany"] as const).map((k) => p[k] && !idle.has(k) && k), ...p.beside].filter((k) => typeof k === "string");
      if (monitor) await begin("monitor", () => azureMonitor({ settings: monitor, token: tokens.monitor!, sql, ledgers, on, ...(times ? { times } : {}) }).start());
      if (backup) await begin("backup", () => startBackup({ settings: backup, token: tokens.backup!, sql, host, docs: bindings.DOCS!, commit: bindings.GIT_SHA }));
      const watch = defence && await begin("defence", async () => (await import("./defence.js")).startDefence({ settings: defence, token: tokens.defence! }));
      // Loaded here and not at the top: they load the Worker's code, which comes after the rule on where a call may go (../main.ts).
      if (p.copilot) (await import("./copilot.js")).startCopilot();
      const boxes = m365 && await begin("m365", async () => (await import("./m365.js")).startM365({ settings: m365, bindings, proof: tokens.m365, clock: !events }));
      const reads = translate && await begin("translate", async () => (await import("./translate.js")).startTranslate({ settings: translate, bindings, token: tokens.translate! }));
      // After the translator: both have something on an invoice's page, and this one keeps what is there.
      if (readers?.on) await begin("readers", async () => (await import("./scanName.js")).startScanName());
      if (teams) await begin("teams", async () => (await import("./teams.js")).startTeams({ settings: teams, bindings, proof: tokens.teams, translations: reads?.translations ?? null }));
      const lab = fraudlab && await begin("fraudlab", async () => (await import("./fraudLab.js")).startFraudLab({ settings: fraudlab, token: tokens.fraudlab! }));
      if (p.ask) await begin("ask", async () => (await import("./ask.js")).startAsk({ sql, settings: asks?.on ? asks.settings : null }));
      if (p.ask || speech) await begin(speech ? "speech" : "ask", async () => (await import("./speech.js")).startSpeech(speech ?? { calls: null, seals: null, dayCents: 0 }));
      // One screen for both: with a model that answers, with a voice, or with the two.
      if (p.ask || speech) await begin(speech ? "speech" : "ask", async () => (await import("./talk.js")).startTalk({ voice: !!speech, model: asks?.on ? asks.model.own!.name : null }));
      if (evidence) await begin("evidence", async () => (await import("./evidence.js")).startEvidence({ settings: evidence, bindings, token: tokens.evidence! }));
      const drop = mail && await begin("mail", () => mail.start(worker, bindings));
      if (events && boxes) {
        const heard = await begin("events", () => azureEvents({ settings: events, token: tokens.events!, sql, mailboxes: boxes.mailboxes }).start());
        // The notices bring the mailboxes' clock along. Without them the mailboxes need their own, or no invoice comes in.
        if (!heard) boxes.alone();
      } else if (events) notStarted.add("events");
      const live = p.live && await begin("live", async () => {
        const [{ startLive }, { engineStubs }, { placementLookup }] = await Promise.all([import("./live.js"), import("../../src/engine/client.js"), import("../../src/engine/placement.js")]);
        return startLive({ settings: p.live!, ears: ears!, sql, engine: engineStubs(bindings.ENGINE as Parameters<typeof engineStubs>[0], placementLookup(sql)) });
      });
      const open = p.openCompany && await begin("openCompany", async () => {
        const [{ startOpenCompany }, { engineStubs }, { placementLookup }] = await Promise.all([import("./openCompany.js"), import("../../src/engine/client.js"), import("../../src/engine/placement.js")]);
        const engine = engineStubs(bindings.ENGINE as Parameters<typeof engineStubs>[0], placementLookup(sql));
        // What its owner signed that Purser may pay without a signature each time is read there (cloud/src/selfPayRun.ts); with no such rule every invoice waits for a person.
        return startOpenCompany({ settings: p.openCompany!, sql, engine, pay: async (tenantId, ids) => (await import("../../src/selfPayRun.js")).afterFiled({ sql, engine }, tenantId, ids, "made_here") });
      });
      if (p.about) await begin("about", async () => (await import("./about.js")).startAbout({ settings: p, live: live?.onPage ?? null, open: open?.onPage ?? null, vault, readersAsked: readers?.on ?? false, asksAsked: { ask: asks?.on ?? false, speech: !!speech }, notStarted, since, commit: bindings.GIT_SHA, sql, nights: lab?.nights ?? null, mailLooked: drop?.looked ?? null, watched: watch?.watched ?? null }));
      return { stop: async () => { await Promise.allSettled(running.map((r) => r.stop())); } };
    },
  };
}
