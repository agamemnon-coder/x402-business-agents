// The runner's own key for its syncs (X-PLAN-003, P04-017): pinned at the first sync signed under the relay token; after
// that the token alone is refused; replaced on a schedule, the key in use signing the next; a lost answer never locks the
// runner out; a changed RELAY_TOKEN is the owner's way back.
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { sqlOver } from "../src/relay/local.js";
import { enrolLink, relayConfig, viewerLink } from "../src/relay/config.js";
import { buildRelayState } from "../src/relay/state.js";
import { openEnrolment } from "../src/passkey/ledger.js";
import { RelayRunner } from "../src/relay/runner.js";
import { RELAY_KEY_DAYS_ENV, RELAY_KEY_FILE_ENV, RunnerKeyFile } from "../src/relay/runnerKey.js";
import { Relay } from "../worker/src/core.js";
import { RELAY_SIG_HEADER, RUNNER_SIG_HEADER, signRelayRequest } from "../worker/src/relaySig.js";

const T = "relay-token-for-tests-0123456789", URL_ = "https://relay.example", ROOT = join(import.meta.dirname, "..");
const PATH = "/api/runner/sync";
let dir: string, file: string, clock: Date, log: string[];
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "relay-key-")); file = join(dir, "relay.key"); clock = new Date("2026-12-25T10:00:00.000Z"); log = []; });
afterEach(() => rmSync(dir, { recursive: true, force: true }));
const later = (days: number) => { clock = new Date(clock.getTime() + days * 864e5); };

function world(o: { token?: string; next?: string } = {}) {
  const raw = new Database(":memory:"), sql = sqlOver(raw);
  const w = {
    raw,
    relay: new Relay(sql, { relayToken: o.token ?? T, now: () => clock }),
    /** The same store under other secrets, as after a deploy. */
    secrets(token: string, next?: string) { w.relay = new Relay(sql, { relayToken: token, relayTokenNext: next, now: () => clock }); },
    sent: [] as { headers: Headers; body: string }[],
    lose: false,
    fetch: (async (url: string, init: RequestInit) => {
      w.sent.push({ headers: new Headers(init.headers), body: String(init.body) });
      const res = await w.relay.fetch(new Request(url, init));
      if (w.lose) { w.lose = false; throw new Error("the connection was cut before the answer"); }
      return res;
    }) as unknown as typeof fetch,
    pin: () => JSON.parse((raw.prepare("SELECT v FROM kv WHERE k = 'runner_key'").get() as { v: string } | undefined)?.v ?? "null") as { key: string } | null,
    events: () => raw.prepare("SELECT kind, detail_json FROM sec_log ORDER BY seq").all() as { kind: string; detail_json: string }[],
  };
  return w;
}
const keyFile = (env: Record<string, string> = {}, relay = URL_) => RunnerKeyFile.fromEnv({ root: ROOT, relay, env: { [RELAY_KEY_FILE_ENV]: file, ...env }, log: (l) => log.push(l) });
const runnerOn = (w: ReturnType<typeof world>, token = T, syncKey: RunnerKeyFile | null = keyFile()) =>
  new RelayRunner({ db: openDb(":memory:"), cfg: { url: URL_, origin: URL_, rpId: "relay.example", token }, now: () => clock, fetch: w.fetch, execute: async () => undefined, log: () => undefined, syncKey });
const stored = () => JSON.parse(readFileSync(file, "utf8")) as { current: { pkcs8: string; since: string }; next: unknown; pinned: boolean };
/** A sync by someone who holds the relay token and nothing else. */
const tokenOnly = async (w: ReturnType<typeof world>, body = JSON.stringify({ state_hash: "x" }), extra: Record<string, string> = {}, token = T) =>
  w.relay.fetch(new Request(`${URL_}${PATH}`, { method: "POST", body, headers: { "content-type": "application/json", [RELAY_SIG_HEADER]: await signRelayRequest(token, "POST", PATH, body, clock.getTime()), ...extra } }));

