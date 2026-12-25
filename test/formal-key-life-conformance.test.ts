// The model of the approval keys' life and the engine cannot drift apart silently (P19-015, docs/evidence/formal-model.md).
// formal/vectors/key-life.json is what formal/KeyLifeGuard.tla decides on every case, as TLC printed it for
// formal/KeyLifeVectors.tla; here each vector is replayed against the REAL engine (src/engine/host.ts): a new key let in
// or refused, and whether it waits (passkeyFinish); a key stopped or not, by its own person or another (revokeKey); and a
// payment signed by a key in each state (approve). Breaks if the engine lets in, stops or takes what the model does not.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, endorsementChallenge, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
interface V<T> { group: string; view: T; pass: boolean; refusal: string }
type State = "cooling" | "active" | "revoked";
const file = JSON.parse(readFileSync(join(ROOT, "formal/vectors/key-life.json"), "utf8")) as { guard_sha256: string; groups: Record<string, { vectors: number; pass: number }>; vectors: V<unknown>[] };
const group = <T>(g: string) => file.vectors.filter((v) => v.group === g) as V<T>[];

const RP = "engine.test", ORIGIN = `https://${RP}`, HOUR = 3_600_000;

function company() {
  const db = openDb(":memory:"), kept = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, bytes) => { kept.set(sha, Buffer.from(bytes)); return sha; }, get: (path) => { const b = kept.get(path); if (!b) throw new Error("no document"); return b; } });
  const store = { text: null as string | null, load() { return this.text; }, save(text: string) { this.text = text; } }, bank = standInBank(store);
  const now = new Date("2026-11-10T09:00:00Z");
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), rp: { rpId: RP, origin: ORIGIN }, company: { name: "Key Life Co", lang: "en" }, vault: null, feed: null, now: () => now });
  const counters = new Map<string, number>();
  const sign = (k: FakeAuthenticator, challenge: string) => { const n = (counters.get(k.credentialId) ?? 0) + 1; counters.set(k.credentialId, n); return k.sign({ challenge, origin: ORIGIN, rpId: RP, counter: n }); };
  /** One new key for `person`, vouched for as `by` says; waits an hour when `waits`. */
  async function enrol(person: string, by: { endorsed?: FakeAuthenticator; cosigned?: true; recovered?: true } = {}, waits = true) {
    const k = new FakeAuthenticator(), s = await host.passkeyStart(undefined, { person });
    const out = await host.passkeyFinish({ code: s.code, credential: k.register({ challenge: s.challenge, origin: ORIGIN, rpId: RP }), label: person, person, coolingOffMs: waits ? HOUR : 0,
      ...(by.endorsed ? { endorsement: sign(by.endorsed, endorsementChallenge(k.credentialId, k.spkiSha256)) } : {}), ...(by.cosigned ? { cosigned: { by: "u_second_owner" } } : {}), ...(by.recovered ? { recovered: { by: "admin-1, admin-2" } } : {}) });
    return { k, out };
  }
  const revoked = (k: FakeAuthenticator) => host.reapplyRevocations([k.credentialId], "revoked for this vector");
  const state = (k: FakeAuthenticator) => (db.prepare("SELECT status FROM passkeys WHERE credential_id = ?").get(k.credentialId) as { status: string } | undefined)?.status ?? null;
  /** A key of `person` in `state`, vouched for by `by`. */
  async function key(person: string, st: State, by: FakeAuthenticator) {
    const { k, out } = await enrol(person, { endorsed: by }, st === "cooling");
    if (!out.ok) throw new Error(out.reason);
    if (st === "revoked") await revoked(k);
    return k;
  }
  return { db, host, sign, enrol, key, revoked, state };
}

describe("the model of the approval keys' life and the engine decide alike (formal/vectors/key-life.json)", () => {
  it("the vectors are the model's operators', each group with both verdicts", () => {
    expect(file.guard_sha256).toBe(createHash("sha256").update(readFileSync(join(ROOT, "formal/KeyLifeGuard.tla"))).digest("hex"));
    expect(Object.keys(file.groups).sort()).toEqual(["approve", "enrol", "stop"]);
    for (const [g, n] of Object.entries(file.groups)) expect([g, group(g).length === n.vectors && n.pass > 0 && n.pass < n.vectors]).toEqual([g, true]);
  });

  it(`replays the ${group("enrol").length} ways a key gets in against passkeyFinish`, async () => {
    for (const v of group<{ there: "none" | State; grant: "none" | "endorsed" | "endorsed_revoked" | "cosigned" | "recovered"; waits: boolean }>("enrol")) {
      const c = company();
      let there: FakeAuthenticator | null = null, gone: FakeAuthenticator | null = null;
      if (v.view.there !== "none") {
        there = (await c.enrol("u_anna")).k;
        // Every key revoked, and then, for "cooling", the restart's own key still waiting.
        if (v.view.there !== "active") await c.revoked(there);
        if (v.view.there === "cooling") there = (await c.enrol("u_anna")).k;
        if (v.view.there === "active") gone = await c.key("u_gone", "revoked", there);
      }
      const { grant } = v.view;
      const { k, out } = await c.enrol("u_bo", grant === "endorsed" ? { endorsed: there! } : grant === "endorsed_revoked" ? { endorsed: gone! } : grant === "none" ? {} : { [grant]: true });
      const got = { how: out.ok ? out.how : "refused", waits: out.ok && out.cooling_until !== null, state: c.state(k) };
      expect({ view: v.view, ...got }).toEqual({ view: v.view, how: v.refusal, waits: v.view.waits, state: v.pass ? "ACTIVE" : null });
      c.db.close();
    }
  }, 60_000);

  it(`replays the ${group("stop").length} ways to stop a key against revokeKey`, async () => {
    for (const v of group<{ mode: "veto" | "own"; state: State; own: boolean; trusted: boolean }>("stop")) {
      const c = company(), first = (await c.enrol("u_first")).k;
      if (v.view.trusted) await c.key("u_anna", "active", first);
      const k = await c.key(v.view.own ? "u_anna" : "u_bo", v.view.state, first);
      const before = c.state(k);
      const out = await c.host.revokeKey({ credential_id: k.credentialId, by: "u_anna", mode: v.view.mode });
      expect({ view: v.view, ok: out.ok, state: c.state(k) }).toEqual({ view: v.view, ok: v.pass, state: v.pass ? "REVOKED" : before });
      c.db.close();
    }
  }, 60_000);

  it(`replays the ${group("approve").length} states of a key that signs a payment against approve`, async () => {
    for (const v of group<{ state: State }>("approve")) {
      const c = company(), first = (await c.enrol("u_first")).k, k = await c.key("u_anna", v.view.state, first);
      await c.host.seed();
      const up = await c.host.upload({ bytes: await pdfOf(EN), filename: "bergtex.pdf" }), p = await c.host.propose(up.invoice!.id);
      if (!p.ok) throw new Error(p.reason);
      const out = await c.host.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential: c.sign(k, p.proposal.challenge) });
      expect({ view: v.view, approved: out.status === "approved", stands: c.host.proposal(p.proposal.id)!.status !== "PENDING_APPROVAL" }).toEqual({ view: v.view, approved: v.pass, stands: v.pass });
      c.db.close();
    }
  }, 60_000);
});
