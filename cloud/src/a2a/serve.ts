// Both A2A versions at the same addresses (specification 1.0.0, 3.6.2: several versions may share one URL). This stands in
// front of the routes there are: bothVersions(routes, ...) gives the same routes back, three kinds of them wrapped.
//
//   POST /v1/a2a, POST /v1/agents/a2a   A2A-Version: 1.0 is put into 0.3's words (./v1.ts), answered by the same handler,
//                                       and put back; no version or 0.3 goes to the handler as it came; another is -32009.
//   GET  /.well-known/agent-card.json   the 1.0 card for a reader who asks for it, the 0.3 card for one who does not.
//
// `parts` are the methods and skills made beside the handler (./tasks.ts, ./statement.ts, ./push.ts, ./offers.ts), each written
// once in 0.3's words and so the same in both versions; at POST /v1/a2a only, for the supplier this key is bound to.
//
// Who may call is decided before this runs (../app.ts: the key, its supplier, its rate): a version changes no right, and
// nothing here approves, proposes or pays.
import { z } from "zod";
import { COUNTERPARTY_PER_MINUTE } from "../a2aCounterparty.js";
import { supplierOfA2aKey, withinRate, type Caller } from "../auth.js";
import { cardSigner, loadCardPq, signAgentCard } from "../cardSignature.js";
import { sha256Hex } from "../crypto.js";
import { agentCard } from "../discovery.js";
import type { Sql } from "../store.js";
import type { TenantDb } from "../tenant.js";
import { cardV1 } from "./card.js";
import { askedVersion, errorToV1, idOf, parseV1, resultToV1, V1_ERRORS, V1Refused, versionRefusal, type V03Error, type V03Request } from "./v1.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

export interface FrontCtx { req: Request; now: Date; caller: Caller | null; db: TenantDb | null; env: { sql: Sql; origin: string; version?: string; agentCardKey?: string } }
interface FrontRoute<C> { method: string; path: string; run: (c: C) => Promise<Response> }
interface FrontKit<C> { json(status: number, body: unknown): Response; text(c: C, maxBytes: number): Promise<string> }

/** A refusal of a method or skill made beside the handler: a code, a stable word and a sentence, as the handler's own. */
export class A2aFault extends Error {
  constructor(readonly code: number, readonly word: string, message: string) { super(message); this.name = "A2aFault"; }
}
/** What each part is told of its caller: the supplier its key is bound to. Every query of a part carries it and the company. */
export interface Supplier { binding: string; keyId: string; tenantId: string }
export interface FrontParts<C> {
  /** By 0.3 method name (tasks/list, tasks/pushNotificationConfig/...). */
  methods?: Readonly<Record<string, (c: C, who: Supplier, params: unknown) => Promise<unknown>>>;
  /** By skill name, in message/send's data part: answers a message's data. */
  skills?: Readonly<Record<string, (c: C, who: Supplier, args: Obj, messageId: string) => Promise<Obj>>>;
  /** The 0.3 card with what the parts add to it (skills, push notifications). */
  card?: (card: Obj) => Obj;
}

const SUPPLIER = "/v1/a2a", PUBLIC = "/v1/agents/a2a", CARDS = ["/.well-known/agent-card.json", "/.well-known/agent.json"];
/** The handlers' own cap on a body (POST /v1/a2a, POST /v1/agents/a2a). */
const MAX_BYTES = { [SUPPLIER]: 40_000, [PUBLIC]: 64_000 } as const;
const PUSH_SET = "tasks/pushNotificationConfig/set";
const COUNTERPARTY_EXTENSION = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/integrations/a2a.md#the-suppliers-agent";

/** The request again, its body already read. */
const again = <C extends FrontCtx>(c: C, body: string): C => ({ ...c, req: new Request(c.req.url, { method: "POST", headers: c.req.headers, body }) });

/** A message/send that names one of the parts' skills, or null: every other message is the handler's to read. */
const SkillSend = z.object({ message: z.object({ messageId: z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/), role: z.literal("user"), parts: z.array(z.record(z.string(), z.unknown())).min(1).max(4) }) });
function skillAsked(params: unknown): { skill: string; args: Obj; messageId: string } | null {
  const p = SkillSend.safeParse(params);
  const data = p.success ? p.data.message.parts.find((x) => x.kind === "data")?.data : undefined;
  if (!p.success || !isObj(data) || typeof data.skill !== "string") return null;
  const { skill, ...args } = data;
  return { skill, args, messageId: p.data.message.messageId };
}

