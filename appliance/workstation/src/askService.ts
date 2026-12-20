/**
 * The desk's calls for Ask Purser's second generation and Local AI's model manager (./askLocal.ts, ./askHistory.ts,
 * ./localModels.ts): ask.send starts an answer and returns at once; ask.poll reads it as it streams; ask.history and
 * ask.forget read and delete the conversations kept on this machine; ai.models, ai.verify and ai.bench are the model
 * manager. Everything the machine touches comes in through `AskDeps`, so the routing rule is tested without a network.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { AskRequest, assertRemoteAllowed, buildLocalMessages, parseModelAnswer, privacyOf, routeAsk, type LocalNote, type ParsedAnswer, type Route } from "./askLocal.js";
import { historyStore, type Conversation } from "./askHistory.js";
import { admit, benchmark, inventory, memInfo, modelRecords, verifyAndRecord, BENCH_PROMPT } from "./localModels.js";
import { ModelId, byId, type Model } from "./llm.js";
import type { Role } from "./config.js";
import type { Reply } from "./desk.js";

export interface AskDeps {
  role: () => Role;
  now: () => Date;
  /** The notes recalled for a question: each with whether it is private (it then may go only to Local AI). */
  recall: (q: string) => (LocalNote & { private: boolean })[];
  state: () => Promise<unknown>;
  claude: { ready: () => boolean; model: () => string; answer: (question: string, notes: readonly LocalNote[]) => Promise<{ ok: boolean; text: string }> };
  local: { model: () => Model | null; dir: string; stream: (messages: ReturnType<typeof buildLocalMessages>, onText: (s: string) => void) => Promise<{ tokens: number | null; perSecond: number | null }>; chat: (prompt: string) => Promise<{ tokens: number | null; perSecond: number | null }>; running: (id: string) => boolean; meminfo: () => string };
  budget: () => { ok: true } | { ok: false; reason: string };
  history: ReturnType<typeof historyStore>;
  records: ReturnType<typeof modelRecords>;
}

interface Job { id: string; at: number; text: string; done: boolean; error: string | null; route: Route; answer: (ParsedAnswer & { engine: string; model: string; perSecond: number | null }) | null; conversation: string | null }

const ok = (data?: unknown, message?: string): Reply => ({ ok: true, data, message });
const no = (code: string, message: string): Reply => ({ ok: false, code, message: message.slice(0, 200) });
const Poll = z.strictObject({ stream: z.string().regex(/^s-[0-9a-f]{12}$/), from: z.number().int().min(0).max(1 << 20).default(0) });
const Forget = z.strictObject({ id: z.union([z.literal("all"), z.string().regex(/^c-[0-9a-f]{12}$/)]) });
const Pick = z.strictObject({ model: ModelId });

