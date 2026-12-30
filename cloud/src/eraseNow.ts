// A person erased, whole: the database's part (./privacy.ts eraseUser), who hears of it, and their approval keys in the
// company's engine. One function for an owner's press (./app.ts, POST /v1/users/{id}/erase) and for the removal of a CFO
// whose 72 hours are over (./cfoGone.ts), which the five-minute job carries out here (landLeaves).
import type { ConnectEnv } from "./connect.js";
import { mailedBy, type Deployment } from "./whoGets.js";
import { CFO_GONE, cfoAddresses, dueLeaves, endLeave, LEAVE_LATE_MS, CFO_GONE_WAIT_MS, tellCfo, tellErasedCfo, type Leave } from "./cfoGone.js";
import { maskTarget } from "./alerts.js";
import { purgeEndedExportParts } from "./exports.js";
import type { EngineApi } from "./engine/api.js";
import { logEvent } from "./log.js";
import { companyInMail, tellEveryOwner, type OwnerNoticeEnv } from "./ownerNotice.js";
import { isDeactivated } from "./people.js";
import { eraseUser, legalHold, PrivacyRefused } from "./privacy.js";
import type { Blobs } from "./store.js";
import { TenantDb } from "./tenant.js";

interface EraseEnv extends OwnerNoticeEnv { blobs: Blobs; engine?: ((tenantId: string) => EngineApi) | undefined; connect?: ConnectEnv | undefined }
export type Erased = Awaited<ReturnType<typeof eraseUser>>;

/** Which services this deployment sends with; a bank the engine does not name within three seconds counts as one. */
export async function deploymentFor(env: Pick<EraseEnv, "alerts" | "engine" | "connect">, tenantId: string): Promise<Deployment> {
  const ask = async (): Promise<boolean> => { const engine = env.engine?.(tenantId); return engine ? (await engine.airwallex()).airwallex.on : true; };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const bank = await Promise.race([ask().catch(() => true), new Promise<boolean>((yes) => { timer = setTimeout(() => yes(true), 3_000); })]);
  clearTimeout(timer);
  return { mail: mailedBy(env.alerts), bank, ...(env.connect ? { connect: env.connect } : {}) };
}

/**
 * A person was erased: they are told at the address they had, read before the erasure took it (24 Dec 2026). One notice,
 * for whoever is erased, with no link; the address goes in no event, and in the log only masked. Never fails the request.
 */
async function tellErased(env: EraseEnv, a: { tenantId: string; person: string; to: string; by: string; now: Date }): Promise<void> {
  const company = await companyInMail(env.sql, a.tenantId).catch(() => "a company");
  const at = a.now.toISOString(), email = env.alerts?.email;
  let ok: boolean;
  try {
    ok = !!email && (await email.send({ to: a.to, tenant: a.tenantId, idempotencyKey: `erased:${a.tenantId}:${a.person}:${at}`,
      subject: `[Purser] Your access to ${company} was stopped`,
      text: `Your access to ${company} on Purser Cloud was stopped at ${at.slice(0, 16).replace("T", " ")} UTC, by ${a.by}: your account there was erased, and your sessions, passkeys and approval keys no longer work. This is the last message to this address about it.\n\nIf you did not expect it, tell another owner of the company, or Purser, at once.\nThis message approves nothing and carries no link.` })).ok;
  } catch { ok = false; }
  logEvent(ok ? "info" : "warn", "person.erased_told", { tenant: a.tenantId, person: a.person, to: maskTarget("email", a.to), status: ok ? "sent" : email ? "failed" : "no_provider" }, a.now);
}

