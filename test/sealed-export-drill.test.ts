// The drill (docs/security/sealed-export.md): a company takes its export out, sealed; the company, its database and its
// documents are gone; on a clean machine the file is opened with nothing but itself and the passphrase, every SHA-256 is
// compared with what Purser held, and a new Purser takes it in with both hash chains whole. The sealing side is the
// module the console loads, the opening side the opener's own code; test/browser/sealed-export.check.ts does the same
// in a real browser, without a network. And files made by the first version, kept here, must open for ever.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { useCloudPqSecret } from "../cloud/src/pqSigning.js";
import { importTenant, joinStagedExport, verifyChains } from "../cloud/src/restore.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { pushToCloud } from "../src/cloudsync/client.js";
import { verifyManifest } from "../src/crypto/cloudExportManifest.js";
import { openDb } from "../src/db/open.js";
import { postEntry } from "../src/ledger/core.js";
import { openKeyFile } from "../src/sealedout/accountantKey.js";
import { sha256Hex } from "../src/sealedout/bytes.js";
import { sealCompany } from "../src/sealedout/consoleModule.js";
import { BOOKS_TABLES, gather, type Source } from "../src/sealedout/gather.js";
import { openAsAccountant, openOwn } from "../src/sealedout/seal.js";
import { EN, NL } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-11-08T12:00:00Z"), PASS = "a passphrase for this drill only 31";
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "sealed-drill-"));
afterAll(() => { rmSync(dir, { recursive: true, force: true }); useCloudPqSecret(null); });

/** What the console's page hands to the module: the same requests, to the test cloud. */
async function sourceOf(c: TestCloud, t: TestTenant): Promise<Source> {
  const bytes = async (path: string, key?: string) => { const r = await c.req("GET", path.replace("https://cloud.test", ""), key ? { key } : {}); return r.status === 200 ? new Uint8Array(await r.res.arrayBuffer()) : null; };
  const s = await c.req("POST", "/v1/export/staged", { key: t.session });
  const got = async (u: string) => { const b = await bytes(u); if (!b) throw new Error(`no answer for ${u}`); return b; };
  return { manifest: await got(s.json.manifest_url as string), part: got, document: (sha) => bytes(`/v1/documents/${sha}`, t.session) };
}

let sealed: Uint8Array, signer: unknown;
/** What Purser held, by its own hashes, written down before the company was lost. */
let held: { parts: Map<string, string>; documents: string[]; tenant: string };
beforeAll(async () => {
  useCloudPqSecret("test-only-checkpoint-secret-not-a-real-key-0002");
  const c = testCloud(), db = openDb(":memory:"), t = await c.tenant("northwind-drill");
  await ingestDocument(db, { dir, reader: parserOnly, now: () => NOW }, { bytes: await pdfOf(EN), filename: "bergtex.pdf", source: "upload" });
  await ingestDocument(db, { dir, reader: parserOnly, now: () => NOW }, { bytes: await pdfOf(NL), filename: "zeeland.pdf", source: "upload" });
  postEntry(db, { date: "2026-10-09", description: "Software", created_by: "test", lines: [{ account: "6100", debit: 5_000, currency: "EUR" }, { account: "1200", credit: 5_000, currency: "EUR" }] }, NOW);
  await pushToCloud(db, { url: "https://cloud.test", key: t.key, fetch: c.fetch }, NOW);
  const s = await sourceOf(c, t), m = JSON.parse(new TextDecoder().decode(s.manifest)) as { signer: unknown; parts: { table: string; n: number; sha256: string }[]; documents_to_fetch: { sha256: string }[] };
  held = { parts: new Map(m.parts.map((p) => [`${p.table}-${p.n}`, p.sha256])), documents: m.documents_to_fetch.map((d) => d.sha256).sort(), tenant: t.id };
  signer = (await c.req("GET", "/v1/pq/keys", { key: t.key })).json.export_manifest;
  sealed = (await sealCompany(s, { passphrase: PASS })).file;
  // The company, its database and its documents are gone. From here on there is the file and the passphrase.
  c.close();
  db.close();
});

