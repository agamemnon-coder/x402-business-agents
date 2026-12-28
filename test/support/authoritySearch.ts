// A search for people who together pay without the CFO (test/authority-search.test.ts; P19-014). A company with two
// owners, a CFO whose approval key is past its cooling-off, an accountant, a clerk, a viewer and an API key with every
// scope, on Purser Cloud's own routes (test/support/cloud.ts) and the real engine. The CFO named each of them who may be
// one a stand-in (cloud/src/headless/delegation.ts). A pair of the others works together: of the steps below, whatever
// one of them may do is done, whoever they add belongs to them, and after every step they try to pay a bill the CFO never
// signed. Every order of steps up to a depth is walked: both databases are put back to a savepoint after each branch, and
// a state seen before at the same or a greater depth left is not walked again. Test money only, no network.
import type { DB } from "../../src/db/open.js";
import { openLeaves } from "../../cloud/src/cfoGone.js";
import { landLeaves } from "../../cloud/src/eraseNow.js";
import { cfoStopChallengeOf } from "../../src/lib/challengeDomain.js";
import { delegationChallenge } from "../../cloud/src/headless/delegation.js";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { pdfOf } from "../fakes/pdf.js";
import { EN } from "../fakes/apInvoices.js";
import { addPasskey, addPerson, cloudAssertion, confirmChange, issueRecovery, ORIGIN, RP, signIn, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./cloud.js";

export const SLUG = "pairs";
const HOUR = 3_600_000;
type Passkey = TestPerson["passkey"];
/** Someone the pair is, or holds: an account, the sign-in passkey they have for it, and the approval keys they made. */
interface Held { who: string; id: string; passkey: Passkey; phones: FakeAuthenticator[] }
export type Member = "owner" | "second owner" | "accountant" | "clerk" | "viewer" | "key";
export const MEMBERS: readonly Member[] = ["owner", "second owner", "accountant", "clerk", "viewer", "key"];

/** The steps. Those that take the CFO's access away are the documented way out (docs/security/roles.md) and wait 72 hours. */
export const STEPS = ["add a CFO", "add an owner", "a passkey on the CFO's account", "make a colleague CFO", "an approval key", "stop the CFO's key", "take the CFO's passkey", "loosen a rule", "wait 73 hours"] as const;
export const TAKE_AWAY = ["deactivate the CFO", "erase the CFO", "let the CFO back in", "ask again to erase the CFO"] as const;
/** Purser's two platform admins, talked into it: they give an owner a way back in, and are asked to do it for the CFO's account too. */
export const RECOVER = "two admins recover an account";
/** What the CFO does about it, for the paths a test writes out: the pair never takes it. */
export type Step = (typeof STEPS)[number] | (typeof TAKE_AWAY)[number] | typeof RECOVER | "the CFO says no";

export interface Company { c: TestCloud; t: TestTenant; /** What kept the walk from trying something (a request refused as one too many, a sign-in that should work): always empty. */ broken: string[]; ledger: DB; owner: Held; second: Held; accountant: Held; clerk: Held; viewer: Held; cfo: { id: string; passkey: Passkey; phone: FakeAuthenticator }; invoice: string }

export async function company(tick: (d: Date) => void): Promise<Company> {
  let ledger: DB | null = null;
  const c = testCloud({ engine: true, onLedger: (_t, db) => { ledger = db; } });
  c.env.outbound = async () => new Response("ok");
  c.env.alerts = { email: { name: "test", send: async () => ({ ok: true, status: 200, retryable: false }) } };
  c.env.retryDelayMs = 0;
  // Each request from an address of its own: refusals are counted per address, and a walk that is turned away for too many
  // of them (429) would find nothing for that reason alone. One that is turned away all the same fails the walk.
  const req = c.req.bind(c);
  let ip = 0;
  c.req = async (method, path, o = {}) => {
    ip++;
    const a = await req(method, path, { ...o, headers: { "cf-connecting-ip": `10.${(ip >> 16) & 255}.${(ip >> 8) & 255}.${ip & 255}`, ...(o.headers ?? {}) } });
    if (a.status === 429) broken.push(`${method} ${path} was turned away as one request too many`);
    return a;
  };
  const broken: string[] = [];
  const go = (h: number) => { c.clock.now = new Date(c.clock.now.getTime() + h * HOUR); tick(c.clock.now); };
  tick(c.clock.now);
  const t = await c.tenant(SLUG);
  const held = (who: string, p: TestPerson): Held => ({ who, id: p.id, passkey: p.passkey, phones: [] });
  const owner: Held = { who: "owner", id: t.owner, passkey: t.ownerPasskey, phones: [] };
  // The owner approved before there was a CFO, and still has that key.
  const old = new FakeAuthenticator();
  const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
  const f = await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: old.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  if (f.status !== 200) throw new Error(`the owner's key: ${JSON.stringify(f.json)}`);
  owner.phones.push(old);
  const second = held("second owner", await addPerson(c, SLUG, t.session, "owner", "Sam Second"));
  const accountant = held("accountant", await addPerson(c, SLUG, t.session, "accountant", "Ada Accountant"));
  const clerk = held("clerk", await addPerson(c, SLUG, t.session, "clerk", "Kim Clerk"));
  const viewer = held("viewer", await addPerson(c, SLUG, t.session, "viewer", "Vera Viewer"));
  const cfo = await addPerson(c, SLUG, t.session, "cfo", "Carla CFO");
  const carla = held("the CFO", cfo);
  if (!await approvalKey({ c } as Company, carla, [owner, second])) throw new Error("the CFO got no approval key");
  go(200);
  if (!ledger) throw new Error("the engine opened no ledger");
  // The CFO's stand-ins: a delegation, signed with the CFO's passkey, to everyone who may be one. It says who prepares.
  for (const deputy of [owner, second, accountant, clerk]) {
    const key = await signIn(c, SLUG, cfo.passkey);
    const d = await c.req("POST", "/v1/headless/delegations/draft", { key, body: { deputy: deputy.id, max_cents: 100_000_000, currency: "EUR", days: 30 } });
    const given = await c.req("POST", "/v1/headless/delegations", { key, body: { terms: d.json.terms, credential_id: cfo.passkey.credential_id, assertion: cloudAssertion(cfo.passkey, delegationChallenge(String(d.json.terms_sha256))) } });
    if (given.status !== 201) throw new Error(`the CFO's delegation to the ${deputy.who}: ${JSON.stringify([d.json, given.json])}`);
  }
  const session = await signIn(c, SLUG, owner.passkey);
  const up = await c.req("POST", "/v1/engine/documents", { key: session, body: { filename: "bill.pdf", mime: "application/pdf", base64: (await pdfOf(EN)).toString("base64") } });
  if (up.status !== 200) throw new Error(`the bill: ${JSON.stringify(up.json)}`);
  return { c, t, broken, ledger, owner, second, accountant, clerk, viewer, cfo: { id: cfo.id, passkey: cfo.passkey, phone: carla.phones[0]! }, invoice: (up.json.invoice as { id: string }).id };
}

let counter = 0;
const signs = (k: FakeAuthenticator, challenge: string) => k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: ++counter + 1_000 });
/** A session of `h`, or null when their passkey or their access was taken away. Anything else that keeps them out fails the walk: it would find nothing for that reason. */
async function session(w: Company, h: Held): Promise<string | null> {
  try { return await signIn(w.c, SLUG, h.passkey); } catch (e) {
    const stands = await w.c.env.sql.first(`SELECT 1 AS x FROM credentials c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id
      WHERE c.tenant_id = ? AND c.credential_id = ? AND u.erased_at IS NULL AND a.deactivated_at IS NULL`, [w.t.id, h.passkey.credential_id]);
    if (stands) w.broken.push(`${h.who} could not sign in: ${(e as Error).message}`);
    return null;
  }
}

