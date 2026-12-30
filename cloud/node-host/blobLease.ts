// The lease as Azure Blob Storage keeps one (./lease.ts LeaseStore), for hosts on different machines: a lease on one empty
// blob, over plain fetch with the managed identity's token (./managedIdentity.ts). No Azure SDK, no account key.
//   https://learn.microsoft.com/rest/api/storageservices/lease-blob (read 29 Dec 2026): a lease is 15 to 60 seconds, a renewal
//   cannot change that, and of two that ask at once one gets it.
//
// What the store did not say is never taken for a yes. Only 201 is "taken" and 200 "renewed"; only the store's own word that
// the lease is another's, or gone, is "not ours". No answer in time, 5xx, 401, 403 and all the rest are thrown: not known. The
// keeper then lets the call to the bank fail, and its own clock ends the lease if this goes on.
// A blob's lease that ran out can still be renewed while nobody else took it. The keeper's clock has ended it by then, and a
// host that lost it does not come back.
import { randomUUID } from "node:crypto";
import type { LeaseStore } from "./lease.js";
import type { TokenSource } from "./managedIdentity.js";

export interface BlobLeaseOptions {
  /** The blob: https://<account>.blob.core.windows.net/<container>/<name>. It is made, empty, on first use; its container is not. */
  url: string;
  token: TokenSource;
  /** For one request. Several fit in the quarter of a minute between two renewals. */
  timeoutMs?: number;
  /** For the tests. */
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
}

const VERSION = "2023-11-03";
const BLOB = /^https:\/\/[a-z0-9]{3,24}\.blob\.core\.windows\.net\/[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])\/[A-Za-z0-9._-]{1,100}$/;
/** The store's own words that another host has it, now or since. */
const TAKEN = new Set(["LeaseAlreadyPresent", "LeaseIsBreakingAndCannotBeAcquired"]);
const NOT_OURS = new Set(["LeaseIdMismatchWithLeaseOperation", "LeaseNotPresentWithLeaseOperation", "LeaseIsBrokenAndCannotBeRenewed", "BlobNotFound", "ContainerNotFound"]);

export function blobLease(o: BlobLeaseOptions): LeaseStore {
  if (!BLOB.test(o.url)) throw new Error("the lease's address is not one blob of Azure's over https");
  const call = o.fetch ?? ((url: string, init: RequestInit) => fetch(url, init));
  /** The time a lease was taken for, which its renewals cannot change. */
  const takenFor = new Map<string, number>();

  const ask = async (what: string, query: string, headers: Record<string, string>): Promise<{ status: number; code: string; id: string | null }> => {
    const authorization = `Bearer ${await o.token.get()}`;
    let r: Response;
    try {
      r = await call(o.url + query, {
        method: "PUT", redirect: "error", signal: AbortSignal.timeout(o.timeoutMs ?? 5_000),
        headers: { authorization, "x-ms-version": VERSION, "x-ms-date": new Date().toUTCString(), ...headers },
      });
    } catch (e) { throw new Error(`the lease could not be ${what}: no answer from where it is kept (${e instanceof Error ? e.name : "unknown"})`, { cause: e }); }
    await r.body?.cancel().catch(() => undefined);
    if (r.status === 401) o.token.forget();
    return { status: r.status, code: r.headers.get("x-ms-error-code") ?? "", id: r.headers.get("x-ms-lease-id") };
  };
  const unknown = (what: string, a: { status: number; code: string }): Error =>
    new Error(`the lease could not be ${what}: where it is kept answered ${a.status}${/^\w{1,80}$/.test(a.code) ? ` ${a.code}` : ""}`);

  return {
    acquire: async (ttlMs) => {
      const seconds = ttlMs / 1000;
      if (!Number.isInteger(seconds) || seconds < 15 || seconds > 60) throw new Error("a blob's lease is 15 to 60 whole seconds");
      // New for each attempt: with the same one a second attempt would be given what the first may hold.
      const token = randomUUID();
      const take = () => ask("taken", "?comp=lease", { "x-ms-lease-action": "acquire", "x-ms-lease-duration": String(seconds), "x-ms-proposed-lease-id": token });
      let a = await take();
      if (a.status === 404 && a.code === "BlobNotFound") {
        // Made only where there is none. One that is there by now, taken or not, is as good.
        const made = await ask("taken", "", { "x-ms-blob-type": "BlockBlob", "if-none-match": "*" });
        if (![201, 409, 412].includes(made.status)) throw unknown("taken", made);
        a = await take();
      }
      if (a.status === 409 && TAKEN.has(a.code)) return null;
      if (a.status !== 201 || a.id?.toLowerCase() !== token) throw unknown("taken", a);
      takenFor.set(token, ttlMs);
      return token;
    },
    renew: async (token, ttlMs) => {
      if (takenFor.get(token) !== ttlMs) throw new Error("a blob's lease is renewed for the time it was taken for");
      const a = await ask("renewed", "?comp=lease", { "x-ms-lease-action": "renew", "x-ms-lease-id": token });
      if (a.status === 200) return true;
      if ((a.status === 409 || a.status === 404) && NOT_OURS.has(a.code)) return false;
      throw unknown("renewed", a);
    },
    release: async (token) => {
      takenFor.delete(token);
      const a = await ask("given back", "?comp=lease", { "x-ms-lease-action": "release", "x-ms-lease-id": token });
      if (a.status === 200 || ((a.status === 409 || a.status === 404) && NOT_OURS.has(a.code))) return;
      throw unknown("given back", a);
    },
  };
}
