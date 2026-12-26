// P06-031: a system setting changed outside Purser's own files is seen. The image carries /usr only, signed and checked
// by verity; /etc starts empty and is filled with links into /usr (tmpfiles.d) and a few copies of /usr/share/factory/etc.
// So the running image itself says what belongs in /etc, and a new image brings a new list with it. The guard compares,
// every minute: a file or link that the image does not know, one that is not what the image says (its content, its owner,
// its rights, where a link goes), and one that is gone.
//
// What a device writes there by itself, or a person through Purser's own tools, is in CHANGES below, each with its
// reason. Two ways: "own" is never compared; "told" is compared with the minute before, so one change is one finding.
//
// The first pass on a machine writes down what it finds and tells it in one line. Read only, but for its own state.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const ETC_STATE = "/var/lib/purser/guard/etc.json";
const FACTORY = "/usr/share/factory/etc", TMPFILES = "/usr/lib/tmpfiles.d";
const MAX_FILES = 8_000, MAX_BYTES = 4 << 20;

/** Under /etc, `*` within one name, `**` for everything below. */
export const CHANGES: readonly { path: string; how: "own" | "told"; why: string }[] = [
  { path: "passwd", how: "told", why: "the first boot makes the approver's and the operator's accounts; any later change is a person's, and worth a line" },
  { path: "group", how: "told", why: "as passwd: who may do what" },
  { path: "shadow", how: "told", why: "as passwd: a changed password is worth a line" },
  { path: "gshadow", how: "told", why: "as passwd: the group passwords, of which there are none" },
  { path: "subuid", how: "told", why: "written with the accounts" },
  { path: "subgid", how: "told", why: "written with the accounts" },
  { path: "passwd-", how: "own", why: "the account tools' copy of the file before" },
  { path: "group-", how: "own", why: "the account tools' copy of the file before" },
  { path: "shadow-", how: "own", why: "the account tools' copy of the file before" },
  { path: "gshadow-", how: "own", why: "the account tools' copy of the file before" },
  { path: "subuid-", how: "own", why: "the account tools' copy of the file before" },
  { path: "subgid-", how: "own", why: "the account tools' copy of the file before" },
  { path: ".pwd.lock", how: "own", why: "the account tools' lock; it is empty" },
  { path: "machine-id", how: "told", why: "made once at the first boot" },
  { path: "hostname", how: "told", why: "the operator names the machine" },
  { path: "localtime", how: "told", why: "the operator sets the time zone; the audit's times are UTC all the same" },
  { path: "locale.conf", how: "told", why: "the language, chosen at the first boot" },
  { path: "vconsole.conf", how: "told", why: "the keyboard, chosen at the first boot" },
  { path: "adjtime", how: "own", why: "the hardware clock's drift, written at every shutdown" },
  { path: ".updated", how: "own", why: "systemd's note of when /usr last changed" },
  { path: "ld.so.cache", how: "told", why: "made from the image's libraries after an update; at any other time it decides which library a program gets" },
  { path: "audit/audit.rules", how: "told", why: "put together from the image's rules at a start" },
  { path: "credstore.encrypted/**", how: "told", why: "secrets sealed by the TPM: added by Purser's own tools; the content opens only there" },
  { path: "purser/**", how: "told", why: "Purser's own settings, written by Settings, the first boot and the operator's tools" },
  { path: "usbguard/**", how: "told", why: "the devices the operator allowed" },
  { path: "systemd/network/**", how: "told", why: "the network the operator set up" },
  { path: "wireguard/**", how: "told", why: "the tunnel to N1, set up once" },
  { path: "opt/chrome/**", how: "told", why: "the browser's policy, as purser-policy.json says it" },
];
const RULES = CHANGES.map((c) => ({ ...c, re: new RegExp(`^${c.path.split("**").map((p) => p.split("*").map((x) => x.replace(/[.\\+?^${}()|[\]]/g, "\\$&")).join("[^/]*")).join(".*")}$`) }));
const ruleOf = (path: string) => RULES.find((r) => r.re.test(path)) ?? null;