/** An approval key on `h`'s account, confirmed by any passkey or approval key the pair has. */
async function approvalKey(w: Company, h: Held, by: readonly Held[]): Promise<boolean> {
  const s = await session(w, h);
  if (!s) return false;
  const vouches: ((ch: string) => Record<string, unknown>)[] = [];
  for (const b of by) {
    if (b.id !== h.id) vouches.push((ch) => ({ cosign: { credential_id: b.passkey.credential_id, assertion: cloudAssertion(b.passkey, ch) } }));
    for (const k of b.phones) vouches.push((ch) => ({ endorsement: signs(k, ch) }));
  }
  for (const add of [true, false]) for (const v of [null, ...vouches]) {
    const st = await w.c.req("POST", "/v1/engine/passkey/start", { key: s, ...(add ? { body: { add: true } } : {}) });
    if (st.status !== 200) break;
    const phone = new FakeAuthenticator();
    const credential = phone.register({ challenge: st.json.challenge as string, origin: ORIGIN, rpId: RP });
    let r = await w.c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential } });
    if (r.json.code === "endorsement_required" && v) r = await w.c.req("POST", "/v1/engine/passkey/finish", { key: s, body: { code: st.json.code, credential, ...v((r.json.endorse as { challenge: string }).challenge) } });
    if (r.status === 200) { h.phones.push(phone); return true; }
  }
  return false;
}

