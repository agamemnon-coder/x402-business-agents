// Purser Cloud's Node server for the tests, as it is deployed: the built program (cloud/scripts/nodeHost.ts) in a process
// of its own, in an environment with nothing else in it, asked over HTTP. Made-up keys, test money, no network
// (./no-network.cjs is loaded in the process). Used by test/node-host-http.test.ts.
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildNodeHost } from "../../cloud/scripts/nodeHost.js";
import { writeEdgeAssets } from "../../cloud/src/edgeAssets.js";
import { ORIGIN, RP } from "./cloud.js";
import { listOfToday } from "./listOfToday.js";

/** The static files as npx tsx cloud/scripts/pdfjs.ts writes them, into a folder of the test's own. */
export function publicFolder(dir: string): string {
  mkdirSync(join(dir, "assets"), { recursive: true });
  copyFileSync("cloud/public/_headers", join(dir, "_headers"));
  writeEdgeAssets(dir);
  copyFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")), join(dir, "assets/pdfjs.mjs"));
  for (const f of ["inter.woff2", "mona-sans.woff2"]) copyFileSync(`src/ui/${f}`, join(dir, "assets", f));
  copyFileSync("docs/evidence/sanctions/sanctions-list.json", join(dir, "assets/sanctions-list.json"));
  writeFileSync(join(dir, "assets/demo-company.json"), "[]");
  return dir;
}

/** The program, built into `dir`/app, and the repository's files it is made of. Its sanctions list is as if it was fetched today: these servers run on the real clock (./listOfToday.ts). */
export async function built(dir: string): Promise<{ app: string; inputs: string[] }> {
  const app = join(dir, "app"), files = publicFolder(join(dir, "public")), list = listOfToday();
  writeFileSync(join(files, "assets/sanctions-list.json"), list.text);
  return { app, inputs: await buildNodeHost(app, files, [{ name: "list-of-today", setup(b) { b.onLoad({ filter: /\/docs\/evidence\/sanctions\/record\.json$/ }, () => ({ loader: "json", contents: list.record })); } }]) };
}

const key = (n: number): string => Buffer.alloc(32, n).toString("base64");
/** Test values, not secrets: six different ones of the right form. */
export const SETTINGS: Record<string, string> = {
  SESSION_SECRET: key(1), OAUTH_TOKEN_KEY: key(2), PURSER_DEK_PQ_KEY: key(3), PURSER_CLOUD_CHECKPOINT_KEY: key(4), PURSER_CLOUD_CHECKPOINT_PQ_KEY: key(5), PURSER_ENROLMENT_SEAL_KEY: key(6),
  ORIGIN, RP_ID: RP, PURSER_HOST_IN_EU: "yes", PURSER_HOST_ADDRESS: "127.0.0.1", PORT: "0",
  // A proxy of nobody's: the tests call the server themselves, so each of them is its own client.
  PURSER_TRUSTED_PROXIES: "192.0.2.1",
};

export interface Answer { status: number; json: Record<string, unknown> & { error?: string; code?: string }; text: string; headers: Record<string, string | string[] | undefined> }
export interface Ask { method?: string; key?: string; body?: unknown; headers?: Record<string, string> }

export class Server {
  said = "";
  port = 0;
  readonly gone: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  constructor(readonly child: ChildProcess) {
    for (const s of [child.stdout, child.stderr]) s?.on("data", (b: Buffer) => { this.said += b.toString(); });
    this.gone = new Promise((ok) => { child.on("exit", (code, signal) => { ok({ code, signal }); }); });
  }
  /** The lines of the log with this event. */
  events(event: string): Record<string, unknown>[] {
    return this.said.split("\n").filter((l) => l.includes(`"event":"${event}"`)).map((l) => JSON.parse(l) as Record<string, unknown>);
  }
  /** Until this event is in the log; throws with the log when the process ends first. */
  async until(event: string, ms = 60_000): Promise<Record<string, unknown>> {
    const by = Date.now() + ms;
    while (!this.events(event).length) {
      if (this.child.exitCode !== null || this.child.signalCode !== null || Date.now() > by) throw new Error(`no ${event}:\n${this.said.slice(-4_000)}`);
      await new Promise((ok) => setTimeout(ok, 20));
    }
    return this.events(event)[0]!;
  }
  /** One request over the connection as it is, with the path and the headers as they are given. */
  ask(path: string, o: Ask = {}): Promise<Answer> {
    const body = o.body === undefined ? null : typeof o.body === "string" || Buffer.isBuffer(o.body) ? o.body : JSON.stringify(o.body);
    const headers = { ...(o.key ? { authorization: `Bearer ${o.key}` } : {}), ...(body === null ? {} : { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)) }), ...o.headers };
    return new Promise((ok, no) => {
      const q = request({ host: "127.0.0.1", port: this.port, method: o.method ?? "GET", path, headers }, (r) => {
        const parts: Buffer[] = [];
        r.on("data", (b: Buffer) => parts.push(b));
        r.on("error", no);
        r.on("end", () => {
          const text = Buffer.concat(parts).toString("utf8");
          let json = {};
          try { json = JSON.parse(text) as Record<string, unknown>; } catch { /* a page or a file */ }
          ok({ status: r.statusCode!, json, text, headers: r.headers });
        });
      });
      q.on("error", no);
      q.end(body ?? undefined);
    });
  }
}

/** The operator's one act on a new deployment, `node main.mjs init`: answers its exit code and what it said. */
export async function init(app: string, dataDir: string): Promise<{ code: number | null; said: string }> {
  const s = await serve(app, dataDir, { until: null, args: ["init"] });
  return { code: (await s.gone).code, said: s.said };
}

/** Starts the program on `dataDir`. Its environment is SETTINGS with `env` over it (undefined: left out) and nothing else. */
export async function serve(app: string, dataDir: string, o: { env?: Record<string, string | undefined>; preload?: string[]; until?: string | null; args?: string[] } = {}): Promise<Server> {
  const env = Object.fromEntries(Object.entries({ ...SETTINGS, PURSER_DATA_DIR: dataDir, ...o.env }).filter((e): e is [string, string] => e[1] !== undefined));
  const preloads = [resolve("test/support/no-network.cjs"), ...(o.preload ?? [])].flatMap((p) => ["--require", p]);
  const child = spawn(process.execPath, [...preloads, join(app, "main.mjs"), ...(o.args ?? [])], { env, cwd: app, stdio: ["ignore", "pipe", "pipe"] });
  const s = new Server(child);
  if (o.until === null) return s;
  s.port = Number((await s.until("node_host_waiting")).port);
  await s.until(o.until ?? "node_host_ready");
  return s;
}

/** The program with other migrations. */
export function withMigrations(app: string, to: string, change: (dir: string) => void): string {
  cpSync(app, to, { recursive: true });
  change(join(to, "migrations"));
  return to;
}
