// P08-007: the FIDO Metadata Service on a schedule (src/passkey/mdsFeed.ts), what a revocation list covers
// (src/attest/crlScope.ts), and what a model reported unsafe stops (src/passkey/modelStatus.ts). Breaks if a list that
// does not cover a certificate counts as "not revoked"; if a key of a revoked model still approves, or an approval made
// before it stops; if a late, broken or forged feed stops anyone's key; or if the owner is not told. No network.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../src/lib/terms.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import type { OwnerNotice } from "../src/ops/alarmNotice.js";
import { health } from "../src/ops/health.js";
import { confirmPasskey, openEnrolment } from "../src/passkey/ledger.js";
import { verifyMdsBlob } from "../src/passkey/mds.js";
import { crlFetchUrl, feedDue, MDS_URL, mdsFeedTick } from "../src/passkey/mdsFeed.js";
import { feedAlerts, feedState, stoppedModels } from "../src/passkey/modelStatus.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { refreshMds } from "../src/passkey/pqSecurityKeyLeg.js";
import { finishSecurityKey, startSecurityKey } from "../src/passkey/securityKey.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { createProposal } from "../src/policy/approvals.js";
import { keysThatMayApprove } from "../src/policy/deviceBound.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { idp, mdsBlob, mdsCrl, mdsEntryFor, mdsSigner, type CrlExt, type MdsSigner } from "./support/mds.js";

const T0 = new Date("2026-12-24T10:00:00Z");
const at = (hours: number) => new Date(T0.getTime() + hours * 3_600_000);
const CRL_URI = "http://crl.globalsign.com/test-mds.crl";
const MODEL = "6a5f1c3e-1111-4222-8333-444455556666", OTHER = "7b5f1c3e-1111-4222-8333-444455556666";
const SITE = { origin: "https://purser.example", rpId: "purser.example" };
let tickets = 0;
const item = (kind: InboxItem["kind"], body: unknown, id: string | null = null): InboxItem => ({ ticket: `m-${++tickets}`, kind, proposal_id: id, body: JSON.stringify(body), received_at: T0.toISOString() });

async function company(aaguid = MODEL): Promise<{ db: DB; key: FakeAuthenticator }> {
  const db = openDb(":memory:"), key = new FakeAuthenticator("platform", { aaguid });
  const { window, code } = openEnrolment(db, SITE, T0);
  const out = await processRegistration(db, item("registration", { code, credential: key.register({ challenge: window.challenge, ...SITE }) }), { label: "max" }, T0);
  if (out.status !== "pending") throw new Error(out.message);
  confirmPasskey(db, (db.prepare("SELECT fingerprint FROM passkey_pending").get() as { fingerprint: string }).fingerprint, T0);
  return { db, key };
}
function proposal(db: DB, n: number, now: Date) {
  const id = `P-000${n}`;
  const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: new Date(now.getTime() + 600_000).toISOString(), total: `0.6${n}` };
  createProposal(db, { terms, createdBy: "support" }, now);
  return { id, hash: termsHash(terms) };
}
const approve = (db: DB, key: FakeAuthenticator, p: { id: string; hash: string }, counter: number, now: Date) =>
  processAssertion(db, item("assertion", { proposal_id: p.id, terms_sha256: p.hash, credential: key.sign({ challenge: challengeFor(p.hash), ...SITE, counter }) }, p.id), now);