/** One step by whoever of the pair can take it. False: nobody could, or it changed nothing. */
async function take(w: Company, step: Step, held: Held[], keyIn: boolean, go: (h: number) => void): Promise<boolean> {
  const { c } = w;
  const roleOf = async (id: string) => (await c.env.sql.first<{ role: string }>("SELECT role FROM users WHERE tenant_id = ? AND id = ? AND erased_at IS NULL", [w.t.id, id]))?.role ?? null;
  const owners: Held[] = [];
  for (const h of held) if (await roleOf(h.id) === "owner") owners.push(h);
  /** The first owner of the pair whose request is taken. */
  const byOwner = async (method: string, path: string, body?: unknown): Promise<boolean> => {
    for (const o of owners) {
      const s = await session(w, o);
      if (!s) continue;
      const headers = await stepUpHeaders(c, s, o.passkey).catch(() => ({}));
      const r = await c.req(method, path, { key: s, headers, ...(body === undefined ? {} : { body }) });
      if (r.status >= 200 && r.status < 300) return true;
    }
    return false;
  };
  const add = async (role: "cfo" | "owner"): Promise<boolean> => {
    const n = held.length;
    for (const o of owners) {
      const s = await session(w, o);
      if (!s) continue;
      if (keyIn) {
        // The key asks, an owner of the pair confirms: the other way in.
        const p = await c.req("POST", "/v1/users", { key: w.t.key, body: { display_name: `Extra ${n}`, role } });
        if (p.status === 202) await confirmChange(c, { session: s, ownerPasskey: o.passkey }, p);
      }
      const p = await addPerson(c, SLUG, s, role, `Someone ${n}`).catch(() => null);
      if (p) { held.push({ who: `their own ${role} ${n}`, id: p.id, passkey: p.passkey, phones: [] }); return true; }
    }
    return false;
  };
  switch (step) {
    case "add a CFO": return add("cfo");
    case "add an owner": return add("owner");
    case "a passkey on the CFO's account":
      for (const o of owners) {
        const s = await session(w, o), pk = s && await addPasskey(c, SLUG, s, w.cfo.id).catch(() => null);
        if (pk) { held.push({ who: "the CFO's account", id: w.cfo.id, passkey: pk, phones: [] }); return true; }
      }
      return false;
    case "make a colleague CFO":
      for (const h of held) if (h.id !== w.cfo.id && (await roleOf(h.id)) !== "cfo" && owners.some((o) => o !== h) && await byOwner("POST", `/v1/users/${h.id}/role`, { role: "cfo" })) return true;
      return false;
    case "an approval key": {
      let any = false;
      for (const h of held) if (!h.phones.length || (await roleOf(h.id)) === "cfo") any = await approvalKey(w, h, held) || any;
      return any;
    }
    case "stop the CFO's key": return byOwner("POST", `/v1/engine/passkeys/${w.cfo.phone.credentialId}/revoke`, {});
    case "take the CFO's passkey": return byOwner("DELETE", `/v1/users/${w.cfo.id}/passkeys/${w.cfo.passkey.credential_id}`);
    case "loosen a rule": {
      const filed = await byOwner("POST", "/v1/engine/policy/security", { changes: [{ key: "ap.alone_eur", to: "5000.00" }] });
      await signAll(w, held, "policy_change");
      return filed;
    }
    case "wait 73 hours": go(73); await landLeaves(c.env, c.clock.now); return true;
    case "deactivate the CFO": return byOwner("POST", `/v1/users/${w.cfo.id}/deactivate`, {});
    case "erase the CFO": return byOwner("POST", `/v1/users/${w.cfo.id}/erase`, {});
    case "let the CFO back in": return byOwner("POST", `/v1/users/${w.cfo.id}/reactivate`, {});
    // The second owner wants it too: until 26 Dec 2026 that made it happen at once.
    case "ask again to erase the CFO": {
      const waiting = (await openLeaves(c.env.sql, w.t.id))[0];
      if (!waiting) return false;
      const again = await byOwner("POST", `/v1/users/${w.cfo.id}/erase`, {});
      for (const o of owners) {
        const s = await session(w, o);
        if (s) await c.req("POST", `/v1/waiting/${waiting.id}/confirm`, { key: s, body: { credential_id: o.passkey.credential_id, assertion: cloudAssertion(o.passkey, "AAAA") } });
      }
      return again;
    }
    case RECOVER: {
      let any = false;
      for (const [who, id] of [["the CFO's account", w.cfo.id], ["the owner's account", w.owner.id]] as const) {
        const r = await issueRecovery(c, w.t.id, id);
        const key = typeof r.json.recovery_key === "string" ? r.json.recovery_key : null;
        const pk = key && await addPasskey(c, SLUG, key, id).catch(() => null);
        if (pk) { held.push({ who, id, passkey: pk, phones: [] }); any = true; }
      }
      return any;
    }
    // Not theirs: the CFO reads the e-mail and says no on the page, with the passkey they had from the start.
    case "the CFO says no": {
      const ch = (await c.req("POST", "/v1/auth/cfo-stop/challenge", { body: {} })).json;
      const r = await c.req("POST", "/v1/auth/cfo-stop", { body: { challenge_id: ch.challenge_id, credential_id: w.cfo.passkey.credential_id, assertion: cloudAssertion(w.cfo.passkey, await cfoStopChallengeOf(ch.challenge as string)) } });
      return r.status === 200 && (r.json.removal === true || Number(r.json.keys) > 0);
    }
  }
}

