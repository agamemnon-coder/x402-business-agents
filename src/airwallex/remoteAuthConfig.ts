// Whether Airwallex asks Purser before a card pays (P13-026; its docs, read 25 December 2026:
// issuing/card-controls/remote-authorization/configure-remote-authorization, GET and POST /issuing/config). Airwallex
// takes its `default_action` when no answer comes in time, and that is AUTHORIZED unless it is told otherwise. So it is
// never switched on without DECLINED, and what Airwallex then says is read back: anything else switches it off again.
import { z } from "zod";
import type { Airwallex } from "./client.js";

/** Where the runner keeps the shared secret, in the keys dir (the relay has its own copy: AIRWALLEX_REMOTE_AUTH_SECRET). */
export const REMOTE_AUTH_SECRET_FILE = "airwallex-remote-auth-secret";

const Settings = z.object({ remote_auth_settings: z.object({ enabled: z.boolean().nullish(), default_action: z.string().nullish(), url: z.string().nullish(), version: z.number().nullish(), shared_secret: z.string().min(16).max(512).nullish() }).nullish() });
type Api = Pick<Airwallex, "call">;

interface CardAskState { on: boolean; safe: boolean; words: string }

const stateOf = (raw: unknown, url: string): CardAskState & { secret: string | null } => {
  const p = Settings.safeParse(raw), s = p.success ? p.data.remote_auth_settings : null;
  if (!s) return { on: false, safe: false, secret: null, words: p.success ? "Airwallex does not ask first on this account (your account manager switches the feature on)" : "Airwallex's card settings do not read" };
  const wrong = [s.default_action === "DECLINED" ? null : `without an answer it takes ${s.default_action ?? "its own default"}, not DECLINED`, s.version === 2 ? null : `it asks in version ${s.version ?? "?"}, not 2`, s.url === url ? null : "it asks another address than this relay"].filter((x) => x !== null);
  const on = s.enabled === true;
  return { on, safe: !wrong.length, secret: s.shared_secret ?? null, words: !on ? "Airwallex does not ask first: switched off" : wrong.length ? `Airwallex asks first, but ${wrong.join(", and ")}` : "Airwallex asks first; without an answer in time it declines" };
};

export async function cardAskState(api: Api, url: string): Promise<CardAskState> {
  const { secret: _secret, ...s } = stateOf(await api.call("GET", "/issuing/config"), url);
  return s;
}

/**
 * Switches it on or off. On: DECLINED without an answer, payload version 2, this relay's address, and a secret both ends
 * hold (`keep`; a new one when Purser has none). It is not left on when Airwallex says anything else, or when the secret
 * was not kept: without it every charge would be declined, and the webhook of an outsider would not be told from its own.
 */
export async function setCardAsks(api: Api, a: { on: boolean; url: string; haveSecret: boolean; keep: (secret: string) => void }): Promise<{ ok: boolean; words: string }> {
  const update = (body: Record<string, unknown>) => api.call("POST", "/issuing/config/update", { remote_auth: { default_action: "DECLINED", url: a.url, version: 2, new_shared_secret: false, ...body } });
  if (!a.on) { await update({ enabled: false }); return { ok: true, words: "Airwallex does not ask first any more; the cards stay frozen outside a purchase" }; }
  if (!a.url.startsWith("https://")) return { ok: false, words: "Airwallex asks an https address only; nothing was changed" };
  // First off with a new secret where Purser has none, as Airwallex advises; then on.
  const made = stateOf(await update({ enabled: false, ...(a.haveSecret ? {} : { new_shared_secret: true }) }), a.url);
  if (!a.haveSecret) {
    if (!made.secret) return { ok: false, words: `${made.words}; no shared secret came, so it stays off` };
    try { a.keep(made.secret); } catch (e) { return { ok: false, words: `${(e as Error).message}, so it stays off` }; }
  }
  await update({ enabled: true });
  // Not read back: what no answer means there is not known, so it goes off as well.
  const now = await api.call("GET", "/issuing/config").then((r) => stateOf(r, a.url), () => ({ on: false, safe: false, words: "Airwallex's settings could not be read back" }));
  if (now.on && now.safe) return { ok: true, words: now.words };
  await update({ enabled: false });
  return { ok: false, words: `${now.words}: switched off again` };
}
