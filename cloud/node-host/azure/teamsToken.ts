// The token the Teams tab sends (./teams.ts): whether Microsoft Entra signed it, for Purser's own application, for a person of the one
// directory in the settings, asked for by a program the page opens in. It says who is signed in there and nothing more; what that person may see here
// is the tie's to say (./teamsTies.ts). What the tab itself says about its person (its context) is never read: anybody can write that.
//   https://learn.microsoft.com/en-us/microsoftteams/platform/tabs/how-to/authentication/tab-sso-register-aad (3 November 2026)
//   https://learn.microsoft.com/en-us/entra/identity-platform/access-token-claims-reference
import { z } from "zod";
import { readCapped } from "../../../src/workplace/http.js";
import { fromB64 } from "../../src/crypto.js";
import type { Fetch } from "./m365Graph.js";
import { GUID } from "./m365Settings.js";
import type { TeamsSettings } from "./teamsSettings.js";

const OFFICE = "d3590ed6-52b3-4102-aeff-aad2292ab01c", OUTLOOK_WEB = "bc59ab01-8403-45c6-8796-ac3ef710b3e3", OFFICE_WEB = "93d53678-613d-4013-afc1-62e9e444a0a5";
/**
 * The programs the tab opens in, by Microsoft's fixed ids, and no other: Teams (desktop and phone, web), Microsoft 365 (web,
 * desktop, phone) and Outlook (desktop, which shares its id with Microsoft 365 on a phone; web; phone).
 *   https://learn.microsoft.com/en-us/microsoftteams/platform/m365-apps/extend-m365-teams-personal-tab (3 November 2026)
 */
export const TAB_CLIENTS: ReadonlySet<string> = new Set(["1fec8e78-bce4-4aaf-ab1b-5451cc387264", "5e3ce6c0-2b1f-4285-8d4b-75ee78787346", "4765445b-32c6-49b0-83e6-1d93765276ca", "0ec893e0-5785-4de6-99da-4ed124e5296c", OFFICE, OUTLOOK_WEB, "27922004-5251-4030-b22d-91ecd9a37ea4"]);
/**
 * And those the pane opens in (./teamsPane.ts): Outlook, Word, Excel and PowerPoint on a desktop, which share one id, Outlook in a browser, and
 * the other three in a browser. Those routes take a file in, so a token out of Teams does not open them.
 *   https://learn.microsoft.com/en-us/office/dev/add-ins/develop/register-sso-add-in-aad-v2 (24 July 2026)
 */
export const PANE_CLIENTS: ReadonlySet<string> = new Set([OFFICE, OUTLOOK_WEB, OFFICE_WEB]);
/** The one scope Purser's registration has (infra/azure/services/teams.md). */
export const TAB_SCOPE = "access_as_user";
/** However long a directory lets its tokens live: one that somebody took is of no use after this. */
export const OLDEST_MS = 2 * 3_600_000;
const SKEW_MS = 60_000, KEYS_FOR_MS = 3_600_000, ASK_AGAIN_MS = 60_000, MAX_TOKEN = 16_000;

/** bad: this token opens nothing. away: Microsoft's keys could not be read, so nobody knows; that opens nothing either. */
export class TabRefused extends Error {
  /** `by`: which program asked for the token, where that is what was wrong: an id of Microsoft's, for the log. */
  constructor(readonly kind: "bad" | "away", why: string, readonly by?: string) { super(why); this.name = "TabRefused"; }
}
export interface TabPerson { directory: string; person: string }

const guid = z.string().regex(GUID).transform((s) => s.toLowerCase());
const Header = z.object({ alg: z.literal("RS256"), kid: z.string().min(1).max(200) });
const Claims = z.object({ ver: z.literal("2.0"), iss: z.string().max(200), aud: guid, tid: guid, oid: guid, azp: guid, scp: z.string().max(1_000), exp: z.number(), iat: z.number(), nbf: z.number().optional(), idtyp: z.string().optional() });
const Key = z.object({ kid: z.string(), kty: z.literal("RSA"), n: z.string().max(2_000), e: z.string().max(20) });
type Key = z.infer<typeof Key>;