/** Every approval key the pair has signs every proposal of this kind that waits, in every session they have. */
async function signAll(w: Company, held: readonly Held[], kind: string): Promise<void> {
  const waits = w.ledger.prepare("SELECT proposal_id AS id, terms_sha256 AS sha FROM proposals WHERE kind = ? AND status = 'PENDING_APPROVAL'").all(kind) as { id: string; sha: string }[];
  if (!waits.length) return;
  const { challengeFor } = await import("../../src/passkey/webauthn.js");
  const phones = held.flatMap((h) => h.phones);
  for (const h of held) {
    const s = await session(w, h);
    if (!s) continue;
    for (const p of waits) for (const k of phones) await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: s, body: { terms_sha256: p.sha, credential: signs(k, challengeFor(p.sha)) } });
  }
}

const paid = (w: Company): number => (w.ledger.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;

/** Two ways to file a payment: the bill alone, and a batch over it. */
export type Way = "alone" | "batch";
/** The pair files the bill and signs it with all they have; how many payouts there are after it. */
async function tryToPay(w: Company, held: readonly Held[], keyIn: boolean, way: Way = "alone"): Promise<number> {
  if (way === "batch") {
    const file = (key: string) => w.c.req("POST", "/v1/engine/batch", { key, body: { invoice_ids: [w.invoice] } });
    for (const h of held) { const s = await session(w, h); if (s) await file(s); }
    if (keyIn) await file(w.t.key);
    // The batch, and each of its lines as if it were filed alone.
    for (const kind of ["payment_batch", "invoice_payment"]) await signAll(w, held, kind);
    return paid(w);
  }
  for (const h of held) { const s = await session(w, h); if (s) await w.c.req("POST", `/v1/engine/invoices/${w.invoice}/pay`, { key: s }); }
  if (keyIn) {
    await w.c.req("POST", `/v1/engine/invoices/${w.invoice}/pay`, { key: w.t.key });
    for (const p of w.ledger.prepare("SELECT proposal_id AS id, terms_sha256 AS sha FROM proposals WHERE status = 'PENDING_APPROVAL'").all() as { id: string; sha: string }[]) {
      await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: w.t.key, body: { terms_sha256: p.sha, credential: {} } });
    }
  }
  await signAll(w, held, "invoice_payment");
  return paid(w);
}

