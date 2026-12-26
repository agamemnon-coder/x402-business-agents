// A check of tenant separation against a running Purser Cloud (P26-011; money-path rule 4): two throwaway sandbox companies,
// each with an admin key, and every route of the code (cloud/src/app.ts ROUTES) asked for one company's records with the
// other's key, both ways. The list is the code's own, so a new route is asked from the day it is written. docs/runbook.md
// "Tenant check". npm run cloud:tenant-check runs it; test/tenant-check.test.ts holds that it finds a route that forgets.
//
//   reads    every GET route: without an id its answer may hold nothing that only the other company has; with one of the
//            other's ids it may not answer at all.
//   writes   only a route that names a record in its path, with an empty body and the other's id: it must refuse. A write that
//            names none acts on the caller's own company (closing it, for one), so it is never sent.
// It refuses a company that is not a sandbox. It prints routes, statuses and counts: never a key, an id's content or an answer.
// What it cannot reach with a key, a route only a signed-in person may use, it says as such.

export interface CheckRoute { method: string; path: string; need: string }
export interface Leak { route: string; as: "A" | "B"; status: number; why: "answered another company's id" | "holds another company's data" | "wrote with another company's id" }
export interface TenantReport { ok: boolean; asked: number; routes: number; answered: number; leaks: Leak[]; refused_first: string[]; not_asked: Record<string, number> }

export class CheckRefused extends Error {}
type Ask = (url: string, init: RequestInit) => Promise<Response>;

/** A string that names one record and nothing else: an id with a random part, a hash, a key's or a passkey's id. Names and codes are left out: two sandboxes draw their practice suppliers from one list. */
const NAMES_ONE = /^(?:[0-9a-f]{64}|[a-z]{1,8}_[A-Za-z0-9_-]{8,80}|k[A-Za-z0-9]{12}|[A-Za-z0-9_-]{22,64})$/;
/** At most this many of the other's ids per route: one of each kind first. */
const IDS_PER_ROUTE = 6;

/** Every string in an answer that names one record. */
function namesIn(v: unknown, out: Set<string>): void {
  if (typeof v === "string") { if (NAMES_ONE.test(v)) out.add(v); }
  else if (Array.isArray(v)) for (const x of v) namesIn(x, out);
  else if (v && typeof v === "object") for (const x of Object.values(v)) namesIn(x, out);
}
const kindOf = (id: string): string => (/^[0-9a-f]{64}$/.test(id) ? "sha256" : /^([A-Za-z]+[_-])/.exec(id)?.[1] ?? (/^k[A-Za-z0-9]{12}$/.test(id) ? "key" : "other"));

