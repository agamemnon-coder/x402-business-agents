// One person's data, whole, also for someone who left (24 Dec 2026, GDPR Arts. 15 and 20; cloud/src/personData.ts): the
// person's own copy, the copy an owner makes for them, and the search over the invoices by a name, an e-mail or an IBAN.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PERSON_ELSEWHERE, PERSON_OWN, PERSON_ROWS } from "../cloud/src/personData.js";
import { sealField } from "../cloud/src/sealedFields.js";
import { EN } from "./fakes/apInvoices.js";
import { emlWith, pdfOf, scanPdf } from "./fakes/pdf.js";
import { schemaTables } from "./support/schemaTables.js";
import { addPerson, stepUpHeaders, testCloud, type TestCloud, type TestPerson, type TestTenant } from "./support/cloud.js";

let c: TestCloud, A: TestTenant, B: TestTenant, vera: TestPerson;
type File = { person: { id: string; email: string }; devices: { service: string }[]; alert_addresses: { channel: string; address?: string }[]; invites: { used_at: string | null }[]; keys_made: { name: string }[]; stand_ins: { as: string }[]; messages: { text: string }[]; about_you: { kind: string; by: string }[]; done: Record<string, { rows: unknown[] }>; rights: Record<string, string>; how_long: unknown[]; received_by: string[] };
const stamp = "2026-11-01T10:00:00.000Z";
beforeEach(async () => {
  c = testCloud({ engine: true });
  A = await c.tenant("person-a"); B = await c.tenant("person-b");
  vera = await addPerson(c, "person-a", A.session, "clerk", "Vera de Vries");
  await c.env.sql.run("UPDATE users SET email = 'vera@a.example' WHERE id = ?", [vera.id]);
  await c.env.sql.run("INSERT INTO headless_push_subs (tenant_id, id, user_id, endpoint, p256dh, auth, created_at) VALUES (?, 'ps_1', ?, 'push.example.com', '', ?, ?)", [A.id, vera.id, await sealField("headless_push_subs", A.id, "ps_1", "PUSHKEYS"), stamp]);
  await c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_1', 'email', ?, ?, ?), (?, 'at_2', 'email', ?, ?, ?)", [A.id, await sealField("alert_targets", A.id, "at_1", "vera@a.example"), stamp, A.owner, A.id, await sealField("alert_targets", A.id, "at_2", "boss@a.example"), stamp, A.owner]);
  await c.env.sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_by_user, created_at) VALUES ('kVERAKEY00001', ?, 'Vera books', 'read', 'HASHOFTHEKEY', ?, ?, ?)", [A.id, vera.id, vera.id, stamp]);
  await c.env.sql.run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, 'fb_1', ?, 'The button is small', ?)", [A.id, vera.id, stamp]);
  await c.env.sql.run("INSERT INTO shadow_marks (tenant_id, id, source, invoice_id, did, by_user, at) VALUES (?, 'sm_1', 'mark', 'AP-1', 'paid', ?, ?)", [A.id, vera.id, stamp]);
});
afterEach(() => c.close());
const forOwner = async (id: string, session = A.session, pk: TestPerson["passkey"] = A.ownerPasskey) => c.req("GET", `/v1/users/${id}/data`, { key: session, headers: await stepUpHeaders(c, session, pk) });