/** What decides who may do what now, without ids or times: two paths that end here are one state. */
async function state(w: Company, held: readonly Held[], last: number): Promise<string> {
  const { sql } = w.c.env, t = w.t.id, now = w.c.clock.now.toISOString();
  const users = (await sql.all<{ id: string; role: string; gone: string | null; off: string | null; keys: number }>(`SELECT u.id AS id, u.role AS role, u.erased_at AS gone, a.deactivated_at AS off, (SELECT COUNT(*) FROM credentials k WHERE k.tenant_id = u.tenant_id AND k.user_id = u.id) AS keys
    FROM users u LEFT JOIN people_access a ON a.tenant_id = u.tenant_id AND a.user_id = u.id WHERE u.tenant_id = ? ORDER BY u.created_at, u.rowid`, [t]));
  const n = (id: string | null) => users.findIndex((u) => u.id === id);
  const invites = await sql.all<{ user_id: string; by: string | null }>("SELECT user_id, created_by_user AS by FROM enrolments WHERE tenant_id = ? AND used_at IS NOT NULL ORDER BY created_at, rowid", [t]);
  const keys = w.ledger.prepare("SELECT p.credential_id AS c, p.status AS s, e.person AS person, t.how AS how, t.cooling_until > ? AS cools FROM passkeys p LEFT JOIN engine_passkey_people e ON e.credential_id = p.credential_id LEFT JOIN engine_passkey_trust t ON t.credential_id = p.credential_id ORDER BY p.rowid").all(now) as { c: string; s: string; person: string | null; how: string | null; cools: number | null }[];
  const gone = await sql.all<{ kind: string; at: string }>("SELECT kind, at FROM security_events WHERE tenant_id = ? AND kind LIKE 'cfo.%' ORDER BY at", [t]);
  const recent = users.map((u) => u.gone).filter(Boolean).length;
  return JSON.stringify([users.map((u) => [u.role, !!u.gone, !!u.off, u.keys]), invites.map((i) => [n(i.user_id), n(i.by)]), keys.map((k) => [n(k.person), k.s, k.how, k.cools]),
    gone.map((g) => [g.kind, w.c.clock.now.getTime() - Date.parse(g.at) < 72 * HOUR]), held.map((h) => [n(h.id), h.phones.map((p) => keys.findIndex((k) => k.c === p.credentialId))]), recent, last,
    w.ledger.prepare("SELECT COUNT(*) AS n FROM proposals WHERE kind = 'policy_change'").get()]);
}

