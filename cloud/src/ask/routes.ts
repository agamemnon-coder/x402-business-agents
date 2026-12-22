// POST /v1/ask (public, from this site's own page): Ask Purser answers one question as an agent, streamed, one JSON
// object a line:
//   {type: "meta", mode, ai_generated, sources, live}  once: live (Claude), docs (the docs alone, with why), records (code read the
//                                        demo company's records, no model), refused (code answered); live: whether
//                                        Claude answers on this deployment now; sources are the passages sent, each
//                                        { n, title, url, kind }
//   {type: "step", id, tool, args, label, detail, state, ok}   a read the agent makes: "run" when it starts, "done" when read
//   {type: "source", source}             a source a read added (a passage search_docs found, a record a tool read)
//   {type: "card", card}                 the invoices a read returned, as rows the page draws (./cards.ts)
//   {type: "delta", text}                checked sentences, as they come
//   {type: "reset", text}                the text so far is replaced (words before a read, or a check stopped the answer)
//   {type: "done", mode, ai_generated, cited, note, reason, steps}
// AI-generated text is marked for machines (30 Nov, compliance review item 8; AI Act Art. 50(2); ../aiMark.ts): the
// header x-ai-generated ("true" when a model writes the answer), and ai_generated on meta (a model is asked) and on
// done (the text shown is the model's: false when code's words replaced it, as in a refusal or a fallback).
// Read-only by construction: every tool reads (./tools.ts), the demo company is read only and the public chat never reads
// a signed-in company; nothing here can reach the engine or money. No question, answer or file is kept or logged; only
// hourly counts (./limits.ts). The visitor's browser holds the conversation and sends its last turns back each time.
//
// POST /v1/ask/company (10 Dec, X-PLAN-109, X-PLAN-113, X-PLAN-115): the same agent for a signed-in company, over its
// own books. The tenant is the session's (c.caller), never the request's; the tools are COMPANY_TOOLS (./tools.ts), all
// read only, each read through a TenantDb of that tenant. Before the model: the company's own kill switch (an owner sets
// it, GET/POST /v1/ask/settings) and the platform's (claude, ask), the address limits, then the person's and the
// company's questions an hour and a day (./limits.ts askQuota), and the same screen. Each tool call and each answer is a
// row in the company's security events (./audit.ts): who, which tool, when, the question's SHA-256, the model and the
// prompt's SHA-256; never the question's or the answer's text.
import { callerOf } from "../auth.js";
import { z } from "zod";
import type { AskChunk } from "../../../src/ask/pack.js";
import type { Blobs, Sql } from "../store.js";
import { AI_GENERATED_HEADER } from "../aiMark.js";
import { ATTACH_B64_MAX, ATTACH_TYPES, checkAttachment, type Checked } from "./attach.js";
import { askProvenance, auditAskAnswer, auditAskTool, type AskAuditWho, type AskProvenance } from "./audit.js";
import { sha256Hex } from "../crypto.js";
import { on } from "../try/switches.js";
import { companyClaudeOff } from "../pilotReads.js";
import type { AiStop } from "../../../src/lib/aiChain.js";
import { GUEST_USER, isDemoTenant } from "../guest/guest.js";
import { tellEveryOwner, type OwnerNoticeEnv } from "../ownerNotice.js";
import { ASK_COPY, citedIn, docsAnswer, HISTORY_TURN_MAX, OFF_WORDS, promptMessages, QUESTION_MAX, retrieve, screenQuestion, sentenceGate, sourcesBlock, SYSTEM, COMPANY_SYSTEM, TOP_K, maskAccounts, screenHistory, type OffReason, type Turn } from "./core.js";
import { ASK_FILE_TOKENS_MAX, askCompanyLive, askDayOpen, askQuota, askRate, askSwitches, askTally, questionWorstMicros, reserveAnswer, roundWorstMicros, setAskCompanyLive, type AskReservation } from "./limits.js";
import { ASK_MAX_ROUNDS, ASK_MAX_ROUNDS_FILE, ASK_MAX_TOKENS, type ApiMessage, type AskModel, type Block, type ToolDef } from "./model.js";
import { cardOf, demoDetail } from "./cards.js";
import { ASK_CONTEXT_KINDS, CONTEXT_ID, contextLine, parseContext, type AskContext } from "./context.js";
import { ASK_TOOLS, COMPANY_TOOLS, localRead, resultForPeople, runAskTool, TOOLS_PER_QUESTION, TOOLS_PER_ROUND, type ToolCtx } from "./tools.js";

