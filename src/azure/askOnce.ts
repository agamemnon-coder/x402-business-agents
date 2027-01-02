// What both Azure readers share: one question under the action's budget, and what stands in the ledger of it. As the
// Claude reader does (src/claude/reader.ts): a model no evaluation measured is not asked; the call's worst case has to fit
// what the action has left, or it is not sent, and is taken from it before the call, so two questions at once never have the
// same room; what it did not cost is given back, and nothing where that is not known; an answer that is not used leaves the caller's fallback, with the reason and what it cost. The rows are azure.*:
// nothing says that Claude read what it did not.

import { audit, type Actor } from "../audit/log.js";
import type { Read } from "../claude/reader.js";
import type { DB } from "../db/open.js";
import type { Budget } from "../engine/budget.js";
import type { AiStop } from "../lib/aiChain.js";
import { AzureFailed, type CallOptions, type TokenSource } from "./http.js";

/** What is read: a text, or the picture of a page. Being fit for the one says nothing of the other. */
export type Form = "text" | "scan";
export type Evaluated = Readonly<Record<Form, readonly string[]>>;
export interface AzureDeps {
  budget: Budget;
  tokens: TokenSource;
  /** The names that may read a text, and those that may read a scan (./evaluated.ts), or the ones an evaluation is measuring. */
  evaluated: Evaluated;
  stop?: AiStop;
  /** The longest one question may take, all of it. */
  timeoutMs?: number;
  fetcher?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}
const TIMEOUT_MS = 60_000;

export type Answered<T> = { micros: number; request_id: string | null; usage?: { input: number; output: number } | { pages: number }; deleted?: boolean; /** The model, word for word as the service named it. */ served?: string }
  & (({ value: T } & Pick<Read<unknown>, "unclear" | "sure" | "places">) | { unused: string; held: "refused" | "malformed" });

/** `worst`: the most this question can cost, in micro-USD. `model`: the one name of the reader asked. */
export async function askOnce<T>(db: DB, d: AzureDeps, a: { task: string; actor: Actor; role: string; model: string; form: Form; inputSha: string; worst: number }, send: (c: CallOptions) => Promise<Answered<T>>, fallback: () => T): Promise<Read<T>> {
  const now = d.now ?? Date.now, started = now();
  const none = (note: string, held?: Read<unknown>["held"], more: Record<string, unknown> = {}): Read<T> => {
    const value = fallback();
    audit(db, a.actor, "azure.fallback", a.task, { model: a.model, input_sha256: a.inputSha, note, output: value as never, ...more, ...(held ? { held } : {}) } as never);
    return { value, source: "fallback", model: null, note, ...(held ? { held } : {}) };
  };
  if (!d.evaluated[a.form].includes(a.model)) return none(`model refused before the call: ${a.model} is not an evaluated model for a ${a.form} (src/azure/evaluated.ts)`);
  const left = d.budget.left();
  // Written so that a worst case that is no number is never sent.
  if (!(a.worst <= left)) {
    audit(db, a.actor, "azure.capped", a.task, { reason: "action_budget", model: a.model, worst_case_usd_micros: Number.isFinite(a.worst) ? a.worst : null, left_usd_micros: Number.isFinite(left) ? left : null });
    return none("budget: the call's worst case is more than the action has left");
  }
  audit(db, a.actor, "azure.asking", a.task, { role: a.role, model: a.model });
  d.budget.spend(a.worst);
  let got: Answered<T>;
  try {
    got = await send({ fetcher: d.fetcher ?? fetch, tokens: d.tokens, until: started + (d.timeoutMs ?? TIMEOUT_MS), now, sleep: d.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))), ...(d.stop ? { stop: d.stop } : {}) });
  } catch (e) {
    const f = e instanceof AzureFailed ? e : new AzureFailed("malformed", "its answer could not be read", true);
    if (!f.billable) d.budget.spend(-a.worst);
    return none(f.kind === "stopped" ? f.message : `call failed: ${f.message}`, f.kind === "stopped" ? undefined : f.kind, { ...f.facts, latency_ms: now() - started, ...(f.billable ? { cost_usd_micros: a.worst, cost_is_worst_case: true } : {}) });
  }
  d.budget.spend(got.micros - a.worst);
  const facts = { request_id: got.request_id, ...("value" in got && got.sure ? { sure: got.sure } : {}), ...(got.served ? { served: got.served.slice(0, 80) } : {}), ...(got.usage ? { usage: got.usage } : {}), ...(got.deleted === undefined ? {} : { deleted_at_service: got.deleted }), latency_ms: now() - started, cost_usd_micros: got.micros };
  if ("unused" in got) return none(got.unused, got.held, facts);
  audit(db, a.actor, "azure.read", a.task, { model: a.model, input_sha256: a.inputSha, output: got.value as never, ...facts } as never);
  return { value: got.value, source: "azure", model: a.model, ...(got.unclear ? { unclear: got.unclear } : {}), ...(got.sure ? { sure: got.sure } : {}), ...(got.places ? { places: got.places } : {}) };
}
