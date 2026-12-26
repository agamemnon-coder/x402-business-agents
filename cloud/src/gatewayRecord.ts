// The bank gateway's memory of how far a company's signed record had come (worker/src/awxHead.ts), from Purser Cloud's
// side: the alarm when it refuses a payment for it, and the one step that accepts the company's new line after a real
// restore. That step is a named platform admin's, with a fresh passkey check; it is logged and every owner is told.
import type { GatewayPort } from "../../src/airwallex/gateway.js";
import { alarmRules } from "../../src/lib/securityEvents.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { recordFinding } from "./securityLog.js";

export type GatewayRecordPort = Pick<GatewayPort, "record" | "acceptRecord">;

/** A payment the gateway refused because the company's record is not where it last saw it: an alarm for the platform, once a day for the same finding, and a word to every owner. */
export const recordAlarm = (env: OwnerNoticeEnv, tenantId: string, now: () => Date = () => new Date()) => async (why: string): Promise<void> => {
  const at = now();
  const { raised } = await recordFinding(env.sql, { tenant: tenantId, what: "gateway_record_refused", key: { why: why.replace(/\d+/g, "#") }, event: { kind: "integrity.alarm", tenant: tenantId, actor: "purser", detail: { what: "gateway_record_refused", why } } }, at, alarmRules(undefined));
  if (raised) await tellEveryOwner(env, tenantId, { kind: "payments.record_refused", actor: "purser", detail: { why }, hook: "security.gateway_record_refused" }, at);
};

export type Accepted = { ok: true; kept: number } | { ok: false; status: 409 | 503; code: string; error: string };

/** Accepts the company's new line: `kept` is the checkpoint number the admin was shown, so nothing seen since is let go unseen. */
export async function acceptGatewayRecord(env: OwnerNoticeEnv & { awxGateway?: GatewayRecordPort }, a: { tenantId: string; by: string; reason: string; kept: number }, now: Date): Promise<Accepted> {
  let no: string | null | undefined;
  try { no = await env.awxGateway?.acceptRecord?.({ company: a.tenantId, kept: a.kept, by: a.by, reason: a.reason }); } catch { no = undefined; }
  if (no === undefined) return { ok: false, status: 503, code: "gateway_unreachable", error: "the bank gateway did not answer: nothing was accepted" };
  if (no) return { ok: false, status: 409, code: "gateway_record", error: no };
  await tellEveryOwner(env, a.tenantId, { kind: "payments.record_accepted", actor: a.by, detail: { reason: a.reason, kept_checkpoint: String(a.kept) }, hook: "security.gateway_record_accepted" }, now);
  return { ok: true, kept: a.kept };
}
