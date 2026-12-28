/**
 * The desk's own connections (X-591-063, X-591-069): what each may do, and whether its last answer can still be trusted.
 *
 * Rights. Each connection says in plain words what Purser does with it, what it never does, and what holds that: the
 * token itself, or Purser's own code and the gate (a Contabo login can do more than Purser asks of it, and the page says
 * so). Settings, Connections shows them; no connection can approve a payment.
 *
 * Freshness. Every request that carries a connection's key passes `wrap`, which writes down when it last worked and how
 * it last failed: refused (401: the key was revoked or ended), not allowed (403), busy (429), down (no answer, or 5xx),
 * or an answer that did not parse. A connection is "fresh" only when it worked in the last 15 minutes and nothing failed
 * since; a failure after it makes it "stale" at once, however recent the last good answer was, and stays until a good
 * answer comes or a new key is sealed. Purser's data from a stale connection is never shown as current (live.ts asks
 * `usable`). The record is a file of the desktop user with times and kinds only: no key, no address, no answer.
 */
import { z } from "zod";
import type { Http } from "./claude.js";
import type { Settings } from "./config.js";

export const CONNECTIONS = ["cloud", "claude", "github", "contabo", "cloudflare", "linkedin"] as const;
export type ConnectionId = (typeof CONNECTIONS)[number];
export type FailKind = "refused" | "not_allowed" | "busy" | "down" | "unreadable" | "too_wide";

export interface Rights { id: ConnectionId; name: string; credential: string; can: readonly string[]; never: readonly string[]; held: string; renew: string }
/** In plain words, for the owner. `held`: what holds the "never" (the token, or Purser's own code and the gate). */
export const RIGHTS: readonly Rights[] = [
  { id: "cloud", name: "Purser Cloud", credential: "purser-cloud", can: ["Read the payments that wait, the books, the cash", "Read what the money agents decided"], never: ["Approve or pay", "Change a limit or the books"], held: "The key itself: Purser Cloud gives it the reading tools only, and this laptop refuses a key that has more.", renew: "In Purser Cloud, make a read-only key for this laptop, then seal it here." },
  { id: "claude", name: "Claude", credential: "purser-claude", can: ["Answer your questions, from the notes and machine state that go with them", "List the models your account offers"], never: ["Change anything on this laptop", "See a note you marked private", "Approve or pay"], held: "Purser's code: a request carries no tool that changes anything.", renew: "Make a new key at Anthropic, then seal it here." },
  { id: "github", name: "GitHub", credential: "purser-github-read", can: ["Read one repository: commits, checks, releases"], never: ["Push, tag or change code"], held: "The token you make: give it read access only. Starting a release uses another token, which only the gate holds, after your PIN and key.", renew: "Make a new read-only token at GitHub, then seal it here." },
  { id: "contabo", name: "Contabo", credential: "purser-contabo", can: ["List your servers and their snapshots", "Start, stop or snapshot one, after your PIN and key"], never: ["Order, reinstall or delete a server"], held: "Purser asks for nothing else, and the gate asks for your PIN and key. The login itself can do more at Contabo.", renew: "Make a new API password at Contabo, then connect again in VPS." },
  { id: "cloudflare", name: "Cloudflare", credential: "purser-cloudflare", can: ["Read what runs: Workers, deployments, the size of the databases"], never: ["Deploy, change a setting or read a table"], held: "The token you make: give it read access only. Purser only ever asks to read.", renew: "Make a new read-only token at Cloudflare, then seal it here." },
  { id: "linkedin", name: "LinkedIn", credential: "purser-linkedin", can: ["Publish one post you wrote and confirmed, after your PIN and key"], never: ["Post by itself", "Read your messages or contacts"], held: "The token (posting only) and the gate, which alone holds it.", renew: "Seal a new token here, with your PIN and key." },
];