export function askCalls(d: AskDeps) {
  const jobs = new Map<string, Job>();
  const sweep = () => { const t = Date.now(); for (const [k, j] of jobs) if (t - j.at > 10 * 60_000) jobs.delete(k); };
  const localReady = () => { const m = d.local.model(); if (!m) return { ok: false as const, why: "no local model is armed" }; const a = admit(m, d.local.dir, d.records.load()); return a.ok ? { ok: true as const, m } : { ok: false as const, why: a.why }; };

  /** Decide where a question goes; exported through the handlers' result for the page to show. */
  const plan = (r: AskRequest) => {
    const recalled = d.recall(r.question);
    const privacy = privacyOf(r.question, { stayLocal: r.stayLocal, privateNotes: recalled.filter((n) => n.private).map((n) => n.id) });
    const lr = localReady();
    const route = routeAsk({ request: r, privacy, localReady: lr.ok, claudeReady: d.claude.ready() });
    // A private question with a local model that is here but not admitted says why (its hash, or never verified).
    if (route.engine === null && privacy.private && !lr.ok && d.local.model()) return { recalled, privacy, route: { ...route, why: `${route.why} (${lr.why})` }, model: null };
    return { recalled, privacy, route, model: lr.ok ? lr.m : null };
  };

  const run = async (job: Job, r: AskRequest, p: ReturnType<typeof plan>) => {
    const conv = r.conversation ? d.history.load().conversations.find((c) => c.id === r.conversation) : undefined;
    try {
      let model: string, perSecond: number | null = null;
      if (p.route.engine === "local") {
        const m = p.model!; model = m.name;
        // Local AI reads private notes too: they never leave this machine.
        const notes = p.recalled.slice(0, 6);
        const out = await d.local.stream(buildLocalMessages({ question: r.question, notes, state: await d.state(), history: (conv?.turns ?? []).map((t) => ({ q: t.q, a: t.a })) }), (s) => { job.text = s.slice(0, 8000); });
        perSecond = out.perSecond;
        job.answer = { ...parseModelAnswer(job.text, { sent: notes, role: d.role() }), engine: "local", model, perSecond };
      } else {
        assertRemoteAllowed(p.route, p.privacy);
        const notes = p.recalled.filter((n) => !n.private).slice(0, 6);
        model = d.claude.model();
        const a = await d.claude.answer(r.question, notes);
        if (!a.ok) throw new Error(a.text);
        job.answer = { ...parseModelAnswer(a.text, { sent: notes, role: d.role() }), engine: "claude", model, perSecond };
      }
      const a = job.answer;
      job.text = a.text;
      try { job.conversation = d.history.append(r.conversation, { at: d.now().toISOString(), q: r.question, a: a.text, engine: a.engine as "claude" | "local", model: a.model.slice(0, 100), private: p.privacy.private, citations: a.citations.slice(0, 20), proposals: a.proposals, flagged: a.flagged.slice(0, 10) }).id; } catch (e) { a.flagged.push(`not kept in the history: ${(e as Error).message.slice(0, 120)}`); }
    } catch (e) { job.error = (e as Error).message.slice(0, 200); }
    job.done = true;
  };

  const summary = (c: Conversation) => ({ id: c.id, title: c.title, at: c.at, turns: c.turns.length, private: c.turns.some((t) => t.private), engines: [...new Set(c.turns.map((t) => t.engine))] });

  return {
    "ask.send": async (b: unknown): Promise<Reply> => {
      const r = AskRequest.safeParse(b ?? {}); if (!r.success) return no("bad_request", "Ask needs a question of 3 to 2000 characters.");
      const p = plan(r.data);
      if (p.route.engine === null) return no(p.privacy.private ? "private" : "no_model", p.route.why);
      if (p.route.engine === "claude") { const g = d.budget(); if (!g.ok) return no("budget", g.reason); }
      sweep(); if ([...jobs.values()].filter((j) => !j.done).length >= 2) return no("busy", "Two answers are on their way already.");
      const job: Job = { id: `s-${randomBytes(6).toString("hex")}`, at: Date.now(), text: "", done: false, error: null, route: p.route, answer: null, conversation: r.data.conversation ?? null };
      jobs.set(job.id, job);
      void run(job, r.data, p);
      return ok({ stream: job.id, engine: p.route.engine, why: p.route.why, private: p.privacy.private, reasons: p.privacy.reasons, model: p.route.engine === "local" ? p.model!.name : d.claude.model() });
    },
    "ask.poll": async (b: unknown): Promise<Reply> => {
      const q = Poll.safeParse(b ?? {}); if (!q.success) return no("bad_request", "Not a stream.");
      const j = jobs.get(q.data.stream); if (!j) return no("not_found", "That answer is gone (kept 10 minutes).");
      return ok({ delta: j.text.slice(q.data.from), length: j.text.length, done: j.done, error: j.error, answer: j.done ? j.answer : null, conversation: j.conversation, engine: j.route.engine });
    },
    "ask.history": async (b: unknown): Promise<Reply> => {
      const id = z.strictObject({ id: z.string().regex(/^c-[0-9a-f]{12}$/).optional() }).safeParse(b ?? {}); if (!id.success) return no("bad_request", "Not a conversation.");
      const h = d.history.load();
      if (id.data.id) { const c = h.conversations.find((x) => x.id === id.data.id); return c ? ok({ sealed: h.sealed, conversation: c }) : no("not_found", "No such conversation."); }
      return ok({ sealed: h.sealed, conversations: h.conversations.map(summary) });
    },
    "ask.forget": async (b: unknown): Promise<Reply> => {
      const f = Forget.safeParse(b ?? {}); if (!f.success) return no("bad_request", "Name a conversation, or all.");
      const n = d.history.forget(f.data.id); return ok({ forgotten: n }, n ? `Forgotten: ${n} conversation${n === 1 ? "" : "s"}` : "Nothing to forget");
    },
    "ai.models": async (): Promise<Reply> => ok(inventory({ dir: d.local.dir, records: d.records.load(), mem: memInfo(d.local.meminfo()), running: d.local.running })),
    "ai.verify": async (b: unknown): Promise<Reply> => {
      const p = Pick.safeParse(b ?? {}); if (!p.success) return no("bad_request", "Name a pinned model.");
      const m = byId(p.data.model), rec = await verifyAndRecord(m, d.local.dir, d.records, d.now());
      return rec.match ? ok(rec, `${m.name} matches its pinned SHA-256`) : no("mismatch", rec.size ? `Refused: ${m.name}'s SHA-256 does not match the pinned weights; it will not be used` : `${m.name} is not on this machine`);
    },
    "ai.bench": async (b: unknown): Promise<Reply> => {
      const p = Pick.safeParse(b ?? {}); if (!p.success) return no("bad_request", "Name a pinned model.");
      const m = byId(p.data.model), a = admit(m, d.local.dir, d.records.load()); if (!a.ok) return no("refused", a.why);
      if (d.local.model()?.id !== m.id) return no("not_armed", `Arm ${m.name} first (Local AI); one model runs at a time.`);
      const r = await benchmark(m, () => d.local.chat(BENCH_PROMPT)); d.records.bench(r);
      return ok(r, `${m.name}: ${r.perSecond} tokens a second`);
    },
  };
}
