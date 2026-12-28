// "What is encrypted" (24 Dec 2026; cloud/src/encryptedView.ts, GET /v1/security/encrypted): the counts an owner sees are
// the database's own. Refused first: whoever is not a signed-in owner of this company. Then that a value that stands
// readable is counted as waiting and says for what, that one altered or moved is counted as not opening, that another
// company's rows count for nobody else, and that an engine that does not answer is never read as "all encrypted".
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ENCRYPTED_JS, ENCRYPTED_WORDS } from "../cloud/src/consoleEncrypted.js";
import { encrypted, KINDS, STAYS_READABLE, type Encrypted, type EncryptedKind } from "../cloud/src/encryptedView.js";
import { resealAll, sealField, useFieldKey } from "../cloud/src/sealedFields.js";
import { sealText } from "../src/audit/seal.js";
import { sendMessage } from "../src/autonomy/bus.js";
import { ledgerSealOf, sealLedgerText, transcriptionAad, useLedgerSeal } from "../src/db/ledgerSeal.js";
import { openDb, type DB } from "../src/db/open.js";
import { ledgerSealed } from "../src/db/sealedCount.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { companyKeyFor, marked } from "./support/markedLedger.js";

/** Test values, not secrets. */
const KEY = Buffer.alloc(32, 41).toString("base64"), PLAIN_SHA = "ab".repeat(32);
let c: TestCloud, t: TestTenant, other: TestTenant;
beforeEach(async () => { useFieldKey(KEY); c = testCloud(); t = await c.tenant("count-co"); other = await c.tenant("other-count"); });
afterEach(() => { useFieldKey(undefined); c.close(); });

