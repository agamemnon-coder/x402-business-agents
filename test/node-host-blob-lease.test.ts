// The lease of the Node host on an Azure blob (cloud/node-host/blobLease.ts) and the token of the managed identity it asks
// with (managedIdentity.ts). The store is a stand-in that keeps Microsoft's own table of outcomes; no network. The claim
// throughout: a host that does not know whether it holds the lease does not act as if it does.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { blobLease } from "../cloud/node-host/blobLease.js";
import { LeaseKeeper } from "../cloud/node-host/lease.js";
import { managedIdentity, type TokenSource } from "../cloud/node-host/managedIdentity.js";
import { FakeBlobStore } from "./support/fakeBlobStore.js";

const URL_ = "https://madeupaccount.blob.core.windows.net/lease/host";
const TTL = 60_000;
const clock = () => { const t = { wall: 1_000_000, steady: 5_000 }; return { t, wall: () => t.wall, steady: () => t.steady, pass: (ms: number) => { t.wall += ms; t.steady += ms; } }; };
const token = (t = "good"): TokenSource & { forgot: number } => ({ forgot: 0, get: async () => t, forget() { this.forgot++; } });
const rig = () => {
  const c = clock(), store = new FakeBlobStore(c.wall);
  return { c, store, one: () => blobLease({ url: URL_, token: token(), fetch: store.fetch, timeoutMs: 20 }) };
};

describe("a lease on an Azure blob", () => {
  it("is taken, renewed and given back, over https, with a token and no key; the blob is made on first use", async () => {
    const { c, store, one } = rig(), l = one();
    const mine = await l.acquire(TTL);
    expect(mine).toMatch(/^[0-9a-f-]{36}$/);
    expect(store.asked.map((a) => [a.method, a.url.slice(URL_.length), a.headers["x-ms-lease-action"] ?? a.headers["if-none-match"]])).toEqual([["PUT", "?comp=lease", "acquire"], ["PUT", "", "*"], ["PUT", "?comp=lease", "acquire"]]);
    expect(store.asked.every((a) => a.headers.authorization === "Bearer good" && a.headers["x-ms-version"] && a.headers["x-ms-date"])).toBe(true);
    expect(store.lease).toMatchObject({ id: mine, seconds: 60 });
    c.pass(50_000);
    expect(await l.renew(mine!, TTL)).toBe(true);
    expect(store.lease!.until).toBe(c.wall() + TTL);
    await l.release(mine!);
    expect(store.lease).toBeNull();
    expect(await one().acquire(TTL)).not.toBeNull();
  });

  it("held by another: null, and nothing of the other's is touched; over in its time, the next host has it", async () => {
    const { c, store, one } = rig(), a = one(), b = one();
    const first = await a.acquire(TTL);
    c.pass(59_999);
    expect(await b.acquire(TTL)).toBeNull();
    expect(store.lease!.id).toBe(first);
    c.pass(1);
    const second = await b.acquire(TTL);
    expect(second).not.toBeNull();
    // The one before it: not its lease any more, and giving it back takes nothing from the new one.
    expect(await a.renew(first!, TTL)).toBe(false);
    await a.release(first!);
    expect(store.lease!.id).toBe(second);
    expect(await b.renew(second!, TTL)).toBe(true);
  });

  it("the same store asked twice never gets the lease twice", async () => {
    const { one } = rig(), l = one();
    expect(await l.acquire(TTL)).not.toBeNull();
    expect(await l.acquire(TTL)).toBeNull();
  });

  it("two hosts that find no blob at the same moment: one has the lease", async () => {
    const { store, one } = rig();
    const got = await Promise.all([one().acquire(TTL), one().acquire(TTL)]);
    expect(got.filter((t) => t !== null)).toEqual([store.lease!.id]);
  });

  it("broken by hand, or its blob or container deleted: not ours any more", async () => {
    for (const gone of [(s: FakeBlobStore) => { s.lease!.broken = true; }, (s: FakeBlobStore) => { s.exists = false; }, (s: FakeBlobStore) => { s.hasContainer = false; }]) {
      const { store, one } = rig(), l = one(), mine = await l.acquire(TTL);
      gone(store);
      expect(await l.renew(mine!, TTL)).toBe(false);
    }
  });

  it.each([
    ["no answer in time", "silent", "no answer from where it is kept (TimeoutError)"],
    ["an answer lost on the way", "acts", "no answer from where it is kept (TimeoutError)"],
    ["500", { status: 500, code: "InternalError" }, "answered 500 InternalError"],
    ["503", { status: 503, code: "ServerBusy" }, "answered 503 ServerBusy"],
    ["403", { status: 403, code: "AuthorizationPermissionMismatch" }, "answered 403 AuthorizationPermissionMismatch"],
    ["a conflict that is not about the lease", { status: 409, code: "OperationTimedOut" }, "answered 409 OperationTimedOut"],
    ["a 404 of something in between", { status: 404 }, "answered 404"],
    ["a yes with another number", { status: 202 }, "answered 202"],
  ] as const)("%s: not known, so it is thrown: neither taken, nor renewed, nor lost", async (_what, instead, words) => {
    const { store, one } = rig(), l = one(), mine = await l.acquire(TTL);
    store.next.push(instead);
    await expect(l.renew(mine!, TTL)).rejects.toThrow(`the lease could not be renewed: `);
    store.next.push(instead);
    await expect(l.renew(mine!, TTL)).rejects.toThrow(words);
    await l.release(mine!);
    store.next.push(instead);
    await expect(one().acquire(TTL)).rejects.toThrow("the lease could not be taken: ");
  });

  it("a 201 for another lease than the one asked for is no lease", async () => {
    const { store, one } = rig();
    store.next.push({ status: 201 });
    await expect(one().acquire(TTL)).rejects.toThrow("the lease could not be taken");
  });

  it("the token was refused: a new one is asked for next time", async () => {
    const { store } = rig(), t = token();
    const l = blobLease({ url: URL_, token: t, fetch: store.fetch }), mine = await l.acquire(TTL);
    store.next.push({ status: 401, code: "InvalidAuthenticationInfo" });
    await expect(l.renew(mine!, TTL)).rejects.toThrow("answered 401");
    expect(t.forgot).toBe(1);
  });

  it("is refused for a time, or an address, that a blob's lease cannot have", async () => {
    const { one } = rig();
    for (const ms of [14_000, 61_000, 15_500, Number.NaN]) await expect(one().acquire(ms)).rejects.toThrow("15 to 60 whole seconds");
    const l = one(), mine = await l.acquire(TTL);
    await expect(l.renew(mine!, 30_000)).rejects.toThrow("the time it was taken for");
    for (const url of ["http://madeupaccount.blob.core.windows.net/lease/host", "https://example.test/lease/host", `${URL_}?sig=x`, "https://madeupaccount.blob.core.windows.net.example.test/lease/host"]) expect(() => blobLease({ url, token: token() })).toThrow("not one blob of Azure's");
  });
});

