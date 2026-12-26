// The runner renews its own key to Purser Cloud (X-PLAN-003, P04-017; ../lib/cloudKeyFile.ts, cloud/src/keyRenewal.ts): 60
// days into its 90, well before it ends. A lost answer never locks the runner out: the next key is in the file before it is
// offered; Purser Cloud takes either until the next one is used; and the one before is dropped here only once a request
// with the next one was answered. The offer is signed by the runner's own key (PURSER_CLOUD_CHANNEL_SEED), so a stolen API
// key renews nothing.
import { createHash, randomBytes } from "node:crypto";
import type { CloudKeyFile } from "../lib/cloudKeyFile.js";
import { cloudCall, cloudJson, type CloudTarget } from "./client.js";

export const RENEW_AFTER_DAYS = 60;

export async function renewCloudKey(f: CloudKeyFile, t: CloudTarget, now = new Date()): Promise<"not_due" | "renewed"> {
  let s = f.read();
  const as = (key: string): CloudTarget => ({ url: t.url, key, ...(t.fetch ? { fetch: t.fetch } : {}), ...(t.channel ? { channel: t.channel } : {}), ...(t.channelSeed ? { channelSeed: t.channelSeed } : {}), ...(t.timeoutMs ? { timeoutMs: t.timeoutMs } : {}) });
  /** Whether Purser Cloud takes this key; an answer that is neither yes nor "unknown" says nothing. */
  const taken = async (key: string): Promise<boolean> => {
    const res = await cloudCall(as(key), "GET", "/v1/sync/state");
    await res.body?.cancel().catch(() => undefined);
    if (res.ok) return true;
    if (res.status === 401) return false;
    throw new Error(`Purser Cloud answered ${res.status} to the renewed key`);
  };
  const keep = (key: string): "renewed" => { f.write({ ...s, key, since: now.toISOString(), next: null }); return "renewed"; };
  // An offer whose answer was lost: it may be in force already.
  if (s.next && await taken(s.next)) return keep(s.next);
  if (!s.next) {
    if (Math.abs(now.getTime() - Date.parse(s.since)) < RENEW_AFTER_DAYS * 86_400_000) return "not_due";
    f.write(s = { ...s, next: `${s.key.slice(0, s.key.indexOf("_", 4) + 1)}${randomBytes(32).toString("base64url")}` });
  }
  const next = s.next!;
  await cloudJson(as(s.key), "POST", "/v1/runner/key", { next_secret_sha256: createHash("sha256").update(next.slice(next.indexOf("_", 4) + 1)).digest("hex") }, "the renewal of this runner's key");
  if (!await taken(next)) throw new Error("Purser Cloud took the offer of the next key and then not the key: the present one stays in use");
  return keep(next);
}
