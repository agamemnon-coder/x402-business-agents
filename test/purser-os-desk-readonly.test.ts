// X-PLAN-066: the desk starts as it does in the image: its UI on a read-only /usr, no credentials sealed, a fresh
// home. Found in the VM on 6 Dec 2026: the desk failed without credentials and wrote under /usr at start. Here it must
// serve its page, answer its reads, write its state file in the runtime directory only, and stay up.
import { pathToFileURL } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const WS = resolve("appliance/workstation");
const listing = (dir: string): string[] => readdirSync(dir, { recursive: true, withFileTypes: false }).map(String).sort().map((p) => `${p}:${statSync(join(dir, p)).mtimeMs}`);
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
const until = async <T>(f: () => Promise<T | null>, ms = 30_000): Promise<T> => { const end = Date.now() + ms; for (;;) { const v = await f().catch(() => null); if (v !== null) return v; if (Date.now() > end) throw new Error("timed out"); await new Promise((r) => setTimeout(r, 200)); } };

let child: ChildProcess | null = null;
afterAll(() => { child?.kill("SIGKILL"); });

describe("purser-desk on a read-only /usr, without credentials", () => {
  it("serves, reads, writes only its runtime state, and stays up", async () => {
    const root = mkdtempSync(join(tmpdir(), "purser-desk-ro-"));
    const usr = join(root, "usr/share/purser/desk"), home = join(root, "home"), run = join(root, "run");
    cpSync(join(WS, "ui"), usr, { recursive: true });
    const before = listing(usr);
    for (const p of [usr, ...readdirSync(usr).map((n) => join(usr, n))]) chmodSync(p, statSync(p).isDirectory() ? 0o555 : 0o444);
    const port = await freePort();
    const env: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: home, XDG_RUNTIME_DIR: run, PURSER_DESK_UI: usr, PURSER_DESK_PORT: String(port), NODE_OPTIONS: "" };
    let err = "";
    // One process, not tsx's wrapper: killing the wrapper left the server running after every run.
    child = spawn(process.execPath, ["--import", pathToFileURL(resolve("node_modules/tsx/dist/loader.mjs")).href, join(WS, "bin/purser-desk.ts")], { env, stdio: ["ignore", "ignore", "pipe"] });
    child.stderr!.on("data", (b: Buffer) => { err += b.toString(); });
    const exited = new Promise<number | null>((ok) => child!.on("exit", ok));
    const base = `http://127.0.0.1:${port}`;

    const page = await until(async () => { const r = await fetch(`${base}/`); return r.status === 200 ? r.text() : null; });
    expect(page).toContain("<html");
    const actions = await (await fetch(`${base}/api/actions`, { headers: { "x-purser-desk": "1" } })).json() as { ok: boolean; data: { actions: unknown[] } };
    expect(actions.ok).toBe(true);
    expect(actions.data.actions.length).toBeGreaterThan(0);

    await until(async () => (existsSync(join(run, "purser/state.json")) ? true : null), 20_000);
    expect((statSync(join(run, "purser/state.json")).mode & 0o777).toString(8)).toBe("600");
    // Nothing written next to the UI, and the process did not stop for want of a credential.
    for (const p of [usr, ...readdirSync(usr).map((n) => join(usr, n))]) chmodSync(p, statSync(p).isDirectory() ? 0o755 : 0o644);
    expect(listing(usr)).toEqual(before);
    const still = await Promise.race([exited, new Promise<"up">((ok) => setTimeout(() => ok("up"), 1500))]);
    expect({ still, err: err.slice(0, 400) }).toEqual({ still: "up", err: expect.any(String) });
  }, 60_000);

  it("refuses a port outside 1024-65535 instead of listening anywhere", async () => {
    const r = spawn(process.execPath, [resolve("node_modules/tsx/dist/cli.mjs"), join(WS, "bin/purser-desk.ts")], { env: { PATH: process.env.PATH, HOME: tmpdir(), PURSER_DESK_PORT: "80" }, stdio: ["ignore", "ignore", "pipe"] });
    let err = ""; r.stderr!.on("data", (b: Buffer) => { err += b.toString(); });
    const code = await new Promise<number | null>((ok) => r.on("exit", ok));
    expect(code).not.toBe(0);
    expect(err).toMatch(/PURSER_DESK_PORT/);
  }, 30_000);
});

describe("the other two VM findings, checked in the image's sources", () => {
  const code = ["bin", "src", "ui"].flatMap((d) => readdirSync(join(WS, d), { recursive: true }).map(String).filter((p) => /\.(ts|js)$/.test(p)).map((p) => readFileSync(join(WS, d, p), "utf8")));

  it("no Workstation program reads a repository record at run time (sentinel.json was not in the image)", () => {
    for (const c of code) expect(c).not.toMatch(/security\/record\/|["'`]sentinel\.json/);
  });

  it("the desk's user units are enabled globally, so a user who existed before the image gets them too", () => {
    const cf = readFileSync(join(WS, "Containerfile"), "utf8");
    expect(cf).toMatch(/systemctl --global enable purser-desk\.socket purser-fetch\.socket/);
    // and the desktop presets are a system dconf database, read by every user's profile, not files copied into a new home
    expect(readFileSync(join(WS, "rootfs/etc/dconf/profile/user"), "utf8")).toMatch(/system-db:local/);
    expect(cf).not.toMatch(/\/etc\/skel/);
  });
});
