// How much a PDF's compressed streams decode to, counted before the PDF reader opens it (the browser's version of
// checkDecodedSize, src/ap/pdfText.ts, which needs Node's zlib), and a hard limit on what the reader itself may take
// while it works. The count believes nothing the file says about itself: not where a stream ends, not its filter's
// spelling. What it can not see before (a file locked with an empty password), the hard limit stops; what neither can,
// the page's time limit ends (it stops the whole worker).

export class TooBig extends Error {}

const EXPANDING = /\/(LZWDecode|LZW|RunLengthDecode|RL)(?![A-Za-z0-9])/;
/** More streams, or a longer description of one, than an invoice of twenty pages has. */
const MAX_STREAMS = 6000, MAX_DICT = 65_536;
/** Points in all the pictures together: two dozen full pages at 150 dots per inch. */
export const MAX_POINTS = 60_000_000;

const hex = (c: number) => (c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1);
function fromHex(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length >> 1);
  let n = 0, high = -1;
  for (const c of b) { if (c === 62) break; const v = hex(c); if (v < 0) continue; if (high < 0) high = v; else { out[n++] = high * 16 + v; high = -1; } }
  return out.subarray(0, n);
}
function fromA85(b: Uint8Array): Uint8Array {
  const out = new Uint8Array(b.length * 4);
  let n = 0, v = 0, k = 0, i = b[0] === 60 && b[1] === 126 ? 2 : 0;
  for (; i < b.length; i++) {
    const c = b[i]!;
    if (c === 126) break;
    if (c === 122 && k === 0) { n += 4; continue; }
    if (c < 33 || c > 117) continue;
    v = v * 85 + c - 33;
    if (++k === 5) { for (let s = 24; s >= 0; s -= 8) out[n++] = Math.floor(v / 2 ** s) & 0xff; v = 0; k = 0; }
  }
  if (k > 1) { const m = k; for (; k < 5; k++) v = v * 85 + 84; for (let j = 0; j < m - 1; j++) out[n++] = Math.floor(v / 2 ** (24 - 8 * j)) & 0xff; }
  return out.subarray(0, n);
}
const latin1 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

const LEN = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LEN_X = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DIST_X = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
interface Tree { count: Uint16Array; symbol: Uint16Array }
function tree(lengths: readonly number[]): Tree {
  const count = new Uint16Array(16), at = new Uint16Array(16), symbol = new Uint16Array(lengths.length);
  for (const n of lengths) count[n]!++;
  count[0] = 0;
  for (let i = 1; i < 15; i++) at[i + 1] = at[i]! + count[i]!;
  lengths.forEach((n, s) => { if (n) symbol[at[n]!++] = s; });
  return { count, symbol };
}
const FIXED = [tree(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))), tree(Array.from({ length: 30 }, () => 5))] as const;