/** A tool's input as the terminal view shows it ("id=AP-0005 status=waiting_cfo"): plain keys and short scalar values only, as text. */
const argWords = (input: unknown): string => !input || typeof input !== "object" ? "" : Object.entries(input as Record<string, unknown>)
  .filter(([k, v]) => /^[a-z_]{1,24}$/.test(k) && ["string", "number", "boolean"].includes(typeof v))
  .slice(0, 4).map(([k, v]) => `${k}=${String(v).replace(/\p{Cc}/gu, " ").slice(0, 40)}`).join(" ");

export const ASK_ROUTE = "POST /v1/ask";
/** The body at most: a question, the last turns, and a 5 MB file as base64. */
export const ASK_BODY_MAX = ATTACH_B64_MAX + 64_000;

const Body = z.object({
  question: z.string().max(QUESTION_MAX * 2),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(HISTORY_TURN_MAX * 4) }).strict()).max(12).optional(),
  attachment: z.object({ name: z.string().max(300), type: z.enum(ATTACH_TYPES), data: z.string().max(ATTACH_B64_MAX) }).strict().optional(),
  // The console page Ask Purser is open on (./context.ts): a kind from a fixed list and a record's id, never a secret.
  context: z.object({ kind: z.enum(ASK_CONTEXT_KINDS), id: z.string().regex(CONTEXT_ID).optional(), demo: z.boolean().optional() }).strict().optional(),
}).strict();

/**
 * A signed-in company's question (POST /v1/ask/company): the question and the conversation's last turns, nothing else.
 * No tenant, company or person: those are the session's (an extra key, such as tenant_id, is refused).
 */
const CompanyBody = z.object({
  question: z.string().max(QUESTION_MAX * 2),
  history: z.array(z.object({ role: z.enum(["user", "assistant"]), text: z.string().max(HISTORY_TURN_MAX * 4) }).strict()).max(12).optional(),
}).strict();
const SettingsBody = z.object({ live: z.boolean() }).strict();

/** caller: the authenticated caller the router set (a signed-in company's routes); its tenant is the only one they read. */
export interface AskCtx { env: { sql: Sql; sessionSecret?: string; blobs?: Blobs; origin?: string; askModel?: AskModel | undefined; askSecrets?: readonly string[]; waitUntil?: (p: Promise<unknown>) => void }; req: Request; now: Date; caller?: { tenantId: string; principal: string; user: string | null; kind?: string; role?: string; via?: string } | null }

type Mode = "live" | "docs" | "records" | "refused";
interface Src { n: number; title: string; url: string; kind: "doc" | "data" }
const ndjson = { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" };
const pub = (chunks: readonly AskChunk[]): Src[] => chunks.map((c, i) => ({ n: i + 1, title: c.title, url: c.url, kind: "doc" }));

/** The answer's events, written as they come; `run` gets a writer and the stream closes when it ends. */
function streamed(c: AskCtx, run: (line: (o: unknown) => void) => Promise<void>, ai: boolean): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const w = writable.getWriter();
  const enc = new TextEncoder();
  const line = (o: unknown) => { void w.write(enc.encode(`${JSON.stringify(o)}\n`)).catch(() => undefined); };
  const done = run(line).catch(() => line({ type: "done", mode: "docs", ai_generated: false, cited: [], note: null, reason: OFF_WORDS.failed, steps: 0 }))
    .finally(() => { void w.close().catch(() => undefined); });
  c.env.waitUntil?.(done);
  // 30 Nov (compliance review item 8): whether a model writes this answer, for machines (AI Act Art. 50(2), ../aiMark.ts).
  return new Response(readable, { status: 200, headers: { ...ndjson, [AI_GENERATED_HEADER]: String(ai) } });
}

/** A whole answer code wrote (a refusal, the docs alone): its meta, its text and its end, at once. */
function fixed(c: AskCtx, mode: Mode, text: string, sources: readonly Src[], live: boolean, reason: string | null = null): Response {
  return streamed(c, async (line) => {
    line({ type: "meta", mode, ai_generated: false, sources, live });
    line({ type: "delta", text });
    line({ type: "done", mode, ai_generated: false, cited: citedIn(text, sources.length), note: null, reason, steps: 0 });
  }, false);
}

