// The Worker's side of a company's engine: the engine's interface (./api.ts) answered by a stub of the company's
// Durable Object (./object.ts). Every method is one call across the stub, with the company's id; the object's answer
// is data, and a refusal in it is thrown here in the object's own words (so the routes treat this engine as they treat
// the one in this process). Only types and the list of method names are imported: nothing of the engine.
import { FileUnopenable } from "../sealedFiles.js";
import { ENGINE_METHODS, SlowDown, type EngineApi } from "./api.js";
import type { EngineAnswer } from "./object.js";
import type { Placement } from "./placement.js";

/** The ENGINE binding: the namespace of the company engines; `jurisdiction("eu")` makes ids of objects that stay in the EU. */
export interface EngineNamespace {
  idFromName(name: string): unknown;
  jurisdiction?(jurisdiction: "eu"): { idFromName(name: string): unknown };
  get(id: unknown): { call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer> };
}

/** The only mode there is: the engine pays on a stand-in bank. Any other value leaves the engine off. */
export const ENGINE_MODE = "test_money";

/**
 * `placementOf` (./placement.ts; security review item 5): where the company's object lives. "eu": through
 * ns.jurisdiction("eu"), and never outside it (a namespace that cannot say so refuses); "global" (a company made before
 * placements, or a deployment that keeps them global): ns.idFromName as before. Without it: global, as before.
 */
export function engineStubs(ns: EngineNamespace, placementOf?: (tenantId: string) => Promise<Placement>): (tenantId: string) => EngineApi {
  return (tenantId) => {
    let stub: Promise<ReturnType<EngineNamespace["get"]>> | null = null;
    const stubOf = () => (stub ??= (async () => {
      const where = placementOf ? await placementOf(tenantId) : "global";
      if (where !== "eu") return ns.get(ns.idFromName(tenantId));
      if (!ns.jurisdiction) throw new Error("this company's engine lives in the EU, and this binding cannot reach the EU jurisdiction; nothing was done");
      return ns.get(ns.jurisdiction("eu").idFromName(tenantId));
    })().catch((e: unknown) => { stub = null; throw e; }));
    const method = (name: keyof EngineApi) => async (...args: unknown[]): Promise<unknown> => {
      const answer = await (await stubOf()).call(tenantId, name, args);
      if (!answer.ok) throw typeof answer.retry_ms === "number" ? new SlowDown(answer.retry_ms, answer.error) : answer.code === "file_unopenable" ? new FileUnopenable(answer.error) : new Error(answer.error);
      return answer.value;
    };
    return Object.fromEntries(ENGINE_METHODS.map((name) => [name, method(name)])) as unknown as EngineApi;
  };
}
