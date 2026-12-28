// The bank gateway in the site Worker (kit11), kept until the bank key has moved to the gateway's own Worker
// (./gatewayWorker.ts, checklist P10-008; docs/runbook.md, "The bank gateway in a Worker of its own"). The names of the
// key's secrets are in this file only: without its export in ./index.ts the site's bundle does not hold them
// (test/awx-gateway-worker.test.ts).
import { WorkerEntrypoint } from "cloudflare:workers";
import type { GatewayAnswer, GatewayRequest } from "../../src/airwallex/gatewayRules.js";
import { AwxGatewayDesk } from "./awxGateway.js";
import type { CompanyKey } from "../../src/airwallex/gatewayProof.js";
import { remote, type Carried, type MemoryStub, type ProofQuestion } from "./awxProof.js";
import type { Env } from "./index.js";

const memoryOf = (env: Env) => env.RELAY.get(env.RELAY.idFromName("awx-proof"));

/**
 * The Airwallex gateway for Purser Cloud's actions (./awxGateway.ts): a named entrypoint, reached only through Purser
 * Cloud's service binding (cloud/wrangler*.jsonc, AWX_GATEWAY), never by an HTTP request. Allow-listed calls to the
 * Airwallex sandbox only; writes need AWX_GATEWAY_WRITE=on.
 */
export class AwxGateway extends WorkerEntrypoint<Env> {
  private made?: AwxGatewayDesk;
  private desk(): AwxGatewayDesk {
    // Its own key when the owner set one (AWX_ACT_*), else the Worker's one sandbox key; the allow-list, AWX_GATEWAY_WRITE and
    // Purser Cloud's switch and caps stay the locks either way. The key is read here and handed to the desk only.
    const id = this.env.AWX_ACT_CLIENT_ID ?? this.env.AIRWALLEX_CLIENT_ID;
    const key = this.env.AWX_ACT_API_KEY ?? this.env.AIRWALLEX_API_KEY;
    return (this.made ??= new AwxGatewayDesk({ AWX_ACT_CLIENT_ID: id, AWX_ACT_API_KEY: key, AWX_GATEWAY_WRITE: this.env.AWX_GATEWAY_WRITE, AWX_GATEWAY_LIMIT: this.env.AWX_GATEWAY_LIMIT, PLATFORM_FREEZE: this.env.PLATFORM_FREEZE, AWX_GATEWAY_PROOF: this.env.AWX_GATEWAY_PROOF },
      { memory: remote(() => memoryOf(this.env) as unknown as MemoryStub) }));
  }
  async call(r: GatewayRequest): Promise<GatewayAnswer> { return this.desk().call(r); }
  async keys(a: { company: string; keys: CompanyKey[] }): Promise<string | null> { return this.desk().keys(a); }
  async record(company: string): Promise<number | null> { return this.desk().record(company); }
  async acceptRecord(a: { company: string; kept: number; by: string; reason: string }): Promise<string | null> { return this.desk().acceptRecord(a); }
}

/**
 * What the site's gateway let through so far, for the gateway's own Worker only (its service binding OLD_PROOFS): the
 * request ids, the keys and the day's sums of the company one call is about. Read only; it holds no key and pays nothing.
 */
export class AwxProofMemory extends WorkerEntrypoint<Env> {
  async known(q: ProofQuestion): Promise<Carried> { return await memoryOf(this.env).awxProofKnown(q); }
}