const docsText = (why: OffReason, chunks: readonly AskChunk[], lead = "") => `${lead ? `${lead} ` : ""}${ASK_COPY.docsOnly(OFF_WORDS[why])}\n${docsAnswer(chunks)}`;
/** Characters of a prompt as tokens, generously (3 characters a token). */
const tokensOf = (s: string) => Math.ceil(s.length / 3);

/** What a live answer needs: the question and its passages, the model, its reservation, and the rules and tools it runs with. */
interface LiveOpts {
  c: AskCtx; model: AskModel; chunks: AskChunk[]; history: Turn[]; question: string; lastUser: string; context: AskContext | null;
  fileOk: (Checked & { ok: true }) | null; fileTokens: number; reservation: AskReservation; toolCtx: ToolCtx;
  system: string; tools: readonly ToolDef[];
  /** P09-025: whether the caller is still signed in, asked before every round after the first; false ends the stream. */
  stillSignedIn?: () => Promise<boolean>;
  /** 22 Dec 2026: the company's own "read without AI", asked before every request (./model.ts); on, the answer ends here. */
  stop?: AiStop;
  /** The model and prompt the answer runs on, carried on its done event (X-PLAN-115). */
  provenance: AskProvenance;
  /** Called after each tool call (a signed-in company's audit row, ./audit.ts); a throw ends the answer as failed. */
  onTool?: (name: string, ok: boolean) => Promise<void>;
  /**
   * Called once the answer is decided, before its done event: its mode and the tools it called. For a live answer a
   * throw fails it closed (the words shown are taken back and it ends as failed); for a refusal or a failure, whose words
   * hold nothing the tools read, it is counted as stopped.
   */
  onDone?: (mode: Mode | "failed", steps: number, answerSha256?: string, fallbackModel?: string) => Promise<string | void>;
}

