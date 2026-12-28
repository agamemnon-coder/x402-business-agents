// What Watch reads (./watch.ts judges it): the public health addresses of the three Workers, GitHub's public record of
// main and of the scheduled checks, and the public registers of the domain and its certificate. Each is a GET without a
// visitor's data or a secret in it, with a time limit and a size limit; an answer that is not what it should be is null,
// which Watch shows as unknown. The one optional token (GITHUB_READ_TOKEN) goes to api.github.com only: without it
// GitHub answers a shared address only so often.
import { legalEntityProblem, parseLegalEntity } from "../lib/legalEntity.js";
import type { Doors } from "./setup.js";
import { z } from "zod";
import type { FailedRun, MainCommit, Settings, SiteAnswer } from "./watch.js";
import type { Words } from "./api.js";
import { DAY_MS } from "./when.js";
import { STATUS_APP, STATUS_CLOUD, STATUS_SITE } from "../ops/syntheticChecks.js";

export type Get = (url: string, init: RequestInit) => Promise<Response>;
const TIMEOUT_MS = 10_000, REPO = "agamemnon-coder/x402-business-agents", DOMAIN = "purseragent.com";
export const HEALTH_URLS = [["portal", `${STATUS_APP}/v1/health`], ["demo", `${STATUS_CLOUD}/v1/health`], ["site", `${STATUS_SITE}/health`]] as const;

