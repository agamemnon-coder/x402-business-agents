// The brain's vector space off the desk's thread (appliance/workstation/src/brain/spaceHost.ts, spaceWorker.ts): the
// desk answers while the worker builds a large space; the worker gives the same space the desk's own code would; private
// notes never reach it; the worker's code reads no file and calls no network; the bundle carries it where the desk looks.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { closest, space } from "../appliance/workstation/src/brain/embed.js";
import { SPACE_WORKER, spaceWorker, workerEntry, type SpaceDoc, type SpaceEngine } from "../appliance/workstation/src/brain/spaceHost.js";
import { brainService } from "../appliance/workstation/src/brain/service.js";

const SRC = join(import.meta.dirname, "..", "appliance", "workstation", "src", "brain");
const TOPICS = ["supplier invoices and payment terms", "the vault and its keys", "approvals with Face ID on the phone", "the image, its updates and rollback", "network egress rules and the firewall", "meeting notes and the agenda", "the office suite and its spreadsheets", "backups and restore drills"];
/** n synthetic notes, eight subjects, each with words of its own. */
const synthetic = (n: number): SpaceDoc[] => Array.from({ length: n }, (_, i) => {
  const t = TOPICS[i % TOPICS.length]!, w = t.split(" ");
  return { id: `n${i}.md`, text: `Note ${i}\nNote ${i}\n${Array.from({ length: 40 }, (_, j) => `${w[(i + j) % w.length]} ${w[(i * 7 + j * 3) % w.length]} item${(i * 31 + j) % 97}`).join(" ")} ${t}.` };
});

const worker = spaceWorker();
afterAll(async () => { await worker.close(); });

describe("the brain's space is built in a worker, never on the desk's thread", () => {
  it("while the worker builds 2,000 notes' space, a timer on the desk's thread fires within 50 ms, and the space equals the one built in place", async () => {
    const docs = synthetic(2000);
    await worker.space(synthetic(4)); // the worker started (tsx's loader in the worker) before the measure
    const t0 = performance.now();
    const built = worker.space(docs);
    let done = false, worst = 0, probes = 0;
    const delays: number[] = [];
    void built.finally(() => { done = true; });
    while (!done) {
      const s = performance.now();
      await new Promise<void>((r) => setTimeout(r, 0));
      delays.push(performance.now() - s); worst = Math.max(worst, delays.at(-1)!); probes++;
    }
    const tookMs = performance.now() - t0, got = await built;
    expect(probes).toBeGreaterThan(10);
    // 19 of 20 timers within 50 ms: one pause of a busy machine is not the build holding the thread, which the comparison
    // with the work in place, below, catches on its own.
    expect(delays.sort((a, b) => a - b)[Math.floor(delays.length * 0.95)]!).toBeLessThan(50);
    // The same work in place holds the thread for as long as it takes: the measure above is of something real.
    const s0 = performance.now(), here = space(docs), inPlace = performance.now() - s0;
    expect(inPlace).toBeGreaterThan(worst);
    expect(got).toEqual(here);
    expect(got.points).toHaveLength(2000);
    expect(got.clusters.length).toBeGreaterThan(1);
    console.log(`2,000 notes: ${Math.round(tookMs)} ms in the worker, ${Math.round(inPlace)} ms in place; the desk's worst timer delay ${worst.toFixed(1)} ms over ${probes} probes`);
  }, 60_000);

  it("closest() in the worker equals closest() in place", async () => {
    const docs = synthetic(120);
    expect(await worker.closest(docs, "n5.md", 8)).toEqual(closest(docs, "n5.md", 8));
    expect(await worker.closest(docs, "nope.md", 8)).toEqual([]);
  });

  it("a worker that stops fails its jobs and is started again on the next one", async () => {
    const w = spaceWorker();
    await w.space(synthetic(3));
    const failed = expect(w.space(synthetic(400))).rejects.toThrow(/closed/);
    await w.close();
    await failed;
    expect((await w.space(synthetic(5))).points).toHaveLength(5);
    await w.close();
  });
});

