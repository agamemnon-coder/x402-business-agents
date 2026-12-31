// The copy of the audit logs as files in Azure Blob Storage (cloud/node-host/azure/auditCopyBlobs.ts), against a stand-in that keeps
// append positions, the containers' rule and each identity's rights as Microsoft documents them (test/support/fakeCopyBlobs.ts):
// what is the files' own. What the copy promises in both places is in test/node-host-azure-audit-copy.test.ts. The claim here: no
// file that is torn, short, foreign or half begun is ever taken for the newest row, no row is there twice, and a copy that this
// identity could change pays nothing. No network.
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { azureAuditCopy, olderWords, OPEN_WORDS, otherWords, UNREAD_BEFORE_CREATE_WORDS, UNREAD_WORDS, type AuditCopyOptions } from "../cloud/node-host/azure/auditCopy.js";
import { blobsCopy, COPY_BLOBS } from "../cloud/node-host/azure/auditCopyBlobs.js";
import { auditCopyJob, type SetupParts } from "../cloud/node-host/azure/auditCopySetup.js";
import { AuditLedgers, newest } from "./support/auditLedger.js";
import { COPY_URL, FakeCopyBlobs, type BlobRight, type Call } from "./support/fakeCopyBlobs.js";

const CO = "t_filesunit01", ROWS = "audit-copy", ACCEPTED = "audit-copy-accepted", NONE = "0".repeat(64), [A, B, C] = ["a", "b", "c"].map((c) => c.repeat(64)) as [string, string, string];
const FIRST = `${CO}/000000000/000000000000001`;
const ledgers = new AuditLedgers(), closing: { close(): void }[] = [];
let store: FakeCopyBlobs, log: Record<string, unknown>[] = [];
const copy = (o: Partial<{ token: AuditCopyOptions["token"]; keptMs: number; timeoutMs: number; now: () => number }> = {}) => { const c = azureAuditCopy({ blobs: COPY_URL, fetch: store.fetch, full: store.full, timeoutMs: 300, token: store.token(), ...o }); closing.push(c); return c; };
const line = (seq: number, prev: string, hash: string): string => `${String(seq).padStart(15, "0")} ${prev} ${hash}\n`;
const why = () => log.filter((l) => l.level !== "info").map((l) => l.why);
const isAdd = (c: Call): boolean => c.what === "append" && c.name.startsWith("t_");
const state = () => JSON.stringify([...store.blobs]);

beforeEach(() => {
  store = new FakeCopyBlobs();
  log = [];
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation((s: unknown) => { log.push(JSON.parse(String(s)) as Record<string, unknown>); });
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); for (const c of closing.splice(0)) c.close(); });
afterAll(() => { ledgers.end(); });

describe("the files", () => {
  it("one a company, named by its first row; a line is a position and two hashes, and an addition says where it goes", async () => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    ledgers.write(db, 1);
    expect(await c.refusal()).toBeNull();
    expect(store.files(CO)).toEqual([FIRST]);
    const rows = db.prepare("SELECT seq, prev_hash AS p, row_hash AS h FROM audit_log ORDER BY seq").all() as { seq: number; p: string; h: string }[];
    expect(store.blobs.get(`${ROWS}/${FIRST}`)!.bytes.toString()).toBe(rows.map((r) => line(r.seq, r.p, r.h)).join(""));
    expect(store.calls.filter(isAdd).map((x) => [x.name, x.headers.get("x-ms-blob-condition-appendpos")])).toEqual([[FIRST, "0"], [FIRST, "292"]]);
    expect(store.calls.filter((x) => x.what === "make").map((x) => [x.headers.get("if-none-match"), x.headers.get("x-ms-blob-type")])).toEqual([["*", "AppendBlob"]]);
  });
  it("two companies whose ids begin the same, or differ in a capital, have nothing to do with each other", async () => {
    const one = copy(), ids = ["t_shared", "t_shared0", "t_shared01", "t_Shared01"], dbs = ids.map((id, i) => ledgers.make(id, i + 1));
    const all = await Promise.all(ids.map((id, i) => one.follow(id, dbs[i]!)));
    expect(await Promise.all(all.map((c) => c.refusal()))).toEqual([null, null, null, null]);
    expect(ids.map((id) => store.newest(id))).toEqual(dbs.map((db) => ({ restart: 0, ...newest(db) })));
    store.accept("t_shared0", [{ restart: 1, seq: 1, hash: A }]);
    expect(await Promise.all(all.map((c) => c.refusal()))).toEqual([null, otherWords(1), null, null]);
  });
  it("an id that is none is asked of nobody", async () => {
    for (const id of ["../backups", "t_a/b", "set-up", "never-there", "t_short", ""]) {
      await expect(blobsCopy({ blobs: COPY_URL, fetch: store.fetch, token: store.token() }).store().newest(id), id).rejects.toThrow("not a company's id");
    }
    expect(store.calls).toEqual([]);
  });
  it("nothing but its container in Azure's storage is an address", () => {
    for (const blobs of [COPY_URL.replace("https", "http"), `${COPY_URL}/`, `${COPY_URL}-accepted`, "https://127.0.0.1/audit-copy", "https://a.blob.core.windows.net@example.com/audit-copy", `${COPY_URL}\n`]) expect(() => azureAuditCopy({ blobs, token: store.token() }), blobs).toThrow("not its container");
  });
});

