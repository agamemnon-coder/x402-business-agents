// The containers of the backup in Azure Blob Storage (./backup.ts, ./backupDrill.ts), over plain fetch with a managed identity's
// token; no key and no SDK. A file is written once: another one of that name is refused here (If-None-Match) and by the container's
// own rule (infra/azure/services/backup.bicep). What the store did not say is thrown, never taken for a yes or for "not there".
//   learn.microsoft.com/rest/api/storageservices/put-blob, .../get-blob, .../list-blobs (read 30 Dec 2026)
import { setTimeout as pause } from "node:timers/promises";
import { cappedText } from "../../../src/lib/cappedBody.js";
import type { TokenSource } from "../managedIdentity.js";
import type { Fetch } from "./fraudLabRecord.js";
import { CONTAINER } from "./mailDrop.js";

export interface BackupStore {
  /** Writes a new file. Throws when that is not known to have happened, or something else stands there. */
  put(name: string, bytes: Uint8Array, sha256: string): Promise<void>;
  /** null: it is not there, in the store's own words. */
  get(name: string): Promise<Response | null>;
  /** The text of a small file; one over `most` bytes is a throw. */
  text(name: string, most: number): Promise<string | null>;
  /** The names at the top of the container, its folders with their slash. */
  top(): Promise<string[]>;
}

export interface BackupStoreOptions { url: string; token: TokenSource; fetch?: Fetch; signal?: AbortSignal; /** For the tests: how long before a second try. */ againMs?: number; timeoutMs?: number }

const VERSION = "2023-11-03", TRIES = 3, MAX_LIST = 8 * 1024 * 1024, PAGES = 20;
/** For one request, and for each MiB it carries. */
const REQUEST_MS = 60_000, A_MIB_MS = 1_000;
const pathOf = (name: string): string => name.split("/").map(encodeURIComponent).join("/");

export function backupStore(o: BackupStoreOptions): BackupStore {
  if (!CONTAINER.test(o.url)) throw new Error("the backup's address is not one container of Azure's over https");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));

  const ask = async (method: string, path: string, more: { headers?: Record<string, string>; body?: Uint8Array } = {}): Promise<Response> => {
    const patient = AbortSignal.timeout((o.timeoutMs ?? REQUEST_MS) + Math.ceil((more.body?.byteLength ?? 0) / 1_048_576) * A_MIB_MS);
    const r = await call(o.url + path, {
      method, redirect: "error", signal: o.signal ? AbortSignal.any([o.signal, patient]) : patient, ...(more.body ? { body: more.body as unknown as BodyInit } : {}),
      headers: { ...more.headers, authorization: `Bearer ${await o.token.get()}`, "x-ms-version": VERSION, "x-ms-date": new Date().toUTCString() },
    });
    if (r.status === 401) o.token.forget();
    return r;
  };
  const failed = (what: string, r: Response): Error => { const code = r.headers.get("x-ms-error-code") ?? ""; return new Error(`the backup's ${what}: the store answered ${r.status}${/^\w{1,80}$/.test(code) ? ` ${code}` : ""}`); };
  const lost = (what: string, e: unknown): Error => new Error(`the backup's ${what}: ${o.signal?.aborted ? "the server is stopping" : `no answer (${e instanceof Error ? e.name : "unknown"})`}`, { cause: e });

  /** Reads are asked again after an answer that says nothing; writes have their own (put). */
  const read = async (what: string, path: string): Promise<Response> => {
    for (let n = 1; ; n++) {
      let why: Error;
      try {
        const r = await ask("GET", path);
        if (r.status < 500 && ![401, 408, 429].includes(r.status)) return r;
        await r.body?.cancel().catch(() => undefined);
        why = failed(what, r);
      } catch (e) { why = lost(what, e); }
      if (n >= TRIES || o.signal?.aborted) throw why;
      await pause((o.againMs ?? 1_000) * n, undefined, { signal: o.signal });
    }
  };
  const get: BackupStore["get"] = async (name) => {
    const r = await read("file could not be read", `/${pathOf(name)}`);
    if (r.status === 200) return r;
    await r.body?.cancel().catch(() => undefined);
    // Only the store's own word for this one file: a container that is gone is not "no such file".
    if (r.status === 404 && r.headers.get("x-ms-error-code") === "BlobNotFound") return null;
    throw failed("file could not be read", r);
  };

  return {
    get,
    text: async (name, most) => {
      const r = await get(name);
      if (!r) return null;
      const text = await cappedText(r as unknown as Request, most);
      if (text === null) throw new Error("the backup's file is larger than one of its kind can be");
      return text;
    },
    put: async (name, bytes, sha256) => {
      const what = "file could not be written";
      // Whether a try before this one may have been taken without a word of it: then what stands there may be our own.
      let maybe = false;
      for (let n = 1; ; n++) {
        let status = 0, why: Error;
        try {
          const r = await ask("PUT", `/${pathOf(name)}`, { body: bytes, headers: { "x-ms-blob-type": "BlockBlob", "if-none-match": "*", "content-type": "application/octet-stream", "x-ms-meta-sha256": sha256 } });
          await r.body?.cancel().catch(() => undefined);
          status = r.status;
          if (status === 201) return;
          why = failed(what, r);
          if (status === 409 || status === 412) {
            if (!maybe) throw new Error("something stands under that name already, and nothing is written over", { cause: why });
            const there = await ask("HEAD", `/${pathOf(name)}`);
            if (there.status === 200 && there.headers.get("x-ms-meta-sha256") === sha256 && Number(there.headers.get("content-length")) === bytes.byteLength) return;
            throw new Error("something else stands under that name, and nothing is written over", { cause: why });
          }
        } catch (e) {
          if (status) throw e;
          why = lost(what, e);
        }
        if (n >= TRIES || o.signal?.aborted || (status > 0 && status < 500 && ![401, 408, 429].includes(status))) throw why;
        maybe ||= status === 0 || status >= 500 || status === 408;
        await pause((o.againMs ?? 1_000) * n, undefined, { signal: o.signal });
      }
    },
    top: async () => {
      const names: string[] = [];
      let marker = "";
      for (let page = 0; page < PAGES; page++) {
        const r = await read("container could not be listed", `?restype=container&comp=list&delimiter=%2F${marker && `&marker=${encodeURIComponent(marker)}`}`);
        if (r.status !== 200) { await r.body?.cancel().catch(() => undefined); throw failed("container could not be listed", r); }
        const xml = await cappedText(r as unknown as Request, MAX_LIST) ?? "";
        if (!xml.includes("<EnumerationResults")) throw new Error("the backup's container could not be listed: its answer cannot be read");
        // Names of our own have nothing in them that XML writes in another way.
        for (const m of xml.matchAll(/<(?:Blob|BlobPrefix)>\s*<Name>([^<]+)<\/Name>/g)) names.push(m[1]!);
        marker = /<NextMarker>([^<]+)<\/NextMarker>/.exec(xml)?.[1]?.replaceAll("&amp;", "&") ?? "";
        if (!marker) return names;
      }
      throw new Error("the backup's container holds more than is looked through");
    },
  };
}
