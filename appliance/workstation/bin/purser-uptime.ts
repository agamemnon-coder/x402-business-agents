// purser-uptime (system service; DynamicUser with the static name purser-uptime, no capabilities, AF_UNIX and AF_INET
// to 127.0.0.1 only; its HTTPS leaves through purser-uptime-egress): probes every minute, keeps the history, publishes
// the status (src/uptime.ts). The status file is world-readable on purpose: purser-desk (the desktop user) reads it;
// it holds no secret.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { askSocket, proxiedGet, readJson, writeAtomic } from "../src/io.js";
import { EGRESS, HISTORY_FILE, INTERVAL_MS, N2_LINK_FILE, probeOnce, prune, readHistory, status, STATUS_FILE, VAULT_STATUS_SOCKET, WITNESS_ENV, WITNESS_URL, type Round } from "../src/uptime.js";

const log = (e: Record<string, unknown>) => process.stdout.write(`PURSER_UPTIME_EVENT=${JSON.stringify(e)}\n`);
let rounds: Round[] = (() => { try { return readHistory(readFileSync(HISTORY_FILE, "utf8")).rounds; } catch { return []; } })();
let prevDown = new Set<string>();
let sinceRewrite = 0;

const witnessGet = () => new Promise<{ status: number; ms: number; ok: boolean } | null>((resolve) => {
  const t0 = performance.now();
  const r = request(WITNESS_URL, { method: "GET", timeout: 5_000 }, (res) => {
    let b = ""; res.on("data", (c: Buffer) => { if (b.length < 4096) b += c.toString("utf8"); });
    res.on("end", () => { const ok = (() => { try { return res.statusCode === 200 && (JSON.parse(b) as { status?: unknown }).status === "ok"; } catch { return false; } })(); resolve({ status: res.statusCode ?? 0, ms: performance.now() - t0, ok }); });
  });
  r.on("timeout", () => r.destroy()); r.on("error", () => resolve(null)); r.end();
});

async function round(): Promise<void> {
  const r = await probeOnce({
    https: (host, path, timeoutMs) => proxiedGet(EGRESS, host, path, timeoutMs),
    vault: async () => { const a = (await askSocket(VAULT_STATUS_SOCKET, { op: "status", id: `u-${Date.now().toString(36)}` }, 10_000)) as { ok?: boolean; status?: { vault?: unknown; n2?: unknown } }; return a?.ok && a.status ? { vault: String(a.status.vault), n2: String(a.status.n2) } : null; },
    n2Link: () => existsSync(N2_LINK_FILE) ? readJson<{ state?: string; rtt_ms?: number } | null>(N2_LINK_FILE, null) : null,
    witness: async () => ({ configured: existsSync(WITNESS_ENV), answer: existsSync(WITNESS_ENV) ? await witnessGet() : null }),
    now: () => Date.now(),
  });
  // Append each round; rewrite the file (dropping what is older than 7 days) about once an hour, not every minute.
  const before = rounds.length;
  rounds = prune([...rounds, r], Date.now());
  if (++sinceRewrite >= 60 || rounds.length !== before + 1) { writeFileSync(HISTORY_FILE, rounds.map((x) => JSON.stringify(x)).join("\n") + "\n", { mode: 0o600 }); sinceRewrite = 0; }
  else appendFileSync(HISTORY_FILE, `${JSON.stringify(r)}\n`, { mode: 0o600 });
  const s = status(rounds, Date.now());
  writeAtomic(STATUS_FILE, JSON.stringify(s), 0o644);
  const down = new Set(s.down);
  for (const id of down) if (!prevDown.has(id)) log({ event: "uptime.down", probe: id });
  for (const id of prevDown) if (!down.has(id)) log({ event: "uptime.recovered", probe: id });
  prevDown = down;
}

const tick = () => { round().catch((e: unknown) => log({ event: "uptime.error", detail: String((e as Error).message ?? e).slice(0, 160) })); };
tick();
setInterval(tick, INTERVAL_MS);