describe("a person's file is whole", () => {
  it("holds the devices, alert addresses, invites, keys, messages and what others did to their account, hides the other's name", async () => {
    const h = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("POST", `/v1/users/${vera.id}/role`, { key: A.session, headers: h, body: { role: "viewer" } })).status).toBe(200);
    const r = await forOwner(vera.id);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    const d = r.json as unknown as File, text = JSON.stringify(d);
    expect(d.devices).toMatchObject([{ service: "push.example.com" }]);
    expect(d.alert_addresses).toMatchObject([{ channel: "email", address: "vera@a.example" }]);
    expect(d.invites.length).toBeGreaterThanOrEqual(1);
    expect(d.keys_made).toMatchObject([{ name: "Vera books" }]);
    expect(d.messages).toMatchObject([{ text: "The button is small" }]);
    expect(d.about_you.map((e) => e.kind)).toContain("person.role_changed");
    expect(new Set(d.about_you.map((e) => e.by))).toEqual(new Set(["someone else at your company"]));
    // Never another person's id, name or address, never a secret of any kind.
    for (const s of [A.owner, "boss@a.example", "PUSHKEYS", "HASHOFTHEKEY", "person-b"]) expect(text, s).not.toContain(s);
    expect(r.res.headers.get("cache-control")).toBe("no-store");
  }, 60_000);

  it("holds what they asked at the end of the pilot, by themselves or with their key, the contact open; never a colleague's request", async () => {
    const piet = await addPerson(c, "person-a", A.session, "cfo", "Piet Bakker");
    const ask = async (id: string, by: string, contact: string, question: string) => c.env.sql.run("INSERT INTO pilot_next (tenant_id, id, kind, want, reach, contact, suits, question, by_user, at) VALUES (?, ?, 'go_on', 'more_time', 'phone', ?, 'Tuesday', ?, ?, ?)", [A.id, id, contact && await sealField("pilot_next", A.id, id, contact), question, by, stamp]);
    await ask("pn_1", vera.id, "+31 20 555 01 23", "Can Piet Bakker join?"); await ask("pn_2", "kVERAKEY00001", "", "Asked with the key"); await ask("pn_3", piet.id, "+31 20 555 09 99", "Not hers");
    const asks = ((await forOwner(vera.id)).json as unknown as { pilot_requests: Record<string, unknown>[] }).pilot_requests;
    expect(asks).toEqual([
      { at: stamp, kind: "go_on", want: "more_time", reach: "phone", contact: "+31 20 555 01 23", suits: "Tuesday", question: "Can someone else at your company join?", answered_at: null },
      expect.objectContaining({ contact: "", question: "Asked with the key" }),
    ]);
  }, 60_000);

  it("an owner's file holds what was done to them, not every notice they were sent, with how many there are", async () => {
    const otto = await addPerson(c, "person-a", A.session, "owner", "Otto");
    const event = (n: number, kind: string, detail: Record<string, string>) => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [A.id, `se_x${n}`, new Date(Date.UTC(2026, 10, 9, 0, n)).toISOString(), kind, A.owner, JSON.stringify({ ...detail, owners_told: `${A.owner} ${otto.id}` })]);
    await event(0, "person.role_changed", { person: otto.id, role: "owner" });
    for (let n = 1; n <= 201; n++) await event(n, "payments.stopped", { reason: "a test" });
    const d = (await forOwner(otto.id)).json as unknown as File & { about_you: { kind: string; detail: string }[]; about_you_total: number };
    expect(d.about_you.map((e) => e.kind)).toContain("person.role_changed");
    expect(d.about_you.map((e) => e.kind)).not.toContain("payments.stopped");
    expect(d.about_you_total).toBe(d.about_you.length);
    expect(JSON.stringify([d.about_you, (d as unknown as { security_events: unknown }).security_events])).not.toContain("owners_told");
    // More than the file carries: the newest, and the total beside the cap.
    for (let n = 300; n <= 505; n++) await event(n, "person.contact_corrected", { person: otto.id });
    const full = (await forOwner(otto.id)).json as unknown as typeof d;
    expect(full.about_you.length).toBe(200);
    expect(full.about_you_total).toBeGreaterThanOrEqual(207);
  }, 60_000);

  it("a colleague's whole name, address or id in the person's own words is taken out, in every text shown", async () => {
    const piet = await addPerson(c, "person-a", A.session, "clerk", "Piet Bakker"), ann = await addPerson(c, "person-a", A.session, "viewer", "Ann");
    await c.env.sql.run("UPDATE users SET email = 'piet@a.example' WHERE id = ?", [piet.id]);
    const run = (q: string, ...p: string[]) => c.env.sql.run(q, [A.id, ...p]);
    await run("INSERT INTO invoice_work (tenant_id, id, invoice_id, kind, text, by_user, at) VALUES (?, 'iw_1', 'AP-1', 'note', 'PIET BAKKER is ill, mail Piet@a.example. Annual fee. Ask Ann, or Vera de Vries.', ?, ?)", vera.id, stamp);
    await run("INSERT INTO pilot_feedback (tenant_id, id, by_actor, text, at) VALUES (?, 'fb_2', ?, 'Piet Bakker cannot sign in', ?)", vera.id, stamp);
    await run("INSERT INTO headless_auditor_links (tenant_id, id, label, created_by, created_at, expires_at) VALUES (?, 'al_1', 'For Piet Bakker', ?, ?, ?)", vera.id, stamp, stamp);
    await run("INSERT INTO api_keys (tenant_id, id, name, purpose, scopes, secret_sha256, created_by, created_by_user, created_at) VALUES (?, 'kVERAKEY00002', 'Piet Bakker laptop', ?, 'read', 'H2', ?, ?, ?)", `for ${piet.id}`, vera.id, vera.id, stamp);
    for (const d of [(await forOwner(vera.id)).json, (await c.req("GET", "/v1/me/data", { key: vera.session })).json] as unknown as File[]) {
      const text = JSON.stringify(d);
      for (const s of [/piet bakker/i, /piet@a\.example/i, new RegExp(piet.id)]) expect(text, String(s)).not.toMatch(s);
      const note = (d.done.invoice_work!.rows[0] as { text: string }).text, other = "someone else at your company";
      expect(note).toBe(`${other} is ill, mail ${other}. Annual fee. Ask ${other}, or Vera de Vries.`);
      expect(d.messages.map((m) => m.text)).toContain(`${other} cannot sign in`);
      expect(d.done.headless_auditor_links!.rows).toMatchObject([{ label: `For ${other}` }]);
      expect(d.keys_made.map((k) => k.name)).toContain(`${other} laptop`);
      // What it cannot find is said in the file: a first or last name alone, a short name, someone outside the company.
      expect((d as unknown as { own_words: string }).own_words).toMatch(/first or last name alone.*Read them before you pass this file on/);
    }
    expect(ann.id).toBeTruthy();
    expect(((await c.req("GET", "/v1/me/data?lang=nl", { key: vera.session })).json as unknown as { own_words: string }).own_words).toMatch(/voor- of achternaam/);
  }, 60_000);

  it("no page, summary or header says that a colleague is never named in it", () => {
    for (const f of ["cloud/src/app.ts", "cloud/src/personData.ts", "docs/cloud.md", "docs/privacy/data-subject-requests.md"]) expect(readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), f).not.toMatch(/never named in it|never in it {3}another person's name|without the others' names|or another person's name\./);
  });

  it("answers the questions of Art. 15(1), in English and Dutch", async () => {
    const me = await c.req("GET", "/v1/me/data", { key: vera.session });
    const d = me.json as unknown as File;
    expect(Object.keys(d.rights).sort()).toEqual(["complain", "correct", "decisions", "why", "yours"]);
    expect(d.rights.complain).toMatch(/Autoriteit Persoonsgegevens/);
    expect(d.rights.decisions).toMatch(/Art\. 22/);
    expect(d.how_long.length).toBeGreaterThan(3);
    expect(d.received_by).toEqual(expect.arrayContaining([expect.stringMatching(/Cloudflare/)]));
    const nl = (await c.req("GET", "/v1/me/data?lang=nl", { key: vera.session })).json as unknown as File;
    expect(nl.rights.complain).toMatch(/klacht/);
  });

  it("works for someone who was switched off or erased: what is left is shown", async () => {
    const h = await stepUpHeaders(c, A.session, A.ownerPasskey);
    expect((await c.req("POST", `/v1/users/${vera.id}/erase`, { key: A.session, headers: h })).status).toBe(200);
    const r = await forOwner(vera.id);
    expect(r.status).toBe(200);
    expect(JSON.stringify(r.json)).not.toMatch(/Vera de Vries|vera@a\.example/);
    expect((r.json as unknown as File).person.id).toBe(vera.id);
  });

  it("is written down: the owners read that a copy was made, by whom and of whom", async () => {
    await forOwner(vera.id);
    const ev = await c.env.sql.all<{ actor: string; detail_json: string }>("SELECT actor, detail_json FROM security_events WHERE tenant_id = ? AND kind = 'person.data_copied'", [A.id]);
    expect(ev).toHaveLength(1);
    expect(ev[0]!.actor).toBe(A.owner);
    expect(ev[0]!.detail_json).toContain(vera.id);
  });
});

