// What a file says besides what it shows (src/lib/hiddenData.ts; ASVS 5.0 V14.2.8): the person who uploads it is told
// which kinds, never the data; a photo's is not kept, a PDF stays byte for byte as it was sent.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hiddenIn, hiddenNotice } from "../src/lib/hiddenData.js";
import { withoutPhotoData } from "../src/ap/scan.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf, render } from "./fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

/** An Exif block: a first directory with these tags, and a GPS directory with these. Little or big endian. */
function exif(tags: number[], gps: number[] = [], little = true): Buffer {
  const all = gps.length ? [...tags, 0x8825] : tags, gpsAt = 8 + 2 + 12 * all.length + 4, b = Buffer.alloc(gpsAt + 2 + 12 * gps.length + 4);
  const u16 = (v: number, i: number) => (little ? b.writeUInt16LE(v, i) : b.writeUInt16BE(v, i)), u32 = (v: number, i: number) => (little ? b.writeUInt32LE(v, i) : b.writeUInt32BE(v, i));
  b.write(little ? "II" : "MM", 0, "latin1"); u16(42, 2); u32(8, 4);
  const dir = (at: number, list: number[]) => { u16(list.length, at); list.forEach((t, k) => { const e = at + 2 + 12 * k; u16(t, e); u16(4, e + 2); u32(1, e + 4); u32(t === 0x8825 ? gpsAt : 1, e + 8); }); };
  dir(8, all); if (gps.length) dir(gpsAt, gps);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), b]);
}
const jpeg = (block: Buffer): Buffer => { const len = Buffer.alloc(2); len.writeUInt16BE(block.length + 2); return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, block, Buffer.from("ffda0008010100003f00d2cf20ffd9", "hex")]); };

describe("what a file says besides what it shows", () => {
  it("a PDF that names thousands of authors that are not there is answered at once", () => {
    // Four million bytes, 40,000 of them pointing at an object the file does not have.
    const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from("/Author 7 0 R\n".repeat(40_000)), Buffer.alloc(3_000_000, 0x31)]), at = Date.now();
    expect(hiddenIn(pdf)).toEqual([]);
    expect(Date.now() - at).toBeLessThan(5_000);
  });

  it("a photo with a place in it is named, in either byte order; one with only a GPS version number is not", () => {
    for (const little of [true, false]) expect(hiddenIn(jpeg(exif([0x010f, 0x0132], [1, 2, 3, 4], little)))).toEqual(["place", "time", "device"]);
    expect(hiddenIn(jpeg(exif([0x0112], [0])))).toEqual([]);
    expect(hiddenNotice(jpeg(exif([0x013b], [2])))).toEqual({ parts: ["place", "person"], kept: false, en: "This photo also said where it was taken and who made it. Purser did not keep that.",
      nl: "In deze foto stond ook waar hij gemaakt is en wie hem maakte. Dat heeft Purser niet bewaard." });
  });

  it("says so truthfully: what is kept of a photo holds none of it", () => {
    const photo = jpeg(exif([0x0110], [2, 4]));
    expect(hiddenIn(withoutPhotoData(photo))).toEqual([]);
  });

  it("a PDF: its author, and a photo inside it; an empty author, a plain PDF, XML and cut-off or hostile bytes say nothing", async () => {
    expect(hiddenIn(await pdfOf(EN))).toEqual([]);
    const named = await render((d) => { d.text("x"); }, { info: { Author: "J. Jansen" } as PDFKit.DocumentInfo });
    expect(hiddenNotice(named)).toMatchObject({ parts: ["person"], kept: true });
    expect(JSON.stringify(hiddenNotice(named))).not.toContain("Jansen");
    expect(hiddenIn(Buffer.concat([Buffer.from("%PDF-1.4\n"), jpeg(exif([], [2]))]))).toEqual(["place"]);
    for (const empty of ["%PDF-1.4 /Author ()", "%PDF-1.4 /Author (  )", "%PDF-1.4 /Author <FEFF>"]) expect(hiddenIn(Buffer.from(empty)), empty).toEqual([]);
    expect(hiddenIn(Buffer.from("<Invoice>Exif\0\0II*\0</Invoice>"))).toEqual([]);
    const full = jpeg(exif([0x010f], [2]));
    for (let n = 0; n < full.length; n++) expect(() => hiddenIn(full.subarray(0, n))).not.toThrow();
    const lying = Buffer.from(full); lying.fill(0xff, 14, 30);
    expect(() => hiddenIn(lying)).not.toThrow();
  });
});

describe("at upload", () => {
  let c: TestCloud, t: TestTenant;
  beforeAll(async () => { c = testCloud({ engine: true }); t = await c.tenant("acme"); }, 60_000);
  afterAll(() => c.close());
  const send = (bytes: Buffer, filename: string) => c.req("POST", "/v1/engine/documents", { key: t.session, body: { filename, mime: "application/pdf", base64: bytes.toString("base64") } });

  it("the answer names the kinds and both languages, the document kept is the same file, and a second copy says nothing more", async () => {
    const plain = await send(await pdfOf(EN), "plain.pdf");
    expect([plain.status, plain.json.hidden]).toEqual([200, undefined]);
    const named = await render((d) => { for (const l of EN.replace(/BT-\d+/g, "BT-99").split("\n")) d.text(l); }, { info: { Author: "J. Jansen" } as PDFKit.DocumentInfo });
    const r = await send(named, "named.pdf");
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.hidden).toMatchObject({ parts: ["person"], kept: true, en: expect.stringContaining("stays as it was sent"), nl: expect.stringContaining("blijft zoals") });
    expect(JSON.stringify(r.json)).not.toContain("Jansen");
    expect((await c.req("POST", "/v1/engine/sync", { key: t.session })).status).toBe(200);
    const kept = await c.fetch(`${new URL(c.env.origin).origin}/v1/documents/${r.json.sha256 as string}`, { headers: { authorization: `Bearer ${t.session}` } });
    expect(Buffer.from(await kept.arrayBuffer()).equals(named)).toBe(true);
    expect((await send(named, "named.pdf")).json.hidden).toBeUndefined();
  }, 60_000);
});
