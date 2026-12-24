// The Dropbox folder for Purser's runner (src/workplace/dropbox.ts), and what every workplace call shares about
// redirects (src/workplace/http.ts), against stand-ins; nothing reaches the network.
import { describe, expect, it } from "vitest";
import { dropboxFolder, listDropboxFolder, pollDropboxFolder } from "../src/workplace/dropbox.js";
import { callBytes, redirectTarget } from "../src/workplace/http.js";
import { driveItemRef, listDriveFolder } from "../src/workplace/listing.js";
import { DROPBOX, refreshingToken, workplaceAuthorizeUrl, WORKPLACE_SCOPES } from "../src/workplace/oauth.js";
import { FakeProviders } from "./fakes/billSources.js";

const token = async () => "t";
const fake = () => { const f = new FakeProviders(); f.live.add("t"); return f; };

describe("Dropbox", () => {
  it("polls the folder: invoice files within the caps, the rest skipped with a reason, nothing written", async () => {
    const f = fake(), pdf = Buffer.from("%PDF-1.7 bill");
    f.files.dropbox = [{ id: "id:a", name: "bill é.pdf", bytes: pdf }, { id: "id:b", name: "notes.txt", bytes: pdf }, { id: "id:c", name: "big.pdf", bytes: pdf, says: 99_000_000 }, { id: "id:d", name: "liar.pdf", bytes: Buffer.alloc(2000), says: 10 }];
    const r = await pollDropboxFolder({ token, fetch: f.fetch, folder: "id:bills", maxBytes: 1000 });
    expect(r.files.map((x) => [x.provider, x.ref, x.filename, x.bytes.length])).toEqual([["dropbox", "id:a", "bill é.pdf", 13]]);
    expect(r.skipped.map((s) => s.filename)).toEqual(["notes.txt", "big.pdf", "liar.pdf"]);
    expect(new Set(f.calls.map((c) => new URL(c.url).pathname))).toEqual(new Set(["/2/files/list_folder", "/2/files/download"]));
  });
  it("follows the cursor, says when the folder is gone, and takes only its own kind of folder id", async () => {
    const f = fake();
    f.files.dropbox = Array.from({ length: 1500 }, (_, i) => ({ id: `id:${i}`, name: `${i}.pdf`, bytes: Buffer.from("x") }));
    expect(await listDropboxFolder({ token, fetch: f.fetch }, "/")).toHaveLength(1500);
    await expect(listDropboxFolder({ token, fetch: f.fetch }, "id:gone")).rejects.toMatchObject({ kind: "not_found" });
    for (const bad of ["/Private", "", "id:../x", "ns:1"]) await expect(dropboxFolder({ token, fetch: f.fetch }, bad)).rejects.toMatchObject({ kind: "invalid" });
  });
  it("asks two read rights with a refresh token, and a token call follows no redirect", async () => {
    const u = new URL(workplaceAuthorizeUrl(DROPBOX, { clientId: "d", redirectUri: "https://x.example/cb" }, { scopes: WORKPLACE_SCOPES.dropbox, state: "s", challenge: "c", offline: true }));
    expect([u.host, u.searchParams.get("scope"), u.searchParams.get("token_access_type")]).toEqual(["www.dropbox.com", "files.metadata.read files.content.read", "offline"]);
    const seen: RequestInit[] = [];
    const src = refreshingToken({ provider: DROPBOX, client: { clientId: "d" }, refreshToken: "r", fetch: (async (_u: unknown, i: RequestInit) => { seen.push(i); return new Response(null, { status: 307, headers: { location: "https://evil.example" } }); }) as never });
    await expect(src()).rejects.toThrow();
    expect(seen).toHaveLength(1);
    expect(seen[0]!.redirect).toBe("manual");
  });
});

describe("redirects of a workplace call", () => {
  const from = "https://graph.microsoft.com/v1.0/x";
  it("only the call's own origin, or https on a named host", () => {
    expect(redirectTarget("/v1.0/y", from)).toBe("https://graph.microsoft.com/v1.0/y");
    expect(redirectTarget("https://a.sharepoint.com/y", from, ["sharepoint.com"])).toBe("https://a.sharepoint.com/y");
    for (const to of [null, "https://a.sharepoint.com/y", "http://10.0.0.1/", "https://[::1]/", "https://evil.example"]) expect(() => redirectTarget(to, from), String(to)).toThrow(/not followed/);
    for (const to of ["http://a.sharepoint.com/", "https://a.sharepoint.com:8443/", "https://xsharepoint.com/", "https://sharepoint.com.evil.example/", "https://u:p@a.sharepoint.com/"]) expect(() => redirectTarget(to, from, ["sharepoint.com"]), to).toThrow(/not followed/);
  });
  it("the bearer stays with its own host, a loop ends, and a write is never redirected", async () => {
    const seen: [string, string | null][] = [];
    const f = (async (u: string, i: RequestInit) => { seen.push([u, new Headers(i.headers).get("authorization")]); return seen.length === 1 ? new Response(null, { status: 302, headers: { location: "https://a.sharepoint.com/file" } }) : new Response("ok"); }) as never;
    await callBytes(from, 10, { token, fetch: f, redirectHosts: ["sharepoint.com"] });
    expect(seen).toEqual([[from, "Bearer t"], ["https://a.sharepoint.com/file", null]]);
    let n = 0;
    const loop = (async () => { n++; return new Response(null, { status: 302, headers: { location: from } }); }) as never;
    await expect(callBytes(from, 10, { token, fetch: loop })).rejects.toMatchObject({ kind: "redirect" });
    expect(n).toBeLessThanOrEqual(4);
    await expect(callBytes(from, 10, { token, fetch: loop, method: "POST" })).rejects.toMatchObject({ kind: "redirect" });
  });
  it("a Drive file id or a drive reference that climbs a path is refused", async () => {
    for (const r of ["..|x", "x|..", "a|b|c", "a", "a/../b?|x"]) expect(() => driveItemRef(r), r).toThrow();
    const f = (async () => Response.json({ files: [{ id: "../../secret", name: "x.pdf", mimeType: "application/pdf" }] })) as never;
    await expect(listDriveFolder({ token, fetch: f }, "folder-bills")).rejects.toMatchObject({ kind: "invalid" });
  });
});
