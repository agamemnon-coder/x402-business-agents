// The brain's vector space, built off the desk's thread (./spaceHost.ts starts this file as a node:worker_threads worker).
// It is given the notes' ids and texts, private notes already left out by the service (./service.ts), and gives back
// the space (./embed.ts space()) or one note's closest notes (closest()). It imports nothing but the worker's port and
// the embedding code: no file, no network, no key (test/brain-space-worker.test.ts reads this file and the bundle to
// keep it so); it starts with an empty environment.
import { parentPort } from "node:worker_threads";
import { closest, space } from "./embed.js";
import type { SpaceJob, SpaceReply } from "./spaceHost.js";

const port = parentPort;
if (port) port.on("message", (job: SpaceJob) => {
  let reply: SpaceReply;
  try {
    reply = job.op === "space" ? { id: job.id, ok: true, value: space(job.docs) } : { id: job.id, ok: true, value: closest(job.docs, job.path, job.limit) };
  } catch (e) {
    reply = { id: job.id, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  port.postMessage(reply);
});
