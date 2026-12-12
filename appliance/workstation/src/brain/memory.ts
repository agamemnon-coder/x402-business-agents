// Purser Brain's memory: how agents and the owner write to the vault and read from it (X-591-013, X-591-028,
// X-591-030, X-591-031). Every write goes through the vault's own checks (../kb.ts writeNote: a path inside the vault,
// no hidden folder, no key or undeclared personal data, the fields in their forms), and an agent's note is written
// marked untrusted (../kbGuard.ts), so it is shown and sent as data, never as an instruction.
//   remember        one note per fact: the same fact again (same title and space, same text once spaces and case are
//                   set aside) is no second note; a changed fact is a new note that supersedes the old one, both
//                   linked, the old one kept (status: superseded) so nothing is silently overwritten; an agent only
//                   ever supersedes a note it wrote itself, never the owner's;
//   recall          search weighted by confidence and recency; superseded notes only when asked; a private note never
//                   when the reader is a model;
//   link, confirm   a link written as Markdown; a confirmed note is current again (no longer stale);
//   contradictions  current notes of one space that claim different things about one subject (`subject`, `claim`);
//   digest          the day's notes: learned, superseded, and what waits on the owner (a model's note, a dispute).

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildIndex, loadVault, parseFrontmatter, search, wikilinks, writeNote, writeUntrustedNote, type Note } from "../kb.js";
import { brainNotes, type BrainNote, type Confidence } from "./model.js";
import { isPrivate } from "../kbGuard.js";

export interface Fact {
  title: string;
  body: string;
  space: string;
  /** "owner", "import" or "agent:<name>": an agent's fact is written untrusted. */
  author: string;
  source?: string;
  confidence?: Confidence;
  private?: boolean;
  subject?: string;
  claim?: string;
}
export type Written = { ok: true; path: string; action: "created" | "deduplicated" | "superseded"; supersedes?: string } | { ok: false; reason: string };
type Sign = { keyFile: string } | undefined;

const SPACE = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,59}$/;
const day = (d: Date) => d.toISOString().slice(0, 10);
export const slug = (t: string) => t.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "note";
export const contentSha = (body: string) => createHash("sha256").update(body.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");
/** A frontmatter value on one line, quoted when YAML would read it otherwise. */
const yaml = (v: string) => (/^[A-Za-z0-9 ._@/+:-]*$/.test(v) && !v.includes(": ") && !/^\s|\s$/.test(v) && v !== "" ? v : JSON.stringify(v));
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim().slice(0, 300);

/** The note's text with these frontmatter keys set (others kept, in their order). */
export function setFrontmatter(text: string, set: Record<string, string>): string {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text);
  const lines = m ? m[1]!.split(/\r?\n/) : [];
  const body = m ? text.slice(m[0].length) : text;
  const keys = new Set(Object.keys(set));
  const kept = lines.filter((l) => { const k = /^([A-Za-z0-9_-]{1,40}):/.exec(l)?.[1]; return !k || !keys.has(k); });
  return `---\n${[...kept, ...Object.entries(set).map(([k, v]) => `${k}: ${v}`)].join("\n")}\n---\n${body}`;
}

const write = (vault: string, path: string, text: string, untrusted: boolean, sign: Sign) =>
  untrusted ? writeUntrustedNote(vault, path, text, "model", sign) : writeNote(vault, path, text, sign);