export const FRESH_MS = 15 * 60_000;
const Kind = z.enum(["refused", "not_allowed", "busy", "down", "unreadable", "too_wide"]);
const Entry = z.strictObject({ ok_at: z.number().int().nullable(), fail_at: z.number().int().nullable(), fail: Kind.nullable() });
export type Entry = z.infer<typeof Entry>;
const File = z.strictObject({ schema: z.literal("purser.connections/v1"), items: z.partialRecord(z.enum(CONNECTIONS), Entry) });
const NONE: Entry = { ok_at: null, fail_at: null, fail: null };

export type ConnectionState = "off" | "no_key" | "gate" | "unused" | "fresh" | "idle" | "stale";
export interface ConnectionView { id: ConnectionId; name: string; credential: string; state: ConnectionState; level: "ok" | "off" | "warn" | "bad"; label: string; line: string; ok_at: string | null; fail_at: string | null; fail: FailKind | null; can: readonly string[]; never: readonly string[]; held: string; renew: string }

const WHY: Record<FailKind, string> = {
  refused: "It refused the key: revoked, or past its end date.",
  not_allowed: "It answered that this key may not read this.",
  busy: "It asked to slow down.",
  down: "It did not answer.",
  unreadable: "Its answer could not be read.",
  too_wide: "The key can do more than read, so this laptop does not use it.",
};

/** The state of one connection from its record; pure. */
export function stateOf(e: Entry, o: { on: boolean; sealed: boolean | null; now: number }): ConnectionState {
  if (!o.on) return "off";
  if (o.sealed === null) return "gate";
  if (!o.sealed) return "no_key";
  if (e.fail_at !== null && (e.ok_at === null || e.fail_at >= e.ok_at)) return "stale";
  if (e.ok_at === null) return "unused";
  // A clock set back leaves a time in the future: that is not a fresh answer either.
  return o.now >= e.ok_at && o.now - e.ok_at <= FRESH_MS ? "fresh" : "idle";
}

const LABEL: Record<ConnectionState, [ConnectionView["level"], string]> = {
  off: ["off", "Off"], no_key: ["off", "No key"], gate: ["off", "Held by the gate"], unused: ["off", "Not used yet"], fresh: ["ok", "Working"], idle: ["off", "Not asked lately"], stale: ["warn", "Stale"],
};
const iso = (t: number | null) => (t === null ? null : new Date(t).toISOString());

function viewOf(r: Rights, e: Entry, o: { on: boolean; sealed: boolean | null; now: number }): ConnectionView {
  const state = stateOf(e, o), [level, label] = LABEL[state], stale = state === "stale";
  const line = stale ? `${WHY[e.fail!]} What came from it before may be old.${e.fail === "refused" || e.fail === "too_wide" ? ` ${r.renew}` : ""}`
    : state === "no_key" ? r.renew : state === "off" ? "Nothing goes to it." : state === "unused" ? "Its key is sealed; nothing was asked yet."
      : state === "gate" ? "The gate alone holds this key and asks for your PIN and key each time." : state === "idle" ? "It worked when it was last asked." : "It answered, and nothing failed since.";
  return { id: r.id, name: r.name, credential: r.credential, state, level: stale && (e.fail === "refused" || e.fail === "too_wide") ? "bad" : level, label: stale && e.fail === "refused" ? "Refused: stale" : stale && e.fail === "too_wide" ? "Not used" : label, line, ok_at: iso(e.ok_at), fail_at: stale ? iso(e.fail_at) : null, fail: stale ? e.fail : null, can: r.can, never: r.never, held: r.held, renew: r.renew };
}