export async function tenantCheck(o: { origin: string; keyA: string; keyB: string; routes: readonly CheckRoute[]; fetch?: Ask; wait?: (ms: number) => Promise<void> }): Promise<TenantReport> {
  const doFetch: Ask = o.fetch ?? ((u, i) => fetch(u, i)), wait = o.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let asked = 0;
  const ask = async (key: string, method: string, path: string): Promise<{ status: number; text: string }> => {
    const send = () => { asked++; return doFetch(`${o.origin}${path}`, { method, headers: { authorization: `Bearer ${key}`, origin: o.origin, ...(method === "GET" ? {} : { "content-type": "application/json" }) }, ...(method === "GET" ? {} : { body: "{}" }) }); };
    let res = await send();
    if (res.status === 429) { await wait(61_000); res = await send(); }
    return { status: res.status, text: await res.text() };
  };
  const who = async (name: string, key: string): Promise<string> => {
    const r = await ask(key, "GET", "/v1/me");
    let me: { tenant?: { id?: unknown } | string; tenant_id?: unknown; sandbox?: { on?: unknown } | null } = {};
    try { me = JSON.parse(r.text) as typeof me; } catch { /* no JSON: refused below */ }
    const id = typeof me.tenant === "object" ? me.tenant?.id : me.tenant_id ?? me.tenant;
    if (r.status !== 200 || typeof id !== "string") throw new CheckRefused(`company ${name}: its key does not work here (${r.status})`);
    if (me.sandbox?.on !== true) throw new CheckRefused(`company ${name} is not a sandbox: this check is only ever run on throwaway sandbox companies`);
    return id;
  };
  const idA = await who("A", o.keyA), idB = await who("B", o.keyB);
  if (idA === idB) throw new CheckRefused("both keys are of one company: the check needs two");

  const mine = o.routes.filter((r) => r.need !== "public" && r.need !== "platform");
  const lists = mine.filter((r) => r.method === "GET" && !r.path.includes("{")), byId = mine.filter((r) => r.method === "GET" && r.path.includes("{")), writes = mine.filter((r) => r.method !== "GET" && r.path.includes("{"));
  /** A company's own lists, and for each name in them the routes that showed it. */
  const own = async (key: string): Promise<{ seen: Map<string, Set<string>>; answers: Map<string, { status: number; text: string }> }> => {
    const seen = new Map<string, Set<string>>(), answers = new Map<string, { status: number; text: string }>();
    for (const r of lists) {
      const a = await ask(key, "GET", r.path), names = new Set<string>();
      answers.set(r.path, a);
      if (a.status === 200) { try { namesIn(JSON.parse(a.text), names); } catch { /* a page or a CSV: looked at as text below */ } }
      for (const n of names) seen.set(n, (seen.get(n) ?? new Set()).add(r.path));
    }
    return { seen, answers };
  };
  type Seen = Map<string, Set<string>>;
  const A = await own(o.keyA), B = await own(o.keyB);
  /**
   * What is only `of` this company's, as far as the routes other than `but` say. A route that shows everybody everything
   * shows both companies the same, so it may not decide whose a name is: the others do.
   */
  const only = (of: Seen, not: Seen, id: string, but: string): Set<string> => {
    const elsewhere = (m: Seen, n: string) => [...(m.get(n) ?? [])].some((r) => r !== but);
    return new Set([id, ...[...of.keys()].filter((n) => elsewhere(of, n) && !elsewhere(not, n))]);
  };
  const onlyA = only(A.seen, B.seen, idA, ""), onlyB = only(B.seen, A.seen, idB, "");
  if (onlyA.size < 2 || onlyB.size < 2) throw new CheckRefused("a company has nothing of its own yet: give each one a practice invoice first, or the check proves nothing");

  const leaks: Leak[] = [], reached = new Set<string>(), refused = new Set<string>();
  const look = (as: "A" | "B", others: Set<string>, r: CheckRoute, a: { status: number; text: string }, sent: string | null): void => {
    const route = `${r.method} ${r.path}`, good = a.status >= 200 && a.status < 300;
    if (a.status === 401 || a.status === 403) refused.add(route); else reached.add(route);
    const holds = [...others].some((s) => s !== sent && a.text.includes(s));
    const why = holds ? "holds another company's data" : good && sent !== null ? (r.method === "GET" ? "answered another company's id" : "wrote with another company's id") : null;
    if (why && !leaks.some((l) => l.route === route && l.as === as && l.why === why)) leaks.push({ route, as, status: a.status, why });
  };
  for (const [as, key, mineSeen, theirs, id, others] of [["A", o.keyA, A, B, idB, onlyB], ["B", o.keyB, B, A, idA, onlyA]] as const) {
    for (const r of lists) look(as, only(theirs.seen, mineSeen.seen, id, r.path), r, mineSeen.answers.get(r.path)!, null);
    const kinds = new Map<string, string[]>();
    for (const n of others) kinds.set(kindOf(n), [...(kinds.get(kindOf(n)) ?? []), n]);
    const some = [...kinds.values()].flatMap((l) => l.slice(0, 1)).concat([...kinds.values()].flatMap((l) => l.slice(1))).slice(0, Math.max(IDS_PER_ROUTE, kinds.size));
    for (const r of [...byId, ...writes]) for (const sent of some) look(as, others, r, await ask(key, r.method, r.path.replace(/\{[^}]+\}/g, encodeURIComponent(sent))), sent);
  }
  // Nothing a refused write was sent for may have changed: both companies still show what was theirs.
  for (const [as, key, before] of [["A", o.keyA, onlyA], ["B", o.keyB, onlyB]] as const) {
    const again = (await own(key)).seen, gone = [...before].filter((n) => !again.has(n) && n !== idA && n !== idB);
    if (gone.length) leaks.push({ route: "after all writes", as, status: 0, why: "wrote with another company's id" });
  }
  const count = (f: (r: CheckRoute) => boolean) => o.routes.filter(f).length;
  return { ok: leaks.length === 0, asked, routes: lists.length + byId.length + writes.length, answered: reached.size, leaks, refused_first: [...refused].filter((r) => !reached.has(r)).sort(),
    not_asked: { "public: no company's": count((r) => r.need === "public"), "the platform's own": count((r) => r.need === "platform"), "a write that names no record: it would change the asking company itself": count((r) => !["public", "platform"].includes(r.need) && r.method !== "GET" && !r.path.includes("{")) } };
}
