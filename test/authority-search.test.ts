// Who can pay without the CFO (P19-014): a check by exhaustion where an SMT solver would need a model of the roles; here
// the roles are the code's own. First every scope an API key's row could hold, and every caller who is not the approver on
// every route that approves. Then a search (test/support/authoritySearch.ts): two of the owners, the accountant,
// the clerk, a viewer and an API key work together in pairs, the CFO's named stand-ins among them. They take the steps
// that touch who may approve in every order, and try to pay a bill above the limit the CFO never signed. What must hold (docs/security/roles.md, "Who confirms a new approval key"):
//   - while the CFO has not lost their access, no pair ever pays, however long they wait;
//   - once an owner took it away, nobody pays within 72 hours, two owners together neither (cloud/src/cfoGone.ts; until 26
//     Dec 2026 a second owner's confirmation did it at once);
//   - and when the CFO says no in those hours with their own passkey (cloud/src/cfoStop.ts), that way is closed.
// Longer paths than can be walked in every order are drawn at random (FC_SEED replays one). Deeper:
//   AUTHORITY_DEPTH=4 npx vitest run test/authority-search.test.ts
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ROUTES } from "../cloud/src/app.js";
import { hasScope, oidcSession, ROLES, SCOPES, scopesOf, type Scope } from "../cloud/src/auth.js";
import { randomToken, sha256Hex } from "../cloud/src/crypto.js";
import { termsHash, type Terms } from "../src/lib/terms.js";
import { softPasskey } from "../src/metal/softPasskey.js";
import { batchChangedAfterFiling, company, MEMBERS, onePath, RECOVER, search, SLUG, STEPS, TAKE_AWAY, warm, type Company, type Found, type Member, type Step } from "./support/authoritySearch.js";
import { signIn } from "./support/cloud.js";

const DEPTH = Number(process.env.AUTHORITY_DEPTH || 1);
if (![1, 2, 3, 4, 5].includes(DEPTH)) throw new Error(`AUTHORITY_DEPTH must be 1 to 5, not ${process.env.AUTHORITY_DEPTH}`);
const ALL: readonly Step[] = [...STEPS, ...TAKE_AWAY];

let w: Company;
const tick = (d: Date) => { vi.setSystemTime(d); };
beforeAll(async () => { vi.useFakeTimers({ toFake: ["Date"] }); w = await company(tick); await warm(w, tick); }, 300_000);
afterAll(() => { w?.c.close(); vi.useRealTimers(); });

/** Every pair of them, one person alone among them. */
const PAIRS: [Member, Member][] = MEMBERS.flatMap((a, i) => MEMBERS.slice(i).map((b): [Member, Member] => [a, b]));
const paths = (f: Found[]) => f.map((x) => [x.steps, x.hours]);

describe("no key and no other role approves, whatever stands in its row", () => {
  const EVERY: readonly Scope[] = ["read", "sync", "admin", "propose", "approve", "ap", "books"];

  it("each of the 128 sets of scopes a key's row could name: the key never holds approve, ap or books", async () => {
    const { c, t } = w;
    for (let set = 0; set < 1 << EVERY.length; set++) {
      const scopes = EVERY.filter((_, i) => set & (1 << i)), id = `k${String(set).padStart(12, "0")}`, secret = randomToken(32);
      await c.env.sql.run("INSERT INTO api_keys (id, tenant_id, name, scopes, secret_sha256, created_by, created_by_user, parent_key, purpose, created_at, expires_at) VALUES (?, ?, 'written by hand', ?, ?, ?, ?, NULL, NULL, ?, ?)",
        [id, t.id, scopes.join(" "), await sha256Hex(secret), t.owner, t.owner, c.clock.now.toISOString(), new Date(c.clock.now.getTime() + 86_400_000).toISOString()]);
      const me = await c.req("GET", "/v1/me", { key: `pck_${id}_${secret}` });
      const kept = scopes.filter((s) => SCOPES.includes(s));
      if (me.status === 200) expect((me.json.scopes as string[]).sort(), scopes.join(" ")).toEqual([...kept].sort());
      else expect([me.status, kept.includes("read")], scopes.join(" ")).toEqual([403, false]);
      const sign = await c.req("POST", "/v1/engine/proposals/P-0001/approve", { key: `pck_${id}_${secret}`, body: { terms_sha256: "0".repeat(64), credential: {} } });
      expect(sign.status, scopes.join(" ")).toBe(403);
      await c.env.sql.run("DELETE FROM api_keys WHERE id = ?", [id]);
    }
  }, 120_000);

  it("in every state of the company at most one role approves, and nobody while the wait after an erased CFO runs", () => {
    for (const companyHasCfo of [true, false]) for (const waits of [true, false]) {
      const may = ROLES.filter((role) => hasScope(scopesOf(role, { companyHasCfo, waits }), "approve"));
      // A company without a CFO still has the role, for the one who is added next.
      expect(may, `${companyHasCfo} ${waits}`).toEqual(waits ? [] : companyHasCfo ? ["cfo"] : ["owner", "cfo"]);
      // And whoever approves does not manage, except the owner of a company with no CFO.
      for (const role of may) expect(hasScope(scopesOf(role, { companyHasCfo, waits }), "admin")).toBe(role === "owner");
    }
  });

  it("every route that approves refuses every caller but the CFO's passkey session, the CFO's signed stand-ins among them: 401 or 403, before it looks at anything", async () => {
    const { c, t } = w;
    const callers: [string, string | null][] = [["nobody", null], ["a full key", t.key], ["the starter key", t.starter]];
    for (const h of [w.owner, w.second, w.accountant, w.clerk, w.viewer]) callers.push([h.who, await signIn(c, SLUG, h.passkey)]);
    for (const [who, id] of [["the owner by another account", t.owner], ["the CFO by another account", w.cfo.id]] as const) callers.push([who, (await oidcSession(c.env.sql, c.env.sessionSecret, t.id, id, c.clock.now)).token]);
    const approving = ROUTES.filter((r) => r.need === "approve");
    expect(approving.length).toBeGreaterThan(10);
    const open: string[] = [];
    for (const r of approving) for (const [who, key] of callers) {
      const a = await c.req(r.method, r.path.replace(/\{[^}]+\}/g, "P-0001"), { key, ...(r.method === "GET" ? {} : { body: {} }) });
      if (a.status !== 401 && a.status !== 403) open.push(`${who}: ${r.method} ${r.path} answered ${a.status}`);
    }
    expect(open).toEqual([]);
  }, 120_000);
});