describe("a full file", () => {
  beforeEach(() => { store = new FakeCopyBlobs(3); });
  const grown = async (times: number) => {
    const db = ledgers.make(CO, 2), one = copy(), c = await one.follow(CO, db);
    for (let i = 1; i < times; i++) { ledgers.write(db, 1); expect(await c.refusal()).toBeNull(); }
    return { db, c, one };
  };
  it("the next row begins another, named by that row, and every one of them is looked at", async () => {
    const { db, c } = await grown(8);
    expect(store.files(CO)).toEqual([1, 5, 8].map((n) => `${CO}/000000000/${String(n).padStart(15, "0")}`));
    expect(store.rows(CO).map((r) => r.hash)).toEqual((db.prepare("SELECT row_hash AS h FROM audit_log ORDER BY seq").all() as { h: string }[]).map((r) => r.h));
    // By one that remembers nothing of it, and for an older ledger too.
    expect(await (await copy().follow(CO, db)).refusal()).toBeNull();
    const back = ledgers.make(CO, 0, ledgers.copyOf(db));
    ledgers.write(db, 1);
    expect(await c.refusal()).toBeNull();
    expect(await (await copy().follow(CO, back)).refusal()).toBe(olderWords(10, 9));
  });
  it("made and nothing added yet, by a host that stopped there: the last row of the one before is the newest, and the next goes in the empty one", async () => {
    const { db } = await grown(3), next = `${CO}/000000000/000000000000005`;
    store.before = (x) => (isAdd(x) ? "silence" : undefined);
    ledgers.write(db, 1);
    expect(await (await copy().follow(CO, db)).refusal()).toBe(UNREAD_WORDS);
    expect([store.files(CO).at(-1), store.blobs.get(`${ROWS}/${next}`)!.bytes.length]).toEqual([next, 0]);
    store.before = () => undefined;
    // An older ledger is seen across it too.
    expect(await (await copy().follow(CO, ledgers.make(CO, 0))).refusal()).toBe(olderWords(4, 0));
    expect(await (await copy().follow(CO, db)).refusal()).toBeNull();
    expect(store.rows(CO).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
  });
  it("the answer to its making was lost: it is found, and not made twice", async () => {
    const { db, c } = await grown(3);
    ledgers.write(db, 1);
    let lost = 0;
    store.before = (x) => (x.what === "make" && lost++ === 0 ? "lost" : undefined);
    expect(await c.refusal()).toBeNull();
    expect([lost, store.rows(CO).map((r) => r.seq)]).toEqual([1, [1, 2, 3, 4, 5]]);
  });
  it("two hosts at that moment: one makes it and adds, the other is refused and reads what is there", async () => {
    const { db, c } = await grown(3), other = await copy().follow(CO, db);
    ledgers.write(db, 1);
    expect(await Promise.all([c.refusal(), other.refusal()])).toEqual([null, null]);
    expect(store.rows(CO).map((r) => r.seq)).toEqual([1, 2, 3, 4, 5]);
  });
  it("one that does not follow from the full one before it is no answer", async () => {
    const { db } = await grown(5), second = store.blobs.get(`${ROWS}/${CO}/000000000/000000000000005`)!;
    second.bytes = Buffer.from(line(5, C, B));
    expect(await (await copy().follow(CO, db)).refusal()).toBe(UNREAD_WORDS);
  });
  it("a full one that lost a row, which only a hand with more rights could do, is a copy that is behind: filled up from there, and an older ledger is still refused", async () => {
    const { db } = await grown(5), first = store.blobs.get(`${ROWS}/${FIRST}`)!, older = ledgers.make(CO, 0, ledgers.copyOf(db));
    ledgers.write(db, 1);
    first.bytes = first.bytes.subarray(0, first.bytes.length - 146);
    expect(await (await copy().follow(CO, db)).refusal()).toBeNull();
    expect(store.files(CO)).toContain(`${CO}/000000000/000000000000004`);
    expect(await (await copy().follow(CO, older)).refusal()).toBe(olderWords(7, 6));
  });
  it("more files than are looked through is no answer, and no endless search", async () => {
    store = new FakeCopyBlobs(0);
    store.before = (x) => {
      if (x.container !== ROWS || !x.name.startsWith("t_")) return undefined;
      const seq = Number(x.name.split("/")[2]), about = { etag: "\"1\"", "x-ms-blob-type": "AppendBlob", "x-ms-meta-company": CO, "x-ms-blob-committed-block-count": "1" };
      return x.what === "properties" ? new Response(null, { headers: { ...about, "content-length": "146" } }) : new Response(line(seq, seq === 1 ? NONE : A, A), { status: 206, headers: { ...about, "content-range": "bytes 0-145/146" } });
    };
    await expect(blobsCopy({ blobs: COPY_URL, fetch: store.fetch, full: 1, token: store.token() }).store().newest(CO)).rejects.toThrow("more files of this company than are looked through");
  });
});

describe("an addition", () => {
  it("one that Azure takes in only after we gave it up: the same again went first, so it is refused, and no row is there twice", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db), late: (() => Promise<Response>)[] = [];
    ledgers.write(db, 2);
    let held = false;
    const inner = store.fetch, slow = azureAuditCopy({ blobs: COPY_URL, timeoutMs: 200, token: store.token(), fetch: (url, init) => {
      if (held || !url.includes("comp=appendblock") || !url.includes(CO)) return inner(url, init);
      held = true;
      late.push(() => inner(url, { ...init, signal: null }));
      return new Promise((_, no) => { init.signal!.addEventListener("abort", () => { no(init.signal!.reason as Error); }); });
    } });
    closing.push(slow);
    const s = await slow.follow(CO, db);
    // The first question of all was the one that got no answer; the next looks, and adds.
    expect([held, await s.refusal()]).toEqual([true, null]);
    const answer = await late[0]!();
    expect([answer.status, answer.headers.get("x-ms-error-code")]).toEqual([412, "AppendPositionConditionNotMet"]);
    expect(store.rows(CO).map((r) => r.seq)).toEqual([1, 2, 3]);
    expect(await c.refusal()).toBeNull();
  });
  it("one that lands between our look and the same again: ours is refused, then found", async () => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    ledgers.write(db, 2);
    let n = 0;
    store.before = async (x) => {
      if (!isAdd(x) || n++ > 0) return undefined;
      // The very same addition, from the try before.
      const b = store.blobs.get(`${ROWS}/${FIRST}`)!;
      Object.assign(b, { bytes: Buffer.concat([b.bytes, Buffer.from(x.body)]), blocks: b.blocks + 1 });
      return undefined;
    };
    expect(await c.refusal()).toBeNull();
    expect([n, store.rows(CO).map((r) => r.seq)]).toEqual([1, [1, 2, 3]]);
  });
  it("two hosts that lost the lease between them, each with a row of its own: one is copied, the other pays nothing", async () => {
    const db = ledgers.make(CO, 2), a = await copy().follow(CO, db), fork = ledgers.make(CO, 0, ledgers.copyOf(db)), b = await copy().follow(CO, fork);
    ledgers.write(db, 1);
    ledgers.write(fork, 1);
    expect((await Promise.all([a.refusal(), b.refusal()])).sort()).toEqual([null, otherWords(3)].sort());
    expect(store.rows(CO)).toHaveLength(3);
  });
  it.each<[string, (x: Call, own: Response) => Response]>([
    ["at another place", () => new Response(null, { status: 201, headers: { "x-ms-blob-append-offset": "0", "x-ms-blob-committed-block-count": "2" } })],
    ["without saying where", () => new Response(null, { status: 201, headers: { "x-ms-blob-committed-block-count": "2" } })],
    ["without saying how many there are now", () => new Response(null, { status: 201, headers: { "x-ms-blob-append-offset": "146" } })],
    ["with another word than \"made\"", () => new Response(null, { status: 200, headers: { "x-ms-blob-append-offset": "146", "x-ms-blob-committed-block-count": "2" } })],
  ])("taken %s is not taken", async (_, instead) => {
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    ledgers.write(db, 1);
    // It says so and keeps nothing.
    store.before = (x) => (isAdd(x) ? instead(x, new Response()) : undefined);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(await c.beforeCreate()).toBe(UNREAD_BEFORE_CREATE_WORDS);
  });
  it("rows that do not follow from the newest one are not sent, whoever asks for it", async () => {
    const s = blobsCopy({ blobs: COPY_URL, fetch: store.fetch, token: store.token() }).store(), none = await s.newest(CO);
    for (const rows of [[{ seq: 2, prev_hash: NONE, row_hash: A }], [{ seq: 1, prev_hash: A, row_hash: B }], [{ seq: 1, prev_hash: NONE, row_hash: "A".repeat(64) }], [{ seq: 1, prev_hash: NONE, row_hash: A }, { seq: 3, prev_hash: A, row_hash: B }]]) await expect(s.add(none, rows)).rejects.toThrow("do not follow");
    await expect(s.add({ ...none }, [{ seq: 1, prev_hash: NONE, row_hash: A }])).rejects.toThrow("only be added after the newest one that was read");
    expect(store.calls.filter((x) => x.method === "PUT")).toEqual([]);
    const one = await s.add(none, [{ seq: 1, prev_hash: NONE, row_hash: A }]);
    // From where it was, again: refused by the store.
    await expect(s.add(none, [{ seq: 1, prev_hash: NONE, row_hash: B }])).rejects.toThrow("a file of the copy could not be made");
    await s.add(one, [{ seq: 2, prev_hash: A, row_hash: B }]);
    await expect(s.add(one, [{ seq: 2, prev_hash: A, row_hash: C }])).rejects.toThrow("412 AppendPositionConditionNotMet");
    expect(store.rows(CO).map((r) => r.hash)).toEqual([A, B]);
  });
});