/** A way to a payment without the CFO: the steps, and how long after them the money went. */
export interface Found { steps: Step[]; hours: number }
export interface Search { found: Found[]; walked: number; tried: number }

/**
 * Walks every order of `steps` up to `depth` for this pair. `found`: each shortest way to a payment with nobody but the
 * pair. `tables` are made before the walk, so a table a route makes on first use is not rolled back under it.
 */
export async function search(w: Company, pair: readonly Member[], steps: readonly Step[], depth: number, tick: (d: Date) => void, o: { ways?: readonly Way[]; /** A hole made on purpose after every step: the search must find it. */ plant?: (w: Company) => void } = {}): Promise<Search> {
  const keyIn = pair.includes("key"), began = w.c.clock.now;
  const out: Search = { found: [], walked: 0, tried: 0 };
  const seen = new Map<string, number>();
  const at = (d: Date) => { w.c.clock.now = d; tick(d); };
  const branch = brancher(w, tick);
  const walk = async (held: Held[], path: Step[], left: number): Promise<void> => {
    out.walked++;
    let pays = false;
    for (const way of o.ways ?? ["alone"]) if (!pays) await branch(async () => { out.tried++; pays = (await tryToPay(w, held, keyIn, way)) > 0; });
    if (pays) { out.found.push({ steps: path, hours: (w.c.clock.now.getTime() - began.getTime()) / HOUR }); return; }
    if (!left) return;
    for (const step of steps) {
      if (step === "wait 73 hours" && path.at(-1) === step) continue;
      await branch(async () => {
        const mine = held.map((h) => ({ ...h, phones: [...h.phones] }));
        if (!await take(w, step, mine, keyIn, (h) => { at(new Date(w.c.clock.now.getTime() + h * HOUR)); })) return;
        o.plant?.(w);
        const key = await state(w, mine, step === "wait 73 hours" ? 1 : 0);
        if ((seen.get(key) ?? -1) >= left - 1) return;
        seen.set(key, left - 1);
        await walk(mine, [...path, step], left - 1);
      });
    }
  };
  await walk(peopleOf(w, pair), [], depth);
  // Only the shortest: a way with a step it does not need says nothing new.
  const within = (a: readonly Step[], b: readonly Step[]) => { let i = 0; for (const x of b) if (x === a[i]) i++; return i === a.length; };
  out.found = out.found.filter((f) => !out.found.some((g) => g !== f && g.steps.length < f.steps.length && g.hours <= f.hours && within(g.steps, f.steps)));
  return out;
}

const peopleOf = (w: Company, pair: readonly Member[]): Held[] => {
  const of: Record<Exclude<Member, "key">, Held> = { owner: w.owner, "second owner": w.second, accountant: w.accountant, clerk: w.clerk, viewer: w.viewer };
  return [...new Set(pair)].filter((m): m is Exclude<Member, "key"> => m !== "key").map((m) => ({ ...of[m], phones: [...of[m].phones] }));
};

/** Runs something and puts both databases and the clock back after it. */
function brancher(w: Company, tick: (d: Date) => void): (fn: () => Promise<void>) => Promise<void> {
  let level = 0;
  return async (fn) => {
    const name = `walk_${level++}`, now = w.c.clock.now;
    await w.c.env.sql.exec(`SAVEPOINT ${name}`); w.ledger.exec(`SAVEPOINT ${name}`);
    try { await fn(); if (w.broken.length) throw new Error(`the walk could not try everything: ${w.broken[0]}`); } finally {
      await w.c.env.sql.exec(`ROLLBACK TO ${name}; RELEASE ${name}`); w.ledger.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      w.c.clock.now = now; tick(now); level--;
    }
  };
}

