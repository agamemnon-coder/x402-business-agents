// A stand-in for Azure Blob Storage as the copy of the audit logs uses it (cloud/node-host/azure/auditCopyBlobs.ts): append blobs, a
// container's rule against changes, and each identity's rights on each container. It answers as Microsoft documents it
// (learn.microsoft.com, read 30 Dec 2026):
//   rights     rest/api/storageservices/authorize-with-azure-active-directory: a new blob and an added block need `add` or `write`,
//              an overwrite, metadata need `write`; without the right 403 AuthorizationPermissionMismatch, whether or not there is
//              such a blob. That this comes before "not there" is on no page: only Azure can show it
//   additions  append-block: only at x-ms-blob-condition-appendpos, else 412; 50,000 of them (`full`), then 409; all or nothing
//   the rule   azure/storage/blobs/immutable-container-level-worm-policies: a new blob may be made; a change, a deletion and a change
//              of metadata are 409; an addition too, unless the rule allows protected append writes
// A test can put anything in the place of an answer.
import type { TokenSource } from "../../cloud/node-host/managedIdentity.js";
import type { Fetch } from "../../cloud/node-host/azure/fraudLabRecord.js";

export const COPY_URL = "https://purserblobstest.blob.core.windows.net/audit-copy";
export type BlobRight = "read" | "add" | "write" | "delete" | "manage";
interface Blob { type: string; bytes: Buffer; blocks: number; etag: number; meta: Record<string, string> }
interface Container { rule: "grows" | "fixed" | "none"; rights: Record<string, BlobRight[]> }
export interface Call { method: string; container: string; name: string; what: "container" | "lease" | "properties" | "tail" | "make" | "append" | "metadata" | "delete" | "other"; body: string; headers: Headers }
/** In the place of the store's own answer: a status and a code; or its own, done and then lost; or a whole answer. */
export type Instead = [number, string] | "lost" | "silence" | Response | void;

const ROWS = "audit-copy", ACCEPTED = "audit-copy-accepted", GENESIS = "0".repeat(64);
const pad = (n: number, w: number): string => String(n).padStart(w, "0");
export interface CopyRow { restart: number; seq: number; prev: string; hash: string }

export class FakeCopyBlobs {
  readonly blobs = new Map<string, Blob>();
  readonly containers: Record<string, Container> = {
    [ROWS]: { rule: "grows", rights: { server: ["read", "add"], owner: ["read"] } },
    [ACCEPTED]: { rule: "grows", rights: { server: ["read"], owner: ["read", "add"] } },
  };
  readonly calls: Call[] = [];
  /** Asked before a call is answered. */
  before: (c: Call) => Instead | Promise<Instead> = () => undefined;
  /** Asked after it was done, and before it is said. */
  after: (c: Call, own: Response) => Instead | Promise<Instead> = () => undefined;
  /** The account's own fence: closed, nobody gets in, whatever their rights. */
  closed = false;
  private etags = 0;
  constructor(readonly full = 50_000) {}

  token(who: "server" | "owner" | "nobody" = "server"): TokenSource & { forgot: number } { return { forgot: 0, get: async () => `test.${who}`, forget() { this.forgot++; } }; }

  // ---- What is kept, as the tests ask it.

