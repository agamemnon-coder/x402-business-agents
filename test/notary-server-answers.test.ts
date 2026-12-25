// The notary's HTTP server answers every request and stays up (notary/src/http.ts notaryServer, notary/src/link.ts).
// Breaks if a body that is JSON but not an object, an encapsulation X-Wing does not take, or an error anywhere in
// handling a request (its own or a relayed one) leaves the caller without an answer or becomes an unhandled rejection,
// which ends the process; if such an answer tells what went wrong inside; or if an honest sealed request stops being
// answered. The server listens on 127.0.0.1 only.
import { randomBytes } from "node:crypto";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { Writable } from "node:stream";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LINK_PATH, LinkError, linkIdentityFromSeed, openResponse, pinOf as linkPin, sealRequest, type LinkPin } from "../src/notary/link.js";
import { parseCanonical } from "../notary/src/canonical.js";
import { jsonLog, notaryServer, type Answer, type Log, type Relay } from "../notary/src/http.js";
import { loadOrCreateKeys } from "../notary/src/keys.js";
import { LINK_V, linkKemFromSeed, openLinkRequest } from "../notary/src/link.js";
import type { NotaryDeps } from "../notary/src/notarize.js";
import { NotaryStore } from "../notary/src/store.js";
import { pinOf } from "./support/notaryWorld.js";

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const servers: Server[] = [];
let rejections: unknown[] = [];
let before: NodeJS.UnhandledRejectionListener[] = [];
const record = (e: unknown) => { rejections.push(e); };
// An unhandled rejection ends the notary's process: here it is counted instead (the runner's own listener is set aside).
beforeEach(() => { rejections = []; before = process.listeners("unhandledRejection"); process.removeAllListeners("unhandledRejection"); process.on("unhandledRejection", record); });
afterEach(async () => {
  for (const s of servers.splice(0)) { s.closeAllConnections(); await new Promise<void>((r) => { s.close(() => r()); }); }
  process.removeAllListeners("unhandledRejection");
  for (const l of before) process.on("unhandledRejection", l);
});

async function world(o: { relay?: Relay; now?: () => Date; log?: Log } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "purser-notary-answers-"));
  const { keys } = loadOrCreateKeys(dir);
  const deps: NotaryDeps = { keys, store: new NotaryStore(dir), now: o.now ?? (() => new Date()), enrolDelayMs: 0 };
  const purser = linkIdentityFromSeed(new Uint8Array(randomBytes(32)));
  const kem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
  const logs: Record<string, unknown>[] = [];
  const pinned = { ed25519: linkPin(purser).ed25519, ml_dsa_65: linkPin(purser).ml_dsa_65, key_id: purser.keyId };
  const server = notaryServer(deps, { log: o.log ?? ((l) => { logs.push(l); }), trustProxy: false, relay: o.relay, link: { kem, purser: pinned, required: true } });
  servers.push(server);
  await new Promise<void>((r) => { server.listen(0, "127.0.0.1", () => r()); });
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const post = async (path: string, body: string) => {
    const r = await fetch(url + path, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(3_000) });
    return { status: r.status, text: await r.text() };
  };
  const alive = async () => (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(3_000) })).status;
  const health = async () => (await fetch(`${url}/healthz`, { signal: AbortSignal.timeout(3_000) })).text();
  const pin: LinkPin = { ...pinOf(keys), kem_public_key: b64u(kem.publicKey) };
  return { post, alive, health, purser, pin, kem, pinned, logs };
}

/** An envelope to this notary whose encapsulation has the right length and an X25519 part of all zeros. */
const zeroPoint = (kid: string) => JSON.stringify({ v: LINK_V, kind: "request", to: kid, enc: b64u(new Uint8Array(1120)), ct: "AAAA" });

describe("the link route refuses what is not a sealed request", () => {
  it.each(["null", "1", "\"x\"", "[]", "true"])("a body that is JSON but not an envelope (%s): 400, and the server stays up", async (body) => {
    const w = await world();
    const r = await w.post(LINK_PATH, body);
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, code: "link_malformed" });
    expect(await w.alive()).toBe(200);
    expect(rejections).toEqual([]);
  });

  it("an encapsulation X-Wing does not take: 400, and the server stays up", async () => {
    const w = await world();
    const r = await w.post(LINK_PATH, zeroPoint(w.kem.kid));
    expect(r.status).toBe(400);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, code: "link_malformed" });
    expect(await w.alive()).toBe(200);
    expect(rejections).toEqual([]);
  });

  it("openLinkRequest answers a refusal for each and never throws", async () => {
    const w = await world();
    for (const wire of ["", "null", "[]", "0", "{}", zeroPoint(w.kem.kid)]) {
      expect(openLinkRequest(wire, { kem: w.kem, purser: w.pinned, seen: new Map(), now: new Date() })).toMatchObject({ ok: false, code: "malformed" });
    }
  });
});

describe("Purser's side of the link", () => {
  it("an answer whose encapsulation X-Wing does not take is refused as a malformed one", async () => {
    const w = await world();
    const { pending } = sealRequest(w.purser, w.pin, "/v1/notarize", "{}");
    const answer = JSON.stringify({ ...JSON.parse(zeroPoint(w.purser.kem.kid)) as Record<string, unknown>, kind: "response" });
    let e: unknown;
    try { openResponse(w.purser, w.pin, answer, pending, new Map()); } catch (x) { e = x; }
    expect(e).toBeInstanceOf(LinkError);
    expect((e as LinkError).code).toBe("malformed");
  });
});

