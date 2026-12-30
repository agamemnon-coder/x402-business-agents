// The fraud lab without Azure (cloud/node-host/azure/fraudLab.ts): a container that keeps files as Azure Blob Storage does under
// the rule of infra/azure/services/fraudLab.bicep, so written once and never changed, and a token of nobody's.
import type { TokenSource } from "../../cloud/node-host/managedIdentity.js";
import type { Fetch } from "../../cloud/node-host/azure/fraudLabRecord.js";

export const LAB = "fraud-lab", RECORDS = "https://purserblobstest.blob.core.windows.net/fraud-lab";
export const token: TokenSource = { get: async () => "token-of-the-test", forget: () => undefined };

/** `lose`: how many answers to a write get lost after it was done. `fail`: what it answers in place of everything, as a status and a code. `token`: the one it takes. */
export function container(o: { token?: string; lose?: number; fail?: () => [number, string] | null } = {}) {
  const files = new Map<string, string>(), asked: { method: string; path: string; headers: Headers }[] = [];
  let lose = o.lose ?? 0;
  const no = (status: number, code: string): Response => new Response("<Error/>", { status, headers: { "x-ms-error-code": code } });
  const fetch: Fetch = async (url, init) => {
    const method = init.method ?? "GET", headers = new Headers(init.headers), path = url.slice(RECORDS.length + 1);
    asked.push({ method, path, headers });
    const f = o.fail?.();
    if (f) return no(...f);
    if (!url.startsWith(`${RECORDS}/`)) return no(404, "ContainerNotFound");
    if (headers.get("authorization") !== `Bearer ${o.token ?? "token-of-the-test"}` || !headers.get("x-ms-version")) return no(403, "AuthorizationFailure");
    if (method === "GET") return files.has(path) ? new Response(files.get(path)) : no(404, "BlobNotFound");
    if (method !== "PUT" || headers.get("x-ms-blob-type") !== "BlockBlob") return no(400, "InvalidHeaderValue");
    if (files.has(path)) return headers.get("if-none-match") === "*" ? no(409, "BlobAlreadyExists") : no(409, "BlobImmutableDueToPolicy");
    files.set(path, init.body as string);
    if (lose-- > 0) throw new TypeError("fetch failed");
    return new Response(null, { status: 201 });
  };
  return { files, asked, fetch };
}