export function remember(vault: string, f: Fact, now: Date, sign?: Sign): Written {
  if (!SPACE.test(f.space)) return { ok: false, reason: "a space is a folder name: letters, digits, spaces, - and _" };
  if (!f.title.trim() || !f.body.trim()) return { ok: false, reason: "a fact has a title and a text" };
  const untrusted = f.author.startsWith("agent:");
  const notes = loadSpace(vault, f.space);
  const same = notes.filter((n) => n.title.trim().toLowerCase() === f.title.trim().toLowerCase() && n.frontmatter.status !== "superseded");
  const sha = contentSha(f.body);
  const dup = same.find((n) => n.frontmatter.content_sha256 === sha);
  if (dup) return { ok: true, path: dup.path, action: "deduplicated" };
  const base = `${f.space}/${slug(f.title)}`;
  let path = same.length ? `${base}-${day(now)}.md` : `${base}.md`;
  for (let i = 2; notes.some((n) => n.path === path) && i < 100; i++) path = `${base}-${day(now)}-${i}.md`;
  const newest = same.sort((a, b) => String(b.frontmatter.date ?? "").localeCompare(String(a.frontmatter.date ?? "")))[0];
  // An agent supersedes only its own notes: a fact of the owner's (or another writer's) stays current beside it, and the
  // owner decides (a contradiction when both claim, ./memory.ts contradictions). A model cannot retire what a person wrote.
  const old = newest && (!untrusted || String(newest.frontmatter.author ?? "owner") === f.author) ? newest : undefined;
  const fm: Record<string, string> = {
    title: yaml(oneLine(f.title)), space: yaml(f.space), date: day(now), author: yaml(oneLine(f.author)),
    confidence: f.confidence ?? "medium", status: "current", content_sha256: sha,
    ...(f.source ? { source: yaml(oneLine(f.source)) } : {}),
    ...(f.private ? { private: "true" } : {}),
    ...(f.subject ? { subject: yaml(oneLine(f.subject)) } : {}),
    ...(f.claim ? { claim: yaml(oneLine(f.claim)) } : {}),
  };
  const ref = (p: string) => p.split("/").pop()!.replace(/\.md$/, "");
  const body = `${f.body.trim()}\n${old ? `\nSupersedes [[${ref(old.path)}]].\n` : ""}`;
  const w = write(vault, path, setFrontmatter(body, fm), untrusted, sign);
  if (!w.ok) return w;
  if (!old) return { ok: true, path, action: "created" };
  const oldText = readFileSync(join(vault, old.path), "utf8");
  const marked = `${setFrontmatter(oldText, { status: "superseded", superseded_by: JSON.stringify(`[[${ref(path)}]]`), updated: day(now) }).trimEnd()}\n\nSuperseded by [[${ref(path)}]].\n`;
  const o = writeNote(vault, old.path, marked, sign);
  if (!o.ok) return o;
  return { ok: true, path, action: "superseded", supersedes: old.path };
}

/** Only this space's folder, read through the vault loader (hidden folders and non-.md names are never read). */
function loadSpace(vault: string, space: string): Note[] {
  return loadVault(join(vault, space), null).map((n) => ({ ...n, path: `${space}/${n.path}` }));
}

export function link(vault: string, from: string, to: string, now = new Date(), sign?: Sign): { ok: true; already?: true } | { ok: false; reason: string } {
  let text: string;
  try { text = readFileSync(join(vault, from), "utf8"); } catch { return { ok: false, reason: `no note ${from}` }; }
  const all = loadVault(vault, null);
  if (!all.some((n) => n.path === to)) return { ok: false, reason: `no note ${to}` };
  const ix = buildIndex(all);
  const { body } = parseFrontmatter(text);
  if (wikilinks(body).some((l) => ix.resolve(l) === to)) return { ok: true, already: true };
  const target = to.replace(/\.md$/, "");
  const withLink = /\n## Links\n/.test(text) ? text.replace(/\n## Links\n/, `\n## Links\n- [[${target}]]\n`) : `${text.trimEnd()}\n\n## Links\n- [[${target}]]\n`;
  const w = writeNote(vault, from, setFrontmatter(withLink, { updated: day(now) }), sign);
  return w.ok ? { ok: true } : w;
}

/**
 * The owner merges a near-duplicate into the note kept (X-591-029): `drop` is marked superseded by `keep`, with a line
 * saying so; nothing is deleted (the vault's git keeps both), and `keep` is not changed. Refused: the same note twice, a
 * note that is not there, one already superseded, and `by` an agent merging a note it did not write (an agent never
 * retires what a person wrote; the owner's click is the only way).
 */
export function merge(vault: string, keep: string, drop: string, now: Date, o: { by?: string; sign?: Sign } = {}): { ok: true } | { ok: false; reason: string } {
  if (keep === drop) return { ok: false, reason: "a note is not merged into itself" };
  let keepText: string, dropText: string;
  try { keepText = readFileSync(join(vault, keep), "utf8"); } catch { return { ok: false, reason: `no note ${keep}` }; }
  try { dropText = readFileSync(join(vault, drop), "utf8"); } catch { return { ok: false, reason: `no note ${drop}` }; }
  const kf = parseFrontmatter(keepText).data, df = parseFrontmatter(dropText).data;
  if (kf.status === "superseded" || df.status === "superseded") return { ok: false, reason: "a superseded note is not merged" };
  const by = o.by ?? "owner";
  if (by.startsWith("agent:") && String(df.author ?? "owner") !== by) return { ok: false, reason: "an agent merges only notes it wrote; the owner merges the rest" };
  const ref = keep.split("/").pop()!.replace(/\.md$/, "");
  const marked = `${setFrontmatter(dropText, { status: "superseded", superseded_by: JSON.stringify(`[[${ref}]]`), merged_into: JSON.stringify(`[[${ref}]]`), updated: day(now) }).trimEnd()}\n\nMerged into [[${ref}]] (a near-duplicate).\n`;
  return writeNote(vault, drop, marked, o.sign);
}

