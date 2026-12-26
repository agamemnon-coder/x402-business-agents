// What a file says besides what it shows (ASVS 5.0 V14.2.8, P11-001; 26 Dec 2026): where and when a photo was taken, on which
// phone, and the name of who made a PDF. The person who uploads a file is told at once (cloud/src/engine/routes.ts):
//   - a photo: Purser keeps none of it, it stores a page with the picture alone (src/ap/scan.ts withoutPhotoData);
//   - a PDF: it stays exactly as the supplier sent it, because it is the company's record.
// It reads the file's own bytes and never keeps, logs or answers what it found, only which kinds. A name inside a compressed
// part of a PDF is not seen. Pure: no Node module, so the Worker runs it.

export type HiddenPart = "place" | "time" | "device" | "person";
const ORDER: readonly HiddenPart[] = ["place", "time", "device", "person"];
/** At most this many pictures inside one file are looked at. */
const MAX_PICTURES = 50;
/** And this many authors: each may be an object of its own, looked for in the whole file. */
const MAX_AUTHORS = 20;

const latin1 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return s; };

/** What one Exif block says, read from its first directory; a block that does not parse says nothing. */
function exifParts(b: Uint8Array, at: number, out: Set<HiddenPart>): void {
  const v = new DataView(b.buffer, b.byteOffset + at, Math.min(b.length - at, 0x10000)), mark = v.byteLength >= 8 ? v.getUint16(0) : 0, little = mark === 0x4949;
  if (!little && mark !== 0x4d4d) return;
  const u16 = (i: number): number => (i >= 0 && i + 2 <= v.byteLength ? v.getUint16(i, little) : 0), u32 = (i: number): number => (i >= 0 && i + 4 <= v.byteLength ? v.getUint32(i, little) : 0);
  const tags = (dir: number): Map<number, number> => { const m = new Map<number, number>(); for (let k = 0, n = Math.min(u16(dir), 200); k < n; k++) m.set(u16(dir + 2 + 12 * k), u32(dir + 10 + 12 * k)); return m; };
  const first = tags(u32(4)), gps = first.get(0x8825), more = first.get(0x8769);
  // Latitude and longitude; a GPS part with only its version number says no place.
  if (gps) { const g = tags(gps); if (g.has(2) || g.has(4)) out.add("place"); }
  if (first.has(0x010f) || first.has(0x0110)) out.add("device");
  if (first.has(0x013b)) out.add("person");
  if (first.has(0x0132) || (more && tags(more).has(0x9003))) out.add("time");
}

/** Which kinds of hidden data a picture or a PDF carries, in a fixed order; none for any other file. */
export function hiddenIn(bytes: Uint8Array): HiddenPart[] {
  const text = latin1(bytes), pdf = text.startsWith("%PDF-"), png = text.startsWith("\x89PNG"), jpeg = bytes[0] === 0xff && bytes[1] === 0xd8;
  if (!pdf && !png && !jpeg) return [];
  const out = new Set<HiddenPart>();
  let seen = 0;
  for (let i = text.indexOf("Exif\0\0"); i >= 0 && seen++ < MAX_PICTURES; i = text.indexOf("Exif\0\0", i + 6)) exifParts(bytes, i + 6, out);
  if (png) { const i = text.indexOf("eXIf"); if (i > 0) exifParts(bytes, i + 4, out); if (/tEXt(?:Author|Artist)\0/.test(text)) out.add("person"); }
  if (/exif:GPSLatitude/.test(text)) out.add("place");
  if (/<dc:creator>\s*<rdf:Seq>\s*<rdf:li[^>]*>\s*[^<\s]/.test(text)) out.add("person");
  // The document's own "Author", written as words or as hexadecimal, there or in an object of its own; an empty one names nobody.
  let looked = 0;
  if (pdf) for (const m of text.matchAll(/\/Author\s*(?:(\d{1,9})\s+(\d{1,5})\s+R\b|(?=[(<]))/g)) {
    if (++looked > MAX_AUTHORS) break;
    const at = m[1] ? new RegExp(`(?<!\\d)${m[1]}\\s+${m[2]}\\s+obj\\s*`).exec(text) : null;
    if (m[1] && !at) continue;
    const from = at ? at.index + at[0].length : m.index + m[0].length;
    if (/^(?:\((?!\s*\)|\xfe\xff\s*\))|<(?!<)\s*(?!FEFF\s*>)[0-9A-Fa-f])/i.test(text.slice(from, from + 200))) { out.add("person"); break; }
  }
  return ORDER.filter((p) => out.has(p));
}

const WORDS: Record<HiddenPart, { en: string; nl: string }> = {
  place: { en: "where it was taken", nl: "waar hij gemaakt is" }, time: { en: "when", nl: "wanneer" },
  device: { en: "with which device", nl: "met welk apparaat" }, person: { en: "who made it", nl: "wie hem maakte" },
};
const listed = (w: string[], and: string): string => (w.length < 2 ? w.join("") : `${w.slice(0, -1).join(", ")} ${and} ${w.at(-1)!}`);

/** What the uploader is told, or null when there is nothing to tell: the kinds, whether they stay in the file kept, and the words. */
export function hiddenNotice(bytes: Uint8Array): { parts: HiddenPart[]; kept: boolean; en: string; nl: string } | null {
  const parts = hiddenIn(bytes);
  if (!parts.length) return null;
  const kept = latin1(bytes.subarray(0, 5)) === "%PDF-";
  const en = listed(parts.map((p) => WORDS[p].en), "and"), nl = listed(parts.map((p) => WORDS[p].nl), "en");
  return { parts, kept,
    en: kept ? `This file also says ${en}. It stays as it was sent, because it is your company's record.` : `This photo also said ${en}. Purser did not keep that.`,
    nl: kept ? `In dit bestand staat ook ${nl}. Het blijft zoals het is gestuurd, want het hoort bij je administratie.` : `In deze foto stond ook ${nl}. Dat heeft Purser niet bewaard.` };
}
