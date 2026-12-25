// Who may do what, in plain words (24 Dec 2026; docs/security/roles.md). Each sentence stands for a right that scopesOf
// (./auth.ts) gives a person now, or for one it refuses; test/who-may.test.ts holds the two equal, so a right without a
// sentence, or a sentence without its right, fails the build. Shown per person in Records, Access, and in Settings,
// People, before a role is changed. It decides nothing, and it is outside the access review's fingerprint: an owner signs
// who has access, not how we word it. The words are in ./consoleMay.ts.
import { approvalsWait, companyHasCfo, scopesOf, type Role, type Scope } from "./auth.js";
import { continuityOf } from "./continuity.js";
import type { EngineApi } from "./engine/api.js";
import { cfosBesides, type AccessRow } from "./people.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** Each sentence and the right it needs: { has } it, { hasNot } it, or neither right of a person who can do nothing now. */
export const MAY = {
  approve: { has: "approve" }, approve_no_key: { has: "approve" }, approve_no_cfo: { has: "approve" }, manage: { has: "admin" }, work: { has: "ap" }, books: { has: "books" }, read: { has: "read" },
  not_approve: { hasNot: "approve" }, not_approve_cfo: { hasNot: "approve" }, not_approve_wait: { hasNot: "approve" }, read_only: { hasNot: "admin" },
  nothing: null, nothing_yet: null, no_passkey: { has: "read" },
} as const satisfies Record<string, { has: Scope } | { hasNot: Scope } | null>;
export type May = keyof typeof MAY;
export const ROLES: readonly Role[] = ["owner", "cfo", "accountant", "clerk", "viewer"];

/** What stands for the whole company: `waits`, the last CFO was erased and nobody's approval counts yet (./cfoGone.ts). */
interface Now { companyHasCfo: boolean; waits?: boolean }

/** What an active person of this role may do, as sentences. */
export function mayOf(role: Role, o: Now): May[] {
  const s = scopesOf(role, o), out: May[] = [];
  if (s.has("approve")) out.push(role === "owner" ? "approve_no_cfo" : "approve");
  if (s.has("admin")) out.push("manage");
  if (s.has("ap")) out.push("work");
  if (s.has("books")) out.push("books");
  if (s.has("read")) out.push("read");
  const held = o.waits && (role === "cfo" || (role === "owner" && !o.companyHasCfo));
  if (!s.has("approve")) out.push(held ? "not_approve_wait" : role === "owner" ? "not_approve_cfo" : "not_approve");
  if (!s.has("admin") && !s.has("approve") && !s.has("ap") && !s.has("books")) out.push("read_only");
  return out;
}

/** The same for a person as they stand now: nothing once deactivated or erased, nothing yet while invited, only reading without a passkey. */
export function mayNow(p: Pick<AccessRow, "role" | "status" | "passkeys">, o: Now): May[] {
  if (p.status === "invited") return ["nothing_yet"];
  if (p.status !== "active") return ["nothing"];
  return p.passkeys === 0 ? ["no_passkey"] : mayOf(p.role, o);
}

/** The amount from which a second person signs too (the rule in force), or null: none, or no engine to ask. */
async function fourEyes(engine: EngineApi | null): Promise<string | null> {
  if (!engine) return null;
  const v = (await engine.securitySettings()).groups.flatMap((g) => g.settings).find((s) => s.key === "approval.four_eyes_eur")?.value;
  return v ? v : null;
}

export interface WhoMay { people: Record<string, May[]>; second_from_eur: string | null; one_approver: string | null; no_approver: boolean; /** Until then nobody approves: the last CFO was erased. */ approves_from?: string }

/** For the access review: each person's sentences, and whether one person alone can approve. */
export async function whoMay(sql: Sql, engine: EngineApi | null, tenantId: string, rows: AccessRow[], at: Date): Promise<WhoMay> {
  const hasCfo = await companyHasCfo(sql, tenantId), wait = await approvalsWait(sql, tenantId, at);
  const alive = rows.filter((r) => r.status === "active").map((r) => ({ id: r.id, display_name: r.person, role: r.role }));
  const now = engine ? continuityOf(alive, (await engine.status()).passkeys ?? [], { hasCfo, waitsUntil: wait?.until ?? null }) : null, w = now?.warnings ?? [];
  // Someone who may approve but holds no approval key past its cooling-off approves nothing yet: said so, never "approves".
  const noKey = new Set((now?.approvers ?? []).filter((a) => a.ready_keys === 0).map((a) => a.person));
  const says = (r: AccessRow) => mayNow(r, { companyHasCfo: hasCfo, waits: !!wait }).map((k): May => (noKey.has(r.id) && (k === "approve" || k === "approve_no_cfo") ? "approve_no_key" : k));
  return { people: Object.fromEntries(rows.map((r) => [r.id, says(r)])), second_from_eur: await fourEyes(engine),
    one_approver: w.find((x) => x.code === "one_approver")?.name ?? null, no_approver: !!wait || w.some((x) => x.code === "no_approver"), ...(wait ? { approves_from: wait.until } : {}) };
}

/** Before a role is changed: what this person would be able to do in each role, with everyone else as they are. Null: no such person here. */
export async function rolesFor(sql: Sql, tenantId: string, personId: string, at: Date): Promise<{ roles: Record<Role, May[]>; approves_from?: string } | null> {
  const p = await new TenantDb(sql, tenantId).one<{ id: string; erased_at: string | null }>("users", { id: personId });
  if (!p || p.erased_at) return null;
  const others = (await cfosBesides(sql, tenantId, personId)) > 0, wait = await approvalsWait(sql, tenantId, at);
  return { roles: Object.fromEntries(ROLES.map((r) => [r, mayOf(r, { companyHasCfo: others, waits: !!wait })])) as Record<Role, May[]>, ...(wait ? { approves_from: wait.until } : {}) };
}
