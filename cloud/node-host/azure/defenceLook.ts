// The daily look at what Microsoft's security services found in this sandbox (infra/azure/services/defence-job.bicep): a job of its
// own beside the server, started by Azure's clock at 06:00 UTC. It asks three, writes down what they said and ends.
//   node defence-look.mjs     0 when all three answered, 1 when one did not or nothing could be written down, 2 when a setting is wrong
//
//   Defender for Cloud   recommendations about things in this group that are not met            Azure Resource Graph
//   Azure Policy         things in this group that break the sandbox's own rules               Azure Resource Graph
//   Microsoft Sentinel   incidents that nobody closed                                          its own list
//
// Why not the server: what Microsoft finds wrong is the last thing a thief in the server should be able to ask for. This job has an
// identity of its own, which reads findings and writes this record; the server reads the record, and has no right on Azure's management.
//
// NOUGHT IS SAID ONLY WHEN IT WAS SEEN. Resource Graph answers an empty list as well to somebody who may not read, and before
// Microsoft has looked at all. So both are also asked how much was looked at; when that is nothing, it is "not known".
import { z } from "zod";
import { cappedText } from "../../../src/lib/cappedBody.js";
import { logEvent } from "../../src/log.js";
import { managedIdentity, type TokenSource } from "../managedIdentity.js";
import { SettingsRefusedHere } from "../settings.js";
import { shaOf } from "./backupSet.js";
import { backupStore } from "./backupStore.js";
import { counted, LookRecord, lookName, isRule, MOST_NAMED, plain, RULES, SOURCES, type Finding, type Source } from "./defenceRecord.js";
import { readLookSettings, type LookSettings } from "./defenceSettings.js";
import type { Fetch } from "./fraudLabRecord.js";

const ARM = "https://management.azure.com", GRAPH_API = "2022-10-01", INCIDENTS_API = "2025-09-01";
/** The assignment of the sandbox's own rules (infra/azure/defence/group.bicep). */
export const ASSIGNMENT = "purser-defence";
const TRIES = 3, MAX_ANSWER = 8 * 1024 * 1024, PAGES = 20, PATIENCE_MS = 60_000;

interface Told { open: number; findings: Finding[] }
/** The type of thing an id of Azure's is about: the last provider in it that is not the finding itself. */
export function aboutOf(id: unknown): Finding["about"] {
  const parts = (typeof id === "string" ? id : "").split(/\/providers\//i).slice(1).filter((p) => !/^Microsoft\.(?:Security|PolicyInsights|Authorization\/policy)/i.test(p));
  const [ns, ...rest] = (parts.at(-1) ?? "").split("/"), type = [ns, ...rest.filter((_, i) => i % 2 === 0)].join("/");
  // Resource Graph writes them in small letters; the name of a service reads better with its capital.
  const said = type.replace(/^microsoft\./i, "Microsoft.");
  return /^Microsoft\.[A-Za-z]{2,40}(?:\/[A-Za-z]{2,60}){1,4}$/.test(said) ? said : null;
}
const severityOf = (s: unknown): Finding["severity"] => { const w = String(s).toLowerCase(); return w === "high" || w === "critical" ? "high" : w === "medium" ? "medium" : w === "low" || w === "informational" ? "low" : "unknown"; };
const when = (s: unknown): string | null => { const t = typeof s === "string" ? Date.parse(s) : NaN; return Number.isNaN(t) ? null : new Date(t).toISOString(); };
const RANK = { high: 0, medium: 1, unknown: 2, low: 3 } as const;
const worstFirst = (all: Finding[]): Finding[] => all.sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.name.localeCompare(b.name));

const Rows = z.object({ data: z.array(z.record(z.string(), z.unknown())), totalRecords: z.number().int().min(0).optional(), $skipToken: z.string().min(1).max(4_000).optional() });
const Seen = z.object({ data: z.array(z.object({ seen: z.number().int().min(0), open: z.number().int().min(0) })).length(1) });
const Incidents = z.object({ value: z.array(z.object({ properties: z.object({ title: z.unknown(), severity: z.unknown(), status: z.unknown(), createdTimeUtc: z.unknown() }).partial() })), nextLink: z.string().nullish() });

