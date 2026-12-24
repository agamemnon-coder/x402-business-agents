// The EU's sanctions file read in parts, for Purser Cloud's own daily renewal (cloud/src/sanctionsRenewal.ts; 24 Dec 2026).
// The file is 32.5 MB of XML. Read whole, as npm run sanctions:update reads it on a laptop, its tree took 264 MB of memory:
// a Cloudflare Worker has 128 MB. Here only one part of about half a megabyte is in memory at a time.
//
// The parser and the checks are the same ones (./list.ts, src/ap/xmlStrict.ts), asked once a part. A part is the file's own
// start (the XML declaration and the <export ...> tag, byte for byte), a run of whole <sanctionEntity> elements and the
// closing tag, so each part is a document of its own that the strict parser takes or refuses. The last part is the file's
// own end, so a file cut short is refused. A cut in a wrong place (the end tag inside a comment) leaves a part that is
// not well-formed: refused, never read differently. test/sanctions-renewal.test.ts holds the two readings equal.

import { createHash } from "node:crypto";
import { checkSize, euEntries, euGenerated, floor, SanctionsIngestRefused, xml, type Bounds, type Parsed } from "./list.js";
import type { SanctionsEntry } from "./schema.js";

/** Bytes parsed at a time. */
export const EU_PART_BYTES = 512 * 1024;
/** The most bytes kept while waiting for an entity's end. The largest entity of 24 Dec 2026 is far smaller. */
const WAITING_MAX_BYTES = 8 * 1024 * 1024;
const START_MAX_BYTES = 64 * 1024;
const OPEN = "<sanctionEntity", CLOSE = "</sanctionEntity>", END = new TextEncoder().encode("</export>");

export interface EuFile { parsed: Parsed; sha256: string; bytes: number }

/**
 * Reads and checks the EU's file from its bytes as they come in; at most `maxBytes` of them. Throws
 * SanctionsIngestRefused at the first check that fails.
 */
export async function readEuParts(chunks: AsyncIterable<Uint8Array>, now: Date, maxBytes: number, b: Bounds = {}, partBytes = EU_PART_BYTES): Promise<EuFile> {
  const hash = createHash("sha256");
  let total = 0, waiting: Uint8Array[] = [], waitingBytes = 0;
  let start: Uint8Array | null = null, generated_at = "";
  // Each part's entries as JSON text: a name cut from a part's text would keep that whole part in memory.
  const kept: string[] = [];
  let count = 0;

  const parse = (inner: Uint8Array, end: Uint8Array) => {
    const root = xml("EU", Buffer.concat([start!, inner, end]));
    const entries = euEntries(root);
    count += entries.length;
    kept.push(JSON.stringify(entries));
  };
  const drain = (last: boolean) => {
    let buf = Buffer.concat(waiting);
    if (!start) {
      const at = buf.indexOf(OPEN);
      if (at < 0 ? last || buf.length > START_MAX_BYTES : at > START_MAX_BYTES) throw new SanctionsIngestRefused("EU", "format", "it does not start as the EU's file does");
      if (at < 0) { waiting = [buf]; return; }
      start = Uint8Array.from(buf.subarray(0, at));
      generated_at = euGenerated(xml("EU", Buffer.concat([start, END])), now);
      buf = buf.subarray(at);
    }
    if (last) { parse(buf, new Uint8Array()); waiting = []; waitingBytes = 0; return; }
    const cut = buf.lastIndexOf(CLOSE);
    if (cut >= 0) { parse(buf.subarray(0, cut + CLOSE.length), END); buf = Buffer.from(buf.subarray(cut + CLOSE.length)); }
    if (buf.length > WAITING_MAX_BYTES) throw new SanctionsIngestRefused("EU", "size", `one entry of more than ${WAITING_MAX_BYTES} bytes`);
    waiting = [buf];
    waitingBytes = buf.length;
  };

  let next = partBytes;
  for await (const c of chunks) {
    total += c.length;
    if (total > maxBytes) throw new SanctionsIngestRefused("EU", "size", `more than ${maxBytes} bytes`);
    hash.update(c);
    waiting.push(c);
    waitingBytes += c.length;
    if (waitingBytes < next) continue;
    drain(false);
    next = waitingBytes + partBytes;
  }
  checkSize("EU", total, b);
  drain(true);
  floor("EU", count, b);
  return { parsed: { generated_at, entries: kept.flatMap((k) => JSON.parse(k) as SanctionsEntry[]) }, sha256: hash.digest("hex"), bytes: total };
}
