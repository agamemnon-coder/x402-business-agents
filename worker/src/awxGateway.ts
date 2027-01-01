// The Airwallex gateway's kit11 side (Purser Cloud's actions, 14 Nov): the one place the sandbox key for Cloud's
// actions is used. Purser Cloud reaches it only through a service binding to the named entrypoint AwxGateway
// (./index.ts), which no HTTP request can reach. Each call is checked against the shared allow-list
// (src/airwallex/gateway.ts) before anything is sent, goes to the Airwallex sandbox host only, and answers Airwallex's
// JSON, or its code and trace id: never its words, the key or the token.
//
// Two locks on this side: without the key nothing is called, and anything but a read needs AWX_GATEWAY_WRITE=on (a
// plain var, off by default). Purser Cloud has its own switch and caps in front of this one (cloud/src/engine/awxGuard.ts).
import { KIT_FROZEN_WORDS, kitFrozen } from "../../src/lib/platformFreeze.js";
import { GATEWAY_SANDBOX_BASE, gatewayCheck, type GatewayAnswer, type GatewayRequest } from "../../src/airwallex/gatewayRules.js";
import { UNPROVEN_PREFIX, type CompanyKey } from "../../src/airwallex/gatewayProof.js";
import { learnKeys, MemoryDown, proofRefusal, type BatchAtBank, type ProofMemory } from "./awxProof.js";
import { apiVersionHeader } from "../../src/airwallex/apiVersion.js";

export interface GatewayEnv {
  /**
   * The sandbox key for Cloud's actions, Worker secrets the owner sets (never a file or a script here): AWX_ACT_* when
   * set, else the Worker's one sandbox key (worker/src/index.ts hands it in). It needs beneficiaries, FX, transfers and
   * batch transfers.
   */
  AWX_ACT_CLIENT_ID?: string;
  AWX_ACT_API_KEY?: string;
  /** "on": writes, simulations and money calls are allowed (reads always are, with a key). Off when missing. */
  AWX_GATEWAY_WRITE?: string;
  /**
   * "on": a money call without its proof (./awxProof.ts) is refused. Until then it is let through and written to the log,
   * so the two Workers can be deployed one after the other; a proof that does not hold is refused either way.
   */
  AWX_GATEWAY_PROOF?: string;
  /** "on": the platform freeze (src/lib/platformFreeze.ts): nothing but a read is sent. */
  PLATFORM_FREEZE?: string;
  /**
   * The gateway's own cap per minute (20 Nov): a Workers rate limiting binding (worker/wrangler.jsonc, 120 calls a
   * minute for all callers together), asked before every call. A refusal, or a limiter that fails, answers 429 and
   * nothing is sent. Purser Cloud's caps per token stay in front of it.
   */
  AWX_GATEWAY_LIMIT?: { limit(o: { key: string }): Promise<{ success: boolean }> };
}

const TIMEOUT_MS = 20_000;
const TOKEN_EARLY_MS = 60_000;
const TOKEN_MS = 25 * 60_000;
const plainId = (v: string | null) => (v && /^[A-Za-z0-9._:-]{1,128}$/.test(v) ? v : null);
const codeOf = (j: unknown) => {
  const c = (j as { code?: unknown } | null)?.code;
  return typeof c === "string" && /^[A-Za-z0-9_.-]{1,80}$/.test(c) ? c : null;
};

export class AwxGatewayDesk {
  private token: { value: string; until: number } | null = null;
  private readonly fetchImpl: typeof fetch;
  private readonly now: () => number;

