// The company desk with its records over an in-memory store, for test/company-crm.test.ts and test/company-agents.test.ts:
// no network, no model, a clock that is set by hand, made-up companies on .example names.
import Database from "better-sqlite3";
import { expect } from "vitest";
import { sqlOver } from "./trySign.js";
import { fakeGet } from "./companyDesk.js";
import { INBOX_KEY_MIN, PilotDesk } from "../../worker/src/pilotDesk.js";
import { growthSender } from "../../worker/src/growthDesk.js";
import type { SupportRead } from "../../src/company/api.js";
import { CRM_PATH, type CompanyRecord, type CrmList } from "../../src/company/crm.js";
import { PILOT_REQUEST_PATH } from "../../src/business/pilotRequest.js";

export const BASE = "https://purseragent.com", INBOX = "i".repeat(INBOX_KEY_MIN) + "nbox-key", SEAL = "s".repeat(40), SEAL2 = "t".repeat(40), DAY = 86_400_000, T0 = Date.parse("2026-12-22T09:12:00Z");
export const SITE = "molenaar-techniek.example";
export interface Answer { error?: string; code?: string; id?: string; stopped?: boolean; list: CrmList; record?: CompanyRecord; out?: { file: string; type: string; text: string }; support?: SupportRead }
export interface Setup { db?: Database.Database; sealKey?: string | null; previous?: string; inboxKey?: null; /** The visitor is mailed a button to confirm their address with, as on the site: until then nobody's. */ confirms?: true }
export function setup(o: Setup = {}) {
  const db = o.db ?? new Database(":memory:"), logs: Record<string, unknown>[] = [];
  let clock = T0, ip = 0;
  const desk = new PilotDesk(sqlOver(db), {
    adminToken: "relay-token", ...(o.confirms ? { confirm: async () => ({ channel: "email" as const, ok: true, status: 200, error: null }) } : {}), ...(o.inboxKey === null ? {} : { inboxKey: INBOX }), ...(o.sealKey === null ? {} : { sealKey: o.sealKey ?? SEAL }), ...(o.previous ? { sealKeyPrevious: o.previous } : {}), now: () => new Date(clock), log: (l) => logs.push(l),
    growth: { agents: "off", page: async (a) => ({ ok: true, url: a, text: "Molenaar Techniek builds machines in Tilburg." }), sender: growthSender({}), work: [] },
    company: { get: fakeGet(), uptime: async () => ({ open_alerts: [], last_run_at: new Date(clock).toISOString(), alerting: { ok: true, channels: ["ntfy"], problems: [] } }), settings: { missing: [], off: [] }, deadlines: [] },
  });
  const raw = (path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => desk.fetch(new Request(`${BASE}${path}`, { ...init, headers: { "cf-connecting-ip": `192.0.2.${++ip % 250}`, ...init.headers } }));
  const send = async (path: string, body: unknown, headers: Record<string, string> = {}) => { const r = await raw(path, { method: "POST", headers: { authorization: `Bearer ${INBOX}`, "content-type": "application/json", origin: BASE, ...headers }, body: JSON.stringify(body) }); return { status: r.status, j: (await r.json()) as Answer }; };
  const crm = (body: unknown, headers?: Record<string, string>) => send(CRM_PATH, body, headers);
  const get = async <T>(path: string) => (await raw(path, { headers: { authorization: `Bearer ${INBOX}` } })).json() as Promise<T>;
  const list = async () => (await get<{ list: CrmList }>(CRM_PATH)).list;
  const dump = () => (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => JSON.stringify(db.prepare(`SELECT * FROM ${t.name}`).all())).join("\n");
  const request = async (name: string, email: string, more: Record<string, string> = {}) => { const r = await raw(PILOT_REQUEST_PATH, { method: "POST", headers: { "content-type": "application/json", origin: BASE }, body: JSON.stringify({ name, email, ...more }) }); expect(r.status).toBe(201); return ((await r.json()) as { reference: string }).reference; };
  return { db, desk, logs, raw, send, crm, get, list, dump, request, now: () => clock, at: (days: number) => { clock = T0 + days * DAY; } };
}
export type S = ReturnType<typeof setup>;
export const add = async (s: S, over: Record<string, unknown> = {}): Promise<CompanyRecord> => { const r = await s.crm({ action: "add", name: "Molenaar Techniek", website: SITE, address: `info@${SITE}`, ...over }); expect(r.status, r.j.error).toBe(200); return r.j.record!; };