/** The service as the feed asks it: a BLOB with these models' statuses, and the CA's list. */
function service(s: MdsSigner, o: { no?: number; revoked?: string[]; crl?: Uint8Array; nextUpdate?: string; jws?: string; down?: boolean } = {}) {
  const asked: string[] = [];
  const jws = o.jws ?? mdsBlob(s, { no: o.no ?? 10, nextUpdate: o.nextUpdate ?? "2027-01-20", entries: [MODEL, OTHER].map((a) => mdsEntryFor(a, [], (o.revoked ?? []).includes(a) ? [{ status: "REVOKED", effectiveDate: "2026-12-20" }] : undefined, `Key model ${a.slice(0, 2)}`)) });
  const fetchFn = async (url: string) => {
    asked.push(url);
    if (o.down) throw new Error("fetch failed");
    return url === MDS_URL ? new Response(jws) : new Response(Buffer.from(o.crl ?? mdsCrl(s.root, { thisUpdate: new Date("2026-12-20T00:00:00Z") })));
  };
  return { asked, fetchFn };
}
function owner() {
  const told: OwnerNotice[] = [];
  return { told, notify: async (n: OwnerNotice) => { told.push(n); return [{ channel: "ntfy", ok: true, status: 200 }] as never; } };
}

describe("what a revocation list covers (RFC 5280 5.2, 6.3.3)", () => {
  const s = mdsSigner({ crlUri: CRL_URI });
  const jws = mdsBlob(s, { no: 1, nextUpdate: "2027-01-20", entries: [] });
  const check = (extensions: CrlExt[], more: Parameters<typeof mdsCrl>[1] = {}) => () => verifyMdsBlob(jws, { roots: [s.root.pem], now: T0, crls: [mdsCrl(s.root, { extensions, ...more })], requireCrls: true });
  const nul = Uint8Array.of(0x05, 0x00);
  it("a full list by the issuer covers the certificate, also with a distribution point it names and users only", () => {
    expect(check([])().no).toBe(1);
    expect(check([{ oid: "2.5.29.20", value: Uint8Array.of(2, 1, 5) }])().no).toBe(1);
    expect(check([idp({ uri: CRL_URI })])().no).toBe(1);
    expect(check([idp({ flags: [1] })])().no).toBe(1);
  });
  it("a list for CAs only, another point, some reasons, indirect, attributes or a delta says nothing: refused", () => {
    expect(check([idp({ flags: [2] })])).toThrow(/does not cover .*CA certificates only/);
    expect(check([idp({ uri: "http://crl.globalsign.com/other.crl" })])).toThrow(/another distribution point/);
    expect(check([idp({ flags: [3] })])).toThrow(/only some revocation reasons/);
    expect(check([idp({ flags: [4] })])).toThrow(/indirect/);
    expect(check([idp({ flags: [5] })])).toThrow(/attribute certificates only/);
    expect(check([{ oid: "2.5.29.27", critical: true, value: Uint8Array.of(2, 1, 5) }])).toThrow(/delta/);
  });
  it("a critical extension nobody reads, on the list or an entry, refuses it; the same not critical does not", () => {
    expect(check([{ oid: "1.2.3.4", critical: true, value: nul }])).toThrow(/critical extension .*1\.2\.3\.4/);
    expect(check([{ oid: "1.2.3.4", value: nul }])().no).toBe(1);
    const elsewhere = mdsSigner().signer;
    expect(check([], { revoked: [elsewhere], entryExtension: { oid: "2.5.29.29", critical: true, value: nul } })).toThrow(/2\.5\.29\.29/);
    expect(check([], { revoked: [elsewhere], entryExtension: { oid: "2.5.29.21", value: Uint8Array.of(10, 1, 1) } })().no).toBe(1);
  });
  it("a listed certificate is revoked whatever the list covers, and a CA that may not sign lists signs none", () => {
    expect(check([idp({ flags: [2] })], { revoked: [s.signer] })).toThrow(/is revoked/);
    const no = mdsSigner({ caKeyUsage: 0x04 }), yes = mdsSigner({ caKeyUsage: 0x06 }); // keyCertSign alone; with cRLSign
    const with_ = (x: MdsSigner) => () => verifyMdsBlob(mdsBlob(x, { no: 1, nextUpdate: "2027-01-20", entries: [] }), { roots: [x.root.pem], now: T0, crls: [mdsCrl(x.root)] });
    expect(with_(no)).toThrow(/does not allow signing revocation lists/);
    expect(with_(yes)().no).toBe(1);
  });
});