describe("what is not the newest row", () => {
  const good = (): string => line(1, NONE, A) + line(2, A, B);
  it.each<[string, string]>([
    ["a last line cut short", good().slice(0, -1)],
    ["half a line more", `${good()}${line(3, B, C).slice(0, 70)}`],
    ["a line for a row that is not there yet", good() + line(4, B, C)],
    ["the same row twice", good() + line(2, A, B)],
    ["a line that does not follow from the one before", line(1, NONE, A) + line(2, C, B)],
    ["a first row that does not begin at nothing", line(1, C, A)],
    ["a file that begins at another row", line(7, NONE, A)],
    ["a line of another kind", `${good().slice(0, 146)}${"x".repeat(145)}\n`],
    ["capitals in a hash", line(1, NONE, "A".repeat(64))],
    ["bytes that are no text", `${good().slice(0, 146)}${"\u0000".repeat(145)}\n`],
    ["two lines without their end", good().replaceAll("\n", " ")],
  ])("%s: no answer, and nothing is paid", async (_, text) => {
    store.file(ROWS, FIRST, CO, text);
    const before = state(), c = await copy().follow(CO, ledgers.make(CO, 3));
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(await c.beforeCreate()).toBe(UNREAD_BEFORE_CREATE_WORDS);
    expect(state()).toBe(before);
  });
  it.each<[string, (b: { type: string; meta: Record<string, string> }) => void]>([
    ["another company's", (b) => { b.meta = { company: "t_another001" }; }],
    ["nobody's", (b) => { b.meta = {}; }],
    ["one that can be written over (a block blob)", (b) => { b.type = "BlockBlob"; }],
  ])("a file that is %s: no answer", async (_, change) => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db);
    change(store.blobs.get(`${ROWS}/${FIRST}`)!);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
  });
  it.each<[string, Call["what"], (own: Response) => Promise<Response> | Response]>([
    ["no length", "properties", (o) => { const h = new Headers(o.headers); h.delete("content-length"); return new Response(null, { headers: h }); }],
    ["no state of the file", "properties", (o) => { const h = new Headers(o.headers); h.delete("etag"); return new Response(null, { headers: h }); }],
    ["no count of its additions", "properties", (o) => { const h = new Headers(o.headers); h.delete("x-ms-blob-committed-block-count"); return new Response(null, { headers: h }); }],
    ["the whole file in place of its end", "tail", async (o) => new Response(await o.text(), { status: 200, headers: o.headers })],
    ["another part of it", "tail", async (o) => new Response(await o.text(), { status: 206, headers: { "content-range": "bytes 0-291/438" } })],
    ["less than it says", "tail", async (o) => new Response((await o.text()).slice(0, 146), { status: 206, headers: { "content-range": o.headers.get("content-range")! } })],
    ["more than it says", "tail", async (o) => new Response(`${await o.text()}x`, { status: 206, headers: { "content-range": o.headers.get("content-range")! } })],
    ["an answer that never ends", "tail", (o) => new Response(new ReadableStream({ start: (k) => { k.enqueue(Buffer.from("0")); } }), { status: 206, headers: { "content-range": o.headers.get("content-range")! } })],
    ["that it is not allowed", "tail", () => new Response(null, { status: 403, headers: { "x-ms-error-code": "AuthorizationPermissionMismatch" } })],
    ["that it changed since the look", "tail", () => new Response(null, { status: 412, headers: { "x-ms-error-code": "ConditionNotMet" } })],
    ["that it is not there, in nobody's words", "properties", () => new Response(null, { status: 404 })],
    ["that the container is not there", "properties", () => new Response(null, { status: 404, headers: { "x-ms-error-code": "ContainerNotFound" } })],
  ])("asked for the file, the store says %s: no answer, and not \"nothing yet\"", async (_, what, instead) => {
    const db = ledgers.make(CO, 3), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBeNull();
    store.after = async (x, own) => (x.what === what && x.container === ROWS ? instead(own) : undefined);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(store.rows(CO)).toHaveLength(3);
  });
  it("what a person accepted that is torn, foreign or out of order: no answer, and not \"nobody accepted anything\"", async () => {
    const db = ledgers.make(CO, 2), c = await copy().follow(CO, db), go = (n: number, seq: number, hash: string) => `${String(n).padStart(9, "0")} ${String(seq).padStart(15, "0")} ${hash}\n`;
    for (const text of [go(1, 2, A).slice(0, -1), go(2, 2, A), go(1, 0, A), go(1, 2, NONE), go(1, 2, A) + go(1, 2, A), "x".repeat(91)]) {
      store.file(ACCEPTED, CO, CO, text);
      expect(await c.refusal(), text).toBe(UNREAD_WORDS);
    }
    // Made, and nothing in it yet: nobody accepted anything.
    store.file(ACCEPTED, CO, CO, "", 0);
    expect(await c.refusal()).toBeNull();
  });
  it("an account that was put back or emptied is a copy that is behind: it is filled up", async () => {
    const db = ledgers.make(CO, 3), c = await copy().follow(CO, db), then = structuredClone([...store.blobs]);
    ledgers.write(db, 2);
    expect(await c.refusal()).toBeNull();
    store.blobs.clear();
    for (const [k, v] of then) store.blobs.set(k, { ...v, bytes: Buffer.from(v.bytes) });
    expect(store.rows(CO)).toHaveLength(3);
    expect(await c.refusal()).toBeNull();
    expect(store.newest(CO)).toEqual({ restart: 0, ...newest(db) });
  });
});

