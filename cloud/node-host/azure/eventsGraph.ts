// Microsoft Graph's subscriptions (v1.0): make one for a mail folder, renew it, take it away. Over plain fetch with the
// company's own token (delegated Mail.Read is enough). A subscription asks for no mail and no part of one.
//   learn.microsoft.com/graph/api/subscription-post-subscriptions, -update, -delete; read 29 Dec 2026
import { z } from "zod";
import { readCapped } from "../../../src/workplace/http.js";
import { GUID } from "./eventsMessage.js";
import type { Call } from "./mailBus.js";

const AT = "https://graph.microsoft.com/v1.0/subscriptions";
const TIMEOUT_MS = 30_000, MAX_ANSWER = 64 * 1024, LONGEST_WAIT_MS = 3_600_000;
/** A folder's id as Graph writes them. A quote would end the name in the address of the folder. */
const FOLDER = /^[A-Za-z0-9=_+/.!,-]{1,1024}$/;

/** signed_out: the token is not taken. gone: there is no such subscription. refused: asking again changes nothing for now. busy: later. */
export type SubscriptionTrouble = "signed_out" | "gone" | "refused" | "busy";
export class SubscriptionRefused extends Error {
  constructor(readonly kind: SubscriptionTrouble, readonly status: number, readonly code: string, readonly waitMs = 0) {
    super(`Microsoft Graph's subscriptions: ${kind} (${[status || "", code].filter(Boolean).join(" ")})`);
    this.name = "SubscriptionRefused";
  }
}

const Answer = z.object({ id: z.string().toLowerCase().regex(GUID), expirationDateTime: z.string().max(60) });
export interface Subscription { id: string; until: number }

export interface SubscriptionsApi {
  make(token: string, o: { folderId: string; mail: string; lifecycle: string; state: string; until: number }): Promise<Subscription>;
  renew(token: string, id: string, until: number): Promise<Subscription>;
  end(token: string, id: string): Promise<void>;
}

export function subscriptionsApi(o: { fetch?: Call; now?: () => number } = {}): SubscriptionsApi {
  const call: Call = o.fetch ?? ((url, init) => fetch(url, init)), now = o.now ?? Date.now;

  const ask = async (token: string, method: string, url: string, json?: unknown): Promise<string> => {
    let r: Response, text: string;
    try {
      r = await call(url, { method, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: "application/json", authorization: `Bearer ${token}`, ...(json === undefined ? {} : { "content-type": "application/json" }) }, ...(json === undefined ? {} : { body: JSON.stringify(json) }) });
      text = new TextDecoder().decode(await readCapped(r, MAX_ANSWER, "Graph"));
    } catch { throw new SubscriptionRefused("busy", 0, "no_answer"); }
    if (r.ok) return text;
    // Microsoft's own words are left out: they can hold what was sent. Its code is enough.
    let code = "";
    try { const c = (JSON.parse(text) as { error?: { code?: unknown } } | null)?.error?.code; if (typeof c === "string" && /^[A-Za-z0-9_.-]{1,60}$/.test(c)) code = c; } catch { /* the status says enough */ }
    const wait = Number(r.headers.get("retry-after"));
    const kind = r.status === 401 ? "signed_out" : r.status === 404 || r.status === 410 ? "gone" : r.status === 429 || r.status >= 500 ? "busy" : "refused";
    throw new SubscriptionRefused(kind, r.status, code, Number.isFinite(wait) && wait > 0 ? Math.min(wait * 1000, LONGEST_WAIT_MS) : 0);
  };
  const read = (text: string, until: number, id?: string): Subscription => {
    let raw: unknown = null;
    try { raw = JSON.parse(text); } catch { /* said below */ }
    const p = Answer.safeParse(raw), ends = p.success ? Date.parse(p.data.expirationDateTime) : NaN;
    if (!p.success || !(ends > now()) || (id !== undefined && p.data.id !== id)) throw new SubscriptionRefused("busy", 200, "unexpected_answer");
    // Never longer than was asked for: a later date would only have it renewed too late.
    return { id: p.data.id, until: Math.min(ends, until) };
  };
  const one = (id: string): string => { if (!GUID.test(id)) throw new SubscriptionRefused("refused", 0, "bad_id"); return `${AT}/${id}`; };

  return {
    make: async (token, s) => {
      if (!FOLDER.test(s.folderId)) throw new SubscriptionRefused("refused", 0, "bad_folder");
      return read(await ask(token, "POST", AT, {
        // A mail that is moved into the folder is one that was added there too.
        changeType: "created", resource: `/me/mailFolders('${s.folderId}')/messages`,
        notificationUrl: s.mail, lifecycleNotificationUrl: s.lifecycle, clientState: s.state, expirationDateTime: new Date(s.until).toISOString(),
      }), s.until);
    },
    renew: async (token, id, until) => read(await ask(token, "PATCH", one(id), { expirationDateTime: new Date(until).toISOString() }), until, id),
    end: async (token, id) => { try { await ask(token, "DELETE", one(id)); } catch (e) { if (!(e instanceof SubscriptionRefused && e.kind === "gone")) throw e; } },
  };
}
