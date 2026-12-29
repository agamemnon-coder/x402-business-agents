// The function's settings, given by infra/azure/services/events.bicep. None of them is a secret.
import { BUS_HOST } from "../../../../cloud/node-host/azure/eventsMessage.js";

export interface FunctionSettings { bus: string; identity: string; states: Buffer[] }

/** Throws with every name that is missing or wrong, and no value: the function is then not loaded, and answers nothing. */
export function readFunctionSettings(env: Record<string, string | undefined>): FunctionSettings {
  const at = (n: string): string => env[n]?.trim() ?? "", problems: string[] = [];
  const need = (n: string, what: string, right: (v: string) => boolean): void => { if (!right(at(n))) problems.push(`${n} is ${at(n) ? "not" : "not set:"} ${what}`); };
  need("AZURE_EVENTS_BUS", "the queues' host (<name>.servicebus.windows.net)", (v) => BUS_HOST.test(v));
  need("AZURE_EVENTS_IDENTITY", "the client id of the function's identity", (v) => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v));
  need("AZURE_EVENTS_STATE_SHA256", "one or two SHA-256 digests in hex, with a comma between them", (v) => /^[0-9a-f]{64}(?:,[0-9a-f]{64})?$/.test(v));
  if (problems.length) throw new Error(`this function does not start: ${problems.join("; ")}`);
  return { bus: at("AZURE_EVENTS_BUS"), identity: at("AZURE_EVENTS_IDENTITY"), states: at("AZURE_EVENTS_STATE_SHA256").split(",").map((h) => Buffer.from(h, "hex")) };
}