describe("the service: private notes never reach the worker; the count comes once the worker has built the space", () => {
  const now = new Date("2026-12-20T10:00:00Z");
  const vault = () => {
    const v = mkdtempSync(join(tmpdir(), "brain-worker-"));
    mkdirSync(join(v, "Ops"), { recursive: true }); mkdirSync(join(v, "Private"), { recursive: true });
    for (let i = 0; i < 8; i++) writeFileSync(join(v, `Ops/n${i}.md`), `---\ntitle: Note ${i}\n---\nThe vault and the gate, note ${i}, ${i % 2 ? "approvals and keys" : "updates and the image"}.\n`);
    writeFileSync(join(v, "Private/diary.md"), "---\ntitle: Diary\n---\nSECRET-DIARY-WORDS the vault and the gate.\n");
    writeFileSync(join(v, "Ops/marked.md"), "---\ntitle: Marked\nprivate: true\n---\nSECRET-MARKED-WORDS approvals and keys.\n");
    return v;
  };
  /** The real worker, with every job it is given written down. */
  const recording = () => {
    const seen: SpaceDoc[][] = [];
    const e: SpaceEngine = { space: (d) => { seen.push(d); return worker.space(d); }, closest: (d, p, l) => { seen.push(d); return worker.closest(d, p, l); } };
    return { e, seen };
  };

  it("space() and closest() send the worker no private note, by path or by mark", async () => {
    const { e, seen } = recording();
    const svc = brainService({ vault: vault(), docs: null, now: () => now, engine: e });
    const s = await svc.space({});
    expect(s.points.map((p) => p.id).sort()).toEqual(Array.from({ length: 8 }, (_, i) => `Ops/n${i}.md`));
    await svc.closest({ path: "Ops/n1.md" });
    expect(await svc.closest({ path: "Private/diary.md" })).toEqual([]);
    expect(seen.length).toBe(2); // the private note's closest never went to the worker
    const sent = JSON.stringify(seen);
    expect(sent).not.toMatch(/SECRET-|Private\/diary|Ops\/marked/);
  });

  it("clusters(): null until the worker has built the space; asks for the same notes share one build; warm() builds it", async () => {
    const { e, seen } = recording();
    const svc = brainService({ vault: vault(), docs: null, now: () => now, engine: e });
    expect(svc.clusters()).toBeNull();
    const [a, b] = await Promise.all([svc.space({}), svc.space({})]);
    expect(seen.length).toBe(1);
    expect(a).toEqual(b);
    expect(svc.clusters()).toBe(a.clusters.length);
    const svc2 = brainService({ vault: vault(), docs: null, now: () => now, engine: e });
    svc2.warm();
    await expect.poll(() => svc2.clusters(), { timeout: 10_000 }).toBe(a.clusters.length);
  });

  it("the service starts its own worker when none is given (the desk's case)", async () => {
    const svc = brainService({ vault: vault(), docs: null, now: () => now });
    expect((await svc.space({})).points).toHaveLength(8);
  });
});

describe("the worker's file: nothing but the port and the embeddings; found from source and in the bundle", () => {
  it("imports only node:worker_threads and ./embed.js (types aside), and embed.ts imports nothing", () => {
    const imports = (f: string) => [...readFileSync(join(SRC, f), "utf8").matchAll(/^import\s+(?!type\b)[^;]*?from\s+"([^"]+)"/gm)].map((m) => m[1]);
    expect(imports("spaceWorker.ts")).toEqual(["node:worker_threads", "./embed.js"]);
    expect(imports("embed.ts")).toEqual([]);
    expect(readFileSync(join(SRC, "embed.ts"), "utf8")).not.toMatch(/\brequire\(|\bimport\(|\bfetch\(|process\.env/);
  });
  it("from source: spaceWorker.ts with tsx's loader; bundled: SPACE_WORKER beside the program", () => {
    const src = workerEntry(pathToFileURL(join(SRC, "spaceHost.ts")).href);
    expect(src.file).toBe(join(SRC, "spaceWorker.ts"));
    expect(src.execArgv[0]).toBe("--import");
    const bundled = workerEntry("file:///usr/lib/purser/workstation/purser-desk.mjs");
    expect(bundled).toEqual({ file: "/usr/lib/purser/workstation/brain-space-worker.mjs", execArgv: [] });
    expect(dirname(bundled.file)).toBe("/usr/lib/purser/workstation");
    expect(SPACE_WORKER).toBe("brain-space-worker.mjs");
  });
  it("the bundle script builds the worker under that name and names it in the manifest the desk checks", () => {
    const b = readFileSync(join(SRC, "..", "..", "scripts", "bundle.ts"), "utf8");
    expect(b).toMatch(/join\(out, SPACE_WORKER\)/);
    expect(b).toMatch(/spaceWorker\.ts/);
    expect(b).toMatch(/files: \[SPACE_WORKER,/);
  });
});
