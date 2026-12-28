// The network between the runner, the relay, Purser Cloud and the bank's gateway, cut, slow and repeating (P09-029). The real
// runner, the real relay logic, the real Purser Cloud and the real gateway client over a wire that loses a request or an
// answer, never answers, delivers twice, or delivers long after the sender gave up. What must hold however it fails: an
// approved payment runs once; what arrives late takes nothing back; both sides agree once the wire is whole; a wire that
// never answers ends in an error, not in waiting; an invoice in the mail is not lost with a connection. No network.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { receiveEmail } from "../cloud/src/mail.js";
import { AirwallexAmbiguous } from "../src/airwallex/client.js";
import { gatewayApi, type GatewayPort } from "../src/airwallex/gateway.js";
import { apInvoices } from "../src/ap/store.js";
import type { Asker } from "../src/ap/read.js";
import { audit } from "../src/audit/log.js";
import { pullMail, pushToCloud } from "../src/cloudsync/client.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { createProposal } from "../src/policy/approvals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { viewKey } from "../src/relay/config.js";
import { RelayRunner } from "../src/relay/runner.js";
import { buildRelayState } from "../src/relay/state.js";
import { Relay } from "../worker/src/core.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud } from "./support/cloud.js";

type Fault = "ok" | "request lost" | "answer lost" | "twice" | "late";
const FAULTS: Fault[] = ["ok", "request lost", "answer lost", "twice", "late"];

