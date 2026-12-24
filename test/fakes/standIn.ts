// What the stand-ins of Visma eAccounting, QuickBooks Online and AFAS share: an answer planned once (an error, or a
// request carried out whose answer is lost), and the writes seen. No network.
import { ErpError, RecordingTransport, type HttpRequest, type HttpResponse } from "../../src/erp/connector.js";
import type { Json } from "./shape.js";

export const reply = (body: unknown, status = 200): HttpResponse => ({ status, headers: {}, body: typeof body === "string" ? body : JSON.stringify(body) });
export const euros = (cents: number) => Number((cents / 100).toFixed(2));
export const cents = (n: unknown) => Math.round(Number(n) * 100);

export abstract class StandIn {
  /** Requests refused as the package would, with why. */
  readonly refused: string[] = [];
  private readonly plans: { when: (r: HttpRequest) => boolean; answer: HttpResponse | "drop-after-doing" | "drop" }[] = [];
  readonly transport = new RecordingTransport((req) => {
    const i = this.plans.findIndex((p) => p.when(req));
    const plan = i >= 0 ? this.plans.splice(i, 1)[0]! : null;
    if (plan && typeof plan.answer !== "string") return plan.answer;
    const res = plan?.answer === "drop" ? null : this.answer(req);
    if (plan || !res) throw new ErpError("network", "connection lost after sending", { retryable: true });
    return res;
  });
  protected abstract answer(req: HttpRequest): HttpResponse;
  once(when: (r: HttpRequest) => boolean, answer: HttpResponse | "drop-after-doing" | "drop") { this.plans.push({ when, answer }); }
  writes() { return this.transport.sent.filter((r) => r.method !== "GET").map((r) => ({ path: new URL(r.url).pathname, query: new URL(r.url).searchParams, body: JSON.parse(r.body as string) as Json })); }
}