describe("the feed, daily", () => {
  it("asks the service and the CA over HTTPS, applies it, then not again for a day; nothing to check: nothing asked", async () => {
    const { db } = await company(), s = mdsSigner({ crlUri: CRL_URI }), x = service(s);
    const run = (h: number) => mdsFeedTick(db, { fetchFn: x.fetchFn, now: at(h), roots: [s.root.pem] });
    expect(await run(0)).toMatchObject({ ran: true, ok: true, applied: { no: 10, stopped: [], keys: [] } });
    expect(x.asked).toEqual([MDS_URL, "https://crl.globalsign.com/test-mds.crl"]);
    expect(await run(23)).toEqual({ ran: false });
    expect(await run(24)).toMatchObject({ ran: true, ok: true });
    const synced = await company("00000000-0000-0000-0000-000000000000");
    expect(feedDue(synced.db, T0)).toBe(false);
  });

  it("a key of a model now reported REVOKED approves nothing new; the owner is told once; what was approved before stands", async () => {
    const { db, key } = await company(), s = mdsSigner({ crlUri: CRL_URI }), o = owner();
    const before = proposal(db, 1, T0);
    expect((await approve(db, key, before, 1, T0)).status).toBe("approved");
    const tick = (h: number, no: number, revoked: string[]) => mdsFeedTick(db, { fetchFn: service(s, { no, revoked }).fetchFn, now: at(h), roots: [s.root.pem], notify: o.notify, force: true });
    await tick(1, 11, [MODEL]);
    expect(o.told).toHaveLength(1);
    expect(o.told[0]!.text).toMatch(/max \(key .*REVOKED\)/);
    const after = proposal(db, 2, at(2));
    const r = await approve(db, key, after, 2, at(2));
    expect(r.status).toBe("refused");
    expect(r.message).toMatch(/reports this kind of key as unsafe/);
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(after.id) as { status: string }).status).toBe("PENDING_APPROVAL");
    expect(approvalSignatureRefusal(db, before.id)).toBeNull();
    expect(keysThatMayApprove(db, at(2))).toEqual([]);
    expect(health(db, at(2)).alerts.map((a) => a.code)).toContain("approval_key_model_stopped");
    // The guard, on its own: the same signature, had it been made after the model was stopped, runs nothing.
    db.prepare("UPDATE passkey_assertions SET verified_at = ? WHERE proposal_id = ?").run(at(3).toISOString(), before.id);
    expect(approvalSignatureRefusal(db, before.id)).toMatch(/unsafe/);
    // The same news again tells nobody twice; a later BLOB that no longer reports it lets the key approve again.
    await tick(5, 12, [MODEL]);
    expect(o.told).toHaveLength(1);
    await tick(6, 13, []);
    expect(stoppedModels(db)).toEqual([]);
    expect((await approve(db, key, proposal(db, 3, at(7)), 3, at(7))).status).toBe("approved");
  });

  it("a notice no channel took is sent again within the hour, also after a crash before it went out, and once it is taken never again", async () => {
    const { db } = await company(), s = mdsSigner({ crlUri: CRL_URI }), o = owner();
    // The refresh ran (here by hand, from files; or the process died right after it) and nobody was told.
    refreshMds(db, { jws: mdsBlob(s, { no: 11, nextUpdate: "2027-01-20", entries: [mdsEntryFor(MODEL, [], [{ status: "REVOKED" }])] }), crls: [mdsCrl(s.root)], roots: [s.root.pem], now: T0 });
    const tick = (h: number, notify: typeof o.notify) => mdsFeedTick(db, { fetchFn: () => Promise.reject(new Error("not asked")), now: at(h), roots: [s.root.pem], notify });
    let tries = 0;
    const down = async () => { tries++; return [{ channel: "ntfy", ok: false, status: 503 }] as never; };
    expect(await tick(0.01, down)).toEqual({ ran: false });
    expect(await tick(0.02, down)).toEqual({ ran: false }); // not in a loop
    expect(tries).toBe(1);
    await tick(1.1, async () => { tries++; throw new Error("no network"); });
    expect(tries).toBe(2);
    await tick(2.2, o.notify);
    await tick(4, o.notify);
    expect(o.told).toHaveLength(1);
    expect(o.told[0]!.text).toMatch(/list no 11.*max \(key .*REVOKED\)/s);
  });

  it("a clock that was put back does not stop the feed until the old date comes round again", async () => {
    const { db } = await company(), s = mdsSigner({ crlUri: CRL_URI });
    await mdsFeedTick(db, { fetchFn: service(s, { down: true }).fetchFn, now: new Date("2099-01-01T00:00:00Z"), roots: [s.root.pem] });
    expect(feedDue(db, T0)).toBe(true);
  });

  it("another model reported unsafe changes nothing for this key, and no key of the unsafe model is enrolled", async () => {
    const { db, key } = await company(), s = mdsSigner({ crlUri: CRL_URI });
    refreshMds(db, { jws: mdsBlob(s, { no: 3, nextUpdate: "2027-01-20", entries: [mdsEntryFor(OTHER, [], [{ status: "USER_KEY_REMOTE_COMPROMISE" }])] }), crls: [mdsCrl(s.root)], roots: [s.root.pem], now: T0 });
    expect((await approve(db, key, proposal(db, 1, T0), 1, T0)).status).toBe("approved");
    const second = new FakeAuthenticator("cross-platform", { aaguid: OTHER, deviceBound: true });
    const w = startSecurityKey(db, { label: "max", ...SITE }, T0);
    expect(await finishSecurityKey(db, { label: "max", credential: { ...second.register({ challenge: w.challenge, ...SITE }), authenticatorAttachment: "cross-platform" } }, T0)).toMatchObject({ ok: false, reason: expect.stringMatching(/unsafe/) as string });
    const { window, code } = openEnrolment(db, { ...SITE, replace: true }, T0);
    expect(await processRegistration(db, item("registration", { code, credential: new FakeAuthenticator("platform", { aaguid: OTHER }).register({ challenge: window.challenge, ...SITE }) }), { label: "max" }, T0)).toMatchObject({ status: "refused", message: expect.stringMatching(/unsafe/) as string });
  });
});

