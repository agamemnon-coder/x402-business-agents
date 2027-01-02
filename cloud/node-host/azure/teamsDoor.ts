// The address Teams writes to when somebody asks Purser's bot something, or puts it in a chat (POST /v1/teams/bot, ./teams.ts): whether it is
// Teams that writes, for Purser's own bot, about a person of the one directory in the settings. Everything Microsoft's page asks for is here,
// with no setting that turns any of it off:
//
//   1  the token comes in the Authorization header, as Bearer          5  it is valid now, five minutes of a clock's difference allowed
//   2  it is a JSON Web Token                                          6  it is signed (RS256) with a key of the list Microsoft publishes
//   3  its issuer is https://api.botframework.com                      7  its serviceUrl is the one of the message
//   4  its audience is Purser's own application                        and that key is endorsed for the channel the message names: Teams
//
//   https://learn.microsoft.com/en-us/azure/bot-service/rest-api/bot-framework-rest-connector-authentication (1 September 2026)
//
// Beyond that page: the address to answer at has to be Teams' own, whatever the token says (./teamsBot.ts serviceOf); the message is of our
// directory and for our bot; and each is taken once (the table below). Who somebody is in Purser is the tie's to say (./teamsTies.ts). What a
// message says is data: it picks one of three questions (./teamsAsk.ts) and can do nothing else.
import { z } from "zod";
import { readCapped } from "../../../src/workplace/http.js";
import { fromB64 } from "../../src/crypto.js";
import type { Fetch } from "./m365Graph.js";
import { GUID } from "./m365Settings.js";
import { serviceOf } from "./teamsBot.js";
import type { TeamsSettings } from "./teamsSettings.js";

const ISSUER = "https://api.botframework.com", METADATA = "https://login.botframework.com/v1/.well-known/openidconfiguration", KEYS_AT = "https://login.botframework.com/", CHANNEL = "msteams";
/** Microsoft asks for a fresh list once a day at least; a key nobody knows makes Purser look again, once a minute at most. */
const KEYS_FOR_MS = 12 * 3_600_000, ASK_AGAIN_MS = 60_000, SKEW_MS = 5 * 60_000, MAX_TOKEN = 16_000;
/** Teams' own messages are smaller than 100 kB. */
export const MOST_BYTES = 100_000;
/** What was taken is remembered for longer than any token is good, so nobody who kept one can send it again. */
export const HEARD_TABLES = ["CREATE TABLE IF NOT EXISTS teams_heard (id_sha256 TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID"];
export const HEARD_MS = 3 * 86_400_000;
const LONGEST_MS = HEARD_MS - 3_600_000;

/** `status`: what the answer is. `why`: for the log, never with what stood there. */
export class DoorShut extends Error { constructor(readonly status: 401 | 403 | 503, why: string) { super(why); this.name = "DoorShut"; } }

const id = z.string().regex(/^[\x21-\x7e]{1,500}$/), guid = z.string().regex(GUID).transform((s) => s.toLowerCase());
const Head = z.object({ alg: z.literal("RS256"), kid: z.string().min(1).max(200) });
// The page writes the claim as serviceUrl, and the tokens of Microsoft's own kit have it in small letters. Either, and the same rule for both.
const Claims = z.object({ iss: z.literal(ISSUER), aud: guid, exp: z.number(), nbf: z.number().optional(), serviceUrl: z.string().max(300).optional(), serviceurl: z.string().max(300).optional() });
const Key = z.object({ kid: z.string(), kty: z.literal("RSA"), n: z.string().max(2_000), e: z.string().max(20), endorsements: z.array(z.string().max(100)).max(200).default([]) });
type Key = z.infer<typeof Key>;
/** What is read of a message, and nothing of the rest. https://learn.microsoft.com/en-us/microsoftteams/platform/bots/build-conversational-capability (18 December 2026) */
const Activity = z.object({
  type: z.string().max(60), id: id.optional(), serviceUrl: z.string().max(300), channelId: z.literal(CHANNEL), text: z.string().max(40_000).optional(), locale: z.string().max(35).optional(), action: z.string().max(40).optional(),
  from: z.object({ id, aadObjectId: guid.optional() }), recipient: z.object({ id, isTargeted: z.boolean().optional() }),
  conversation: z.object({ id, name: z.string().max(300).nullish(), conversationType: z.string().max(40).optional(), tenantId: guid.optional() }), channelData: z.object({ tenant: z.object({ id: guid }).optional() }).optional(),
});
export interface Heard {
  type: string; id: string | null; text: string; locale: string; action: string; /** The sender, as Teams names them in this chat, and in the directory. */ from: string; person: string | null;
  chat: { id: string; service: string }; /** What the chat is called, where Teams says so; an outside word. */ name: string; /** The chat between the bot and one person; else a chat of several. Of a channel, or anything else, nothing is taken. */ kind: "personal" | "group" | "other"; /** Teams showed it to nobody but the bot. */ whispered: boolean;
}

