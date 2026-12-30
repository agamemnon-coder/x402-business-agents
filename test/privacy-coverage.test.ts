// Data-subject requests and the purge cover every table that holds personal data (21 Dec 2026, privacy round). Derived
// from the schema itself (every CREATE TABLE in the D1 migrations and the code, test/support/schemaTables.ts) and the
// classification (docs/security/data-classification.md), so a new table without a decision fails here:
//
//   the purge      every Purser Cloud table with a company's id is deleted with the company (cloud/src/privacy.ts
//                  purgeExpired), or named in KEPT_PAST_PURGE with the rule it goes by instead;
//   the export     every such table rated Restricted (personal or financial data) is in the company's export, or named
//                  below with why not;
//   an erasure     every table with a column that identifies a person (an e-mail address, a name, a network, a browser)
//                  is handled by eraseUser, or named below with why not;
//   the pilot desk every table of /business's pilot desk keyed by a request is erased by a subject request and pruned.
import { readdirSync, readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { EDGE_TENANT_TABLES, EXPORT_EXTRA_COLUMNS, EXPORT_EXTRA_TABLES, KEPT_PAST_PURGE, LAZY_TENANT_TABLES, PURGE_ACCESS_TABLES, PURGE_BY_TENANT_COLUMN, exportTenant, purgeExpired } from "../cloud/src/privacy.js";
import { KYB_TABLE } from "../cloud/src/pilotKyb.js";
import { GUARD_SCHEMA } from "../cloud/src/guard.js";
import type { Blobs, Sql, SqlValue } from "../cloud/src/store.js";
import { TENANT_TABLES } from "../cloud/src/tenant.js";
import { schemaTables } from "./support/schemaTables.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

const DOC = readFileSync("docs/security/data-classification.md", "utf8");
const level = new Map<string, string>();
for (const m of DOC.matchAll(/^\| ((?:`[a-z_0-9]+`(?:, )?)+) \| (Secret|Restricted|Internal|Public) \|/gm)) for (const t of m[1]!.matchAll(/`([a-z_0-9]+)`/g)) level.set(t[1]!, m[2]!);

/** Tables a migration builds only to rename over an older one (SQLite's way to change a column): never a table of their own. */
const RENAMED = new Set<string>();
for (const f of readdirSync("cloud/migrations").filter((n) => n.endsWith(".sql")).map((n) => `cloud/migrations/${n}`)) for (const m of readFileSync(f, "utf8").matchAll(/ALTER TABLE ([a-z_0-9]+) RENAME TO/g)) RENAMED.add(m[1]!);
const SCHEMA = schemaTables();
const cloudTables = [...SCHEMA].filter(([t, v]) => [...v.files].some((f) => f.startsWith("cloud/")) && !RENAMED.has(t));
/** Tables of a company's own engine object, not of the cloud's database, that name the company all the same, and what deletes them. */
const IN_THE_ENGINE: Record<string, string> = {
  engine_refused_open: "in the company's engine object, whose whole storage goes when the engine is wiped (cloud/src/engine/hostWorker.ts wipe)",
};
/** A company's rows are named by tenant_id, or in a few tables by a column called tenant (review, 21 Dec: awx_act_spend). */
const tenantTables = cloudTables.filter(([, v]) => v.columns.has("tenant_id") || v.columns.has("tenant")).map(([t]) => t).filter((t) => !Object.hasOwn(IN_THE_ENGINE, t));

const PURGED = new Set<string>([...TENANT_TABLES, ...LAZY_TENANT_TABLES, ...EDGE_TENANT_TABLES, ...PURGE_ACCESS_TABLES, ...PURGE_BY_TENANT_COLUMN]);
const byTenantColumn = new Set<string>(PURGE_BY_TENANT_COLUMN);
const EXPORTED = new Set<string>([...TENANT_TABLES, ...EXPORT_EXTRA_TABLES, "device_revocations"]);

/** Restricted tables with a company's id that are not in its export, and why. */
const NOT_EXPORTED: Record<string, string> = {
  cfo_old_passkeys: "the public half of a CFO's sign-in passkey an owner removed, kept only so the CFO can stop their own removal (cloud/src/cfoStop.ts); nothing another system could use",
  books_set_aside: "rows a sync key wrote that the company's engine never did, taken out of its books by the platform: not its records, kept for looking into what happened, deleted with the company",
  pilot_five: "a 7-day trial's own row: its company, limit and end are on the trial's page; the account's hash only keeps one trial per person; erased with the trial",
  pilot_five_reports: "the report the visitor made and holds the link to, shown on that page; erased with the trial",
  challenges: "single-use passkey challenges, spent in minutes and deleted a day after they expire: no record of the company",
  sign_in_places: "from which browser and country a person signs in: in that person's own file (GET /v1/me/data), not the company's records",
  session_places: "where a live session was signed in, kept two days: the same facts as the person's own sign-ins",
  approval_browsers: "a keyed hash of a page's random mark, kept 30 days only to compare two signatures of one payment; what came of it is a security event in the export",
  sessions: "a person's own sign-ins (network cut short, browser): shown to that person in their security settings, not the company's records",
  recovery_requests: "the platform admins' recovery of an owner's access: the platform's process, answered to the owner directly",
  idempotency_keys: "a stored answer to a repeated request, kept a day so a retry is not done twice: a copy of what the API already answered",
  breach_events: "Purser's own register of data leaks: one case can name several companies; what a company was told is in its export (breach_notices)",
  legal_holds: "the platform's own record of a court's or regulator's order to keep the company's data",
  security_log: "the platform's own security log (a year); a person's lines are given on a request to the privacy contact",
  export_links_used: "the nonces of export links already used, kept fifteen minutes: no record of the company",
  keylog_heads: "the signed heads of the company's key log: public integrity anchors, rebuilt from the engine's key log",
  keylog_anchors: "the last anchored head of the company's key log: a public integrity anchor",
  card_reads: "a short cache of what the card provider answered; the cards and their approved actions are exported",
};
/** Tables with a column that identifies a person that eraseUser does not touch, and why. */
const NOT_ERASED: Record<string, string> = {
  security_log: "the platform's security log keeps the acting id and the network cut to its prefix for a year (fraud and abuse, GDPR Art. 6(1)(f)); never a name or an address",
  pilot_kyb: "the signatory's name in the business identity check is kept for its legal period (Art. 17(3)(b), anti-money-laundering), to 31 December of the seventh year",
  pilot_agreement: "the name of who signed the pilot agreement is kept with the contract for its legal period (Art. 17(3)(b) and (e)), to 31 December of the seventh year",
  pilot_leak_contacts: "whom to call at the company when its data may have leaked: the company names this person and replaces them with a new record; needed as long as Purser holds the company's data, and purged with it",
  tenants: "a company's name, not a person's: the company's own record, purged with it",
  vendors: "a supplier's name is bookkeeping the company must keep seven years (Article 52 AWR); kept until the purge",
  supplier_list: "a supplier's name and account the company imported: bookkeeping, kept until the purge",
  book_export_codes: "a supplier's name beside its code in the company's own bookkeeping: bookkeeping, kept until the purge",
  book_codes: "the name of a ledger account, a cost centre or a VAT code, never a person's",
  api_keys: "a key's name is the label its maker typed; the key is revoked on the erasure",
};
const PERSON_COLUMN = /^(email|display_name|user_agent|ip|phone|signatory_name|name)$/;
/**
 * Tables whose rows are one person's (a user_id column) that eraseUser does not touch, and why (22 Dec 2026: a person's
 * push devices were missed, because the rule above reads column names only).
 */
const OWN_ROWS_NOT_ERASED: Record<string, string> = {
  own_read_consents: "that an owner let Purser read the company's uploads, when and for which text: the company's proof of it, by the id alone, which names no one once the person is erased; it opens nothing any more from that moment (cloud/src/ownReadConsent.ts standingConsent)",
  people_access: "when a person last signed in and whether an owner switched them off, by the id alone, which names no one once the person is erased",
};

/**
 * Tables that keep words a person typed, under their id, that eraseUser does not touch, and why (24 Dec 2026: the pilot
 * feedback was missed, because the two rules above read neither column).
 */
const OWN_WORDS_NOT_ERASED: Record<string, string> = {
  invoice_work: "a note on an invoice is part of how the company handled it: the company's record, kept until the purge; the id beside it names no one once the person is erased",
};
const WORDS = /^(text|note|message|body)$/, ACTOR = /^(by_actor|by_user|actor|created_by|requested_by|person)$/;

describe("every Purser Cloud table with a company's data has a decision", () => {
  it("the schema is read: the company tables are found", () => {
    expect(tenantTables.length).toBeGreaterThan(60);
    expect(tenantTables).toEqual(expect.arrayContaining(["users", "guard_log", "card_actions", "pilot_kyb", "awx_act_spend"]));
    // A table keyed by `tenant` is purged by that column.
    for (const t of tenantTables.filter((x) => !SCHEMA.get(x)!.columns.has("tenant_id"))) expect(byTenantColumn.has(t) || Object.hasOwn(KEPT_PAST_PURGE, t), t).toBe(true);
  });

  it("each is purged with the company, or kept by a rule of its own that is named", () => {
    expect(tenantTables.filter((t) => !PURGED.has(t) && !Object.hasOwn(KEPT_PAST_PURGE, t)).map((t) => `${t}: neither purged (cloud/src/privacy.ts) nor in KEPT_PAST_PURGE`)).toEqual([]);
    for (const [t, why] of Object.entries(KEPT_PAST_PURGE)) {
      expect(PURGED.has(t), `${t} is purged and kept`).toBe(false);
      expect(why.length, t).toBeGreaterThan(40);
    }
  });

  it("each one with personal or financial data (Restricted) is in the company's export, or says why not", () => {
    const restricted = tenantTables.filter((t) => level.get(t) === "Restricted");
    expect(restricted.length).toBeGreaterThan(40);
    expect(restricted.filter((t) => !EXPORTED.has(t) && !Object.hasOwn(NOT_EXPORTED, t)).map((t) => `${t}: Restricted, not exported, no reason`)).toEqual([]);
    for (const t of Object.keys(NOT_EXPORTED)) expect(EXPORTED.has(t), `${t} is exported and listed as not`).toBe(false);
    // No table in the export is Secret: credentials never leave (cloud/src/privacy.ts SECRET_COLUMNS strips the rest).
    expect([...EXTRA_SECRET()]).toEqual([]);
  });

  it("each one with a column that identifies a person is handled by a person's erasure, or says why not", () => {
    const src = readFileSync("cloud/src/privacy.ts", "utf8");
    const erase = src.slice(src.indexOf("export async function eraseUser"), src.indexOf("/** A real calendar day"));
    expect(erase.length).toBeGreaterThan(1000);
    const personal = cloudTables.filter(([, v]) => [...v.columns].some((c) => PERSON_COLUMN.test(c))).map(([t]) => t);
    expect(personal).toEqual(expect.arrayContaining(["users", "identity_links", "sessions"]));
    const handled = (t: string) => new RegExp(`"${t}"|FROM ${t} `).test(erase);
    expect(personal.filter((t) => !handled(t) && !Object.hasOwn(NOT_ERASED, t)).map((t) => `${t}: holds a person's data, not in eraseUser, no reason`)).toEqual([]);
    for (const [t, why] of Object.entries(NOT_ERASED)) expect(why.length, t).toBeGreaterThan(40);
    // eraseUser alone: what a person may read of their own (personalDataOf, further down) is not an erasure.
    const itself = erase.slice(0, erase.indexOf("\n}\n"));
    const gone = (t: string) => new RegExp(`db\\.(delete|update)\\("${t}"|DELETE FROM ${t} `).test(itself);
    const own = cloudTables.filter(([, v]) => v.columns.has("user_id")).map(([t]) => t);
    expect(own).toEqual(expect.arrayContaining(["credentials", "headless_push_subs", "sessions"]));
    expect(own.filter((t) => !gone(t) && !Object.hasOwn(OWN_ROWS_NOT_ERASED, t)).map((t) => `${t}: a person's own rows, not in eraseUser, no reason`)).toEqual([]);
    const words = cloudTables.filter(([, v]) => [...v.columns].some((c) => WORDS.test(c)) && [...v.columns].some((c) => ACTOR.test(c))).map(([t]) => t);
    expect(words).toEqual(expect.arrayContaining(["pilot_feedback", "invoice_work"]));
    expect(words.filter((t) => !gone(t) && !Object.hasOwn(OWN_WORDS_NOT_ERASED, t)).map((t) => `${t}: a person's own words, not in eraseUser, no reason`)).toEqual([]);
    for (const [t, why] of Object.entries(OWN_WORDS_NOT_ERASED)) expect(gone(t) ? "" : why, t).toMatch(/.{40}/);
    for (const [t, why] of Object.entries(OWN_ROWS_NOT_ERASED)) expect(gone(t) ? "" : why, t).toMatch(/.{40}/);
  });
});
const EXTRA_SECRET = () => EXPORT_EXTRA_TABLES.filter((t) => level.get(t) === "Secret");

/** A stand-in database for the purge: the companies due and their names, every statement recorded, one statement made to fail. */
function purgeDb(ids: string[], failOn: (q: string, params: SqlValue[]) => boolean = () => false, holdFails: (id: string) => boolean = () => false) {
  const names = new Map(ids.map((id) => [id, "Company"]));
  const ran: { sql: string; params: SqlValue[] }[] = [];
  const apply = (q: string, params: SqlValue[]) => {
    const m = /^UPDATE tenants SET name = '\[purged\]' WHERE id = \?$/.exec(q);
    if (m) names.set(String(params[0]), "[purged]");
    ran.push({ sql: q, params });
  };
  const sql: Sql = {
    all: async <T>(q: string) => (/FROM tenants WHERE closed_at/.test(q) ? [...names].filter(([, n]) => n !== "[purged]").map(([id]) => ({ id })) : []) as T[],
    first: async <T>(q: string, params: SqlValue[] = []) => { if (/FROM legal_holds/.test(q) && holdFails(String(params[0]))) throw new Error("D1_ERROR: read failed"); return null as T | null; },
    run: async (q, params = []) => { if (failOn(q, params)) throw new Error("disk I/O error"); apply(q, params); return { changes: 0 }; },
    // One transaction: all or nothing.
    batch: async (st) => { if (st.some((x) => failOn(x.sql, x.params ?? []))) throw new Error("disk I/O error"); for (const x of st) apply(x.sql, x.params ?? []); },
    exec: async () => undefined,
  };
  const blobs: Blobs = { put: async () => undefined, get: async () => null, delete: async () => undefined, list: async () => [] };
  return { sql, blobs, ran, names };
}

describe("docs/privacy/data-inventory.md names every table that can name a person", () => {
  it("in the cloud, the engine, the runner and the site's Worker (24 Dec 2026: dozens were missing)", () => {
    const page = readFileSync("docs/privacy/data-inventory.md", "utf8");
    const CAN_NAME = /^(email|e_mail|display_name|full_name|name|user_agent|ip|phone|signatory_name|person|payer|sender|from_addr|from_address|contact|contact_email|contact_name|requested_name|approver|text|note|body|label|origin_json|ubos_json|user_id|by_user|by_actor|recipient)$/;
    // Made only to be renamed over the table it replaces (a migration), never a table of its own.
    const steps = new Set([...RENAMED, "users_with_clerk", "identity_links_next"]);
    const missing = [...SCHEMA].filter(([t, v]) => !steps.has(t) && [...v.columns].some((c) => CAN_NAME.test(c)) && !page.includes(`\`${t}\``) ).map(([t]) => t).sort();
    expect(missing).toEqual([]);
    expect([...SCHEMA].filter(([, v]) => [...v.columns].some((c) => CAN_NAME.test(c))).length).toBeGreaterThan(60);
  });
});

describe("the purge deletes every listed table for the purged company only", () => {
  it("names each table, scoped by the company's id, and marks the company purged last", async () => {
    const { sql, blobs, ran } = purgeDb(["t_gone"]);
    expect(await purgeExpired(sql, blobs, new Date("2027-06-01T00:00:00Z"))).toEqual(["t_gone"]);
    for (const t of PURGED) {
      const col = byTenantColumn.has(t) ? "tenant" : "tenant_id";
      expect(ran.some((r) => r.sql === `DELETE FROM ${t} WHERE ${col} = ?` && r.params[0] === "t_gone"), t).toBe(true);
    }
    for (const t of Object.keys(KEPT_PAST_PURGE)) expect(ran.some((r) => new RegExp(`DELETE FROM ${t}\\b`).test(r.sql)), t).toBe(false);
    const mark = ran.findIndex((r) => r.sql.startsWith("UPDATE tenants SET name = '[purged]'"));
    const lastDelete = ran.map((r) => r.sql.startsWith("DELETE FROM") && r.params[0] === "t_gone").lastIndexOf(true);
    expect(mark).toBeGreaterThan(lastDelete);
  });

  it("a failure half way leaves the company unmarked and the others purged; the next run finishes it", async () => {
    let broken = true;
    const { sql, blobs, ran, names } = purgeDb(["t_a", "t_b"], (q, p) => broken && q === "DELETE FROM guard_log WHERE tenant_id = ?" && p[0] === "t_a");
    const lines: string[] = [];
    const spy = (s: unknown) => { lines.push(String(s)); };
    const orig = console.error; console.error = spy;
    try {
      expect(await purgeExpired(sql, blobs, new Date("2027-06-01T00:00:00Z"))).toEqual(["t_b"]);
    } finally { console.error = orig; }
    expect(names.get("t_a")).toBe("Company");
    expect(names.get("t_b")).toBe("[purged]");
    expect(ran.some((r) => r.sql === "DELETE FROM users WHERE tenant_id = ?" && r.params[0] === "t_a")).toBe(false);
    expect(lines.map((l) => JSON.parse(l) as { event: string; tenant: string })).toEqual([expect.objectContaining({ event: "purge_company_failed", tenant: "t_a" })]);
    // The next run: the fault is gone, the company is taken again from the start and finished.
    broken = false;
    ran.length = 0;
    expect(await purgeExpired(sql, blobs, new Date("2027-06-02T00:00:00Z"))).toEqual(["t_a"]);
    expect(names.get("t_a")).toBe("[purged]");
    for (const t of PURGED) expect(ran.some((r) => r.sql.startsWith(`DELETE FROM ${t} WHERE`) && r.params[0] === "t_a"), t).toBe(true);
    expect(await purgeExpired(sql, blobs, new Date("2027-06-03T00:00:00Z"))).toEqual([]);
  });

  it("a legal hold that cannot be read stops only that company, which is kept (fail closed); the next one is purged", async () => {
    let broken = true;
    const { sql, blobs, ran, names } = purgeDb(["t_a", "t_b"], () => false, (id) => broken && id === "t_a");
    const lines: string[] = [];
    const orig = console.error; console.error = (s: unknown) => { lines.push(String(s)); };
    try {
      expect(await purgeExpired(sql, blobs, new Date("2027-06-01T00:00:00Z"))).toEqual(["t_b"]);
    } finally { console.error = orig; }
    expect(names.get("t_a")).toBe("Company");
    expect(ran.some((r) => r.params[0] === "t_a")).toBe(false);
    expect(lines.map((l) => JSON.parse(l) as { event: string; tenant: string })).toEqual([expect.objectContaining({ event: "purge_company_failed", tenant: "t_a" })]);
    broken = false;
    expect(await purgeExpired(sql, blobs, new Date("2027-06-02T00:00:00Z"))).toEqual(["t_a"]);
  });
});

describe("the export carries the company's records outside its main tables, and no other company's", () => {
  let c: TestCloud;
  beforeAll(() => { c = testCloud(); });
  afterAll(() => c.close());
  it("Sentinel Guard's findings are in one company's export, not the other's", async () => {
    const a = await c.tenant("cov-a"), b = await c.tenant("cov-b");
    for (const s of GUARD_SCHEMA) await c.env.sql.run(s);
    for (const t of [a, b]) await c.env.sql.run("INSERT INTO guard_incidents (tenant_id, id, at, finding, kind, severity, title, explanation, source) VALUES (?, ?, '2026-12-21T00:00:00Z', 'f', 'k', 'low', ?, 'e', 's')", [t.id, `gi_${t.id}`, `title of ${t.id}`]);
    const out = await exportTenant(c.env.sql, a.id);
    for (const t of EXPORT_EXTRA_TABLES) expect(Array.isArray(out[t]), t).toBe(true);
    expect(out.guard_incidents).toEqual([expect.objectContaining({ tenant_id: a.id, title: `title of ${a.id}` })]);
    expect(JSON.stringify(out)).not.toContain(b.id);
  });

  it("of the business identity check, only what the company supplied: never Purser's compliance notes", async () => {
    const a = await c.tenant("cov-kyb");
    await c.env.sql.exec(KYB_TABLE);
    await c.env.sql.run(`INSERT INTO pilot_kyb (tenant_id, company_name, registration_number, country, signatory_name, signatory_email_domain, company_domain, domain_match, domain_mismatch_reason, screening_json, potential_hit_review, confirmed_by, confirmed_at, keep_until)
      VALUES (?, 'Northwind BV', '12345678', 'NL', 'Ada Jansen', 'northwind.example', 'northwind.example', 0, 'INTERNAL-mismatch-note', '{"result":"INTERNAL-screening"}', 'INTERNAL-hit-review', 'INTERNAL-admin', '2026-12-21T00:00:00Z', '2033-12-31')`, [a.id]);
    const out = await exportTenant(c.env.sql, a.id);
    expect(out.pilot_kyb).toEqual([{ tenant_id: a.id, company_name: "Northwind BV", registration_number: "12345678", country: "NL", signatory_name: "Ada Jansen", signatory_email_domain: "northwind.example", company_domain: "northwind.example" }]);
    expect(JSON.stringify(out)).not.toContain("INTERNAL");
    expect(EXPORT_EXTRA_COLUMNS.pilot_kyb).not.toEqual(expect.arrayContaining(["screening_json"]));
  });
});

describe("/business's pilot desk: every table keyed by a request is erased on request and pruned", () => {
  it("reads the desk's tables and holds each to its erase list and its prune", () => {
    const src = readFileSync("worker/src/pilotDesk.ts", "utf8");
    const keyed = [...src.matchAll(/CREATE TABLE IF NOT EXISTS ([a-z_]+) \(ref TEXT/g)].map((m) => m[1]!);
    expect(keyed).toEqual(expect.arrayContaining(["pilot_requests", "pilot_files", "pilot_extra", "pilot_terms"]));
    const eraseList = /const REQUEST_TABLES = \[([^\n]+)\] as const;/.exec(src)?.[1] ?? "";
    const prune = src.slice(src.indexOf("  prune(): {"), src.indexOf("  async sealPending"));
    for (const t of keyed) {
      expect(eraseList, `${t}: not erased by a subject request`).toContain(`"${t}"`);
      expect(prune, `${t}: not pruned`).toMatch(new RegExp(`DELETE FROM ${t} WHERE`));
    }
  });
});

describe("the Growth desk: what it holds of a company or a person is sealed, erased and pruned", () => {
  const src = readFileSync("worker/src/growthDesk.ts", "utf8");
  const tables = [...src.matchAll(/CREATE TABLE IF NOT EXISTS (growth_[a-z]+) \((.+?)\)"\)/g)].map((m) => ({ name: m[1]!, columns: m[2]!.replace(/, PRIMARY KEY .*/, "").split(", ").map((c) => c.split(" ")[0]!) }));
  /** What may stand in the clear beside the sealed column: random ids, where a conversation stands, dates. */
  const CLEAR = new Set(["id", "lead_id", "kind", "rev", "state", "why", "at", "created_at", "last_at", "started_at", "finished_at"]);
  /** Tables with nothing of a company or a person: the week's own posts, and what the agents cost a day. */
  const NOTHING_PERSONAL = ["growth_weeks", "growth_spend"];

  it("each table is sealed, or named as holding nothing personal and rated Internal", () => {
    expect(tables.map((t) => t.name).sort()).toEqual(["growth_blocked", "growth_drafts", "growth_leads", "growth_sent", "growth_spend", "growth_weeks"]);
    for (const t of tables) {
      if (NOTHING_PERSONAL.includes(t.name)) { expect(level.get(t.name), t.name).toBe("Internal"); continue; }
      expect(level.get(t.name), t.name).toBe("Restricted");
      expect(t.columns, t.name).toContain("sealed");
      expect(t.columns.filter((c) => c !== "sealed" && !CLEAR.has(c)), `${t.name}: a column in the clear`).toEqual([]);
    }
  });

  it("each table of a company is erased with it and pruned; the do-not-contact list alone stays, and says why", () => {
    const erase = /private eraseLead[\s\S]+?\n {2}\}/.exec(src)?.[0] ?? "", prune = /\n {2}prune\(\): void \{[\s\S]+?\n {2}\}/.exec(src)?.[0] ?? "";
    for (const t of tables.filter((x) => x.name !== "growth_blocked")) {
      if (!NOTHING_PERSONAL.includes(t.name)) expect(erase, `${t.name}: not erased`).toContain(`"${t.name}"`);
      expect(prune, `${t.name}: not pruned`).toContain(`DELETE FROM ${t.name} WHERE`);
    }
    expect(prune).not.toContain("growth_blocked");
    expect(readFileSync("docs/privacy/data-inventory.md", "utf8")).toMatch(/`growth_blocked` \|[^\n]+Not deleted: it is what remembers the stop/);
    // The pilot desk's subject request reaches it.
    const pilot = readFileSync("worker/src/pilotDesk.ts", "utf8");
    expect(pilot).toContain("this.growth.exportFor(ask.email)");
    expect(pilot).toContain("this.growth.eraseFor(ask.email)");
  });
});

describe("the owner's records of companies: every table is sealed or holds no word of a person, and goes with its company", () => {
  const src = readFileSync("worker/src/crmDesk.ts", "utf8");
  const tables = [...src.matchAll(/CREATE TABLE IF NOT EXISTS (crm_[a-z]+) \((.+?)\)"\)/g)].map((m) => ({ name: m[1]!, columns: m[2]!.replace(/, PRIMARY KEY .*/, "").split(", ").map((c) => c.split(" ")[0]!) }));

  it("holds each table to its sealing, its erase and its page", () => {
    const CLEAR = new Set(["id", "company_id", "kind", "at", "ref", "created_at", "last_at", "words_fp", "fp", "size", "sha256", "what", "n", "sealed", "data"]);
    const erase = /private eraseOwn[\s\S]+?\n {2}\}/.exec(src)?.[0] ?? "", page = readFileSync("docs/privacy/data-inventory.md", "utf8");
    expect(tables.map((t) => t.name).sort()).toEqual(["crm_audit", "crm_companies", "crm_events", "crm_files", "crm_index", "crm_links", "crm_people"]);
    for (const t of tables) {
      expect(t.columns.filter((c) => !CLEAR.has(c)), `${t.name}: a column in the clear`).toEqual([]);
      expect(page, `${t.name}: not in the inventory`).toContain(`\`${t.name}\``);
      if (t.name === "crm_audit") { expect(src).toContain("DELETE FROM crm_audit WHERE at <"); continue; }
      expect(level.get(t.name), t.name).toBe("Restricted");
      expect(erase, `${t.name}: not erased`).toContain(t.name);
    }
    const pilot = readFileSync("worker/src/pilotDesk.ts", "utf8");
    expect(pilot).toMatch(/crm\??\.exportFor\(/); expect(pilot).toMatch(/crm\??\.eraseFor\(/);
  });
});

describe("the published retention page states the pilot desk's periods as the code keeps them", () => {
  it("12 months for a request, 90 days for its sample invoice", async () => {
    const { PILOT_INVOICE_KEEP_DAYS, PILOT_RETENTION_DAYS } = await import("../src/business/pilotRequest.js");
    const { cloudRetentionRows } = await import("../src/redesign/legal.js");
    const rows = cloudRetentionRows();
    const pilot = rows.find((r) => r[0]!.startsWith("Pilot requests"));
    const files = rows.find((r) => r[0]!.startsWith("Pilot sample invoices"));
    expect(pilot?.[2]).toBe(`${PILOT_RETENTION_DAYS / 365 * 12} months`);
    expect(files?.[2]).toMatch(new RegExp(`^${PILOT_INVOICE_KEEP_DAYS} days\\b`));
  });
});
