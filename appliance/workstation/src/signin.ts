// Sign-in on Purser OS Workstation (Settings, #settings/signin): how the owner signs in, read now, and the only two
// changes the page makes, both through purser-gated and both removals.
//
//   Read (purser-desk, as the owner): the fingers fprintd lists for the owner (fprintd-list <you> works unprivileged for
//   one's own user: names only), the security keys for login and unlock in pam_u2f's mappings file
//   (/etc/security/purser-u2f-keys, root's, 0644: a count and a short SHA-256 id of each key handle, never the handle
//   or the public key), and whether the gate's operator key and PIN record are enrolled (that the files are there and
//   the key record has its shape; never the PIN record's contents).
//
//   Change (purser-gated, op "signin.remove"): remove the owner's fingerprints, or remove one login key. Each only takes
//   away, so the gate does it on request, without the PIN, like a radio off or Lockdown Mode on; each is audited, done
//   or refused. The gate writes the request for a root oneshot (purser-signin-remove.service, the helper
//   /usr/libexec/purser/purser-signin-remove), which checks it again, removes, and answers in a file the gate parses
//   with zod. Nothing here adds a key or a finger: enrolling a finger is fprintd-enroll in a terminal, where fprintd
//   asks; enrolling a key is run0 purser-unlock-enrol; replacing the operator's key is run0 purser-operator-setup.
//
//   The rule (PIN plus key): pam_u2f is configured with nouserok, so a user with no enrolled key signs in with the
//   password alone. Removing a user's LAST login key would therefore loosen sign-in; the gate and the helper both
//   refuse it. The fingerprint unlocks the screen only: it never approves money, never confirms an outward action and
//   never opens the gate. There is no face unlock.
import { z } from "zod";
import { parseOperatorKey, parseU2fMappings } from "./purserKey.js";

export const SIGNIN_PATHS = {
  u2fKeys: "/etc/security/purser-u2f-keys",
  operatorKey: "/etc/purser/workstation/operator-key.json",
  operatorPin: "/etc/purser/workstation/operator-pin",
} as const;

const USER = /^[a-z_][a-z0-9_-]{0,31}$/;
const KEY_ID = /^[0-9a-f]{16}$/;

export interface SigninKeys { count: number; required: boolean; otherUsers: number; keys: { id: string; type: string; presence: boolean; pinOrUv: boolean }[] }
export interface SigninOperator { key: boolean; pin: boolean }

/** The login keys of one user, from the mappings file's text: short ids only (purserKey.ts fp), never a handle. Every
 * line of the user counts (a file edited by hand can hold more than one), as the root helper counts them. */
export function signinKeys(text: string | null, user: string): SigninKeys | null {
  if (text === null || !USER.test(user)) return null;
  const all = text.slice(0, 256 * 1024).split("\n");
  const keys = all.filter((l) => l.trim().startsWith(`${user}:`)).flatMap((l) => parseU2fMappings(l.trim(), user).credentials).map((c) => ({ id: c.id, type: c.type, presence: c.presence, pinOrUv: c.pinOrUv }));
  return { count: keys.length, required: keys.length > 0, otherUsers: parseU2fMappings(text.slice(0, 256 * 1024), user).otherUsers, keys };
}

/** The operator's key and PIN record for the gate: enrolled or not, from the files alone (their contents never leave). */
export function signinOperator(keyText: string | null, keyThere: boolean, pinThere: boolean): SigninOperator {
  return { key: keyThere && parseOperatorKey(keyText).enrolled, pin: pinThere };
}

// ---------------------------------------------------------------------------------------------------------------
// The gate's op: what may be asked, and the plan (or the refusal) for it.

/** A removal, and nothing else: any other kind, or any extra field (a credential, a public key), is refused. The user is
 * never the caller's to choose: the gate removes the desktop owner's only; a request naming anyone else is refused. */
const SigninRequest = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("fingerprints"), user: z.string().max(64).optional() }),
  z.strictObject({ kind: z.literal("u2f"), user: z.string().max(64).optional(), id: z.string().regex(KEY_ID) }),
]);
export type SigninRemoval = { kind: "fingerprints"; user: string } | { kind: "u2f"; user: string; id: string };

/** Who may ask, as the gate knows it: the desktop owner (the first member of purser-desktop, a uid of 1000 or more, as
 * firstboot sets it) and the role in the gate's own file. Not from the request. */
