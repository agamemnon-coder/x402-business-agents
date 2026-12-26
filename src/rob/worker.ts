// /rob's checks in a Web Worker: a bill in, a verdict and its words out. It opens no connection (its own policy is
// default-src 'none'), keeps nothing and answers only the page that started it. Built by npm run rob:bundle.
import signed from "../../docs/proof/try-paid.json" with { type: "json" };
import { verifyProofBundle } from "../proof/bundle.js";
import { changedFields, judge, judgeSigned, keepPaid, openBooks, typedAmount, type Bill, type SignedFile } from "./judge.js";
import { viewOf, viewOfSigned, type View } from "./view.js";

/** `from`: the bill as the page laid it there, so a change that gets through can be said. */
export type Ask = { id: number; op: "bill" | "twice" | "signed"; bill: Bill; from?: Bill };
export type Answer = { id: number; views: View[] } | { id: number; failed: true };

let books = openBooks(new Date());

/** One try. "twice" sends the same bill again right after the first; the books keep only what was paid between tries. */
export async function answer(q: Ask, now = new Date()): Promise<Answer> {
  try {
    if (q.op === "signed") {
      const file = signed as unknown as SignedFile;
      return { id: q.id, views: [viewOfSigned(await judgeSigned(q.bill, file, (f) => verifyProofBundle(f), now), q.bill, typedAmount)] };
    }
    const desk = [...books], views = [viewOf(judge(q.bill, desk, now), !!q.from && changedFields(q.bill, q.from).length > 0)];
    if (q.op === "twice" && views[0]!.kind !== "field") views.push(viewOf(judge(q.bill, desk, now)));
    books = keepPaid(desk);
    return { id: q.id, views };
  } catch {
    return { id: q.id, failed: true };
  }
}

// Only in the browser's Worker: the tests import this file, and there is no page to answer there.
const scope = globalThis as unknown as { postMessage?: (m: unknown) => void; WorkerGlobalScope?: unknown; addEventListener: (t: "message", f: (e: { data: Ask }) => void) => void };
if (typeof scope.WorkerGlobalScope === "function" && typeof scope.postMessage === "function") {
  scope.addEventListener("message", (e) => { void answer(e.data).then((a) => scope.postMessage!(a)); });
  // The first check is the slow one (the lists are built then): done once on a blank bill, before anyone presses.
  judge({ payee_name: "Warm-up", invoice_no: "W-1", issue_date: new Date().toISOString().slice(0, 10), due_date: new Date().toISOString().slice(0, 10), amount: "1.00", iban: "DE89370400440532013000", note: "" }, openBooks(new Date()), new Date());
  scope.postMessage({ id: 0, views: [] });
}