describe("the refusals", () => {
  it("another company's person is a 404; a CFO, a viewer, a clerk and a key get no one else's", async () => {
    const other = await addPerson(c, "person-b", B.session, "viewer", "Otto");
    expect((await forOwner(other.id)).status).toBe(404);
    expect((await forOwner("u_nosuchperson")).status).toBe(404);
    for (const role of ["cfo", "viewer", "clerk"] as const) {
      const p = await addPerson(c, "person-a", A.session, role);
      expect((await forOwner(vera.id, p.session, p.passkey)).status, role).toBe(403);
    }
    expect((await c.req("GET", `/v1/users/${vera.id}/data`, { key: A.key })).status).toBe(403);
  });

  it("an owner's session without a fresh passkey is refused", async () => {
    const r = await c.req("GET", `/v1/users/${vera.id}/data`, { key: A.session });
    expect(r.status).toBe(403);
    expect(JSON.stringify(r.json)).toMatch(/step_up_required/);
  });
});

describe("every table that names a person is in a list", () => {
  it("shown as the person's own, as a row they made, or named with why not", () => {
    const NAMES_A_PERSON = /(^|_)(user|user_id|by|by_user|by_actor|by_id|actor)$|^(owner_id|deputy_user|cfo_user|created_by_user|proposed_by_user|consent_by)$/;
    // Tables a migration makes, fills and renames: by their own names, for a real table may end in _next too (pilot_next).
    const REBUILD = new Set(["alert_targets_with_ntfy", "claude_reads_next", "inbound_mail_next", "books_pushes_next", "identity_links_next", "users_with_clerk"]);
    const missing: string[] = [];
    for (const [table, v] of schemaTables()) {
      if (![...v.files].some((f) => f.startsWith("cloud/")) || !v.columns.has("tenant_id") || REBUILD.has(table)) continue;
      const cols = [...v.columns].filter((x) => NAMES_A_PERSON.test(x));
      if (cols.length && !(table in PERSON_OWN) && !PERSON_ROWS.some((r) => r.table === table) && !(table in PERSON_ELSEWHERE)) missing.push(`${table} (${cols.join(", ")})`);
    }
    expect(missing).toEqual([]);
    for (const [t, why] of Object.entries({ ...PERSON_ELSEWHERE })) expect(why.length, t).toBeGreaterThan(30);
    // Each row list reads columns that are there, and never a sealed or hashed one.
    const all = schemaTables();
    for (const r of PERSON_ROWS) for (const col of [r.person, r.at, ...r.show]) { expect(all.get(r.table)?.columns.has(col), `${r.table}.${col}`).toBe(true); expect(col).not.toMatch(/secret|sealed|token|credential|sha256|mac$/); }
  });
});