export interface SigninContext { mappings: string | null; owner: string | null; role: string }

/** The desktop owner from /etc/group and /etc/passwd: purser-desktop's first member (firstboot's choice, the one the
 * firewall's @DESKTOP_USER@ names), and only with a uid of 1000 or more; never root. Null when there is none. */
export function desktopOwner(group: string | null, passwd: string | null): string | null {
  const g = (group ?? "").split("\n").find((l) => l.startsWith("purser-desktop:"));
  const first = g?.split(":")[3]?.split(",")[0]?.trim() ?? "";
  if (!USER.test(first) || first === "root") return null;
  const pw = (passwd ?? "").split("\n").find((l) => l.startsWith(`${first}:`));
  const uid = Number(pw?.split(":")[2]);
  return Number.isInteger(uid) && uid >= 1000 && uid < 60000 ? first : null;
}

/** What purser-desk sends for the owner (the user is the desk's own). */
export const SigninRemoveBody = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("fingerprints") }),
  z.strictObject({ kind: z.literal("u2f"), id: z.string().regex(KEY_ID) }),
]);

export type SigninPlan = { ok: true; removal: SigninRemoval; line: string; left: number | null } | { ok: false; code: "not_removal" | "no_owner" | "not_owner" | "role" | "not_known" | "not_enrolled" | "last_key"; reason: string };

/**
 * The plan for one removal, from the request and the mappings file read now; or why not. The request line is the
 * helper's whole input: "fingerprints <user>" or "u2f <user> <id>", nothing a caller wrote but those checked fields.
 */
export function planSigninRemoval(raw: unknown, ctx: SigninContext): SigninPlan {
  const p = SigninRequest.safeParse(raw);
  if (!p.success) return { ok: false, code: "not_removal", reason: "the gate only removes a finger or a login key here; enrolling is done in a terminal" };
  if (ctx.role !== "operator" && ctx.role !== "approver") return { ok: false, code: "role", reason: "only the operator or the approver removes a sign-in method" };
  const owner = ctx.owner;
  if (owner === null || !USER.test(owner) || owner === "root") return { ok: false, code: "no_owner", reason: "this machine names no desktop owner (purser-desktop)" };
  if (p.data.user !== undefined && p.data.user !== owner) return { ok: false, code: "not_owner", reason: "only the desktop owner's own sign-in methods are removed here" };
  const r: SigninRemoval = p.data.kind === "u2f" ? { kind: "u2f", user: owner, id: p.data.id } : { kind: "fingerprints", user: owner };
  if (r.kind === "fingerprints") return { ok: true, removal: r, line: `fingerprints ${r.user}\n`, left: null };
  const k = signinKeys(ctx.mappings, r.user);
  if (!k) return { ok: false, code: "not_known", reason: "the login keys could not be read" };
  if (!k.keys.some((x) => x.id === r.id)) return { ok: false, code: "not_enrolled", reason: "that key is not enrolled for this user" };
  if (k.count <= 1) return { ok: false, code: "last_key", reason: "that is the last login key: without it the password alone would sign in (the PIN-plus-key rule). Enrol a spare first" };
  return { ok: true, removal: r, line: `u2f ${r.user} ${r.id}\n`, left: k.count - 1 };
}

/** The root helper's answer (purser-signin-remove writes it; the gate reads it with this and nothing else). */
export const SigninHelperResult = z.union([
  z.strictObject({ v: z.literal(1), ok: z.literal(true), kind: z.enum(["fingerprints", "u2f"]), left: z.number().int().min(0).max(64) }),
  z.strictObject({ v: z.literal(1), ok: z.literal(false), code: z.enum(["not_removal", "no_user", "not_owner", "not_enrolled", "last_key", "failed"]) }),
]);

/** What the audit and the page say about a removal (the id is the short SHA-256 id, never the handle). */
export function removalParams(r: SigninRemoval): Record<string, string> {
  return r.kind === "u2f" ? { kind: r.kind, user: r.user, key: r.id } : { kind: r.kind, user: r.user };
}

/** The rule, in words (the page shows it; the test holds it). */
export const SIGNIN_RULE = [
  "A fingerprint unlocks the screen only. It never approves money, never confirms an outward action and never opens the gate.",
  "There is no face unlock on this machine.",
  "With a key enrolled, login and the lock screen need your password and a touch of the key. The last key cannot be removed here: without it the password alone would sign in.",
] as const;
