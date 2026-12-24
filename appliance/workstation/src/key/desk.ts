// "Your key" as purser-desk serves it (Settings): what was read now, the steps to start, the passwords' lock, and
// signing. The desk runs as the owner and can not open a key: every touch goes through root's key screen, and starting a
// step asks for the owner's password first (polkit). The passwords' key is kept in this process's memory only, and
// forgotten when the screen locks, a key is taken out, ten minutes pass unused, or the owner closes it.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { changeVaultKey, codeOf, DeepText, vaultOpensWith, type passwordVault } from "../passwords/vault.js";
import { diskFacts, FlowId, LOST_HOW, parseRecord, yourKeyView, type KeyRecord, type Look, type YourKeyInput } from "./facts.js";
import { MAX_SIGN, type OpenAnswer, type OpenRequest } from "./open.js";
import { parseDoors, sealDeep } from "./vaultKey.js";

export const YOUR_KEY_CALLS = ["yourkey.read", "yourkey.start", "yourkey.sound", "yourkey.vault_open", "yourkey.vault_close", "yourkey.deep", "yourkey.signed", "yourkey.sign_file", "yourkey.git"] as const;
export type YourKeyCall = (typeof YOUR_KEY_CALLS)[number];
type R = { ok: true; data: unknown; message?: string } | { ok: false; code: string; message: string };
const ok = (data: unknown, message?: string): R => ({ ok: true, data, ...(message ? { message } : {}) }), no = (code: string, message: string): R => ({ ok: false, code, message });

// --- The passwords' key, in memory --------------------------------------------------------------------------------------
export class VaultLocked extends Error { constructor() { super("Your passwords are locked. Open them with your key."); } }
export interface HolderDeps { dir: string; keyFile: string; record: () => KeyRecord | null; now: () => number; awayAt: () => number | null; screenLocked: () => boolean }
export const IDLE_MS = 10 * 60_000;
export function vaultHolder(d: HolderDeps) {
  let held: { key: Uint8Array; pub: string; since: number; used: number } | null = null;
  const forget = () => { held?.key.fill(0); held = null; };
  const check = () => { if (held && ((d.awayAt() ?? 0) >= held.since || d.now() - held.used > IDLE_MS || d.now() < held.since || d.screenLocked())) forget(); return held; };
  /** Does the old key file open the passwords that are there? One made on this laptop before the backup came back does not. */
  const oldKeyFits = () => { if (!existsSync(d.keyFile)) return false; try { return vaultOpensWith(d.dir, new Uint8Array(readFileSync(d.keyFile))); } catch { return false; } };
  /** The lock's copy that came with the passwords from another laptop, when this one has no lock and no old key that fits. */
  const copy = (): string | null => { if (d.record()?.vault !== null || !existsSync(join(d.dir, "vault.pqenc")) || !existsSync(join(d.dir, "vault-lock.json")) || oldKeyFits()) return null; try { const t = readFileSync(join(d.dir, "vault-lock.json"), "utf8"); return t.length <= 100_000 && parseDoors(t) ? t : null; } catch { return null; } };
  /** Locked with a key? A record that can not be read counts as yes; so does a vault whose old key file is gone. */
  const on = () => { const r = d.record(); return r === null || r.vault !== null || copy() !== null || (!existsSync(d.keyFile) && existsSync(join(d.dir, "vault.pqenc"))); };
  return {
    /** The lock is made, and the passwords still lie under the old key file: they move at the first opening. */
    waits: () => d.record()?.vault != null && existsSync(d.keyFile),
    copy,
    on, forget, sweep: () => { check(); }, isOpen: () => !on() || check() !== null, pub: () => check()?.pub ?? null,
    /** For passwordVault(): the key, null for the old key file, or VaultLocked. */
    key: (): Uint8Array | null => { if (!on()) return null; const h = check(); if (!h) throw new VaultLocked(); h.used = d.now(); return h.key; },
    /** The key as root's screen gave it. The first time, the vault moves from its old key file to it, and the file goes. */
    take(key: Uint8Array, pub: string, doors?: string, cameBack = false): boolean {
      if (key.length !== 32) return false;
      if (!vaultOpensWith(d.dir, key)) {
        if (!existsSync(d.keyFile)) return false;
        try { changeVaultKey(d.dir, new Uint8Array(readFileSync(d.keyFile)), key, new Date(d.now())); } catch { return false; }
      }
      // `cameBack`: the passwords came from a backup, so a key file made here never fitted them. It may open another copy: kept.
      if (cameBack && existsSync(d.keyFile)) renameSync(d.keyFile, `${d.keyFile}.other`);
      if (existsSync(d.keyFile)) { writeFileSync(d.keyFile, Buffer.alloc(32)); rmSync(d.keyFile, { force: true }); }
      // The lock beside what it locks, for a backup of the home folder: its boxes open only with the key or the paper.
      if (doors && parseDoors(doors)) try { writeFileSync(join(d.dir, "vault-lock.json"), `${doors}\n`, { mode: 0o600 }); } catch { /* a copy only */ }
      held = { key, pub, since: d.now(), used: d.now() }; return true;
    },
  };
}
export type VaultHolder = ReturnType<typeof vaultHolder>;