describe("the drill: export, lose the company, open the export on a clean machine", () => {
  it("every part and every document is there, each with the SHA-256 Purser held it under", async () => {
    const { files, index } = await openOwn(sealed, { passphrase: PASS });
    expect(index.company.id).toBe(held.tenant);
    const got = new Map<string, string>();
    for (const f of files) got.set(f.path, await sha256Hex(f.content));
    expect(held.parts.size).toBeGreaterThan(50);
    for (const [name, sha] of held.parts) expect([name, got.get(`books/${name}.json`)]).toEqual([name, sha]);
    expect(held.documents).toHaveLength(2);
    for (const sha of held.documents) expect(got.get(`documents/${sha}.pdf`)).toBe(sha);
    // And nothing else but the manifest and the instructions.
    expect(files.length).toBe(held.parts.size + held.documents.length + 2);
  });

  it("the manifest is still what Purser signed, and a new Purser takes the books in with both chains whole", async () => {
    const { files } = await openOwn(sealed, { passphrase: PASS });
    const text = (p: string) => new TextDecoder().decode(files.find((f) => f.path === p)!.content);
    const manifest = JSON.parse(text("books/manifest.json")) as Parameters<typeof joinStagedExport>[0];
    expect(JSON.stringify(manifest)).not.toMatch(/sig=|x-purser-export-link/);
    const pinned = signer as { ed25519: string; ml_dsa_65: string };
    expect(pinned.ml_dsa_65.length).toBeGreaterThan(2000);
    expect(verifyManifest(manifest, { pinned, partBytes: (n) => files.find((f) => f.path === `books/${n}.json`)?.content ?? null })).toMatchObject({ ok: true });
    const data = joinStagedExport(manifest, (n) => JSON.parse(text(`books/${n}.json`)) as unknown[]);
    expect(await verifyChains(data)).toBeNull();
    const c = testCloud();
    try {
      const t = await c.tenant("northwind-again");
      const docs = Object.fromEntries(files.filter((f) => f.path.startsWith("documents/")).map((f) => [f.path.slice(10, 74), f.content]));
      expect((await importTenant(c.env.sql, c.env.blobs, data, docs, { tenantId: t.id, now: NOW })).documents).toBe(2);
      expect(await verifyChains((await c.req("GET", "/v1/export", { key: t.session })).json as Record<string, unknown>)).toBeNull();
    } finally { c.close(); }
  });
});

describe("gathering an export", () => {
  const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));
  const fake = async (over: Partial<Source> = {}): Promise<Source> => {
    const rows = enc([]), doc = new TextEncoder().encode("a document"), sha = await sha256Hex(rows);
    const part = (table: string) => ({ table, n: 0, rows: 0, bytes: rows.byteLength, sha256: sha, url: `https://cloud.test/${table}` });
    return { manifest: enc({ format: "purser-cloud-export/v3-staged", tenant: { id: "t_northwind", name: "Northwind Outdoor" }, export_id: "x_abcdefghijkl", created_at: NOW.toISOString(),
      parts: [part("invoices"), part("users"), part("security_events"), part("audit_rows")], documents_to_fetch: [{ sha256: await sha256Hex(doc), mime: "application/pdf", size: doc.byteLength, filename: "../../evil.pdf" }] }),
      part: async () => rows, document: async () => doc, ...over };
  };
  it("stops whole when a part or a document is not what the manifest lists, or a request fails", async () => {
    const other = new TextEncoder().encode("other");
    await expect(gather(await fake({ part: async () => other }), "all")).rejects.toMatchObject({ code: "changed" });
    await expect(gather(await fake({ document: async () => other }), "all")).rejects.toMatchObject({ code: "changed" });
    await expect(gather(await fake({ document: async () => { throw new Error("no answer"); } }), "all")).rejects.toThrow("no answer");
    await expect(gather(await fake({ manifest: enc({ parts: [] }) }), "all")).rejects.toMatchObject({ code: "bad_pack" });
  });
  it("names a document that is gone, in the count and in READ-ME.txt; a supplier's file name never names a file", async () => {
    const g = await gather(await fake({ document: async () => null }), "all");
    expect([g.files, g.missing.length]).toEqual([4, 1]);
    expect(new TextDecoder().decode(g.pack)).toContain(`no longer had them (1):\n${g.missing[0]!}`);
    expect(new TextDecoder().decode((await gather(await fake(), "all")).pack)).not.toContain('"path":"../');
  });
  it("an accountant's file has the bookkeeping and no list of people, audit log or security events", async () => {
    const text = new TextDecoder().decode((await gather(await fake(), "books")).pack);
    expect(text).toContain("books/invoices-0.json");
    expect(text).not.toMatch(/books\/(users|security_events|audit_rows)-0\.json/);
    expect(BOOKS_TABLES).not.toContain("users");
  });
});

describe("files made by the first version open for ever (test/fixtures/sealed-export; never made again)", () => {
  const file = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/sealed-export/${n}`, import.meta.url)));
  it("the company's own, with its passphrase and with its passkey", async () => {
    const want = ["READ-ME.txt", "documents/a.pdf"];
    expect((await openOwn(file("own.purser-sealed"), { passphrase: "a made-up passphrase for a fixture 1" })).files.map((f) => f.path)).toEqual(want);
    expect((await openOwn(file("own.purser-sealed"), { passkey: { credentialId: "bWFkZS11cC1jcmVkZW50aWFs", output: new Uint8Array(32).fill(9) } })).files.map((f) => f.path)).toEqual(want);
  });
  it("the accountant's, with the key file made then", async () => {
    const { seed } = await openKeyFile(readFileSync(new URL("./fixtures/sealed-export/accountant.key-file.json", import.meta.url), "utf8"), "a made-up passphrase for a fixture 2");
    const o = await openAsAccountant(file("accountant.purser-sealed"), seed, "bbd914d2ffa540f46397dd3804140cb9");
    expect([o.statement.company_name, o.files.map((f) => f.path)]).toEqual(["Northwind Outdoor", ["READ-ME.txt", "documents/a.pdf"]]);
  });
});