describe("the host's keeper on such a lease", () => {
  it("a store that is away lets no call to a bank through, and the lease ends by the host's own clock before another can have it", async () => {
    const { c, store, one } = rig(), k = await LeaseKeeper.take(one(), { clock: c });
    for (const instead of ["silent", { status: 503, code: "ServerBusy" }] as const) {
      store.next.push(instead);
      await expect(k.confirm()).rejects.toThrow("the lease could not be renewed");
    }
    // A short one is outlived.
    await k.confirm();
    c.pass(54_000);
    expect(() => { k.check(); }).toThrow("it was not renewed in time");
    expect(await one().acquire(TTL)).toBeNull();
    // The store would still renew it, since nobody else took it: this host does not come back.
    c.pass(10_000);
    await expect(k.confirm()).rejects.toThrow("not renewed in time");
    expect(await one().acquire(TTL)).not.toBeNull();
  });

  it("taken over while it stood still: the next confirmation says so, and is told once", async () => {
    const { c, store, one } = rig(), k = await LeaseKeeper.take(one(), { clock: c }), told: string[] = [];
    k.onLost((why) => { told.push(why); });
    store.lease!.until = c.wall();
    const next = await LeaseKeeper.take(one(), { clock: c });
    await expect(k.confirm()).rejects.toThrow("another host has it");
    await expect(k.confirm()).rejects.toThrow("another host has it");
    expect(told).toEqual(["another host has it"]);
    await next.confirm();
    await next.release();
  });
});

describe("the managed identity's token", () => {
  let server: ReturnType<typeof createServer> | null = null;
  afterEach(() => { server?.closeAllConnections(); server?.close(); server = null; });
  async function identity(answer: (q: IncomingMessage, r: ServerResponse) => void, now = () => 1_000_000) {
    const asked: string[] = [];
    server = createServer((q, r) => { asked.push(`${q.url} ${q.headers["x-identity-header"] as string}`); answer(q, r); });
    await new Promise<void>((ok) => { server!.listen(0, "127.0.0.1", ok); });
    const env = { IDENTITY_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/msi/token`, IDENTITY_HEADER: "of-this-container" };
    return { asked, source: managedIdentity({ resource: "https://storage.azure.com/", clientId: "a-client", env, now, timeoutMs: 200 }) };
  }
  const says = (r: ServerResponse, body: unknown, status = 200) => { r.statusCode = status; r.end(typeof body === "string" ? body : JSON.stringify(body)); };

  it("is asked for as Container Apps wants it, and kept until shortly before its end", async () => {
    let t = 1_000_000, n = 0;
    const { asked, source } = await identity((_q, r) => { says(r, { access_token: `tok-${++n}`, expires_on: String((t + 3_600_000) / 1000) }); }, () => t);
    expect([await source.get(), await source.get()]).toEqual(["tok-1", "tok-1"]);
    expect(asked).toEqual(["/msi/token?api-version=2019-08-01&resource=https%3A%2F%2Fstorage.azure.com%2F&client_id=a-client of-this-container"]);
    t += 3_600_000 - 299_000;
    expect(await source.get()).toBe("tok-2");
    source.forget();
    expect(await source.get()).toBe("tok-3");
  });

  it("the one at hand is used to its end when no new one comes, and not after it", async () => {
    let t = 1_000_000, down = false;
    const { source } = await identity((_q, r) => { if (down) says(r, "no", 500); else says(r, { access_token: "tok", expires_on: (t + 3_600_000) / 1000 }); }, () => t);
    await source.get();
    down = true;
    t += 3_599_000;
    expect(await source.get()).toBe("tok");
    t += 1_000;
    await expect(source.get()).rejects.toThrow("the managed identity gave no token: it answered 500");
  });

  it("no answer, an answer without a token, or no identity at all: thrown, and what it said is not repeated", async () => {
    for (const body of ["secret words", { access_token: 5 }, { access_token: "x\r\ny", expires_on: 9e9 }, { access_token: "tok", expires_on: 1 }]) {
      const { source } = await identity((_q, r) => { says(r, body); });
      const e = await source.get().catch((x: unknown) => String(x));
      expect(e).toContain("the managed identity gave no token");
      expect(e).not.toContain("secret words");
      server!.close();
    }
    const { source } = await identity(() => undefined);
    await expect(source.get()).rejects.toThrow("the managed identity gave no token");
    expect(() => managedIdentity({ resource: "r", clientId: "c", env: {} })).toThrow("no managed identity");
  });
});
