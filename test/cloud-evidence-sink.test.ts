// The company's external evidence sink (cloud/src/evidenceSink.ts, 30 Nov). A stand-in S3 bucket answers here (no
// network): it checks each request's AWS Signature V4 with its own implementation (node:crypto), keeps objects
// write-once (If-None-Match: *, 412 on an existing key, no DELETE), and checks the checksum the request names.
// It holds: only a signed-in owner with a fresh passkey assertion sets or removes the sink, and every owner is told; a new
// sink writes nothing before its wait ends unless a second owner confirms it; the bucket's secret is kept sealed and
// never answered; every security event and every engine checkpoint becomes one object, content-addressed, signed
// (HMAC-SHA256 under the sink's signing secret), chained by `prev`, never overwritten, sent again with the same bytes
// after a failure; a daily heartbeat; and the signed webhook gets the same security events as security.events.
// Test values only: made-up keys, the AWS documentation's example credentials.
import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { evidenceValid, forwardAllEvidence, forwardEvidence, queueEvidence, s3Path, sigV4, type EvidenceObject } from "../cloud/src/evidenceSink.js";
import { companyCheckpoints } from "../cloud/src/engine/checkpoints.js";
import { isSealed } from "../cloud/src/sealedFields.js";
import { exportTenant } from "../cloud/src/privacy.js";
import { parseCheckpoint, signatureValid, type Checkpoint } from "../src/audit/checkpoint.js";
import { resetCheckpointMemory } from "../src/audit/checkpointer.js";
import { openDb } from "../src/db/open.js";
import { addPerson, signIn, testCloud, type TestCloud, type TestTenant, stepUpHeaders } from "./support/cloud.js";

const ENDPOINT = "https://s3.eu-central-1.example-storage.com";
const BUCKET = "acme-purser-evidence";
const AKID = "AKIDEXAMPLEPUTONLY01";
const SECRET = "test-only-secret-access-key-0123456789abcdef";
const HOOK = "https://hooks.example/purser";
const sinkBody = { endpoint: ENDPOINT, bucket: BUCKET, region: "eu-central-1", prefix: "purser", access_key_id: AKID, secret_access_key: SECRET };

/** A write-once S3 bucket that checks SigV4 on its own (node:crypto), as S3 does. */
class FakeBucket {
  objects = new Map<string, string>();
  requests: { method: string; url: string; status: number }[] = [];
  /** The next answers, in order, before the bucket's own: a status, or "store-then-500" (written, the answer lost). */
  script: (number | "store-then-500")[] = [];
  constructor(private readonly secret: string, private readonly region: string) {}
  private sign(method: string, path: string, h: Record<string, string>, signed: string[]): string {
    const canon = [method, path, "", ...signed.map((n) => `${n}:${h[n]!.trim()}`), "", signed.join(";"), h["x-amz-content-sha256"]].join("\n");
    const date = h["x-amz-date"]!;
    const scope = `${date.slice(0, 8)}/${this.region}/s3/aws4_request`;
    const sts = ["AWS4-HMAC-SHA256", date, scope, createHash("sha256").update(canon).digest("hex")].join("\n");
    let k: Buffer = createHmac("sha256", `AWS4${this.secret}`).update(date.slice(0, 8)).digest();
    for (const p of [this.region, "s3", "aws4_request"]) k = createHmac("sha256", k).update(p).digest();
    return createHmac("sha256", k).update(sts).digest("hex");
  }
  handle(url: string, init: RequestInit): Response {
    const u = new URL(url);
    const h: Record<string, string> = { host: u.host };
    for (const [k, v] of Object.entries(init.headers as Record<string, string>)) h[k.toLowerCase()] = v;
    const body = String(init.body ?? "");
    const answer = (status: number) => { this.requests.push({ method: init.method ?? "GET", url, status }); return new Response("", { status }); };
    if (init.method !== "PUT") return answer(405);
    const auth = /^AWS4-HMAC-SHA256 Credential=([^/]+)\/\d{8}\/[^/]+\/s3\/aws4_request, SignedHeaders=([a-z0-9;-]+), Signature=([0-9a-f]{64})$/.exec(h.authorization ?? "");
    if (!auth || auth[1] !== AKID) return answer(403);
    const signed = auth[2]!.split(";");
    if (!signed.includes("host") || !signed.includes("if-none-match") || !signed.includes("x-amz-content-sha256")) return answer(403);
    if (this.sign("PUT", u.pathname, h, signed) !== auth[3]) return answer(403);
    const sha = createHash("sha256").update(body).digest();
    if (h["x-amz-content-sha256"] !== sha.toString("hex") || h["x-amz-checksum-sha256"] !== sha.toString("base64")) return answer(400);
    const next = this.script.shift();
    if (typeof next === "number") return answer(next);
    if (h["if-none-match"] !== "*") return answer(400);
    if (this.objects.has(u.pathname)) return answer(412);
    this.objects.set(u.pathname, body);
    return answer(next === "store-then-500" ? 500 : 200);
  }
  list(): EvidenceObject[] { return [...this.objects.values()].map((t) => JSON.parse(t) as EvidenceObject).sort((a, b) => a.seq - b.seq); }
}