/** A wire to `to`: `next` says what happens to the next request; what is late waits in `held` until it is let go. */
type Sent = { url: string; init?: RequestInit };
function wire(to: (url: string, init?: RequestInit) => Promise<Response>) {
  const held: Sent[] = [];
  const w = {
    next: (): Fault => "ok",
    held,
    async letGo(): Promise<void> { for (const r of held.splice(0)) await to(r.url, r.init); },
    fetch: (async (url: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const req = { url: String(url), ...(init ? { init } : {}) }, fault = w.next();
      if (fault === "request lost") throw new TypeError("fetch failed");
      if (fault === "late") { held.push(req); throw new TypeError("fetch failed"); }
      if (fault === "twice") await to(req.url, init);
      const res = await to(req.url, init);
      if (fault === "answer lost") throw new TypeError("terminated");
      return res;
    }) as typeof fetch,
  };
  return w;
}
/** Numbers that are the same on every run (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

describe("runner and relay", () => {
  const RP = "kit11.example.workers.dev", BASE = `https://${RP}`, TOKEN = "t".repeat(64), VIEW = { "x-kit11-view": viewKey(TOKEN) };
  const refund = (id: string): Terms => ({ schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: "2026-10-30T16:00:00Z", customer: "0x00000000000000000000000000000000000000c1", refunds: [{ sale_id: "7", payment_id: `refund-${id}`, to: "0x00000000000000000000000000000000000000c1", amount: "0.05" }], total: "0.05", reason: "wrong data" });

  async function world() {
    let clock = Date.parse("2026-10-30T14:00:00Z");
    const now = () => new Date(clock);
    const db = openDb(":memory:"), auth = new FakeAuthenticator();
    createProposal(db, { terms: refund("P-0001"), createdBy: "support" }, now());
    const rdb = new Database(":memory:");
    const relay = new Relay({ exec: (q, ...b) => { const st = rdb.prepare(q); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } }, { relayToken: TOKEN, now });
    const w = wire((u, i) => relay.fetch(new Request(u, i))), executed: string[] = [];
    const runner = new RelayRunner({ db, cfg: { url: BASE, origin: BASE, rpId: RP, token: TOKEN }, now, log: () => {}, fetch: w.fetch, execute: async (_d, id) => { executed.push(id); } });
    const get = async (path: string) => (await relay.fetch(new Request(`${BASE}${path}`, { headers: VIEW }))).json() as Promise<Record<string, unknown>>;
    const kv = (k: string) => (rdb.prepare("SELECT v FROM kv WHERE k = ?").get(k) as { v: string } | undefined)?.v ?? null;
    const post = (path: string, body: unknown) => relay.fetch(new Request(`${BASE}${path}`, { method: "POST", headers: { origin: BASE, "content-type": "application/json", ...VIEW }, body: JSON.stringify(body) }));
    // The CFO's key, enrolled as the phone does it, before the wire is touched.
    const { code } = openEnrolment(db, { rpId: RP, origin: BASE }, now());
    await runner.syncOnce();
    const { challenge } = (await (await post("/api/enrol/options", { code })).json()) as { challenge: string };
    expect((await post("/api/enrol", { code, credential: auth.register({ challenge, origin: BASE, rpId: RP }) })).status).toBe(202);
    await runner.syncOnce();
    confirmPasskey(db, fingerprintOf(auth.spkiSha256), now());
    await runner.syncOnce();
    let counter = 0;
    return {
      db, relay, runner, wire: w, executed, get, kv,
      tick: (ms = 2_000) => { clock += ms; },
      sync: () => runner.syncOnce().then(() => true, () => false),
      async approve(id: string): Promise<string | null> {
        const p = ((await get("/api/approvals")) as { proposals?: { proposal_id: string; terms_sha256: string }[] }).proposals?.find((x) => x.proposal_id === id);
        if (!p) return null;
        const credential = auth.sign({ challenge: challengeFor(p.terms_sha256), origin: BASE, rpId: RP, counter: ++counter });
        const res = await post("/api/assertions", { proposal_id: id, terms_sha256: p.terms_sha256, credential });
        return res.status === 202 ? String(((await res.json()) as { ticket: string }).ticket) : null;
      },
    };
  }

  it("however the syncs fail (25 runs), the approved payment runs once, the phone hears it, and both sides agree in the end", async () => {
    for (let seed = 1; seed <= 25; seed++) {
      const w = await world(), rnd = seeded(seed);
      await w.sync();
      const ticket = await w.approve("P-0001");
      expect(ticket, `seed ${seed}`).toBeTruthy();
      w.wire.next = () => FAULTS[Math.floor(rnd() * FAULTS.length)]!;
      for (let i = 0; i < 12; i++) {
        w.tick();
        await w.sync();
        await w.runner.idle();
        if (rnd() < 0.3) audit(w.db, "system", "test.note", null, { i }, new Date(Date.parse("2026-10-30T14:00:00Z") + i));
        if (rnd() < 0.3) await w.wire.letGo();
      }
      w.wire.next = () => "ok";
      for (let i = 0; i < 3; i++) { w.tick(); await w.sync(); await w.runner.idle(); }
      const agreed = w.kv("state_hash");
      // And what was still on its way arrives after all.
      await w.wire.letGo();
      expect(w.executed, `seed ${seed}`).toEqual(["P-0001"]);
      expect(await w.get(`/api/tickets/${ticket!}`), `seed ${seed}`).toMatchObject({ status: "executed" });
      expect(w.kv("state_hash"), `seed ${seed}`).toBe(agreed);
      expect(((await w.get("/api/approvals")) as { proposals: unknown[] }).proposals, `seed ${seed}`).toHaveLength(buildRelayState(w.db, { rpId: RP, relayToken: TOKEN }, new Date("2026-10-30T14:10:00Z")).approvals.proposals.length);
    }
  }, 120_000);

  it("a sync held up on the way does not put an older state back once the runner is gone, nor say the runner is there", async () => {
    const w = await world();
    await w.sync();
    w.db.prepare("UPDATE passkeys SET label = 'old phone'").run();
    audit(w.db, "human", "test.before", null, {});
    w.wire.next = () => "late";
    w.tick();
    expect(await w.sync()).toBe(false);
    // Meanwhile the ledger goes on: the key is another one, and the relay is told.
    w.db.prepare("UPDATE passkeys SET label = 'new phone'").run();
    audit(w.db, "human", "test.after", null, {});
    w.wire.next = () => "ok";
    w.tick();
    expect(await w.sync()).toBe(true);
    const before = w.kv("state_hash"), seen = w.kv("synced_at");
    w.tick(60_000);
    await w.wire.letGo();
    expect(w.kv("state_hash")).toBe(before);
    expect(w.kv("synced_at")).toBe(seen);
    expect(JSON.stringify(await w.get("/api/approvals"))).toContain("new phone");
    expect(JSON.stringify(await w.get("/api/approvals"))).not.toContain("old phone");
  });

  it("a runner whose clock was set back goes on: its ledger went on, so its state counts", async () => {
    const w = await world();
    w.tick(120_000);
    await w.sync();
    w.tick(-120_000);
    audit(w.db, "human", "test.later", null, { n: 1 });
    expect(await w.sync()).toBe(true);
    const ids = ((await w.get("/api/approvals")) as { ledger_seq: number }).ledger_seq;
    expect(ids).toBe(buildRelayState(w.db, { rpId: RP, relayToken: TOKEN }, new Date("2026-10-30T14:00:00Z")).approvals.ledger_seq);
  });

  it("an earlier verdict that arrives after the last one does not take it back", async () => {
    const w = await world();
    await w.sync();
    const ticket = await w.approve("P-0001");
    w.tick(); await w.sync(); await w.runner.idle(); w.tick(); await w.sync();
    expect(await w.get(`/api/tickets/${ticket!}`)).toMatchObject({ status: "executed" });
    const { signRelayRequest, RELAY_SIG_HEADER } = await import("../worker/src/relaySig.js");
    const body = JSON.stringify({ state_hash: "x", acks: [{ ticket, status: "pending", message: "P-0001 waits" }] });
    const at = Date.parse("2026-10-30T14:00:01Z");
    const send = async (header: string) => w.relay.fetch(new Request(`${BASE}/api/runner/sync`, { method: "POST", headers: { [RELAY_SIG_HEADER]: header, "content-type": "application/json" }, body }));
    const header = await signRelayRequest(TOKEN, "POST", "/api/runner/sync", body, at);
    expect((await send(header)).status).toBe(200);
    expect(await w.get(`/api/tickets/${ticket!}`)).toMatchObject({ status: "executed", message: "P-0001 executed" });
    // The same bytes once more are a replay.
    expect((await send(header)).status).toBe(401);
  });

});

describe("runner and Purser Cloud", () => {
  const NOW = new Date("2026-11-08T12:00:00Z"), DOMAIN = "in.purser.test";
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let c: TestCloud, db: DB, dir: string, tenant: { id: string; key: string };
  beforeEach(async () => { c = testCloud(); db = openDb(":memory:"); dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "partition-")); tenant = await c.tenant("northwind"); });
  afterEach(() => { c.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
  const cloudWire = () => wire((u, i) => c.fetch(u, i));
  const rows = async (t: string) => (await c.env.sql.first<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t} WHERE tenant_id = ?`, [tenant.id]))!.n;
  const letter = async () => {
    const pdf = Buffer.from(await pdfOf(EN)).toString("base64").replace(/(.{76})/g, "$1\r\n");
    return new TextEncoder().encode(`From: billing@bergtex.example\r\nTo: northwind@${DOMAIN}\r\nSubject: Invoice\r\nMIME-Version: 1.0\r\nAuthentication-Results: mx.cloudflare.net; dkim=pass header.d=bergtex.example; spf=pass smtp.mailfrom=bergtex.example; dmarc=pass header.from=bergtex.example\r\nContent-Type: multipart/mixed; boundary="b"\r\n\r\n--b\r\nContent-Type: text/plain\r\n\r\nHello\r\n--b\r\nContent-Type: application/pdf; name="invoice.pdf"\r\nContent-Disposition: attachment; filename="invoice.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${pdf}\r\n--b--\r\n`);
  };
  const mailIn = async () => { const raw = await letter(); expect(await receiveEmail(c.env.sql, c.env.blobs, { from: "billing@bergtex.example", to: `northwind@${DOMAIN}`, raw, rawSize: raw.length, setReject: (w) => { throw new Error(w); } }, { domain: DOMAIN, now: NOW })).toMatchObject({ queued: true }); };

  it("pushes that fail in every way (12 runs) leave the books once, and one held up on the way changes nothing after newer ones", async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const rnd = seeded(seed), w = cloudWire(), t = { url: "https://cloud.test", key: tenant.key, fetch: w.fetch };
      w.next = () => FAULTS[Math.floor(rnd() * FAULTS.length)]!;
      for (let i = 0; i < 4; i++) {
        audit(db, "human", "test.note", `s${seed}`, { i }, new Date(NOW.getTime() + seed * 1000 + i));
        await pushToCloud(db, t, new Date(NOW.getTime() + seed * 1000 + i)).catch(() => undefined);
      }
      w.next = () => "ok";
      await pushToCloud(db, t, new Date(NOW.getTime() + seed * 1000 + 500));
      const n = (db.prepare("SELECT COUNT(*) AS n FROM audit_log").get() as { n: number }).n;
      expect(await rows("audit_rows"), `seed ${seed}`).toBe(n);
      await w.letGo();
      expect(await rows("audit_rows"), `seed ${seed}`).toBe(n);
      const last = await c.env.sql.first<{ row_hash: string }>("SELECT row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1", [tenant.id]);
      expect(last).toEqual(db.prepare("SELECT row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").get());
    }
  }, 120_000);

  it("a Purser Cloud that takes the request and never answers ends in an error, within the time given", async () => {
    const never = ((_u: string, init?: RequestInit) => new Promise((_ok, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason as Error)))) as unknown as typeof fetch;
    const t = { url: "https://cloud.test", key: tenant.key, fetch: never, timeoutMs: 50 };
    await expect(pushToCloud(db, t, NOW)).rejects.toThrow(/timeout/i);
    await expect(pullMail(db, { dir, reader: parserOnly }, t)).rejects.toThrow(/timeout/i);
  });

  it("a Purser Cloud with no room for a file still gets the runner's health and is asked for the account binding; the push says why it failed", async () => {
    const asked: string[] = [];
    const full = (status: number, code = "storage_full") => (async (u: string) => {
      const path = new URL(u).pathname;
      asked.push(path);
      if (path === "/v1/sync/state") return Response.json({ audit: { seq: 0, hash: null }, ledger: { entry_id: 0, hash: null }, documents: [] });
      return path === "/v1/sync" ? Response.json({ error: "no room", code }, { status }) : Response.json({});
    }) as unknown as typeof fetch;
    for (const status of [413, 503]) {
      asked.length = 0;
      await expect(pushToCloud(db, { url: "https://cloud.test", key: tenant.key, fetch: full(status) }, NOW)).rejects.toThrow(new RegExp(`${status} no room`));
      expect(asked, String(status)).toEqual(["/v1/sync/state", "/v1/sync", "/v1/health/report"]);
    }
    // Any other refusal of a push still ends it there.
    asked.length = 0;
    await expect(pushToCloud(db, { url: "https://cloud.test", key: tenant.key, fetch: full(503, "error") }, NOW)).rejects.toThrow(/503/);
    expect(asked).toEqual(["/v1/sync/state", "/v1/sync"]);
  });

  it("a big push has time for its bytes on a slow line, beside the time for the answer", async () => {
    const waits: number[] = [], real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => { waits.push(ms); return real(ms); };
    try {
      audit(db, "human", "test.big", null, { x: "y".repeat(500_000) }, NOW);
      const w = cloudWire();
      await pushToCloud(db, { url: "https://cloud.test", key: tenant.key, fetch: w.fetch }, NOW);
    } finally { AbortSignal.timeout = real; }
    expect(waits[0]).toBe(120_000);
    expect(Math.max(...waits)).toBeGreaterThanOrEqual(130_000);
  });

  it("a big mail has time for its bytes on a slow line too: the list says how big it is", async () => {
    await mailIn();
    await c.env.sql.run("UPDATE inbound_mail SET size = ? WHERE tenant_id = ?", [25 * 1024 ** 2, tenant.id]);
    const waits: number[] = [], real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => { waits.push(ms); return real(ms); };
    try {
      expect(await pullMail(db, { dir, reader: parserOnly, now: () => NOW }, { url: "https://cloud.test", key: tenant.key, fetch: cloudWire().fetch })).toMatchObject([{ status: "done" }]);
    } finally { AbortSignal.timeout = real; }
    // The list, the message, its "done": 25 MB at 50 kB/s is nearly nine minutes, and only the message gets them.
    expect(waits[0]).toBe(120_000);
    expect(waits[1]).toBeGreaterThanOrEqual(120_000 + 500_000);
    expect(waits[2]).toBeLessThan(130_000);
  }, 60_000);

  it("a mail whose download breaks half way, or arrives cut short, stays in the queue and is filed the next time, once", async () => {
    await mailIn();
    let how: "breaks" | "cut" | "ok" = "breaks";
    const fetchIt = async (url: string, init?: RequestInit): Promise<Response> => {
      const res = await c.fetch(url, init);
      if (!url.endsWith("/raw") || how === "ok") return res;
      const all = new Uint8Array(await res.arrayBuffer()), half = all.slice(0, all.length >> 1);
      if (how === "cut") return new Response(half);
      return new Response(new ReadableStream({ start(s) { s.enqueue(half); s.error(new TypeError("terminated")); } }));
    };
    const pull = () => pullMail(db, { dir, reader: parserOnly, now: () => NOW }, { url: "https://cloud.test", key: tenant.key, fetch: fetchIt });
    const status = async () => (await c.env.sql.first<{ status: string }>("SELECT status FROM inbound_mail WHERE tenant_id = ?", [tenant.id]))!.status;
    for (how of ["breaks", "cut"] as const) {
      expect(await pull(), how).toEqual([]);
      expect(await status(), how).toBe("queued");
      expect(apInvoices(db), how).toEqual([]);
    }
    how = "ok";
    expect(await pull()).toMatchObject([{ status: "done", note: "1 attachment(s) filed" }]);
    expect(await status()).toBe("done");
    expect(apInvoices(db)).toHaveLength(1);
  }, 60_000);

  it("a mail filed here whose 'done' never arrived is taken again and files nothing twice", async () => {
    await mailIn();
    const w = cloudWire(), t = { url: "https://cloud.test", key: tenant.key, fetch: ((u: string, i?: RequestInit) => { w.next = () => (u.endsWith("/done") && lose ? "request lost" : "ok"); return w.fetch(u, i); }) as typeof fetch };
    let lose = true;
    await expect(pullMail(db, { dir, reader: parserOnly, now: () => NOW }, t)).rejects.toThrow(/fetch failed/);
    expect(apInvoices(db)).toHaveLength(1);
    lose = false;
    expect(await pullMail(db, { dir, reader: parserOnly, now: () => NOW }, t)).toMatchObject([{ status: "done" }]);
    expect(apInvoices(db)).toHaveLength(1);
  }, 60_000);
});

describe("Purser Cloud and the bank's gateway", () => {
  const never: GatewayPort = { call: () => new Promise(() => undefined) };
  it("no answer in time is an ambiguous payment, looked up by its request id and never sent blind again; a read is an error", async () => {
    let calls = 0;
    const api = gatewayApi({ call: (r) => { calls++; return never.call(r); } }, undefined, undefined, 30);
    const e = await api.call("POST", "/transfers/create", { request_id: "r-1234567890", metadata: { approval_sha256: "a".repeat(64) } }).then(() => null, (x: unknown) => x);
    expect(e).toBeInstanceOf(AirwallexAmbiguous);
    expect(calls).toBe(1);
    const read = await api.call("GET", "/balances/current").then(() => null, (x: unknown) => x);
    expect(read).toBeInstanceOf(Error);
    expect(read).not.toBeInstanceOf(AirwallexAmbiguous);
  });
  it("an answer in time is the answer, and one that comes too late is not taken for the next call's", async () => {
    let first = true;
    const api = gatewayApi({ call: (r) => new Promise((ok) => { const n = first ? "first" : "second"; const ms = first ? 60 : 1; first = false; setTimeout(() => ok({ ok: true, status: 200, json: { n, path: r.path } } as never), ms); }) }, undefined, undefined, 25);
    await expect(api.call("GET", "/balances/current")).rejects.toThrow(/did not answer/);
    expect(await api.call("GET", "/balances/current")).toMatchObject({ n: "second" });
  });
});