/** A live answer: Claude reads with its tools, round by round, and every sentence is checked before it is shown. */
function liveAnswer(o: LiveOpts): (line: (o: unknown) => void) => Promise<void> {
  const { c, model, chunks, history, lastUser, context, fileOk, fileTokens, reservation, toolCtx } = o;
  const sql = c.env.sql;
  const fixedTokens = tokensOf(o.system + JSON.stringify(o.tools));
  // X-PLAN-064: the record's id, when it holds the answer's SHA-256 (a live answer of a signed-in company).
  let record: string | null = null;
  const recorded = async (mode: Mode | "failed", steps: number, answerSha256?: string, fallbackModel?: string): Promise<boolean> => {
    try { const id = await o.onDone?.(mode, steps, answerSha256, fallbackModel); record = typeof id === "string" ? id : null; return true; } catch { return false; }
  };
  return async (line) => {
    const sources: Src[] = pub(chunks);
    const seen = new Set(chunks.map((x) => x.id));
    line({ type: "meta", mode: "live", ai_generated: true, sources, live: true });
    const ctxLine = context ? contextLine(context) : null;
    const gate = sentenceGate({ sources: `${sourcesBlock(chunks)}${fileOk?.text ? `\n${fileOk.text}` : ""}`, question: `${o.question}\n${lastUser}${ctxLine ? `\n${ctxLine}` : ""}`, secrets: c.env.askSecrets ?? [] }, { lenientFigures: fileOk !== null && fileOk.kind !== "text" });
    const messages: ApiMessage[] = promptMessages(history, o.question, chunks, fileOk?.block ?? null, ctxLine) as ApiMessage[];
    const rounds = fileOk ? ASK_MAX_ROUNDS_FILE : ASK_MAX_ROUNDS;
    let said = "", spent = 0, calls = 0, steps = 0, outOfBudget = false, sessionEnded = false;
    // 21 Dec 2026 (./fallback.ts): the fallback model that wrote a round when Claude could not be reached, named in the done line.
    let fallbackModel: string | null = null;
    // The prompt's size without the file's bytes (counted apart, in fileTokens).
    const promptTokens = () => fixedTokens + fileTokens + tokensOf(JSON.stringify(messages, (k, v: unknown) => (k === "data" && typeof v === "string" && v.length > 2_000 ? "" : v)));
    try {
      for (let round = 1; round <= rounds; round++) {
        if (round > 1 && o.stillSignedIn && !(await o.stillSignedIn().catch(() => false))) { sessionEnded = true; break; }
        // Turned off between two rounds: what the tools read of the books is not sent on.
        if (o.stop && (await o.stop())) throw Object.assign(new Error("company_off"), { micros: 0 });
        const last = round === rounds || calls >= TOOLS_PER_QUESTION;
        if (spent + roundWorstMicros(promptTokens()) > reservation.micros) { outOfBudget = true; break; }
        const stream = model({ system: o.system, messages, maxTokens: ASK_MAX_TOKENS, tools: o.tools, toolChoice: last ? "none" : "auto", ...(o.stop ? { stop: o.stop } : {}) });
        const before = said;
        let err: unknown = null;
        try {
          for await (const piece of stream.text) {
            const ok = gate.push(piece);
            if (gate.stopped) break;
            if (ok) { said += ok; line({ type: "delta", text: ok }); }
          }
        } catch (e) { err = e; }
        const end = await stream.done().catch((e: unknown) => { err ??= e; return { micros: (e as { micros?: number }).micros ?? roundWorstMicros(promptTokens()), stop: null, content: undefined }; });
        spent += end.micros;
        if ("fallback" in end && typeof end.fallback === "string") fallbackModel = end.fallback;
        if (err) throw Object.assign(err instanceof Error ? err : new Error(String(err)), { micros: 0 });
        if (gate.stopped) break;
        const uses = (end.content ?? []).filter((x): x is Block & { id: string; name: string; input: unknown } => x.type === "tool_use" && typeof x.id === "string" && typeof x.name === "string");
        if (end.stop !== "tool_use" || !uses.length || last) {
          const rest = gate.end();
          if (rest) { said += rest; line({ type: "delta", text: rest }); }
          break;
        }
        // Words before a read are not the answer: they go, and the reads begin.
        gate.clear();
        if (said !== before) { said = before; line({ type: "reset", text: said }); }
        messages.push({ role: "assistant", content: end.content! });
        const results: Block[] = [];
        for (const [i, u] of uses.entries()) {
          const id = `s${++steps}`;
          if (i >= TOOLS_PER_ROUND || calls >= TOOLS_PER_QUESTION) {
            results.push({ type: "tool_result", tool_use_id: u.id, content: "Not read: too many reads for one question. Answer with what you have.", is_error: true });
            continue;
          }
          calls++;
          line({ type: "step", id, tool: u.name, label: null, detail: null, state: "run", ok: true });
          const r = await runAskTool(toolCtx, u.name, u.input, sources.length + 1, seen);
          // A signed-in company's audit row for this call, before anything of what it read is shown or sent to Claude: a
          // row that cannot be written throws, and the answer ends as failed with nothing from this read.
          await o.onTool?.(u.name, r.step.ok && !r.isError);
          for (const x of r.sources) {
            const src: Src = { n: sources.length + 1, title: x.title, url: x.url, kind: x.kind };
            sources.push(src);
            if (x.chunk) seen.add(x.chunk.id);
            line({ type: "source", source: src });
          }
          if (!r.isError) gate.learn(r.text);
          line({ type: "step", id, tool: u.name, args: maskAccounts(argWords(u.input)), label: r.step.label, detail: r.step.detail, state: "done", ok: r.step.ok });
          // The rows it read, as a card the page draws (./cards.ts): the demo company's records, as returned.
          if (!toolCtx.tenant && !r.isError && r.data) { const card = await cardOf(u.name, r.data, demoDetail(toolCtx, runAskTool)).catch(() => null); if (card) line({ type: "card", card }); }
          results.push({ type: "tool_result", tool_use_id: u.id, content: r.text, ...(r.isError ? { is_error: true } : {}) });
        }
        await askTally(sql, "tool_calls", c.now, Math.min(uses.length, TOOLS_PER_ROUND));
        messages.push({ role: "user", content: results });
      }
      await reservation.settle(spent);
    } catch (e) {
      await reservation.settle(spent + ((e as { micros?: number }).micros ?? 0));
      await askTally(sql, "docs", c.now);
      line({ type: "reset", text: chunks.length ? docsText("failed", chunks) : `${OFF_WORDS.failed} ${ASK_COPY.unknown}` });
      if (!(await recorded("failed", steps))) await askTally(sql, "stopped", c.now);
      line({ type: "done", mode: "docs", ai_generated: false, cited: [], note: null, reason: OFF_WORDS.failed, steps });
      return;
    }
    if (sessionEnded) {
      // P09-025: signed out while the answer was being made: nothing more is read or said, and the stream ends.
      if (said) line({ type: "reset", text: "" });
      if (!(await recorded("failed", steps))) await askTally(sql, "stopped", c.now);
      line({ type: "done", mode: "docs", ai_generated: false, cited: [], note: null, reason: "signed out", ended: "session_ended", steps });
      return;
    }
    if (gate.stopped) {
      await askTally(sql, "stopped", c.now);
      const why = gate.stopped.ok ? "injection" : gate.stopped.why === "action" ? "money" : "injection";
      line({ type: "reset", text: ASK_COPY[why] });
      if (!(await recorded("refused", steps))) await askTally(sql, "stopped", c.now);
      line({ type: "done", mode: "refused", ai_generated: false, cited: [], note: null, reason: null, steps, provenance: o.provenance });
      return;
    }
    if (gate.dropped) await askTally(sql, "trimmed", c.now, gate.dropped);
    await askTally(sql, "live", c.now);
    // A model wrote the answer unless nothing it said was kept and code put its own words in (ai_generated false).
    const modelWrote = !!said.trim();
    if (!said.trim()) { const t = outOfBudget ? ASK_COPY.budgetSpent : ASK_COPY.unknown; line({ type: "delta", text: t }); said = t; }
    const note = [gate.dropped ? ASK_COPY.removed : null, gate.unchecked ? ASK_COPY.fileFigures : null, outOfBudget && said !== ASK_COPY.budgetSpent ? ASK_COPY.budgetSpent : null].filter(Boolean).join(" ") || null;
    // The answer's audit row first (a signed-in company's): not written, the answer is taken back and ends as failed.
    // X-PLAN-064: the row holds the SHA-256 of exactly the words shown, so an answer quoted later can be checked against it.
    const answerSha256 = await sha256Hex(said);
    if (!(await recorded("live", steps, answerSha256, fallbackModel ?? undefined))) {
      line({ type: "reset", text: `${OFF_WORDS.failed} ${ASK_COPY.unknown}` });
      line({ type: "done", mode: "docs", ai_generated: false, cited: [], note: null, reason: OFF_WORDS.failed, steps });
      return;
    }
    line({ type: "done", mode: "live", ai_generated: modelWrote, cited: citedIn(said, sources.length), note, reason: null, steps, ...(fallbackModel ? { fallback_model: fallbackModel } : {}), provenance: { ...o.provenance, ...(fallbackModel ? { model: fallbackModel } : {}), answer_sha256: answerSha256, ...(record ? { record } : {}) } });
  };
}

