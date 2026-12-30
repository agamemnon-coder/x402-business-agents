// The fraud lab on Azure (30 Dec 2026; infra/azure/services/fraudLab.md): every night made-up forged invoices attack this sandbox,
// with as many honest ones among them, and a page says how many were held, how many got through, and how many honest ones were
// held for nothing. Two halves that share nothing but a container of records:
//
//   the job     ./fraudLabJob.ts, a program of its own, started by Azure's clock. It goes in by the public door with an API key
//               of one company made for it, and writes down what happened (./fraudLabRun.ts, ./fraudLabRecord.ts)
//   the page    this file, in the server: GET /v1/fraud-lab. The server may read the records and not write one, so it cannot make its
//               own figures better
//
// Off without its settings (./fraudLabSettings.ts). The Worker on Cloudflare never loads this.
import { logEvent } from "../../src/log.js";
import { ROUTES } from "../../src/app.js";
import { randomToken } from "../../src/crypto.js";
import type { TokenSource } from "../managedIdentity.js";
import { dueNight, labHeaders, labPage, nightsAt, type NightRead } from "./fraudLabPage.js";
import { blobNights, nightOnRecord, type Fetch, type NightStore } from "./fraudLabRecord.js";
import type { FraudLabSettings } from "./fraudLabSettings.js";

type Route = (typeof ROUTES)[number];
/** Under /v1: what stands beside it is the portal's to answer (../../src/app.ts handle). */
export const LAB_PATH = "/v1/fraud-lab";
/** The records are looked at again after so long, and after a look that failed: however many ask for the page. */
const LOOK_AGAIN_MS = 5 * 60_000, AFTER_A_FAILURE_MS = 30_000, AT_ONCE = 6;

/** The nights, from the store: one that has ended never changes, so it is asked for once. */
export function labNights(store: NightStore, now: () => Date): () => Promise<readonly NightRead[] | null> {
  const over = new Map<string, NightRead>();
  let had: { until: number; nights: readonly NightRead[] | null } | null = null, looking: Promise<readonly NightRead[] | null> | null = null;
  const look = async (): Promise<readonly NightRead[] | null> => {
    const t = now(), days = nightsAt(t), found = new Map<string, NightRead>(), left = days.filter((d) => !over.has(d));
    try {
      const asks = await Promise.allSettled(Array.from({ length: AT_ONCE }, async () => {
        // The first that fails ends the look: the others take no new night.
        try { for (let d = left.shift(); d; d = left.shift()) found.set(d, await nightOnRecord(store, d)); } catch (e) { left.length = 0; throw e; }
      }));
      for (const a of asks) if (a.status === "rejected") throw a.reason;
    } catch (e) {
      // One night that is not known makes the whole page not known: a gap would read as a night that did not run.
      logEvent("warn", "fraud_lab_records_unread", { error: e }, t);
      had = { until: t.getTime() + AFTER_A_FAILURE_MS, nights: null };
      return null;
    }
    // The job writes only the day it runs on, so a day before the last due one has all it will ever have.
    for (const [d, n] of found) if (n.end || d < dueNight(t)) over.set(d, n);
    for (const d of over.keys()) if (d < days.at(-1)!) over.delete(d);
    const nights = days.map((d) => found.get(d) ?? over.get(d)!);
    had = { until: t.getTime() + LOOK_AGAIN_MS, nights };
    return nights;
  };
  return () => {
    if (had && now().getTime() < had.until) return Promise.resolve(had.nights);
    return (looking ??= look().finally(() => { looking = null; }));
  };
}

export function fraudLabRoute(o: { nights: ReturnType<typeof labNights>; now?: () => Date }): Route {
  const now = o.now ?? (() => new Date()), { nights } = o;
  return { method: "GET", path: LAB_PATH, summary: "How the fraud lab's last night went in this sandbox: forged and honest made-up invoices, what was held and what got through. A page, for everybody; it holds nothing of a company.", need: "public", run: async () => {
    const all = await nights(), nonce = randomToken(16);
    return new Response(labPage({ nights: all, now: now(), nonce }), { status: all ? 200 : 503, headers: { ...labHeaders(nonce), ...(all ? {} : { "retry-after": "60" }) } });
  } };
}

/**
 * Adds the page to the Worker's routes. Called once, before the first request. `token`: the server's managed identity for
 * https://storage.azure.com/, made before the environment is emptied (../main.ts), since what it is asked with is in there.
 */
export function startFraudLab(o: { settings: FraudLabSettings; token: TokenSource; fetch?: Fetch; now?: () => Date }): { stop(): Promise<void>; /** The nights as the page has them, looked up no more often for whoever else asks (./about.ts). */ nights: ReturnType<typeof labNights> } {
  const nights = labNights(blobNights({ url: o.settings.records, token: o.token, ...(o.fetch ? { fetch: o.fetch } : {}) }), o.now ?? (() => new Date())), route = fraudLabRoute({ nights, ...(o.now ? { now: o.now } : {}) });
  if (ROUTES.some((r) => r.path === LAB_PATH)) throw new Error("the fraud lab's page is there already");
  ROUTES.push(route);
  return { nights, stop: async () => { const at = ROUTES.indexOf(route); if (at >= 0) ROUTES.splice(at, 1); } };
}
