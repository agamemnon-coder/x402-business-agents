// What the owner's desktop may ask of the key (bin/purser-key-open.ts): the request's shape, the pause after a cancel,
// and the answer. The desktop is not trusted here: a program running as the owner can ask, so each question names what
// it is for on the key screen, waits for the owner there, and a cancelled one can not be repeated at once.
import { z } from "zod";
import { createHash } from "node:crypto";
import { Look } from "./facts.js";
import type { Host, KeySteps } from "./setup.js";
import { parseDoors } from "./vaultKey.js";

export const OPEN_SOCKET = "/run/purser-key-open/open.sock";
export const MAX_SIGN = 8 * 1024 * 1024;
const Title = z.string().min(1).max(200);
export const OpenRequest = z.discriminatedUnion("op", [
  z.strictObject({ op: z.literal("vault.open") }),
  z.strictObject({ op: z.literal("vault.restore"), doors: z.string().max(100_000) }),
  z.strictObject({ op: z.literal("vault.secret"), title: Title, sealed: z.string().max(200_000).regex(/^[A-Za-z0-9+/]+={0,2}$/) }),
  z.strictObject({ op: z.literal("sign"), ns: z.enum(["git", "file"]), name: Title, message: z.string().max(Math.ceil(MAX_SIGN / 3) * 4).regex(/^[A-Za-z0-9+/]*={0,2}$/) }),
  z.strictObject({ op: z.literal("look"), look: Look }),
]);
export type OpenRequest = z.infer<typeof OpenRequest>;
export type OpenAnswer = { ok: true; key?: string; pub?: string; doors?: string; text?: string; signature?: string } | { ok: false; code: string; say: string };

/** What the screen says is being signed, read from the bytes themselves and never from the caller's name for them alone. */
export function signedWords(ns: "git" | "file", name: string, bytes: Buffer): string[] {
  const sum = createHash("sha256").update(bytes).digest("hex").match(/.{8}/g)!.join(" ");
  if (ns === "file") return [`A file. The program that asks calls it: ${name}`, `Its SHA-256: ${sum}`];
  const t = bytes.toString("utf8"), cut = t.indexOf("\n\n"), head = cut < 0 ? t : t.slice(0, cut), subject = cut < 0 ? "" : t.slice(cut + 2).split("\n")[0]!;
  const kind = /^tree [0-9a-f]{40,64}$/m.test(head) ? "A code change (git commit)" : /^object [0-9a-f]{40,64}$/m.test(head) ? "A version mark (git tag)" : "Something from git";
  return [`${kind}: ${subject || "without a title"}`, `Its SHA-256: ${sum}`];
}

export interface OpenDeps { /** The owner's desktop is in front and not locked. */ unlocked: () => Promise<boolean>; /** Not locked meanwhile. The key screen itself is in front then, so only the lock is asked. */ stillOpen: () => Promise<boolean>; calm: { may: () => boolean; cancelled: () => void; fine: () => void }; host: Host; screen: <T>(work: (s: KeySteps) => Promise<T>) => Promise<T | null>; /** The one turn at the key screen, which every writer of the record holds. */ turn: () => (() => void) | null }
export async function answer(q: OpenRequest, d: OpenDeps): Promise<OpenAnswer> {
  if (q.op === "look") {
    const done = d.turn(); if (!done) return { ok: false, code: "busy", say: "The key screen is in use. Finish that first." };
    try { const r = d.host.record.read(); if (!r) return { ok: false, code: "not_read", say: "Could not read this." }; d.host.record.write({ ...r, look: q.look }); return { ok: true }; } finally { done(); }
  }
  // A locked laptop with the key still in it: no question. It is asked again before the answer goes out, because the
  // laptop may lock while a question waits. The lock mark is the desktop's own word: a help, not a wall (YOUR-KEY.md, Limits).
  const LOCKED = { ok: false as const, code: "locked", say: "The screen is locked. Unlock it first." };
  if (!(await d.unlocked())) return LOCKED;
  if (!d.calm.may()) return { ok: false, code: "wait", say: "You just cancelled this. Wait a moment, then ask again." };
  const doors = d.host.doors.read(), copy = q.op === "vault.restore" ? parseDoors(q.doors) : null;
  if (q.op === "vault.restore" && (doors !== "none" || !copy)) return { ok: false, code: "no_copy", say: doors !== "none" ? "Your passwords have a lock on this laptop already." : "This copy of the lock can not be read." };
  if (q.op !== "sign" && q.op !== "vault.restore" && (doors === "none" || doors === null)) return { ok: false, code: "not_set_up", say: doors === null ? "The laptop could not read the lock of your passwords." : "Your passwords are not locked with a key." };
  if (q.op === "sign" && !d.host.signer.there()) return { ok: false, code: "not_set_up", say: "Signing is not set up yet." };
  let r: Awaited<ReturnType<KeySteps["openVault"]>> | Awaited<ReturnType<KeySteps["restoreVault"]>> | Awaited<ReturnType<KeySteps["showSecret"]>> | Awaited<ReturnType<KeySteps["sign"]>> | null;
  try {
    r = await d.screen<NonNullable<typeof r>>((s) => q.op === "vault.open" ? s.openVault() : q.op === "vault.restore" ? s.restoreVault(copy!) : q.op === "vault.secret" ? s.showSecret(q.title, q.sealed) : (() => { const b = Buffer.from(q.message, "base64"); return s.sign(q.ns, signedWords(q.ns, q.name, b), b); })());
  } catch { return { ok: false, code: "no_screen", say: "The key screen did not start. Nothing was opened." }; }
  if (r === null) return { ok: false, code: "busy", say: "The key screen is in use. Finish that first." };
  if (!r.ok) { d.calm.cancelled(); /* also what ended by itself: no program may show the screen again and again */ return { ok: false, code: r.why, say: r.why === "cancelled" ? "Cancelled. Nothing was opened or signed." : "Nothing was opened or signed." }; }
  if (!(await d.stillOpen())) { d.calm.cancelled(); return { ok: false, code: "locked", say: "The screen locked while the question was open, so the answer was thrown away. Unlock it and ask again." }; }
  d.calm.fine();
  return { ok: true, ...r.v, ...(q.op === "vault.open" && doors !== "none" && doors ? { pub: doors.pub, doors: JSON.stringify(doors) } : {}) };
}
