// The Node server's settings (./main.ts), read once at the start from its environment. It refuses to start, and says which
// setting and what is wrong with it, never a value, when:
//   - a secret this cloud needs to be safe is missing, or is not 32 random bytes in base64, or is the same as another one.
//     The live Worker starts without some of them and says so on GET /v1/health; a new deployment has no reason to:
//     a passkey made before PURSER_ENROLMENT_SEAL_KEY was set is refused once it is (cloud/src/integrityKeys.ts);
//   - ORIGIN or RP_ID is one of Purser's own live addresses: passkeys and sign-in belong to those, and this is another place;
//   - a setting is named that this host does not take. Only the simulated bank pays here: no key and no address of a bank,
//     of the Airwallex gateway or of the pilot inbox is a setting, so none can be set by mistake.
import { BlockList, isIP } from "node:net";
import { resolve } from "node:path";
import { ENGINE_MODE } from "../src/engine/client.js";
import { RP_HOSTS } from "../src/hostOrigin.js";
import type { Bindings } from "../src/worker.js";
import { COPILOT_NAME } from "./azure/copilotSettings.js";
import { M365_NAMES } from "./azure/m365Settings.js";
import { TEAMS_NAMES } from "./azure/teamsSettings.js";

/** Each made with `openssl rand -base64 32`, new for this deployment, and none of them ever one of the live cloud's. */
export const SECRETS = {
  SESSION_SECRET: "signs every session",
  OAUTH_TOKEN_KEY: "encrypts each company's data keys, and so its files and tokens",
  PURSER_DEK_PQ_KEY: "the post-quantum layer around those data keys",
  PURSER_CLOUD_CHECKPOINT_KEY: "signs each company's audit log; without it every engine refuses to pay",
  PURSER_CLOUD_CHECKPOINT_PQ_KEY: "the post-quantum half of that signature",
  PURSER_ENROLMENT_SEAL_KEY: "seals each passkey row, so one written straight into the database approves nothing",
} as const;

/** Settings of the Worker this host hands on as they are (cloud/src/worker.ts Bindings says what each does). */
const HANDED_ON = ["ORIGIN", "RP_ID", "ADMIN_KEYS", "ADMIN_MAIL", "SECURITY_ALARMS", "HONEYTOKEN_IDS", "PLANTED_HONEYTOKENS",
  "OPERATOR_NTFY_URL", "OPERATOR_NTFY_TOKEN", "OPERATOR_SECOND_NTFY_URL", "PURSER_DECOY_KEY", "PURSER_DECOYS_STOP", "RESEND_API_KEY", "ALERT_EMAIL_FROM", "LOG_SINK_URL", "LOG_SINK_TOKEN",
  "GIT_SHA", "BUILT_AT", "STATS", "AUTOPILOT", "STORAGE_PLATFORM_MB", "ENGINE_JURISDICTION", "APPROVAL_KEY_COOLING_HOURS", "ALERT_TARGET_DELAY_HOURS",
  // The one before, or the next one, only while a secret is changed (docs/security/key-management.md).
  "SESSION_SECRET_PREVIOUS", "OAUTH_TOKEN_KEY_PREVIOUS", "OAUTH_TOKEN_KEY_NEXT", "OAUTH_TOKEN_KEY_NEXT_ID", "PURSER_DEK_PQ_KEY_PREVIOUS", "PURSER_DEK_PQ_KEY_NEXT", "PURSER_DEK_PQ_KEY_NEXT_ID",
  "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS", "PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS", "PURSER_SEALING_KEYS_LOST"] as const satisfies readonly (keyof Bindings)[];

/** The made-up companies of this sandbox (./azure/parts.ts). */
export const MADE_UP = "PURSER_AZURE_MADE_UP_COMPANIES";

/** This host's own. The last line's are its parts' (./azure/parts.ts reads and checks them; those that begin with AZURE_ too). */
const OWN = ["PORT", "PURSER_HOST_ADDRESS", "PURSER_DATA_DIR", "PURSER_TRUSTED_PROXIES", "PURSER_HOST_IN_EU", "PURSER_LEASE_BLOB", "PURSER_LEASE_IDENTITY",
  ...Object.values(M365_NAMES), ...Object.values(TEAMS_NAMES), COPILOT_NAME, MADE_UP] as const;

