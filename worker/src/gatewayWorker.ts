// The bank gateway in a Worker of its own (checklist P10-008, P13-030): purser-gateway (worker/wrangler.gateway.jsonc).
// It holds the key that moves money and nothing else: no page, no form, no public address. Only Purser Cloud's engine
// reaches it, over a service binding to the named entrypoint AwxGateway, with the same contract the site Worker's gateway
// has (src/airwallex/gatewayRules.ts), so moving is one word in cloud/wrangler*.jsonc and moving back is the same word.
//
// Here a money call always needs its proof (./awxProof.ts). There is no switch for it: AWX_GATEWAY_PROOF is not read.
// What was let through before the move is asked of the site's memory (OLD_PROOFS) until that binding is taken away.
import { DurableObject, WorkerEntrypoint } from "cloudflare:workers";
import type { GatewayAnswer, GatewayRequest } from "../../src/airwallex/gatewayRules.js";
import { AwxGatewayDesk, type GatewayEnv } from "./awxGateway.js";
import type { CompanyKey } from "../../src/airwallex/gatewayProof.js";
import { answer, ProofLedger, remote, withOld, type MemoryStub, type OldMemory, type ProofMemory } from "./awxProof.js";

export interface GatewayWorkerEnv extends Omit<GatewayEnv, "AWX_GATEWAY_PROOF"> {
  MEMORY: { idFromName(name: string): unknown; get(id: never): MemoryStub };
  /** The site Worker's memory from before the move (./siteGateway.ts AwxProofMemory). */
  OLD_PROOFS?: OldMemory;
}

/** What the gateway remembers between calls, in its own SQLite: one object ("proofs"), so two calls never pass each other. */
export class GatewayMemory extends DurableObject<GatewayWorkerEnv> {
  private memory?: ProofMemory;
  async awxProof<K extends keyof ProofMemory>(what: K, ...a: Parameters<ProofMemory[K]>): Promise<Awaited<ReturnType<ProofMemory[K]>>> {
    return await answer(this.memory ??= withOld(new ProofLedger(this.ctx.storage.sql), this.env.OLD_PROOFS), what, a) as Awaited<ReturnType<ProofMemory[K]>>;
  }
}

export class AwxGateway extends WorkerEntrypoint<GatewayWorkerEnv> {
  private made?: AwxGatewayDesk;
  private desk(): AwxGatewayDesk {
    const e = this.env;
    return (this.made ??= new AwxGatewayDesk(
      { AWX_ACT_CLIENT_ID: e.AWX_ACT_CLIENT_ID, AWX_ACT_API_KEY: e.AWX_ACT_API_KEY, AWX_GATEWAY_WRITE: e.AWX_GATEWAY_WRITE, AWX_GATEWAY_LIMIT: e.AWX_GATEWAY_LIMIT, PLATFORM_FREEZE: e.PLATFORM_FREEZE, AWX_GATEWAY_PROOF: "on" },
      { memory: remote(() => e.MEMORY.get(e.MEMORY.idFromName("proofs") as never)) }));
  }
  async call(r: GatewayRequest): Promise<GatewayAnswer> { return this.desk().call(r); }
  async keys(a: { company: string; keys: CompanyKey[] }): Promise<string | null> { return this.desk().keys(a); }
  async record(company: string): Promise<number | null> { return this.desk().record(company); }
  async acceptRecord(a: { company: string; kept: number; by: string; reason: string }): Promise<string | null> { return this.desk().acceptRecord(a); }
}

/** It answers nobody: no address leads here, and one that did would get this. */
export default { fetch: (): Response => new Response("not found\n", { status: 404 }) };