/** The body as text, at most `max` characters of it read; null when there is no answer or it is longer. */
async function text(get: Get, url: string, max: number, headers: Record<string, string> = {}): Promise<{ status: number; body: string } | null> {
  try {
    const res = await get(url, { headers: { "user-agent": "purser-watch", ...headers }, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
    const reader = res.body?.getReader(), d = new TextDecoder();
    let body = "";
    while (reader) { const { done, value } = await reader.read(); if (done) break; body += d.decode(value, { stream: true }); if (body.length > max) { await reader.cancel().catch(() => undefined); return null; } }
    return { status: res.status, body };
  } catch { return null; }
}
async function data<T>(get: Get, url: string, schema: z.ZodType<T>, max: number, headers: Record<string, string> = {}): Promise<T | null> {
  const r = await text(get, url, max, headers);
  if (r?.status !== 200) return null;
  try { return schema.safeParse(JSON.parse(r.body)).data ?? null; } catch { return null; }
}

export const readSites = (get: Get): Promise<SiteAnswer[]> => Promise.all(HEALTH_URLS.map(async ([name, url]) => ({ name, url, answer: await text(get, url, 50_000) })));

/** The newest commits on main, from the repository's public feed (no token, no API limit). */
export async function readMain(get: Get): Promise<MainCommit[] | null> {
  const r = await text(get, `https://github.com/${REPO}/commits/main.atom`, 500_000);
  if (r?.status !== 200) return null;
  const out = r.body.split("<entry>").slice(1).flatMap((e) => { const sha = /Commit\/([0-9a-f]{40})</.exec(e)?.[1], at = /<updated>([^<]{10,40})<\/updated>/.exec(e)?.[1]; return sha && at && Number.isFinite(Date.parse(at)) ? [{ sha, at }] : []; });
  return out.length ? out : null;
}

const Runs = z.object({ workflow_runs: z.array(z.object({ name: z.string().max(200).nullable(), path: z.string().max(300), conclusion: z.string().max(40).nullable(), created_at: z.string().max(40), html_url: z.string().max(400) })).max(100) });
/** The scheduled workflows whose last finished run on main failed: the failures of nine days, each looked at again for a later good run. */
export async function readFailedRuns(get: Get, now: number, token?: string): Promise<FailedRun[] | null> {
  const headers = { accept: "application/vnd.github+json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, api = `https://api.github.com/repos/${REPO}/actions`;
  const since = new Date(now - 9 * DAY_MS).toISOString().slice(0, 10);
  const failed = await data(get, `${api}/runs?event=schedule&branch=main&status=failure&per_page=100&created=%3E%3D${since}`, Runs, 3_000_000, headers);
  if (!failed) return null;
  const files = [...new Set(failed.workflow_runs.map((r) => /^\.github\/workflows\/([\w.-]+)$/.exec(r.path)?.[1]).filter((f) => f !== undefined))].slice(0, 30), out: FailedRun[] = [];
  for (const f of files) {
    const last = (await data(get, `${api}/workflows/${f}/runs?event=schedule&branch=main&status=completed&per_page=1`, Runs, 200_000, headers))?.workflow_runs[0];
    if (!last) return null;
    if (last.conclusion === "failure" || last.conclusion === "timed_out") out.push({ name: last.name ?? f, at: last.created_at, url: last.html_url.startsWith(`https://github.com/${REPO}/`) ? last.html_url : `https://github.com/${REPO}/actions` });
  }
  return out.sort((a, b) => (a.name < b.name ? -1 : 1));
}

/** When the domain's registration ends, from the .com registry (RDAP). */
export async function readDomainEnds(get: Get): Promise<string | null> {
  const r = await data(get, `https://rdap.verisign.com/com/v1/domain/${DOMAIN}`, z.object({ events: z.array(z.object({ eventAction: z.string(), eventDate: z.string() })) }), 100_000, { accept: "application/rdap+json" });
  const at = r?.events.find((e) => e.eventAction === "expiration")?.eventDate;
  return at && Number.isFinite(Date.parse(at)) ? new Date(at).toISOString() : null;
}

/** When the newest certificate for the domain in the public log ends (Certificate Transparency, as npm run ct-watch reads it). */
export async function readCertificateEnds(get: Get): Promise<string | null> {
  const certs = await data(get, `https://crt.sh/?q=${DOMAIN}&output=json&exclude=expired`, z.array(z.object({ name_value: z.string(), not_after: z.string().max(40) })), 3_000_000);
  // crt.sh writes UTC without a zone.
  const ends = (certs ?? []).filter((c) => c.name_value.split("\n").some((name) => name === DOMAIN)).map((c) => Date.parse(/Z$/.test(c.not_after) ? c.not_after : `${c.not_after}Z`)).filter(Number.isFinite);
  return ends.length ? new Date(Math.max(...ends)).toISOString() : null;
}

/** The settings a feature on the site's Worker needs. A name and what goes wrong without it; whether it is set is all that is read. */
const NEEDED: readonly { names: readonly string[]; for: Words }[] = [
  { names: ["PILOT_SEAL_KEY"], for: { en: "names and invoices people send you are stored unsealed", nl: "namen en facturen die mensen je sturen worden onversleuteld bewaard" } },
  { names: ["PURSER_LEGAL_ENTITY"], for: { en: "a pilot starts without the terms being accepted", nl: "een pilot start zonder dat iemand de voorwaarden accepteert" } },
  { names: ["PILOT_TICKET_KEY"], for: { en: "nobody can start the five-minute pilot by signing in", nl: "niemand kan met inloggen de pilot van vijf minuten starten" } },
];
const CHOICE: readonly { name: string; for: Words }[] = [
  { name: "GROWTH_AGENTS", for: { en: "Claude writes the openings", nl: "Claude schrijft de openingen" } },
  { name: "LOG_SINK_URL", for: { en: "a second copy of the security log", nl: "een tweede kopie van het beveiligingslog" } },
];
const PAIRS = ["GITHUB", "GOOGLE", "MICROSOFT"].map((p) => [`OAUTH_${p}_CLIENT_ID`, `OAUTH_${p}_CLIENT_SECRET`] as const);
/** `told`: how many channels tell the owner of a pilot request; `doors`: who can open the desk (worker/src/inboxSession.ts). */
export function settingsFrom(env: Record<string, unknown>, told: number, doors?: Doors): Settings {
  const on = (n: string) => typeof env[n] === "string" && env[n].trim() !== "";
  const entity = parseLegalEntity(env.PURSER_LEGAL_ENTITY);
  // An entity that is refused is as good as none: the agreements answer 404.
  const missing = NEEDED.flatMap((s) => s.names.filter((n) => !on(n) || (n === "PURSER_LEGAL_ENTITY" && !entity)).map((name) => ({ name, for: s.for })));
  if (entity && legalEntityProblem(env.PURSER_LEGAL_ENTITY)) missing.push({ name: "PURSER_LEGAL_ENTITY", for: { en: "your VAT number is refused and shown nowhere: use the VAT identification number, never the tax number", nl: "je btw-nummer wordt geweigerd en staat nergens: gebruik het btw-id, nooit het omzetbelastingnummer" } });
  if (!told) missing.unshift({ name: "PILOT_NTFY_URL", for: { en: "you are not told of a new pilot request", nl: "je krijgt geen bericht van een nieuwe pilotaanvraag" } });
  if (doors && !doors.key) missing.push({ name: "PILOT_INBOX_KEY", for: { en: "the relay token opens the pilot requests, and the rest of this desk stays shut", nl: "het relay-token opent de pilotaanvragen, en de rest van dit bureau blijft dicht" } });
  if (doors?.access && !doors.owners) missing.push({ name: "PILOT_OWNER_EMAILS", for: { en: "nobody can sign in through Access until you set this", nl: "niemand kan via Access inloggen tot je dit zet" } });
  // Half a sign-in is a button that fails.
  for (const [id, secret] of PAIRS) if (on(id) !== on(secret)) missing.push({ name: on(id) ? secret : id, for: { en: "that sign-in button fails", nl: "die inlogknop werkt niet" } });
  return { missing, off: CHOICE.filter((c) => !on(c.name)), ...(doors ? { doors } : {}) };
}
