// Who really gets this company's data (24 Dec 2026, governance). The register (docs/compliance/third-parties.json) names
// every service Purser can use; a company uses a few of them. This sorts each one for one company, from its own rows:
//
//   always  this is how Purser runs for the company; it has no switch for it
//   on      it gets data, and the company can switch it off: someone there switched it on, or, for Claude in a pilot, left
//           it on (switch_at: the page with the switch)
//   off     it could be switched on; now it gets nothing
//
// A service that never gets a company's data (a public list Purser reads, the code's own tools, the notices to Purser's
// owner) is not shown, each with its reason below. test/who-gets-your-data.test.ts holds the rules to the register, so a
// new service cannot be left out. Every query carries the tenant id.
import type { ConnectEnv } from "./connect.js";
import REGISTER from "../../docs/compliance/third-parties.json" with { type: "json" };
import { AZURE, notHere, TEXT_CHECK, TRANSLATOR } from "./aiReader.js";
import { bedrockInUse } from "./pilotAgreement.js";
import { companyClaudeOff, isPilot } from "./pilotReads.js";
import type { Sql } from "./store.js";

export type Group = "always" | "on" | "off";
/**
 * Where a service keeps the data, only what the register records (transfer.data_country, location), in a key the page has
 * words for: us; eu_in_part, kept in the EU while requests and logs can be elsewhere; null, not recorded. There is no
 * plain "in the EU": no service of the register is there whole.
 */
export type Place = "us" | "eu_in_part" | null;
export interface Party { id: string; name: string; does: string; data: string[]; where: string; place: Place; group: Group; /** The page where the company switches it off, for one that is on without anyone there having set it up. */ switch_at?: string }
/**
 * What this deployment sends with: its e-mail service, and whether this company's payments can go to Airwallex.
 * `bank: false` only where its engine says so (Purser's own test bank pays); not known counts as yes.
 */
export interface Deployment { /** "cloudflare": through the service that serves Purser itself (./mailOut.ts); true: through Resend. */ mail?: boolean | "cloudflare"; bank?: boolean; /** How to reach the providers of the accounts it connected, so a closing asks them to end it (./connect.ts closingEnds). */ connect?: ConnectEnv }
export const mailedBy = (a: { email?: { name: string } } | undefined): boolean | "cloudflare" => (a?.email?.name === "cloudflare" ? "cloudflare" : !!a?.email);

type Provider = { id: string; name: string; service: string; location: string; criticality: string; transfer: { data_country: string }; data_shared?: { level: string; what: string }[] };
const PROVIDERS = (REGISTER as { providers: Provider[] }).providers;

/** What a company switched on, read once. */
interface Uses { claude: boolean; /** A pilot company has a switch for Claude (POST /v1/pilot/program/claude). */ claudeSwitch: boolean; alerts: Set<string>; hooks: Set<string>; signIn: Set<string>; books: Set<string>; push: string[]; keys: Set<string>; evidence: boolean; airwallex: boolean; /** Purser in Teams or Microsoft 365, where a host of its own has those parts (cloud/node-host/azure/): messages about payments, paid invoices and their proof. */ microsoft: boolean }

async function usesOf(sql: Sql, tenantId: string): Promise<Uses> {
  // A table this deployment has not made yet (they are made on first use) holds nothing for anyone.
  const col = async (q: string): Promise<string[]> => {
    try { return (await sql.all<{ v: string }>(q, [tenantId])).map((r) => r.v); } catch (e) {
      if (/no such table/i.test(e instanceof Error ? e.message : String(e))) return [];
      throw e;
    }
  };
  return {
    claude: !(await companyClaudeOff(sql, tenantId)),
    claudeSwitch: await isPilot(sql, tenantId),
    alerts: new Set(await col("SELECT DISTINCT channel AS v FROM alert_targets WHERE tenant_id = ?")),
    hooks: new Set([...await col("SELECT id AS v FROM chat_hooks WHERE tenant_id = ?"), ...await col("SELECT DISTINCT channel AS v FROM headless_channel_links WHERE tenant_id = ? AND removed_at IS NULL")]),
    signIn: new Set(await col("SELECT DISTINCT provider AS v FROM identity_links WHERE tenant_id = ?")),
    books: new Set([...await col("SELECT provider AS v FROM oauth_connections WHERE tenant_id = ? AND status = 'connected'"), ...await col("SELECT provider AS v FROM books_connections WHERE tenant_id = ? AND status = 'connected'")]),
    push: await col("SELECT DISTINCT endpoint AS v FROM headless_push_subs WHERE tenant_id = ? AND removed_at IS NULL"),
    keys: new Set(await col("SELECT provider AS v FROM tenant_keys WHERE tenant_id = ?")),
    evidence: (await col("SELECT id AS v FROM evidence_sinks WHERE tenant_id = ?")).length > 0,
    microsoft: [...await col("SELECT user_id AS v FROM teams_ties WHERE tenant_id = ? LIMIT 1"), ...await col("SELECT person AS v FROM m365_connections WHERE tenant_id = ? AND status = 'connected'")].length > 0,
    airwallex: [...await col("SELECT id AS v FROM awx_accounts WHERE tenant_id = ? LIMIT 1"), ...await col("SELECT agent AS v FROM agent_cards WHERE tenant_id = ? LIMIT 1"), ...await col("SELECT key AS v FROM awx_act_spend WHERE tenant = ? LIMIT 1")].length > 0,
  };
}

const when = (on: boolean): Group => (on ? "on" : "off");
/** Whether a phone or browser of someone at the company gets its messages through this push service. */
const pushes = (u: Uses, host: string): boolean => u.push.some((h) => h === host || h.endsWith(`.${host}`));

