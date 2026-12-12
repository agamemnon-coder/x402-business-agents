// Purser Brain: the vault's notes as the brain reads them (X-591-011, X-591-027). The vault stays plain Markdown that
// Obsidian opens (./../kb.ts); the brain adds what every view and answer needs, read from the note itself:
//   - space:      the frontmatter's `space`, else the note's top folder; the vault's root is "Inbox", the repository's
//                 read-only docs are "Docs";
//   - date:       `date`, else `created` (YYYY-MM-DD); null when the note has neither;
//   - author:     `author` ("owner", "agent:<name>", "import"), "owner" when not written;
//   - status:     `status` (current, superseded, disputed); a current note whose date is older than DECAY_DAYS and that
//                 no one confirmed (`confirmed: YYYY-MM-DD`) since reads "stale": shown faded until re-checked (X-591-030);
//   - confidence: low, medium or high (medium when not written);
//   - untrusted:  what wrote it when not the owner (a model, the web, mail, an import: ./../kbGuard.ts), so it is shown
//                 and sent as data, never as an instruction;
//   - private:    `private: yes`, `personal_data: yes` or under Private/ (../kbGuard.ts isPrivate); such a note never
//                 goes to a model (Ask, the summary, the MCP server).
// Links are resolved once, both ways, in time linear in the vault (Index.graph() counts degrees per node; here a map).

import { buildIndex, DOCS_PREFIX, NOTE_FIELDS, type Note } from "../kb.js";
import { isPrivate, untrustedSource, type UntrustedSource } from "../kbGuard.js";

export const DECAY_DAYS = 365;
export type Status = "current" | "superseded" | "disputed" | "stale";
export type Confidence = "low" | "medium" | "high";

export interface BrainNote {
  id: string;
  title: string;
  space: string;
  date: string | null;
  /** When it last changed status (superseded, linked, confirmed): `updated`. */
  updated: string | null;
  /** When the owner last confirmed it still holds: `confirmed`. */
  confirmed: string | null;
  author: string;
  kind: string;
  status: Status;
  confidence: Confidence;
  source: string | null;
  tags: string[];
  links: string[];
  backlinks: number;
  words: number;
  untrusted: UntrustedSource | null;
  private: boolean;
  readOnly: boolean;
  /**
   * The note's fields (kb.ts NOTE_FIELDS: source, date, author, confidence, status) it leaves out or writes in another
   * form (X-591-027): a note typed by hand, or changed outside Purser, is read anyway, with what it lacks named, so the
   * owner can complete it; the repository's read-only docs are not asked for them (empty).
   */
  missing: string[];
}

/** Which NOTE_FIELDS a note leaves out or has in another form. */
export function missingFields(fm: Note["frontmatter"]): string[] {
  return Object.entries(NOTE_FIELDS).filter(([k, form]) => { const v = fm[k]; return typeof v !== "string" || !form.test(v.trim()); }).map(([k]) => k);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const str = (v: string | string[] | undefined): string | null => (typeof v === "string" && v.trim() ? v.trim() : null);

export function spaceOf(n: Note): string {
  const fm = str(n.frontmatter.space);
  if (fm) return fm.slice(0, 60);
  if (n.path.startsWith(DOCS_PREFIX)) return "Docs";
  const parts = n.path.split("/");
  return parts.length > 1 ? parts[0]!.slice(0, 60) : "Inbox";
}

export function brainNotes(notes: readonly Note[], now: Date): BrainNote[] {
  const ix = buildIndex(notes);
  const out = new Map<string, Set<string>>();
  const back = new Map<string, number>();
  for (const n of notes) {
    const to = new Set<string>();
    for (const l of n.links) { const r = ix.resolve(l); if (r && r !== n.path) to.add(r); }
    out.set(n.path, to);
    for (const r of to) back.set(r, (back.get(r) ?? 0) + 1);
  }
  const staleBefore = new Date(now.getTime() - DECAY_DAYS * 86_400_000).toISOString().slice(0, 10);
  return notes.map((n): BrainNote => {
    const fm = n.frontmatter;
    const date = [str(fm.date), str(fm.created)].find((d) => d !== null && DAY.test(d)) ?? null;
    const confirmed = str(fm.confirmed);
    const written = str(fm.status);
    let status: Status = written === "superseded" || written === "disputed" ? written : "current";
    const lastSeen = [date, confirmed && DAY.test(confirmed) ? confirmed : null].filter(Boolean).sort().pop() ?? null;
    if (status === "current" && !n.readOnly && lastSeen !== null && lastSeen < staleBefore) status = "stale";
    const conf = str(fm.confidence);
    return {
      id: n.path,
      title: n.title,
      space: spaceOf(n),
      date,
      updated: str(fm.updated) && DAY.test(str(fm.updated)!) ? str(fm.updated) : null,
      confirmed: confirmed && DAY.test(confirmed) ? confirmed : null,
      author: (str(fm.author) ?? "owner").slice(0, 80),
      kind: (str(fm.kind) ?? str(fm.type) ?? "note").slice(0, 40),
      status,
      confidence: conf === "low" || conf === "high" ? conf : "medium",
      source: str(fm.source)?.slice(0, 300) ?? null,
      tags: n.tags,
      links: [...out.get(n.path)!].sort(),
      backlinks: back.get(n.path) ?? 0,
      words: n.body.split(/\s+/).filter(Boolean).length,
      untrusted: untrustedSource(fm),
      private: isPrivate(n.path, fm),
      readOnly: n.readOnly,
      missing: n.readOnly ? [] : missingFields(fm),
    };
  });
}