describe("the search over the invoices", () => {
  const find = (q: string, key = A.session, lang = "") => c.req("POST", `/v1/engine/person-search${lang}`, { key, body: { q } });
  beforeEach(async () => {
    const up = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename: "b.pdf", mime: "application/pdf", base64: Buffer.from(await pdfOf(EN)).toString("base64") } });
    expect(up.status, JSON.stringify(up.json)).toBe(200);
  });

  it("finds the invoice by a name, whatever the case, and by an IBAN, whatever the spaces; says why it stays", async () => {
    for (const q of ["bergtex  TEXTIL", "de89 3704 0044 0532 0130 00", "DE89370400440532013000"]) {
      const r = await find(q);
      expect(r.status, JSON.stringify(r.json)).toBe(200);
      expect(r.json.found_in, q).toEqual(["AP-0001"]);
      expect(r.json.stays).toMatch(/art\. 52 lid 4 AWR.*art\. 17 lid 3 b AVG/);
      expect(r.json).toMatchObject({ not_opened: [], looked: 1, total: 1, next: null });
    }
    expect((await find("bergtex", A.session, "?lang=nl")).json.stays).toMatch(/Deze facturen blijven/);
    // Nothing found is never a flat "not found": what it is worth, and to look yourself. Found: nothing of it.
    for (const [lang, said] of [["", /^Not found in the text Purser can read\..*look yourself/], ["?lang=nl", /^Niet gevonden in de tekst die Purser kan lezen\..*kijk zelf/]] as const) {
      const none = (await find("nobody-here@example.com", A.session, lang)).json;
      expect(none.found_in).toEqual([]);
      expect(none.not_found).toMatch(said);
      expect((await find("bergtex", A.session, lang)).json).not.toHaveProperty("not_found");
    }
    // Written down that a search was made, never what was searched.
    const ev = await c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = 'person.searched'", [A.id]);
    expect(ev.length).toBeGreaterThan(0);
    expect(JSON.stringify(ev)).not.toMatch(/bergtex|DE89|nobody-here/i);
  });

  const file = async (filename: string, mime: string, bytes: Buffer) => { const r = await c.req("POST", "/v1/engine/documents", { key: A.session, body: { filename, mime, base64: bytes.toString("base64") } }); expect(r.status, JSON.stringify(r.json)).toBe(200); };

  it("finds a contact person and an address printed on the page, and the sender of the e-mail an invoice came in", async () => {
    await file("c.pdf", "application/pdf", await pdfOf(`${EN.replace(/BTX-2026-21/g, "BTX-2026-40")}\nAttn: Marieke\nHofstra, marieke.hofstra@bergtex.test`));
    await file("m_1.eml", "message/rfc822", emlWith(await pdfOf(EN.replace(/BTX-2026-21/g, "BTX-2026-41"))));
    for (const [q, ids] of [["Marieke Hofstra", ["AP-0002"]], ["marieke.hofstra@bergtex.test", ["AP-0002"]], ["hofstra@bergtex.test", []], ["accounts@supplier.example", ["AP-0003"]]] as const) {
      expect((await find(q)).json, q).toMatchObject({ found_in: ids, not_opened: [], next: null });
    }
    // What was looked at is said with every answer, in both languages: never that nobody names them.
    expect((await find("nobody-here@example.com")).json.searched).toMatch(/text of each invoice.*sender and the subject.*not at.*picture/);
    expect((await find("nobody-here@example.com", A.session, "?lang=nl")).json.searched).toMatch(/tekst van elke factuur.*afzender en het onderwerp.*niet naar.*plaatje/);
  }, 90_000);

  it("lists a scan without a text as not looked into, never as not found", async () => {
    await file("s.pdf", "application/pdf", await scanPdf());
    expect((await find("Marieke Hofstra")).json).toMatchObject({ found_in: [], not_opened: ["AP-0002"], looked: 2, total: 2 });
  }, 60_000);

  it("never answers another company's invoice; only an owner searches; too little to go on is refused", async () => {
    expect((await find("bergtex", B.session)).json.found_in).toEqual([]);
    const cfo = await addPerson(c, "person-a", A.session, "cfo");
    for (const key of [cfo.session, vera.session, A.key]) expect((await find("bergtex", key)).status).toBe(403);
    for (const q of ["", "ab", "  a "]) expect((await find(q)).status).toBe(400);
  });
});