/**
 * Fixed, whatever the environment says: test money, no demo company, and no file or data key read that is less protected
 * than this deployment writes them. It starts empty, so nothing older has to be let through.
 */
const FIXED = { ENGINE_MODE, DEPLOYMENT: "production", PURSER_PLAIN_FILES_REFUSED: "1", PURSER_DEK_CLASSICAL_REFUSED: "1" } as const satisfies Partial<Bindings>;

/** What the process itself needs, left in its environment. */
const PROCESS = /^(?:PATH|HOME|USER|LANG|LC_[A-Z]+|TZ|TMPDIR|HOSTNAME|NODE_[A-Z_]+|SSL_CERT_(?:FILE|DIR))$/;
/** A name that looks like a setting of Purser's or of a bank: refused when it is none of the above, so a typing error is not silent. */
const LOOKS_OURS = /^(?:PURSER|KIT11|AIRWALLEX|AWX|METAL|ALTA|AIRI|T0|PILOT|ENGINE|HANDS_ON|OAUTH|SESSION|ALERTS?|ADMIN|OPERATOR|TWILIO|MONEYBIRD|XERO|QUICKBOOKS|EXACT|MAIL|DEPLOYMENT|TURNSTILE|TRY|OIDC|BYOK|GUARD|LOG_SINK)(?:_|$)/;

/** Purser's own live addresses, and every address under them. */
const LIVE = ["purseragent.com", "kit11.site", "workers.dev", "pages.dev", ...RP_HOSTS];
export const isLiveHost = (host: string): boolean => {
  const h = host.toLowerCase().replace(/\.+$/, "");
  return LIVE.some((l) => h === l || h.endsWith(`.${l}`));
};
const LOCAL = /^(?:localhost|127\.0\.0\.1)$/;

export class SettingsRefusedHere extends Error {
  constructor(readonly problems: string[]) {
    super(`this server does not start: ${problems.join("; ")}`);
    this.name = "SettingsRefusedHere";
  }
}

export interface Settings {
  port: number;
  address: string;
  dataDir: string;
  origin: string;
  /** The proxies in front of this server, from which alone a client's address is taken (./edge.ts); null: none, the caller is the client. */
  trusted: BlockList | null;
  inEu: boolean;
  /** The lease on a blob of Azure's (./blobLease.ts), and the managed identity that may hold it; null: in a file on this machine. */
  lease: { blob: string; identity: string } | null;
  /** The Worker's settings: strings only, no binding. */
  worker: Record<keyof typeof SECRETS | "ORIGIN" | "RP_ID", string> & typeof FIXED;
}

type Env = Record<string, string | undefined>;

/** "10.0.0.0/8, 127.0.0.1": addresses and ranges; null for a list with anything else in it. */
function rangesOf(list: string): BlockList | null {
  const out = new BlockList();
  for (const part of list.split(",").map((s) => s.trim()).filter(Boolean)) {
    const [ip = "", bits, more] = part.split("/"), v = isIP(ip), max = v === 6 ? 128 : 32;
    // A range of everything would let any caller name its own address.
    if (!v || more !== undefined || (bits !== undefined && (!/^\d{1,3}$/.test(bits) || Number(bits) > max || Number(bits) < 1))) return null;
    out.addSubnet(ip, bits === undefined ? max : Number(bits), v === 6 ? "ipv6" : "ipv4");
  }
  return out;
}

const is32Bytes = (v: string): boolean => /^[A-Za-z0-9+/]{43}=$/.test(v) && Buffer.from(v, "base64").byteLength === 32;