// --- Signing -------------------------------------------------------------------------------------------------------------
export type Exec = (cmd: string, args: string[], input?: Uint8Array) => { status: number | null; stdout: string };
export type Signed = "yours" | "changed" | "unsigned" | "unknown";
export const SIGN_PROGRAM = "/usr/bin/purser-sign";
const NAME = /^[^/\u0000-\u001f\u007f]{1,200}$/; // eslint-disable-line no-control-regex -- a file's own name, refused with control characters
export function signer(o: { home: string; exec: Exec; pub: () => string | null; repo: string }) {
  const conf = join(o.home, ".config/purser/key"), allowed = join(conf, "allowed-signers"), before = join(conf, "git-before.json"), DIRS = ["Documents", "Downloads"] as const;
  const trust = (): boolean => { const p = o.pub(); if (!p) return false; mkdirSync(conf, { recursive: true, mode: 0o700 }); const t = `you namespaces="git,file" ${p}\n`; if (!existsSync(allowed) || readFileSync(allowed, "utf8") !== t) writeFileSync(allowed, t, { mode: 0o600 }); return true; };
  const git = (args: string[]) => o.exec("git", ["config", "--global", ...args]);
  const SET = (pub: string): [string, string][] => [["gpg.format", "ssh"], ["user.signingkey", `key::${pub}`], ["gpg.ssh.program", SIGN_PROGRAM], ["gpg.ssh.allowedSignersFile", allowed], ["commit.gpgsign", "true"], ["tag.gpgsign", "true"]];
  const state = (file: string): Signed => {
    if (!existsSync(`${file}.sig`)) return "unsigned";
    try { if (!trust() || statSync(file).size > MAX_SIGN) return "unknown"; return o.exec("ssh-keygen", ["-Y", "verify", "-q", "-f", allowed, "-I", "you", "-n", "file", "-s", `${file}.sig`], readFileSync(file)).status === 0 ? "yours" : "changed"; } catch { return "unknown"; }
  };
  return {
    files() {
      const all = DIRS.flatMap((dir) => { try { return readdirSync(join(o.home, dir), { withFileTypes: true }).filter((e) => e.isFile() && NAME.test(e.name) && !/^\.|\.sig$|\.part$/.test(e.name)).map((e) => ({ dir, name: e.name, at: statSync(join(o.home, dir, e.name)).mtimeMs })); } catch { return []; } });
      return all.sort((a, b) => b.at - a.at).slice(0, 12).map((f) => ({ dir: f.dir, name: f.name, state: state(join(o.home, f.dir, f.name)) }));
    },
    path(body: unknown): string | null { const b = z.strictObject({ dir: z.enum(DIRS), name: z.string().regex(NAME) }).safeParse(body); if (!b.success || b.data.name === "." || b.data.name === "..") return null; const f = join(o.home, b.data.dir, b.data.name); try { return statSync(f).isFile() && statSync(f).size <= MAX_SIGN ? f : null; } catch { return null; } },
    /** Keep the signature only when this machine's own check says it is yours, over the file as it is now. */
    keep(file: string, signature: string): boolean { const t = `${file}.sig`; const old = existsSync(t) ? readFileSync(t) : null; writeFileSync(`${t}.part`, signature); renameSync(`${t}.part`, t); if (state(file) === "yours") return true; if (old) writeFileSync(t, old); else rmSync(t, { force: true }); return false; },
    commits() {
      if (!trust() || !existsSync(o.repo)) return [];
      const r = o.exec("git", ["-C", o.repo, "-c", "gpg.format=ssh", "-c", "gpg.ssh.program=ssh-keygen", "-c", `gpg.ssh.allowedSignersFile=${allowed}`, "log", "-5", "--format=%G?%x09%s"]);
      return r.status !== 0 ? null : r.stdout.split("\n").filter(Boolean).map((l) => { const g = l.slice(0, 1); return { subject: l.slice(2, 122), state: (g === "G" ? "yours" : g === "N" ? "unsigned" : g === "B" ? "changed" : "unknown") as Signed }; });
    },
    gitOn: (): boolean | null => { const p = o.pub(); if (!p) return false; const r = git(["--get", "user.signingkey"]), f = git(["--get", "gpg.ssh.program"]); return r.status === null || f.status === null ? null : r.stdout.trim() === `key::${p}` && f.stdout.trim() === SIGN_PROGRAM; },
    /** Git signs with the key from now on; what was set before is kept, and put back when it is switched off. */
    setGit(on: boolean): boolean {
      const pub = o.pub(); if (on && !pub) return false;
      const keys = SET(pub ?? "").map(([k]) => k);
      if (on) {
        if (!trust()) return false;
        if (!existsSync(before)) { const was = Object.fromEntries(keys.map((k) => { const r = git(["--get", k]); return [k, r.status === 0 ? r.stdout.replace(/\n$/, "") : null]; })); mkdirSync(dirname(before), { recursive: true, mode: 0o700 }); writeFileSync(before, JSON.stringify(was), { mode: 0o600 }); }
        return SET(pub!).every(([k, v]) => git([k, v]).status === 0);
      }
      const was = z.record(z.string(), z.string().nullable()).catch({}).parse((() => { try { return JSON.parse(readFileSync(before, "utf8")) as unknown; } catch { return {}; } })());
      const done = keys.map((k) => { const v = was[k]; if (typeof v === "string") return git([k, v]).status === 0; const r = git(["--unset-all", k]); return r.status === 0 || r.status === 5; }).every(Boolean);
      if (done) rmSync(before, { force: true });
      return done;
    },
  };
}