describe("what else a key of an unsafe model does not do", () => {
  const stop = (db: DB, s: MdsSigner, no: number, models: string[], now: Date) => refreshMds(db, { crls: [mdsCrl(s.root)], roots: [s.root.pem], now,
    jws: mdsBlob(s, { no, nextUpdate: "2027-01-20", entries: [MODEL, OTHER].map((a) => mdsEntryFor(a, [], models.includes(a) ? [{ status: "REVOKED" }] : undefined)) }) });

  it("vouches for no other approval key; one of a model nobody reports does", async () => {
    const db = openDb(":memory:"), s = mdsSigner({ crlUri: CRL_URI }), old = new FakeAuthenticator("platform", { aaguid: MODEL });
    useDocStore(db, { put: (sha) => sha, get: () => { throw new Error("no document here"); } });
    const kept = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } }, bank = standInBank(kept);
    const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: SITE, company: { name: "Model Co", lang: "en" }, vault: null, feed: null, now: () => T0 });
    let counter = 0;
    const add = async (key: FakeAuthenticator, by?: FakeAuthenticator) => {
      const w = await host.passkeyStart(undefined, by ? { person: "u_carla" } : undefined);
      return host.passkeyFinish({ code: w.code, credential: key.register({ challenge: w.challenge, ...SITE }), label: "Carla CFO", person: "u_carla", coolingOffMs: 0,
        ...(by ? { endorsement: by.sign({ challenge: endorsementChallenge(key.credentialId, key.spkiSha256), ...SITE, counter: ++counter }) } : {}) });
    };
    expect(await add(old)).toMatchObject({ ok: true });
    stop(db, s, 1, [MODEL], T0);
    const next = () => new FakeAuthenticator("platform", { aaguid: OTHER });
    expect(await add(next(), old)).toMatchObject({ ok: false, code: "endorsement_refused", reason: expect.stringMatching(/unsafe/) as string });
    expect(db.prepare("SELECT credential_id FROM passkeys").all()).toEqual([{ credential_id: old.credentialId }]);
    stop(db, s, 2, [], T0);
    expect(await add(next(), old)).toMatchObject({ ok: true });
  });

  it("as somebody's second key: signs nothing new, and a payment it signed after its model was stopped does not run", async () => {
    const { db, key } = await company(OTHER), s = mdsSigner({ crlUri: CRL_URI }), usb = new FakeAuthenticator("cross-platform", { aaguid: MODEL, deviceBound: true });
    const w = startSecurityKey(db, { label: "max", ...SITE }, T0);
    expect(await finishSecurityKey(db, { label: "max", credential: { ...usb.register({ challenge: w.challenge, ...SITE }), authenticatorAttachment: "cross-platform" } }, T0)).toMatchObject({ ok: true });
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('approval.second_key_eur', '1.00', ?)").run(T0.toISOString());
    const bill = (n: number, now: Date) => {
      const id = `P-010${n}`, terms: Terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: new Date(now.getTime() + 600_000).toISOString(), amount: "1850.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_id: "ben-bergtex", iban_last4: "3000", bic: "COBADEFFXXX", invoice_no: `BTX-${n}` };
      createProposal(db, { terms, createdBy: "treasury" }, now);
      return { id, hash: termsHash(terms) };
    };
    const signed = bill(1, T0);
    expect((await approve(db, key, signed, 1, T0)).status).toBe("second_key");
    expect((await approve(db, usb, signed, 1, T0)).status).toBe("approved");
    stop(db, s, 1, [MODEL], at(1));
    // Signed before the model was stopped: it stands. The same signature made after it: the guard lets nothing run.
    expect(approvalSignatureRefusal(db, signed.id)).toBeNull();
    db.prepare("UPDATE security_key_assertions SET verified_at = ? WHERE proposal_id = ?").run(at(2).toISOString(), signed.id);
    expect(approvalSignatureRefusal(db, signed.id)).toMatch(/no stored security key signature .*unsafe/);
    const next = bill(2, at(2));
    expect((await approve(db, key, next, 2, at(2))).status).toBe("second_key");
    expect(await approve(db, usb, next, 2, at(2))).toMatchObject({ status: "refused", message: expect.stringMatching(/unsafe/) as string });
    expect((db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(next.id) as { status: string }).status).toBe("PENDING_APPROVAL");
  });
});

