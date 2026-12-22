// Watch, no model: reads what already exists and says what is wrong. It asks the same public addresses a visitor can, and
// reads this Worker's own checks. The reading is ./watchReads.ts; here is the judgement, from what was read.
//
// Why it exists: from 21 to 22 December 2026 the live portal had no sanctions list. /v1/health said so, in a field nobody
// read: its `ok` stayed true and its status 200, so the five-minute probe called it good. Watch reads every field.
//
// What could not be read is "unknown", never good. No secret's value is read here, only whether a name is set.
import { z } from "zod";
import { type Act, type Check, type CheckState, type Item, type WatchReport, type Words } from "./api.js";
import { DAY_MS, dayWords, hourWords } from "./when.js";
import { REPO_URL } from "./deadlines.js";
import { SANCTIONS_MAX_AGE_DEFAULT } from "../compliance/sanctions/rule.js";
import type { UptimeStatus } from "../ops/uptime.js";

export type SiteName = "portal" | "demo" | "site";
/** One health address's answer: its status and body as text, or null when it did not answer. */
export interface SiteAnswer { name: SiteName; url: string; answer: { status: number; body: string } | null }
export interface MainCommit { sha: string; at: string }
export interface FailedRun { name: string; at: string; url: string }
export interface Settings { missing: { name: string; for: Words }[]; off: { name: string; for: Words }[] }
export interface WatchInput {
  now: number;
  sites: readonly SiteAnswer[];
  /** This Worker's five-minute probes; null when they could not be asked. */
  uptime: Pick<UptimeStatus, "open_alerts" | "alerting" | "last_run_at"> | null;
  /** The newest commits on main, the newest first. */
  main: readonly MainCommit[] | null;
  /** Scheduled workflows whose last run on main failed. */
  failed: readonly FailedRun[] | null;
  domainEnds: string | null; certificateEnds: string | null;
  settings: Settings;
}

const Sanctions = z.object({ status: z.enum(["fresh", "stale", "missing"]), updated_at: z.string().max(40).nullable() });
const Cloud = z.object({ ok: z.boolean(), build: z.object({ sha: z.string().max(60).nullable() }).optional(), security: z.object({ ok: z.boolean() }).optional(), integrity: z.object({ ok: z.boolean() }).optional(), sanctions: Sanctions.optional() });
const Site = z.object({ status: z.string().max(60), alerts: z.array(z.string().max(100)).max(50), build: z.object({ sha: z.string().max(60).nullable() }).optional(), security: z.object({ ok: z.boolean() }).optional() });
const parse = <T>(schema: z.ZodType<T>, s: SiteAnswer): T | null => { try { return schema.safeParse(JSON.parse(s.answer?.body ?? "")).data ?? null; } catch { return null; } };

export const SITE_WORDS: Record<SiteName, Words> = { portal: { en: "The portal", nl: "Het portaal" }, demo: { en: "The demo", nl: "De demo" }, site: { en: "The site", nl: "De site" } };
const DASHBOARD: Record<SiteName, string> = { portal: "purser-cloud", demo: "purser-try", site: "kit11" };
const dashboard = (s: SiteName, tab: "settings" | "observability/logs"): string => `https://dash.cloudflare.com/?to=/:account/workers/services/view/${DASHBOARD[s]}/production/${tab}`;
export const UPDATE_LIST = "npm run sanctions:update";
/** Days before the hold on which Watch starts to say so, as .github/workflows/sanctions-age.yml does. */
const LIST_WARN_DAYS = 2, BEHIND_DAYS = 3, DOMAIN_DAYS = 45, CERTIFICATE_DAYS = 14, SILENT_MS = 30 * 60_000;

/** The moment from which payments above the limit are held for the list's age. */
export const heldFrom = (updatedAt: string): number => Date.parse(updatedAt) + Number(SANCTIONS_MAX_AGE_DEFAULT) * DAY_MS;

