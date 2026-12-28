// /try/sign and the passkey's counter (24 Dec 2026). The write decides, as src/passkey/counter.ts does for the real
// approvals: the counter goes up in the statement that checks it, so a signature whose counter was used by the time of
// the write runs nothing and changes no policy. No network.
import Database from "better-sqlite3";
import { expect, it } from "vitest";
import { TrySignDesk } from "../worker/src/trySign.js";
import { BASE, call, challengeOf, RP, signBody, sqlOver, t0, TEST_RATE, withPasskey } from "./support/trySign.js";

/** A desk where another signature by the same key moves the counter to 9 right before this one's counter is written. */
async function raced() {
  const db = new Database(":memory:"), sql = sqlOver(db);
  let race = false;
  const d = new TrySignDesk({ exec: (q, ...b) => {
    if (race && q.startsWith("UPDATE ts_creds")) { race = false; db.prepare("UPDATE ts_creds SET counter = 9").run(); }
    return sql.exec(q, ...b);
  } }, { now: () => t0, fx: null, rate: TEST_RATE });
  const v = await withPasskey(d);
  return { d, db, ...v, start: () => { race = true; }, counter: () => (db.prepare("SELECT counter FROM ts_creds").get() as { counter: number }).counter };
}
const sign = (v: { auth: { sign: (a: { challenge: string; origin: string; rpId: string; counter: number }) => unknown } }, sha: string, counter: number) => v.auth.sign({ challenge: challengeOf(sha), origin: BASE, rpId: RP, counter });

it("a payment: refused, nothing ran, and the higher counter stays", async () => {
  const v = await raced();
  v.start();
  const r = await call(v.d, "sign", signBody(v.w.world.token, v.b, sign(v, v.b.terms_sha256, 5)));
  expect(await r.json()).toMatchObject({ verified: false, why: "counter" });
  expect(v.counter()).toBe(9);
  expect(v.db.prepare("SELECT status FROM ts_proposals WHERE id = ?").get(v.b.proposal_id)).toEqual({ status: "waiting" });
  // The next one by the key itself runs, and an authenticator that always says 0 keeps working.
  expect((await call(v.d, "sign", signBody(v.w.world.token, v.b, sign(v, v.b.terms_sha256, 10)))).status).toBe(200);
  expect(v.counter()).toBe(10);
  const zero = await raced();
  expect(await (await call(zero.d, "sign", signBody(zero.w.world.token, zero.b, sign(zero, zero.b.terms_sha256, 0)))).json()).toMatchObject({ verified: true });
});

it("a looser policy: refused, the policy stays, and the higher counter stays", async () => {
  const v = await raced();
  const now = (v.w as unknown as { policy: { agents: { treasury: Record<string, unknown> } } }).policy;
  const set = { ...now.agents.treasury, reserve_floor: "10000.00" };
  const ask = (await (await call(v.d, "policy", { token: v.w.world.token, agent: "treasury", set })).json()) as { canonical: string; terms_sha256: string };
  const send = (counter: number) => call(v.d, "policy", { token: v.w.world.token, agent: "treasury", set, canonical: ask.canonical, credential: sign(v, ask.terms_sha256, counter) }).then((r) => r.json());
  v.start();
  expect(await send(5)).toMatchObject({ applied: false, why: "counter" });
  expect(v.counter()).toBe(9);
  expect(await send(10)).toMatchObject({ applied: true });
});
