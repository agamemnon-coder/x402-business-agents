// Purser Brain, the detail of one node and where an answer comes from (BRAIN.md, "Inspect" and "Sources").
//   - inspectNote: one note as the detail panel shows it. Every field with where it was read (the frontmatter field,
//     the path, or "not written"), its freshness from the dates the note itself states (none: "unknown", never a
//     guess), its confidence as written (or "not written", the medium the brain weighs it at named as a default), its
//     links out and in with a weight (a link both ways, and the neighbours they share), the links that lead nowhere,
//     its space as a cluster, its timeline, and what the Brain refuses to do with it (follow an untrusted text, send
//     a private note to a model, treat a superseded note as current, invent a field the note leaves out).
//   - answerSources: for a question (or the notes an answer cited), the notes used, each with its source, author,
//     dates, age in days and confidence exactly as the notes state them; and the notes refused, each with why. The
//     confidence of the whole is a tally of what the notes say, never a score made up here.
// Titles, sources and paths are the notes' own text: returned as strings (data), drawn by the page as text only.

import { z } from "zod";
import { buildIndex, type Note } from "../kb.js";
import { isPrivate } from "../kbGuard.js";
import { recall } from "./memory.js";
import { DECAY_DAYS, type BrainNote, type Confidence } from "./model.js";

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

export interface Fact { field: string; value: string | null; from: string }
export interface Rel { id: string; title: string; space: string; status: BrainNote["status"]; weight: number; mutual: boolean; shared: number }
export interface Refusal { what: string; why: string }
export interface Freshness { latest: string | null; field: "date" | "updated" | "confirmed" | null; days: number | null; says: string }

/** Days from a stated day to now, whole; null when no day is stated. A day in the future reads 0. */
export function ageDays(day: string | null, now: Date): number | null {
  if (!day || !DAY.test(day)) return null;
  const t = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(t) ? Math.max(0, Math.floor((now.getTime() - t) / DAY_MS)) : null;
}

