// What the engine's object imports from the Workers runtime (cloudflare:workers): the base class that keeps the context
// and the bindings it is made with. ./register.ts puts this file in that module's place.
import type { DurableObjectCtx } from "cloudflare:workers";

export class DurableObject<Env = unknown> {
  constructor(protected readonly ctx: DurableObjectCtx, protected readonly env: Env) {}
}
