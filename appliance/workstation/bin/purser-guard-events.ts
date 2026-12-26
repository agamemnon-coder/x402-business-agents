// purser-guard-events (src/guardEvents.ts): the guard's own log, and whether it is sent on.
//   list                    the last events, and whether the log is whole
//   on <host>[:port]        root (run0): send the kept and the new events to this host, your own collector (OTLP over TLS), every ten minutes
//   off                     root (run0): stop; nothing leaves again
//   send                    purser-guard-send.service only: one round
import { readFileSync, rmSync } from "node:fs";
import { request } from "node:https";
import { hostname } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { EVENTS, EVENTS_DIR, parseTarget, readEvents, SEND_CONF, SendConf, sendEvents } from "../src/guardEvents.js";
import { credential, readJson, writeAtomic } from "../src/io.js";

const text = (f: string): string | null => { try { return readFileSync(f, "utf8"); } catch { return null; } };
const say = (s: string) => process.stdout.write(`${s}\n`);
const fail = (s: string): never => { process.stderr.write(`purser-guard-events: ${s}\n`); process.exit(1); };
const root = (what: string) => { if (process.getuid?.() !== 0) fail(`this needs your password: run0 purser-guard-events ${what}`); };
const [cmd = "list", arg] = process.argv.slice(2);

if (cmd === "list") {
  const log = text(join(EVENTS_DIR, EVENTS));
  const r = readEvents(log ?? "");
  for (const e of r.entries.slice(-40)) say(`${e.at.slice(0, 16).replace("T", " ")}  ${e.severity.padEnd(8)} ${e.kind.padEnd(20)} ${e.text}`);
  say(log === null ? "No events are kept yet." : r.whole ? `${r.entries.at(-1)?.seq ?? 0} events so far; the log is whole.` : "The log was changed or cut: what comes after the last line above cannot be trusted.");
  // Only a file that is really not there means "kept here"; one that cannot be read is said to be so.
  let choice: string | null;
  try { choice = readFileSync(SEND_CONF, "utf8"); } catch (e) { choice = (e as NodeJS.ErrnoException).code === "ENOENT" ? null : ""; }
  const to = choice ? SendConf.safeParse((() => { try { return JSON.parse(choice) as unknown; } catch { return null; } })()) : null;
  say(choice === null ? "Kept on this laptop only." : `Sent on to ${to?.success ? to.data.host : "a host that could not be read"}. Stop: run0 purser-guard-events off`);
  process.exit(r.whole ? 0 : 1);
} else if (cmd === "on") {
  root("on <host>");
  const t = parseTarget(arg) ?? fail("give one host name, with a port if it is not 443: on logs.example.com:4318");
  writeAtomic(SEND_CONF, `${JSON.stringify(t)}\n`, 0o644);
  say(`The events kept so far and every new one go to ${t.host}:${t.port}, every ten minutes. Stop: run0 purser-guard-events off`);
} else if (cmd === "off") {
  root("off");
  rmSync(SEND_CONF, { force: true });
  say("Off: nothing is sent. The events stay on this laptop.");
} else if (cmd === "send") {
  // systemd hands in the choice, the log and (when the owner sealed one) the collector's token as credentials: this
  // service has no other way to a file of the machine.
  const cursorFile = join(process.env.STATE_DIRECTORY ?? "/var/lib/purser-guard-send", "cursor.json");
  const cursor = z.object({ cursor: z.number().int().min(0) }).catch({ cursor: 0 }).parse(readJson(cursorFile, null)).cursor;
  const r = await sendEvents({
    conf: credential("purser-guard-choice"), log: credential("purser-guard-log") ?? "", cursor, host: hostname(), token: credential("purser-guard-token"),
    post: (o) => new Promise((resolve, reject) => {
      const q = request({ host: o.host, port: o.port, path: o.path, method: "POST", servername: o.host, rejectUnauthorized: true, minVersion: "TLSv1.2", timeout: 20_000, headers: { ...o.headers, "content-length": Buffer.byteLength(o.body) } }, (res) => { res.resume(); res.on("end", () => resolve(res.statusCode ?? 0)); });
      q.on("timeout", () => q.destroy(new Error("no answer in 20 seconds"))); q.on("error", reject); q.end(o.body);
    }),
  });
  if (r.cursor !== cursor) writeAtomic(cursorFile, JSON.stringify({ cursor: r.cursor }));
  say(`PURSER_GUARD_SEND_EVENT=${JSON.stringify({ ok: r.ok, sent: r.sent, why: r.why })}`);
  process.exit(r.ok ? 0 : 1);
} else fail("list, on <host>[:port], off");
