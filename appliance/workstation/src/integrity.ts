// purser-integrity: file integrity on Purser OS Workstation, with its alerts in the Status app and the top-bar indicator.
//
//   /usr   the image itself: ostree keeps every file content-addressed, and `ostree fsck` re-hashes them (weekly: it
//          reads the whole repository). A changed object is an incident.
//   /etc and the keys' folders   AIDE (Fedora's `aide`), with Purser's own configuration (aide.conf beside this file
//          in the image): /etc, the vault's and the gate's state, the sealed credentials, USBGuard's and the audit's
//          rules, PAM. Daily. A change is reported, except one that only brings a file back to the image's own default
//          (ostree keeps the pristine /etc in /usr/etc: an update that changed a default is not an intrusion).
//
// What it writes (/var/lib/purser/integrity/state.json, 0644, no secret: paths and counts, never contents) is read by
// purser-desk. Honest limit: root can rewrite AIDE's database as well as the files; this finds what changed without
// the database being touched too (a careless or partial intrusion, a mistake, a package scriptlet), not a careful
// root attacker. The image's own files are better protected by ostree's object hashes than by any database.
import { z } from "zod";

export const STATE_FILE = "/var/lib/purser/integrity/state.json";
export const AIDE_CONF = "/usr/lib/purser/workstation/aide.conf";
export const AIDE_DB = "/var/lib/purser/integrity/aide.db.gz";

/** AIDE's exit code is a bit field (aide(1)): 1 new, 2 removed, 4 changed; 14 and above are errors. */
export function aideBits(code: number | null): { added: boolean; removed: boolean; changed: boolean; error: boolean } {
  if (code === null || code >= 14 || code < 0) return { added: false, removed: false, changed: false, error: true };
  return { added: (code & 1) !== 0, removed: (code & 2) !== 0, changed: (code & 4) !== 0, error: false };
}

export interface AideReport { added: string[]; removed: string[]; changed: string[] }

/** The paths of AIDE's report sections ("Added entries:", "Removed entries:", "Changed entries:"), each line
 *  "<flags>: <path>". Data only: a path is kept as text (at most 200 of each), never opened or run. */
export function parseAide(out: string): AideReport {
  const r: AideReport = { added: [], removed: [], changed: [] };
  let cur: keyof AideReport | null = null;
  for (const line of out.split("\n")) {
    const h = /^(Added|Removed|Changed) entries:\s*$/.exec(line.trim());
    if (h) { cur = h[1]!.toLowerCase() as keyof AideReport; continue; }
    if (/^[-=]{5,}$/.test(line.trim()) || !line.trim()) continue;
    if (/^[A-Z][a-z]+( [a-z]+)*:?\s*$/.test(line.trim()) && !line.includes("/")) { cur = null; continue; }
    const m = /^[a-z+=.\- ]?[^:]{0,40}:\s+(\/\S.{0,400})$/.exec(line);
    if (cur && m && r[cur].length < 200) r[cur].push(m[1]!.trim());
  }
  return r;
}

/** An /etc change that only made the file equal to the image's default (/usr/etc) is the update's, not an incident. */
export function unexpected(changed: readonly string[], same: (etcPath: string) => boolean): string[] {
  return changed.filter((p) => !(p.startsWith("/etc/") && same(p)));
}

export const IntegrityState = z.strictObject({
  schema: z.literal("purser.integrity/v1"),
  at: z.string().datetime(),
  state: z.enum(["ok", "changed", "no_baseline", "error"]),
  aide: z.strictObject({ added: z.array(z.string().max(420)).max(200), removed: z.array(z.string().max(420)).max(200), changed: z.array(z.string().max(420)).max(200), expected: z.number().int().min(0) }),
  ostree: z.strictObject({ at: z.string().datetime().nullable(), ok: z.boolean().nullable(), detail: z.string().max(200) }),
});
export type IntegrityState = z.infer<typeof IntegrityState>;

/** The system's own files (/usr) are hashed again once a week (purser-integrity-fsck.timer), never by the daily AIDE
 *  run: the two have their own dates, and one says nothing about the other. "unread" until the first run. */
export const FSCK_OLD_MS = 14 * 86_400_000;
export function systemFiles(o: IntegrityState["ostree"], nowMs: number): "good" | "old" | "bad" | "unread" {
  if (o.ok === false) return "bad";
  const at = o.at === null ? NaN : Date.parse(o.at);
  if (o.ok === null || !Number.isFinite(at) || at - nowMs > 60_000) return "unread";
  return nowMs - at > FSCK_OLD_MS ? "old" : "good";
}

/** The state after a run: "changed" for any unexpected path or a failed ostree fsck; "error" when AIDE failed. */
export function summarise(o: { at: string; aideCode: number | null; aideOut: string; same: (p: string) => boolean; ostree: IntegrityState["ostree"]; baseline: boolean }): IntegrityState {
  if (!o.baseline) return { schema: "purser.integrity/v1", at: o.at, state: "no_baseline", aide: { added: [], removed: [], changed: [], expected: 0 }, ostree: o.ostree };
  const bits = aideBits(o.aideCode);
  const rep = parseAide(o.aideOut);
  const changed = unexpected(rep.changed, o.same), added = unexpected(rep.added, () => false), removed = rep.removed;
  const expected = rep.changed.length - changed.length;
  const anything = changed.length + added.length + removed.length > 0 || o.ostree.ok === false;
  return { schema: "purser.integrity/v1", at: o.at, state: bits.error ? "error" : anything ? "changed" : "ok", aide: { added, removed, changed, expected }, ostree: o.ostree };
}
