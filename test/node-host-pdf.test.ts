// A PDF on Purser's Node server is opened in a process of its own (cloud/node-host/pdf.ts). Refused first: without the library
// beside the program the server does not start; a PDF that takes endless time, or all memory, is refused and this process goes
// on; and no later caller (the engines, when they open) puts the reading back into this process. What that process itself may
// not do is in test/pdf-process-reader.test.ts; that the built server uses it, in test/node-host-http.test.ts. No network.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { readPdfsApart } from "../cloud/node-host/pdf.js";
import { pdfCrops, pdfText, usePdfReader } from "../src/ap/pdfText.js";
import { processPdfCropper, processPdfReader } from "../src/ap/pdfTextProcess.js";
import { readPdfInline } from "../src/ap/pdfTextInline.js";
import { paperOf } from "../src/evals/scanPaper.js";
import { pageOfPictures, pdfOf } from "./fakes/pdf.js";

const dir = mkdtempSync(join(tmpdir(), "node-host-pdf-"));
mkdirSync(join(dir, "app/node_modules"), { recursive: true });
symlinkSync(resolve("node_modules/unpdf"), join(dir, "app/node_modules/unpdf"));
afterEach(() => { usePdfReader(null); });
afterAll(() => { rmSync(dir, { recursive: true, force: true }); });

describe("a PDF on the Node server", { timeout: 60_000 }, () => {
  it("without the library beside the program there is no reading at all, here or apart", () => {
    expect(() => readPdfsApart(dir)).toThrow(/PDF library is not beside the program/);
  });

  it("one that takes too long, or more memory than it is given, is refused; the next one is read", async () => {
    readPdfsApart(join(dir, "app"), { timeoutMs: 1 });
    await expect(pdfText(await pdfOf("Invoice 1"))).rejects.toThrow(/took longer than/);
    readPdfsApart(join(dir, "app"), { heapMb: 4 });
    await expect(pdfText(await pdfOf("Invoice 2"))).rejects.toThrow(/PDF reader stopped .*more than 4 MB is refused/);
    readPdfsApart(join(dir, "app"));
    expect((await pdfText(await pdfOf("Invoice 4711"))).text).toContain("Invoice 4711");
    await expect(pdfText(Buffer.from("%PDF-1.7 no more"))).rejects.toThrow();
  });

  it("one whose pictures open to more than the process may hold is stopped while it opens them, though its script stays small; one large picture is not", async () => {
    readPdfsApart(join(dir, "app"));
    const cut = [{ page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.05 }], crop = processPdfCropper({ unpdf: realpathSync("node_modules/unpdf/dist/index.mjs") });
    // By the look at its size, or by the machine itself where that ran out first: then too it is this process that goes.
    await expect(crop(pageOfPictures(8, 4_000), cut)).rejects.toThrow(/needed more than 420 MB of memory|stopped \(SIGKILL\)/);
    expect(await pdfCrops(pageOfPictures(8, 4_000), cut)).toEqual([null]);
    await expect(crop(pageOfPictures(1, 4_000), cut)).resolves.toHaveLength(1);
    await expect(processPdfReader({ processMb: 60 })(await pdfOf("Invoice 5"), 1)).rejects.toThrow(/needed more than 60 MB/);
    expect((await pdfText(await pdfOf("Invoice 6"))).text).toContain("Invoice 6");
  });

  it("it stays so when an engine opens later and asks for its own reader; a line of a scan is cut out there too", async () => {
    readPdfsApart(join(dir, "app"), { timeoutMs: 1 });
    usePdfReader(readPdfInline);
    await expect(pdfText(await pdfOf("Invoice 3"))).rejects.toThrow(/took longer than/);
    readPdfsApart(join(dir, "app"));
    const [crop] = await pdfCrops((await paperOf("Zeeland Verpakkingen B.V.\nInvoice ZV-4471", "clean", 1)).pdf, [{ page: 1, x: 0.1, y: 0.1, w: 0.3, h: 0.1 }]);
    expect([crop?.png.startsWith("iVBORw0KGgo"), crop!.width > crop!.height]).toEqual([true, true]);
  });
});
