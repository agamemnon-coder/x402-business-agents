/**
 * Purser Passwords (PASSWORDS.md): the owner's passwords, logins, one-time-code secrets and secure notes, kept in one
 * envelope sealed with Purser's post-quantum envelope (src/crypto/pqenc/envelope.ts, sealWithLocalKey, purpose
 * "password-vault", a 256-bit key made on this device on first use, 0600) inside the TPM-sealed home.
 *
 *   - Nothing is kept open: every call opens the envelope, does one thing and seals it again (atomic rename).
 *   - The list never carries a password, a one-time-code secret or a note: only "reveal" gives one, for one entry.
 *   - The generator uses the OS's CSPRNG (crypto.randomInt), never Math.random; a passphrase draws from 256 words.
 *   - The health check: weak (estimated entropy), reused (the same password in two entries, compared in memory), old
 *     (unchanged for a year), common (a list of the most used passwords, offline: no password leaves the machine).
 *   - A URL is text to show and to match, never fetched; nothing here makes a network request.
 *   - Import reads a Chrome, Edge, Firefox or Bitwarden CSV export (name,url,username,password[,note]) and refuses rows
 *     it cannot read; export (a CSV, so other managers can read it) is an outward act: the owner's PIN and key first.
 */
import { randomBytes, randomInt } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { openWithLocalKey, sealWithLocalKey } from "../../../../src/crypto/pqenc/envelope.js";
import { totp } from "../../../hardening/src/totp.js";

const TENANT = "purser-os.passwords";
export const MAX_ENTRIES = 5000;
const Id = z.string().regex(/^p-[0-9a-f]{20}$/);
// eslint-disable-next-line no-control-regex
const Line = (max: number) => z.string().max(max).refine((s) => !/[\u0000-\u0008\u000b-\u001f\u007f]/.test(s), "no control characters");
const Base32 = z.string().transform((s) => s.replace(/[\s-]/g, "").toUpperCase()).pipe(z.string().regex(/^[A-Z2-7]{16,128}=*$/, "a base32 secret"));
export const Kind = z.enum(["login", "note", "card", "key"]);

const Entry = z.strictObject({
  id: Id, kind: Kind.default("login"), title: Line(200).pipe(z.string().trim().min(1)), username: Line(300).default(""), password: z.string().max(1000).default(""),
  url: Line(1000).default(""), notes: z.string().max(20_000).default(""), totp: z.string().max(200).default(""), folder: Line(60).default(""), tags: z.array(Line(40)).max(20).default([]),
  favourite: z.boolean().default(false), created: z.string().max(40), updated: z.string().max(40), changed: z.string().max(40),
  history: z.array(z.strictObject({ password: z.string().max(1000), until: z.string().max(40) })).max(10).default([]),
  /** A most secret entry (../key/vaultKey.ts): its password, notes, code secret and history, sealed; those fields are then empty. */
  deep: z.string().max(200_000).regex(/^[A-Za-z0-9+/]*={0,2}$/).default(""),
});
export type Entry = z.infer<typeof Entry>;
/** What a most secret entry's seal holds. */
export const DeepText = Entry.pick({ password: true, notes: true, totp: true, history: true });
const Vault = z.strictObject({ v: z.literal(1), entries: z.array(Entry).max(MAX_ENTRIES) });

/** What the list shows: never the password, the one-time-code secret or the notes. */
export interface Listed { id: string; kind: z.infer<typeof Kind>; title: string; username: string; url: string; host: string; folder: string; tags: string[]; favourite: boolean; updated: string; changed: string; has: { password: boolean; totp: boolean; notes: boolean }; strength: number; issues: string[]; /** Most secret: its password comes only after the key, each time. */ deep: boolean }