/** Unpacks one zlib stream from the start of `b`, wherever it ends. Damage ends it, with what came before; more than `left` throws. */
export function inflate(b: Uint8Array, left: number): Uint8Array {
  let out = new Uint8Array(65_536), n = 0, at = 2, bits = 0, have = 0;
  const room = (more: number) => { if (n + more > left) throw new TooBig(); if (n + more > out.length) { const big = new Uint8Array(Math.min(left, Math.max(out.length * 2, n + more))); big.set(out.subarray(0, n)); out = big; } };
  const take = (k: number): number => { while (have < k) { if (at >= b.length) throw new Error("ends early"); bits |= b[at++]! << have; have += 8; } const v = bits & ((1 << k) - 1); bits >>>= k; have -= k; return v; };
  const decode = (t: Tree): number => { let code = 0, first = 0, index = 0; for (let k = 1; k <= 15; k++) { code |= take(1); const c = t.count[k]!; if (code - c < first) return t.symbol[index + code - first]!; index += c; first = (first + c) << 1; code <<= 1; } throw new Error("no such code"); };
  try {
    for (let last = 0; !last;) {
      last = take(1);
      const type = take(2);
      if (type === 0) {
        bits = have = 0;
        const size = b[at]! | (b[at + 1]! << 8); at += 4;
        const part = b.subarray(at, at + size); room(part.length); out.set(part, n); n += part.length; at += size;
        if (part.length < size || Number.isNaN(size)) break;
        continue;
      }
      if (type === 3) break;
      let [lit, dist]: readonly [Tree, Tree] = FIXED;
      if (type === 2) {
        const a = take(5) + 257, d = take(5) + 1, c = take(4) + 4, small = Array.from({ length: 19 }, () => 0), all: number[] = [];
        for (let i = 0; i < c; i++) small[ORDER[i]!] = take(3);
        const t = tree(small);
        while (all.length < a + d) { const s = decode(t); if (s < 16) all.push(s); else { const v = s === 16 ? all.at(-1) ?? 0 : 0; for (let k = s === 16 ? 3 + take(2) : s === 17 ? 3 + take(3) : 11 + take(7); k > 0; k--) all.push(v); } }
        lit = tree(all.slice(0, a)); dist = tree(all.slice(a, a + d));
      }
      for (;;) {
        const s = decode(lit);
        if (s < 256) { room(1); out[n++] = s; continue; }
        if (s === 256) break;
        const size = LEN[s - 257]! + take(LEN_X[s - 257]!), k = decode(dist), back = DIST[k]! + take(DIST_X[k]!);
        if (!(back <= n)) throw new Error("before the start");
        room(size);
        for (let i = 0; i < size; i++, n++) out[n] = out[n - back]!;
      }
    }
  } catch (e) { if (e instanceof TooBig) throw e; }
  return out.subarray(0, n);
}
const zlibHead = (b: Uint8Array) => b.length >= 2 && (b[0]! & 0x0f) === 8 && ((b[0]! << 8) | b[1]!) % 31 === 0 && !(b[1]! & 0x20);

/** A JPEG's or a JPEG 2000's own size, which counts whatever the file around it says. */
function pointsIn(b: Uint8Array): number {
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  if (b[0] === 0xff && b[1] === 0xd8) for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + u16(i + 2)) { const m = b[i + 1]!; if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return u16(i + 5) * u16(i + 7); }
  for (let i = 0; i < Math.min(b.length - 20, 400); i++) if (b[i] === 0xff && b[i + 1] === 0x4f && b[i + 2] === 0xff && b[i + 3] === 0x51) return (u16(i + 8) * 65536 + u16(i + 10)) * (u16(i + 12) * 65536 + u16(i + 14));
  return 0;
}

/** A stream's own words: from the last object that starts before it, not counting one named inside a string or a remark. Where that can not be told, all of it. */
function ownDict(s: string): string {
  let own = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "%") { while (i < s.length && s[i] !== "\n" && s[i] !== "\r") i++; }
    else if (c === "(") { let depth = 1; for (i++; i < s.length && depth; i++) { if (s[i] === "\\") i++; else if (s[i] === "(") depth++; else if (s[i] === ")") depth--; } if (depth) return s; i--; }
    else if (c === "o" && s.startsWith("obj", i) && !/[A-Za-z/]/.test(s[i - 1] ?? "") && !/[A-Za-z0-9]/.test(s[i + 3] ?? "")) own = i + 3;
  }
  return s.slice(own);
}