  accepted(company: string): { restart: number; seq: number; hash: string }[] {
    return (this.blobs.get(`${ACCEPTED}/${company}`)?.bytes.toString() ?? "").split("\n").filter(Boolean).map((l) => { const [r, s, hash] = l.split(" "); return { restart: Number(r), seq: Number(s), hash: hash! }; });
  }
  /** Every row there is of a company, by restart and position. */
  rows(company: string): CopyRow[] {
    return [...this.blobs].filter(([k]) => k.startsWith(`${ROWS}/${company}/`)).sort(([a], [b]) => (a < b ? -1 : 1)).flatMap(([k, b]) => b.bytes.toString().split("\n").filter(Boolean).map((l) => { const [s, prev, hash] = l.split(" "); return { restart: Number(k.split("/")[2]), seq: Number(s), prev: prev!, hash: hash! }; }));
  }
  newest(company: string): { restart: number; seq: number; hash: string } {
    const a = this.accepted(company).at(-1) ?? { restart: 0, seq: 0, hash: GENESIS }, c = this.rows(company).filter((r) => r.restart === a.restart).at(-1);
    return c ? { restart: c.restart, seq: c.seq, hash: c.hash } : a;
  }
  files(company: string): string[] { return [...this.blobs.keys()].filter((k) => k.startsWith(`${ROWS}/${company}/`)).map((k) => k.slice(ROWS.length + 1)).sort(); }
  /** As only a hand with more rights than ours could: the rows of a company are these, whatever was there. */
  put(company: string, rows: readonly CopyRow[]): void {
    for (const f of this.files(company)) this.blobs.delete(`${ROWS}/${f}`);
    const accepted = this.accepted(company);
    for (const restart of new Set(rows.map((r) => r.restart))) {
      const text = rows.filter((r) => r.restart === restart).map((r) => `${pad(r.seq, 15)} ${r.prev} ${r.hash}\n`).join("");
      this.file(ROWS, `${company}/${pad(restart, 9)}/${pad((accepted.find((a) => a.restart === restart)?.seq ?? 0) + 1, 15)}`, company, text);
    }
  }
  accept(company: string, all: readonly { restart: number; seq: number; hash: string }[]): void { this.file(ACCEPTED, company, company, all.map((a) => `${pad(a.restart, 9)} ${pad(a.seq, 15)} ${a.hash}\n`).join("")); }
  file(container: string, name: string, company: string, text: string, blocks = 1): void { this.blobs.set(`${container}/${name}`, { type: "AppendBlob", bytes: Buffer.from(text), blocks, etag: ++this.etags, meta: { company } }); }

  // ---- The store.

  readonly fetch: Fetch = async (url, init) => {
    const u = new URL(url), h = new Headers(init.headers), method = init.method ?? "GET", [container = "", ...rest] = decodeURIComponent(u.pathname.slice(1)).split("/"), name = rest.join("/"), comp = u.searchParams.get("comp");
    const what: Call["what"] = u.searchParams.get("restype") === "container" ? (comp === "lease" ? "lease" : "container") : method === "HEAD" ? "properties" : method === "GET" ? "tail" : method === "DELETE" ? "delete"
      : comp === "appendblock" ? "append" : comp === "metadata" ? "metadata" : comp === null ? "make" : "other";
    const c: Call = { method, container, name, what, body: typeof init.body === "string" ? init.body : "", headers: h };
    this.calls.push(c);
    const stopped = new Promise<never>((_, fail) => { const s = init.signal; if (s?.aborted) fail(s.reason as Error); else s?.addEventListener("abort", () => { fail(s.reason as Error); }, { once: true }); });
    stopped.catch(() => undefined);
    const said = async (i: Instead, own: () => Response): Promise<Response> => {
      // A body that never ends is given up with the question, as fetch does it.
      if (i instanceof Response) return i.body && init.signal ? new Response(i.body.pipeThrough(new TransformStream(), { signal: init.signal }), i) : i;
      if (Array.isArray(i)) return this.no(method, ...i);
      if (i === "silence") return stopped;
      const r = own();
      if (i === "lost") throw new TypeError("fetch failed");
      return r;
    };
    const first = await Promise.race([Promise.resolve(this.before(c)), stopped]);
    if (first !== undefined) return said(first, () => this.own(c, init));
    const own = this.own(c, init);
    return said(await Promise.race([Promise.resolve(this.after(c, own)), stopped]), () => own);
  };

  private no(method: string, status: number, code: string): Response { return new Response(method === "HEAD" ? null : "<Error/>", { status, headers: { "x-ms-error-code": code } }); }

