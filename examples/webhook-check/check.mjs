// Check a Purser webhook in plain Node (18 or later, no package). Copy this file.
//
// Purser signs every event: x-purser-signature: t=<seconds>,v1=<hex>, where v1 is HMAC-SHA256, under the secret you got
// once, of "<t>.<the raw body>". This check
//   - reads the raw bytes: parse the JSON only after the check, never before;
//   - compares in constant time;
//   - refuses a time more than five minutes from now, in either direction;
//   - remembers each event's id, so that one sent twice is handled once. Purser sends an event again, with the same id
//     and a new signature, when your answer was not a 2xx: answer 200 to one you already handled.
//
// An event asks you to look; it is never the truth. Read the invoice or the proposal again with your own key before you
// act on it. No event approves or pays anything.
//
// Run it: PURSER_WEBHOOK_SECRET=… node check.mjs   (listens on 127.0.0.1:8787; put your own https in front of it)

/* global Buffer, console, process */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";

const WINDOW_S = 300;
const MAX_BYTES = 1_000_000;

/**
 * The event ids seen, in memory, for longer than Purser keeps sending one (about 33 hours): three days. More than one
 * process, or a restart, needs the same thing in your database: a unique column on the event's id.
 */
export function memoryStore(keepMs = 3 * 86_400_000, max = 100_000) {
  const seen = new Map();
  return {
    has: (id, now = Date.now()) => (seen.get(id) ?? 0) > now,
    add(id, now = Date.now()) {
      for (const [k, until] of seen) { if (until > now && seen.size < max) break; seen.delete(k); }
      seen.set(id, now + keepMs);
    },
  };
}

/**
 * Is this request from Purser, and new? { ok: true, event } or { ok: false, why }. rawBody: the bytes as they came in.
 * why "replay" means a true event you already handled: answer it 200. Every other why: answer 400 and do nothing.
 * Call store.add(event.id) once you have handled it, so that one you failed on can come again.
 */
export function checkPurserEvent({ rawBody, signature, secret, store, now = Date.now() }) {
  if (!secret) throw new Error("no webhook secret is set");
  if (typeof signature !== "string" || !signature) return { ok: false, why: "no signature" };
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(signature);
  if (!m) return { ok: false, why: "a signature that does not read" };
  const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody);
  const want = createHmac("sha256", secret).update(`${m[1]}.`).update(raw).digest();
  if (!timingSafeEqual(want, Buffer.from(m[2], "hex"))) return { ok: false, why: "a signature that is not Purser's" };
  if (Math.abs(now / 1000 - Number(m[1])) > WINDOW_S) return { ok: false, why: "too old" };
  let event;
  try { event = JSON.parse(raw.toString("utf8")); } catch { return { ok: false, why: "a body that does not read" }; }
  if (typeof event?.id !== "string" || typeof event?.type !== "string") return { ok: false, why: "a body that does not read" };
  if (store?.has(event.id, now)) return { ok: false, why: "replay", event };
  return { ok: true, event };
}

/** A small server around it. handle(event) is yours. */
export function server({ secret, handle, store = memoryStore() }) {
  return createServer(async (req, res) => {
    const answer = (status, text) => { res.writeHead(status, { "content-type": "text/plain" }); res.end(text); };
    if (req.method !== "POST") return answer(405, "POST only\n");
    const chunks = []; let size = 0;
    for await (const c of req) { size += c.length; if (size > MAX_BYTES) { answer(413, "too large\n"); return req.destroy(); } chunks.push(c); }
    const r = checkPurserEvent({ rawBody: Buffer.concat(chunks), signature: req.headers["x-purser-signature"], secret, store });
    if (!r.ok) return r.why === "replay" ? answer(200, "seen\n") : answer(400, "refused\n");
    try { await handle(r.event); } catch { return answer(500, "try again\n"); } // Purser sends it again.
    store.add(r.event.id);
    answer(200, "ok\n");
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const secret = process.env.PURSER_WEBHOOK_SECRET;
  if (!secret) { console.error("Set PURSER_WEBHOOK_SECRET to the secret Purser showed you once."); process.exit(1); }
  server({ secret, handle: async (event) => { console.log(`${event.type} ${event.id}`); } }).listen(8787, "127.0.0.1", () => console.log("listening on http://127.0.0.1:8787"));
}