/** What a file is, in one line: its kind, rights, owner, and its content's hash or where the link goes. */
function lineOf(at: string): string {
  const s = lstatSync(at), who = `${(s.mode & 0o7777).toString(8)} ${s.uid}:${s.gid}`;
  if (s.isSymbolicLink()) return `link ${readlinkSync(at)}`;
  if (s.isDirectory()) return `dir ${who}`;
  if (!s.isFile()) return `special ${who}`;
  return `file ${who} ${s.size > MAX_BYTES ? `size ${s.size}` : createHash("sha256").update(readFileSync(at)).digest("hex")}`;
}
/** Every file and link below `root`, and each folder that others than root may write in. Null: it could not be read whole. */
export function scan(root: string): Map<string, string> | null {
  const out = new Map<string, string>();
  const walk = (rel: string): boolean => {
    for (const d of readdirSync(join(root, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${d.name}` : d.name;
      if (out.size > MAX_FILES) return false;
      const line = lineOf(join(root, p));
      if (!d.isDirectory()) { out.set(p, line); continue; }
      if (lstatSync(join(root, p)).mode & 0o022) out.set(p, line);
      if (!walk(p)) return false;
    }
    return true;
  };
  try { return walk("") ? out : null; } catch { return null; }
}
/** The links tmpfiles.d makes in /etc: path to target, and whether each must be there (`L?` may be missing). */
export function links(root: string): Map<string, { to: string; must: boolean }> | null {
  const out = new Map<string, { to: string; must: boolean }>();
  try {
    for (const f of readdirSync(join(root, TMPFILES)).filter((n) => n.endsWith(".conf")).sort()) for (const l of readFileSync(join(root, TMPFILES, f), "utf8").split("\n")) {
      const m = /^L([+?!$-]*)\s+\/etc\/(\S+)\s+\S+\s+\S+\s+\S+\s+\S+\s+(\S+)\s*$/.exec(l);
      if (m && !out.has(m[2]!)) out.set(m[2]!, { to: m[3]!, must: !m[1]!.includes("?") });
    }
  } catch { return null; }
  return out;
}

const EtcState = z.strictObject({ image: z.string().max(80), /** What each file was at the last pass. */ seen: z.record(z.string(), z.string()), /** What was already told: path to the line it had ("" when it was gone). */ told: z.record(z.string(), z.string()) });
export type EtcState = z.infer<typeof EtcState>;
export type EtcWhat = "added" | "changed" | "removed" | "rights" | "account";
export interface EtcDiff { path: string; what: EtcWhat }

/**
 * One comparison. `managed`: the files Settings writes, compared by their own check (configDrift). Null: something could
 * not be read, which is not "clean". `first`: the first pass on this machine.
 */
export function etcDrift(root: string, image: string, managed: readonly string[], before: EtcState | null): { news: EtcDiff[]; first: boolean; state: EtcState } | null {
  const now = scan(join(root, "/etc")), factory = scan(join(root, FACTORY)), link = links(root);
  if (!now || !factory || !link || !image) return null;
  const own = new Set(managed.map((p) => p.replace(/^\/etc\//, ""))), news: EtcDiff[] = [], told: Record<string, string> = {};
  const tell = (path: string, what: EtcWhat, line: string) => { told[path] = line; if (before?.told[path] !== line) news.push({ path, what }); };
  for (const [path, line] of now) {
    if (own.has(path)) continue;
    const rule = ruleOf(path), was = before?.seen[path];
    if (rule?.how === "own") continue;
    if (rule) {
      // Compared with the minute before. Not on the first pass: the first boot has just written them.
      if (before && was !== line) news.push({ path, what: was === undefined ? "added" : "account" });
      continue;
    }
    const l = link.get(path), f = factory.get(path);
    if (l ? line === `link ${l.to}` : line === f) continue;
    // Right at the last pass and untouched since: a copy the image before this one left here, where the new image has another.
    if (before && was === line && before.told[path] === undefined) continue;
    const rights = !l && f !== undefined && f.startsWith("file ") && line.startsWith("file ") && f.split(" ")[3] === line.split(" ")[3];
    tell(path, rights ? "rights" : l || f || was !== undefined ? "changed" : "added", line);
  }
  // Gone: a link the image must have, or a told-of file that was there a minute ago.
  for (const [path, l] of link) if (l.must && !now.has(path) && (!before || before.image === image)) tell(path, "removed", "");
  if (before) for (const path of Object.keys(before.seen)) if (!now.has(path) && !link.has(path) && !own.has(path) && ruleOf(path)?.how !== "own" && before.told[path] === undefined) news.push({ path, what: "removed" });
  return { news: news.sort((a, b) => a.path.localeCompare(b.path, "en")), first: before === null, state: { image, seen: Object.fromEntries([...now].filter(([p]) => ruleOf(p)?.how !== "own" && !own.has(p))), told } };
}
export function parseEtcState(text: string | null): EtcState | null {
  try { const p = EtcState.safeParse(JSON.parse(text ?? "")); return p.success ? p.data : null; } catch { return null; }
}

/** What Settings itself writes under /etc beside its generated files: its own choices and the sealed keys. */
const BY_SETTINGS = ["purser", "credstore.encrypted"];
export const ownFiles = (root: string): Map<string, string> => new Map(BY_SETTINGS.flatMap((d) => [...(scan(join(root, "/etc", d)) ?? [])].map(([p, line]): [string, string] => [`${d}/${p}`, line])));
/** What Settings changed there between `before` and now, taken as seen: the next pass tells what somebody else changed. */
export function takeOwn(root: string, before: ReadonlyMap<string, string>, state: EtcState): EtcState {
  const now = ownFiles(root), seen = { ...state.seen };
  for (const [p, line] of now) if (before.get(p) !== line) seen[p] = line;
  for (const p of before.keys()) if (!now.has(p)) delete seen[p];
  return { ...state, seen };
}

const WORD: Record<EtcWhat, string> = { added: "added", changed: "changed", removed: "removed", rights: "other rights or owner", account: "changed" };
/** One finding for a pass, or none: the first few by name. A name is whatever somebody called a file: plain characters only. */
export function etcFinding(d: { news: readonly EtcDiff[]; first: boolean }): { severity: "high" | "medium"; summary: string } | null {
  if (!d.news.length) return null;
  const plain = (p: string) => p.replace(/[^\x20-\x7e]/g, "?").slice(0, 80);
  const list = d.news.slice(0, 5).map((n) => `/etc/${plain(n.path)} (${WORD[n.what]})`).join(", ");
  const more = d.news.length > 5 ? ` and ${d.news.length - 5} more` : "";
  // Only files the device may write itself: worth a line, not an alarm.
  const mild = d.news.every((n) => ruleOf(n.path) !== null);
  return { severity: mild || d.first ? "medium" : "high", summary: `${d.first ? "the first look at /etc found" : "outside Settings,"} ${d.news.length} system file(s)${d.first ? " the image does not know" : ""}: ${list}${more}` };
}