export function confirm(vault: string, path: string, now: Date, sign?: Sign): { ok: true } | { ok: false; reason: string } {
  let text: string;
  try { text = readFileSync(join(vault, path), "utf8"); } catch { return { ok: false, reason: `no note ${path}` }; }
  return writeNote(vault, path, setFrontmatter(text, { confirmed: day(now), updated: day(now) }), sign);
}

export interface Recalled { path: string; title: string; score: number; snippet: string; status: BrainNote["status"]; confidence: Confidence; untrusted: BrainNote["untrusted"]; date: string | null; source: string | null; space: string }

export function recall(notes: readonly Note[], q: string, o: { now: Date; forModel?: boolean; includeSuperseded?: boolean; limit?: number }): Recalled[] {
  const usable = notes.filter((n) => !(o.forModel && isPrivate(n.path, n.frontmatter)));
  const brain = new Map(brainNotes(usable, o.now).map((b) => [b.id, b]));
  const w = { high: 1.3, medium: 1, low: 0.7 } as const;
  return search(buildIndex(usable), q, 200)
    .map((h) => ({ h, b: brain.get(h.path)! }))
    .filter(({ b }) => o.includeSuperseded || b.status !== "superseded")
    .map(({ h, b }) => {
      const age = b.date ? Math.max(0, (o.now.getTime() - Date.parse(`${b.date}T00:00:00Z`)) / 86_400_000) : 365;
      return { path: h.path, title: h.title, snippet: h.snippet, score: h.score * w[b.confidence] / (1 + age / 180), status: b.status, confidence: b.confidence, untrusted: b.untrusted, date: b.date, source: b.source, space: b.space };
    })
    .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
    .slice(0, o.limit ?? 20);
}

export function contradictions(brain: readonly BrainNote[], raw: readonly Note[]): { space: string; subject: string; claims: { path: string; claim: string }[] }[] {
  const fm = new Map(raw.map((n) => [n.path, n.frontmatter]));
  const groups = new Map<string, { space: string; subject: string; claims: { path: string; claim: string }[] }>();
  for (const b of brain) {
    if (b.status === "superseded") continue;
    const f = fm.get(b.id); const subject = typeof f?.subject === "string" ? f.subject.trim().toLowerCase() : ""; const claim = typeof f?.claim === "string" ? f.claim.trim() : "";
    if (!subject || !claim) continue;
    const key = `${b.space}\u0000${subject}`;
    const g = groups.get(key) ?? { space: b.space, subject, claims: [] };
    g.claims.push({ path: b.id, claim });
    groups.set(key, g);
  }
  return [...groups.values()]
    .filter((g) => new Set(g.claims.map((c) => c.claim.toLowerCase())).size > 1)
    .map((g) => ({ ...g, claims: g.claims.sort((a, b) => a.path.localeCompare(b.path)) }))
    .sort((a, b) => a.space.localeCompare(b.space) || a.subject.localeCompare(b.subject));
}

export function digest(brain: readonly BrainNote[], d: string): { day: string; learned: BrainNote[]; superseded: BrainNote[]; waiting: BrainNote[]; incomplete: BrainNote[] } {
  return {
    day: d,
    // X-591-027: current notes that leave out a field (source, date, author, confidence, status), for the owner to complete.
    incomplete: brain.filter((b) => b.missing.length > 0 && b.status !== "superseded"),
    learned: brain.filter((b) => b.date === d && b.status !== "superseded"),
    superseded: brain.filter((b) => b.status === "superseded" && b.updated === d),
    waiting: brain.filter((b) => (b.status === "disputed" || (b.untrusted !== null && b.confirmed === null && b.status !== "superseded")) && (b.date === d || b.updated === d)),
  };
}