describe("a late or false feed is never a lock-out", () => {
  it("unreachable for weeks: every key keeps approving, the owner is told once after 14 days, /health says so", async () => {
    const { db, key } = await company(), s = mdsSigner({ crlUri: CRL_URI }), o = owner(), down = service(s, { down: true });
    const run = (h: number) => mdsFeedTick(db, { fetchFn: down.fetchFn, now: at(h), roots: [s.root.pem], notify: o.notify });
    expect(await run(0)).toMatchObject({ ran: true, ok: false });
    expect(await run(0.5)).toEqual({ ran: false }); // an hour's pause, then two, four, at most eight
    expect(await run(1)).toMatchObject({ ok: false });
    expect(await run(2)).toEqual({ ran: false });
    expect(await run(3)).toMatchObject({ ok: false });
    expect(feedAlerts(db, at(4))).toEqual([]);
    await run(15 * 24);
    await run(16 * 24);
    expect(o.told).toHaveLength(1);
    expect(o.told[0]!.text).toMatch(/Every key keeps working/);
    expect(feedAlerts(db, at(16 * 24)).map((a) => a.code)).toEqual(["mds_feed_late"]);
    expect((await approve(db, key, proposal(db, 1, at(16 * 24)), 1, at(16 * 24))).status).toBe("approved");
    expect(await mdsFeedTick(db, { fetchFn: service(s, { nextUpdate: "2027-02-01" }).fetchFn, now: at(17 * 24), roots: [s.root.pem] })).toMatchObject({ ok: true });
    expect(feedAlerts(db, at(17 * 24))).toEqual([]);
  });

  it("the late notice that no channel took is tried again at the next failure", async () => {
    const { db } = await company(), s = mdsSigner({ crlUri: CRL_URI }), o = owner(), x = service(s, { down: true });
    const run = (h: number, notify: typeof o.notify) => mdsFeedTick(db, { fetchFn: x.fetchFn, now: at(h), roots: [s.root.pem], notify });
    await run(0, o.notify);
    await run(15 * 24, async () => [{ channel: "ntfy", ok: false, status: 500 }] as never);
    expect(o.told).toHaveLength(0);
    await run(16 * 24, o.notify);
    await run(17 * 24, o.notify);
    expect(o.told).toHaveLength(1);
  });

  it("a BLOB past its next update, by another root, an older one, or with a revoked signer changes nothing, and a stopped model stays stopped", async () => {
    const { db, key } = await company(), s = mdsSigner({ crlUri: CRL_URI });
    const run = (x: ReturnType<typeof service>, h: number) => mdsFeedTick(db, { fetchFn: x.fetchFn, now: at(h), roots: [s.root.pem], force: true });
    expect(await run(service(s, { no: 20, revoked: [MODEL] }), 0)).toMatchObject({ ok: true });
    for (const [x, why] of [
      [service(s, { no: 21, nextUpdate: "2026-12-01" }), /stale/],
      [service(mdsSigner({ crlUri: CRL_URI }), { no: 21 }), /pinned root/],
      [service(s, { no: 19 }), /older than no 20/],
      [service(s, { no: 21, crl: mdsCrl(s.root, { revoked: [s.signer] }) }), /is revoked/],
      [service(s, { no: 21, crl: mdsCrl(s.root, { extensions: [idp({ flags: [2] })] }) }), /does not cover/],
      [service(s, { jws: "<html>" }), /not a compact JWS/],
    ] as const) {
      const r = await run(x, 1);
      expect(r).toMatchObject({ ok: false, error: expect.stringMatching(why) as string });
    }
    expect(stoppedModels(db).map((m) => m.aaguid)).toEqual([MODEL]);
    expect(feedState(db)!.failures).toBe(6);
    expect((await approve(db, key, proposal(db, 1, at(1)), 1, at(1))).status).toBe("refused");
  });

  it("never asks a CRL at an address the BLOB chose elsewhere, and asks none before the chain verifies", async () => {
    for (const bad of ["http://169.254.169.254/latest", "ftp://crl.globalsign.com/x.crl", "https://crl.globalsign.com:8443/x.crl", "https://u:p@crl.globalsign.com/x.crl", "x"]) expect(() => crlFetchUrl(bad), bad).toThrow();
    const { db } = await company(), pinned = mdsSigner({ crlUri: CRL_URI });
    const inward = mdsSigner({ crlUri: "http://169.254.169.254/latest" }), x = service(inward);
    expect(await mdsFeedTick(db, { fetchFn: x.fetchFn, now: T0, roots: [inward.root.pem], force: true })).toMatchObject({ ok: false });
    expect(await mdsFeedTick(db, { fetchFn: x.fetchFn, now: T0, roots: [pinned.root.pem], force: true })).toMatchObject({ ok: false });
    expect(x.asked).toEqual([MDS_URL, MDS_URL]);
  });
});
