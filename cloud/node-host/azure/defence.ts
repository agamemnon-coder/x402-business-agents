// What Microsoft's own security services find in this sandbox, in Purser's own watch (1 Jan 2027; infra/azure/services/defence.md).
// A job beside this server asks them every morning at 06:00 UTC and writes down what they said (./defenceLook.ts). This half reads
// the newest record, once an hour, with an identity that may read those records and nothing of Azure's management:
//
//   the platform's page   one line under the alarms: how many findings are open and when that was looked at, and the list behind it
//                         (GET /v1/admin/azure-findings, for a platform admin alone: which weakness stands open is nobody else's business)
//   the public page       the number and the time (./about.ts), and never which
//   the log               one line an hour, and an error for as long as the look is late or cannot be read (monitor/look.kql)
//
// A FINDING STOPS NOTHING. It holds no payment, changes no setting and is never told to a model. Its words are Microsoft's and can hold
// words of others: they are cut to one line, and shown as text.
import { ADMIN_ROUTE_SCOPES } from "../../src/adminKeys.js";
import { ROUTES } from "../../src/app.js";
import { MORE_IN_CONSOLE } from "../../src/console.js";
import { logEvent } from "../../src/log.js";
import type { TokenSource } from "../managedIdentity.js";
import { backupStore } from "./backupStore.js";
import { WATCH_CSS, WATCH_JS } from "./defenceCard.js";
import { counted, newestLook, type LookRecord } from "./defenceRecord.js";
import type { DefenceSettings } from "./defenceSettings.js";
import type { Fetch } from "./fraudLabRecord.js";

type Route = (typeof ROUTES)[number];
export const FINDINGS_PATH = "/v1/admin/azure-findings";
const ROUTE = `GET ${FINDINGS_PATH}`, HOUR = 3_600_000;
/** One look a day, and two hours to spare. */
export const LOOK_LATE_MS = 26 * HOUR;
/** What was read longer ago says nothing of the looks since. */
const READ_MS = 3 * HOUR;

/** What is known at a moment: the newest look, or null when there was none; `unread` when that could not be read for hours, or not once. */
export interface Watched { look: LookRecord | null; late: boolean; unread: boolean }

export interface DefenceOptions { settings: DefenceSettings; token: TokenSource; now?: () => number; fetch?: Fetch; everyMs?: number; againMs?: number }
export interface Defence { watched: () => Watched; /** One look at the newest record. Never throws. */ tick(): Promise<void>; stop(): Promise<void> }

export function startDefence(o: DefenceOptions): Defence {
  if (ROUTES.some((r) => r.path === FINDINGS_PATH)) throw new Error("the look at Microsoft's findings is there already");
  const now = o.now ?? Date.now, since = now(), stopping = new AbortController();
  const store = backupStore({ url: o.settings.records, token: o.token, signal: stopping.signal, ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.againMs === undefined ? {} : { againMs: o.againMs }) });
  let look: LookRecord | null = null, readAt: number | null = null, failed = false, under: Promise<void> | null = null;

  const watched = (): Watched => ({ look, late: now() - (look ? Date.parse(look.at) : since) > LOOK_LATE_MS, unread: readAt === null ? failed : now() - readAt > READ_MS });
  const read = async (): Promise<void> => {
    try { look = await newestLook(store); readAt = now(); } catch (e) {
      // Before one was ever read this is not "no look yet": there may be one, and it is not known.
      failed = true;
      if (!stopping.signal.aborted) logEvent("error", "defence_unread", { error: e });
      return;
    }
    const c = look && counted(look);
    logEvent("info", "defence_state", { last_look: look?.at ?? null, open: c?.open ?? null, ...(look?.open ?? {}), silent: c?.silent.join(" ") || null });
    if (watched().late) logEvent("error", "defence_late", { last: look?.at ?? null });
  };
  const tick = (): Promise<void> => (under ??= read().finally(() => { under = null; }));

  const route: Route = { method: "GET", path: FINDINGS_PATH, need: "platform", summary: "Of the sandbox on Microsoft Azure, for the platform operator: what Microsoft's security services find open there, as they said it at the last daily look: { looked_at, late, unread, open: { defender, policy, sentinel } (null: that one did not say), findings: [{ source, name, severity, about, since }] }. It stops nothing and approves nothing.", run: async () => {
    const w = watched();
    return new Response(JSON.stringify({ looked_at: w.look?.at ?? null, late: w.late, unread: w.unread, open: w.look?.open ?? null, findings: w.look?.findings ?? [] }), { status: 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  } };
  ROUTES.push(route);
  ADMIN_ROUTE_SCOPES[ROUTE] = "read";
  MORE_IN_CONSOLE.watch = WATCH_JS;
  MORE_IN_CONSOLE.css += WATCH_CSS;
  const timer = setInterval(() => { void tick(); }, o.everyMs ?? HOUR);
  void tick();
  return {
    watched, tick,
    stop: async () => {
      clearInterval(timer); stopping.abort();
      const at = ROUTES.indexOf(route);
      if (at >= 0) ROUTES.splice(at, 1);
      delete ADMIN_ROUTE_SCOPES[ROUTE];
      MORE_IN_CONSOLE.watch = "";
      MORE_IN_CONSOLE.css = MORE_IN_CONSOLE.css.replace(WATCH_CSS, "");
      await under;
    },
  };
}
