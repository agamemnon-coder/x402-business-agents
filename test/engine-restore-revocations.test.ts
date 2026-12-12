// P07-023: a restore of the company's engine (its Durable Object brought back to an earlier point) must not bring back
// an approval key that was revoked after that point. Purser Cloud keeps every revocation outside the engine (D1,
// cloud/src/keylog/setup.ts) and the engine revokes each one again when it opens (EngineHost.reapplyRevocations): the
// key, as restored ACTIVE, is revoked and audited; what it signed that had not run goes back and is never paid; the
// refusal: the restored key approves nothing. An id the copy does not hold, or holds revoked, changes nothing.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";

/** A second invoice of the same supplier: another number and amount. */
const EN2 = EN.replace(/BTX-2026-21/g, "BTX-2026-22").replace("EUR 1,554.62", "EUR 1,512.61").replace("EUR 295.38", "EUR 287.39").replace("EUR 1,850.00", "EUR 1,800.00");
import { pdfOf } from "./fakes/pdf.js";

const RP = "engine.test";
const ORIGIN = `https://${RP}`;

function memoryDocs(): DocStore {
  const kept = new Map<string, Buffer>();
  return {
    put: (sha, bytes) => { if (!kept.has(`mem:${sha}`)) kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; },
    get: (path) => { const b = kept.get(path); if (!b) throw new Error(`no document at ${path}`); return b; },
  };
}

interface World { db: DB; host: EngineHost; clock: { now: Date }; counters: Map<string, number> }

function world(): World {
  const db = openDb(":memory:");
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const clock = { now: new Date("2026-11-10T09:00:00Z") };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Continuity Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  return { db, host, clock, counters: new Map() };
}

const keyStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(id) as { status: string } | undefined)?.status ?? null;
const proposalStatus = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const audits = (db: DB, event: string) => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { subject: string | null; payload_json: string }[];
const setting = (w: World, key: string, value: string) => w.db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, w.clock.now.toISOString());

function sign(w: World, phone: FakeAuthenticator, challenge: string) {
  const n = (w.counters.get(phone.credentialId) ?? 0) + 1;
  w.counters.set(phone.credentialId, n);
  return phone.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n });
}

/** One approval key for `person` (labelled `label`); `add`: beside the person's own, vouched for by `by`. */
async function enrol(w: World, phone: FakeAuthenticator, who: { label: string; person: string }, more: { add?: boolean; by?: FakeAuthenticator; cosigned?: string; coolingOffMs?: number } = {}) {
  const s = await w.host.passkeyStart(undefined, more.add ? { person: who.person } : undefined);
  const credential = phone.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP });
  return w.host.passkeyFinish({ code: s.code, credential, label: who.label, person: who.person,
    ...(more.by ? { endorsement: sign(w, more.by, endorsementChallenge(phone.credentialId, phone.spkiSha256)) } : {}),
    ...(more.cosigned ? { cosigned: { by: more.cosigned } } : {}), ...(more.coolingOffMs !== undefined ? { coolingOffMs: more.coolingOffMs } : {}) });
}

async function waiting(w: World, text: string = EN, filename = "bergtex.pdf") {
  await w.host.seed();
  const up = await w.host.upload({ bytes: await pdfOf(text), filename });
  const p = await w.host.propose(up.invoice!.id);
  if (!p.ok) throw new Error(p.reason);
  return p.proposal;
}
const approveWith = (w: World, phone: FakeAuthenticator, p: { id: string; terms_sha256: string; challenge: string }) =>
  w.host.approve({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: sign(w, phone, p.challenge) });

const CARLA = { label: "Carla CFO", person: "u_carla" };

/** The engine opened on a copy of `w`'s ledger as it was at `backup` (a restore), the same clock. */
function restored(backup: Buffer, clock: { now: Date }): World {
  const db = new Database(backup) as unknown as DB;
  useDocStore(db, memoryDocs());
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } };
  const bank = standInBank(store);
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: RP, origin: ORIGIN }, company: { name: "Continuity Co", lang: "en" }, vault: null, feed: null, now: () => clock.now });
  return { db, host, clock, counters: new Map() };
}

describe("a restore does not bring a revoked approval key back (P07-023)", () => {
  it("the key revoked after the backup is revoked again when the restored engine opens; what it signed goes back", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), safe = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    await enrol(w, safe, CARLA, { add: true, by: phone, coolingOffMs: 0 });
    setting(w, "approval.cooldown_minutes", "10");
    const p = await waiting(w);
    expect((await approveWith(w, phone, p)).status).toBe("approved");
    const fresh = await waiting(w, EN2, "bergtex-22.pdf");
    // The backup: the phone ACTIVE, the payment it approved waiting in the cancel window, another not signed yet.
    const backup = (w.db as unknown as { serialize(): Buffer }).serialize();
    // After the backup the phone is lost and removed (what it signed went back then).
    expect(await w.host.revokeKey({ credential_id: phone.credentialId, by: "u_carla", mode: "own" })).toMatchObject({ ok: true, voided: [p.id] });
    // The restore: the phone is ACTIVE again and its approval APPROVED again, until the kept revocations are applied.
    const r = restored(backup, w.clock);
    expect(keyStatus(r.db, phone.credentialId)).toBe("ACTIVE");
    expect(proposalStatus(r.db, p.id)).toBe("APPROVED");
    const out = await r.host.reapplyRevocations([phone.credentialId], "revoked before the company's engine was restored from an earlier copy");
    expect(out).toEqual({ revoked: [phone.credentialId], voided: [p.id] });
    expect(keyStatus(r.db, phone.credentialId)).toBe("REVOKED");
    expect(keyStatus(r.db, safe.credentialId)).toBe("ACTIVE");
    expect(proposalStatus(r.db, p.id)).not.toBe("APPROVED");
    expect(JSON.parse(audits(r.db, "passkey.revoked").at(-1)!.payload_json)).toMatchObject({ mode: "restore", reason: expect.stringMatching(/restored/) as string });
    // The refusal, of the key itself: a payment it never signed, still waiting from before the backup, signed now by
    // the restored phone, is not approved; the same payment signed by the key that stayed active is.
    expect(proposalStatus(r.db, fresh.id)).toBe("PENDING_APPROVAL");
    const refused = await approveWith(r, phone, fresh);
    expect(refused.status).not.toBe("approved");
    expect(refused).toMatchObject({ status: "refused", message: "this passkey was revoked" });
    expect(proposalStatus(r.db, fresh.id)).toBe("PENDING_APPROVAL");
    expect((await approveWith(r, safe, fresh)).status).toBe("approved");
  });

  it("only takes power away: an id the copy does not hold, or holds revoked, changes nothing; applied twice, once", async () => {
    const w = world();
    const phone = new FakeAuthenticator(), other = new FakeAuthenticator();
    await enrol(w, phone, CARLA);
    expect(await w.host.reapplyRevocations([other.credentialId, "not-a-key"], "test")).toEqual({ revoked: [], voided: [] });
    expect(keyStatus(w.db, phone.credentialId)).toBe("ACTIVE");
    expect(await w.host.reapplyRevocations([phone.credentialId, phone.credentialId], "test")).toEqual({ revoked: [phone.credentialId], voided: [] });
    expect(await w.host.reapplyRevocations([phone.credentialId], "test")).toEqual({ revoked: [], voided: [] });
    expect(audits(w.db, "passkey.revoked")).toHaveLength(1);
  });
});