export function watch(w: WatchInput): WatchReport {
  const checks: Check[] = [], items: Item[] = [];
  const check = (id: string, name: Words, state: CheckState, en: string, nl: string) => { checks.push({ id, name, state, says: { en, nl } }); };
  const item = (id: string, i: Omit<Item, "id" | "from" | "group"> & { group?: Item["group"] }) => { items.push({ id: `watch:${id}`, from: "watch", group: "security", ...i }); };
  const open = (url: string, en: string, nl: string): Act => ({ do: "open", url, label: { en, nl } });

  // ── Each Worker, field by field ──
  const live: { name: SiteName; sha: string }[] = [];
  for (const s of w.sites) {
    const n = SITE_WORDS[s.name], lower = (x: string) => x[0]!.toLowerCase() + x.slice(1);
    const cloud = s.name === "site" ? null : parse(Cloud, s), site = s.name === "site" ? parse(Site, s) : null, body = cloud ?? site;
    const down = !body || cloud?.ok === false;
    if (down) {
      check(`up:${s.name}`, n, "bad", s.answer ? `Answered ${s.answer.status}, not as it should.` : "Did not answer.", s.answer ? `Antwoordde ${s.answer.status}, niet zoals het hoort.` : "Gaf geen antwoord.");
      item(`up:${s.name}`, { title: { en: `${n.en} does not answer as it should`, nl: `${n.nl} antwoordt niet zoals het hoort` }, why: { en: "Its health page did not give a good answer when Watch asked. Look at it yourself, then at its log.", nl: "De gezondheidspagina gaf geen goed antwoord toen Watch het vroeg. Kijk zelf, en dan in het logboek." }, due: null, act: open(s.url, "Look at it", "Bekijk het"), also: open(dashboard(s.name, "observability/logs"), "Open its log", "Open het logboek") });
    } else check(`up:${s.name}`, n, "good", "Answers.", "Antwoordt.");
    if (!body) continue;
    if (body.build?.sha) live.push({ name: s.name, sha: body.build.sha });
    for (const [field, en, nl] of [["security", "Its security check found something", "De beveiligingscontrole vond iets"], ["integrity", "A record does not match its hash", "Een record klopt niet met zijn hash"]] as const) {
      const f = field === "security" ? body.security : cloud?.integrity;
      if (f && !f.ok) { check(`${field}:${s.name}`, { en: `${n.en}: ${field}`, nl: `${n.nl}: ${field === "security" ? "beveiliging" : "integriteit"}` }, "bad", `${en}.`, `${nl}.`); item(`${field}:${s.name}`, { title: { en: `${n.en}: ${lower(en)}`, nl: `${n.nl}: ${lower(nl)}` }, why: { en: "The alarm stands until its cause is gone. Its log names the event.", nl: "Het alarm blijft staan tot de oorzaak weg is. In het logboek staat welke gebeurtenis." }, due: null, act: open(dashboard(s.name, "observability/logs"), "Open its log", "Open het logboek") }); }
    }
    for (const a of site?.alerts ?? []) { check(`alarm:${a}`, { en: `Alarm: ${a}`, nl: `Alarm: ${a}` }, "bad", "It stands now.", "Het staat nu."); if (a !== "security_alarm" || body.security?.ok !== false) item(`alarm:${a}`, { title: { en: `An alarm stands on the site: ${a}`, nl: `Er staat een alarm op de site: ${a}` }, why: { en: "The site's health page answers with it until the cause is gone.", nl: "De gezondheidspagina van de site meldt het tot de oorzaak weg is." }, due: null, act: open(s.url, "Look at it", "Bekijk het") }); }

    // ── The sanctions list (docs/security/sanctions-screening.md) ──
    if (!cloud) continue;
    const list = cloud.sanctions, name: Words = { en: `Sanctions list, ${lower(n.en)}`, nl: `Sanctielijst, ${lower(n.nl)}` };
    const also: Act = { do: "copy", text: UPDATE_LIST, label: { en: "Copy the command", nl: "Kopieer het commando" } }, health = open(s.url, "See what it says", "Bekijk wat er staat"), steps = open(`${REPO_URL}/blob/main/docs/security/sanctions-screening.md#owner-steps-weekly`, "Open the steps", "Open de stappen");
    if (!list) check(`sanctions:${s.name}`, name, "unknown", "Its health page does not say.", "De gezondheidspagina zegt er niets over.");
    else if (list.status === "missing" || !list.updated_at || !Number.isFinite(Date.parse(list.updated_at))) {
      check(`sanctions:${s.name}`, name, "bad", "There is none. Payments above the limit are held.", "Er is er geen. Betalingen boven de limiet staan stil.");
      item(`sanctions:${s.name}:missing`, { title: { en: `${n.en} has no sanctions list`, nl: `${n.nl} heeft geen sanctielijst` }, why: { en: "Every payment above the limit is held now. A deploy should bring the list by itself. If it did not, upload it: the steps are on the page.", nl: "Elke betaling boven de limiet staat nu stil. Een deploy hoort de lijst vanzelf mee te brengen. Gebeurde dat niet, upload hem dan: de stappen staan op de pagina." }, due: new Date(w.now).toISOString(), act: steps, also: health });
    } else {
      const at = heldFrom(list.updated_at), h = hourWords(at), days = Math.floor((w.now - Date.parse(list.updated_at)) / DAY_MS), held = at <= w.now || list.status === "stale", soon = at - w.now <= LIST_WARN_DAYS * DAY_MS;
      check(`sanctions:${s.name}`, name, held ? "bad" : soon ? "soon" : "good", `${days} days old. ${held ? "Payments above the limit are held since" : "Payments above the limit are held from"} ${h.en}.`, `${days} dagen oud. ${held ? "Betalingen boven de limiet staan stil sinds" : "Betalingen boven de limiet staan stil vanaf"} ${h.nl}.`);
      if (held || soon) item(`sanctions:${s.name}:${held ? "held" : "soon"}`, { title: held ? { en: `${n.en} holds payments: the sanctions list is too old`, nl: `${n.nl} houdt betalingen tegen: de sanctielijst is te oud` } : { en: "Update the sanctions list", nl: "Werk de sanctielijst bij" }, why: { en: `${n.en}'s list is ${days} days old. Payments above the limit are held ${held ? "since" : "from"} ${h.en}. Update it, merge and deploy.`, nl: `De lijst van ${lower(n.nl)} is ${days} dagen oud. Betalingen boven de limiet staan stil ${held ? "sinds" : "vanaf"} ${h.nl}. Werk hem bij, merge en deploy.` }, due: new Date(at).toISOString(), act: also, also: health });
    }
  }

  // ── The five-minute probes: what stands, and whether anybody would hear ──
  if (!w.uptime) check("uptime", { en: "Five-minute checks", nl: "Controle elke vijf minuten" }, "unknown", "Could not be asked.", "Kon niet worden gevraagd.");
  else {
    const last = w.uptime.last_run_at, silent = !last || w.now - Date.parse(last) > SILENT_MS, alerts = w.uptime.open_alerts;
    check("uptime", { en: "Five-minute checks", nl: "Controle elke vijf minuten" }, silent || alerts.length ? "bad" : "good", silent ? "No round in the last half hour." : alerts.length ? alerts.length === 1 ? "One alarm stands." : `${alerts.length} alarms stand.` : "No alarm stands.", silent ? "Geen ronde in het laatste halfuur." : alerts.length ? alerts.length === 1 ? "Er staat één alarm." : `Er staan ${alerts.length} alarmen.` : "Er staat geen alarm.");
    if (silent) item("uptime:silent", { title: { en: "The five-minute checks have stopped", nl: "De controle van elke vijf minuten staat stil" }, why: { en: "While they are silent, nobody is told when the site or the portal is down.", nl: "Zolang ze stil zijn, hoort niemand het als de site of het portaal eruit ligt." }, due: null, act: open(dashboard("site", "observability/logs"), "Open its log", "Open het logboek") });
    for (const a of alerts) item(`uptime:${a.key}#${a.incident}`, { title: { en: a.summary.split(":")[0]!, nl: a.summary.split(":")[0]! }, why: { en: `${a.summary}. Since ${hourWords(a.since).en}.`, nl: `Dit alarm staat sinds ${hourWords(a.since).nl}. Op de statuspagina staan de metingen.` }, due: null, act: open("/status", "Open the status page", "Open de statuspagina") });
    if (!w.uptime.alerting.ok) { check("alerting", { en: "Alarms reach you", nl: "Alarmen bereiken je" }, "bad", "No channel is set.", "Er is geen kanaal ingesteld."); item("alerting", { title: { en: "Nobody is told when the site goes down", nl: "Niemand hoort het als de site eruit ligt" }, why: { en: "No alarm channel is set on the site's Worker. Set UPTIME_NTFY_URL to a private ntfy topic on your phone.", nl: "Op de Worker van de site is geen alarmkanaal ingesteld. Zet UPTIME_NTFY_URL op een eigen ntfy-onderwerp op je telefoon." }, due: null, act: open(dashboard("site", "settings"), "Open its settings", "Open de instellingen"), also: { do: "copy", text: "npx wrangler secret put UPTIME_NTFY_URL", label: { en: "Copy the command", nl: "Kopieer het commando" } } }); }
    else check("alerting", { en: "Alarms reach you", nl: "Alarmen bereiken je" }, "good", `By ${w.uptime.alerting.channels.join(", ")}.`, `Via ${w.uptime.alerting.channels.join(", ")}.`);
  }

  // ── The scheduled checks on GitHub ──
  const scheduled: Words = { en: "Scheduled checks on GitHub", nl: "Geplande controles op GitHub" };
  if (!w.failed) check("scheduled", scheduled, "unknown", "GitHub did not answer.", "GitHub gaf geen antwoord.");
  else {
    const f = w.failed, names = f.map((r) => r.name).join(", ");
    check("scheduled", scheduled, f.length ? "bad" : "good", f.length ? `Failed: ${names}.` : "None has failed.", f.length ? `Mislukt: ${names}.` : "Geen enkele is mislukt.");
    if (f.length) item(`scheduled:${f.map((r) => r.name).sort().join("+")}`.slice(0, 190), { title: f.length === 1 ? { en: `A scheduled check failed: ${f[0]!.name}`, nl: `Een geplande controle is mislukt: ${f[0]!.name}` } : { en: `${f.length} scheduled checks failed`, nl: `${f.length} geplande controles zijn mislukt` }, why: f.length === 1 ? { en: `Its last run was red, on ${dayWords(f[0]!.at).en}. The run says why.`, nl: `De laatste keer was rood, op ${dayWords(f[0]!.at).nl}. In de run staat waarom.` } : { en: `The last run of each was red: ${names}.`, nl: `De laatste keer waren ze rood: ${names}.` }, due: null, act: open(f.length === 1 ? f[0]!.url : `${REPO_URL}/actions?query=event%3Aschedule+is%3Afailure+branch%3Amain`, "Open the run", "Open de run") });
  }

  // ── What is live against main ──
  const version: Words = { en: "Live version", nl: "Versie die live staat" };
  if (!w.main?.length || !live.length) check("version", version, "unknown", "Could not be compared with main.", "Kon niet met main worden vergeleken.");
  else {
    const main = w.main, behind = live.map((l) => ({ ...l, n: main.findIndex((c) => c.sha.startsWith(l.sha) || l.sha.startsWith(c.sha)) })).filter((l) => l.n !== 0);
    if (!behind.length) check("version", version, "good", "Everything on main is live.", "Alles op main staat live.");
    else {
      // The oldest change that is not live yet: the one just after the live commit, or the oldest known when that is further back.
      const n = Math.max(...behind.map((b) => (b.n < 0 ? main.length : b.n))), since = main[n - 1]!.at, more = behind.some((b) => b.n < 0), who = { en: behind.map((b) => SITE_WORDS[b.name].en.toLowerCase()).join(", "), nl: behind.map((b) => SITE_WORDS[b.name].nl.toLowerCase()).join(", ") }, old = w.now - Date.parse(since) > BEHIND_DAYS * DAY_MS, many: Words = { en: `${n}${more ? " or more" : ""} ${n === 1 ? "change" : "changes"}`, nl: `${n}${more ? " of meer" : ""} ${n === 1 ? "wijziging" : "wijzigingen"}` };
      check("version", version, old ? "soon" : "good", `${many.en} on main not live: ${who.en}.`, `${many.nl} op main niet live: ${who.nl}.`);
      if (old) item("version", { group: "other", title: { en: "Put main live", nl: "Zet main live" }, why: { en: `Waiting since ${dayWords(since).en}: ${many.en} (${who.en}).`, nl: `Dit wacht sinds ${dayWords(since).nl}: ${many.nl} (${who.nl}).` }, due: null, act: open(`${REPO_URL}/actions/workflows/deploy.yml`, "Open the deploy", "Open de deploy"), also: { do: "copy", text: "npm run deploy", label: { en: "Copy the command", nl: "Kopieer het commando" } } });
    }
  }

  // ── The domain and its certificate ──
  for (const [id, ends, days, name, en, nl, url] of [
    ["domain", w.domainEnds, DOMAIN_DAYS, { en: "Domain", nl: "Domein" }, "Renew the domain purseragent.com", "Verleng het domein purseragent.com", "https://dash.cloudflare.com/?to=/:account/domains/view/purseragent.com"],
    ["certificate", w.certificateEnds, CERTIFICATE_DAYS, { en: "Certificate", nl: "Certificaat" }, "The site's certificate is not renewed", "Het certificaat van de site is niet vernieuwd", "https://dash.cloudflare.com/?to=/:account/purseragent.com/ssl-tls/edge-certificates"],
  ] as const) {
    if (!ends || !Number.isFinite(Date.parse(ends))) { check(id, name, "unknown", "Its public record did not answer.", "Het openbare register gaf geen antwoord."); continue; }
    const d = dayWords(ends), left = Date.parse(ends) - w.now, near = left < days * DAY_MS;
    check(id, name, left <= 0 ? "bad" : near ? "soon" : "good", `Until ${d.en}.`, `Tot ${d.nl}.`);
    if (near) item(`${id}:${left <= 0 ? "ended" : "soon"}`, { title: { en, nl }, why: { en: `It ${left <= 0 ? "ended" : "ends"} on ${d.en}. ${id === "domain" ? "Without it the site, the portal and every e-mail address stop." : "Cloudflare renews it by itself weeks ahead; that did not happen."}`, nl: `Het ${left <= 0 ? "liep af" : "loopt af"} op ${d.nl}. ${id === "domain" ? "Zonder domein stoppen de site, het portaal en elk e-mailadres." : "Cloudflare vernieuwt het vanzelf, weken vooraf; dat is niet gebeurd."}` }, due: new Date(Date.parse(ends)).toISOString(), act: open(url, "Open Cloudflare", "Open Cloudflare") });
  }

  // ── Settings: names only ──
  const m = w.settings.missing, off = w.settings.off, listed = (l: Settings["missing"], k: "en" | "nl") => l.map((s) => `${s.name} (${s.for[k]})`).join(", ");
  check("settings", { en: "Settings", nl: "Instellingen" }, m.length ? "soon" : "good", m.length ? `Not set: ${listed(m, "en")}.` : "Every setting a feature needs is set.", m.length ? `Niet ingesteld: ${listed(m, "nl")}.` : "Elke instelling die een functie nodig heeft is gezet.");
  if (off.length) check("settings:off", { en: "Off until you want it", nl: "Uit tot jij het wilt" }, "off", `${listed(off, "en")}.`, `${listed(off, "nl")}.`);
  if (m.length) item(`settings:${m.map((s) => s.name).join("+")}`.slice(0, 190), { group: "other", title: m.length === 1 ? { en: `Set ${m[0]!.name}`, nl: `Zet ${m[0]!.name}` } : { en: `Set ${m.length} missing settings`, nl: `Zet ${m.length} ontbrekende instellingen` }, why: { en: `Without ${m.length === 1 ? "it" : "them"}: ${listed(m, "en")}.`, nl: `Zonder: ${listed(m, "nl")}.` }, due: null, act: open(dashboard("site", "settings"), "Open the settings", "Open de instellingen"), also: { do: "copy", text: m.map((s) => `npx wrangler secret put ${s.name}`).join("\n"), label: m.length === 1 ? { en: "Copy the command", nl: "Kopieer het commando" } : { en: "Copy the commands", nl: "Kopieer de commando's" } } });
  return { at: new Date(w.now).toISOString(), checks, items };
}

/** What the desk says when Watch itself has not looked: silence is not good news. */
export function watchSilent(at: string | null, now: number): Item | null {
  if (at !== null && now - Date.parse(at) < 3 * 3_600_000) return null;
  const w = at === null ? null : hourWords(at);
  return { id: "watch:silent", from: "watch", group: "security", due: null, title: { en: "Watch has stopped looking", nl: "Watch kijkt niet meer" }, why: w ? { en: `Its last look was ${w.en}. What follows may be old.`, nl: `De laatste keer was ${w.nl}. Wat hieronder staat kan oud zijn.` } : { en: "It has not looked yet.", nl: "Er is nog niet gekeken." }, act: { do: "go", to: "watch", label: { en: "Look now", nl: "Kijk nu" } } };
}