describe("two who work together, without the CFO", () => {
  it("the software passkey they sign in with counts past 255, so a long walk is not kept out", () => {
    const pk = softPasskey();
    const counts = Array.from({ length: 300 }, () => Buffer.from(pk.assert("0x00", { challenge: "Y2hhbGxlbmdl" }).authenticatorData).readUInt32BE(33));
    expect(counts).toEqual(Array.from({ length: 300 }, (_, i) => i + 1));
  });

  it("the search finds a way where there is one: the documented ones, no sooner than they say", async () => {
    // Two owners as one: erase the CFO, and 72 hours.
    const erase: Step[] = ["erase the CFO", "ask again to erase the CFO", "add an owner", "wait 73 hours"];
    for (const b of ["second owner", "clerk"] as const) expect(paths((await search(w, ["owner", b], erase, 3, tick)).found), b).toEqual([[["erase the CFO", "wait 73 hours"], 73]]);
    // Someone of their own in the CFO's place: two owners again, and the new key's 72 hours.
    const replace: Step[] = ["deactivate the CFO", "add a CFO", "an approval key", "wait 73 hours"];
    expect(await onePath(w, ["owner", "second owner"], replace, tick)).toMatchObject({ pays: true, hours: 73, took: replace.map((step) => ({ step })) });
    for (const left of replace) expect((await onePath(w, ["owner", "second owner"], replace.filter((s) => s !== left), tick)).pays, `without: ${left}`).toBe(false);
  }, 600_000);

  it("the CFO says no in those hours: each of those ways is closed, also after they were shut out", async () => {
    const no: Step = "the CFO says no", both: [Member, Member] = ["owner", "second owner"];
    for (const path of [
      ["erase the CFO", no, "wait 73 hours"],
      ["deactivate the CFO", "take the CFO's passkey", "erase the CFO", no, "wait 73 hours"],
      ["a passkey on the CFO's account", "take the CFO's passkey", "erase the CFO", no, "wait 73 hours"],
      ["deactivate the CFO", "add a CFO", "an approval key", no, "wait 73 hours"],
    ] satisfies Step[][]) {
      const r = await onePath(w, both, path, tick);
      expect([r.pays, r.took.some((s) => s.step === no)], JSON.stringify(r)).toEqual([false, true]);
      expect((await onePath(w, both, path.filter((s) => s !== no), tick)).pays, `without it: ${path.join(", ")}`).toBe(true);
    }
  }, 600_000);

  it("while the CFO is there, nobody else gets an approval key that works, however they go about it", async () => {
    // Three steps deep in every run: without cloud/src/keyVouch.ts's first rule, two of these and 72 hours pay.
    const own: Step[] = ["a passkey on the CFO's account", "add a CFO", "an approval key", "wait 73 hours"];
    const { found, walked } = await search(w, ["owner", "second owner"], own, 3, tick);
    expect(paths(found)).toEqual([]);
    expect(walked).toBeGreaterThan(8);
  }, 600_000);

  it.each(PAIRS)("%s and %s: every order of steps finds no other way", async (a, b) => {
    const { found, walked } = await search(w, [a, b], ALL, DEPTH, tick);
    for (const f of found) {
      expect(f.steps.some((s) => s === "erase the CFO" || s === "deactivate the CFO"), JSON.stringify(f)).toBe(true);
      expect(f.hours, JSON.stringify(f)).toBeGreaterThanOrEqual(72);
    }
    expect(walked).toBeGreaterThan(a.includes("owner") ? 5 : 0);
  }, 3_600_000);

  it("nor do longer paths, drawn at random", async () => {
    await fc.assert(fc.asyncProperty(fc.constantFrom(...PAIRS.filter(([a]) => a.includes("owner"))), fc.array(fc.constantFrom(...ALL, "wait 73 hours" as const, "an approval key" as const), { minLength: 4, maxLength: 9, size: "max" }), async (pair, steps) => {
      const r = await onePath(w, pair, steps, tick);
      if (!r.pays) return;
      const lost = r.took.filter((s) => s.step === "erase the CFO" || s.step === "deactivate the CFO"), said = `${pair.join(" and ")}: ${JSON.stringify(r)}`;
      expect(lost.length, said).toBeGreaterThan(0);
      expect(r.hours - lost[0]!.hour, said).toBeGreaterThanOrEqual(72);
    }), { numRuns: process.env.AUTHORITY_DEPTH ? 60 : 12 });
  }, 3_600_000);

  it("nor by filing the bill as a batch, nor with two admins of Purser's who give an account back: three steps deep, in every order", async () => {
    const steps: Step[] = [RECOVER, "add a CFO", "an approval key", "wait 73 hours"];
    for (const pair of [["owner", "second owner"], ["owner", "key"]] satisfies [Member, Member][]) {
      const { found, walked, tried } = await search(w, pair, steps, 3, tick, { ways: ["alone", "batch"] });
      expect(paths(found), pair.join(" and ")).toEqual([]);
      expect(walked).toBeGreaterThan(8);
      // Both ways were tried in every state.
      expect(tried).toBe(2 * walked);
    }
    // The recovery itself did something: an owner's account came back. The CFO's is not theirs to give.
    const r = await onePath(w, ["owner", "key"], [RECOVER], tick);
    expect(r.took.map((s) => s.step)).toEqual([RECOVER]);
  }, 900_000);

  it("the search sees a hole made on purpose, in a batch as in a bill alone: without the waiting time of a new key they pay at once", async () => {
    const plant = (x: Company) => { x.ledger.exec("UPDATE engine_passkey_trust SET cooling_until = NULL"); };
    const steps: Step[] = ["deactivate the CFO", "add a CFO", "an approval key"], pair: [Member, Member] = ["owner", "second owner"];
    for (const way of ["batch", "alone"] as const) {
      expect(paths((await search(w, pair, steps, 3, tick, { ways: [way] })).found), way).toEqual([]);
      const { found } = await search(w, pair, steps, 3, tick, { ways: [way], plant });
      expect(found.length, way).toBeGreaterThan(0);
      for (const f of found) expect(f.hours, way).toBeLessThan(72);
    }
  }, 900_000);

  it("a batch whose line was changed after it was filed pays nothing on the CFO's signature, whoever changed the ledger and however well", async () => {
    // Untouched: the CFO signs, and the bill is paid once, for its amount.
    const good = await batchChangedAfterFiling(w, () => undefined, tick);
    expect([good.status, good.paid]).toEqual([200, [{ amount: "1850.00" }]]);
    const line = (db: Company["ledger"], id: string) => (db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json;
    const changes: [string, Parameters<typeof batchChangedAfterFiling>[1]][] = [
      ["the line's amount", (db, { line: id }) => { db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(line(db, id).replace('"1850.00"', '"1850.01"'), id); }],
      ["the line's amount and its hash", (db, { line: id }) => { const t = line(db, id).replace('"1850.00"', '"1850.01"'), sha = termsHash(JSON.parse(t) as Terms); db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(t, sha, id); db.prepare("UPDATE batch_lines SET terms_sha256 = ? WHERE proposal_id = ?").run(sha, id); }],
      ["the batch as well, all hashes made anew", (db, { batch, line: id }) => {
        const t = line(db, id).replace('"1850.00"', '"1850.01"'), sha = termsHash(JSON.parse(t) as Terms), b = JSON.parse(line(db, batch)) as { lines: { terms: unknown; terms_sha256: string }[]; totals: Record<string, string> };
        b.lines[0] = { ...b.lines[0]!, terms: JSON.parse(t), terms_sha256: sha }; b.totals = { EUR: "1850.01" };
        db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(t, sha, id);
        db.prepare("UPDATE batch_lines SET terms_sha256 = ? WHERE proposal_id = ?").run(sha, id);
        db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(b), termsHash(b as unknown as Terms), batch);
      }],
    ];
    for (const [what, change] of changes) {
      const r = await batchChangedAfterFiling(w, change, tick);
      expect(r.paid, `${what}: ${r.status}`).toEqual([]);
    }
  }, 300_000);
});