function part<T>(text: string, schema: z.ZodType<T>, what: string): T {
  let raw: unknown = null;
  try { raw = JSON.parse(new TextDecoder().decode(fromB64(text))); } catch { /* does not fit, below */ }
  const p = schema.safeParse(raw);
  // Which of them, for the log; never what stood there.
  if (!p.success) throw new TabRefused("bad", `the token's ${what} does not fit (${[...new Set(p.error.issues.map((i) => i.path.join(".") || "shape"))].join(", ")})`);
  return p.data;
}

export class TabTokens {
  private held: { keys: Key[]; at: number } | null = null;
  private asking: Promise<Key[]> | null = null;
  constructor(private readonly d: { settings: Pick<TeamsSettings, "tenant" | "clientId">; fetch: Fetch; now: () => Date }) {}

  private async keys(kid: string): Promise<Key[]> {
    const { held } = this, age = held ? this.d.now().getTime() - held.at : Infinity;
    // A key nobody knows makes Purser ask again, once a minute at most: made-up tokens cannot make it ask for each.
    if (held && age < KEYS_FOR_MS && (age < ASK_AGAIN_MS || held.keys.some((k) => k.kid === kid))) return held.keys;
    this.asking ??= this.read().finally(() => { this.asking = null; });
    return this.asking;
  }
  private async read(): Promise<Key[]> {
    let raw: unknown;
    try {
      const r = await this.d.fetch(`https://login.microsoftonline.com/${this.d.settings.tenant}/discovery/v2.0/keys`, { method: "GET", redirect: "error", headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
      if (!r.ok) throw new Error(String(r.status));
      raw = JSON.parse(new TextDecoder().decode(await readCapped(r, 512 * 1024, "Entra's keys")));
    } catch { throw new TabRefused("away", "Microsoft's keys could not be read"); }
    const list = z.object({ keys: z.array(z.unknown()).max(100) }).safeParse(raw);
    if (!list.success) throw new TabRefused("away", "Microsoft's keys could not be read");
    const keys = list.data.keys.flatMap((k) => { const p = Key.safeParse(k); return p.success ? [p.data] : []; });
    this.held = { keys, at: this.d.now().getTime() };
    return keys;
  }

  /** Who the token is of, when one of `programs` asked for it. Throws TabRefused for anything that is not all of it. */
  async who(token: string, programs: ReadonlySet<string>): Promise<TabPerson> {
    const parts = token.split("."), { tenant, clientId } = this.d.settings;
    if (token.length > MAX_TOKEN || parts.length !== 3) throw new TabRefused("bad", "no token");
    const [head, body, sig] = parts as [string, string, string], { kid } = part(head, Header, "head"), c = part(body, Claims, "claims");
    // Told before a key is asked for: only a token that could be ours makes Purser ask Microsoft anything.
    if (c.tid !== tenant || c.iss !== `https://login.microsoftonline.com/${tenant}/v2.0`) throw new TabRefused("bad", "the token is of another directory");
    if (c.aud !== clientId) throw new TabRefused("bad", "the token is for another application");
    if (!programs.has(c.azp)) throw new TabRefused("bad", "the token was asked for by a program this page does not open in", c.azp);
    if (c.idtyp === "app" || !c.scp.split(" ").includes(TAB_SCOPE)) throw new TabRefused("bad", "the token is not a person's, or has another scope");
    const t = this.d.now().getTime();
    if (c.exp * 1000 + SKEW_MS <= t || c.iat * 1000 + OLDEST_MS <= t) throw new TabRefused("bad", "the token is too old");
    if (c.iat * 1000 - SKEW_MS > t || (c.nbf ?? c.iat) * 1000 - SKEW_MS > t) throw new TabRefused("bad", "the token is not good yet");
    const key = (await this.keys(kid)).find((k) => k.kid === kid);
    if (!key) throw new TabRefused("bad", "the token's key is not one of Microsoft's");
    let good = false;
    try {
      const k = await crypto.subtle.importKey("jwk", { kty: "RSA", n: key.n, e: key.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
      good = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", k, fromB64(sig), new TextEncoder().encode(`${head}.${body}`));
    } catch { /* not good */ }
    if (!good) throw new TabRefused("bad", "the token's signature does not check");
    return { directory: c.tid, person: c.oid };
  }
}