export interface LookOptions { settings: LookSettings; token: TokenSource; fetch?: Fetch; againMs?: number }

/** The questions. Names come from our own settings and were looked at there; nothing of an answer goes into a question. */
export const QUERIES = {
  defender: (group: string) => `securityresources | where type =~ 'microsoft.security/assessments' and resourceGroup =~ '${group}' | extend state = tostring(properties.status.code)`,
  policy: (group: string) => `policyresources | where type =~ 'microsoft.policyinsights/policystates' and resourceGroup =~ '${group}' and tostring(properties.policyAssignmentName) =~ '${ASSIGNMENT}' | extend state = iff(tostring(properties.complianceState) =~ 'NonCompliant', 'Unhealthy', 'Healthy')`,
  seen: " | summarize seen = count(), open = countif(state == 'Unhealthy')",
  named: {
    defender: ` | where state == 'Unhealthy' | project about = id, name = tostring(properties.displayName), severity = tostring(properties.metadata.severity), since = tostring(properties.status.firstEvaluationDate) | order by name asc | take ${MOST_NAMED}`,
    policy: ` | where state == 'Unhealthy' | project about = tostring(properties.resourceId), name = tostring(properties.policyDefinitionReferenceId), severity = 'medium', since = tostring(properties.timestamp) | order by name asc | take ${MOST_NAMED}`,
  },
} as const;

