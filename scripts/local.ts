// npm run local: Purser on your own computer (docs/local.md). Starts the whole of Purser Cloud's app with one company of
// your own and made-up money, and opens your browser at it. No key, no account, no internet; it listens on this computer
// only and calls nobody. TEST MONEY ONLY. The work is in ./local/host.ts; here are the questions, the words and the browser.
//   npm run local                      start; the same company every time
//   npm run local -- --fresh           start over: asks, then removes the company
//   npm run local -- --port 9000       another port; it is kept for the next time
//   npm run local -- --data <folder>   another folder for the data
//   npm run local -- --no-open         does not open the browser
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { connect, createServer } from "node:net";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";

const PORT = 8787;
const say = (text: string): void => { process.stdout.write(`${text}\n`); };
/** Ends the start with a sentence for the person, and nothing else. */
class Stop extends Error {}

/** The person's own place for a program's data, on each kind of computer. */
export function dataFolder(platform: NodeJS.Platform, env: Record<string, string | undefined>, home: string): string {
  if (platform === "win32") return join(env.LOCALAPPDATA || join(home, "AppData", "Local"), "Purser");
  if (platform === "darwin") return join(home, "Library", "Application Support", "Purser");
  return join(env.XDG_DATA_HOME || join(home, ".local", "share"), "purser");
}

/** Settings of a Purser that is live, or of a bank: whoever has them set is in the window of something else. None would be used here. */
const LIVE = /^(?:(?:AIRWALLEX|AWX|METAL|ALTA|KIT11|AIRI|T0|PILOT|OPERATOR|TWILIO|MONEYBIRD|XERO|QUICKBOOKS|EXACT|OIDC|BYOK|LOG_SINK|RESEND|CLOUDFLARE)_\w+|PURSER_(?!LOCAL_)\w+|ENGINE_(?:MODE|CLAUDE|JURISDICTION|TEST_DEFAULTS)|SESSION_SECRET\w*|OAUTH_TOKEN_KEY\w*|ADMIN_(?:KEYS|MAIL|TOKEN_SHA256|ACCESS_\w+)|AWS_BEARER_TOKEN_BEDROCK|HANDS_ON|DEPLOYMENT)$/;
export const liveSettings = (env: Record<string, string | undefined>): string[] => Object.keys(env).filter((n) => env[n]?.trim() && LIVE.test(n)).sort();

/** Whether something answers on the port, or this program may not have it. Both addresses: a browser asks either for localhost. */
export async function taken(port: number): Promise<boolean> {
  const answers = (host: string) => new Promise<boolean>((ok) => {
    const c = connect({ host, port, timeout: 500 });
    c.once("connect", () => { c.destroy(); ok(true); });
    for (const e of ["error", "timeout"]) c.once(e, () => { c.destroy(); ok(false); });
  });
  if ((await answers("127.0.0.1")) || (await answers("::1"))) return true;
  return new Promise<boolean>((ok) => { const s = createServer(); s.once("error", () => { ok(true); }); s.listen(port, "127.0.0.1", () => { s.close(() => { ok(false); }); }); });
}

/** One question; no answer (the end of the input) is an empty one. */
async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  rl.on("SIGINT", () => { process.exit(130); });
  return new Promise((ok) => { rl.on("close", () => { ok(""); }); rl.question(question, (a) => { ok(a.trim().toLowerCase()); rl.close(); }); });
}

/** Opens the browser without a shell. One that does not open is no failure: the address is on the screen. */
function openBrowser(url: string, env: NodeJS.ProcessEnv): void {
  const [program, ...args] = process.platform === "win32" ? ["rundll32", "url.dll,FileProtocolHandler", url] : process.platform === "darwin" ? ["open", url] : ["xdg-open", url];
  try { const c = spawn(program!, args, { stdio: "ignore", detached: true, env }); c.on("error", () => undefined); c.unref(); } catch { /* as above */ }
}

