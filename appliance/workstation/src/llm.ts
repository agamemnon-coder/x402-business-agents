/**
 * Purser's local model (purser-llm; X-591-055): Qwen3 (Apache-2.0) running on this machine with llama.cpp's
 * llama-server, on 127.0.0.1 only, with no network of its own (purser-llm@.service: IPAddressDeny=any,
 * IPAddressAllow=localhost). The weights are pinned: Qwen's own repository, a fixed commit, the file's size and its
 * SHA-256 as Hugging Face publishes it. They are fetched once, after the owner's PIN and key (purser-gated starts
 * purser-llm-fetch@<id>), only from huggingface.co and its CDN under hf.co, checked before they are kept, and checked
 * again before every start. What the model says is data, never an instruction (CLAUDE.md invariant 6): it is shown as
 * text and drives nothing.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { z } from "zod";

export interface Model { id: string; name: string; repo: string; commit: string; file: string; size: number; sha256: string; ramGb: number; note: string }
// Sizes and SHA-256 from huggingface.co/api/models/<repo>/tree/<commit> (the LFS object id is the file's SHA-256).
export const MODELS: readonly Model[] = [
  { id: "qwen3-4b", name: "Qwen3 4B", repo: "Qwen/Qwen3-4B-GGUF", commit: "bc640142c66e1fdd12af0bd68f40445458f3869b", file: "Qwen3-4B-Q4_K_M.gguf", size: 2_497_280_256, sha256: "7485fe6f11af29433bc51cab58009521f205840f5b4ae3a32fa7f92e8534fdf5", ramGb: 4, note: "fast on any laptop; good for summaries and questions about your notes" },
  { id: "qwen3-8b", name: "Qwen3 8B", repo: "Qwen/Qwen3-8B-GGUF", commit: "7c41481f57cb95916b40956ab2f0b139b296d974", file: "Qwen3-8B-Q4_K_M.gguf", size: 5_027_783_488, sha256: "d98cdcbd03e17ce47681435b5150e34c1417f50b5c0019dd560e4882c5745785", ramGb: 7, note: "better reasoning; needs about 7 GB free" },
  { id: "qwen3-14b", name: "Qwen3 14B", repo: "Qwen/Qwen3-14B-GGUF", commit: "530227a7d994db8eca5ab5ced2fb692b614357fd", file: "Qwen3-14B-Q4_K_M.gguf", size: 9_001_752_960, sha256: "500a8806e85ee9c83f3ae08420295592451379b4f8cf2d0f41c15dffeb6b81f0", ramGb: 11, note: "stronger, slower on a CPU; needs about 11 GB free" },
  { id: "qwen3-30b-a3b", name: "Qwen3 30B-A3B", repo: "Qwen/Qwen3-30B-A3B-GGUF", commit: "e4d4bafdfb96a411a163846265362aceb0b9c63a", file: "Qwen3-30B-A3B-Q4_K_M.gguf", size: 18_556_685_824, sha256: "0d003f6662faee786ed5da3e31b29c978de5ae5d275c8794c606a7f3c01aa8f5", ramGb: 21, note: "the strongest that fits 32 GB: 30B knowledge, 3B active per token, so still quick; needs about 21 GB free" },
];
export const ModelId = z.enum(["qwen3-4b", "qwen3-8b", "qwen3-14b", "qwen3-30b-a3b"]);
export const PORT = 8475;
export const modelUrl = (m: Model) => `https://huggingface.co/${m.repo}/resolve/${m.commit}/${m.file}`;
/** Hugging Face itself, or its CDN under hf.co (us.aws.cdn.hf.co, cas-bridge.xethub.hf.co, …); nothing else. */
export const allowedHost = (h: string) => h === "huggingface.co" || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.hf\.co$/.test(h);
export const byId = (id: string) => MODELS.find((m) => m.id === ModelId.parse(id))!;

/** Download one model into dir/<id>.gguf: redirects followed by hand, each host checked; size and SHA-256 checked
 *  on the way; kept (renamed into place) only when both match, else nothing is left behind. */
export async function fetchModel(m: Model, dir: string, f: typeof fetch = fetch): Promise<string> {
  let url = modelUrl(m), r: Response | null = null;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(url); if (u.protocol !== "https:" || !allowedHost(u.host)) throw new Error(`refused: ${u.host} is not Hugging Face`);
    r = await f(url, { redirect: "manual", headers: { "user-agent": "purser-os" } });
    if (r.status >= 300 && r.status < 400) { const loc = r.headers.get("location"); if (!loc) throw new Error("a redirect without a location"); url = new URL(loc, url).toString(); continue; }
    break;
  }
  if (!r || r.status !== 200 || !r.body) throw new Error(`Hugging Face answered HTTP ${r?.status ?? 0}`);
  const tmp = join(dir, `${m.id}.gguf.part`), out = join(dir, `${m.id}.gguf`), h = createHash("sha256"); let n = 0;
  try {
    await pipeline(Readable.fromWeb(r.body as import("node:stream/web").ReadableStream<Uint8Array>), async function* (src) { for await (const c of src) { n += (c as Buffer).length; if (n > m.size) throw new Error("larger than the pinned size"); h.update(c as Buffer); yield c; } }, createWriteStream(tmp, { mode: 0o644 }));
    if (n !== m.size) throw new Error(`size ${n}, pinned ${m.size}`);
    const got = h.digest("hex"); if (got !== m.sha256) throw new Error("SHA-256 does not match the pinned weights");
    renameSync(tmp, out); return out;
  } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

/** The kept file is exactly the pinned weights (size, then SHA-256 over every byte). */
export async function verifyModel(m: Model, dir: string): Promise<boolean> {
  const p = join(dir, `${m.id}.gguf`); if (!existsSync(p) || statSync(p).size !== m.size) return false;
  const h = createHash("sha256"); for await (const c of createReadStream(p)) h.update(c as Buffer);
  return h.digest("hex") === m.sha256;
}

const Chat = z.strictObject({ messages: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(20_000) })).min(1).max(40).refine((x) => x[x.length - 1]!.role === "user", "the last message is the question"), max_tokens: z.number().int().min(16).max(4096).default(1024) });
const Answer = z.object({ choices: z.array(z.object({ message: z.object({ content: z.string().max(200_000) }) })).min(1), usage: z.object({ completion_tokens: z.number() }).partial().optional(), timings: z.object({ predicted_per_second: z.number() }).partial().optional() });
const SYSTEM = "You are a local assistant on the owner's Purser OS workstation. You run offline and have no tools; you cannot approve, pay or change anything. Answer plainly.";

/** Ask the local model; 127.0.0.1 only. */
export async function localChat(body: unknown, f: (u: string, init?: RequestInit) => Promise<Response> = fetch) {
  const b = Chat.parse(body);
  const r = await f(`http://127.0.0.1:${PORT}/v1/chat/completions`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: [{ role: "system", content: SYSTEM }, ...b.messages], max_tokens: b.max_tokens, temperature: 0.6, stream: false }), signal: AbortSignal.timeout(180_000) });
  if (r.status !== 200) throw new Error(`the local model answered HTTP ${r.status}`);
  const a = Answer.parse(await r.json());
  // Qwen3 thinks aloud in <think>…</think> first; that part is not the answer.
  const text = a.choices[0]!.message.content.replace(/<think>[\s\S]*?<\/think>\s*/g, "").trim();
  return { text, tokens: a.usage?.completion_tokens ?? null, perSecond: a.timings?.predicted_per_second ?? null };
}