const FORM = { company: { legal_name: "Quackenbush Tents B.V.", registration_no: "87654321", country: "NL", address: "Kade 1, Rotterdam" }, ubos: [{ name: "Zelda Quackenbush", ownership_pct: 60, country: "NL" }] };
const saveForm = (of = t) => c.req("POST", "/v1/headless/kyb", { key: of.session, body: FORM });
const page = async (of = t): Promise<Encrypted> => { const r = await c.req("GET", "/v1/security/encrypted", { key: of.session }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as Encrypted; };
const kind = (p: Encrypted, id: string) => p.kinds.find((k) => k.id === id)!;
const secret = async (of: TestTenant, value?: string) => c.env.sql.run("INSERT INTO webhooks (id, tenant_id, url, secret, created_at, created_by) VALUES (?, ?, 'https://hooks.example/a', ?, '2026-12-24', 'test')",
  [`wh_${of.id}`, of.id, value ?? await sealField("webhooks", of.id, `wh_${of.id}`, "whsec_test")]);

describe("who may see it", () => {
  it("not an API key, not another role, nobody without a sign-in; and it names no value", async () => {
    await saveForm();
    expect((await c.req("GET", "/v1/security/encrypted", {})).status).toBe(401);
    expect((await c.req("GET", "/v1/security/encrypted", { key: t.key })).status).toBe(403);
    for (const role of ["cfo", "accountant", "viewer"] as const) {
      const p = await addPerson(c, "count-co", t.session, role);
      expect((await c.req("GET", "/v1/security/encrypted", { key: p.session })).status, role).toBe(403);
    }
    const said = JSON.stringify(await page());
    for (const s of ["Quackenbush", "87654321", "v4."]) expect(said).not.toContain(s);
  });
});

describe("what it counts", () => {
  it("its own papers and secrets, encrypted; another company sees none of them", async () => {
    await saveForm(); await secret(t);
    expect((await c.req("POST", "/v1/headless/asks", { key: t.key, body: { kind: "pause_agent", terms: { agent: "all", reason: "a drill" } } })).status).toBe(201);
    const p = await page();
    // An ask is two values: its terms, and their hash, which would give them away.
    expect(kind(p, "asks")).toEqual({ id: "asks", encrypted: 2, readable: 0, does_not_open: 0, waits_for: null });
    expect(p.key).toEqual({ whose: "purser", state: "here" });
    expect(kind(p, "papers")).toEqual({ id: "papers", encrypted: 2, readable: 0, does_not_open: 0, waits_for: null });
    expect(kind(p, "secrets")).toMatchObject({ encrypted: 1, readable: 0, does_not_open: 0 });
    const q = await page(other);
    for (const k of q.kinds) expect(k, k.id).toMatchObject({ encrypted: 0, readable: 0, does_not_open: 0 });
  });

  it("what stood readable from before waits for the daily job, and after it nothing does", async () => {
    await saveForm();
    await c.env.sql.run("UPDATE headless_kyb SET ubos_json = ? WHERE tenant_id = ?", [JSON.stringify(FORM.ubos), t.id]);
    await secret(t, "whsec_from_before");
    expect(kind(await page(), "papers")).toMatchObject({ encrypted: 1, readable: 1, waits_for: "daily" });
    expect(kind(await page(), "secrets")).toMatchObject({ encrypted: 0, readable: 1, waits_for: "daily" });
    await resealAll(c.env.sql);
    const p = await page();
    expect(kind(p, "papers")).toMatchObject({ encrypted: 2, readable: 0, waits_for: null });
    expect(kind(p, "secrets")).toMatchObject({ encrypted: 1, readable: 0, waits_for: null });
  });

  it("an altered value, and one moved here from another company, are counted as not opening", async () => {
    await saveForm(); await saveForm(other); await secret(t); await secret(other);
    const theirs = await c.env.sql.first<{ company_json: string }>("SELECT company_json FROM headless_kyb WHERE tenant_id = ?", [other.id]);
    await c.env.sql.run("UPDATE headless_kyb SET company_json = ? WHERE tenant_id = ?", [theirs!.company_json, t.id]);
    await c.env.sql.run("UPDATE webhooks SET secret = substr(secret, 1, length(secret) - 6) || 'AAAAAA' WHERE tenant_id = ?", [t.id]);
    const p = await page();
    expect(kind(p, "papers")).toMatchObject({ encrypted: 2, does_not_open: 1 });
    expect(kind(p, "secrets")).toMatchObject({ encrypted: 1, does_not_open: 1 });
    expect(kind(await page(other), "papers")).toMatchObject({ encrypted: 2, does_not_open: 0 });
  });

  it("without a sealing key it says so: nothing is called encrypted, and nothing is promised for tomorrow", async () => {
    useFieldKey(null);
    await saveForm();
    const p = await page();
    expect(p.key.state).toBe("none");
    expect(kind(p, "papers")).toMatchObject({ encrypted: 0, readable: 2, waits_for: "key" });
  });

  it("the sealing key taken away afterwards: what was encrypted does not open", async () => {
    await saveForm();
    useFieldKey(Buffer.alloc(32, 9).toString("base64"));
    expect(kind(await page(), "papers")).toMatchObject({ encrypted: 2, does_not_open: 2 });
  });

  it("fingerprints of accounts: how many are a plain SHA-256, which a guessed account can be tried against", async () => {
    await c.env.sql.run("INSERT INTO supplier_list (id, tenant_id, name, name_key, country, iban_last4, iban_sha256, imported_at, imported_by) VALUES ('s1', ?, 'A', 'a', 'NL', '7034', ?, '2026-12-24', 'test')", [t.id, PLAIN_SHA]);
    await c.env.sql.run("INSERT INTO supplier_list (id, tenant_id, name, name_key, country, iban_last4, iban_sha256, imported_at, imported_by) VALUES ('s2', ?, 'B', 'b', 'NL', '7034', ?, '2026-12-24', 'test')", [t.id, `k1.0a1b2c3d.${PLAIN_SHA}`]);
    expect((await page()).accounts).toEqual({ keyed: 1, plain: 1 });
    expect((await page(other)).accounts).toEqual({ keyed: 0, plain: 0 });
  });

  it("an engine that does not answer: its texts are not counted, never taken for encrypted", async () => {
    const p = await encrypted(c.env.sql, c.env.blobs, t.id, { now: c.clock.now, ledger: async () => { throw new Error("away"); } });
    expect(kind(p, "texts")).toEqual({ id: "texts", encrypted: null, readable: null, does_not_open: null, waits_for: null });
    expect(p.accounts).toBeNull();
  });

  it("the company's engine answers for its own ledger: what its rows hold, and nobody else's", async () => {
    const ledgers = new Map<string, DB>();
    const e = testCloud({ engine: true, onLedger: (id, db) => { companyKeyFor(db, id); ledgers.set(id, db); } });
    try {
      const mine = await e.tenant("engine-count"), theirs = await e.tenant("engine-other");
      const ask = async (of: TestTenant) => { const r = await e.req("GET", "/v1/security/encrypted", { key: of.session }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as Encrypted; };
      const before = kind(await ask(mine), "texts");
      const db = ledgers.get(mine.id)!;
      for (const words of ["one", "two", "three"]) sendMessage(db, "sourcing", "treasury", words);
      db.prepare("UPDATE agent_messages SET text = 'as it was before' WHERE id = (SELECT MAX(id) FROM agent_messages)").run();
      const now = await ask(mine);
      expect(kind(now, "texts")).toEqual({ id: "texts", encrypted: before.encrypted! + 2, readable: before.readable! + 1, does_not_open: 0, waits_for: "switch" });
      expect(now.accounts).not.toBeNull();
      expect(kind(await ask(theirs), "texts").encrypted).toBe(before.encrypted);
    } finally { e.close(); }
  }, 120_000);
});

describe("a company's ledger, counted (src/db/sealedCount.ts)", () => {
  it("an unconverted ledger with a key: a new agent message is encrypted, a full account number still stands readable", () => {
    const db = openDb(":memory:");
    companyKeyFor(db);
    sendMessage(db, "sourcing", "treasury", "Vlinder Verf changed its account");
    expect(ledgerSealed(db)).toMatchObject({ converted: false, texts: { sealed: 1, readable: 0, does_not_open: 0, tried: 1 } });
    db.prepare("UPDATE agent_messages SET text = substr(text, 1, length(text) - 6) || 'AAAAAA'").run();
    expect(ledgerSealed(db).texts).toMatchObject({ sealed: 1, does_not_open: 1 });
    db.prepare("UPDATE agent_messages SET text = 'as it was before'").run();
    expect(ledgerSealed(db).texts).toMatchObject({ sealed: 0, readable: 1, does_not_open: 0 });
  });
  it("in a converted ledger a readable value is one that does not open, never one that waits", () => {
    const db = openDb(":memory:");
    marked(db);
    sendMessage(db, "sourcing", "treasury", "hello");
    expect(ledgerSealed(db)).toMatchObject({ converted: true, texts: { sealed: 1, readable: 0, does_not_open: 0 } });
    db.prepare("UPDATE agent_messages SET text = 'slipped in'").run();
    expect(ledgerSealed(db).texts).toMatchObject({ sealed: 0, readable: 0, does_not_open: 1 });
  });
});

/** The sentence above the page, and its tone. */
const said = (r: Pick<Encrypted, "key" | "kinds">, nl = false) => (runInNewContext(`const NL=${nl};${ENCRYPTED_JS};({ecSaid})`, {}) as { ecSaid(r: unknown): [string, string] }).ecSaid(r);
/** A scan of an invoice, its text as given. */
const scan = (db: DB, id: string, transcription: string) => {
  db.pragma("foreign_keys = OFF");
  db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '[]', 2, 'm', '2026-12-24', ?)").run(id, PLAIN_SHA, transcription);
};

describe("the text of scans, and the keys of the models' words", () => {
  const T = "Factuur 12, NL91ABNA0417164300";
  it("are counted: encrypted, readable, and not opening; a readable scan where only an encrypted one may stand does not open", () => {
    const db = openDb(":memory:");
    companyKeyFor(db);
    scan(db, "AP-1", sealLedgerText(db, T, transcriptionAad(PLAIN_SHA)));
    sealText(db, "what the model said", undefined, new Date("2026-12-24"));
    expect(ledgerSealed(db)).toMatchObject({ scans: { sealed: 1, readable: 0, does_not_open: 0, tried: 1 }, record_keys: { sealed: 1, readable: 0, does_not_open: 0, tried: 1 } });
    scan(db, "AP-2", T);
    scan(db, "AP-3", sealLedgerText(db, T, transcriptionAad("cd".repeat(32))));
    db.prepare("INSERT INTO audit_blob_keys (key_id, key, created_at) VALUES ('rec:old', 'QUJD', '2026-12-01')").run();
    expect(ledgerSealed(db)).toMatchObject({ scans: { sealed: 2, readable: 1, does_not_open: 1 }, record_keys: { sealed: 1, readable: 1, does_not_open: 0 } });
    const seal = ledgerSealOf(db)!;
    useLedgerSeal(db, { ...seal, plainRefused: () => true });
    expect(ledgerSealed(db).scans).toMatchObject({ sealed: 2, readable: 0, does_not_open: 2 });
  });

  it("one readable or altered scan, or one key from before, and the page no longer says that all is encrypted", async () => {
    const db = openDb(":memory:");
    companyKeyFor(db);
    scan(db, "AP-1", sealLedgerText(db, T, transcriptionAad(PLAIN_SHA)));
    await page();
    // The engine counted its own files, so nothing else is uncounted.
    await c.env.sql.run("INSERT INTO file_seal_state (tenant_id, id, engine_encrypted, engine_plain_left, engine_unopenable) VALUES (?, 'main', 1, 0, 0) ON CONFLICT(tenant_id, id) DO UPDATE SET engine_encrypted = 1, engine_plain_left = 0, engine_unopenable = 0", [t.id]);
    const look = () => encrypted(c.env.sql, c.env.blobs, t.id, { now: c.clock.now, ledger: async () => ledgerSealed(db) });
    expect(said(await look())).toEqual([ENCRYPTED_WORDS.en.s_all, "ok"]);
    db.prepare("INSERT INTO audit_blob_keys (key_id, key, created_at) VALUES ('rec:old', 'QUJD', '2026-12-01')").run();
    expect(kind(await look(), "record_keys")).toEqual({ id: "record_keys", encrypted: 0, readable: 1, does_not_open: 0, waits_for: "never" });
    expect(said(await look())[1]).toBe("warn");
    db.prepare("DELETE FROM audit_blob_keys").run();
    scan(db, "AP-2", T);
    expect(kind(await look(), "scans")).toEqual({ id: "scans", encrypted: 1, readable: 1, does_not_open: 0, waits_for: "engine" });
    expect(said(await look())[1]).toBe("warn");
    db.prepare("UPDATE ap_scan_readings SET transcription = (SELECT substr(transcription, 1, length(transcription) - 6) || 'AAAAAA' FROM ap_scan_readings WHERE invoice_id = 'AP-1') WHERE invoice_id = 'AP-2'").run();
    expect(kind(await look(), "scans")).toMatchObject({ encrypted: 2, readable: 0, does_not_open: 1 });
    expect(said(await look())[1]).toBe("bad");
  });
});

describe("what the page says of it (cloud/src/consoleEncrypted.ts)", () => {
  const key = { whose: "purser", state: "here" } as const;
  const k = (o: Partial<EncryptedKind> = {}): EncryptedKind => ({ id: "files", encrypted: 3, readable: 0, does_not_open: 0, waits_for: null, ...o });
  it("says that all is encrypted only when all was counted, nothing waits and nothing failed to open", () => {
    const all = /^All of this is encrypted|^Dit is allemaal versleuteld/;
    for (const nl of [false, true]) {
      expect(said({ key, kinds: [k()] }, nl)).toEqual([expect.stringMatching(all), "ok"]);
      for (const r of [{ key, kinds: [k(), k({ encrypted: null, readable: null, does_not_open: null })] }, { key, kinds: [k({ readable: null, waits_for: "daily" })] }, { key, kinds: [k({ readable: 1, waits_for: "switch" })] },
        { key, kinds: [k({ does_not_open: 1 })] }, { key, kinds: [k({ encrypted: 0 })] }, { key: { whose: "company", state: "away" }, kinds: [k()] }, { key: { whose: "purser", state: "none" }, kinds: [k({ encrypted: 0, readable: 2, waits_for: "key" })] }] as const) {
        const [words, tone] = said(r as never, nl);
        expect(words).not.toMatch(all);
        expect(tone).not.toBe("ok");
        expect(words).not.toMatch(/undefined|\{n\}/);
      }
    }
    expect(said({ key, kinds: [k({ readable: 4, does_not_open: 2 })] })[0]).toBe("2 encrypted values did not open. Purser does not use them, and makes no payment from them.");
  });
  it("has words for every kind, every wait and everything that stays readable, in both languages, and none that claims too much", () => {
    const { en, nl } = ENCRYPTED_WORDS;
    expect(Object.keys(nl)).toEqual(Object.keys(en));
    for (const w of [en, nl] as unknown as Record<string, string>[]) {
      for (const id of [...KINDS.flatMap((x) => [`k_${x}`, `k_${x}_s`]), ...["daily", "switch", "engine", "never", "key"].map((x) => `w_${x}`), ...Object.keys(STAYS_READABLE).map((x) => `r_${x}`)]) expect(w[id], id).toBeTruthy();
      expect(Object.values(w).join(" ")).not.toMatch(/end[- ]to[- ]end|quantum|unbreakable|onkraakbaar/i);
    }
  });
  it("what stays readable is the data inventory's own list: every table it marks as not encrypted, and no other", async () => {
    const section = readFileSync("docs/privacy/data-inventory.md", "utf8").split("## A company's data at rest")[1]!.split("### Proposal")[0]!;
    const open = section.split("\n").filter((l) => l.startsWith("| ") && /\| \*\*No\*\* \|/.test(l)).map((l) => l.split("|")[2]!);
    expect(open.length).toBeGreaterThan(8);
    // `table`, `table.column` or `prefix_*`; a column in brackets after its table names no table of its own.
    const marked = new Set(open.flatMap((where) => [...where.replace(/\([^)]*\)/g, "").matchAll(/`([a-z0-9_]+\*?)(?:\.[a-z_]+)?`/g)].map((m) => m[1]!)));
    const listed = new Set<string>(Object.values(STAYS_READABLE).flat());
    expect([...marked].filter((x) => !listed.has(x)), "marked **No** in docs/privacy/data-inventory.md, and not on the page").toEqual([]);
    expect([...listed].filter((x) => !marked.has(x)), "on the page, and not marked **No** in docs/privacy/data-inventory.md").toEqual([]);
    for (const x of ["supplier_contacts", "pilot_agreement", "disputes", "ai_provenance", "world_events"]) expect(marked, x).toContain(x);
    expect((await page()).stays_readable).toEqual(Object.keys(STAYS_READABLE));
  });
});