/** Throws TooBig when the streams decode to more than `max` bytes together, hold too many picture points, or use a filter an invoice never needs. */
export function checkBudget(bytes: Uint8Array, max: number): number {
  const text = latin1(bytes);
  let left = max, points = 0, count = 0, before = 0;
  const spend = (n: number) => { left -= n; if (left < 0) throw new TooBig(); };
  for (let i = text.indexOf("stream"); i !== -1; i = text.indexOf("stream", i + 6)) {
    if (text.startsWith("end", i - 3)) { before = i + 6; continue; }
    // The reader starts after the end of this line, whatever stands on it.
    let s = i + 6;
    while (s < text.length && s < i + 1024 && text[s] !== "\n" && text[s] !== "\r") s++;
    s += text[s] === "\r" && text[s + 1] === "\n" ? 2 : 1;
    if (++count > MAX_STREAMS) throw new TooBig();
    const from = Math.max(before, i - MAX_DICT), dict = ownDict(text.slice(from, i)).replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
    // A size that stands elsewhere can not be counted here. "/W" is a size only for a picture: a font writes its letters' widths there.
    const has = (k: string) => new RegExp(`/(?:${k})(?![A-Za-z0-9])`).test(dict), pictured = /\/Subtype\s*(?:\/Image(?![A-Za-z0-9])|\d+\s+\d+\s+R)/.test(dict) || (has("Width|W") && has("Height|H"));
    if (EXPANDING.test(dict) || /\/(?:Filter|F)\s+\d+\s+\d+\s+R/.test(dict) || (pictured && /\/(?:Width|W|Height|H)\s+\d+\s+\d+\s+R/.test(dict))) throw new TooBig();
    const side = (names: string) => Number(new RegExp(`/(?:${names})\\s+(\\d+)`).exec(dict)?.[1] ?? 0);
    let data = bytes.subarray(s);
    points += Math.max(pictured ? side("Width|W") * side("Height|H") : 0, pointsIn(data));
    if (points > MAX_POINTS) throw new TooBig();
    // Written as text first: at most twice, as far as the word that ends it.
    for (let k = 0; k < 2 && /\/(ASCIIHexDecode|AHx|ASCII85Decode|A85)(?![A-Za-z0-9])/.test(dict) && !zlibHead(data); k++) {
      const e = k ? data.length : Math.max(0, text.indexOf("endstream", s) - s) || data.length, body = data.subarray(0, e);
      const plain = /^[\s0-9A-Fa-f]*>?\s*$/.test(latin1(body.subarray(0, 4096)).replace(/>[\s\S]*$/, ">"));
      data = plain ? fromHex(body) : fromA85(body);
      spend(data.length);
    }
    for (let depth = 0; depth < 6 && zlibHead(data); depth++) { data = inflate(data, left); spend(data.length); }
  }
  return max - left;
}

/** The most one piece of memory may be, and all pieces together, while the reader has the file. */
export const HARD = { piece: 160 * 1024 * 1024, all: 900 * 1024 * 1024 } as const;
type Bytes = "Uint8Array" | "Uint8ClampedArray" | "Uint32Array" | "Int32Array" | "Float32Array" | "ArrayBuffer";
/** Runs `work` with every large piece of memory counted. Past the limit nothing large is given any more, and it ends in TooBig, also when the reader itself carries on over the refusal. */
export async function withinMemory<T>(work: () => Promise<T>, limit: { piece: number; all: number } = HARD): Promise<T> {
  const g = globalThis as unknown as Record<Bytes, new (...a: unknown[]) => object>;
  const names: Bytes[] = ["Uint8Array", "Uint8ClampedArray", "Uint32Array", "Int32Array", "Float32Array", "ArrayBuffer"], old = names.map((n) => g[n]);
  let used = 0, tripped = false;
  names.forEach((n, i) => {
    const one = n === "Uint32Array" || n === "Int32Array" || n === "Float32Array" ? 4 : 1;
    g[n] = new Proxy(old[i]!, { construct(target, args: unknown[], as) {
      if (typeof args[0] === "number" && args[0] * one > 65_536) { used += args[0] * one; if (tripped || args[0] * one > limit.piece || used > limit.all) { tripped = true; throw new TooBig(); } }
      return Reflect.construct(target, args, as === g[n] ? target : as) as object;
    } });
  });
  try { const r = await work(); if (tripped) throw new TooBig(); return r; } catch (e) { throw tripped ? new TooBig() : e; } finally { names.forEach((n, i) => { g[n] = old[i]!; }); }
}