  private own({ method, container, name, what, headers: h }: Call, init: RequestInit): Response {
    const no = (status: number, code: string): Response => this.no(method, status, code), k = this.containers[container], who = /^Bearer test\.(server|owner|nobody)$/.exec(h.get("authorization") ?? "")?.[1];
    if (this.closed) return no(403, "AuthorizationFailure");
    if (!who) return no(401, "InvalidAuthenticationInfo");
    if (!h.get("x-ms-version")) return no(400, "MissingRequiredHeader");
    const may = (...any: BlobRight[]): boolean => any.some((r) => k?.rights[who]?.includes(r)), denied = (): Response => no(403, "AuthorizationPermissionMismatch");
    const key = `${container}/${name}`, b = this.blobs.get(key), body = Buffer.from(typeof init.body === "string" ? init.body : "");
    const unmet = (): boolean => { const m = h.get("if-match"); return m !== null && (!b || m !== `"${b.etag}"`); };
    if (what === "container") {
      if (method !== "HEAD" && method !== "GET") return may("manage") ? no(409, "ContainerImmutabilityPolicyLocked") : denied();
      if (!may("read")) return denied();
      return k ? new Response(null, { headers: { "x-ms-has-immutability-policy": String(k.rule !== "none"), "x-ms-has-legal-hold": "false" } }) : no(404, "ContainerNotFound");
    }
    if (what === "lease") return may("manage") ? no(409, "LeaseNotPresentWithContainerOperation") : denied();
    const need: BlobRight[] = what === "properties" || what === "tail" ? ["read"] : what === "delete" ? ["delete"] : what === "append" || (what === "make" && !b) ? ["add", "write"] : ["write"];
    if (!may(...need)) return denied();
    if (!k) return no(404, "ContainerNotFound");
    if (what === "make") {
      if (b && h.get("if-none-match") === "*") return no(409, "BlobAlreadyExists");
      if (b && k.rule !== "none") return no(409, "BlobImmutableDueToPolicy");
      const type = h.get("x-ms-blob-type");
      if (type !== "AppendBlob" && type !== "BlockBlob") return no(400, "InvalidHeaderValue");
      if (type === "AppendBlob" && body.length) return no(400, "InvalidInput");
      this.blobs.set(key, { type, bytes: body, blocks: 0, etag: ++this.etags, meta: h.get("x-ms-meta-company") === null ? {} : { company: h.get("x-ms-meta-company")! } });
      return new Response(null, { status: 201 });
    }
    if (!b) return no(404, "BlobNotFound");
    if (unmet()) return no(412, "ConditionNotMet");
    if (what === "append") {
      if (b.type !== "AppendBlob") return no(409, "InvalidBlobType");
      if (k.rule === "fixed") return no(409, "BlobImmutableDueToPolicy");
      if (b.blocks >= this.full) return no(409, "BlockCountExceedsLimit");
      const at = h.get("x-ms-blob-condition-appendpos"), offset = b.bytes.length;
      if (at !== null && Number(at) !== offset) return no(412, "AppendPositionConditionNotMet");
      Object.assign(b, { bytes: Buffer.concat([b.bytes, body]), blocks: b.blocks + 1, etag: ++this.etags });
      return new Response(null, { status: 201, headers: { "x-ms-blob-append-offset": String(offset), "x-ms-blob-committed-block-count": String(b.blocks) } });
    }
    if (what === "metadata" || what === "delete") {
      if (k.rule !== "none") return no(409, "BlobImmutableDueToPolicy");
      if (what === "delete") this.blobs.delete(key); else b.meta = {};
      return new Response(null, { status: what === "delete" ? 202 : 200 });
    }
    const about = { etag: `"${b.etag}"`, "x-ms-blob-type": b.type, "x-ms-blob-committed-block-count": String(b.blocks), ...Object.fromEntries(Object.entries(b.meta).map(([n, v]) => [`x-ms-meta-${n}`, v])) };
    if (what === "properties") return new Response(null, { headers: { ...about, "content-length": String(b.bytes.length) } });
    const range = /^bytes=(\d+)-(\d+)$/.exec(h.get("range") ?? "");
    if (what !== "tail" || !range) return no(400, "InvalidHeaderValue");
    if (Number(range[1]) >= b.bytes.length) return no(416, "InvalidRange");
    const some = b.bytes.subarray(Number(range[1]), Number(range[2]) + 1);
    return new Response(some as unknown as BodyInit, { status: 206, headers: { ...about, "content-length": String(some.length), "content-range": `bytes ${range[1]}-${Number(range[1]) + some.length - 1}/${b.bytes.length}` } });
  }
}
