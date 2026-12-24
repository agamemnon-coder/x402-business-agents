// Runs one of the key's tools (./tools.ts) as root's setup program: no shell, a bare environment, no terminal to read
// from, secrets only on stdin or in a file on /run (a tmpfs) that is gone when the tool is.
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { INPUT, type Runner } from "./tools.js";

const MAX = 1 << 20;
export function hostRunner(tmp = "/run/purser-key"): Runner {
  return (argv, o = {}) => new Promise((resolve) => {
    let dir: string | null = null, out = "", err = "", killed = false, done = false;
    const cleanup = () => { if (dir) rmSync(dir, { recursive: true, force: true }); };
    const finish = (code: number | null) => { if (done) return; done = true; clearTimeout(timer); cleanup(); resolve({ code: killed ? null : code, out, err, ...(killed ? { killed } : {}) }); };
    let timer: NodeJS.Timeout | undefined;
    try {
      if (o.input !== undefined || o.creds) {
        mkdirSync(tmp, { recursive: true, mode: 0o750 });
        dir = mkdtempSync(join(tmp, "in-")); // 0700
        if (o.input !== undefined) writeFileSync(join(dir, "input"), o.input, { mode: 0o600 });
        for (const [k, v] of Object.entries(o.creds ?? {})) { if (!/^[a-z0-9.-]{1,64}$/.test(k)) throw new Error("bad credential name"); writeFileSync(join(dir, k), v, { mode: 0o600 }); }
      }
      const args = argv.slice(1).map((a) => (a === INPUT ? join(dir!, "input") : a));
      // detached: a session of its own, so no tool finds a terminal to ask on.
      const p = spawn(argv[0]!, args, { detached: true, stdio: ["pipe", "pipe", "pipe"], env: { PATH: process.env.PATH ?? "/usr/bin:/usr/sbin", LC_ALL: "C.UTF-8", HOME: "/root", SYSTEMD_LOG_LEVEL: "notice", ...(o.creds ? { CREDENTIALS_DIRECTORY: dir! } : {}) } });
      const kill = () => { killed = true; p.kill("SIGKILL"); };
      timer = setTimeout(() => { err += "\nFIDO_ERR_TIMEOUT"; p.kill("SIGKILL"); }, o.timeoutMs ?? 30_000);
      if (o.signal) { if (o.signal.aborted) kill(); else o.signal.addEventListener("abort", kill, { once: true }); }
      p.stdout.on("data", (c: Buffer) => { if (out.length < MAX) out += c.toString("utf8"); });
      p.stderr.on("data", (c: Buffer) => { if (err.length < MAX) err += c.toString("utf8"); if (o.killOn?.test(err)) p.kill("SIGKILL"); });
      p.stdin.on("error", () => undefined);
      p.on("error", () => { err += "\nnot started"; finish(127); });
      p.on("close", (code) => finish(code));
      if (o.killOn) p.stdin.write(o.stdin ?? ""); else p.stdin.end(o.stdin ?? "");
    } catch { err += "\nnot started"; finish(127); }
  });
}