let c: TestCloud, t: TestTenant, bucket: FakeBucket, hook: { body: string; signature: string }[];
beforeEach(async () => {
  c = testCloud();
  c.env.retryDelayMs = 0;
  t = await c.tenant("acme");
  bucket = new FakeBucket(SECRET, "eu-central-1");
  hook = [];
  c.env.outbound = async (url, init) => {
    if (new URL(url).origin === new URL(ENDPOINT).origin) return bucket.handle(url, init);
    if (url === HOOK) hook.push({ body: String(init.body), signature: (init.headers as Record<string, string>)["x-purser-signature"] ?? "" });
    return new Response("{}", { status: 200 });
  };
});
afterEach(() => { c.close(); resetCheckpointMemory(); });

const up = () => stepUpHeaders(c, t.session, t.ownerPasskey);
const setSink = async (body: Record<string, unknown> = sinkBody) => c.req("POST", "/v1/evidence-sink", { key: t.session, headers: await up(), body });
const forward = () => forwardEvidence({ sql: c.env.sql, out: c.env.outbound, now: c.clock.now, retryDelayMs: 0 }, t.id);
const events = async (kind: string) => c.env.sql.all<{ detail_json: string }>("SELECT detail_json FROM security_events WHERE tenant_id = ? AND kind = ?", [t.id, kind]);
const securityEventCount = async () => (await c.env.sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ?", [t.id]))!.n;

describe("AWS Signature V4", () => {
  it("signs AWS's own documented example (S3, PUT Object, examplebucket, 24 May 2013) to its published signature", async () => {
    const payload = "Welcome to Amazon S3.";
    const sha = createHash("sha256").update(payload).digest("hex");
    expect(sha).toBe("44ce7dd67c959e0d3524ffac1771dfbba87d2b6b4b4e99e42034a8b803f8b072");
    const auth = await sigV4({ method: "PUT", path: s3Path("/test$file.text"), payloadSha256: sha, accessKeyId: "AKIAIOSFODNN7EXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY", region: "us-east-1", amzDate: "20130524T000000Z",
      headers: { host: "examplebucket.s3.amazonaws.com", date: "Fri, 24 May 2013 00:00:00 GMT", "x-amz-date": "20130524T000000Z", "x-amz-storage-class": "REDUCED_REDUNDANCY", "x-amz-content-sha256": sha } });
    expect(auth).toBe("AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=date;host;x-amz-content-sha256;x-amz-date;x-amz-storage-class, Signature=98ad721746da40c64f1a55b78f14c238d841ea1380cd77a1b5971af0ece108bd");
  });
});

describe("setting the sink is an owner's act", () => {
  it("a key is refused, a session needs a fresh passkey assertion, and the owner gets the signing secret once; the bucket's secret is sealed and never answered", async () => {
    expect((await c.req("POST", "/v1/evidence-sink", { key: t.key, body: sinkBody })).status).toBe(403);
    expect((await c.req("POST", "/v1/evidence-sink", { key: t.session, body: sinkBody })).json.code).toBe("step_up_required");
    const r = await setSink();
    expect(r.status).toBe(200);
    expect(r.json).toMatchObject({ endpoint: ENDPOINT, bucket: BUCKET, prefix: "purser/", signing_secret: expect.stringMatching(/^evsec_/) });
    const got = await c.req("GET", "/v1/evidence-sink", { key: t.key });
    expect(got.json.sink).toMatchObject({ bucket: BUCKET, access_key_id: `…${AKID.slice(-4)}`, objects_written: 0 });
    expect(JSON.stringify(got.json)).not.toContain(SECRET);
    expect(JSON.stringify(got.json)).not.toContain(r.json.signing_secret as string);
    const row = await c.env.sql.first<{ credential: string }>("SELECT credential FROM evidence_sinks WHERE tenant_id = ?", [t.id]);
    expect(isSealed(row!.credential)).toBe(true);
    expect(JSON.stringify(await exportTenant(c.env.sql, t.id))).not.toContain(row!.credential);
    expect((await events("evidence_sink.set")).length).toBe(1);
  });

  it("refuses an endpoint that is not a public https origin", async () => {
    for (const endpoint of ["http://s3.example.com", "https://127.0.0.1", "https://minio.local", "https://s3.example.com/bucket"]) expect((await setSink({ ...sinkBody, endpoint })).status, endpoint).toBe(400);
  });

  it("a new sink writes nothing before its wait ends, unless a second owner confirms it; every owner is told", async () => {
    c.env.targetActivationHours = 24;
    const b = await addPerson(c, "acme", t.session, "owner", "Bea");
    // An owner for more than a day: only then is she a second one (test/cloud-who-hears.test.ts holds the refusals).
    c.clock.now = new Date("2026-11-09T13:00:00.000Z");
    t.session = await signIn(c, "acme", t.ownerPasskey); b.session = await signIn(c, "acme", b.passkey);
    expect((await setSink()).json.active_from).toBe("2026-11-10T13:00:00.000Z");
    expect(JSON.parse((await events("evidence_sink.set"))[0]!.detail_json).owners_told.split(" ").sort()).toEqual([t.owner, b.id].sort());
    expect((await forward()).sink.status).toBe("pending");
    expect(bucket.objects.size).toBe(0);
    expect((await c.req("POST", "/v1/alerts/pending/evidence.main/confirm", { key: t.session, headers: await up() })).status).toBe(409);
    const ok = await c.req("POST", "/v1/alerts/pending/evidence.main/confirm", { key: b.session, headers: await stepUpHeaders(c, b.session, b.passkey) });
    expect(ok.status).toBe(200);
    expect((await forward()).sink.status).toBe("ok");
    expect(bucket.objects.size).toBeGreaterThan(0);
  });

  it("removing it tells every owner and deletes nothing in the bucket", async () => {
    await setSink();
    await forward();
    const before = bucket.objects.size;
    const r = await c.req("DELETE", "/v1/evidence-sink", { key: t.session, headers: await up() });
    expect(r.json).toEqual({ removed: true });
    expect((await events("evidence_sink.removed")).length).toBe(1);
    expect(bucket.requests.every((q) => q.method === "PUT")).toBe(true);
    expect(bucket.objects.size).toBe(before);
    expect((await forward()).sink.status).toBe("none");
  });
});

describe("what the sink receives", () => {
  it("every security event since it was set (its own setting first), one object each: content-addressed, signed, chained, never overwritten", async () => {
    const since = await securityEventCount();
    const secret = (await setSink()).json.signing_secret as string;
    // Security events of the company after the sink was set: an alert target added and removed.
    const add = await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await up(), body: { channel: "email", target: "cfo@example.com" } });
    await c.req("DELETE", `/v1/alerts/targets/${add.json.id as string}`, { key: t.session, headers: await up() });
    const fresh = (await securityEventCount()) - since;
    expect(fresh).toBeGreaterThanOrEqual(2);
    const r = await forward();
    expect(r.sink).toMatchObject({ status: "ok", written: fresh });
    const objs = bucket.list();
    expect(objs.map((o) => o.kind)).toEqual(Array(fresh).fill("security.event"));
    expect((objs[0]!.data as { kind: string }).kind).toBe("evidence_sink.set");
    expect(objs.map((o) => (o.data as { kind: string }).kind)).toEqual(expect.arrayContaining(["alert.target_added", "alert.target_removed"]));
    let prev: string | null = null;
    for (const [path, text] of bucket.objects) {
      const sha = createHash("sha256").update(text).digest("hex");
      expect(path).toMatch(new RegExp(`^/${BUCKET}/purser/${t.id}/security\\.event/\\d{4}-\\d{2}-\\d{2}/${sha}\\.json$`));
      expect(await evidenceValid(text, secret)).toBe(true);
      expect(await evidenceValid(text.replace("\"seq\":", "\"seq\":9"), secret)).toBe(false);
      const o = JSON.parse(text) as EvidenceObject;
      expect(o.prev).toBe(prev);
      prev = sha;
    }
    // Nothing new: nothing written, nothing overwritten.
    expect((await forward()).sink).toMatchObject({ status: "nothing", written: 0 });
    expect(bucket.requests.filter((q) => q.status === 412)).toEqual([]);
    expect(await c.req("GET", "/v1/evidence-sink", { key: t.key }).then((g) => (g.json.sink as { objects_written: number }).objects_written)).toBe(fresh);
  });

  it("a failed write is tried again with the same bytes; one written whose answer was lost is found by its key (412), never written twice", async () => {
    await setSink();
    await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await up(), body: { channel: "email", target: "a@example.com" } });
    bucket.script = [503];
    expect((await forward()).sink).toMatchObject({ status: "failed", written: 0, http_status: 503 });
    expect(bucket.objects.size).toBe(0);
    bucket.script = ["store-then-500"];
    expect((await forward()).sink.status).toBe("failed");
    expect(bucket.objects.size).toBe(1);
    const r = await forward();
    expect(r.sink.status).toBe("ok");
    const puts = bucket.requests.map((q) => q.url);
    // The same key all three times: the same bytes.
    expect(new Set(puts.slice(0, 3)).size).toBe(1);
    expect(bucket.requests[2]!.status).toBe(412);
    expect(bucket.list().map((o) => o.seq)).toEqual([1, ...bucket.list().slice(1).map((o) => o.seq)]);
    expect(new Set(bucket.list().map((o) => o.seq)).size).toBe(bucket.objects.size);
  });

  // 30 Nov (the merge with the hybrid checkpoints): a checkpoint carries ML-DSA-65 beside Ed25519 (sig_scheme, pq_public_key,
  // pq_sig, inside the signed body), so the object is rebuilt with those fields and both signatures are checked.
  it("each checkpoint the company's engine signs, with its signatures, queued by the engine and written by the Worker", async () => {
    await setSink();
    await forward();
    const ledger = openDb(":memory:");
    const cp = await companyCheckpoints({ db: ledger, sql: c.env.sql, tenantId: t.id, secrets: { PURSER_CLOUD_CHECKPOINT_KEY: "test-only-cloud-checkpoint-secret-0123456789ABCDEFabcdef" }, otherLedger: null, now: () => c.clock.now });
    expect(cp.on).toBe(true);
    // The checkpoint, and since 5 Dec (L1) its anchor's signed statement beside it.
    expect((await c.env.sql.all("SELECT kind FROM evidence_outbox WHERE tenant_id = ? ORDER BY kind", [t.id]))).toEqual([{ kind: "audit.anchor" }, { kind: "audit.checkpoint" }]);
    await forward();
    const written = bucket.list().filter((o) => o.kind === "audit.checkpoint");
    expect(written).toHaveLength(1);
    const anchor = bucket.list().filter((o) => o.kind === "audit.anchor");
    expect(anchor).toHaveLength(1);
    expect(JSON.parse((anchor[0]!.data as Record<string, string>).statement!)).toMatchObject({ v: "purser.checkpoint-anchor/v1", n: Number((written[0]!.data as Record<string, string>).n) });
    const d = written[0]!.data as Record<string, string>;
    const asCheckpoint = parseCheckpoint(JSON.stringify({ v: "purser.checkpoint/v1", n: Number(d.n), entries: Number(d.entries), head: d.head, prev: d.prev, ts: d.ts, key_id: d.key_id, public_key: d.public_key, sig: d.sig,
      ...(d.sig_scheme ? { sig_scheme: d.sig_scheme, pq_public_key: d.pq_public_key, pq_sig: d.pq_sig } : {}) }));
    expect(typeof asCheckpoint).not.toBe("string");
    expect(d.sig_scheme).toBe("ed25519+ml-dsa-65");
    expect(signatureValid(asCheckpoint as Checkpoint)).toBe(true);
    expect((await c.env.sql.all("SELECT ref FROM evidence_outbox WHERE tenant_id = ?", [t.id])).length).toBe(0);
  });

  it("nothing is queued for a company without a sink", async () => {
    await queueEvidence(c.env.sql, t.id, "audit.checkpoint", "cp-1", "2026-11-08T12:00:00Z", { n: "1" });
    expect(await c.env.sql.all("SELECT ref FROM evidence_outbox")).toEqual([]);
  });

  it("the daily job writes a heartbeat on a day nothing else was written, once", async () => {
    await setSink();
    const env = { sql: c.env.sql, out: c.env.outbound, now: c.clock.now, retryDelayMs: 0 };
    await forwardAllEvidence(env);
    expect(bucket.list().map((o) => o.kind)).toEqual(["security.event"]);
    const next = { ...env, now: new Date("2026-11-09T03:17:00Z") };
    await forwardAllEvidence(next);
    await forwardAllEvidence(next);
    const beats = bucket.list().filter((o) => o.kind === "sink.heartbeat");
    expect(beats).toHaveLength(1);
    expect(beats[0]).toMatchObject({ at: "2026-11-09T00:00:00.000Z", data: { security_events: expect.any(Number) } });
  });

  it("a company that is only closed is written to no more", async () => {
    await setSink();
    let asked = 0;
    const env = { sql: c.env.sql, out: async () => { asked++; return new Response("{}", { status: 200 }); }, now: new Date("2026-11-09T03:17:00Z"), retryDelayMs: 0 };
    await c.env.sql.run("UPDATE tenants SET closed_at = '2026-11-08T12:00:00Z' WHERE id = ?", [t.id]);
    expect(await forwardAllEvidence(env)).toEqual({ companies: 0, written: 0, failed: 0 });
    expect(asked).toBe(0);
  });
});