  constructor(private readonly env: GatewayEnv, private readonly opts: { fetchImpl?: typeof fetch; now?: () => number; memory?: ProofMemory; hosts?: readonly string[] } = {}) {
    this.fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));
    this.now = opts.now ?? Date.now;
  }

  private key(): { id: string; key: string } | null {
    const id = this.env.AWX_ACT_CLIENT_ID;
    const key = this.env.AWX_ACT_API_KEY;
    return id && key ? { id, key } : null;
  }

  private async bearer(k: { id: string; key: string }): Promise<string | null> {
    if (this.token && this.token.until - TOKEN_EARLY_MS > this.now()) return this.token.value;
    this.token = null;
    const res = await this.fetchImpl(`${GATEWAY_SANDBOX_BASE}/authentication/login`, {
      method: "POST", headers: { "x-client-id": k.id, "x-api-key": k.key, "content-type": "application/json", ...apiVersionHeader("/authentication/login") }, signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const j = (await res.json().catch(() => null)) as { token?: unknown } | null;
    if (!res.ok || typeof j?.token !== "string") return null;
    this.token = { value: j.token, until: this.now() + TOKEN_MS };
    return j.token;
  }

  /** The batch and its items as Airwallex has them, read with the gateway's own key. */
  private async batchAtBank(id: string): Promise<BatchAtBank> {
    const [b, i] = [await this.call({ method: "GET", path: `/batch_transfers/${id}` }), await this.call({ method: "GET", path: `/batch_transfers/${id}/items`, query: { page_size: "1000" } })];
    if (!b.ok || !i.ok) throw new Error("the batch could not be read");
    return { metadata: (b.json as BatchAtBank).metadata, items: (i.json as { items?: unknown }).items };
  }

  /** Why a money call does not go out, by the gateway's own check of the signed terms and the signature; or null. */
  private async unproven(r: GatewayRequest): Promise<string | null> {
    if (!r.proof) {
      if (this.env.AWX_GATEWAY_PROOF === "on") return "a money call needs its signed terms and signature";
      console.log(JSON.stringify({ event: "awx_gateway.no_proof", path: r.path.replace(/[A-Za-z0-9_-]{20,}/g, "{id}") }));
      return null;
    }
    const memory = this.opts.memory;
    if (!memory) return this.env.AWX_GATEWAY_PROOF === "on" ? "the gateway's memory of proofs is not there" : null;
    let no: string | null;
    try { no = await proofRefusal(r, r.proof, { memory, now: new Date(this.now()), batchAtBank: () => this.batchAtBank(r.path.split("/")[2]!), ...(this.opts.hosts ? { hosts: this.opts.hosts } : {}) }); } catch (e) {
      if (!(e instanceof MemoryDown)) throw e;
      // The signature and the terms were found good. Where a proof is not asked for yet, the payment goes on, as it would without a memory.
      console.log(JSON.stringify({ event: "awx_gateway.memory_down", why: e.message }));
      if (this.env.AWX_GATEWAY_PROOF === "on") throw e;
      return null;
    }
    if (no) console.log(JSON.stringify({ event: "awx_gateway.proof_refused", why: no }));
    return no;
  }

  /** A company's approval keys, made known by its engine: why not, or null. Sends nothing to the bank and needs no key of it. */
  async keys(a: { company: string; keys: CompanyKey[] }): Promise<string | null> {
    const memory = this.opts.memory;
    return memory ? learnKeys(a, { memory, now: new Date(this.now()), ...(this.opts.hosts ? { hosts: this.opts.hosts } : {}) }) : "the gateway's memory of proofs is not there";
  }

  /** The number of the highest checkpoint seen of a company, or null (./awxHead.ts). */
  async record(company: string): Promise<number | null> { return this.opts.memory ? this.opts.memory.record(String(company), this.now()) : null; }
  /** A named platform admin accepts a company's new line after a restore; Purser Cloud checked who asks (cloud/src/gatewayRecord.ts). */
  async acceptRecord(a: { company: string; kept: number; by: string; reason: string }): Promise<string | null> {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(a.company) || !Number.isSafeInteger(a.kept) || !/^platform:.{1,100}$/.test(a.by) || !(typeof a.reason === "string" && a.reason.trim().length >= 10)) return "it needs the company, the checkpoint the gateway kept, the admin's name and a reason";
    const no = this.opts.memory ? await this.opts.memory.acceptRecord({ ...a, at: this.now() }) : "the gateway's memory of proofs is not there";
    console.log(JSON.stringify({ event: "awx_gateway.record_accepted", company: a.company, kept: a.kept, by: a.by, refused: no }));
    return no;
  }

  /** One call: checked, sent to the sandbox, answered as data. Never throws. */
  async call(r: GatewayRequest): Promise<GatewayAnswer> {
    const checked = gatewayCheck(r);
    if ("refused" in checked) return { ok: false, status: 400, code: "gateway_refused", trace_id: null, refused: checked.refused };
    if (checked.rule.kind !== "read" && kitFrozen(this.env.PLATFORM_FREEZE)) return { ok: false, status: 503, code: "platform_frozen", trace_id: null, refused: KIT_FROZEN_WORDS };
    if (checked.rule.kind !== "read" && this.env.AWX_GATEWAY_WRITE !== "on") return { ok: false, status: 403, code: "gateway_writes_off", trace_id: null, refused: "writes are switched off at the gateway (AWX_GATEWAY_WRITE)" };
    if (this.env.AWX_GATEWAY_LIMIT) {
      const under = await this.env.AWX_GATEWAY_LIMIT.limit({ key: "awx-gateway" }).then((o) => o.success, () => false);
      if (!under) return { ok: false, status: 429, code: "gateway_rate_limited", trace_id: null, refused: "the gateway's cap per minute is reached (AWX_GATEWAY_LIMIT)" };
    }
    const k = this.key();
    if (!k) return { ok: false, status: 503, code: "gateway_no_key", trace_id: null, refused: "the gateway holds no sandbox key" };
    if (checked.rule.kind === "money") {
      let no: string | null;
      // Nothing was sent, and nothing was found wrong: no refusal of the payment. It is looked up by its request_id, as after a failed login.
      try { no = await this.unproven(r); } catch { return { ok: false, status: 503, code: "gateway_memory_down", trace_id: null }; }
      if (no) return { ok: false, status: 403, code: "gateway_unproven", trace_id: null, refused: `${UNPROVEN_PREFIX}: ${no}` };
    }
    const url = new URL(GATEWAY_SANDBOX_BASE + r.path);
    for (const [q, v] of Object.entries(r.query ?? {})) url.searchParams.set(q, v);
    for (let attempt = 0; attempt < 2; attempt++) {
      let token: string | null;
      try { token = await this.bearer(k); } catch { return { ok: false, status: 502, code: "gateway_login_failed", trace_id: null }; }
      if (!token) return { ok: false, status: 502, code: "gateway_login_refused", trace_id: null };
      let res: Response;
      try {
        res = await this.fetchImpl(url.toString(), {
          method: r.method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json", ...apiVersionHeader(r.path) },
          body: r.body === undefined ? undefined : JSON.stringify(r.body), signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch {
        // No answer: a POST may have happened at Airwallex. The caller looks it up by request_id; nothing is resent here.
        return { ok: false, status: 504, code: null, trace_id: null, ...(r.method === "POST" ? { ambiguous: true as const } : {}) };
      }
      if (res.status === 401 && attempt === 0) { this.token = null; continue; }
      const json = (await res.json().catch(() => null)) as unknown;
      const trace = plainId(res.headers.get("x-b3-traceid"));
      if (res.ok) return { ok: true, status: res.status, json };
      return { ok: false, status: res.status, code: codeOf(json), trace_id: trace, ...(res.status >= 500 && r.method === "POST" ? { ambiguous: true as const } : {}) };
    }
    return { ok: false, status: 401, code: "unauthorized", trace_id: null };
  }
}
