// Purser Cloud's API routes (P18-014): the Worker's own request handler (cloud/src/app.ts handle) over an in-memory
// database (test/support/cloud.ts: better-sqlite3 and a temporary directory, no network: every outbound call answered
// by a stand-in), one company made once. Each input is one request: its first field picks the route (any of the route
// table's, its parameters filled from the second field), the method, and who asks (nobody, the company's key, the
// owner's session, the platform admin); the third field is the body, as sent.
// Findings: a 5xx answer (every bad request is the caller's: a 4xx); a JSON error without its sentence and code; the
// handler throwing instead of answering.
import { ROUTES } from "../../cloud/src/app.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "../../test/support/cloud.js";
import { fields, Finding } from "./util.js";

let world: Promise<{ c: TestCloud; t: TestTenant }> | null = null;
const setUp = () => (world ??= (async () => {
  const c = testCloud();
  c.env.outbound = async () => new Response("{}", { status: 200, headers: { "content-type": "application/json" } });
  const t = await c.tenant("fuzz");
  return { c, t };
})());

const METHODS = ["GET", "POST", "DELETE", "PUT", "PATCH", "HEAD"] as const;

export async function fuzz(data: Buffer): Promise<void> {
  if (data.length < 3) return;
  const { c, t } = await setUp();
  const [sel, params, body] = fields(data, 3) as [Buffer, Buffer, Buffer];
  // Two bytes: one alone reaches the first 256 routes only. The second is the field's fourth, so older seeds stay the same.
  const route = ROUTES[((sel[0] ?? 0) + 256 * (sel[3] ?? 0)) % ROUTES.length]!;
  const method = (sel[1] ?? 0) % 4 === 0 ? METHODS[(sel[1] ?? 0) % METHODS.length]! : route.method;
  const parts = params.toString("utf8").split("/");
  let k = 0;
  const path = route.path.replace(/\{[^}]+\}/g, () => encodeURIComponent(parts[k++] ?? "x").slice(0, 200) || "x");
  const who = (sel[2] ?? 0) % 4;
  const key = who === 1 ? t.key : who === 2 ? t.session : who === 3 ? ADMIN_TOKEN : null;
  let res: Awaited<ReturnType<TestCloud["req"]>>;
  try {
    res = await c.req(method, path, { key, ...(method === "GET" || method === "HEAD" ? {} : { raw: body.toString("utf8") }) });
  } catch (e) {
    throw new Finding(`${method} ${route.path} threw instead of answering`, e);
  }
  // A part this cloud was not given says so with its own code: an answer, not a fault. Only what the test cloud leaves out stands here.
  const notHere = res.status === 503 && (res.json as { code?: unknown } | null)?.code === "pilot_inbox_unset";
  if (res.status >= 500 && !notHere) throw new Finding(`${method} ${route.path} answered ${res.status}: ${JSON.stringify(res.json).slice(0, 300)}`);
  if (res.status >= 400 && res.res.headers.get("content-type")?.startsWith("application/json") && method !== "HEAD") {
    if (typeof res.json.error !== "string" || !res.json.error) throw new Finding(`${method} ${route.path} answered ${res.status} without its sentence`);
  }
}
