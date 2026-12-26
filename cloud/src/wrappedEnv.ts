// The session secret and the sealing keys as an outside KMS wrapped them (P15-006, X-PLAN-004, P04-006, ASVS V6.4.2; 26 Dec
// 2026; docs/security/key-management.md "Settings wrapped by a KMS"). Whoever reads the Worker's settings then reads
// "kms1.…" and not a key; to open one they need the KMS too, which logs each use and can refuse it.
//
//   made      npm run wrap-setting, on the owner's own machine: the KMS makes a fresh data key for that one setting, the value is
//             encrypted under it (AES-256-GCM), and the wrapped data key goes in front. The setting's name is bound to both, so
//             one setting's value never opens as another's.
//   opened    here, once per isolate, with the AWS or Google adapters of ../../src/crypto/kek/. Before the first one the KMS is
//             asked what the key is: for encryption only, enabled, and made inside the KMS (no copy of it elsewhere).
//   refused   PURSER_SETTINGS_KMS_KEY set beside any of these settings in plain, or a wrapped one without it; a KMS that says no,
//             does not answer, or answers with another key. There is no way back to a plain value from here: nothing starts.
//
// Unset, as today: plain settings, and no KMS is asked. What it does not do: the opened keys are in this isolate's memory
// while it lives, and the credential that asks the KMS is itself a Worker secret, allowed to unwrap and nothing else.
import { awsKeyProblem, awsKmsKek } from "../../src/crypto/kek/awsKmsKek.js";
import { gcpKeyProblem, gcpKmsKek } from "../../src/crypto/kek/gcpKmsKek.js";
import { KekError, type Kek } from "../../src/crypto/kek/kek.js";
import type { Fetch } from "../../src/crypto/signer/awsKms.js";
import { serviceAccountAccessToken } from "../../src/crypto/signer/googleServiceAccount.js";
import { fromB64, toB64u } from "./crypto.js";
import { logEvent } from "./log.js";

/** The settings that may be wrapped, and must be, all of them that are set, once PURSER_SETTINGS_KMS_KEY names a key. */
export const WRAPPED_SETTINGS = ["SESSION_SECRET", "SESSION_SECRET_PREVIOUS", "OAUTH_TOKEN_KEY", "OAUTH_TOKEN_KEY_PREVIOUS", "OAUTH_TOKEN_KEY_NEXT",
  "PURSER_DEK_PQ_KEY", "PURSER_DEK_PQ_KEY_PREVIOUS", "PURSER_DEK_PQ_KEY_NEXT"] as const;
export type WrappedSetting = (typeof WRAPPED_SETTINGS)[number];

export interface WrappedEnv extends Partial<Record<WrappedSetting, string>> {
  /** The KMS key: an AWS KMS key's ARN, or a Cloud KMS key's full name. No secret. */
  PURSER_SETTINGS_KMS_KEY?: string;
  /** Purser's own IAM principal there, allowed kms:DescribeKey and kms:Decrypt on that one key. */
  PURSER_SETTINGS_AWS_ACCESS_KEY_ID?: string;
  PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY?: string;
  /** Or a Google service account's JSON key, with cloudkms.cryptoKeyDecrypter and viewer on that one key. */
  PURSER_SETTINGS_GCP_SERVICE_ACCOUNT?: string;
}

/** Nothing starts: the reason names settings and what the KMS said, never a value. */
export class SettingsRefused extends Error {}

const PREFIX = "kms1.";
const FORM = /^kms1\.([A-Za-z0-9_-]{20,8000})\.([A-Za-z0-9_-]{16})\.([A-Za-z0-9_-]{22,4000})$/;
const contextOf = (setting: WrappedSetting) => ({ tenantId: "platform", purpose: `setting:${setting.toLowerCase()}` });
const aadOf = (setting: WrappedSetting) => new TextEncoder().encode(`purser.setting/v1|${setting}`);
const unB64u = (s: string) => fromB64(s.replace(/-/g, "+").replace(/_/g, "/"));

/** The KMS client these settings name, and what is wrong with its key. */
export function settingsKek(b: WrappedEnv, o: { fetch?: Fetch; now?: () => Date } = {}): { kek: Kek; problem: () => Promise<string | null> } {
  const key = b.PURSER_SETTINGS_KMS_KEY ?? "", f = o.fetch ? { fetch: o.fetch } : {};
  if (key.startsWith("arn:")) {
    const id = b.PURSER_SETTINGS_AWS_ACCESS_KEY_ID, secret = b.PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY;
    if (!id || !secret) throw new SettingsRefused("PURSER_SETTINGS_KMS_KEY names an AWS KMS key, and its access key is not set (PURSER_SETTINGS_AWS_ACCESS_KEY_ID, PURSER_SETTINGS_AWS_SECRET_ACCESS_KEY)");
    const a = { keyArn: key, credentials: async () => ({ accessKeyId: id, secretAccessKey: secret }), ...f, ...(o.now ? { now: o.now } : {}) };
    return { kek: awsKmsKek(a), problem: () => awsKeyProblem(a) };
  }
  if (!b.PURSER_SETTINGS_GCP_SERVICE_ACCOUNT) throw new SettingsRefused("PURSER_SETTINGS_KMS_KEY names a Cloud KMS key, and its service account is not set (PURSER_SETTINGS_GCP_SERVICE_ACCOUNT)");
  const now = o.now;
  const g = { keyName: key, accessToken: serviceAccountAccessToken({ credentialJson: b.PURSER_SETTINGS_GCP_SERVICE_ACCOUNT, name: "PURSER_SETTINGS_GCP_SERVICE_ACCOUNT", ...f, ...(now ? { now: () => now().getTime() } : {}) }), ...f };
  return { kek: gcpKmsKek(g), problem: () => gcpKeyProblem(g) };
}

