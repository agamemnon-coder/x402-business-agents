// One reader of a request's body for both Workers: it counts as it reads and stops at the limit, whatever the request
// says about its size (red team round 4 for Purser Cloud; the site Worker since 24 Dec 2026). A leaf: no Node, no DOM.

/** The body's text, or null when it is larger than `maxBytes`; nothing is read of one that says so itself, and at most one piece past the limit of any other. */
export async function cappedText(req: Request, maxBytes: number): Promise<string | null> {
  const all = await cappedBytes(req, maxBytes);
  return all && new TextDecoder().decode(all);
}
/** The same for a body that is no text. */
export async function cappedBytes(req: Request, maxBytes: number): Promise<Uint8Array | null> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) { await req.body?.cancel().catch(() => {}); return null; }
  if (!req.body) return new Uint8Array(0);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > maxBytes) { await reader.cancel().catch(() => {}); return null; }
    parts.push(value);
  }
  const all = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.byteLength; }
  return all;
}