/** Claude and the road to it: off once the company switched it off, "on" where it has that switch, else always. */
const claude = (u: Uses): Group => (!u.claude ? "off" : u.claudeSwitch ? "on" : "always");

/** Each service that can get a company's data, by its id in the register: which group it is in for these uses. */
export const RULES: Readonly<Record<string, (u: Uses, d: Deployment) => Group>> = {
  cloudflare: () => "always",
  // On Purser's own test bank nothing goes to Airwallex, unless the company has an account, a card or a payment there.
  airwallex: (u, d) => (d.bank === false && !u.airwallex ? "off" : "always"),
  // Claude reads the invoices until the company switches it off; Amazon is the second road to the same models.
  anthropic: claude,
  // In Cloudflare's place on a host on Azure, and in Anthropic's where its AI reads (./aiReader.ts); a deployment shows only its own.
  [AZURE]: () => "always",
  // Azure's second check of an invoice's text, on the sandbox there that has it and nowhere else (notHere). A company that reads without AI sends nothing to it.
  [TEXT_CHECK]: claude,
  // An invoice read in one's own language there, by a press on it, and not by a company that reads without AI.
  [TRANSLATOR]: claude,
  "aws-bedrock": (u) => (bedrockInUse() ? claude(u) : "off"),
  // Every owner's security notice goes by e-mail where this deployment has an e-mail service; an alert only where set.
  // Where Cloudflare sends the mail, nothing goes to Resend.
  resend: (u, d) => (d.mail === "cloudflare" ? "off" : d.mail ? "always" : when(u.alerts.has("email"))),
  twilio: (u) => when(u.alerts.has("whatsapp")),
  slack: (u) => when(u.alerts.has("slack") || u.hooks.has("slack")),
  ntfy: (u) => when(u.alerts.has("ntfy")),
  microsoft: (u) => when(u.microsoft || u.alerts.has("teams") || u.hooks.has("teams") || u.signIn.has("microsoft") || pushes(u, "notify.windows.com")),
  google: (u) => when(u.signIn.has("google") || pushes(u, "fcm.googleapis.com")),
  apple: (u) => when(u.signIn.has("apple") || pushes(u, "push.apple.com")),
  mozilla: (u) => when(pushes(u, "updates.push.services.mozilla.com")),
  moneybird: (u) => when(u.books.has("moneybird")),
  xero: (u) => when(u.books.has("xero")),
  intuit: (u) => when(u.books.has("quickbooks")),
  exact: (u) => when(u.books.has("exact")),
  "google-cloud-kms": (u) => when(u.keys.has("gcp-kms")),
  "aws-kms": (u) => when(u.keys.has("aws-kms")),
  "evidence-store": (u) => when(u.evidence),
};

const PUBLIC_LIST = "a public list or service Purser reads from: nothing of a company is sent";
/** The services of the register that get nothing of a company in Purser Cloud, and why. */
export const NEVER: Readonly<Record<string, string>> = {
  "cloudflare-workers-ai": "a company's question to Ask Purser goes to Claude only (cloud/src/ask/routes.ts); this second model answers on Purser's public pages and in the demo",
  "visa-airi": "one recorded test purchase of Purser itself, never a company's payment",
  alta: "the testnet carries Purser's own agents and the hash of a log, never a company's invoice or person",
  github: "Purser's source code and its checks; signing in with GitHub gives Purser an address and sends GitHub no data of the company",
  t0: "used only by a Purser that a company runs on its own computer, with its own key",
  odoo: "used only by a Purser that a company runs on its own computer, with its own key",
  telegram: "notices to Purser's owner about a pilot request, never a company's data",
  callmebot: "notices to Purser's owner about a pilot request, never a company's data",
  discord: "notices to Purser's owner about a pilot request, never a company's data",
  elevenlabs: "not in the product: the voice of the demo film",
  sigstore: "public proof of Purser's own releases",
  "crt-sh": PUBLIC_LIST, "cert-spotter": PUBLIC_LIST, "verisign-rdap": PUBLIC_LIST, "blockstream-esplora": PUBLIC_LIST, npm: PUBLIC_LIST,
  opentimestamps: "gets a hash that says nothing about a company",
  indexnow: "gets the addresses of Purser's own public pages",
  "eu-sanctions-list": PUBLIC_LIST, "un-sanctions-list": PUBLIC_LIST, "ofac-sdn-list": PUBLIC_LIST,
  "fido-metadata": PUBLIC_LIST, "globalsign-crl": PUBLIC_LIST,
};

const CLAUDE_SWITCH = "#/pilot", CLAUDE = ["anthropic", "aws-bedrock", TEXT_CHECK, TRANSLATOR];
const placeOf = (p: Provider): Place => (/created in the EU jurisdiction/.test(p.location) ? "eu_in_part" : p.transfer.data_country === "US" ? "us" : null);

/** Every service that gets, or could get, this company's data, sorted; the register's own words for what and where. */
export async function whoGets(sql: Sql, tenantId: string, d: Deployment = {}): Promise<Party[]> {
  const u = await usesOf(sql, tenantId);
  return PROVIDERS.filter((p) => RULES[p.id] && !notHere(p.id)).map((p) => ({ p, group: RULES[p.id]!(u, d) })).map(({ p, group }) => ({
    id: p.id, name: p.name, does: p.service, data: (p.data_shared ?? []).filter((x) => x.level === "Restricted" || x.level === "Secret").map((x) => x.what), where: p.location, place: placeOf(p), group,
    ...(group === "on" && CLAUDE.includes(p.id) ? { switch_at: CLAUDE_SWITCH } : {}),
  }));
}
