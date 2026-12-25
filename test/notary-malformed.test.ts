// A malformed body never stops a notary (outside reading of 24 Dec 2026). A body that is `null`, of the wrong types, or
// that carries a key part no key exchange can use was read before it was checked: the throw left the HTTP server's promise
// unhandled, and Node ends the process on that. One unsigned request from anyone took a notary down, and with it the
// payments that need it. Every route answers 400 (404 where it has none) and the notary answers the next request.
// The server listens on the loopback only.
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { request, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as nk from "../notary/src/bankKey.js";
import { handler, notaryServer, type Answer } from "../notary/src/http.js";
import { loadOrCreateKeys } from "../notary/src/keys.js";
import { LINK_V, linkKemFromSeed, openLinkRequest } from "../notary/src/link.js";
import { PartnerStore } from "../notary/src/partner.js";
import { NotaryStore } from "../notary/src/store.js";
import { LINK_PATH, linkIdentityFromSeed, pinOf as linkPin, sealRequest } from "../src/notary/link.js";
import { pinOf } from "./support/notaryWorld.js";

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const dir = mkdtempSync(join(tmpdir(), "purser-notary-malformed-"));
const { keys } = loadOrCreateKeys(dir);
const deps = { keys, store: new NotaryStore(dir), now: () => new Date(), enrolDelayMs: 0 };
const kem = linkKemFromSeed(new Uint8Array(randomBytes(32)));
const purser = linkIdentityFromSeed(new Uint8Array(randomBytes(32)));
const purserPin = { ed25519: linkPin(purser).ed25519, ml_dsa_65: linkPin(purser).ml_dsa_65, key_id: purser.keyId };
const notaryPin = { ...pinOf(keys), kem_public_key: b64u(kem.publicKey) };
const limits = { perClientPerMinute: 10_000, totalPerMinute: 10_000 };
const link = { kem, purser: purserPin, required: false };
const bankKey = { kem: nk.loadOrCreateBankKeyKem(dir), store: new nk.BankKeyStore(dir) };

/** An encapsulation of the right length whose X25519 half is a point of low order (all zeros): the exchange itself throws. */
const lowOrder = b64u(new Uint8Array([...randomBytes(1088), ...new Uint8Array(32)]));
const outer = (o: Record<string, unknown>) => JSON.stringify({ v: LINK_V, kind: "request", to: kem.kid, enc: lowOrder, ct: b64u(randomBytes(64)), ...o });
const PLAIN = ["null", "[]", "1", "true", '"text"', "{}", "", "{", '{"company":null}', '{"v":{},"company":[],"terms":1,"terms_sha256":{},"request_id":[null],"assertions":"x","cosignatures":{},"nonce":1}', `${"[".repeat(20_000)}${"]".repeat(20_000)}`];
const SEALED = [...PLAIN, outer({}), outer({ to: 7 }), outer({ enc: null }), outer({ enc: ["a"] }), outer({ enc: "@@" }), outer({ ct: {} }), outer({ v: null })];
const ROUTES = ["/v1/notarize", "/v1/enrol", "/v1/bank-key/release", "/v1/partner/cosign", "/v1/partner/enrol"];

let server: Server, port = 0;
const post = (path: string, body: string) => new Promise<Answer>((resolve, reject) => {
  const req = request({ host: "127.0.0.1", port, method: "POST", path, headers: { "content-type": "application/json" }, timeout: 5_000 }, (res) => {
    let t = "";
    res.on("data", (d: Buffer) => (t += d.toString()));
    res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(t) as Record<string, unknown> }));
  });
  req.on("timeout", () => req.destroy(new Error("no answer: the request was dropped")));
  req.on("error", reject);
  req.end(body);
});
/** What Node would have ended the notary's process on. */
let fatal: unknown[] = [];
const note = (e: unknown) => { fatal.push(e); };
let others: NodeJS.UnhandledRejectionListener[] = [];

beforeAll(async () => {
  others = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  process.on("unhandledRejection", note);
  server = notaryServer(deps, { log: () => {}, limits, trustProxy: false, link, bankKey, relay: (_p, _m, path) => (path === "/healthz" ? Promise.reject(new Error("the link broke")) : Promise.resolve({ status: 200, body: { ok: true } })) });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  port = (server.address() as { port: number }).port;
});
afterAll(async () => {
  process.off("unhandledRejection", note);
  for (const l of others) process.on("unhandledRejection", l);
  await new Promise<void>((r) => server.close(() => r()));
});
afterEach(() => { fatal = []; });

describe("a malformed body is refused, and the notary stays up", () => {
  it("over HTTP: the sealed link's route answers 400 to each one, nothing is left unhandled, and the next request is served", async () => {
    for (const body of SEALED) {
      const a = await post(LINK_PATH, body);
      expect(a.status, body.slice(0, 80)).toBe(400);
      expect(a.body).toMatchObject({ ok: false });
    }
    await new Promise((r) => setTimeout(r, 20));
    expect(fatal).toEqual([]);
    expect(await post("/v1/notarize", "{}")).toMatchObject({ status: 400, body: { code: "bad_request" } });
  }, 60_000);

  it("a bad key part is said to be one: a point of low order opens nothing and is no key exchange", () => {
    const h = handler(deps, { log: () => {}, limits, link });
    expect(h("POST", LINK_PATH, outer({}), "x")).toMatchObject({ status: 400, body: { code: "link_malformed" } });
    expect(h("POST", LINK_PATH, "null", "x")).toMatchObject({ status: 400, body: { code: "link_malformed" } });
  });

  it("a reply key the answer cannot be sealed to is refused before the request inside is acted on, even signed by Purser", () => {
    const h = handler(deps, { log: () => {}, limits, link });
    const bad = { ...purser, kem: { ...purser.kem, publicKey: new Uint8Array(1216).fill(0xff) } };
    const { wire } = sealRequest(bad, notaryPin, "/v1/notarize", "{}");
    expect(h("POST", LINK_PATH, wire, "x")).toMatchObject({ status: 400, body: { code: "link_malformed" } });
    // The control: Purser's own reply key is answered.
    expect(h("POST", LINK_PATH, sealRequest(purser, notaryPin, "/v1/notarize", "{}").wire, "x")).toMatchObject({ status: 200 });
    expect(openLinkRequest("null", { kem, purser: purserPin, seen: new Map(), now: new Date() })).toMatchObject({ ok: false, code: "malformed" });
  });

  it("every other route answers 400 to each malformed body, for either role; a route of the other role 404", () => {
    const owner = handler(deps, { log: () => {}, limits, link, bankKey });
    const partner = handler(deps, { log: () => {}, limits, role: "partner", partners: new PartnerStore(mkdtempSync(join(tmpdir(), "purser-partner-"))) });
    for (const path of ROUTES) for (const body of PLAIN) {
      const mine = path.startsWith("/v1/partner/") ? partner : owner, other = mine === owner ? partner : owner;
      expect(mine("POST", path, body, "x").status, `${path} ${body.slice(0, 60)}`).toBe(400);
      expect(other("POST", path, body, "x").status, `${path} ${body.slice(0, 60)}`).toBe(404);
    }
  });

  it("a relay that breaks is answered 502, and the server goes on", async () => {
    const get = await new Promise<number>((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/peer/n2/healthz", timeout: 5_000 }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
      req.on("timeout", () => req.destroy(new Error("no answer: the request was dropped")));
      req.on("error", reject);
      req.end();
    });
    expect(get).toBe(502);
    expect(fatal).toEqual([]);
    expect((await post("/peer/n2/v1/notarize", "null")).status).toBe(200);
  }, 30_000);
});
