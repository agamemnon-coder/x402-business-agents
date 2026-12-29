// The Azure Function's two addresses, for Microsoft 365: /m365/mail for mail that came, /m365/lifecycle for what happens to the
// subscriptions themselves. ./receive.ts does the work. Written for the Functions programming model that needs no package
// (function.json beside this, one folder a function); ./build.ts makes one file of it.
import { serviceBusQueue, BUS_RESOURCE } from "../../../../cloud/node-host/azure/mailBus.js";
import { LOOKS_QUEUE, type What } from "../../../../cloud/node-host/azure/eventsMessage.js";
import { managedIdentity } from "../../../../cloud/node-host/managedIdentity.js";
import { receiver, type Answer, type Asked } from "./receive.js";
import { readFunctionSettings } from "./settings.js";

/** What the platform gives a function, as far as it is used. */
interface Request { method?: string | null; query?: Record<string, string | undefined>; rawBody?: unknown }
interface Context { log: { warn(line: string): void; error(line: string): void } }

const settings = readFunctionSettings(process.env);
let log: Context["log"] | null = null;
/** Made at the first request and then kept: the count of requests is one for both addresses. */
let made: ReturnType<typeof receiver> | null = null;
const receive = (): ReturnType<typeof receiver> => made ??= receiver({
  states: settings.states,
  // Three attempts have to fit in the time Microsoft waits.
  bus: serviceBusQueue({ host: settings.bus, queue: LOOKS_QUEUE, dead: "mail-dead", token: managedIdentity({ resource: BUS_RESOURCE, clientId: settings.identity, timeoutMs: 2_000 }), timeoutMs: 2_500 }),
  say: (level, event, detail) => { log?.[level](JSON.stringify({ level, event, ...detail })); },
});

const handler = (what: What) => (context: Context, req: Request): Promise<Answer> => {
  log = context.log;
  const asked: Asked = { method: req.method ?? "", query: req.query ?? {}, body: typeof req.rawBody === "string" ? req.rawBody : null };
  return receive()(what, asked);
};
export const mail = handler("look");
export const lifecycle = handler("keep");