const HOSTS: Readonly<Record<string, ConnectionId>> = { "api.anthropic.com": "claude", "api.github.com": "github", "auth.contabo.com": "contabo", "api.contabo.com": "contabo", "api.cloudflare.com": "cloudflare", "api.linkedin.com": "linkedin" };
/** What an answer's status says of the connection; null: nothing (a 404 is about the thing asked for, not the key). */
export function outcomeOf(host: string, status: number): "ok" | FailKind | null {
  if (status >= 200 && status < 300) return "ok";
  // Contabo's sign-in answers a wrong or ended password with 400 (OAuth's invalid_grant).
  if (status === 401 || (host === "auth.contabo.com" && status === 400)) return "refused";
  if (status === 403) return "not_allowed";
  if (status === 429) return "busy";
  return status >= 500 || status === 0 ? "down" : null;
}

export interface HealthDeps { read(): string | null; write(text: string): void; now(): number; settings(): Settings; sealed(credential: string): boolean }

export function connectorHealth(d: HealthDeps) {
  let items: Partial<Record<ConnectionId, Entry>> = (() => { try { const p = File.safeParse(JSON.parse(d.read() ?? "")); return p.success ? p.data.items : {}; } catch { return {}; } })();
  const save = () => { try { d.write(`${JSON.stringify({ schema: "purser.connections/v1", items })}\n`); } catch { /* the memory still has it */ } };
  const entry = (id: ConnectionId) => items[id] ?? NONE;
  const isOn = (id: ConnectionId, s: Settings) => (id === "cloud" ? s.cloud_host !== null : s[id].enabled);
  const facts = (id: ConnectionId) => { const s = d.settings(), r = RIGHTS.find((x) => x.id === id)!; return { r, on: isOn(id, s), sealed: id === "linkedin" ? null : d.sealed(r.credential), now: d.now() }; };
  function note(id: ConnectionId, what: "ok" | FailKind): void {
    const e = entry(id), now = d.now();
    const next: Entry = what === "ok" ? { ok_at: now, fail_at: null, fail: null } : { ok_at: e.ok_at, fail_at: now, fail: what };
    // Not written again for every request while nothing changed: the file moves at most once a minute then.
    const quiet = what === "ok" && e.fail === null && e.ok_at !== null && now >= e.ok_at && now - e.ok_at < 60_000;
    items = { ...items, [id]: next };
    if (!quiet) save();
  }
  const idOf = (url: URL): ConnectionId | null => (url.hostname === d.settings().cloud_host ? "cloud" : HOSTS[url.hostname] ?? null);
  return {
    note,
    /** A new key was sealed, or the connection was taken away: its past says nothing any more. */
    forget(id: ConnectionId): void { const next = { ...items }; delete next[id]; items = next; save(); },
    state: (id: ConnectionId): ConnectionState => stateOf(entry(id), facts(id)),
    /** May data read at `at` still be shown as current? Never after a failure, never past the fresh window. */
    usable(id: ConnectionId, at: number): boolean { const now = d.now(), e = entry(id); return !(e.fail_at !== null && e.fail_at >= at) && now >= at && now - at <= FRESH_MS; },
    view: (): ConnectionView[] => RIGHTS.map((r) => { const f = facts(r.id); return viewOf(r, entry(r.id), f); }),
    /** Only requests that carry a key say something of the key: a public health check that answers proves nothing. */
    wrap: (http: Http): Http => async (req) => {
      const url = new URL(req.url), id = idOf(url), keyed = url.hostname === "auth.contabo.com" || Object.keys(req.headers).some((k) => /^(authorization|x-api-key)$/i.test(k));
      if (!id || !keyed) return http(req);
      const asked = d.now();
      try {
        const r = await http(req);
        // One paper this key may not read (a payment's terms) says nothing of the connection; at /mcp it does.
        const o = id === "cloud" && r.status === 403 && url.pathname !== "/mcp" ? null : outcomeOf(url.hostname, r.status);
        // A slow good answer to an older question does not undo a refusal that came since.
        if (o && !(o === "ok" && (entry(id).fail_at ?? -1) > asked)) note(id, o);
        return r;
      } catch (e) { note(id, "down"); throw e; }
    },
  };
}
export type ConnectorHealth = ReturnType<typeof connectorHealth>;
