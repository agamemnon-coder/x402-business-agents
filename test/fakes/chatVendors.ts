// Stand-ins for the incoming webhooks of Slack, Microsoft Teams, Google Chat and Discord and for Telegram's Bot API,
// answering in the shapes their own documentation gives (each page read on 24 Dec 2026). Nothing reaches the network.
//   Slack        200 "ok"; 410 for a channel that is archived (docs.slack.dev/messaging/sending-messages-using-incoming-webhooks)
//   Teams        202 from a workflow; 429 above four requests a second (learn.microsoft.com, "Create an Incoming Webhook")
//   Google Chat  200 and the message made; 429 above one a second in a space (developers.google.com/workspace/chat/limits)
//   Discord      204, or 200 with ?wait=true; 429 with Retry-After and { retry_after } in seconds; 404 { code: 10015 }
//                for a webhook that is gone (docs.discord.com/developers/topics/rate-limits, /resources/webhook)
//   Telegram     200 { ok: true, result }; { ok: false, error_code, description, parameters: { retry_after } }
//                (core.telegram.org/bots/api#making-requests, #responseparameters)

export interface Posted { url: string; body: Record<string, unknown>; redirect: string | undefined }
const json = (status: number, body: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

export function chatVendors() {
  const posted: Posted[] = [];
  /** Per host, what it answers next; then its ordinary answer. */
  const next: Record<string, (() => Response)[]> = {};
  const ordinary = (host: string): Response => {
    if (host === "hooks.slack.com") return new Response("ok");
    if (host.endsWith("api.powerplatform.com")) return new Response(null, { status: 202 });
    if (host === "chat.googleapis.com") return json(200, { name: "spaces/AAAA/messages/BBBB" });
    if (host === "discord.com") return json(200, { id: "1", type: 0 });
    if (host === "api.telegram.org") return json(200, { ok: true, result: { message_id: 1 } });
    return new Response("{}");
  };
  return {
    posted, next,
    to: (host: string) => posted.filter((p) => new URL(p.url).host === host),
    out: async (url: string, init: RequestInit): Promise<Response> => {
      posted.push({ url, body: JSON.parse(String(init.body)) as Record<string, unknown>, redirect: init.redirect });
      const host = new URL(url).host;
      return next[host]?.shift()?.() ?? ordinary(host);
    },
  };
}
export const discordSlow = (seconds: number) => () => json(429, { message: "You are being rate limited.", retry_after: seconds, global: false }, { "retry-after": String(Math.ceil(seconds)) });
export const discordGone = () => json(404, { message: "Unknown Webhook", code: 10015 });
export const telegramNo = (code: number, retryAfter?: number) => () => json(code, { ok: false, error_code: code, description: code === 429 ? "Too Many Requests" : "Forbidden: bot was kicked from the group chat", ...(retryAfter ? { parameters: { retry_after: retryAfter } } : {}) });
export const redirectTo = (location: string) => () => new Response(null, { status: 307, headers: { location } });