describe("whether it could be changed from here", () => {
  const all: BlobRight[] = ["read", "add", "write", "delete", "manage"];
  it.each<[string, BlobRight[], string]>([
    [ROWS, ["read", "add", "write"], "this identity could change what is in audit-copy"],
    [ROWS, ["read", "add", "delete"], "this identity could delete what is in audit-copy"],
    [ROWS, ["read", "add", "manage"], "this identity could manage audit-copy"],
    [ACCEPTED, ["read", "add"], "this identity could add to audit-copy-accepted"],
    [ACCEPTED, ["read", "write"], "this identity could add to audit-copy-accepted"],
    [ACCEPTED, ["read", "delete"], "this identity could delete what is in audit-copy-accepted"],
    [ACCEPTED, ["read", "manage"], "this identity could manage audit-copy-accepted"],
  ])("in %s with %j: nothing is paid, it is said, and asking changed nothing", async (container, rights, words) => {
    store.file(ROWS, FIRST, CO, line(1, NONE, A));
    const before = state(), db = ledgers.make(CO, 1);
    store.containers[container]!.rights.server = rights;
    const c = await copy().follow(CO, db);
    expect([await c.refusal(), await c.beforeCreate()]).toEqual([OPEN_WORDS, OPEN_WORDS]);
    expect([why(), state()]).toEqual([[words], before]);
  });
  it("with every right there is and no rule at all, the questions still change nothing", async () => {
    store.file(ROWS, FIRST, CO, line(1, NONE, A));
    store.file(ACCEPTED, CO, CO, "", 0);
    for (const k of Object.values(store.containers)) { k.rule = "none"; k.rights.server = all; }
    const before = state();
    await expect(blobsCopy({ blobs: COPY_URL, fetch: store.fetch, token: store.token() }).kept("rows")).rejects.toThrow();
    expect(state()).toBe(before);
    // Each about a file that is not there and never made, or a lease nobody has, and under a condition no file meets.
    const asked = store.calls.filter((x) => x.what !== "container");
    expect(asked).toHaveLength(7);
    for (const x of asked) expect(x.what === "lease" ? [x.name, x.headers.get("x-ms-lease-action")] : [x.name, x.headers.get("if-match")]).toEqual(x.what === "lease" ? ["", "release"] : ["never-there", "\"0x0\""]);
    // Were there such a file after all, the condition keeps it.
    for (const k of [ROWS, ACCEPTED]) store.file(k, "never-there", CO, "x");
    const with_ = state();
    await expect(blobsCopy({ blobs: COPY_URL, fetch: store.fetch, token: store.token() }).kept("rows")).rejects.toThrow();
    expect(state()).toBe(with_);
  });
  it.each([ROWS, ACCEPTED])("%s without its rule: nothing is paid", async (container) => {
    store.containers[container]!.rule = "none";
    const c = await copy().follow(CO, ledgers.make(CO, 1));
    expect([await c.refusal(), why(), store.rows(CO)]).toEqual([OPEN_WORDS, [`its container ${container} has no rule against changes`], []]);
  });
  it("a store that does not say whether there is a rule has none", async () => {
    store.after = (x) => (x.what === "container" ? new Response(null, { status: 200 }) : undefined);
    expect(await (await copy().follow(CO, ledgers.make(CO, 1))).refusal()).toBe(OPEN_WORDS);
  });
  it.each<[string, () => void]>([
    ["a closed network, which is a 403 as well", () => { store.closed = true; }],
    ["another 403 to such a question alone", () => { store.before = (x) => (x.what === "delete" ? [403, "AuthorizationFailure"] : undefined); }],
    ["a 403 without a word", () => { store.before = (x) => (x.what === "metadata" ? new Response(null, { status: 403 }) : undefined); }],
    ["too many requests", () => { store.before = (x) => (x.what === "lease" ? [503, "ServerBusy"] : undefined); }],
    ["a question it does not take", () => { store.before = (x) => (x.what === "delete" ? [400, "InvalidHeaderValue"] : undefined); }],
    ["silence", () => { store.before = (x) => (x.what === "metadata" ? "silence" : undefined); }],
    ["a container that is gone", () => { store.before = (x) => (x.what === "delete" ? [404, "ContainerNotFound"] : undefined); }],
  ])("%s is no proof that it cannot be: no answer, nothing paid, and it goes on once it is answered", async (_, make) => {
    make();
    const c = await copy().follow(CO, ledgers.make(CO, 1));
    expect([await c.refusal(), store.rows(CO)]).toEqual([UNREAD_WORDS, []]);
    store.closed = false;
    store.before = () => undefined;
    expect(await c.refusal()).toBeNull();
  });
  it("rights that were just given and do not work yet: no answer until they do", async () => {
    const rights = store.containers[ROWS]!.rights.server!;
    store.containers[ROWS]!.rights.server = [];
    const db = ledgers.make(CO, 1), c = await copy().follow(CO, db);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    // It may read before it may add.
    store.containers[ROWS]!.rights.server = ["read"];
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    store.containers[ROWS]!.rights.server = rights;
    expect(await c.refusal()).toBeNull();
  });
  it("a right that is given later is seen a few minutes later, whatever the clock on the wall does", async () => {
    vi.useFakeTimers({ toFake: ["Date", "performance"] });
    const db = ledgers.make(CO, 1), c = await copy({ timeoutMs: 5_000 }).follow(CO, db), looks = () => store.calls.filter((x) => x.what === "delete").length;
    expect([await c.refusal(), looks()]).toEqual([null, 2]);
    store.containers[ROWS]!.rights.server = ["read", "add", "delete"];
    // The day before: that says nothing about how long ago it was looked at.
    vi.setSystemTime(Date.now() - 86_400_000);
    vi.advanceTimersByTime(4 * 60_000);
    expect([await c.refusal(), looks()]).toEqual([null, 2]);
    vi.advanceTimersByTime(60_000);
    expect(await c.refusal()).toBe(OPEN_WORDS);
    // And taken away again: it goes on.
    store.containers[ROWS]!.rights.server = ["read", "add"];
    expect(await c.refusal()).toBeNull();
  });
  it("a token that is not taken is forgotten, and no other refusal forgets it", async () => {
    const t = store.token(), c = await copy({ token: t }).follow(CO, ledgers.make(CO, 1));
    store.before = (x) => (x.what === "properties" ? [403, "AuthorizationPermissionMismatch"] : undefined);
    expect([await c.refusal(), t.forgot]).toEqual([UNREAD_WORDS, 0]);
    store.before = (x) => (x.what === "properties" ? [401, "InvalidAuthenticationInfo"] : undefined);
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    expect(t.forgot).toBeGreaterThan(0);
    expect(JSON.stringify(log)).not.toContain("test.server");
  });
  it("one question takes no longer than its time, however many requests it is", async () => {
    const c = await copy({ timeoutMs: 400 }).follow(CO, ledgers.make(CO, 1));
    store.before = async () => { await new Promise((ok) => setTimeout(ok, 250)); return undefined; };
    const begun = performance.now();
    expect(await c.refusal()).toBe(UNREAD_WORDS);
    // The question, then the look at the rights before it is asked again: each has its own time.
    expect(performance.now() - begun).toBeLessThan(3 * 400 + 200);
    expect(why()).toEqual(["no answer in time"]);
  });
});