describe("the runner's own sync key", () => {
  it("off unless the runner is given a place: nothing is pinned and the token goes on working", async () => {
    const w = world(), none = RunnerKeyFile.fromEnv({ root: ROOT, relay: URL_, env: {} });
    expect(none).toBeNull();
    await runnerOn(w, T, none).syncOnce();
    expect(w.pin()).toBeNull();
    expect(w.sent[0]!.headers.get(RUNNER_SIG_HEADER)).toBeNull();
    expect((await tokenOnly(w)).status).toBe(200);
  });

  it("pinned at the first sync; from then on the token alone is refused, as a signature and as a bearer", async () => {
    const w = world(), r = runnerOn(w);
    await r.syncOnce();
    expect(w.pin()).not.toBeNull();
    expect(stored().pinned).toBe(true);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    // The private half never travels.
    expect(w.sent.every((s) => !s.body.includes(stored().current.pkcs8))).toBe(true);
    await r.syncOnce();
    const refused = await tokenOnly(w);
    expect(refused.status).toBe(401);
    expect(await refused.text()).toMatch(/runner's own key only/);
    const bearer = await w.relay.fetch(new Request(`${URL_}${PATH}`, { method: "POST", body: "{}", headers: { "content-type": "application/json", authorization: `Bearer ${T}` } }));
    expect(bearer.status).toBe(401);
    expect(w.events().filter((e) => e.kind === "key.created").map((e) => JSON.parse(e.detail_json))).toEqual([expect.objectContaining({ what: "runner_key", introduced_by: "token" })]);
  });

  it("refuse: a holder of the token cannot introduce a key of their own once one is pinned, nor lift another request's signature", async () => {
    const w = world(), r = runnerOn(w);
    await r.syncOnce();
    const mine = w.pin()!.key;
    const thief = RunnerKeyFile.fromEnv({ root: ROOT, relay: URL_, env: { [RELAY_KEY_FILE_ENV]: join(dir, "thief.key") } })!;
    await expect(runnerOn(w, T, thief).syncOnce()).rejects.toThrow(/401/);
    await r.syncOnce();
    const last = w.sent.at(-1)!;
    // The runner's signature beside another body, or another nonce.
    expect((await tokenOnly(w, `${last.body} `, { [RUNNER_SIG_HEADER]: last.headers.get(RUNNER_SIG_HEADER)! })).status).toBe(401);
    expect((await tokenOnly(w, last.body, { [RUNNER_SIG_HEADER]: last.headers.get(RUNNER_SIG_HEADER)! })).status).toBe(401);
    expect(w.pin()!.key).toBe(mine);
  });

  it("the token is needed once: after the first meeting the runner's key alone syncs, with no token on its computer; a token alone, and a replay, are refused", async () => {
    const w = world();
    await expect(runnerOn(w, "").syncOnce()).rejects.toThrow(/401/); // it never met this relay: nothing introduces it
    expect(w.pin()).toBeNull();
    await runnerOn(w).syncOnce();
    const first = w.pin()!.key, bare = runnerOn(w, "");
    await bare.syncOnce();
    const last = w.sent.at(-1)!;
    expect(last.headers.get(RELAY_SIG_HEADER)).toMatch(/mac=0{64}$/);
    // Sent again as it was, with another body, and later than the window.
    const again = async (body = last.body) => (await w.relay.fetch(new Request(`${URL_}${PATH}`, { method: "POST", body, headers: last.headers }))).status;
    expect(await again()).toBe(401);
    expect(await again(`${last.body} `)).toBe(401);
    expect((await tokenOnly(w)).status).toBe(401);
    // The keys go on changing by themselves without it, and an old one is refused.
    const before = readFileSync(file, "utf8");
    later(8);
    await bare.syncOnce();
    expect(w.pin()!.key).not.toBe(first);
    writeFileSync(file, before, { mode: 0o600 });
    await expect(runnerOn(w, "").syncOnce()).rejects.toThrow(/401/);
  });

  it("the runner finds its relay without a token only when it has a key file; it then prints no link and opens no enrolment", async () => {
    const env = { KIT11_RELAY_URL: URL_, [RELAY_KEY_FILE_ENV]: file };
    await expect(relayConfig(env)).rejects.toThrow(/needs a token/);
    await runnerOn(world()).syncOnce();
    const cfg = await relayConfig(env);
    expect(cfg.token).toBe("");
    expect(viewerLink(cfg)).not.toMatch(/#view=/);
    expect(() => enrolLink(cfg)).toThrow(/KIT11_RELAY_TOKEN/);
    const db = openDb(":memory:");
    openEnrolment(db, { rpId: cfg.rpId, origin: cfg.origin }, clock);
    expect(buildRelayState(db, { rpId: cfg.rpId, relayToken: "" }, clock).enrolment).toBeNull();
    expect(buildRelayState(db, { rpId: cfg.rpId, relayToken: T }, clock).enrolment).not.toBeNull();
  });

  it("refuse: a key whose holder did not sign for it", async () => {
    const w = world(), other = await keyFile()!.forSync(clock);
    const body = JSON.stringify({ state_hash: "x", runner_key: { ...other.offer!, proof: "A".repeat(86) } });
    expect((await tokenOnly(w, body)).status).toBe(400);
    // A true proof made for another introduction.
    expect((await tokenOnly(w, JSON.stringify({ state_hash: "x", runner_key: { ...other.offer!, from: "0".repeat(32) } }))).status).toBe(400);
    expect(w.pin()).toBeNull();
  });

  it("replaced on its day, by itself: the old key is gone from the file and refused by the relay", async () => {
    const w = world(), r = runnerOn(w);
    await r.syncOnce();
    const first = w.pin()!.key, before = readFileSync(file, "utf8");
    later(6);
    await r.syncOnce();
    expect(w.pin()!.key).toBe(first);
    later(1);
    await r.syncOnce();
    const second = w.pin()!.key;
    expect(second).not.toBe(first);
    expect(stored()).toMatchObject({ pinned: true, next: null, current: { since: clock.toISOString() } });
    await r.syncOnce();
    expect(w.pin()!.key).toBe(second);
    expect(JSON.parse(w.events().filter((e) => e.kind === "key.created").at(-1)!.detail_json)).toMatchObject({ introduced_by: expect.stringMatching(/^[0-9a-f]{32}$/) });
    // Someone with a copy of the file from before.
    writeFileSync(file, before, { mode: 0o600 });
    await expect(runnerOn(w).syncOnce()).rejects.toThrow(/another runner key than the relay holds/);
  });

  it("a lost answer never locks the runner out: at the first key, at a replacement, and after a restart", async () => {
    const w = world(), r = runnerOn(w);
    w.lose = true;
    await expect(r.syncOnce()).rejects.toThrow(/cut/);
    expect(stored().pinned).toBe(false);
    await r.syncOnce();
    expect(stored().pinned).toBe(true);
    const first = w.pin()!.key;
    later(8);
    w.lose = true;
    await expect(r.syncOnce()).rejects.toThrow(/cut/);
    const second = w.pin()!.key;
    expect(second).not.toBe(first);
    expect(stored().next).not.toBeNull();
    // A new process, with only the file.
    await runnerOn(w).syncOnce();
    expect(w.pin()!.key).toBe(second);
    expect(stored()).toMatchObject({ next: null, pinned: true });
    await runnerOn(w).syncOnce();
  });

  it("the offer itself lost on the way: the key in use still counts, and the next one is offered again", async () => {
    const w = world(), r = runnerOn(w);
    await r.syncOnce();
    const first = w.pin()!.key;
    later(8);
    const down = new RelayRunner({ db: openDb(":memory:"), cfg: { url: URL_, origin: URL_, rpId: "relay.example", token: T }, now: () => clock, fetch: async () => { throw new Error("no network"); }, execute: async () => undefined, log: () => undefined, syncKey: keyFile() });
    await expect(down.syncOnce()).rejects.toThrow(/no network/);
    const made = JSON.stringify(stored().next);
    expect(w.pin()!.key).toBe(first);
    await r.syncOnce();
    expect(JSON.stringify(stored().current)).toBe(made);
    expect(w.pin()!.key).not.toBe(first);
  });

  it("the owner's way back when the file is lost: a relay token never seen before lifts the pin, the same one never does", async () => {
    const w = world(), NEW = "changed-relay-token-for-tests-4242";
    await runnerOn(w).syncOnce();
    const lost = w.pin()!.key;
    rmSync(file);
    await expect(runnerOn(w).syncOnce()).rejects.toThrow(/401/);
    w.secrets(T);
    await expect(runnerOn(w).syncOnce()).rejects.toThrow(/401/);
    w.secrets(NEW);
    await runnerOn(w, NEW).syncOnce();
    expect(w.pin()!.key).not.toBe(lost);
    expect((await tokenOnly(w, undefined, {}, NEW)).status).toBe(401);
  });

  it("the token changed while the key file is kept: the same key is introduced again by itself", async () => {
    const w = world(), NEW = "changed-relay-token-for-tests-4242", r = runnerOn(w);
    await r.syncOnce();
    const key = w.pin()!.key;
    w.secrets(NEW);
    const r2 = runnerOn(w, NEW);
    await r2.syncOnce();
    await r2.syncOnce();
    expect(w.pin()!.key).toBe(key);
    expect((await tokenOnly(w, undefined, {}, NEW)).status).toBe(401);
  });

  it("refuse: a planned change of the token (RELAY_TOKEN_NEXT) never lifts the pin", async () => {
    const w = world(), NEXT = "next-relay-token-for-tests-98765";
    await runnerOn(w).syncOnce();
    const key = w.pin()!.key;
    w.secrets(T, NEXT);
    await runnerOn(w, NEXT).syncOnce();
    w.secrets(NEXT);
    expect((await tokenOnly(w, undefined, {}, NEXT)).status).toBe(401);
    await runnerOn(w, NEXT).syncOnce();
    expect(w.pin()!.key).toBe(key);
  });

  it("refuse: a pin that does not read takes no sync at all", async () => {
    const w = world(), r = runnerOn(w);
    await r.syncOnce();
    w.raw.prepare("UPDATE kv SET v = '{}' WHERE k = 'runner_key'").run();
    await expect(r.syncOnce()).rejects.toThrow(/401/);
    expect((await tokenOnly(w)).status).toBe(401);
  });

  it("a relay from before says nothing of keys: the runner syncs as before and drops nothing", async () => {
    const old = (async () => new Response(JSON.stringify({ need_state: false, inbox: [], hooks: [] }))) as unknown as typeof fetch;
    const r = new RelayRunner({ db: openDb(":memory:"), cfg: { url: URL_, origin: URL_, rpId: "relay.example", token: T }, now: () => clock, fetch: old, execute: async () => undefined, log: () => undefined, syncKey: keyFile() });
    await r.syncOnce();
    const key = stored().current.pkcs8;
    later(30);
    await r.syncOnce();
    expect(stored()).toMatchObject({ pinned: false, next: null, current: { pkcs8: key } });
  });

  it("refuse: a file inside the repository, readable by others, for another relay, or that is something else", async () => {
    expect(() => RunnerKeyFile.fromEnv({ root: ROOT, relay: URL_, env: { [RELAY_KEY_FILE_ENV]: join(ROOT, "relay.key") } })).toThrow(/inside the repository/);
    expect(() => RunnerKeyFile.fromEnv({ root: ROOT, relay: URL_, env: { [RELAY_KEY_FILE_ENV]: join(dir, "no", "relay.key") } })).toThrow(/no folder/);
    expect(() => keyFile({ [RELAY_KEY_DAYS_ENV]: "0" })).toThrow(/1 to 90/);
    await keyFile()!.forSync(clock);
    expect(() => keyFile({}, "https://other.example")).toThrow(/another relay/);
    chmodSync(file, 0o644);
    expect(() => keyFile()).toThrow(/readable by others/);
    writeFileSync(file, "something of the owner's"); chmodSync(file, 0o600);
    expect(() => keyFile()).toThrow(/not a relay key file/);
    expect(readFileSync(file, "utf8")).toBe("something of the owner's");
    expect(existsSync(join(ROOT, "relay.key"))).toBe(false);
  });
});