// ---- strength -----------------------------------------------------------------------------------------------------
/** The passwords most often found in public lists (a short local list; nothing is sent anywhere). */
const COMMON = new Set("123456 123456789 12345678 password qwerty 12345 1234567 111111 1234567890 123123 abc123 1234 password1 iloveyou 1q2w3e4r 000000 qwerty123 zaq12wsx dragon sunshine princess letmein 654321 monkey 27653 1qaz2wsx 123321 qwertyuiop superman asdfghjkl 666666 football 121212 baseball welcome admin passw0rd master hello trustno1 shadow ashley michael 696969 mustang access batman starwars charlie donald login 987654321 1q2w3e qazwsx secret summer2024 winter2024 welkom wachtwoord geheim test123 changeme".split(" "));
/** An estimate of a password's strength in bits: its alphabet and length, less for repeats, sequences and common words. */
export function strength(pw: string): number {
  if (!pw) return 0;
  if (COMMON.has(pw.toLowerCase())) return 4;
  let pool = 0;
  if (/[a-z]/.test(pw)) pool += 26; if (/[A-Z]/.test(pw)) pool += 26; if (/[0-9]/.test(pw)) pool += 10; if (/[^a-zA-Z0-9]/.test(pw)) pool += 33;
  let bits = pw.length * Math.log2(Math.max(pool, 2));
  const repeats = pw.length - new Set(pw).size;
  bits -= repeats * 1.5;
  let seq = 0; for (let i = 2; i < pw.length; i++) { const a = pw.charCodeAt(i - 2), b = pw.charCodeAt(i - 1), c = pw.charCodeAt(i); if (b - a === c - b && Math.abs(b - a) === 1) seq++; }
  bits -= seq * 3;
  for (const w of COMMON) if (w.length >= 5 && pw.toLowerCase().includes(w)) { bits -= 12; break; }
  return Math.max(0, Math.round(bits));
}


// ---- generator ----------------------------------------------------------------------------------------------------
const WORDS = "acid aged also arch area army aunt away axis baby back bake band bank base bath bead beam bean bear beef bell belt bend best bike bird blue boat body bold bolt bone book boot born boss bowl brag bulb bull burn bush busy cafe cage cake calm camp cape card care cart case cash cast cave cell chef chip cite city clad clam clay clip club coal coat code coil coin cold colt cook cool cope copy cord core cork corn cost cove crab crew crop crow cube cult curb cure curl dart dash data dawn deal dear deck deer desk dial dice diet dime dirt dish dock dome door dose dove down drag draw drip drum duck dune dusk dust duty each earl earn east easy echo edge epic even exit face fact fade fair fall farm fast fawn fern film find fine fire firm fish five flag flat flax flip flow foam fold folk font food fork form fort four fowl free frog fuel full fund fuse gain gala game gate gear gift girl glad glow glue goal goat gold golf good gown grab gram gray grid grin grip gulf gust hail half hall halo hand harp hawk haze head heap heat helm herb hero hike hill hint hive hold hole home hook hope horn host hour hull hunt icon idea inch iris iron isle item jade jazz jeep jest join joke jump june jury keen kelp kept kick kind king kite kiwi knee knob knot lace lake lamb lamp land lane lark lava lawn lead leaf lens lift lily lime line link lion list loaf lock loft logo long loop lord lute mail main malt mane maps mark mask mast maze meal meet melt menu mesa mild milk mill mind mint mist moat mode mold moon moss moth".split(" ");
export const Gen = z.strictObject({ mode: z.enum(["chars", "words"]).default("chars"), length: z.number().int().min(8).max(128).default(24), words: z.number().int().min(4).max(12).default(6), upper: z.boolean().default(true), digits: z.boolean().default(true), symbols: z.boolean().default(true), ambiguous: z.boolean().default(false) });
/** A new password from the CSPRNG: every class asked for is in it at least once, placed at random. */
export function generate(body: unknown): { password: string; bits: number } {
  const g = Gen.parse(body ?? {});
  if (g.mode === "words") {
    const ws = Array.from({ length: g.words }, () => WORDS[randomInt(WORDS.length)]!);
    const pw = ws.join("-") + (g.digits ? `-${randomInt(10, 100)}` : "");
    return { password: pw, bits: Math.round(g.words * Math.log2(WORDS.length) + (g.digits ? Math.log2(90) : 0)) };
  }
  let lower = "abcdefghijkmnopqrstuvwxyz", up = "ABCDEFGHJKLMNPQRSTUVWXYZ", dig = "23456789"; const sym = "!@#$%^&*()-_=+[]{};:,.?/~";
  if (g.ambiguous) { lower += "l"; up += "IO"; dig += "01"; }
  const sets = [lower, ...(g.upper ? [up] : []), ...(g.digits ? [dig] : []), ...(g.symbols ? [sym] : [])], all = sets.join("");
  const out = sets.map((s) => s[randomInt(s.length)]!);
  while (out.length < g.length) out.push(all[randomInt(all.length)]!);
  for (let i = out.length - 1; i > 0; i--) { const j = randomInt(i + 1); [out[i], out[j]] = [out[j]!, out[i]!]; }
  return { password: out.join(""), bits: Math.round(g.length * Math.log2(all.length)) };
}

