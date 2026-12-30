// The backup's containers without Azure (cloud/node-host/azure/backupStore.ts): they keep files as Azure Blob Storage does under the
// rule of infra/azure/services/backup.bicep, so written once and never changed, and list what stands at their top. Bytes, not text.
import type { TokenSource } from "../../cloud/node-host/managedIdentity.js";
import type { Fetch } from "../../cloud/node-host/azure/fraudLabRecord.js";

const ACCOUNT = "https://purserblobstest.blob.core.windows.net";
export const SETS = `${ACCOUNT}/backups`, DRILLS = `${ACCOUNT}/backup-drills`;
export const BACKUP = { AZURE_BACKUP_SETS: SETS, AZURE_BACKUP_DRILLS: DRILLS, AZURE_BACKUP_IDENTITY: "00000000-0000-4000-8000-00000000c0de" };
export const token: TokenSource = { get: async () => "token-of-the-test", forget: () => undefined };

export class FakeBlobs {
  readonly files = new Map<string, { bytes: Buffer; sha256: string | null }>();
  /** Every call: method and place, as "PUT backups/<name>". */
  readonly asked: string[] = [];
  /** Before a call is answered; a status and a code are the answer in its place, "lost" loses the answer of a write that was done. */
  before: (method: string, place: string) => Promise<[number, string] | "lost" | void> | [number, string] | "lost" | void = () => undefined;
  /** The container's own rule that a file is never changed. */
  rule = true;
  /** So many names on one page of a list. */
  page = 5_000;
  constructor(private readonly token = "token-of-the-test") {}

  /** The names in one container, without it. */
  names(url: string): string[] { const c = `${new URL(url).pathname.slice(1)}/`; return [...this.files.keys()].filter((k) => k.startsWith(c)).map((k) => k.slice(c.length)); }
  read(url: string, name: string): Buffer { return this.files.get(`${new URL(url).pathname.slice(1)}/${name}`)!.bytes; }
  /** As only a hand with more rights than ours could. */
  change(url: string, name: string, to: Buffer | null): void { const k = `${new URL(url).pathname.slice(1)}/${name}`; if (to) this.files.set(k, { bytes: to, sha256: null }); else this.files.delete(k); }

  readonly fetch: Fetch = async (url, init) => {
    const u = new URL(url), method = init.method ?? "GET", h = new Headers(init.headers), place = decodeURIComponent(u.pathname.slice(1));
    this.asked.push(`${method} ${place}`);
    const no = (status: number, code: string): Response => new Response(method === "HEAD" ? null : "<Error/>", { status, headers: { "x-ms-error-code": code } });
    if (init.signal?.aborted) throw init.signal.reason;
    const stopped = new Promise<never>((_, fail) => { init.signal?.addEventListener("abort", () => { fail(init.signal!.reason as Error); }, { once: true }); });
    stopped.catch(() => undefined);
    const instead = await Promise.race([Promise.resolve(this.before(method, place)), stopped]);
    if (Array.isArray(instead)) return no(...instead);
    if (h.get("authorization") !== `Bearer ${this.token}` || !h.get("x-ms-version")) return no(403, "AuthorizationFailure");
    if (u.searchParams.get("comp") === "list") return this.list(place, u.searchParams);
    const f = this.files.get(place);
    if (method === "PUT") {
      if (h.get("x-ms-blob-type") !== "BlockBlob") return no(400, "InvalidHeaderValue");
      if (f && h.get("if-none-match") === "*") return no(409, "BlobAlreadyExists");
      if (f && this.rule) return no(409, "BlobImmutableDueToPolicy");
      this.files.set(place, { bytes: Buffer.from(init.body as unknown as Uint8Array), sha256: h.get("x-ms-meta-sha256") });
      if (instead === "lost") throw new TypeError("fetch failed");
      return new Response(null, { status: 201 });
    }
    if (!f) return no(404, "BlobNotFound");
    if (method === "HEAD") return new Response(null, { headers: { "content-length": String(f.bytes.byteLength), ...(f.sha256 ? { "x-ms-meta-sha256": f.sha256 } : {}) } });
    return method === "GET" ? new Response(f.bytes as unknown as BodyInit) : no(400, "UnsupportedHttpVerb");
  };

  private list(container: string, q: URLSearchParams): Response {
    if (q.get("delimiter") !== "/") return new Response("<Error/>", { status: 400, headers: { "x-ms-error-code": "InvalidQueryParameterValue" } });
    const top = [...new Set([...this.files.keys()].filter((k) => k.startsWith(`${container}/`)).map((k) => { const n = k.slice(container.length + 1), at = n.indexOf("/"); return at < 0 ? n : n.slice(0, at + 1); }))].sort();
    const from = Number(q.get("marker") ?? 0), some = top.slice(from, from + this.page), next = from + this.page < top.length ? String(from + this.page) : "";
    const one = (n: string) => (n.endsWith("/") ? `<BlobPrefix><Name>${n}</Name></BlobPrefix>` : `<Blob><Name>${n}</Name><Properties><Content-Length>1</Content-Length></Properties></Blob>`);
    return new Response(`<?xml version="1.0" encoding="utf-8"?><EnumerationResults><Blobs>${some.map(one).join("")}</Blobs><NextMarker>${next}</NextMarker></EnumerationResults>`);
  }
}