const part = <T>(text: string, schema: z.ZodType<T>, what: string): T => {
  let raw: unknown = null;
  try { raw = JSON.parse(new TextDecoder().decode(fromB64(text))); } catch { /* does not fit, below */ }
  const p = schema.safeParse(raw);
  if (!p.success) throw new DoorShut(401, `the token's ${what} does not fit (${[...new Set(p.error.issues.map((i) => i.path.join(".") || "shape"))].join(", ")})`);
  return p.data;
};
const bare = (u: string): string => u.replace(/\/$/, "");

export class Door {
  private held: { keys: Key[]; at: number } | null = null;
  private asking: Promise<Key[]> | null = null;
  constructor(private readonly d: { settings: Pick<TeamsSettings, "tenant" | "clientId">; fetch: Fetch; now: () => Date }) {}

  private async keys(kid: string): Promise<Key[]> {
    const { held } = this, age = held ? this.d.now().getTime() - held.at : Infinity;
    if (held && age < KEYS_FOR_MS && (age < ASK_AGAIN_MS || held.keys.some((k) => k.kid === kid))) return held.keys;
    this.asking ??= this.read().finally(() => { this.asking = null; });
    return this.asking;
  }
  private async get(url: string): Promise<unknown> {
    const r = await this.d.fetch(url, { method: "GET", redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(8_000) });
    if (!r.ok) throw new Error(String(r.status));
    return JSON.parse(new TextDecoder().decode(await readCapped(r, 512 * 1024, "the bot service's keys")));
  }
  private async read(): Promise<Key[]> {
    try {
      const { jwks_uri } = z.object({ issuer: z.literal(ISSUER), jwks_uri: z.string().startsWith(KEYS_AT).max(200) }).parse(await this.get(METADATA));
      const { keys } = z.object({ keys: z.array(z.unknown()).max(200) }).parse(await this.get(jwks_uri));
      this.held = { keys: keys.flatMap((k) => { const p = Key.safeParse(k); return p.success ? [p.data] : []; }), at: this.d.now().getTime() };
      return this.held.keys;
    } catch { throw new DoorShut(503, "the bot service's keys could not be read"); }
  }

  /** The message, when it is Teams' own to Purser's bot. Throws DoorShut for anything that is not all of it. */
  async open(authorization: string | null, text: string): Promise<Heard> {
    const token = /^Bearer (\S+)$/.exec(authorization ?? "")?.[1], parts = token?.split(".") ?? [];
    if (!token || token.length > MAX_TOKEN || parts.length !== 3) throw new DoorShut(401, "no token");
    const [head, body, sig] = parts as [string, string, string], { kid } = part(head, Head, "head"), c = part(body, Claims, "claims"), now = this.d.now().getTime();
    // Told before a key is asked for: only a token that could be ours makes Purser ask Microsoft anything.
    if (c.aud !== this.d.settings.clientId) throw new DoorShut(401, "the token is for another application");
    if (c.exp * 1000 + SKEW_MS <= now) throw new DoorShut(401, "the token is too old");
    if (c.nbf !== undefined && c.nbf * 1000 - SKEW_MS > now) throw new DoorShut(401, "the token is not good yet");
    if (c.exp * 1000 - now > LONGEST_MS) throw new DoorShut(401, "the token would be good for longer than what was taken is remembered");
    const key = (await this.keys(kid)).find((k) => k.kid === kid);
    if (!key) throw new DoorShut(401, "the token's key is not one of Microsoft's");
    let good = false;
    try {
      const k = await crypto.subtle.importKey("jwk", { kty: "RSA", n: key.n, e: key.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", k, fromB64(sig), new TextEncoder().encode(`${head}.${body}`));
    } catch { /* not good */ }
    if (!good) throw new DoorShut(401, "the token's signature does not check");
    // Only now is the message itself looked at.
    if (!key.endorsements.includes(CHANNEL)) throw new DoorShut(403, "the token's key is not endorsed for Teams");
    let raw: unknown = null;
    try { raw = JSON.parse(text); } catch { /* does not fit, below */ }
    const p = Activity.safeParse(raw);
    if (!p.success) throw new DoorShut(403, `the message does not fit (${[...new Set(p.error.issues.map((i) => i.path.join(".") || "shape"))].join(", ")})`);
    const a = p.data, { clientId, tenant } = this.d.settings, service = serviceOf(a.serviceUrl), said = [c.serviceUrl, c.serviceurl].filter((u) => u !== undefined);
    if (!said.length || said.some((u) => bare(u) !== bare(a.serviceUrl))) throw new DoorShut(403, "the token is for another address than the message's");
    if (!service) throw new DoorShut(403, "the message's address is not one of Teams'");
    if (a.recipient.id.toLowerCase() !== `28:${clientId}`) throw new DoorShut(403, "the message is for another bot");
    const of = [a.conversation.tenantId, a.channelData?.tenant?.id].filter((t) => t !== undefined);
    if (!of.length || of.some((t) => t !== tenant)) throw new DoorShut(403, "the message is of another directory");
    return { type: a.type, id: a.id ?? null, text: a.text ?? "", locale: a.locale ?? "", action: a.action ?? "", from: a.from.id, person: a.from.aadObjectId ?? null, chat: { id: a.conversation.id, service }, name: a.conversation.name ?? "",
      kind: a.conversation.conversationType === "personal" ? "personal" : a.conversation.conversationType === "groupChat" ? "group" : "other", whispered: a.recipient.isTargeted === true };
  }
}