// ---- CSV import ---------------------------------------------------------------------------------------------------
/** One CSV row into fields (RFC 4180: quotes, doubled quotes, commas inside quotes). */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (q) { if (c === '"' && text[i + 1] === '"') { f += '"'; i++; } else if (c === '"') q = false; else f += c; continue; }
    if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; } else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; } else f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}
const csvCell = (s: string) => (/[",\n\r]/.test(s) || /^[=+\-@\t]/.test(s) ? `"${(/^[=+\-@\t]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"` : s);

export function hostOf(url: string): string { try { return new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`).hostname.slice(0, 200); } catch { return ""; } }

// ---- the vault --------------------------------------------------------------------------------------------------------
export function passwordVault(o: { dir: string | null; keyFile: string | null; now: () => Date; /** The key itself, or a call that gives it, throws while the vault is locked, or gives null for the key file. */ key?: Uint8Array | (() => Uint8Array | null); seed?: Omit<Entry, "id" | "created" | "updated" | "changed" | "history" | "deep">[] }) {
  let memory: Buffer | null = null;
  const key = (): Uint8Array => {
    const given = typeof o.key === "function" ? o.key() : o.key;
    if (given) return given;
    if (!o.keyFile) throw new Error("no key");
    if (!existsSync(o.keyFile)) { mkdirSync(join(o.keyFile, ".."), { recursive: true, mode: 0o700 }); writeFileSync(o.keyFile, randomBytes(32), { mode: 0o600, flag: "wx" }); }
    const k = readFileSync(o.keyFile); if (k.length !== 32) throw new Error("the password key is not 32 bytes");
    return new Uint8Array(k);
  };
  const file = () => join(o.dir!, "vault.pqenc");
  const read = (): Entry[] => {
    const bytes = o.dir ? (existsSync(file()) ? readFileSync(file()) : null) : memory;
    if (!bytes) { if (typeof o.key === "function") o.key(); return []; } // locked: "empty" would be a guess
    const plain = openWithLocalKey(new Uint8Array(bytes), key(), { tenant: TENANT, purpose: "password-vault" }).plaintext;
    return Vault.parse(JSON.parse(Buffer.from(plain).toString("utf8"))).entries;
  };
  const write = (entries: Entry[]) => {
    const sealed = Buffer.from(sealWithLocalKey({ plaintext: new Uint8Array(Buffer.from(JSON.stringify(Vault.parse({ v: 1, entries })))), tenant: TENANT, purpose: "password-vault", contentType: "application/json", now: o.now() }, key()));
    if (!o.dir) { memory = sealed; return; }
    mkdirSync(o.dir, { recursive: true, mode: 0o700 });
    writeFileSync(`${file()}.part`, sealed, { mode: 0o600 }); renameSync(`${file()}.part`, file());
  };
  const stamp = () => o.now().toISOString();
  const fresh = () => `p-${randomBytes(10).toString("hex")}`;
  if (o.seed && !o.dir) write(o.seed.map((e) => Entry.parse({ ...e, id: fresh(), created: stamp(), updated: stamp(), changed: stamp() })));

  const issuesOf = (e: Entry, all: Entry[], counts: Map<string, number>) => {
    const out: string[] = [];
    if (e.password) {
      const b = strength(e.password);
      if (COMMON.has(e.password.toLowerCase())) out.push("common");
      else if (b < 50) out.push("weak");
      if ((counts.get(e.password) ?? 0) > 1) out.push("reused");
      if (Date.parse(stamp()) - Date.parse(e.changed) > 365 * 86_400_000) out.push("old");
    }
    if (e.url && /^http:\/\//i.test(e.url)) out.push("no https");
    void all; return out;
  };
  const listed = (all: Entry[]): Listed[] => {
    // Reuse: the passwords compared as they are, in this call's memory only (no hash of a password is made or kept).
    const counts = new Map<string, number>(); for (const e of all) if (e.password) counts.set(e.password, (counts.get(e.password) ?? 0) + 1);
    return all.map((e) => ({ id: e.id, kind: e.kind, title: e.title, username: e.username, url: e.url, host: hostOf(e.url), folder: e.folder, tags: e.tags, favourite: e.favourite, updated: e.updated, changed: e.changed, deep: !!e.deep, has: { password: !!e.password || !!e.deep, totp: !!e.totp, notes: !!e.notes }, strength: strength(e.password), issues: issuesOf(e, all, counts) }))
      .sort((a, b) => Number(b.favourite) - Number(a.favourite) || a.title.localeCompare(b.title));
  };
  const find = (all: Entry[], id: unknown) => { const i = all.findIndex((e) => e.id === Id.parse(id)); if (i < 0) throw new Error("no such entry"); return i; };

  return {
    list(): Listed[] { return listed(read()); },
    /** One entry's secrets, for the one asked: the password, the notes, and the one-time code now (not the secret). */
    reveal(body: unknown) {
      const { id } = z.object({ id: Id }).parse(body); const all = read(), e = all[find(all, id)]!;
      if (e.deep) throw new Error("This one is most secret: it asks for your key each time.");
      return { id: e.id, password: e.password, notes: e.notes, history: e.history.map((h) => ({ until: h.until, password: h.password })), totp: e.totp ? this.code({ id }) : null };
    },
    /** Close one entry's secrets with a seal this machine cannot open by itself (../key/vaultKey.ts sealDeep), then empty them. */
    deepen(body: unknown, seal: (title: string, text: string) => string): Listed {
      const { id } = z.object({ id: Id }).parse(body), all = read(), i = find(all, id), e = all[i]!;
      if (e.deep) throw new Error("this one is most secret already");
      all[i] = Entry.parse({ ...e, deep: seal(e.title, JSON.stringify({ password: e.password, notes: e.notes, totp: e.totp, history: e.history })), password: "", notes: "", totp: "", history: [] });
      write(all); return listed(all).find((x) => x.id === id)!;
    },
    /** What to ask the key to open for an entry, or null when it is not most secret. */
    sealedOf(body: unknown) { const { id } = z.object({ id: Id }).parse(body), all = read(), e = all[find(all, id)]!; return e.deep ? { title: e.title, sealed: e.deep } : null; },
    /** Put the secrets back as an ordinary entry, from the text the key just opened. */
    undeepen(body: unknown, text: string): Listed {
      const { id } = z.object({ id: Id }).parse(body), all = read(), i = find(all, id);
      all[i] = Entry.parse({ ...all[i]!, ...DeepText.parse(JSON.parse(text)), deep: "" });
      write(all); return listed(all).find((x) => x.id === id)!;
    },
    /** The one-time code now and how many seconds it has left (RFC 6238, 30 s, 6 digits). */
    code(body: unknown) {
      const { id } = z.object({ id: Id }).parse(body); const all = read(), e = all[find(all, id)]!;
      if (!e.totp) return null;
      return codeOf(e.totp, o.now());
    },
    save(body: unknown): Listed {
      const b = z.strictObject({ id: Id.optional(), kind: Kind.optional(), title: z.string(), username: z.string().optional(), password: z.string().optional(), url: z.string().optional(), notes: z.string().optional(), totp: z.string().optional(), folder: z.string().optional(), tags: z.array(z.string()).optional(), favourite: z.boolean().optional() }).parse(body);
      if (b.totp) Base32.parse(b.totp);
      const all = read(), t = stamp();
      if (b.id) {
        const i = find(all, b.id), old = all[i]!;
        if (old.deep && (b.password || b.notes || b.totp)) throw new Error("this one is most secret: take that off first, then change it");
        if (old.deep && b.title !== undefined && b.title !== old.title) throw new Error("This one is most secret and its name is sealed with it. Take the mark off first, then change the name.");
        const pwChanged = b.password !== undefined && b.password !== old.password;
        all[i] = Entry.parse({ ...old, ...b, updated: t, changed: pwChanged ? t : old.changed, history: pwChanged && old.password ? [{ password: old.password, until: t }, ...old.history].slice(0, 10) : old.history });
        write(all); return listed(all).find((e) => e.id === b.id)!;
      }
      if (all.length >= MAX_ENTRIES) throw new Error(`at most ${MAX_ENTRIES} entries`);
      const e = Entry.parse({ ...b, id: fresh(), created: t, updated: t, changed: t });
      all.push(e); write(all); return listed(all).find((x) => x.id === e.id)!;
    },
    remove(body: unknown) { const { id } = z.object({ id: Id }).parse(body); const all = read(); all.splice(find(all, id), 1); write(all); return { removed: id }; },
    /** The health of the vault: how many are weak, reused, old, common, or without https; the score is the share without an issue. */
    health() {
      const l = listed(read()), with_ = (k: string) => l.filter((e) => e.issues.includes(k)).length, logins = l.filter((e) => e.has.password).length;
      return { entries: l.length, logins, weak: with_("weak"), common: with_("common"), reused: with_("reused"), old: with_("old"), insecure: with_("no https"), totp: l.filter((e) => e.has.totp).length, score: logins ? Math.round(100 * l.filter((e) => e.has.password && !e.issues.length).length / logins) : 100 };
    },
    /** A Chrome, Edge, Firefox or Bitwarden CSV (name, url, username, password, note): rows it cannot read are counted, not kept. */
    import(body: unknown) {
      const { csv } = z.object({ csv: z.string().max(60_000) }).parse(body);
      const rows = csvRows(csv); if (!rows.length) return { added: 0, refused: 0 };
      const head = rows[0]!.map((h) => h.trim().toLowerCase()), col = (...n: string[]) => head.findIndex((h) => n.includes(h));
      const ci = { title: col("name", "title"), url: col("url", "login_uri", "website"), user: col("username", "login_username", "user"), pw: col("password", "login_password"), note: col("note", "notes", "extra"), totp: col("totp", "login_totp") };
      if (ci.pw < 0) throw new Error("no password column: a Chrome, Edge, Firefox or Bitwarden CSV export");
      const all = read(), t = stamp(); let added = 0, refused = 0;
      for (const r of rows.slice(1)) {
        const get = (k: number) => (k >= 0 ? (r[k] ?? "") : "");
        const e = Entry.safeParse({ kind: "login", title: get(ci.title) || hostOf(get(ci.url)) || "Imported", username: get(ci.user), password: get(ci.pw), url: get(ci.url), notes: get(ci.note), totp: Base32.safeParse(get(ci.totp)).success ? get(ci.totp) : "", folder: "Imported", id: fresh(), created: t, updated: t, changed: t });
        if (e.success && all.length < MAX_ENTRIES) { all.push(e.data); added++; } else refused++;
      }
      write(all); return { added, refused };
    },
    /** A CSV other managers read (cells that a spreadsheet would run are quoted with a leading apostrophe). After PIN and key. */
    export(): { filename: string; mime: string; content: string } {
      const rows = [["name", "url", "username", "password", "note", "totp"], ...read().map((e) => [e.title, e.url, e.username, e.password, e.deep ? "Most secret: not in this file" : e.notes, e.totp])];
      return { filename: `purser-passwords-${stamp().slice(0, 10)}.csv`, mime: "text/csv", content: rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n" };
    },
  };
}

/** Change the vault's key: opened with the old one, sealed with the new one beside it, opened again and compared, and only
 *  then put in its place. False when there is no vault yet. The old file stays whole on any failure. */
export function changeVaultKey(dir: string, from: Uint8Array, to: Uint8Array, now: Date): boolean {
  const file = join(dir, "vault.pqenc"); if (!existsSync(file)) return false;
  const as = { tenant: TENANT, purpose: "password-vault" } as const, plain = openWithLocalKey(new Uint8Array(readFileSync(file)), from, as).plaintext;
  Vault.parse(JSON.parse(Buffer.from(plain).toString("utf8")));
  writeFileSync(`${file}.part`, sealWithLocalKey({ plaintext: plain, ...as, contentType: "application/json", now }, to), { mode: 0o600 });
  const back = openWithLocalKey(new Uint8Array(readFileSync(`${file}.part`)), to, as).plaintext;
  if (!Buffer.from(back).equals(Buffer.from(plain))) throw new Error("the new seal did not open");
  // On the disk for sure before the caller destroys the old key.
  const sync = (p: string) => { const fd = openSync(p, "r"); try { fsyncSync(fd); } finally { closeSync(fd); } };
  sync(`${file}.part`); renameSync(`${file}.part`, file); sync(dir); return true;
}
/** Does this key open the vault in `dir`? True too when there is no vault yet. */
export function vaultOpensWith(dir: string, key: Uint8Array): boolean {
  const file = join(dir, "vault.pqenc"); if (!existsSync(file)) return true;
  try { openWithLocalKey(new Uint8Array(readFileSync(file)), key, { tenant: TENANT, purpose: "password-vault" }); return true; } catch { return false; }
}

/** The one-time code of a secret at a moment, and the seconds it has left. */
export const codeOf = (secret: string, at: Date) => { const now = at.getTime() / 1000; return { code: totp(b32decode(Base32.parse(secret)), now), left: 30 - Math.floor(now % 30) }; };
function b32decode(s: string): Uint8Array {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567", clean = s.replace(/=+$/, ""), out: number[] = []; let bits = 0, v = 0;
  for (const c of clean) { v = (v << 5) | A.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