/** Their approval keys in the engine, and who hears of those; false when the engine could not be reached. */
async function forgetKeys(env: EraseEnv, a: { tenantId: string; person: string; by: string; now: Date }): Promise<boolean> {
  if (!env.engine) return true;
  const tell = (kind: string, detail: Record<string, string | null>) => tellEveryOwner(env, a.tenantId, { kind, actor: a.by, detail, hook: `security.${kind.replace(/\./g, "_")}`, person: a.person }, a.now);
  try {
    const gone = await env.engine(a.tenantId).forgetPasskey(a.person);
    if (gone.revoked || gone.security_keys) await tell("approval_key.removed", { person: a.person, reason: "erased", revoked: String(gone.revoked), security_keys: gone.security_keys ? String(gone.security_keys) : null });
    // What they signed that had not run went back for a new signature by someone still at the company.
    if (gone.voided?.length) await tell("approval.voided", { person: a.person, reason: "erased", proposals: gone.voided.join(" ") });
    return true;
  } catch (e) {
    logEvent("error", "erase_engine_failed", { error: e instanceof Error ? e.message : String(e) }, a.now);
    return false;
  }
}

/**
 * Erases the person now. `leave`: the removal of a CFO this carries out. `out` null: they were erased before, and only
 * the engine's part was tried again. `engineFailed`: that part is still to do.
 */
export async function eraseNow(env: EraseEnv, a: { tenantId: string; person: string; by: string; byUser: string | null; now: Date; leave?: Leave; signers?: readonly string[] | null }): Promise<{ out: Erased | null; engineFailed: boolean }> {
  const before = await new TenantDb(env.sql, a.tenantId).one<{ erased_at: string | null; role: string; email: string | null }>("users", { id: a.person });
  const to = before?.role === "cfo" ? await cfoAddresses(env.sql, a.tenantId, a.person) : [];
  const out = before?.erased_at ? null : await eraseUser(env.sql, a.tenantId, a.person, a.by, a.now, a.byUser, await deploymentFor(env, a.tenantId), a.leave, a.signers);
  const tell = (kind: string, detail: Record<string, string | null>, event = true) => tellEveryOwner(env, a.tenantId, { kind, actor: a.by, detail, hook: `security.${kind.replace(/\./g, "_")}`, ...(event ? { person: detail.person ?? null } : { event: false }) }, a.now);
  // A CFO is told at the addresses the erasure just blanked, and every owner that they approve now (./cfoGone.ts).
  if (out && before?.role === "cfo") {
    await tellErasedCfo(to, env.alerts, { tenantId: a.tenantId, person: a.person, now: a.now });
    if (await env.sql.first("SELECT 1 AS x FROM security_events WHERE tenant_id = ? AND kind = ? AND at = ?", [a.tenantId, CFO_GONE, a.now.toISOString()])) await tell(CFO_GONE, { person: a.person }, false);
  }
  // Its sign-in passkeys and API keys went with the erasure: every owner is told (./ownerNotice.ts).
  if (out && (out.credentials_removed || out.keys_revoked)) await tell("passkey.removed", { person: a.person, reason: "erased", passkeys: String(out.credentials_removed), keys: String(out.keys_revoked) });
  // What a key had proposed for them and still waited was refused with it: every owner reads which.
  if (out?.changes_refused.length) await tell("change.rejected", { person: a.person, reason: "erased", changes: out.changes_refused.join(" ") });
  // What still holds the name is told before the engine's step: when that fails, the answer is a 502 without it.
  if (out && (out.key_names_to_check.length || out.changes_to_check.length)) await tell("person.name_left", { person: a.person, keys: out.key_names_to_check.join(" ") || null, changes: out.changes_to_check.join(" ") || null });
  // An erased CFO was told above, in one message.
  if (out && before?.email && before.role !== "cfo") await tellErased(env, { tenantId: a.tenantId, person: a.person, to: before.email, by: a.by, now: a.now });
  // For a removal that waited, their approval keys went first (landLeaves).
  const engineFailed = a.leave ? false : !(await forgetKeys(env, a));
  await purgeEndedExportParts(env.sql, env.blobs, a.tenantId);
  return { out, engineFailed };
}

