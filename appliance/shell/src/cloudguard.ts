// What Purser Cloud's Sentinel and Sentinel Guard found, for the Guard screen and the Home tiles: read-only, through
// the fetch proxy (the Purser Cloud host on 443 only), with a credential sealed to the TPM (purser-fetchd's
// cloud-token). Three answers:
//   GET /v1/security/posture   Purser Sentinel: the layers, the design and operation scores, the advice's next steps
//   GET /v1/security/signals   this company's runtime signals (counts by kind, the newest events)
//   GET /v1/security/guard     Sentinel Guard: live incidents, actions taken, proposals waiting for a person (the
//                              endpoint the sentinel-guard branch adds; a 404 says it is not deployed yet)
// Each is parsed with zod, keeping only plain fields (ids, kinds, severities, counts, times): the Cloud's words are data.
// The appliance never confirms a Cloud proposal itself: that is the owner's passkey in Purser Cloud. The screen opens
// the Cloud for it (the kiosk's one host).
import { z } from "zod";
import type { Get, GetOptions } from "./net.js";

const Tok = z.string().max(160);
const Score = z.number().min(0).max(100);
const Step = z.union([z.string().max(400), z.object({ title: z.string().max(400).optional(), action: z.string().max(400).optional(), why: z.string().max(400).optional() }).passthrough()]);
const Posture = z.object({
  as_of: Tok.optional(),
  scores: z.object({ design: Score, operation: Score }).partial().passthrough().optional(),
  sentinel: z.object({ scores: z.object({ design: Score, operation: Score }).partial().passthrough().optional(), advice: z.object({ next_actions: z.array(Step).max(20).optional() }).passthrough().optional() }).passthrough().optional(),
  advice: z.object({ next_actions: z.array(Step).max(20).optional() }).passthrough().optional(),
  briefing: z.object({ priorities: z.array(Step).max(20).optional() }).passthrough().optional(),
  overall: z.object({ score: Score.optional(), status: Tok.optional() }).passthrough().optional(),
  layers: z.array(z.object({ id: Tok, name: Tok.optional(), status: Tok.optional(), score: z.number().optional() }).passthrough()).max(40).optional(),
}).passthrough();
const Signals = z.object({ window: z.unknown().optional(), signals: z.record(z.string(), z.unknown()).optional() }).passthrough();
const Sev = z.enum(["critical", "high", "medium", "low"]);
const Guard = z.object({
  incidents: z.array(z.object({ id: Tok, kind: Tok, severity: Sev, at: Tok, summary: z.string().max(400).optional() }).passthrough()).max(200).default([]),
  actions: z.array(z.object({ id: Tok, action: Tok, target: Tok, status: Tok, at: Tok }).passthrough()).max(200).default([]),
  proposals: z.array(z.object({ id: Tok, action: Tok, target: Tok, finding: Tok.optional(), at: Tok }).passthrough()).max(200).default([]),
}).passthrough();

export interface CloudGuard {
  checked_at: string; ok: boolean; detail: string; host: string;
  scores: { design: number | null; operation: number | null; overall: number | null };
  next_steps: string[];
  layers: { id: string; name: string; status: string }[];
  signals: { kind: string; count: number }[];
  guard: { deployed: boolean; incidents: z.infer<typeof Guard>["incidents"]; actions: z.infer<typeof Guard>["actions"]; proposals: z.infer<typeof Guard>["proposals"] };
  public_logs: "up" | "down" | "unknown";
  trend: { at: string; design: number | null; operation: number | null }[];
  cert: { host: string; valid_to: string; issuer: string } | null;
}

const stepText = (s: z.infer<typeof Step>) => (typeof s === "string" ? s : s.title ?? s.action ?? "").slice(0, 240);

export async function cloudGuard(get: Get, net: Omit<GetOptions, "headers">, o: { host: string; token: string; now: () => Date; previous?: CloudGuard | null }): Promise<CloudGuard> {
  const checked_at = o.now().toISOString();
  const base: CloudGuard = { checked_at, ok: false, detail: "", host: o.host, scores: { design: null, operation: null, overall: null }, next_steps: [], layers: [], signals: [], guard: { deployed: false, incidents: [], actions: [], proposals: [] }, public_logs: "unknown", trend: o.previous?.trend ?? [], cert: null };
  if (!o.host) return { ...base, detail: "No Purser Cloud host is set (Settings, Network)." };
  if (!o.token) return { ...base, detail: "No Purser Cloud read token is sealed on this machine (Settings, Integrations)." };
  const headers = { Authorization: `Bearer ${o.token}`, Accept: "application/json" };
  try {
    const p = await get(`https://${o.host}/v1/security/posture`, { ...net, headers });
    if (p.status === 401 || p.status === 403) return { ...base, cert: p.cert, detail: `Purser Cloud refused the token (HTTP ${p.status}). /v1/security/posture answers a signed-in owner's session only today (cloud/src/app.ts securityOwner); a device read key for it is not built yet.` };
    if (p.status !== 200) return { ...base, cert: p.cert, detail: `Purser Cloud answered HTTP ${p.status} for the posture` };
    const posture = Posture.parse(JSON.parse(p.body.toString("utf8")));
    const sc = posture.sentinel?.scores ?? posture.scores ?? {};
    const steps = (posture.sentinel?.advice?.next_actions ?? posture.advice?.next_actions ?? posture.briefing?.priorities ?? []).map(stepText).filter(Boolean).slice(0, 3);
    const s = await get(`https://${o.host}/v1/security/signals`, { ...net, headers });
    const signals = s.status === 200 ? Signals.parse(JSON.parse(s.body.toString("utf8"))) : { signals: {} };
    const counts = Object.entries(signals.signals ?? {}).map(([kind, v]) => ({ kind: kind.slice(0, 60), count: typeof v === "number" ? v : typeof (v as { count?: unknown })?.count === "number" ? (v as { count: number }).count : 0 })).slice(0, 20);
    const g = await get(`https://${o.host}/v1/security/guard`, { ...net, headers });
    const guard = g.status === 200 ? Guard.parse(JSON.parse(g.body.toString("utf8"))) : null;
    const layers = (posture.layers ?? []).map((l) => ({ id: l.id, name: l.name ?? l.id, status: l.status ?? "" }));
    const anchors = layers.find((l) => /transparen|anchor|public.?log/i.test(`${l.id} ${l.name}`));
    const point = { at: checked_at, design: sc.design ?? null, operation: sc.operation ?? null };
    return {
      ...base, ok: true, cert: p.cert,
      detail: guard ? "" : `Sentinel Guard's endpoint is not deployed on ${o.host} yet (HTTP ${g.status}; branch sentinel-guard).`,
      scores: { design: sc.design ?? null, operation: sc.operation ?? null, overall: posture.overall?.score ?? null },
      next_steps: steps, layers, signals: counts,
      guard: guard ? { deployed: true, incidents: guard.incidents, actions: guard.actions, proposals: guard.proposals } : base.guard,
      public_logs: !anchors ? "unknown" : anchors.status === "live" ? "up" : /fail|down|alarm/.test(anchors.status) ? "down" : "unknown",
      trend: [...base.trend, point].slice(-30),
    };
  } catch (e) {
    return { ...base, detail: `Purser Cloud could not be read: ${(e as Error).message.slice(0, 160)}` };
  }
}
