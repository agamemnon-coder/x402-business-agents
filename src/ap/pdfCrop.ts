// A small part of a scanned page, as a picture of its own and larger (1 January 2027): the line with the supplier's name, the
// number or the account, so that another reader looks at those letters and at nothing else (./closeUp.ts), and a person too.
//
// A scan is one picture that fills its page. Anything else gives no cut: a page drawn in lines, a page turned on its side, two
// pictures under the same spot. Then nobody knows which pixels a person sees there, and the scan waits for that person.
//
// cropPages is ONE self-contained function on purpose, as scanPdfText is (./pdfHidden.ts): the locked-down reading process
// runs its source (CROP_SOURCE), so the untrusted file is never opened beside the keys. It names nothing outside itself.

/** Where on a page: fractions of it, from its top left. */
export interface Cut { page: number; x: number; y: number; w: number; h: number }
/** What was cut out: a grey picture (PNG, base64). */
export interface Crop { png: string; width: number; height: number }
/** The parts of unpdf that are used. */
export interface CropLib {
  extractImages(pdf: unknown, page: number): Promise<{ data: Uint8ClampedArray | Uint8Array; width: number; height: number; bounds: { x: number; y: number; width: number; height: number } }[]>;
}
interface CropPdf { numPages: number; getPage(n: number): Promise<{ view: number[]; rotate: number }> }
/** The most cuts asked for at once, and the largest one that is given. */
export const CUTS_MAX = 6, CROP_MAX_SIDE = 1_600;

export async function cropPages(lib: CropLib, pdf: CropPdf, cuts: readonly Cut[], deflate: (b: Uint8Array) => Uint8Array): Promise<(Crop | null)[]> {
  const LONGEST = 1600, TALL = 110;
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; return c >>> 0; });
  const crc = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = table[(c ^ x) & 255]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const u32 = (n: number) => new Uint8Array([n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
  const join = (parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
  const chunk = (type: string, data: Uint8Array) => { const body = join([new Uint8Array([...type].map((c) => c.charCodeAt(0))), data]); return join([u32(data.length), body, u32(crc(body))]); };
  const pages = new Map<number, { grey: Uint8Array; width: number; height: number; at: { x: number; y: number; w: number; h: number } }[] | null>();
  const load = async (n: number) => {
    if (pages.has(n)) return pages.get(n)!;
    let got = null;
    if (n >= 1 && n <= pdf.numPages) {
      const page = await pdf.getPage(n), [x0, y0, x1, y1] = page.view as [number, number, number, number], W = x1 - x0, H = y1 - y0;
      if (page.rotate % 360 === 0 && W > 0 && H > 0) got = (await lib.extractImages(pdf, n)).map((i) => {
        const grey = new Uint8Array(i.width * i.height);
        // On white, as the page is, where the picture lets it through.
        for (let p = 0, q = 0; p < grey.length; p++, q += 4) { const a = i.data[q + 3]! / 255; grey[p] = Math.round((0.299 * i.data[q]! + 0.587 * i.data[q + 1]! + 0.114 * i.data[q + 2]!) * a + 255 * (1 - a)); }
        return { grey, width: i.width, height: i.height, at: { x: (i.bounds.x - x0) / W, y: (y1 - i.bounds.y - i.bounds.height) / H, w: i.bounds.width / W, h: i.bounds.height / H }, upright: Math.abs(Math.log((i.width / i.height) / (i.bounds.width / i.bounds.height))) < 0.05 };
      });
    }
    pages.set(n, got);
    return got;
  };
  const out: (Crop | null)[] = [];
  for (const c of cuts) {
    const x0 = Math.max(0, c.x), y0 = Math.max(0, c.y), x1 = Math.min(1, c.x + c.w), y1 = Math.min(1, c.y + c.h), all = [x0, y0, x1, y1].every(Number.isFinite) && x1 > x0 && y1 > y0 ? await load(c.page) : null;
    const under = (all ?? []).filter((p) => p.at.x < x1 && p.at.x + p.at.w > x0 && p.at.y < y1 && p.at.y + p.at.h > y0), p = under[0] as (typeof under)[0] & { upright?: boolean };
    if (under.length !== 1 || !p.upright) { out.push(null); continue; }
    const px = (v: number, from: number, size: number, n: number) => Math.min(n, Math.max(0, ((v - from) / size) * n));
    const a = Math.floor(px(x0, p.at.x, p.at.w, p.width)), b = Math.ceil(px(x1, p.at.x, p.at.w, p.width)), t = Math.floor(px(y0, p.at.y, p.at.h, p.height)), u = Math.ceil(px(y1, p.at.y, p.at.h, p.height)), w = b - a, h = u - t;
    if (w < 8 || h < 6) { out.push(null); continue; }
    // The darkest and the lightest of it, a few dots aside, become black and white: a grey copy is then as clear as a good one.
    const count = new Uint32Array(256);
    for (let y = t; y < u; y++) for (let x = a; x < b; x++) count[p.grey[y * p.width + x]!]!++;
    const edge = (from: number, step: number) => { let left = Math.ceil(w * h * 0.005), v = from; while (v >= 0 && v < 256 && (left -= count[v]!) > 0) v += step; return v; };
    const lo = edge(0, 1), hi = Math.max(lo + 1, edge(255, -1)), k = Math.min(6, Math.max(1, TALL / h), Math.max(0.1, LONGEST / w)), ww = Math.max(1, Math.round(w * k)), hh = Math.max(1, Math.round(h * k));
    const rows = new Uint8Array((ww + 1) * hh), at = (x: number, y: number) => p.grey[(t + Math.min(h - 1, Math.max(0, y))) * p.width + a + Math.min(w - 1, Math.max(0, x))]!;
    for (let y = 0; y < hh; y++) for (let x = 0; x < ww; x++) {
      const sx = (x + 0.5) / k - 0.5, sy = (y + 0.5) / k - 0.5, ix = Math.floor(sx), iy = Math.floor(sy), fx = sx - ix, fy = sy - iy;
      const v = (at(ix, iy) * (1 - fx) + at(ix + 1, iy) * fx) * (1 - fy) + (at(ix, iy + 1) * (1 - fx) + at(ix + 1, iy + 1) * fx) * fy;
      rows[y * (ww + 1) + 1 + x] = Math.min(255, Math.max(0, Math.round(((v - lo) / (hi - lo)) * 255)));
    }
    const png = join([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", join([u32(ww), u32(hh), new Uint8Array([8, 0, 0, 0, 0])])), chunk("IDAT", deflate(rows)), chunk("IEND", new Uint8Array(0))]);
    let bin = "";
    for (let i = 0; i < png.length; i += 8192) bin += String.fromCharCode(...png.subarray(i, i + 8192));
    out.push({ png: btoa(bin), width: ww, height: hh });
  }
  return out;
}

/** The names a bundler gives a function of its own are kept with a helper; the source that leaves this file brings one along (as ./pdfHidden.ts). */
const nameHelper = (): string => { const named = () => { const purserNamed = () => 0; return purserNamed; }, h = /([A-Za-z_$][\w$]*)\(\s*(?:\(\)\s*=>|function)[^"']*["']purserNamed["']\s*\)/.exec(named.toString())?.[1]; return h ? `const ${h} = (f) => f; ` : ""; };
export const CROP_SOURCE = `const cropPages = (() => { ${nameHelper()}return ${cropPages.toString()}; })();`;