describe("the signed webhook gets the security events too", () => {
  it("as security.events, signed, in batches no more often than every five minutes, from where it left off", async () => {
    const set = await c.req("POST", "/v1/webhook", { key: t.session, headers: await up(), body: { url: HOOK } });
    const whsec = set.json.secret as string;
    hook.length = 0;
    await forward();
    const first = hook.filter((h) => JSON.parse(h.body).type === "security.events");
    expect(first).toHaveLength(1);
    const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(first[0]!.signature) ?? [];
    expect(createHmac("sha256", whsec).update(`${ts}.${first[0]!.body}`).digest("hex")).toBe(v1);
    const sent = JSON.parse(JSON.parse(first[0]!.body).data.events) as { kind: string }[];
    expect(sent.map((e) => e.kind)).toContain("webhook.set");
    await c.req("POST", "/v1/alerts/targets", { key: t.session, headers: await up(), body: { channel: "email", target: "b@example.com" } });
    expect((await forward()).webhook.status).toBe("waiting");
    c.clock.now = new Date(c.clock.now.getTime() + 6 * 60_000);
    const r = await forward();
    expect(r.webhook.status).toBe("sent");
    const second = JSON.parse(JSON.parse(hook.filter((h) => JSON.parse(h.body).type === "security.events")[1]!.body).data.events) as { kind: string }[];
    expect(second.map((e) => e.kind)).toContain("alert.target_added");
    expect(second.map((e) => e.kind)).not.toContain("webhook.set");
  });
});