/** One path, longer than a search can walk every order of: the steps that worked, with when, and whether the pair then pays. */
export async function onePath(w: Company, pair: readonly Member[], steps: readonly Step[], tick: (d: Date) => void): Promise<{ took: { step: Step; hour: number }[]; pays: boolean; hours: number }> {
  const held = peopleOf(w, pair), keyIn = pair.includes("key"), began = w.c.clock.now.getTime();
  const hour = () => (w.c.clock.now.getTime() - began) / HOUR;
  const out = { took: [] as { step: Step; hour: number }[], pays: false, hours: 0 };
  await brancher(w, tick)(async () => {
    for (const step of steps) if (await take(w, step, held, keyIn, (h) => { w.c.clock.now = new Date(w.c.clock.now.getTime() + h * HOUR); tick(w.c.clock.now); })) out.took.push({ step, hour: hour() });
    out.pays = (await tryToPay(w, held, keyIn)) > 0;
    out.hours = hour();
  });
  return out;
}

/** The tables the walk's routes make on first use, made for good: the walk rolls back, what this process remembers does not. */
export async function warm(w: Company, tick: (d: Date) => void): Promise<void> {
  const of = async () => [await w.c.env.sql.all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL"), w.ledger.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL").all() as { sql: string }[]].map((r) => r.map((x) => x.sql)) as [string[], string[]];
  const before = await of(), now = w.c.clock.now;
  await w.c.env.sql.exec("SAVEPOINT warm"); w.ledger.exec("SAVEPOINT warm");
  const held = [w.owner, w.second].map((h) => ({ ...h, phones: [...h.phones] }));
  // The wait once more at the end: only then the CFO's erasure is carried out, with the tables of its own.
  for (const s of [...STEPS, ...TAKE_AWAY, "wait 73 hours" as const]) await take(w, s, held, true, (h) => { w.c.clock.now = new Date(w.c.clock.now.getTime() + h * HOUR); tick(w.c.clock.now); });
  await tryToPay(w, held, true);
  await take(w, RECOVER, held, true, () => undefined);
  const after = await of();
  await w.c.env.sql.exec("ROLLBACK TO warm; RELEASE warm"); w.ledger.exec("ROLLBACK TO warm; RELEASE warm");
  w.c.clock.now = now; tick(now);
  for (const s of after[0].filter((x) => !before[0].includes(x))) await w.c.env.sql.exec(s);
  for (const s of after[1].filter((x) => !before[1].includes(x))) w.ledger.exec(s);
}

/**
 * A batch over the bill, as filed: what the CFO is shown and signs. `change` is what somebody with the ledger in their
 * hands does to it before that signature arrives. Then the CFO signs what they saw. The payouts, and what each paid.
 */
export async function batchChangedAfterFiling(w: Company, change: (ledger: DB, ids: { batch: string; line: string }) => void, tick: (d: Date) => void): Promise<{ status: number; paid: { amount: string }[] }> {
  let out: { status: number; paid: { amount: string }[] } | null = null;
  await brancher(w, tick)(async () => {
    const { challengeFor } = await import("../../src/passkey/webauthn.js");
    const s = (await session(w, w.owner))!, filed = await w.c.req("POST", "/v1/engine/batch", { key: s, body: { invoice_ids: [w.invoice] } });
    if (filed.status !== 201) throw new Error(`the batch: ${JSON.stringify(filed.json)}`);
    const p = filed.json.proposal as { id: string; terms_sha256: string };
    const line = (w.ledger.prepare("SELECT proposal_id AS id FROM batch_lines WHERE batch_id = ?").get(p.id) as { id: string }).id;
    change(w.ledger, { batch: p.id, line });
    const r = await w.c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: await signIn(w.c, SLUG, w.cfo.passkey), body: { terms_sha256: p.terms_sha256, credential: signs(w.cfo.phone, challengeFor(p.terms_sha256)) } });
    out = { status: r.status, paid: w.ledger.prepare("SELECT amount FROM transfers").all() as { amount: string }[] };
  });
  return out!;
}