/** What a part answers to this request, in 0.3's words; null when no part is asked. */
async function ownAnswer<C extends FrontCtx>(c: C, parts: FrontParts<C>, b: V03Request): Promise<Obj | null> {
  const binding = c.caller?.kind === "key" ? supplierOfA2aKey(c.caller.purpose) : null;
  if (!c.caller || !c.db || !binding) return null;
  const who: Supplier = { binding, keyId: c.caller.principal, tenantId: c.db.tenantId };
  const asked = b.method === "message/send" ? skillAsked(b.params) : null;
  const method = Object.hasOwn(parts.methods ?? {}, b.method) ? parts.methods![b.method]! : null;
  const skill = asked && Object.hasOwn(parts.skills ?? {}, asked.skill) ? parts.skills![asked.skill]! : null;
  if (!method && !skill) return null;
  const fail = (code: number, word: string, message: string): Obj => ({ jsonrpc: "2.0", id: b.id, error: { code, message, data: { code: word } } });
  // The handler's own limit and its own bucket: a key has one allowance, whichever method it spends it on.
  if (!(await withinRate(c.env.sql, `a2a-cp:${who.tenantId}:${who.keyId}`, c.now, { windowSec: 60, max: COUNTERPARTY_PER_MINUTE }))) return fail(V1_ERRORS.invalidRequest, "rate_limited", `at most ${COUNTERPARTY_PER_MINUTE} requests a minute with one key; wait a minute`);
  try {
    if (method) return { jsonrpc: "2.0", id: b.id, result: await method(c, who, b.params ?? {}) };
    const data = await skill!(c, who, asked!.args, asked!.messageId);
    return { jsonrpc: "2.0", id: b.id, result: { kind: "message", role: "agent", messageId: `msg_${crypto.randomUUID().replace(/-/g, "")}`, parts: [{ kind: "data", data }] } };
  } catch (e) {
    if (e instanceof A2aFault) return fail(e.code, e.word, e.message);
    throw e;
  }
}

/** The 0.3 extended card's word on whom the key speaks for, as a 1.0 extension's params (4.6): 1.0 has no free fields. */
function extendedV1<C>(card: Obj, parts: FrontParts<C>): Obj {
  const params = card["x-purser-counterparty"], caps = isObj(card.capabilities) ? card.capabilities : {};
  const extensions = [...(Array.isArray(caps.extensions) ? caps.extensions : []), ...(params ? [{ uri: COUNTERPARTY_EXTENSION, description: "The company and the one supplier this key speaks for. Approving a payment is never one of its skills.", required: false, params }] : [])];
  return cardV1({ ...card, capabilities: { ...caps, extensions } }, { push: offersPush(parts) });
}
const offersPush = <C>(parts: FrontParts<C>): boolean => Object.hasOwn(parts.methods ?? {}, PUSH_SET);

