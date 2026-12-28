// The built file of /rob's checks (src/rob/workerBundle.gen.ts), started as a browser starts it: a Worker's scope with
// only what a Worker has here (no fetch, no storage, no Node), on a clock the test sets.
import vm from "node:vm";
import { ROB_WORKER_JS } from "../../src/rob/workerBundle.gen.js";
import type { Answer, Ask } from "../../src/rob/worker.js";
import type { Bill } from "../../src/rob/judge.js";
import type { View } from "../../src/rob/view.js";

export function startRob(clock: () => Date): { ask(op: Ask["op"], bill: Bill): Promise<Answer>; bill(b: Bill): Promise<View>; ready: boolean } {
  const waiting = new Map<number, (a: Answer) => void>();
  let hear: ((e: { data: Ask }) => void) | null = null, ready = false, n = 0;
  const RealDate = Date;
  class ClockDate extends RealDate {
    constructor(...a: unknown[]) { if (a.length) super(...(a as [string])); else super(clock().getTime()); }
    static override now() { return clock().getTime(); }
  }
  const scope: Record<string, unknown> = {
    WorkerGlobalScope: function WorkerGlobalScope() { /* what a Worker's global has */ }, Date: ClockDate, crypto, TextEncoder, TextDecoder, atob, btoa, structuredClone, performance,
    addEventListener: (_t: string, f: (e: { data: Ask }) => void) => { hear = f; },
    postMessage: (m: Answer) => { if (m.id === 0) ready = true; else waiting.get(m.id)?.(m); },
  };
  scope.globalThis = scope; scope.self = scope;
  vm.runInNewContext(ROB_WORKER_JS, scope, { filename: "purser-rob.js" });
  const ask = (op: Ask["op"], bill: Bill) => new Promise<Answer>((done) => { const id = ++n; waiting.set(id, done); hear!({ data: { id, op, bill } }); });
  return {
    ask, ready,
    bill: async (b) => { const a = await ask("bill", b); if ("failed" in a) throw new Error("the checks did not run"); return a.views[0]!; },
  };
}