/** Asks the three, each by itself: one that does not answer is null and hides nothing of the others. */
export async function askThree(o: LookOptions): Promise<Record<Source, Told | null>> {
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init)), { group, logs } = o.settings;
  const [, , subscription, , name] = group.split("/") as [string, string, string, string, string];
  const ask = async (url: string, body?: object): Promise<unknown> => {
    for (let n = 1; ; n++) {
      let why: string;
      try {
        const r = await call(url, { method: body ? "POST" : "GET", redirect: "error", signal: AbortSignal.timeout(PATIENCE_MS), headers: { authorization: `Bearer ${await o.token.get()}`, ...(body ? { "content-type": "application/json" } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
        if (r.status === 200) {
          const text = await cappedText(r as unknown as Request, MAX_ANSWER);
          if (text === null) throw new SyntaxError("too long");
          return JSON.parse(text) as unknown;
        }
        await r.body?.cancel().catch(() => undefined);
        if (r.status === 401) o.token.forget();
        why = `it answered ${r.status}`;
        // A refusal is an answer: asking again changes nothing.
        if (r.status < 500 && ![401, 408, 429].includes(r.status)) throw new Error(why, { cause: "answered" });
      } catch (e) {
        if (e instanceof SyntaxError) throw new Error("its answer could not be read", { cause: e });
        if (e instanceof Error && e.cause === "answered") throw e;
        why = `no answer (${e instanceof Error ? e.name : "unknown"})`;
      }
      if (n >= TRIES) throw new Error(why);
      await new Promise((ok) => setTimeout(ok, (o.againMs ?? 2_000) * n));
    }
  };
  const graph = (query: string): Promise<unknown> => ask(`${ARM}/providers/Microsoft.ResourceGraph/resources?api-version=${GRAPH_API}`, { subscriptions: [subscription], query, options: { resultFormat: "objectArray", $top: 1_000 } });
  const ofGraph = (source: "defender" | "policy") => async (): Promise<Told> => {
    const from = QUERIES[source](name), [{ seen, open }] = Seen.parse(await graph(from + QUERIES.seen)).data as [{ seen: number; open: number }];
    if (!seen) throw new Error("it has looked at nothing here yet, or this identity may not read what it found");
    if (!open) return { open: 0, findings: [] };
    const rows = Rows.parse(await graph(from + QUERIES.named[source])).data;
    return { open, findings: rows.slice(0, Math.min(open, MOST_NAMED)).map((r) => ({ source, ...(source === "policy" && isRule(r.name) ? { rule: r.name, name: RULES[r.name].en } : { name: plain(r.name) || "without a name" }), severity: severityOf(r.severity), about: aboutOf(r.about), since: when(r.since) })) };
  };
  const incidents = async (): Promise<Told> => {
    const at = `${ARM}${group}/providers/Microsoft.OperationalInsights/workspaces/${logs}/providers/Microsoft.SecurityInsights/incidents`, findings: Finding[] = [];
    let url: string | null = `${at}?api-version=${INCIDENTS_API}&$filter=${encodeURIComponent("properties/status ne 'Closed'")}&$top=500`;
    for (let page = 0; url; page++) {
      if (page >= PAGES) throw new Error("it has more open incidents than are looked through");
      const a = Incidents.parse(await ask(url));
      // The filter is Microsoft's; a closed one that comes all the same is not counted.
      for (const { properties: p } of a.value) if (p.status !== "Closed") findings.push({ source: "sentinel", name: plain(p.title) || "without a name", severity: severityOf(p.severity), about: null, since: when(p.createdTimeUtc) });
      // The next page is asked with our token, so it is never another host's.
      if (a.nextLink && !a.nextLink.startsWith(`${ARM}/`)) throw new Error("its next page is at another address");
      url = a.nextLink || null;
    }
    return { open: findings.length, findings };
  };

  const out = {} as Record<Source, Told | null>;
  for (const [source, told] of [["defender", ofGraph("defender")], ["policy", ofGraph("policy")], ["sentinel", incidents]] as const) {
    try { out[source] = await told(); } catch (e) {
      out[source] = null;
      // zod's own words repeat what it was given.
      logEvent("error", "defence_not_told", { source, why: e instanceof z.ZodError ? "its answer is not what was asked for" : e instanceof Error ? e.message : "unknown" });
    }
  }
  return out;
}

export async function defenceLookJob(env: Record<string, string | undefined>, o: { tokens?: { arm: TokenSource; storage: TokenSource }; fetch?: Fetch; now?: () => Date; againMs?: number; say?: (s: string) => void } = {}): Promise<0 | 1 | 2> {
  const say = o.say ?? ((s: string) => { process.stderr.write(s); });
  try {
    const s = readLookSettings(env), identity = (resource: string): TokenSource => managedIdentity({ resource, clientId: s.identity, env });
    const told = await askThree({ settings: s, token: o.tokens?.arm ?? identity("https://management.azure.com/"), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.againMs === undefined ? {} : { againMs: o.againMs }) });
    const named = worstFirst(SOURCES.flatMap((x) => told[x]?.findings ?? [])).slice(0, MOST_NAMED);
    const record = LookRecord.parse({ v: 1, at: (o.now ?? (() => new Date()))().toISOString(), open: { defender: told.defender?.open ?? null, policy: told.policy?.open ?? null, sentinel: told.sentinel?.open ?? null }, findings: named } satisfies LookRecord);
    const text = Buffer.from(JSON.stringify(record)), { open, silent } = counted(record);
    await backupStore({ url: s.records, token: o.tokens?.storage ?? identity("https://storage.azure.com/"), ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.againMs === undefined ? {} : { againMs: o.againMs }) }).put(lookName(record.at), text, await shaOf(text));
    logEvent(silent.length ? "error" : "info", "defence_look", { open, ...record.open, silent: silent.join(" ") || null });
    return silent.length ? 1 : 0;
  } catch (e) {
    if (e instanceof SettingsRefusedHere) { say(`The look at Microsoft's findings does not start here:\n${e.problems.map((p) => `  - ${p}\n`).join("")}`); return 2; }
    logEvent("error", "defence_look_not_recorded", { error: e });
    return 1;
  }
}

// Under the name infra/azure/setup/build.ts gives it, and only then: a test that loads this file starts nothing.
if (process.argv[1]?.endsWith("defence-look.mjs")) process.exit(await defenceLookJob(process.env));
