// The one "touch your key" screen, as the setup program sees it. The screen itself is rootfs/usr/libexec/purser/
// purser-key-screen: its own session on VT 8, where no desktop program can draw or read what is typed. One JSON line
// each way per question. It shows text, never markup, and has no countdown.
import { createServer, type Server, type Socket } from "node:net";
import { chmodSync, chownSync, rmSync } from "node:fs";
import { z } from "zod";
import type { Look } from "./facts.js";

export interface View {
  kind: "choice" | "pin" | "newpin" | "paper" | "show" | "touch";
  title: string; say: string[]; primary?: string; second?: string;
  /** A paper key to write down (kind "show"). It exists on this screen only. */
  secret?: string;
  /** Tries left, only when the key itself said so. */
  tries?: number | null;
}
export const Reply = z.union([z.strictObject({ t: z.enum(["yes", "second", "cancel"]) }), z.strictObject({ t: z.literal("text"), text: z.string().min(1).max(200) })]);
export type Reply = z.infer<typeof Reply>;
export interface Screen {
  ask(v: View): Promise<Reply>;
  /** Shows the touch moment while `work` runs. Cancel aborts the work; "second" too. */
  touch<T>(v: Omit<View, "kind">, work: (signal: AbortSignal) => Promise<T>): Promise<{ t: "done"; v: T } | { t: "cancel" | "second" }>;
}
// eslint-disable-next-line no-control-regex -- text from a file name, a commit or a password's title: controls and direction marks go
export const plainText = (s: string, max = 160) => s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

/** The screen over its socket: it connects once, is asked one thing at a time, and an answer to an old question is dropped. */
export async function socketScreen(o: { path: string; gid: number | null; look: Look; words: string | null; start: () => Promise<void>; waitMs?: number }): Promise<Screen & { close: () => void }> {
  rmSync(o.path, { force: true });
  let sock: Socket | null = null, n = 0, buf = "", waiting: { id: number; got: (r: Reply) => void } | null = null;
  const gone = () => { const w = waiting; waiting = null; w?.got({ t: "cancel" }); };
  const server: Server = createServer((s) => {
    if (sock) { s.destroy(); return; }
    sock = s; s.setEncoding("utf8"); s.on("error", gone); s.on("close", gone);
    s.on("data", (d: string) => {
      buf += d; if (buf.length > 4096) { s.destroy(); return; }
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let j: { id?: unknown; reply?: unknown }; try { j = JSON.parse(line) as typeof j; } catch { continue; }
        const r = Reply.safeParse(j?.reply); if (!r.success || !waiting || j.id !== waiting.id) continue;
        const w = waiting; waiting = null; w.got(r.data);
      }
    });
  });
  await new Promise<void>((ok, bad) => { server.once("error", bad); server.listen(o.path, ok); });
  if (o.gid !== null) chownSync(o.path, 0, o.gid);
  chmodSync(o.path, 0o660);
  const close = () => { sock?.end(); server.close(); rmSync(o.path, { force: true }); };
  try {
    const here = new Promise<void>((ok, bad) => { const t = setTimeout(() => bad(new Error("the key screen did not start")), o.waitMs ?? 20_000); server.once("connection", () => { clearTimeout(t); ok(); }); });
    here.catch(() => undefined);
    await o.start(); await here;
  } catch (e) { close(); throw e; }
  const ask = (v: View): Promise<Reply> => new Promise((got) => {
    if (!sock || sock.destroyed) { got({ t: "cancel" }); return; }
    waiting = { id: ++n, got };
    sock.write(`${JSON.stringify({ id: n, look: o.look, words: o.words, view: { ...v, title: plainText(v.title, 120), say: v.say.map((x) => plainText(x, 300)) } })}\n`);
  });
  return {
    ask, close,
    async touch(v, work) {
      const stop = new AbortController(), asked = ask({ ...v, kind: "touch" });
      const w = work(stop.signal).then((r) => ({ t: "done" as const, v: r }));
      const first = await Promise.race([w, asked]);
      if (first.t === "done") { waiting = null; return first; }
      stop.abort(); await w.catch(() => undefined);
      return { t: first.t === "second" ? "second" : "cancel" };
    },
  };
}