/** The settings, or a SettingsRefusedHere with every problem at once. `serves` false: for the first start (./main.ts init), which answers nobody. */
export function readSettings(env: Env, o: { serves: boolean } = { serves: true }): Settings {
  const problems: string[] = [];
  const at = (name: string): string => env[name]?.trim() ?? "";

  for (const [name, what] of Object.entries(SECRETS)) {
    if (!at(name)) problems.push(`${name} is not set (${what})`);
    else if (!is32Bytes(at(name))) problems.push(`${name} is not 32 bytes of base64 (openssl rand -base64 32)`);
  }
  const names = Object.keys(SECRETS).filter((n) => at(n));
  names.forEach((n, i) => { const same = names.slice(0, i).find((m) => at(m) === at(n)); if (same) problems.push(`${n} is the same as ${same}: each is made on its own`); });

  let origin: URL | null = null;
  if (!at("ORIGIN")) problems.push("ORIGIN is not set (this server's own address, https://...)");
  else {
    try { origin = new URL(at("ORIGIN")); } catch { /* said below */ }
    if (!origin || origin.origin !== at("ORIGIN") || (origin.protocol !== "https:" && !(origin.protocol === "http:" && LOCAL.test(origin.hostname)))) { problems.push("ORIGIN is not a plain https address without a path"); origin = null; }
    else if (isLiveHost(origin.hostname)) problems.push("ORIGIN is one of Purser's live addresses, and this is a sandbox of its own");
  }
  if (!at("RP_ID")) problems.push("RP_ID is not set (the host name in ORIGIN)");
  else if (isLiveHost(at("RP_ID"))) problems.push("RP_ID is one of Purser's live addresses, and this is a sandbox of its own");
  else if (origin && at("RP_ID") !== origin.hostname) problems.push("RP_ID is not the host name in ORIGIN");

  for (const [name, fixed] of Object.entries(FIXED)) if (at(name) && at(name) !== fixed) problems.push(`${name} is fixed here and cannot be set to something else`);
  const known = new Set<string>([...Object.keys(SECRETS), ...HANDED_ON, ...OWN, ...Object.keys(FIXED)]);
  for (const name of Object.keys(env).sort()) if (at(name) && LOOKS_OURS.test(name) && !known.has(name)) problems.push(`${name} is no setting of this server`);

  const port = at("PORT") ? Number(at("PORT")) : 8080;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) problems.push("PORT is no port");
  const address = at("PURSER_HOST_ADDRESS") || "0.0.0.0";
  if (!isIP(address)) problems.push("PURSER_HOST_ADDRESS is no address of this machine");
  const trusted = at("PURSER_TRUSTED_PROXIES") ? rangesOf(at("PURSER_TRUSTED_PROXIES")) : null;
  if (at("PURSER_TRUSTED_PROXIES") && !trusted) problems.push("PURSER_TRUSTED_PROXIES is not a list of addresses and ranges (10.0.0.0/8, 127.0.0.1)");
  // This server speaks plain http, so whatever makes ORIGIN https stands in front of it, and is who connects.
  if (o.serves && !at("PURSER_TRUSTED_PROXIES") && origin?.protocol === "https:") problems.push("PURSER_TRUSTED_PROXIES is not set (the addresses of what ends TLS in front of this server): every visitor would count as that one");
  if (at("PURSER_HOST_IN_EU") && !/^(?:yes|no)$/.test(at("PURSER_HOST_IN_EU"))) problems.push("PURSER_HOST_IN_EU is yes or no");
  const inEu = at("PURSER_HOST_IN_EU") === "yes";
  // A company is placed in the EU unless the deployment says otherwise (cloud/src/engine/placement.ts), and this host then refuses its engine.
  if (!inEu && at("ENGINE_JURISDICTION") !== "global") problems.push("PURSER_HOST_IN_EU is not yes, and ENGINE_JURISDICTION is not global: every new company would be placed in the EU and refused here");

  const blob = at("PURSER_LEASE_BLOB"), identity = at("PURSER_LEASE_IDENTITY");
  // Half of it would leave the lease in a file on the share, where no other machine is kept out by it.
  if (Boolean(blob) !== Boolean(identity)) problems.push("PURSER_LEASE_BLOB and PURSER_LEASE_IDENTITY go together: one of them is not set");

  if (problems.length) throw new SettingsRefusedHere(problems);
  const worker = Object.fromEntries([...Object.keys(SECRETS), ...HANDED_ON].filter((n) => at(n)).map((n) => [n, at(n)]));
  return { port, address, dataDir: resolve(at("PURSER_DATA_DIR") || "/data"), origin: at("ORIGIN"), trusted, inEu, lease: blob ? { blob, identity } : null, worker: { ...worker, ...FIXED } as Settings["worker"] };
}

/**
 * Leaves in the environment only what the process and these settings need. The engine reads some settings there, as it does
 * in the Worker (src/passkey/seal.ts), and the code it shares with the runner knows many more names: those of a bank included.
 */
export function keepOnly(env: Env, s: Settings): void {
  for (const name of Object.keys(env)) if (!PROCESS.test(name)) delete env[name];
  Object.assign(env, s.worker);
}
