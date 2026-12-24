// "Your key" on the real laptop: the commands, files and sockets behind ./desk.ts, for purser-desk (as the owner, never root).
import { execFile, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { askSocket } from "../io.js";
import type { keyReader } from "../purserKey.js";
import type { passwordVault } from "../passwords/vault.js";
import { signer, vaultHolder, yourKeyCalls, readRecord, type Exec } from "./desk.js";
import { RECORD_FILE } from "./facts.js";
import { OPEN_SOCKET, type OpenAnswer } from "./open.js";

const text = (f: string, max = 256 * 1024) => { try { return readFileSync(f, "utf8").slice(0, max); } catch { return null; } };
const exec: Exec = (cmd, args, input) => { const r = spawnSync(cmd, args, { input, encoding: "utf8", timeout: 10_000, maxBuffer: 1 << 20 }); return { status: r.status, stdout: r.stdout ?? "" }; };
/** `systemctl start`: the desktop asks the owner's password itself, so this waits as long as they need. */
const start = (args: string[], timeout: number) => new Promise<boolean>((done) => { execFile("systemctl", ["start", ...args], { timeout }, (e) => done(!e)); });

export function yourKeyLive(o: { dir: string; keyFile: string; repo: string; user: string; page: ReturnType<typeof keyReader> }) {
  /** No file: nothing set up yet. A file that can not be read, or is not one of ours: null, "Could not read this." */
  const record = () => { if (!existsSync(RECORD_FILE)) return readRecord(() => null, o.user); const t = text(RECORD_FILE); return t === null ? null : readRecord(() => t, o.user); };
  const locked = () => { const id = exec("loginctl", ["show-user", String(process.getuid?.() ?? ""), "-p", "Display", "--value"]).stdout.trim(); return /^[\w-]{1,32}$/.test(id) && exec("loginctl", ["show-session", id, "-p", "LockedHint", "--value"]).stdout.trim() === "yes"; };
  const holder = vaultHolder({ dir: o.dir, keyFile: o.keyFile, record, now: () => Date.now(), awayAt: () => { try { return statSync("/run/purser-key-open/away").mtimeMs; } catch { return null; } }, screenLocked: locked });
  setInterval(() => { holder.sweep(); }, 5_000).unref();
  const gs = (schema: string, key: string) => exec("gsettings", ["get", `org.gnome.desktop.${schema}`, key]).stdout.trim();
  return { holder, calls: (vault: ReturnType<typeof passwordVault>) => yourKeyCalls({
    now: () => new Date(), record, holder, vault,
    look: async () => { const p = await o.page.read(); return { keys: p.keys.map((k) => ({ name: k.name, info: k.info })), loginKeys: p.unlock.file || !existsSync("/etc/security/purser-u2f-keys") ? p.unlock.credentials.length : null, agentsResume: p.gate.enrolled }; },
    disk: async () => ((await start(["purser-disk-status.service"], 15_000)) ? text("/var/lib/purser/disk-unlock.json") : null),
    desktopLook: () => ({ dark: gs("interface", "color-scheme").includes("dark"), contrast: gs("a11y.interface", "high-contrast") === "true", reader: gs("a11y.applications", "screen-reader-enabled") === "true", scale: Math.min(3, Math.max(0.5, Number(gs("interface", "text-scaling-factor")) || 1)) }),
    start: (unit) => start(["--no-block", unit], 300_000),
    ask: async (q) => (await askSocket(OPEN_SOCKET, q, q.op === "look" ? 10_000 : 900_000)) as OpenAnswer,
    sign: signer({ home: homedir(), exec, pub: () => record()?.sign?.pub ?? null, repo: o.repo }),
  }) };
}