describe("an error while handling a request", () => {
  it("in the notary's own handling: 500 without the error's words, logged, and the server stays up", async () => {
    let broken = false;
    const w = await world({ now: () => { if (broken) { broken = false; throw new Error("inner detail 4711"); } return new Date(); } });
    broken = true;
    const r = await w.post("/v1/notarize", "{}");
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, code: "notary_error" });
    expect(r.text).not.toContain("4711");
    expect(w.logs.some((l) => l.level === "error" && l.status === 500)).toBe(true);
    expect(await w.alive()).toBe(200);
    expect(rejections).toEqual([]);
  });

  it.each<[string, Relay]>([
    ["rejects", () => Promise.reject(new Error("inner detail 4711"))],
    ["throws", () => { throw new Error("inner detail 4711"); }],
    ["answers with a status HTTP does not have", () => Promise.resolve({ status: 9999, body: {} } as Answer)],
  ])("a relay that %s: an error without its words, and the server stays up", async (name, relay) => {
    const w = await world({ relay });
    const r = await w.post("/peer/n2/v1/notarize", "{}");
    const own = name.startsWith("answers");
    expect(r.status).toBe(own ? 500 : 502);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, code: own ? "notary_error" : "relay_error" });
    expect(r.text).not.toContain("4711");
    expect(await w.alive()).toBe(200);
    expect(rejections).toEqual([]);
  });

  it("a log that fails: still an answer, and the server stays up", async () => {
    const w = await world({ log: () => { throw new Error("disk full"); } });
    expect((await w.post(LINK_PATH, "{}")).status).toBe(500);
    expect(await w.alive()).toBe(200);
    expect(rejections).toEqual([]);
  });

  it("the service's own log keeps the process up when its output is gone (a closed pipe, a full disk)", async () => {
    const lines: string[] = [];
    let gone = false;
    const out = new Writable({ write(chunk: Buffer, _e, done) { if (gone) done(new Error("EPIPE")); else { lines.push(chunk.toString()); done(); } } });
    const log = jsonLog(out);
    log({ a: 1 });
    expect(lines).toEqual(["{\"a\":1}\n"]);
    gone = true;
    expect(() => { log({ a: 2 }); log({ a: 3 }); }).not.toThrow();
    await new Promise((r) => setTimeout(r, 20)); // the stream reports its error later, as an event: without a listener it would fail this run
    expect(() => log({ a: 4 })).not.toThrow();
  });

  it("/healthz says that the log was lost, nothing about why, and nothing of it while the log works", async () => {
    let gone = false;
    const w = await world({ log: jsonLog(new Writable({ write(_c, _e, done) { done(gone ? new Error("ENOSPC inner detail 4711") : null); } })) });
    const health = async () => { await w.post("/v1/keys", "{}"); return w.health(); };
    const well = JSON.parse(await health()) as Record<string, unknown>;
    expect(well).toMatchObject({ ok: true });
    expect(well).not.toHaveProperty("log");
    gone = true;
    await health(); // a line that fails
    const text = await health();
    expect(JSON.parse(text)).toEqual({ ...well, log: "lost" });
    expect(text).not.toMatch(/ENOSPC|4711/);
  });

  it("terms nested past what the notary can walk are refused in its own words", async () => {
    const n = 5_000, deep = `${'{"a":'.repeat(n)}"x"${"}".repeat(n)}`;
    let m = "";
    try { parseCanonical(deep, "the terms"); } catch (e) { m = (e as Error).message; }
    expect(m).toBe("the terms is nested too deeply");
    expect(parseCanonical('{"a":{"b":"c"}}', "the terms")).toEqual({ a: { b: "c" } });
  });

  it("a body over the limit is still 413, on the notary's own route and on the relay's", async () => {
    const w = await world({ relay: () => Promise.resolve({ status: 200, body: { ok: true } }) });
    const big = JSON.stringify({ x: "a".repeat(300 * 1024) });
    expect((await w.post(LINK_PATH, big)).status).toBe(413);
    expect((await w.post("/peer/n2/v1/notarize", big)).status).toBe(413);
  });
});

describe("the honest use", () => {
  it("a sealed request is opened and answered sealed, also after refused ones; a relayed answer passes as it is", async () => {
    const w = await world({ relay: () => Promise.resolve({ status: 202, body: { ok: true, from: "n2" } }) });
    await w.post(LINK_PATH, "null");
    await w.post(LINK_PATH, zeroPoint(w.kem.kid));
    const { wire, pending } = sealRequest(w.purser, w.pin, "/v1/notarize", "{}");
    const r = await w.post(LINK_PATH, wire);
    expect(r.status).toBe(200);
    const a = openResponse(w.purser, w.pin, r.text, pending, new Map());
    expect(a.status).toBe(400); // the notary's own answer to empty terms, sealed
    expect(JSON.parse(a.body)).toMatchObject({ ok: false });
    expect(await w.post("/peer/n2/v1/notarize", "{}")).toEqual({ status: 202, text: "{\"ok\":true,\"from\":\"n2\"}" });
  });
});