/** A setting's value, wrapped (npm run wrap-setting). The data key is wiped after use. */
export async function wrapSetting(kek: Kek, setting: WrappedSetting, value: string): Promise<string> {
  if (!value || value.startsWith(PREFIX)) throw new SettingsRefused(`${setting} is empty or wrapped already`);
  const dk = await kek.generateDataKey(contextOf(setting)), iv = crypto.getRandomValues(new Uint8Array(12));
  try {
    const key = await crypto.subtle.importKey("raw", dk.plaintext as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["encrypt"]);
    const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: aadOf(setting) }, key, new TextEncoder().encode(value));
    return `${PREFIX}${toB64u(dk.wrapped)}.${toB64u(iv)}.${toB64u(new Uint8Array(ct))}`;
  } finally { dk.plaintext.fill(0); }
}

async function openSetting(kek: Kek, setting: WrappedSetting, wrapped: string): Promise<string> {
  const m = FORM.exec(wrapped);
  if (!m) throw new SettingsRefused(`${setting} is not a wrapped setting this version reads: make it again (npm run wrap-setting)`);
  const dk = await kek.unwrap(unB64u(m[1]!), contextOf(setting));
  try {
    const key = await crypto.subtle.importKey("raw", dk as Uint8Array<ArrayBuffer>, "AES-GCM", false, ["decrypt"]);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unB64u(m[2]!), additionalData: aadOf(setting) }, key, unB64u(m[3]!)));
  } catch { throw new SettingsRefused(`${setting} does not open: it was changed, or wrapped for another setting`); } finally { dk.fill(0); }
}

/** What this isolate opened, by exactly the settings it was opened from; only settled (a request's own promise ends with it). */
let opened: { from: string; values: Partial<Record<WrappedSetting, string>> } | null = null;
/** For tests: as a new isolate. */
export function forgetOpened(): void { opened = null; }

/** The settings with the wrapped ones opened; the very same object while no KMS key is named. Throws SettingsRefused: nothing starts. */
export async function openedEnv<E extends WrappedEnv>(b: E, o: { fetch?: Fetch; now?: () => Date } = {}): Promise<E> {
  const set = WRAPPED_SETTINGS.filter((s) => b[s]), wrapped = set.filter((s) => b[s]!.startsWith(PREFIX)), plain = set.filter((s) => !b[s]!.startsWith(PREFIX));
  const refuse = (why: string): never => { logEvent("error", "settings_not_opened", { why }); throw new SettingsRefused(why); };
  if (!b.PURSER_SETTINGS_KMS_KEY) return wrapped.length ? refuse(`${wrapped.join(", ")} came wrapped, and PURSER_SETTINGS_KMS_KEY does not say by which key`) : b;
  // A plain value beside a KMS key is how a wrapped one would be swapped for one somebody else made: refused, not used.
  if (plain.length) return refuse(`${plain.join(", ")} came in plain, and PURSER_SETTINGS_KMS_KEY is set: wrap it (npm run wrap-setting), or take that setting away`);
  const from = JSON.stringify([b.PURSER_SETTINGS_KMS_KEY, ...set.map((s) => [s, b[s]])]);
  if (opened?.from !== from) {
    const values: Partial<Record<WrappedSetting, string>> = {};
    try {
      const { kek, problem } = settingsKek(b, o), wrong = await problem();
      if (wrong) throw new SettingsRefused(`the KMS key for Purser's settings may not be used: ${wrong}`);
      for (const s of set) values[s] = await openSetting(kek, s, b[s]!);
    } catch (e) {
      // The adapters' own words name a status or a kind of refusal; anything else is named by its kind only.
      return refuse(e instanceof SettingsRefused ? e.message : e instanceof KekError ? `the KMS did not open Purser's settings (${e.code}): ${e.message}` : `the KMS did not open Purser's settings (${e instanceof Error ? e.name : "unknown"})`);
    }
    opened = { from, values };
    logEvent("info", "settings_opened", { settings: set.join(","), kms: b.PURSER_SETTINGS_KMS_KEY.startsWith("arn:") ? "aws-kms" : "gcp-kms" });
  }
  return { ...b, ...opened.values };
}
