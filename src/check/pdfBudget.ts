// How much a PDF's compressed streams decode to, counted before the PDF reader opens it: the browser's version of
// checkDecodedSize (src/ap/pdfText.ts, which needs Node's zlib). A stream is unpacked piece by piece and thrown away;
// past the limit it stops. What this can not follow, the page's time limit ends (it stops the whole worker).

export class TooBig extends Error {}

const EXPANDING = /\/(LZWDecode|LZW|RunLengthDecode|RL)\b/;
const zlibHead = (b: Uint8Array) => b.length >= 2 && (b[0]! & 0x0f) === 8 && ((b[0]! << 8) | b[1]!) % 31 === 0;

const fromHex = (s: string): Uint8Array<ArrayBuffer> => {
  const t = s.replace(/>[\s\S]*$/, "").replace(/[^0-9A-Fa-f]/g, "");
  return Uint8Array.from({ length: Math.ceil(t.length / 2) }, (_, i) => parseInt(t.slice(i * 2, i * 2 + 2).padEnd(2, "0"), 16));
};
const fromA85 = (s: string): Uint8Array<ArrayBuffer> => {
  const t = s.replace(/^\s*<~/, "").replace(/~>[\s\S]*$/, "").replace(/\s+/g, "").replace(/z/g, "!!!!!");
  const out = new Uint8Array(Math.ceil(t.length / 5) * 4);
  let n = 0;
  for (let i = 0; i < t.length; i += 5) {
    const g = t.slice(i, i + 5);
    let v = 0;
    for (let k = 0; k < 5; k++) v = v * 85 + Math.min(84, Math.max(0, (g.charCodeAt(k) || 117) - 33));
    for (let k = 0; k < g.length - 1; k++) out[n++] = Math.floor(v / 2 ** (24 - 8 * k)) & 0xff;
  }
  return out.slice(0, n);
};
const latin1 = (b: Uint8Array): string => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return s; };

/** Unpacks one zlib stream; `left` is what may still come out. A damaged stream gives what came before the damage. */
async function inflate(data: Uint8Array<ArrayBuffer>, left: number): Promise<Uint8Array<ArrayBuffer>> {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > left) { void reader.cancel().catch(() => {}); throw new TooBig(); }
      parts.push(value);
    }
  } catch (e) { if (e instanceof TooBig) throw e; }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/** Throws TooBig when the streams decode to more than `max` bytes together, or use a filter an invoice never needs. */
export async function checkBudget(bytes: Uint8Array, max: number): Promise<number> {
  const text = latin1(bytes);
  let left = max;
  const spend = (n: number) => { left -= n; if (left < 0) throw new TooBig(); };
  for (let i = text.indexOf("stream"); i !== -1; i = text.indexOf("stream", i)) {
    let s = i + 6;
    if (text.startsWith("end", i - 3)) { i = s; continue; }
    if (text[s] === "\r") s++;
    if (text[s] === "\n") s++;
    else if (text[s - 1] !== "\r") { i = s; continue; }
    const e = text.indexOf("endstream", s);
    if (e === -1) break;
    const dict = text.slice(Math.max(0, text.lastIndexOf("obj", i)), i);
    const filters = /\/Filter\s*(\[[^\]]*\]|\/[A-Za-z0-9]+)/.exec(dict)?.[1] ?? "";
    if (EXPANDING.test(filters)) throw new TooBig();
    let data = bytes.slice(s, e) as Uint8Array<ArrayBuffer>;
    for (const [, f] of filters.matchAll(/\/([A-Za-z0-9]+)/g)) {
      if (f === "ASCIIHexDecode" || f === "AHx") data = fromHex(latin1(data));
      else if (f === "ASCII85Decode" || f === "A85") data = fromA85(latin1(data));
      else break;
      spend(data.length);
    }
    for (let depth = 0; depth < 4 && zlibHead(data); depth++) { data = await inflate(data, left); spend(data.length); }
    i = e + 9;
  }
  return max - left;
}