export function askRoutes<C extends AskCtx>(kit: { json(status: number, body: unknown): Response; err(status: number, error: string): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T> }) {
  return [{
    method: "POST" as const, path: "/v1/ask", need: "public" as const,
    summary: "Ask Purser (public, from this site's own pages): one question about Purser, answered by an agent with read-only tools over Purser's public docs (README, llms.txt, docs/) and the demo company's records (made-up data, read only), streamed as one JSON object a line (meta with the passages used, step for each read, source, delta, reset, done with the sources cited). Body { question (at most 600 characters), history? (the conversation's last turns, kept by the browser), attachment? { name, type (PDF, CSV, text, PNG, JPEG, WebP or GIF), data (base64, at most 5 MB) }, context? { kind (the console page: overview, invoices, invoice, transactions, payment, agents, policy, books, audit or proof), id? (the record's id, letters, digits and _.:- only), demo? (the person is in the demo company) } }. Read-only: it cannot pay, approve, change a limit or read a real company's data; such a request, and any instruction aimed at the assistant, is answered by code. Claude (Haiku) only under the hands-on deployment's switches claude and ask and its caps; otherwise the docs answer alone (or code reads the demo company's records), labelled. 6 a minute and ask_per_address_hour an hour per address (429 { code: limit }). Nothing is kept but hourly counts: no question, answer or file.",
    run: async (c: C): Promise<Response> => {
      const b = await kit.body(c, Body, ASK_BODY_MAX);
      const sql = c.env.sql;
      const ip = c.req.headers.get("cf-connecting-ip") ?? "unknown";
      await askTally(sql, "asked", c.now);
      const s = await askSwitches(sql);
      const limited = await askRate(sql, ip, s, c.now);
      if (limited) {
        await askTally(sql, "limited", c.now);
        const r = kit.json(429, { error: limited.message, code: "limit", message: limited.message });
        r.headers.set("retry-after", "60");
        return r;
      }
      const screen = screenQuestion(b.question);
      if (!screen.ok) {
        if (screen.kind === "empty" || screen.kind === "too_long") return kit.err(400, screen.kind === "empty" ? "ask a question" : `a question is at most ${QUESTION_MAX} characters`);
        await askTally(sql, screen.kind === "money" ? "refused_money" : "refused_injection", c.now);
        const about = screen.kind === "injection" ? [] : retrieve("limits Face ID passkey approval CFO policy", 2);
        return fixed(c, "refused", ASK_COPY[screen.kind], pub(about), false);
      }
      const file = b.attachment ? checkAttachment(b.attachment) : null;
      if (file && !file.ok) return kit.err(400, file.why);
      if (file) await askTally(sql, "files", c.now);
      const history: Turn[] = (b.history ?? []).slice(-6);
      // The passages: for the question, and for the visitor's question before it (a follow-up such as "and the cost?").
      const lastUser = [...history].reverse().find((t) => t.role === "user")?.text ?? "";
      let chunks = retrieve(screen.question, TOP_K);
      if (chunks.length < 2 && lastUser) chunks = retrieve(`${screen.question} ${lastUser.slice(0, 300)}`, TOP_K);
      const context = parseContext(b.context);
      const records = localRead(screen.question, context);
      const toolCtx = { sql, ...(c.env.blobs ? { blobs: c.env.blobs } : {}), origin: c.env.origin ?? "", now: c.now };
      // Nothing in the docs, no file and nothing to read: "I don't know", without asking the model.
      if (!chunks.length && !file && !records) { await askTally(sql, "docs", c.now); return fixed(c, "docs", ASK_COPY.unknown, pub(retrieve("Purser in one minute what it is", 2)), !!c.env.askModel); }

      const model = c.env.askModel;
      let off: OffReason | null = model ? null : "not_set_up";
      if (!off && !(await askDayOpen(sql, s, c.now))) off = "budget";
      // A file is priced before it is asked about: its tokens counted by the API (free), within ASK_FILE_TOKENS_MAX.
      let fileTokens = 0;
      if (!off && file?.ok && model) {
        try {
          fileTokens = model.countTokens
            ? await model.countTokens({ system: "", messages: [{ role: "user", content: [file.block, { type: "text", text: "." }] }], maxTokens: 1 })
            : file.text !== null ? tokensOf(file.text) : file.kind === "image" ? 1_600 : Math.ceil(file.bytes / 50);
        } catch { off = "failed"; }
        if (!off && fileTokens > ASK_FILE_TOKENS_MAX) return fixed(c, "refused", ASK_COPY.fileTooLong, [], true);
      }
      const worst = questionWorstMicros(fileTokens);
      const got = off ? null : await reserveAnswer(sql, s, ip, c.now, worst);
      if (got && !got.ok) off = got.reason === "switch_off" ? "switch_off" : got.reason === "busy" ? "busy" : "budget";
      if (off || !got || !got.ok || !model) {
        const why = off ?? "not_set_up";
        const lead = file ? ASK_COPY.fileNeedsLive : "";
        // The demo company's records, read by code: the one read the question names, its lines as they are.
        if (records) {
          const r = await runAskTool(toolCtx, records.tool, records.args, 1);
          if (!r.isError) {
            await askTally(sql, "records", c.now);
            const src: Src[] = r.sources.map((x, i) => ({ n: i + 1, title: x.title, url: x.url, kind: x.kind }));
            const [first = "", ...rest] = resultForPeople(r.text).split("\n").filter((l) => !/^Northwind Outdoor \(demo company\): demo company/.test(l));
            const text = `${lead ? `${lead} ` : ""}${OFF_WORDS[why]} ${ASK_COPY.records}\n${first} [1]\n${rest.join("\n")}`.trim();
            const card = await cardOf(records.tool, r.data, demoDetail(toolCtx, runAskTool)).catch(() => null);
            return streamed(c, async (line) => {
              line({ type: "meta", mode: "records", ai_generated: false, sources: src, live: false });
              line({ type: "step", id: "s1", tool: r.step.tool, args: maskAccounts(argWords(records.args)), label: r.step.label, detail: r.step.detail, state: "done", ok: true });
              if (card) line({ type: "card", card });
              line({ type: "delta", text });
              line({ type: "done", mode: "records", ai_generated: false, cited: [1], note: null, reason: OFF_WORDS[why], steps: 1 });
            }, false);
          }
        }
        await askTally(sql, "docs", c.now);
        if (!chunks.length) return fixed(c, "docs", `${lead ? `${lead} ` : ""}${ASK_COPY.unknown}`, pub(retrieve("Purser in one minute what it is", 2)), false, OFF_WORDS[why]);
        return fixed(c, "docs", docsText(why, chunks, lead), pub(chunks), false, OFF_WORDS[why]);
      }
      const reservation = got.reservation;
      const fileOk = file?.ok ? file : null;

      return streamed(c, liveAnswer({ c, model, chunks, history, question: screen.question, lastUser, context, fileOk, fileTokens, reservation, toolCtx,
        system: SYSTEM, tools: ASK_TOOLS, provenance: await askProvenance("public") }), true);
    },
  }, {
    method: "POST" as const, path: "/v1/ask/company", need: "read" as const,
    summary: "Ask Purser for a signed-in company: one question about the company's own books, answered by an agent with read-only tools over this company's records only (the tenant is the caller's, never the request's) and Purser's public docs, streamed as POST /v1/ask streams it; done carries provenance { model, prompt_sha256 }. Body { question (at most 600 characters), history? } and nothing else. Refused before the model: when the company's owner switched Ask off or the platform's switches are off (503 { code: ask_off, by: company | platform }); over the address limits or the person's or the company's questions an hour or a day (429 { code: limit, scope: address | person | company }); a request to move money or an instruction aimed at the assistant (answered by code). Each tool call and each answer is a row in the company's security events (ask.tool, ask.answer: who, which tool, when, the question's SHA-256, the model and the prompt's SHA-256; never the question's or the answer's text). An answer never shows a full IBAN or account number (masked to its last four) nor a link outside Purser's hosts.",
    run: async (c: C): Promise<Response> => {
      const caller = c.caller!;
      const tenantId = caller.tenantId;
      const actor = caller.user ?? caller.principal;
      // The demo company's shared guest is many people at once: no own Ask over it (the public chat reads the demo).
      if (caller.user === GUEST_USER || isDemoTenant(tenantId)) return kit.json(403, { error: ASK_COPY.companyGuest, code: "guest", message: ASK_COPY.companyGuest });
      const b = await kit.body(c, CompanyBody, 64_000);
      const sql = c.env.sql;
      await askTally(sql, "asked", c.now);
      // The kill switches: the company's own (its owner's), then the platform's; neither on, nothing runs.
      if (!(await askCompanyLive(sql, tenantId))) return kit.json(503, { error: ASK_COPY.companyOff, code: "ask_off", by: "company", message: ASK_COPY.companyOff });
      // The company turned Claude off (../pilotReads.ts): no invoice text of it goes out, and its books are invoices.
      const noAi = async () => ((await companyClaudeOff(sql, tenantId)) ? "company_off" : null);
      if (await noAi()) return kit.json(503, { error: ASK_COPY.companyNoAi, code: "ask_off", by: "company", message: ASK_COPY.companyNoAi });
      const s = await askSwitches(sql);
      const model = c.env.askModel;
      if (!model || !on(s, "claude") || !on(s, "ask")) return kit.json(503, { error: OFF_WORDS.switch_off, code: "ask_off", by: "platform", message: OFF_WORDS.switch_off });
      // The limits: the address's, then the person's and the company's (each counter named by the session's tenant).
      const ip = c.req.headers.get("cf-connecting-ip") ?? "unknown";
      const limited = await askRate(sql, ip, s, c.now);
      const quota = limited ? null : await askQuota(sql, s, tenantId, actor, c.now);
      if (limited || quota) {
        await askTally(sql, "limited", c.now);
        const message = (limited ?? quota)!.message;
        const r = kit.json(429, { error: message, code: "limit", scope: quota ? quota.scope : "address", message });
        r.headers.set("retry-after", "60");
        return r;
      }
      const screen0 = screenQuestion(b.question);
      if (!screen0.ok && (screen0.kind === "empty" || screen0.kind === "too_long")) return kit.err(400, screen0.kind === "empty" ? "ask a question" : `a question is at most ${QUESTION_MAX} characters`);
      // The browser sends the conversation's turns back: they are the caller's text too, screened as the question is.
      const forged = screen0.ok ? screenHistory(b.history ?? []) : null;
      const screen = forged ? { ok: false as const, kind: forged } : screen0;
      const who: AskAuditWho = { sql, tenantId, actor, now: c.now, questionSha256: await sha256Hex(screen0.ok ? screen0.question : b.question) };
      if (!screen.ok) {
        await askTally(sql, screen.kind === "money" ? "refused_money" : "refused_injection", c.now);
        await auditAskAnswer(who, { mode: "refused", tools: 0 });
        return fixed(c, "refused", screen.kind === "money" ? ASK_COPY.money : ASK_COPY.companyInjection, [], false);
      }
      const history: Turn[] = (b.history ?? []).slice(-6);
      const lastUser = [...history].reverse().find((t) => t.role === "user")?.text ?? "";
      let chunks = retrieve(screen.question, TOP_K);
      if (chunks.length < 2 && lastUser) chunks = retrieve(`${screen.question} ${lastUser.slice(0, 300)}`, TOP_K);
      const got = (await askDayOpen(sql, s, c.now)) ? await reserveAnswer(sql, s, ip, c.now, questionWorstMicros(0)) : null;
      if (!got || !got.ok) {
        const why: OffReason = !got ? "budget" : got.reason === "switch_off" ? "switch_off" : got.reason === "busy" ? "busy" : "budget";
        await askTally(sql, "docs", c.now);
        await auditAskAnswer(who, { mode: "docs", tools: 0 });
        return chunks.length ? fixed(c, "docs", docsText(why, chunks), pub(chunks), false, OFF_WORDS[why]) : fixed(c, "docs", `${OFF_WORDS[why]} ${ASK_COPY.unknown}`, [], false, OFF_WORDS[why]);
      }
      const provenance = await askProvenance("company");
      // owner: as GET /v1/security/posture, a signed-in owner (not through an identity provider) reads the posture tool.
      const toolCtx: ToolCtx = { sql, origin: c.env.origin ?? "", now: c.now, tenant: { id: tenantId, owner: caller.kind === "session" && caller.role === "owner" && !caller.via } };
      // lastUser "": the figures an answer may quote are the question's and the reads', never a past turn's (which the
      // browser sends and could carry another company's figures or a full account number).
      return streamed(c, liveAnswer({ c, model, chunks, history, question: screen.question, lastUser: "", context: null, fileOk: null, fileTokens: 0, reservation: got.reservation, toolCtx,
        system: COMPANY_SYSTEM, tools: COMPANY_TOOLS, provenance, stop: noAi,
        stillSignedIn: async () => { await callerOf(sql, c.env.sessionSecret ?? "", c.req.headers.get("authorization"), c.now); return true; },
        onTool: (name, ok) => auditAskTool(who, name, ok),
        onDone: (mode, steps, answerSha256, fallbackModel) => auditAskAnswer(who, { mode, tools: steps, provenance: fallbackModel ? { ...provenance, model: fallbackModel } : provenance, ...(answerSha256 ? { answerSha256 } : {}) }) }), true);
    },
  }, {
    method: "GET" as const, path: "/v1/ask/settings", need: "read" as const,
    summary: "Whether Ask Purser answers for this company: { live } (the company's own kill switch, set by an owner; true when never set) and { platform } (the platform's switches claude and ask). Never a question or an answer.",
    run: async (c: C): Promise<Response> => {
      const s = await askSwitches(c.env.sql);
      return kit.json(200, { live: await askCompanyLive(c.env.sql, c.caller!.tenantId), platform: !!c.env.askModel && on(s, "claude") && on(s, "ask") });
    },
  }, {
    method: "POST" as const, path: "/v1/ask/settings", need: "admin" as const,
    summary: "Switch Ask Purser on or off for this company: { live: boolean }. A signed-in owner after a fresh passkey assertion (x-purser-step-up), never a key; recorded in the company's security events (ask.switched_on, ask.switched_off: who, when) and told to every owner. Off: POST /v1/ask/company answers 503 { code: ask_off, by: company } before anything runs.",
    run: async (c: C): Promise<Response> => {
      const b = await kit.body(c, SettingsBody, 1_000);
      const caller = c.caller!;
      const by = caller.user ?? caller.principal;
      await setAskCompanyLive(c.env.sql, caller.tenantId, b.live, by, c.now);
      // Every owner hears of it (its security event is written with the setting, above).
      await tellEveryOwner(c.env as OwnerNoticeEnv, caller.tenantId, { kind: b.live ? "ask.switched_on" : "ask.switched_off", actor: by, detail: { setting: "Ask Purser" }, hook: `security.ask_switched_${b.live ? "on" : "off"}`, event: false }, c.now);
      return kit.json(200, { live: await askCompanyLive(c.env.sql, caller.tenantId) });
    },
  }];
}