async function main(): Promise<void> {
  const { registerHooks } = await import("node:module");
  if (typeof registerHooks !== "function") throw new Stop(`This needs Node.js 22.20 or newer, or 24.5 or newer; this is ${process.versions.node}. Get it at https://nodejs.org, then run npm ci and npm run local again.`);
  let a;
  try { a = parseArgs({ options: { data: { type: "string" }, port: { type: "string" }, fresh: { type: "boolean" }, "no-open": { type: "boolean" } } }).values; } catch (e) { throw new Stop(`${(e as Error).message}\nIt takes --fresh, --port <number>, --data <folder> and --no-open.`); }
  if (a.port !== undefined && !(/^\d{1,5}$/.test(a.port) && Number(a.port) >= 1024 && Number(a.port) <= 65_535)) throw new Stop("--port is a number from 1024 to 65535.");
  const live = liveSettings(process.env);
  if (live.length) throw new Stop(`Purser does not start here: settings of a live Purser or a bank are set in this window (${live.join(", ")}).\nThis one is for made-up money only. Open a new window without them and try again.`);
  // Kept as it was for the browser: this process's own is emptied, and then holds the secrets.
  const had = { ...process.env }, modelKey = process.env.PURSER_LOCAL_CLAUDE_KEY?.trim() || undefined;
  const dir = a.data ? resolve(a.data) : dataFolder(process.platform, process.env, homedir());
  const place = join(dir, "place.json"), log = join(dir, "purser.log");
  const kept = (): number | null => { try { const p = (JSON.parse(readFileSync(place, "utf8")) as { port?: unknown }).port; return typeof p === "number" ? p : null; } catch { return null; } };

  say("Purser is starting. This takes a moment.");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  await import("../cloud/node-host/register.js");
  const { OURS, processLock, startLocal } = await import("./local/host.js");
  const lock = processLock(join(dir, "host.lock"));
  if ((await lock.acquire(0)) === null) {
    const url = `http://localhost:${kept() ?? PORT}`;
    if (a.fresh) throw new Stop(`Purser is running now, at ${url}. Stop it first (Ctrl+C in its window), then run this again.`);
    say(`Purser is running already: ${url}\nTo stop it, press Ctrl+C in the window it was started in.`);
    if (!a["no-open"]) openBrowser(url, had);
    return;
  }
  await lock.release();

  if (a.fresh && existsSync(join(dir, "secrets.json"))) {
    if ((await ask(`This removes your company, with every invoice and payment in it, from ${dir}.\nIt cannot be undone. Type yes to go on: `)) !== "yes") throw new Stop("Nothing was removed.");
    // By name: a folder somebody chose can hold other things.
    for (const f of OURS) rmSync(join(dir, f), { recursive: true, force: true });
    say("Removed. A new company is made now.");
  }

  let port = a.port === undefined ? kept() ?? PORT : Number(a.port);
  if (await taken(port)) {
    let next = port + 1;
    while (next < port + 50 && next <= 65_535 && (await taken(next))) next++;
    if (next > 65_535) next = PORT;
    if (!/^y?$|^yes$|^j(?:a)?$/.test(process.stdin.isTTY ? await ask(`Port ${port} is in use by another program. Use ${next}? [Y/n] `) : "no")) throw new Stop(`Port ${port} is in use by another program. Start on another one: npm run local -- --port ${next}`);
    port = next;
  }

  // The program's own log is for whoever looks into a problem, not for the window.
  writeFileSync(log, "", { mode: 0o600 });
  for (const level of ["log", "info", "warn", "error"] as const) console[level] = (...x: unknown[]) => { try { appendFileSync(log, `${x.map(String).join(" ")}\n`); } catch { /* a full disk stops the ledger itself, in words */ } };
  // One promise nobody waited for ends a Node process; in the Worker it ends nothing.
  process.on("unhandledRejection", (e) => { console.error(e); });
  const broke = (e: unknown): void => { console.error(e instanceof Error ? e.stack : e); say(`Purser stopped by itself: ${(e as Error)?.message ?? String(e)}\nMore is in ${log}. Start it again with: npm run local`); process.exit(1); };
  process.on("uncaughtException", broke);

  // What Windows itself and its libraries look for is left in the environment; everything else goes (cloud/node-host/settings.ts keepOnly).
  const windows = Object.fromEntries(Object.entries(process.env).filter(([n]) => /^(?:path|system(?:root|drive)|windir|temp|tmp|userprofile|(?:local)?appdata|comspec)$/i.test(n)));
  const purser = await startLocal({ dir, port, lock, modelKey, nl: /^nl\b/i.test(Intl.DateTimeFormat().resolvedOptions().locale), onFailed: () => { broke(new Error("a file of your company could not be read or written; the disk may be full")); } });
  Object.assign(process.env, windows);
  writeFileSync(place, `${JSON.stringify({ port })}\n`);

  let stopping = 0;
  const stop = (): void => {
    // npm hands on the Ctrl+C the window sent already: only one that comes later is a second one.
    if (stopping) { if (Date.now() - stopping > 1_500) process.exit(1); return; }
    stopping = Date.now();
    purser.stop().then(() => { say("\nPurser has stopped. Start it again with: npm run local"); process.exit(0); }, broke);
  };
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", ...(process.platform === "win32" ? ["SIGBREAK" as const] : [])] as const) process.on(signal, stop);
  say(`\nPurser runs on this computer: ${purser.open}\n${a["no-open"] ? "Open that address in your browser." : "It opens in your browser. If it does not, copy that address into it."}\nTo stop, press Ctrl+C here. Your company is kept in ${dir}\n`);
  if (!a["no-open"]) openBrowser(purser.open, had);
}

if (import.meta.main ?? process.argv[1]?.endsWith("local.ts")) main().catch((e: unknown) => { say(`\n${e instanceof Error ? e.message : String(e)}`); process.exit(e instanceof Stop ? 2 : 1); });