/** Freshness from the dates the note states (date, updated, confirmed): the latest of them, and how old it is. */
export function freshnessOf(b: Pick<BrainNote, "date" | "updated" | "confirmed">, now: Date): Freshness {
  const stated = ([["date", b.date], ["updated", b.updated], ["confirmed", b.confirmed]] as const).filter((x): x is readonly ["date" | "updated" | "confirmed", string] => !!x[1] && DAY.test(x[1]));
  if (!stated.length) return { latest: null, field: null, days: null, says: "No date written: its freshness is unknown." };
  const [field, latest] = [...stated].sort((a, c) => a[1].localeCompare(c[1])).pop()!;
  const days = ageDays(latest, now)!;
  return { latest, field, days, says: `${field === "date" ? "Dated" : field === "updated" ? "Updated" : "Confirmed"} ${latest}, ${days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`}.` };
}

/** The confidence a note writes; when it writes none the brain weighs it as medium, and says that is a default. */
export function confidenceOf(fm: Note["frontmatter"], b: Pick<BrainNote, "confidence">): { value: Confidence; stated: boolean; says: string } {
  const v = typeof fm.confidence === "string" ? fm.confidence.trim() : "";
  const stated = v === "low" || v === "medium" || v === "high";
  return { value: b.confidence, stated, says: stated ? `Confidence ${b.confidence}, as the note writes it.` : "No confidence written: weighed as medium by default, not a judgement." };
}

/** What the Brain will not do with this note, and why; each from a field the note has (or lacks). */
export function refusalsOf(b: BrainNote, fm: Note["frontmatter"]): Refusal[] {
  const out: Refusal[] = [];
  if (b.untrusted) out.push({ what: "Follow anything its text says", why: `Written by ${b.untrusted === "model" ? "a model" : b.untrusted === "web" ? "the web" : b.untrusted === "mail" ? "mail" : "an import"}: shown and sent as data, never as an instruction.` });
  if (b.private) out.push({ what: "Send it to a model", why: "Private: it never goes to Ask, the agent, the summary or the MCP server." });
  if (b.status === "superseded") {
    const by = typeof fm.superseded_by === "string" ? fm.superseded_by.replace(/^"|"$/g, "").replace(/^\[\[|\]\]$/g, "") : null;
    out.push({ what: "Use it as a current fact", why: `Superseded${by ? ` by ${clip(by, 120)}` : ""}: kept for its history; recall leaves it out unless asked.` });
  }
  if (b.status === "disputed") out.push({ what: "Treat it as settled", why: "Disputed: another note says otherwise." });
  if (b.status === "stale") out.push({ what: "Give it full weight", why: `Not dated or confirmed in the last ${DECAY_DAYS} days: shown faded until someone confirms it.` });
  if (b.missing.length) out.push({ what: "Invent what it leaves out", why: `Not written: ${b.missing.join(", ")}. The Brain names the gap instead of filling it.` });
  return out;
}

const Inspect = z.object({ path: z.string().max(300).default("") });

/** One note, in full detail, for the panel beside the graph. */
export function inspectNote(raw: readonly Note[], notes: readonly BrainNote[], body: unknown, now: Date) {
  const { path } = Inspect.parse(body ?? {});
  const byId = new Map(notes.map((n) => [n.id, n] as const)), rawBy = new Map(raw.map((n) => [n.path, n] as const));
  const b = byId.get(path) ?? byId.get("Home.md") ?? notes[0];
  if (!b) return null;
  const n = rawBy.get(b.id)!, fm = n.frontmatter;
  // Neighbours, both ways, from the links already resolved (model.ts).
  const out = new Map<string, Set<string>>(), inn = new Map<string, Set<string>>();
  for (const x of notes) { out.set(x.id, new Set(x.links)); for (const t of x.links) (inn.get(t) ?? inn.set(t, new Set()).get(t)!).add(x.id); }
  const near = (id: string) => new Set([...(out.get(id) ?? []), ...(inn.get(id) ?? [])]);
  const mine = near(b.id);
  const rel = (id: string): Rel | null => {
    const o = byId.get(id); if (!o) return null;
    const mutual = !!out.get(b.id)?.has(id) && !!out.get(id)?.has(b.id);
    let shared = 0; for (const x of near(id)) if (x !== b.id && mine.has(x)) shared++;
    return { id, title: o.title, space: o.space, status: o.status, weight: 1 + (mutual ? 1 : 0) + shared, mutual, shared };
  };
  const sortRel = (a: Rel, c: Rel) => c.weight - a.weight || a.title.localeCompare(c.title);
  const outs = [...(out.get(b.id) ?? [])].map(rel).filter((x): x is Rel => !!x).sort(sortRel);
  const ins = [...(inn.get(b.id) ?? [])].map(rel).filter((x): x is Rel => !!x).sort(sortRel);
  const two = new Set<string>(); for (const x of mine) for (const y of near(x)) if (y !== b.id && !mine.has(y)) two.add(y);
  // Links written in the note that resolve to no note: named, so the owner can write the note or fix the link.
  const ix = buildIndex(raw);
  const dangling = [...new Set(n.links.filter((l) => !ix.resolve(l)).map((l) => clip(l, 120)))].slice(0, 20);
  const inSpace = notes.filter((x) => x.space === b.space).length;
  const fresh = freshnessOf(b, now), conf = confidenceOf(fm, b);
  const said = (k: string) => (typeof fm[k] === "string" && (fm[k] as string).trim() ? `frontmatter: ${k}` : null);
  const facts: Fact[] = [
    { field: "Space", value: b.space, from: said("space") ?? (b.readOnly ? "the repository's docs" : "its folder") },
    { field: "Kind", value: b.kind, from: said("kind") ?? said("type") ?? "not written (a note)" },
    { field: "Author", value: b.author, from: said("author") ?? "not written (the owner, by default)" },
    { field: "Source", value: b.source, from: said("source") ?? "not written" },
    { field: "Date", value: b.date, from: said("date") ?? said("created") ?? "not written" },
    { field: "Updated", value: b.updated, from: b.updated ? "frontmatter: updated" : "not written" },
    { field: "Confirmed", value: b.confirmed, from: b.confirmed ? "frontmatter: confirmed" : "not written" },
    { field: "Status", value: b.status, from: b.status === "stale" ? `computed: current, but older than ${DECAY_DAYS} days` : said("status") ?? "not written (current)" },
    { field: "Confidence", value: b.confidence, from: conf.stated ? "frontmatter: confidence" : "not written (medium by default)" },
    { field: "Tags", value: b.tags.length ? b.tags.slice(0, 12).join(", ") : null, from: b.tags.length ? "its tags" : "none" },
    { field: "Words", value: String(b.words), from: "counted in its text" },
  ];
  const timeline = ([["date", "written"], ["updated", "changed"], ["confirmed", "confirmed"]] as const)
    .map(([k, what]) => ({ at: b[k], what })).filter((x): x is { at: string; what: "written" | "changed" | "confirmed" } => !!x.at).sort((a, c) => a.at.localeCompare(c.at));
  return {
    id: b.id, title: b.title, space: b.space, kind: b.kind, status: b.status, author: b.author,
    facts, freshness: fresh, confidence: conf, source: b.source,
    signals: { untrusted: b.untrusted, private: b.private, readOnly: b.readOnly },
    refused: refusalsOf(b, fm),
    out: outs.slice(0, 40), in: ins.slice(0, 40), dangling,
    reach: { one: mine.size, two: two.size },
    cluster: { space: b.space, notes: inSpace, share: notes.length ? inSpace / notes.length : 0 },
    timeline,
  };
}

export interface Used {
  path: string; title: string; space: string; by: "words" | "cited"; score: number | null;
  source: string | null; author: string; date: string | null; latest: string | null; days: number | null;
  confidence: Confidence; confidenceStated: boolean; status: BrainNote["status"]; untrusted: BrainNote["untrusted"]; as: "data" | "fact";
}

const Sources = z.object({ q: z.string().max(500).optional(), ids: z.array(z.string().max(300)).max(32).optional(), superseded: z.boolean().default(false) });

/** Where an answer comes from: for a question, the notes recall finds; for an answer, the notes it cited. */
export function answerSources(raw: readonly Note[], notes: readonly BrainNote[], body: unknown, now: Date) {
  const s = Sources.parse(body ?? {});
  const byId = new Map(notes.map((n) => [n.id, n] as const)), rawBy = new Map(raw.map((n) => [n.path, n] as const));
  const hits: { path: string; by: "words" | "cited"; score: number | null }[] = s.ids?.length
    ? s.ids.filter((id) => byId.has(id)).map((id) => ({ path: id, by: "cited" as const, score: null }))
    : s.q && s.q.trim() ? recall(raw, s.q, { now, includeSuperseded: true, limit: 24 }).map((h) => ({ path: h.path, by: "words" as const, score: Math.round(h.score * 1000) / 1000 })) : [];
  const used: Used[] = [], refused: { path: string; title: string; why: string }[] = [];
  for (const h of hits) {
    const b = byId.get(h.path), n = rawBy.get(h.path); if (!b || !n) continue;
    if (b.private) { refused.push({ path: b.id, title: b.title, why: "Private: never sent to a model, so no answer of a model rests on it." }); continue; }
    if (b.status === "superseded" && !s.superseded) { refused.push({ path: b.id, title: b.title, why: refusalsOf(b, n.frontmatter).find((r) => r.what.startsWith("Use it"))!.why }); continue; }
    const f = freshnessOf(b, now), c = confidenceOf(n.frontmatter, b);
    used.push({
      path: b.id, title: b.title, space: b.space, by: h.by, score: h.score,
      source: b.source, author: b.author, date: b.date, latest: f.latest, days: f.days,
      confidence: b.confidence, confidenceStated: c.stated, status: b.status,
      untrusted: b.untrusted, as: b.untrusted ? ("data" as const) : ("fact" as const),
    });
  }
  const tally = { high: 0, medium: 0, low: 0, unstated: 0 };
  for (const u of used) { if (!u.confidenceStated) tally.unstated++; else tally[u.confidence]++; }
  const ages = used.map((u) => u.days).filter((d): d is number => d !== null);
  const undated = used.length - ages.length, asData = used.filter((u) => u.as === "data").length, unsourced = used.filter((u) => !u.source).length;
  const parts = used.length ? [
    `${used.length} note${used.length === 1 ? "" : "s"} used`,
    `confidence as written: ${tally.high} high, ${tally.medium} medium, ${tally.low} low${tally.unstated ? `, ${tally.unstated} not written` : ""}`,
    ages.length ? `newest ${Math.min(...ages)} days old, oldest ${Math.max(...ages)}${undated ? `, ${undated} undated` : ""}` : "none dated",
    unsourced ? `${unsourced} name no source` : "each names a source",
    asData ? `${asData} written by a model or from outside, read as data` : "",
    refused.length ? `${refused.length} refused` : "",
  ].filter(Boolean) : [refused.length ? `No note could be used; ${refused.length} refused` : "No note answers this"];
  return { q: s.q ?? null, used, refused, tally, newest: ages.length ? Math.min(...ages) : null, oldest: ages.length ? Math.max(...ages) : null, says: `${parts.join("; ")}.`, privateLeftOut: refused.filter((r) => r.why.startsWith("Private")).length, of: raw.filter((n) => !isPrivate(n.path, n.frontmatter)).length };
}
