// Azure Blob Storage as far as a lease goes, for the tests of cloud/node-host/blobLease.ts: one blob, the table "Outcomes of
// lease operations on blobs by lease state" of Microsoft's Lease Blob page, on a clock of the test's own. No network.
export class FakeBlobStore {
  exists = false;
  hasContainer = true;
  lease: { id: string; until: number; seconds: number; broken?: boolean } | null = null;
  readonly asked: { url: string; method: string; headers: Record<string, string> }[] = [];
  /** What to answer in place of the store, once each, in order: "acts" does it and then says nothing in time. */
  readonly next: ({ status: number; code?: string } | "silent" | "acts")[] = [];
  constructor(readonly now: () => number, readonly token = "good") {}

  readonly fetch = async (url: string, init: RequestInit): Promise<Response> => {
    const headers = init.headers as Record<string, string>;
    this.asked.push({ url, method: init.method!, headers });
    const instead = this.next.shift();
    if (typeof instead === "object") return answer(instead.status, instead.code);
    const r = instead === "silent" ? null : this.act(url, headers);
    if (instead) return new Promise((_ok, no) => { init.signal!.addEventListener("abort", () => { no(init.signal!.reason as Error); }); });
    return r!;
  };

  private act(url: string, h: Record<string, string>): Response {
    if (h.authorization !== `Bearer ${this.token}`) return answer(401, "InvalidAuthenticationInfo");
    if (!this.hasContainer) return answer(404, "ContainerNotFound");
    const held = this.lease && this.lease.until > this.now() ? this.lease : null;
    if (!url.endsWith("?comp=lease")) {
      if (this.exists) return held ? answer(412, "LeaseIdMissing") : answer(409, "BlobAlreadyExists");
      this.exists = true;
      return answer(201);
    }
    if (!this.exists) return answer(404, "BlobNotFound");
    const id = h["x-ms-lease-id"];
    switch (h["x-ms-lease-action"]) {
      case "acquire": {
        const asked = h["x-ms-proposed-lease-id"]!, seconds = Number(h["x-ms-lease-duration"]);
        if (held && held.id !== asked) return answer(409, "LeaseAlreadyPresent");
        this.lease = { id: asked, seconds, until: this.now() + seconds * 1000 };
        return answer(201, undefined, asked);
      }
      case "renew":
        if (!this.lease) return answer(409, "LeaseNotPresentWithLeaseOperation");
        if (this.lease.id !== id) return answer(409, "LeaseIdMismatchWithLeaseOperation");
        if (this.lease.broken) return answer(409, "LeaseIsBrokenAndCannotBeRenewed");
        this.lease.until = this.now() + this.lease.seconds * 1000;
        return answer(200, undefined, id);
      case "release":
        if (this.lease?.id !== id) return answer(409, "LeaseIdMismatchWithLeaseOperation");
        this.lease = null;
        return answer(200);
      default: return answer(400, "InvalidHeaderValue");
    }
  }
}

function answer(status: number, code?: string, id?: string): Response {
  return new Response(status >= 400 ? `<Error><Code>${code}</Code></Error>` : null, { status, headers: { ...(code ? { "x-ms-error-code": code } : {}), ...(id ? { "x-ms-lease-id": id } : {}) } });
}
