// The walk for hidden text goes to a pilot's own device, a worker thread and a reading process as its own source text. In the
// deployed Worker that text is minified, and the bundler's helper has another name there: on 29 Dec 2026 no PDF of a pilot's own
// was read on the live site, while every test of the plain source passed. So here the deployed form runs: bundled as wrangler
// bundles it, taken out as text, and run where it can see nothing but itself.
import { build } from "esbuild";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { getDocumentProxy, getResolvedPDFJS, extractText } from "unpdf";
import { afterAll, describe, expect, it } from "vitest";
import { pdfHiddenModule } from "../cloud/src/ownRead.js";
import { ownPdf, plumber, withHiddenNote } from "./fakes/ownInvoices.js";
import { PAPERS } from "./fakes/papers.js";

const dir = mkdtempSync(join(tmpdir(), "purser-minified-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
type Scan = (lib: unknown, pdf: unknown, where?: boolean) => Promise<{ text: string; hidden: { why: string; text: string }[]; scanned: boolean }>;
/** The text a page gets, loaded as a page loads it: a module of its own. */
const load = async (name: string, text: string): Promise<Scan> => { const f = join(dir, `${name}.mjs`); writeFileSync(f, text); return ((await import(pathToFileURL(f).href)) as { scanPdfText: Scan }).scanPdfText; };
const minified = async (o: object): Promise<string> => {
  const out = join(dir, `w${JSON.stringify(o).length}.mjs`);
  await build({ stdin: { contents: 'export { pdfHiddenModule } from "./cloud/src/ownRead.ts";', resolveDir: process.cwd(), loader: "ts" }, bundle: true, format: "esm", platform: "neutral", target: "es2024", outfile: out, logLevel: "silent", ...o });
  return ((await import(pathToFileURL(out).href)) as { pdfHiddenModule(): string }).pdfHiddenModule();
};

describe("the walk for hidden text, as the deployed Worker sends it", () => {
  it.each([["as wrangler deploys it", { minify: true, keepNames: true }], ["minified without names", { minify: true }], ["not minified, names kept", { keepNames: true }], ["as it stands", {}]] as const)("%s: it runs by itself and says the same", async (name, o) => {
    const plain = await load("plain", pdfHiddenModule()), scan = await load(name.replace(/\W/g, "-"), await minified(o)), lib = { getResolvedPDFJS, extractText };
    for (const make of [plumber, withHiddenNote]) {
      const bytes = new Uint8Array(await ownPdf(make)), read = async (f: Scan) => f(lib, await getDocumentProxy(bytes.slice()), true), want = await read(plain), got = await read(scan);
      expect(got).toEqual(want); expect(got.scanned).toBe(true); expect(got.hidden.length > 0).toBe(make === withHiddenNote);
    }
  });
  // And of the papers both readers are held to (test/papers.test.ts), one of each new kind: a font's own drawing, the edge of the page, a picture.
  it("as wrangler deploys it, on papers that ask everything of it", async () => {
    const plain = await load("plain-papers", pdfHiddenModule()), scan = await load("deployed-papers", await minified({ minify: true, keepNames: true })), lib = { getResolvedPDFJS, extractText };
    for (const [id, why] of [["a total whose digits are drawn as others, in a font of the file's own", "drawn"], ["a total whose digits are drawn as others, in a font of small pictures", "drawn"], ["in a font that draws none of its letters", "invisible"], ["beyond the edge of the paper", "clipped"], ["behind a picture", "covered"], ["the digits in a font of the file's own", null]] as const) {
      const bytes = new Uint8Array(await PAPERS.find((p) => p.id === id)!.make()), read = async (f: Scan) => f(lib, await getDocumentProxy(bytes.slice()), true), got = await read(scan);
      expect(got, id).toEqual(await read(plain)); expect([...new Set(got.hidden.map((h) => h.why))], id).toEqual(why ? [why] : []);
    }
  });
  it("the deployed form really has another name for the helper, so this test tests something", async () => {
    const text = await minified({ minify: true, keepNames: true });
    expect(text).not.toMatch(/\b__name\b/); expect(text).toMatch(/const [\w$]+ = \(f\) => f; return/);
  });
});
