/**
 * Ask Purser's conversations, kept on this machine (ROADMAP.md 518, "Sealed history"): one file in the owner's sealed
 * home, encrypted at rest with AES-256-GCM when a history key exists (32 random bytes, 0600, made on first use by the
 * desk), each conversation deletable one by one. What is read back is parsed with zod; a file that does not decrypt
 * (another key, a changed byte) is refused, never half-read. Nothing here is sent anywhere.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { z } from "zod";

const Proposal = z.strictObject({ id: z.string().max(80), label: z.string().max(200), app: z.string().max(40), hint: z.string().max(400) });
export const Turn = z.strictObject({
  at: z.string().max(40), q: z.string().max(2000), a: z.string().max(8000),
  engine: z.enum(["claude", "local"]), model: z.string().max(100), private: z.boolean(),
  citations: z.array(z.string().max(220)).max(20), proposals: z.array(Proposal).max(3), flagged: z.array(z.string().max(200)).max(10),
});
export type Turn = z.infer<typeof Turn>;
export const Conversation = z.strictObject({ id: z.string().regex(/^c-[0-9a-f]{12}$/), title: z.string().max(120), at: z.string().max(40), turns: z.array(Turn).max(200) });
export type Conversation = z.infer<typeof Conversation>;
const History = z.array(Conversation).max(500);
const Sealed = z.strictObject({ v: z.literal(1), alg: z.literal("aes-256-gcm"), iv: z.string().regex(/^[A-Za-z0-9+/=]{16}$/), tag: z.string().regex(/^[A-Za-z0-9+/=]{24}$/), data: z.string().max(64 << 20) });

export const newConversationId = () => `c-${randomBytes(6).toString("hex")}`;

function key(keyFile: string | null, create: boolean): Buffer | null {
  if (!keyFile) return null;
  if (!existsSync(keyFile)) { if (!create) return null; mkdirSync(dirname(keyFile), { recursive: true, mode: 0o700 }); writeFileSync(keyFile, randomBytes(32), { mode: 0o600, flag: "wx" }); }
  const k = readFileSync(keyFile); if (k.length !== 32) throw new Error("the history key is not 32 bytes");
  return k;
}

export function historyStore(o: { file: string; keyFile: string | null; createKey?: boolean }) {
  const load = (): { sealed: boolean; conversations: Conversation[] } => {
    if (!existsSync(o.file)) return { sealed: !!key(o.keyFile, false), conversations: [] };
    const raw = JSON.parse(readFileSync(o.file, "utf8")) as unknown;
    const s = Sealed.safeParse(raw);
    if (s.success) {
      const k = key(o.keyFile, false); if (!k) throw new Error("the history is sealed and its key is not here");
      let plain: string;
      try { const d = createDecipheriv("aes-256-gcm", k, Buffer.from(s.data.iv, "base64"), { authTagLength: 16 }); d.setAuthTag(Buffer.from(s.data.tag, "base64")); plain = Buffer.concat([d.update(Buffer.from(s.data.data, "base64")), d.final()]).toString("utf8"); } catch { throw new Error("refused: the history does not decrypt with this key (changed or another key)"); }
      return { sealed: true, conversations: History.parse(JSON.parse(plain)) };
    }
    return { sealed: false, conversations: History.parse(raw) };
  };
  const save = (list: readonly Conversation[]) => {
    const plain = JSON.stringify(History.parse(list));
    const k = key(o.keyFile, o.createKey ?? true);
    let out = plain;
    if (k) { const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(plain, "utf8"), c.final()]); out = JSON.stringify({ v: 1, alg: "aes-256-gcm", iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }); }
    mkdirSync(dirname(o.file), { recursive: true, mode: 0o700 });
    const tmp = `${o.file}.tmp`; writeFileSync(tmp, out, { mode: 0o600 }); renameSync(tmp, o.file);
    return { sealed: !!k };
  };
  return {
    load,
    /** Add a turn to a conversation (a new one when the id is unknown or absent); newest conversation first. */
    append(id: string | undefined, turn: Turn): Conversation {
      const list = load().conversations, t = Turn.parse(turn);
      let c = id ? list.find((x) => x.id === id) : undefined;
      if (!c) { c = { id: id && /^c-[0-9a-f]{12}$/.test(id) ? id : newConversationId(), title: t.q.slice(0, 80), at: t.at, turns: [] }; list.unshift(c); }
      c.turns.push(t); c.at = t.at; if (c.turns.length > 200) c.turns.splice(0, c.turns.length - 200);
      save([c, ...list.filter((x) => x !== c)].slice(0, 500));
      return c;
    },
    /** Forget one conversation, or all of them with id "all". */
    forget(id: string): number {
      const list = load().conversations, keep = id === "all" ? [] : list.filter((x) => x.id !== id);
      save(keep); return list.length - keep.length;
    },
  };
}