describe("the setup's program, with files", () => {
  const env = { AZURE_AUDIT_COPY_BLOBS: COPY_URL, AZURE_AUDIT_COPY_OWNER_IDENTITY: "00000000-0000-4000-8000-00000000000b" };
  const job = (args: string[], o: SetupParts = {}, e: Record<string, string> = env) => auditCopyJob(args, e, { fetch: store.fetch, token: store.token("owner"), timeoutMs: 300, settlesMs: 0, againMs: 1, ...o });
  it("set-up sees the rule and the rights, adds one line to a file of its own, and says so; again it is one line more", async () => {
    expect(await job(["set-up"])).toEqual({ what: "set-up", files: "there", rule: "there" });
    expect(await job(["set-up"])).toEqual({ what: "set-up", files: "there", rule: "there" });
    expect([...store.blobs].map(([k, b]) => [k, b.bytes.toString()])).toEqual([[`${ACCEPTED}/set-up`, "tried\ntried\n"]]);
  });
  it.each<[string, () => void, string]>([
    ["no rule on the rows", () => { store.containers[ROWS]!.rule = "none"; }, "has no rule against changes"],
    ["a rule under which nothing can be added", () => { for (const k of Object.values(store.containers)) k.rule = "fixed"; }, "409 BlobImmutableDueToPolicy"],
    ["an identity that could write the rows itself", () => { store.containers[ROWS]!.rights.owner = ["read", "add"]; }, "could add to audit-copy"],
    ["an identity that could delete what was accepted", () => { store.containers[ACCEPTED]!.rights.owner = ["read", "add", "delete"]; }, "could delete what is in audit-copy-accepted"],
    ["no right to add", () => { store.containers[ACCEPTED]!.rights.owner = ["read"]; }, "403 AuthorizationPermissionMismatch"],
    ["a role that can add and not make a file", () => { store.before = (x) => (x.what === "make" ? [403, "AuthorizationPermissionMismatch"] : undefined); }, "could not be made: the store answered 403"],
  ])("set-up with %s fails, so the old server goes on", async (_, make, words) => {
    make();
    await expect(job(["set-up"])).rejects.toThrow(words);
  });
  it("set-up waits for rights that were just given", async () => {
    const { rights } = store.containers[ACCEPTED]!, owner = rights.owner!;
    rights.owner = [];
    setTimeout(() => { rights.owner = owner; }, 60);
    expect(await job(["set-up"], { settlesMs: 5_000, againMs: 20 })).toMatchObject({ rule: "there" });
  });
  it("a person accepts exactly one ledger: it goes on, any other stays refused, and the rows from before are still there", async () => {
    const db = ledgers.make(CO, 6), c = await copy().follow(CO, db), backup = ledgers.copyOf(db);
    ledgers.write(db, 3);
    expect(await c.refusal()).toBeNull();
    const back = ledgers.make(CO, 1, backup), b = await copy().follow(CO, back), before = store.rows(CO), at = newest(back);
    expect(await b.refusal()).toBe(olderWords(9, 7));
    expect(await job(["look", CO])).toEqual({ what: "look", company: CO, restart: 0, row: 9, hash: newest(db).hash });
    expect(await job(["accept", CO, String(at.seq), at.hash])).toEqual({ what: "accept", company: CO, restart: 1, row: 7, hash: at.hash });
    ledgers.write(back, 2);
    expect(await b.refusal()).toBeNull();
    expect(await c.refusal()).toBe(otherWords(9));
    expect(store.files(CO)).toEqual([FIRST, `${CO}/000000001/000000000000008`]);
    expect(store.rows(CO).slice(0, 9)).toEqual(before);
    const again = ledgers.make(CO, 0, backup), a = await copy().follow(CO, again);
    expect(await a.refusal()).toBe(olderWords(9, 6));
    expect(await job(["accept", CO, "6", newest(again).hash])).toMatchObject({ restart: 2, row: 6 });
    ledgers.write(again, 1);
    expect([await a.refusal(), await b.refusal()]).toEqual([null, otherWords(7)]);
  });
  it("an answer to it that was lost: `look` says what is there, and the same again changes nothing for the ledger", async () => {
    const db = ledgers.make(CO, 4), at = newest(db);
    store.before = (x) => (x.what === "append" ? "lost" : undefined);
    await expect(job(["accept", CO, "4", at.hash])).rejects.toThrow("no answer");
    store.before = () => undefined;
    expect(await job(["look", CO])).toMatchObject({ restart: 1, row: 4, hash: at.hash });
    expect(await job(["accept", CO, "4", at.hash])).toMatchObject({ restart: 1, row: 4 });
    expect(store.accepted(CO)).toHaveLength(1);
    expect(await (await copy().follow(CO, db)).refusal()).toBeNull();
  });
  it("the same row accepted twice does not let these records go on from there a second time, unless a person says that it is a second time", async () => {
    const db = ledgers.make(CO, 4), at = newest(db), backup = ledgers.copyOf(db), c = await copy().follow(CO, db);
    expect(await job(["accept", CO, "4", at.hash])).toMatchObject({ restart: 1, row: 4 });
    ledgers.write(db, 3);
    expect(await c.refusal()).toBeNull();
    const back = await copy().follow(CO, ledgers.make(CO, 0, backup));
    expect(await back.refusal()).toBe(olderWords(7, 4));
    await expect(job(["accept", CO, "4", at.hash])).rejects.toThrow("this row was accepted before, and the company went on from it: nothing was changed");
    expect([await back.refusal(), store.accepted(CO).length]).toEqual([olderWords(7, 4), 1]);
    await expect(job(["accept", CO, "4", at.hash, "yes"])).rejects.toThrow("accept <company> <row> <hash> [again]");
    // Also when another row was accepted since: any time before is before.
    expect(await job(["accept", CO, "7", newest(db).hash])).toMatchObject({ restart: 2, row: 7 });
    await expect(job(["accept", CO, "4", at.hash])).rejects.toThrow("this row was accepted before");
    expect(await job(["accept", CO, "4", at.hash, "again"])).toMatchObject({ restart: 3, row: 4 });
    expect(await back.refusal()).toBeNull();
  });
  it("an empty ledger can be accepted too, and the server itself can accept nothing", async () => {
    const db = ledgers.make(CO, 2);
    await copy().follow(CO, db);
    expect(await job(["accept", CO, "0", NONE])).toMatchObject({ restart: 1, row: 0 });
    const fresh = ledgers.make(CO, 1);
    expect(await (await copy().follow(CO, fresh)).refusal()).toBeNull();
    await expect(job(["accept", CO, "1", A], { token: store.token("server") })).rejects.toThrow("403 AuthorizationPermissionMismatch");
    expect(store.accepted(CO)).toHaveLength(1);
  });
  it("names every setting that is not right, and takes no two places", async () => {
    await expect(job(["set-up"], {}, { AZURE_AUDIT_COPY_BLOBS: "https://example.com/audit-copy" })).rejects.toThrow(/AZURE_AUDIT_COPY_BLOBS is not .*AZURE_AUDIT_COPY_OWNER_IDENTITY/);
    await expect(job(["set-up"], {}, { ...env, AZURE_AUDIT_COPY_HOST: "made-up.postgres.database.azure.com" })).rejects.toThrow("both set");
    expect(store.calls).toEqual([]);
  });
});