async function rpcRoute<C extends FrontCtx>(c: C, r: FrontRoute<C>, kit: FrontKit<C>, parts: FrontParts<C>): Promise<Response> {
  // Not JSON: the route's own refusal (415), in both versions.
  if (!/^application\/json\s*(?:;|$)/i.test((c.req.headers.get("content-type") ?? "").trim())) return r.run(c);
  const asked = askedVersion(c.req);
  const text = await kit.text(c, r.path === SUPPLIER ? MAX_BYTES[SUPPLIER] : MAX_BYTES[PUBLIC]);
  if (!asked.ok) return kit.json(200, versionRefusal(idOf(text)));
  const mine = r.path === SUPPLIER ? parts : {};

  if (asked.version === "0.3") {
    const b = ((): unknown => { try { return JSON.parse(text); } catch { return null; } })();
    const own = isObj(b) && b.jsonrpc === "2.0" && (typeof b.id === "string" || Number.isInteger(b.id)) && typeof b.method === "string" ? await ownAnswer(c, mine, b as unknown as V03Request) : null;
    if (own) return kit.json(200, own);
    const out = await r.run(again(c, text));
    if (!parts.card || !text.includes("getAuthenticatedExtendedCard")) return out;
    const j = await out.clone().json().catch(() => null) as Obj | null;
    return isObj(j?.result) && "skills" in j.result ? kit.json(out.status, { ...j, result: parts.card(j.result) }) : out;
  }

  let id: string | number | null = null;
  try {
    const q = parseV1(text);
    id = q.id;
    /** The answer in 0.3's words: a part's, or the handler's. A status of its own (a 4xx) is thrown up as it is. */
    const answered = async (b: V03Request): Promise<Obj> => {
      const own = await ownAnswer(c, mine, b);
      if (own) return own;
      const out = await r.run(again(c, JSON.stringify(b)));
      if (out.status !== 200) throw new Passed(out);
      return await out.json() as Obj;
    };
    if (q.taskId !== null) {
      // 3.4.2: a message to a task. One that is not this supplier's is not found; its own takes no message (3.1.1).
      const seen = await answered({ jsonrpc: "2.0", id: q.id, method: "tasks/get", params: { id: q.taskId } });
      if (isObj(seen.error)) return kit.json(200, errorToV1(id, seen.error as unknown as V03Error));
      throw new V1Refused(V1_ERRORS.unsupportedOperation, "an invoice's task takes no further message: ask how it stands with GetTask, and send a new invoice as a new message without a taskId. Nothing was filed");
    }
    const a = await answered(q.v03);
    if (isObj(a.error)) {
      const e = a.error as unknown as V03Error;
      // A method 1.0 knows and this address does not offer is unsupported, not unknown (3.3.4).
      return kit.json(200, errorToV1(id, e.code === V1_ERRORS.methodNotFound ? { ...e, code: V1_ERRORS.unsupportedOperation } : e));
    }
    if (q.method === "GetExtendedAgentCard") return kit.json(200, { jsonrpc: "2.0", id, result: extendedV1(parts.card ? parts.card(a.result as Obj) : a.result as Obj, parts) });
    return kit.json(200, { jsonrpc: "2.0", id, result: resultToV1(q.method, a.result) });
  } catch (e) {
    if (e instanceof Passed) return e.response;
    if (e instanceof V1Refused) return kit.json(200, errorToV1(e.o.id === undefined ? id : e.o.id, e));
    throw e;
  }
}
/** An answer the route gave with a status of its own: handed on unchanged. */
class Passed extends Error { constructor(readonly response: Response) { super("passed on"); } }

async function cardRoute<C extends FrontCtx>(c: C, r: FrontRoute<C>, kit: FrontKit<C>, parts: FrontParts<C>): Promise<Response> {
  const asked = askedVersion(c.req);
  const old = asked.ok && asked.version === "0.3";
  // The route's own answer, for its headers (its cache time, its origin rule, whether it is signed).
  const base = await r.run(c);
  if (base.status !== 200) return base;
  let text: string;
  if (old && !parts.card) text = await base.text();
  else {
    if (c.env.agentCardKey) await loadCardPq();
    const signer = cardSigner(c.env.agentCardKey);
    // Made again, not read back: its words on the signature are the signer's, its own signatures are left out.
    const plain = Object.fromEntries(Object.entries(agentCard(c.env.origin, c.env.version ?? "dev", signer)).filter(([k]) => k !== "signatures"));
    const card03 = parts.card ? parts.card(plain) : plain;
    // A reader of a version not spoken here gets the newest card: it says which are (3.6.2, 8.3).
    const card = old ? card03 : cardV1(card03, { push: offersPush(parts) });
    text = JSON.stringify(signer ? signAgentCard(card, signer) : card);
  }
  const headers = new Headers(base.headers);
  // 8.6: an ETag of the card's own bytes. Two cards at one address: a cache keeps them apart by the version asked for.
  const tag = `"${(await sha256Hex(text)).slice(0, 32)}"`;
  headers.set("etag", tag);
  headers.append("vary", "A2A-Version");
  // Some shared caches pass over Vary, and would hand one version's card to the other's reader: only the reader's own keeps it.
  headers.set("cache-control", (headers.get("cache-control") ?? "no-store").replace(/\bpublic\b/, "private"));
  if ((c.req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim().replace(/^W\//, "") === tag)) { headers.delete("content-type"); return new Response(null, { status: 304, headers }); }
  return new Response(text, { status: 200, headers });
}

/** The same routes, the A2A ones speaking both versions; every other route untouched. */
export function bothVersions<C extends FrontCtx, R extends FrontRoute<C>>(routes: readonly R[], kit: FrontKit<C>, parts: FrontParts<C> = {}): R[] {
  return routes.map((r) => {
    if (r.method === "POST" && (r.path === SUPPLIER || r.path === PUBLIC)) return { ...r, run: (c: C) => rpcRoute(c, r, kit, parts) };
    if (r.method === "GET" && CARDS.includes(r.path)) return { ...r, run: (c: C) => cardRoute(c, r, kit, parts) };
    return r;
  });
}