// --- The calls -------------------------------------------------------------------------------------------------------------
export interface YourKeyDeps {
  now: () => Date;
  /** Keys plugged in (purser-key-info) and this user's login keys; null for what was not read. */
  look: () => Promise<Pick<YourKeyInput, "keys" | "loginKeys" | "agentsResume">>;
  /** Ask root for the disk's list of ways in, then its text. */
  disk: () => Promise<string | null>; record: () => KeyRecord | null;
  /** The desktop's own look now (dark, contrast, text size, screen reader). */
  desktopLook: () => Omit<Look, "sound">;
  start: (unit: string) => Promise<boolean>; ask: (q: OpenRequest) => Promise<OpenAnswer>;
  holder: VaultHolder; vault: Pick<ReturnType<typeof passwordVault>, "deepen" | "sealedOf" | "undeepen">; sign: ReturnType<typeof signer>;
}
export function yourKeyCalls(d: YourKeyDeps): Record<YourKeyCall, (body: unknown) => Promise<R>> {
  const asked = async (q: OpenRequest) => { try { const r = await d.ask(q); return r.ok || typeof r.say === "string" ? r : { ok: false as const, code: "no_answer", say: "The key screen did not answer. Nothing was opened." }; } catch { return { ok: false as const, code: "no_answer", say: "The key screen did not answer. Nothing was opened." }; } };
  /** Tell the key screen how the desktop looks, only when that changed. */
  const dress = async (sound: boolean | null) => {
    const r = d.record(); if (!r) return { ok: false as const, code: "not_read", say: "Could not read this." };
    const look = { ...d.desktopLook(), sound: sound ?? r.look.sound };
    return JSON.stringify(Object.entries(look).sort()) === JSON.stringify(Object.entries(r.look).sort()) ? { ok: true as const } : asked({ op: "look", look });
  };
  return {
    "yourkey.read": async () => {
      await dress(null); const [look, disk] = await Promise.all([d.look().catch(() => ({ keys: null, loginKeys: null, agentsResume: null })), d.disk().catch(() => null)]), now = d.now();
      return ok({ ...yourKeyView({ now, ...look, disk: diskFacts(disk, now), record: d.record(), vaultWaits: d.holder.waits(), lockCopy: d.holder.copy() !== null }), at: now.toISOString(), vaultOpen: d.holder.on() ? d.holder.isOpen() : null, git: d.sign.gitOn() });
    },
    "yourkey.start": async (b) => {
      const f = z.strictObject({ flow: FlowId }).safeParse(b); if (!f.success) return no("bad_request", "This is not a step of this page.");
      if (f.data.flow === "lost") return no("not_here", `You are signed in already. ${LOST_HOW}`);
      if (f.data.flow === "vault" && d.holder.copy() !== null) return no("lock_copy", "Your passwords came from another laptop. First put their lock back, on this page.");
      // Closed now, so the next opening writes the copy of the lock as it is after this step.
      if (f.data.flow === "paper" || f.data.flow === "vault") d.holder.forget();
      return (await d.start(`purser-key-setup@${f.data.flow}.service`)) ? ok(null, "Look at the key screen.") : no("not_started", "This step did not start. Nothing was changed.");
    },
    "yourkey.sound": async (b) => { const x = z.strictObject({ on: z.boolean() }).safeParse(b); if (!x.success) return no("bad_request", "On or off?"); const r = await dress(x.data.on); return r.ok ? ok(null, x.data.on ? "Sound on" : "Sound off") : no(r.code, r.say); },
    "yourkey.vault_open": async () => {
      if (!d.holder.on()) return no("not_set_up", "Your passwords are not locked with a key.");
      if (d.holder.isOpen()) return ok(null, "Your passwords are open.");
      const copy = d.holder.copy(), r = await asked(copy ? { op: "vault.restore", doors: copy } : { op: "vault.open" }); if (!r.ok) return no(r.code, r.say);
      return r.key && r.pub && d.holder.take(new Uint8Array(Buffer.from(r.key, "base64")), r.pub, r.doors, copy !== null) ? ok(null, "Your passwords are open. They close when you lock the screen or take the key out.") : no("not_opened", "The key opened its lock, but your passwords did not open with it. Nothing was changed.");
    },
    "yourkey.vault_close": async () => { d.holder.forget(); return d.holder.on() ? ok(null, "Your passwords are closed.") : no("not_set_up", "Your passwords are not locked with a key."); },
    "yourkey.deep": async (b) => {
      const x = z.strictObject({ id: z.string(), do: z.enum(["on", "off", "show"]) }).safeParse(b); if (!x.success) return no("bad_request", "Which password?");
      const { id } = x.data;
      if (x.data.do === "on") { d.holder.key(); const pub = d.holder.pub(); return pub ? ok(d.vault.deepen({ id }, (title, t) => sealDeep(pub, title, t, d.now())), "Most secret now: it asks for your key each time.") : no("not_set_up", "First lock your passwords with your key, on the page Your key."); }
      const s = d.vault.sealedOf({ id }); if (!s) return no("not_deep", "This one is not most secret.");
      const r = await asked({ op: "vault.secret", title: s.title, sealed: s.sealed }); if (!r.ok || r.text === undefined) return no(r.ok ? "not_opened" : r.code, r.ok ? "Nothing was opened." : r.say);
      if (x.data.do === "off") return ok(d.vault.undeepen({ id }, r.text), "This one opens with the others again.");
      const t = DeepText.parse(JSON.parse(r.text)); return ok({ id, password: t.password, notes: t.notes, history: t.history.map((h) => ({ until: h.until, password: h.password })), totp: t.totp ? codeOf(t.totp, d.now()) : null });
    },
    "yourkey.signed": async () => ok({ files: d.sign.files(), commits: d.sign.commits(), git: d.sign.gitOn() }),
    "yourkey.sign_file": async (b) => {
      const f = d.sign.path(b); if (!f) return no("bad_request", "This file is not there, or it is larger than 8 MB.");
      const r = await asked({ op: "sign", ns: "file", name: f.split("/").at(-1)!, message: readFileSync(f).toString("base64") }); if (!r.ok) return no(r.code, r.say);
      return r.signature && d.sign.keep(f, r.signature) ? ok(null, "Signed by your key. The signature is in a small file beside it.") : no("not_yours", "The check after signing did not say it is yours. No signature was kept.");
    },
    "yourkey.git": async (b) => { const x = z.strictObject({ on: z.boolean() }).safeParse(b); if (!x.success) return no("bad_request", "On or off?"); return d.sign.setGit(x.data.on) ? ok(null, x.data.on ? "Git signs with your key from now on." : "Git is set back to how it was.") : no("not_set", "This could not be set. Look at the page again to see how it is now."); },
  };
}
export const readRecord = (text: () => string | null, user: string) => { try { return parseRecord(text(), user); } catch { return null; } };