describe("the template of the files", () => {
  const bicep = readFileSync("infra/azure/services/auditCopy-files.bicep", "utf8"), resource = (name: string) => new RegExp(`^resource ${name} [\\s\\S]*?\\n}`, "m").exec(bicep)![0];
  it("makes the two containers the program knows, each with a rule that lets files grow", () => {
    expect(COPY_BLOBS.test(COPY_URL)).toBe(true);
    for (const [name, container] of [["rows", ROWS], ["accepted", ACCEPTED]] as const) {
      expect(resource(name)).toContain(`name: '${container}'`);
      expect(resource(name)).toContain("properties: { immutabilityPeriodSinceCreationInDays: keepDays, allowProtectedAppendWrites: true }");
    }
  });
  it("gives the server what it asks that it has, and no more: adding to the rows, reading what was accepted; the job the other way round", () => {
    const given = [...bicep.matchAll(/^resource (\w+) 'Microsoft\.Authorization\/roleAssignments@/gm)].map((m) => { const r = resource(m[1]!); return [/scope: (\w+)/.exec(r)![1], /principalId: (\w+)\./.exec(r)![1], /'Microsoft\.Authorization\/roleDefinitions', role\.(\w+)/.exec(r)![1]].join(" "); });
    expect(given.sort()).toEqual(["accepted owner adds", "accepted server readBlobs", "registry owner pullImages", "rows owner readBlobs", "rows server adds"]);
  });
  it("the role that only adds is the one the owner's script makes, and it has no write, no delete and nothing of the container but reading it", () => {
    const id = /^param addsRole string = '([0-9a-f-]{36})'/m.exec(bicep)![1]!, owner = readFileSync("infra/azure/owner.sh", "utf8"), deploy = readFileSync("infra/azure/deploy.sh", "utf8");
    expect([owner.includes(id), deploy.includes(id)]).toEqual([true, true]);
    const made = /jq -nc --arg n "\$ADDS_NAME"[^\n]*/.exec(owner)![0];
    expect(made.match(/Microsoft\.Storage[\w./]+/g)).toEqual(["Microsoft.Storage/storageAccounts/blobServices/containers/read", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/read", "Microsoft.Storage/storageAccounts/blobServices/containers/blobs/add/action"]);
  });
});
