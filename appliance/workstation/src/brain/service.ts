// Purser Brain behind purser-desk: one service for the live desk (../live.ts) and the sample (../../branding/sample.ts),
// so the screenshots and the tests run the code the laptop runs. Reads only through the vault loader; writes only
// through ./memory.ts (the vault's checks, untrusted marks, signatures). Every request body is parsed with zod; a
// filter narrows the notes before any layout (space, status, author, a date range, words), as the view's panel asks.

import { z } from "zod";
import { buildIndex, loadVault, type Note } from "../kb.js";
import { mentionsOf, systemGraph } from "./system.js";
import type { Space } from "./embed.js";
import { spaceWorker, type SpaceDoc, type SpaceEngine } from "./spaceHost.js";
import { rankIndex } from "./rank.js";
import { isPrivate } from "../kbGuard.js";
import { health } from "./health.js";
import { command } from "./command.js";
import type { Flow } from "./flow.js";
import { answers, calendar, chord, restsOn, rhythm, stream } from "./answers.js";
import { layout, type Form, type GroupBy } from "./layout.js";
import { livingFile, sourced } from "./living.js";
import { nearDuplicates, related } from "./related.js";
import { commitBrainWrite, lineDiff, noteHistory, noteVersion, type GitRun } from "./history.js";
import { noteSignature } from "../noteSig.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { confirm, contradictions, digest, link, merge, recall, remember } from "./memory.js";
import { brainNotes, type BrainNote } from "./model.js";
import { answerSources, inspectNote } from "./inspect.js";

export const FORMS = ["wheel", "spheres", "clusters", "bars", "grid", "stream"] as const satisfies readonly Form[];
/** The answers the page draws as charts, each with its sentence where it has one. */
export const ANSWERS = ["stream", "rhythm", "calendar", "chord", "lifelines", "balance", "ranks"] as const;
const GROUP = z.enum(["space", "author", "status", "kind", "confidence"]);
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ViewBody = z.strictObject({
  form: z.enum(FORMS).default("wheel"),
  colour: GROUP.default("space"),
  group: GROUP.default("space"),
  size: z.enum(["links", "words", "equal"]).default("links"),
  time: z.enum(["month", "year", "week"]).default("month"),
  space: z.string().max(60).optional(),
  status: z.enum(["current", "superseded", "disputed", "stale"]).optional(),
  author: z.string().max(80).optional(),
  from: DAY.optional(),
  to: DAY.optional(),
  q: z.string().max(200).optional(),
  edges: z.boolean().default(true),
}).prefault({});
const Path = z.strictObject({ path: z.string().max(220).optional() }).prefault({});
const Recall = z.strictObject({ q: z.string().max(200).default(""), superseded: z.boolean().default(false) }).prefault({});
const Remember = z.strictObject({ title: z.string().min(1).max(200), body: z.string().min(1).max(100_000), space: z.string().max(60), source: z.string().max(300).optional(), confidence: z.enum(["low", "medium", "high"]).optional(), private: z.boolean().optional() });
const Link = z.strictObject({ from: z.string().max(220), to: z.string().max(220) });

/** At most this many links are sent with a view: the page draws them faint, and 10,000 notes stay light. */
export const EDGE_CAP = 6000;

export interface BrainServiceOptions { vault: string; docs: string | null; now: () => Date; sign?: { keyFile: string }; dryRun?: boolean; /** The vault's git (./history.ts): history read, the brain's writes committed. */ git?: GitRun; /** What builds the vector space: a worker thread (./spaceHost.ts) unless a test gives another. */ engine?: SpaceEngine }

