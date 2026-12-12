/**
 * Purser Stack, Cloudflare: where Purser Cloud runs. The Workers scripts of the owner's account and each one's last
 * deployments, and the D1 databases (Purser Cloud's is purser-cloud, EU jurisdiction): size and table count. Read with
 * a sealed Cloudflare API token that the owner makes read-only (Workers Scripts: Read, D1: Read); GET only, through
 * purser-egress --fetch to api.cloudflare.com (config.ts). Nothing here deploys, queries a table or changes a setting.
 * A deployment's author e-mail is dropped; an error names the HTTP status, never the token or the body.
 */
import { z } from "zod";
import type { Http } from "../claude.js";

export const AccountId = z.string().regex(/^[0-9a-f]{32}$/);
const API = "https://api.cloudflare.com/client/v4";
const S = (n: number) => z.string().max(n).catch("");
const Env = z.object({ success: z.literal(true), result: z.unknown() });
const Script = z.object({ id: z.string().regex(/^[\w-]{1,64}$/), modified_on: S(40), created_on: S(40) });
const Deploy = z.object({ id: S(64), created_on: S(40), source: S(40), versions: z.array(z.object({ version_id: S(64), percentage: z.number().catch(0) })).catch([]) });
const D1 = z.object({ uuid: S(40), name: S(64), created_at: S(40), version: S(40), num_tables: z.number().nullish().catch(null), file_size: z.number().nullish().catch(null) });

export async function readCloudflare(http: Http, account: string, token: string) {
  const a = AccountId.parse(account);
  const get = async (path: string) => { const r = await http({ method: "GET", url: `${API}/accounts/${a}${path}`, headers: { authorization: `Bearer ${token}`, accept: "application/json" } }); if (r.status !== 200) throw new Error(`Cloudflare answered HTTP ${r.status}`); const e = Env.safeParse(JSON.parse(r.body)); if (!e.success) throw new Error("Cloudflare answered without success"); return e.data.result; };
  const [sc, db] = await Promise.all([get("/workers/scripts"), get("/d1/database")]);
  const scripts = z.array(z.unknown()).parse(sc).flatMap((x) => { const p = Script.safeParse(x); return p.success ? [p.data] : []; }).slice(0, 20);
  return {
    account: a,
    scripts: await Promise.all(scripts.map(async (s) => {
      const d = await get(`/workers/scripts/${s.id}/deployments`).catch(() => null);
      const list = d ? z.object({ deployments: z.array(z.unknown()) }).catch({ deployments: [] }).parse(d).deployments.flatMap((x) => { const p = Deploy.safeParse(x); return p.success ? [{ id: p.data.id, at: p.data.created_on, source: p.data.source, versions: p.data.versions.map((v) => ({ id: v.version_id, percent: v.percentage })) }] : []; }).slice(0, 8) : null;
      return { name: s.id, modified: s.modified_on, created: s.created_on, deployments: list };
    })),
    d1: z.array(z.unknown()).parse(db).flatMap((x) => { const p = D1.safeParse(x); return p.success ? [{ id: p.data.uuid, name: p.data.name, created: p.data.created_at, version: p.data.version, tables: p.data.num_tables ?? null, bytes: p.data.file_size ?? null }] : []; }),
  };
}