/**
 * The removals of a CFO whose 72 hours are over (the five-minute job): carried out one by one; one that fails keeps no
 * other from its turn and is tried again. One that no longer holds is closed, and the same people told: whoever asked is
 * no owner any more, or nobody carried it out within a day of its time. The CFO's approval keys go first: while the
 * company's engine is away nothing else happens either, and it is tried again.
 */
export async function landLeaves(env: EraseEnv, now: Date): Promise<{ erased: number; dropped: number }> {
  const out = { erased: 0, dropped: 0 }, iso = now.toISOString();
  for (const l of await dueLeaves(env.sql, now)) {
    let keysWent = false;
    try {
      const db = new TenantDb(env.sql, l.tenant_id);
      const asker = l.asked_by_user === null ? null : await env.sql.first("SELECT 1 AS x FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id WHERE u.tenant_id = ? AND u.id = ? AND u.role = 'owner' AND u.erased_at IS NULL AND a.deactivated_at IS NULL", [l.tenant_id, l.asked_by_user]);
      const person = await db.one<{ role: string; erased_at: string | null }>("users", { id: l.person });
      const why = Date.parse(l.asked_at) + CFO_GONE_WAIT_MS + LEAVE_LATE_MS < now.getTime() ? "too_late" : !asker ? "asker_no_owner" : !person || person.erased_at || person.role !== "cfo" ? "no_cfo_any_more" : null;
      if (why) {
        if (!(await endLeave(db, l.id, "cfo.leaves_stopped", { by: "purser", at: iso, detail: { person: l.person, why } }))) continue;
        out.dropped++;
        await tellEveryOwner(env, l.tenant_id, { kind: "cfo.leaves_stopped", actor: "purser", detail: { person: l.person, why }, hook: "security.cfo_leaves_stopped", event: false }, now);
        continue;
      }
      const a = { tenantId: l.tenant_id, person: l.person, by: l.asked_by, byUser: l.asked_by_user, now };
      // Read again: the ones before it took their time, and a CFO who stopped it meanwhile keeps their approval keys.
      if (await db.count("security_events", { id: `${l.id}_end` })) continue;
      if (await legalHold(env.sql, l.tenant_id) || !(await forgetKeys(env, a))) continue;
      keysWent = true;
      await eraseNow(env, { ...a, leave: l });
      out.erased++;
    } catch (e) {
      // Stopped at this very moment, or refused as any erasure may be: it is not carried out, and tried again while it stands.
      logEvent(e instanceof PrivacyRefused ? "warn" : "error", "cfo_leave_failed", { tenant: l.tenant_id, change: l.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }, now);
      if (keysWent) await staysCfo(env, l, now).catch((x: unknown) => logEvent("error", "cfo_stays_failed", { tenant: l.tenant_id, change: l.id, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }, now));
    }
  }
  return out;
}

/**
 * The erasure was not written after their approval keys went, as when the CFO stopped it in that very moment: they may add
 * a key again, unless an owner shut them out (a reactivation does it then), and once it is stopped they are told to.
 */
async function staysCfo(env: EraseEnv, l: Leave, now: Date): Promise<void> {
  if (!env.engine || !(await env.sql.first("SELECT 1 AS x FROM users WHERE tenant_id = ? AND id = ? AND role = 'cfo' AND erased_at IS NULL", [l.tenant_id, l.person])) || await isDeactivated(env.sql, l.tenant_id, l.person)) return;
  await env.engine(l.tenant_id).admitPasskey(l.person);
  if (await new TenantDb(env.sql, l.tenant_id).count("security_events", { id: `${l.id}_end` })) await tellCfo(env.sql, env.alerts, { tenantId: l.tenant_id, person: l.person, key: `${l.id}:stays`, now,
    subject: "[Purser] You stay CFO: make a new approval key",
    text: "Your removal as CFO was stopped just as it began. Your approval keys had ended already, so you need a new one: sign in to Purser Cloud and make a new approval key in Settings. Until then payments above the limit wait.\n\nThis notice approves nothing and carries no link." });
}