export function brainService(o: BrainServiceOptions) {
  const load = (): Note[] => loadVault(o.vault, o.docs);
  let meaningCache: { key: string; value: ReturnType<typeof rankIndex> } | null = null;
  let spaceCache: { key: string; value: Space } | null = null;
  /** The build under way, so two asks for the same notes wait for one build. */
  let building: { key: string; value: Promise<Space> } | null = null;
  let engine: SpaceEngine | null = o.engine ?? null;
  const embedder = (): SpaceEngine => (engine ??= spaceWorker());
  /** The notes the vector space is built from (the view's filters; private notes never), and the key it is kept under. */
  const spaceDocs = (body: unknown) => {
    const f = ViewBody.parse(body ?? {});
    const raw = load(), notes = filtered(brainNotes(raw, o.now()), f, raw), keep = new Set(notes.map((n) => n.id));
    const docs: SpaceDoc[] = raw.filter((n) => keep.has(n.path) && !isPrivate(n.path, n.frontmatter)).map((n) => ({ id: n.path, text: `${n.title}\n${n.title}\n${n.body}` }));
    return { notes, docs, key: docs.map((d) => `${d.id}:${d.text.length}`).join("|") };
  };
  /** Search by question (./rank.ts) over the notes that may be searched this way (private ones left out), kept until they change. */
  const ranked = (raw: readonly Note[]) => {
    const open = raw.filter((n) => !isPrivate(n.path, n.frontmatter)), key = open.map((n) => `${n.path}:${n.body.length}`).join("|");
    if (meaningCache?.key !== key) meaningCache = { key, value: rankIndex(open.map((n) => ({ id: n.path, title: n.title, body: n.body }))) };
    return meaningCache.value;
  };
  /** The brain's own write committed to the vault's git, when it is a repository (./history.ts); never fails a write. */
  const commit = (path: string, action: string) => { if (o.git) { try { commitBrainWrite(o.git, path, action); } catch { /* history is a by-product */ } } };
  const filtered = (notes: BrainNote[], f: z.infer<typeof ViewBody>, raw: Note[]): BrainNote[] => {
    let ids: Set<string> | null = null;
    if (f.q && f.q.trim()) ids = new Set([...recall(raw, f.q, { now: o.now(), includeSuperseded: true, limit: 5000 }).map((h) => h.path), ...ranked(raw).query(f.q, 40).map((h) => h.id)]);
    return notes.filter((n) => (!f.space || n.space === f.space) && (!f.status || n.status === f.status) && (!f.author || n.author === f.author)
      && (!f.from || (n.date !== null && n.date >= f.from)) && (!f.to || (n.date !== null && n.date <= f.to)) && (!ids || ids.has(n.id)));
  };
  return {
    /** The brain's summary: counts, answers, contradictions waiting, today's digest. */
    read() {
      const raw = load(), notes = brainNotes(raw, o.now());
      const today = o.now().toISOString().slice(0, 10);
      const d = digest(notes, today);
      return {
        answers: answers(notes),
        contradictions: contradictions(notes, raw),
        digest: { day: d.day, learned: d.learned.map(brief), superseded: d.superseded.map(brief), waiting: d.waiting.map(brief) },
        forms: FORMS,
      };
    },
    view(body: unknown) {
      const f = ViewBody.parse(body ?? {});
      const raw = load();
      const all = brainNotes(raw, o.now());
      const notes = filtered(all, f, raw);
      const keep = new Set(notes.map((n) => n.id));
      const l = layout(notes, { form: f.form, colour: f.colour as GroupBy, group: f.group as GroupBy, size: f.size, time: f.time });
      const edges = f.edges ? notes.flatMap((n) => n.links.filter((t) => keep.has(t)).map((t) => [n.id, t] as const)).slice(0, EDGE_CAP) : [];
      return { ...l, edges, total: all.length, shown: notes.length, notes: Object.fromEntries(notes.map((n) => [n.id, brief(n)])) };
    },
    /** The whole OS as one graph beside the notes (the same filters as a view); `security` is the Security Center's read. */
    system(body: unknown, input: { security?: unknown; audit?: unknown }) {
      const f = ViewBody.parse(body ?? {});
      const raw = load();
      const notes = filtered(brainNotes(raw, o.now()), f, raw), keep = new Set(notes.map((n) => n.id));
      // What each note's text names: code in the repository, pages of the website (read locally; nothing leaves).
      const mentions = new Map(raw.filter((n) => keep.has(n.path)).map((n) => [n.path, mentionsOf(n.body)] as const).filter(([, m]) => m.length));
      return systemGraph(notes, { ...input, mentions }, o.now());
    },
    /** The brain's vector space (./embed.ts): every note embedded here, placed in 3-D, clustered, with its neighbours. Kept until the notes change. */
    async space(body: unknown) {
      const { notes, docs, key } = spaceDocs(body);
      let s: Space;
      if (spaceCache?.key === key) s = spaceCache.value;
      else {
        // Built in the worker (./spaceHost.ts): the desk's thread answers every other app meanwhile.
        let b = building;
        if (b?.key !== key) {
          const mine = { key, value: embedder().space(docs) };
          building = b = mine;
          void mine.value.then((v) => { spaceCache = { key, value: v }; }, () => undefined).finally(() => { if (building === mine) building = null; });
        }
        s = await b.value;
      }
      const byId = new Map(notes.map((n) => [n.id, n]));
      return { ...s, notes: Object.fromEntries(s.points.map((p) => { const n = byId.get(p.id)!; return [p.id, { title: n.title, space: n.space, date: n.date, status: n.status, untrusted: n.untrusted }]; })) };
    },
    /** One note in full detail (./inspect.ts): each field with where it was read, freshness, links both ways, refusals. */
    inspect(body: unknown) {
      const raw = load();
      return inspectNote(raw, brainNotes(raw, o.now()), body, o.now());
    },
    /** Where an answer comes from (./inspect.ts): the notes used, as they state themselves, and the notes refused. */
    sources(body: unknown) {
      const raw = load();
      return answerSources(raw, brainNotes(raw, o.now()), body, o.now());
    },
    /** The notes closest in meaning to one note, by the same embeddings. */
    async closest(body: unknown) {
      const { path } = z.object({ path: z.string().max(300) }).parse(body ?? {});
      const raw = load().filter((n) => !isPrivate(n.path, n.frontmatter));
      if (!raw.some((n) => n.path === path)) return [];
      // Every note embedded again, so in the worker as well.
      return embedder().closest(raw.map((n) => ({ id: n.path, text: `${n.title}\n${n.title}\n${n.body}` })), path, 8);
    },
    /** The space built once in the worker after the desk starts, so the command centre's count comes soon; never fails. */
    warm(): void {
      this.space({}).catch(() => undefined);
    },
    /** Where the OS is weak and what nothing reaches (./health.ts), on the same graph as `system`. */
    health(body: unknown, input: { security?: unknown; audit?: unknown; tracker?: unknown }) {
      const f = ViewBody.parse(body ?? {});
      const raw = load();
      const notes = filtered(brainNotes(raw, o.now()), f, raw), keep = new Set(notes.map((n) => n.id));
      const mentions = new Map(raw.filter((n) => keep.has(n.path)).map((n) => [n.path, mentionsOf(n.body)] as const).filter(([, m]) => m.length));
      return health(systemGraph(notes, { security: input.security, audit: input.audit, mentions }, o.now()), notes, input);
    },
    /**
     * How many subjects the vector space found, or null while it is not built for the notes as they are now. Building it
     * (embeddings, k-means, neighbours) takes seconds over a large vault and holds the desk's one thread, so this never
     * builds it: the count comes from the last build (space() above, in the worker; warm() after the desk starts), and the
     * command centre says so until then.
     */
    clusters(): number | null {
      const { key } = spaceDocs({});
      return spaceCache?.key === key ? spaceCache.value.clusters.length : null;
    },
    /** The command centre (./command.ts): weak spots, agents, gates, the vector space and the notes as one posture. */
    command(input: { security?: unknown; audit?: unknown; tracker?: unknown; flow: Flow; clusters: number | null }) {
      const raw = load(), notes = brainNotes(raw, o.now());
      const mentions = new Map(raw.map((n) => [n.path, mentionsOf(n.body)] as const).filter(([, m]) => m.length));
      const h = health(systemGraph(notes, { security: input.security, audit: input.audit, mentions }, o.now()), notes, input);
      return command({ health: h, flow: input.flow, notes, contradictions: contradictions(notes, raw).length, clusters: input.clusters, now: o.now(), tracker: input.tracker });
    },
    /** One answer as a chart's data (the same filters as a view): stream, rhythm, calendar, chord, lifelines, balance, ranks. */
    answer(body: unknown) {
      const { kind, ...rest } = z.object({ kind: z.enum(ANSWERS) }).passthrough().parse(body ?? {});
      const f = ViewBody.parse(rest);
      const raw = load();
      const notes = filtered(brainNotes(raw, o.now()), f, raw);
      const a = answers(notes);
      switch (kind) {
        case "stream": return { kind, ...stream(notes, f.time) };
        case "rhythm": return { kind, ...rhythm(notes) };
        case "calendar": return { kind, ...calendar(notes) };
        case "chord": return { kind, ...chord(notes) };
        case "lifelines": return { kind, lifelines: a.lifelines, sentence: a.lifelines.length ? `${[...a.lifelines].sort((x, y) => y.months - x.months)[0]!.space} has lived longest, ${[...a.lifelines].sort((x, y) => y.months - x.months)[0]!.months} months.` : "No dated notes yet." };
        case "balance": return { kind, balance: a.balance, sentence: a.balance.length ? `${a.balance[0]!.space} holds ${Math.round(a.balance[0]!.share * 100)}% of the notes.` : "No notes yet." };
        case "ranks": return { kind, ranks: a.ranks, sentence: a.ranks.length && a.ranks[0]!.links ? `${a.ranks[0]!.title} is the most linked, ${a.ranks[0]!.links} links.` : "No links yet." };
      }
    },
    living(body: unknown) {
      const { path } = Path.parse(body ?? {});
      const raw = load();
      const ix = buildIndex(raw);
      const n = (path && ix.notes.get(path)) || ix.notes.get("Home.md") || [...ix.notes.values()][0];
      if (!n) return { path: null, lines: [], sourced: 0 };
      const lines = livingFile(n);
      // Whether the note is as Purser last wrote it (X-591-033): a change outside Purser reads "invalid".
      let signature: "valid" | "invalid" | "unsigned" | "read-only" = "read-only";
      if (!n.readOnly) { try { signature = o.sign ? noteSignature(o.sign.keyFile, o.vault, n.path, readFileSync(join(o.vault, n.path), "utf8")) : "unsigned"; } catch { signature = "invalid"; } }
      const versions = o.git && !n.readOnly ? noteHistory(o.git, n.path, 20) : [];
      const rests = restsOn(brainNotes(raw, o.now()), n.path, 3, 60);
      return { path: n.path, title: n.title, lines, sourced: sourced(lines), backlinks: ix.backlinks(n.path), signature, related: related(raw, n.path, { limit: 5 }), versions, rests_on: rests };
    },
    recall(body: unknown) {
      const r = Recall.parse(body ?? {});
      if (!r.q.trim()) return [];
      const raw = load(), words = recall(raw, r.q, { now: o.now(), includeSuperseded: r.superseded });
      // By meaning as well (./embed.ts): a question in plain words finds the notes that answer it even when it does
      // not share their exact words. Private notes are left out, as in the space; the word hits keep their place first.
      const seen = new Set(words.map((w) => w.path)), brain = new Map(brainNotes(raw, o.now()).map((b) => [b.id, b])), byPath = new Map(raw.map((n) => [n.path, n]));
      const meant = ranked(raw).query(r.q, 12).filter((m) => !seen.has(m.id)).map((m) => ({ m, b: brain.get(m.id)!, n: byPath.get(m.id)! })).filter((x) => x.b && x.n && (r.superseded || x.b.status !== "superseded"))
        .map(({ m, b, n }) => ({ path: m.id, title: b.title, snippet: n.body.replace(/\s+/g, " ").slice(0, 180), score: m.score, status: b.status, confidence: b.confidence, untrusted: b.untrusted, date: b.date, source: b.source, space: b.space, by: "meaning" as const }));
      return [...words.map((w) => ({ ...w, by: "words" as const })), ...meant].slice(0, 20);
    },
    remember(body: unknown) {
      const f = Remember.parse(body);
      if (o.dryRun) return { ok: true as const, path: `${f.space}/(sample).md`, action: "created" as const, sample: true };
      const r = remember(o.vault, { ...f, author: "owner" }, o.now(), o.sign);
      if (r.ok && r.action !== "deduplicated") { commit(r.path, "remember"); if (r.supersedes) commit(r.supersedes, "supersede"); }
      return r;
    },
    link(body: unknown) {
      const l = Link.parse(body);
      if (o.dryRun) return { ok: true as const, sample: true };
      const r = link(o.vault, l.from, l.to, o.now(), o.sign);
      if (r.ok && !("already" in r && r.already)) commit(l.from, "link");
      return r;
    },
    /** X-591-029: near-duplicate notes, suggested for the owner to merge (nothing merges by itself). */
    duplicates() {
      return nearDuplicates(load().filter((n) => !n.path.startsWith("repo/")));
    },
    merge(body: unknown) {
      const m = z.strictObject({ keep: z.string().max(220), drop: z.string().max(220) }).parse(body);
      if (o.dryRun) return { ok: true as const, sample: true };
      const r = merge(o.vault, m.keep, m.drop, o.now(), { by: "owner", sign: o.sign });
      if (r.ok) commit(m.drop, "merge");
      return r;
    },
    confirm(body: unknown) {
      const { path } = z.strictObject({ path: z.string().max(220) }).parse(body);
      if (o.dryRun) return { ok: true as const, sample: true };
      const r = confirm(o.vault, path, o.now(), o.sign);
      if (r.ok) commit(path, "confirm");
      return r;
    },
    /** One version of a note (from the vault's git) and what changed from it to the note as it is now. */
    version(body: unknown) {
      const { path, commit: c } = z.strictObject({ path: z.string().max(220), commit: z.string().max(64) }).parse(body);
      if (!o.git) return { path, text: null, diff: [] };
      const old = noteVersion(o.git, path, c);
      let now = "";
      try { now = readFileSync(join(o.vault, path), "utf8"); } catch { /* deleted since */ }
      return { path, commit: c, text: old, diff: old === null ? [] : lineDiff(old, now) };
    },
  };
}

/** What a view shows of a note: never its text (the living file reads it on demand). */
export function brief(n: BrainNote) {
  return { id: n.id, title: n.title, space: n.space, date: n.date, author: n.author, status: n.status, confidence: n.confidence, untrusted: n.untrusted, private: n.private, links: n.links.length, backlinks: n.backlinks };
}
